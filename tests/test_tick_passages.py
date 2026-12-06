"""`deploy/venus/tick.sh` note chaque passage dans `passages.jsonl` (tableau de
bord, R2 B du 27/11/2026 et TB-1 C du 28/11/2026). Les faux programmes et la copie du
script : `_tick_fakes.py` ; les bandeaux de l'écran : `test_tick_bandeaux.py`.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from datetime import datetime

import pytest

from _tick_fakes import _SANS_ESSAI, _SANS_SH, TICK, _lancer, _lignes, _preparer


@pytest.mark.skipif(_SANS_SH, reason="sh absent")
def test_tick_sh_se_lit_sans_erreur_de_syntaxe():
    res = subprocess.run(["sh", "-n", str(TICK)], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stderr


@pytest.mark.skipif(shutil.which("shellcheck") is None, reason="shellcheck absent")
def test_tick_sh_passe_shellcheck():
    res = subprocess.run(["shellcheck", "-s", "sh", str(TICK)], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stdout + res.stderr


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_passage_note_les_etapes_lancees_et_en_echec(tmp_path):
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    env.update(RECO_BORD_DIR=str(bord), FAUX_OUI="a-extraire a-publier",
               FAUX_ECHEC="transcrire extraire")
    res = _lancer(script, env)
    assert res.returncode == 0, res.stderr
    [ligne] = _lignes(bord / "passages.jsonl")
    assert ligne["lancees"] == ["extraire", "publier"]
    assert ligne["echecs"] == ["transcrire", "extraire"]
    debut, fin = datetime.fromisoformat(ligne["debut"]), datetime.fromisoformat(ligne["fin"])
    assert debut <= fin


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_passage_sans_travail_note_des_listes_vides(tmp_path):
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    env["RECO_BORD_DIR"] = str(bord)
    assert _lancer(script, env).returncode == 0
    [ligne] = _lignes(bord / "passages.jsonl")
    assert ligne["lancees"] == [] and ligne["echecs"] == []


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_le_journal_garde_les_200_derniers_passages(tmp_path):
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    bord.mkdir()
    anciens = "".join(json.dumps({"debut": f"ancien-{i}"}) + "\n" for i in range(205))
    (bord / "passages.jsonl").write_text(anciens, encoding="utf-8")
    env["RECO_BORD_DIR"] = str(bord)
    assert _lancer(script, env).returncode == 0
    lignes = _lignes(bord / "passages.jsonl")
    assert len(lignes) == 200
    assert lignes[0]["debut"] == "ancien-6"
    assert "lancees" in lignes[-1]


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_le_dossier_par_defaut_est_celui_du_clone(tmp_path):
    script, env = _preparer(tmp_path)
    assert _lancer(script, env).returncode == 0
    attendu = tmp_path / "reco" / "depot" / "tools" / "output" / "bord" / "passages.jsonl"
    assert len(_lignes(attendu)) == 1


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_suivi_impossible_n_arrete_pas_la_chaine(tmp_path):
    script, env = _preparer(tmp_path)
    obstacle = tmp_path / "fichier"
    obstacle.write_text("pas un dossier", encoding="utf-8")
    env["RECO_BORD_DIR"] = str(obstacle / "bord")
    res = _lancer(script, env)
    assert res.returncode == 0, res.stderr
    appels = (tmp_path / "appels.txt").read_text(encoding="utf-8")
    assert "curl " in appels, "le ping Kuma, après le suivi, n'a pas eu lieu"
    journal = next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")
    assert "suivi des passages impossible" in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_passage_se_signale_en_cours_puis_efface_son_fichier(tmp_path):
    # Le tableau de bord sait qu'un passage tourne, donc ne crie pas
    # au retard pendant une longue transcription.
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    env["RECO_BORD_DIR"] = str(bord)
    assert _lancer(script, env).returncode == 0
    [ligne] = _lignes(bord / "passages.jsonl")
    pendant = (tmp_path / "appels.txt.en-cours").read_text(encoding="utf-8").strip()
    assert pendant == ligne["debut"]
    assert not (bord / "en-cours").exists()


RAPPEL = "rappel_dimanche.py --notifier matrix"


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
@pytest.mark.parametrize(("jour", "heure"), [("7", "20"), ("7", "21"), ("7", "23")])
def test_le_rappel_part_le_dimanche_a_partir_de_20h(tmp_path, jour, heure):
    script, env = _preparer(tmp_path)
    env.update(RECO_BORD_DIR=str(tmp_path / "bord"), FAUX_JOUR=jour, FAUX_HEURE=heure)
    assert _lancer(script, env).returncode == 0
    appels = (tmp_path / "appels.txt").read_text(encoding="utf-8").splitlines()
    assert sum(RAPPEL in a for a in appels) == 1
    # Le suivi des passages note l'étape lancée.
    [ligne] = _lignes(tmp_path / "bord" / "passages.jsonl")
    assert "rappel-dimanche" in ligne["lancees"]


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
@pytest.mark.parametrize(("jour", "heure"), [("7", "19"), ("7", "08"), ("7", "09"), ("7", "00"),
                                              ("6", "23"), ("1", "20")])
def test_le_rappel_ne_part_ni_un_autre_jour_ni_avant_20h(tmp_path, jour, heure):
    # « 08 » et « 09 » : lus en décimal par `[ -ge ]`, sans erreur d'octal.
    script, env = _preparer(tmp_path)
    env.update(RECO_BORD_DIR=str(tmp_path / "bord"), FAUX_JOUR=jour, FAUX_HEURE=heure)
    res = _lancer(script, env)
    assert res.returncode == 0, res.stderr
    assert RAPPEL not in (tmp_path / "appels.txt").read_text(encoding="utf-8")
    journal = next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")
    assert "rappel-dimanche" not in journal and "bad number" not in journal.lower()
    [ligne] = _lignes(tmp_path / "bord" / "passages.jsonl")
    assert "rappel-dimanche" not in ligne["lancees"]


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_l_echec_du_rappel_est_note_et_n_arrete_pas_la_chaine(tmp_path):
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    env.update(RECO_BORD_DIR=str(bord), FAUX_JOUR="7", FAUX_HEURE="20", FAUX_ECHEC="matrix")
    res = _lancer(script, env)
    assert res.returncode == 0, res.stderr
    [ligne] = _lignes(bord / "passages.jsonl")
    # `sorties_annoncees.py --notifier matrix` finit aussi par « matrix » : il échoue avec lui.
    assert ligne["echecs"][-1] == "rappel-dimanche"
    assert "curl " in (tmp_path / "appels.txt").read_text(encoding="utf-8")
    journal = next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")
    assert "message du dimanche soir en échec" in journal
