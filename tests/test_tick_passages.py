"""`deploy/venus/tick.sh` note chaque passage dans `passages.jsonl` (tableau de
bord, R2 B du 27/11/2026 et TB-1 C du 28/11/2026).

Le vrai script tourne, sur une copie dont seuls le dossier de travail et le
verrou sont déplacés vers un dossier temporaire. `docker`, `git` et `curl` sont
de faux programmes placés en tête du `PATH` : ils notent leurs arguments et
répondent selon `FAUX_OUI` (sondes qui disent oui) et `FAUX_ECHEC` (étapes qui
échouent) ; `FAUX_CODES` fixe un code de sortie précis (« mot=code »), `FAUX_LENT` fait durer
un appel jusqu'à ce que le test crée `<FAUX_JOURNAL>.libere` (30 s au plus : les bornes). Il faut `sh`
et `flock` : sous Windows, l'essai se saute (il tourne sur le PC LLM).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

import pytest

TICK = Path(__file__).resolve().parent.parent / "deploy" / "venus" / "tick.sh"
DOSSIER_PROD = "/home/etienne/docker/reco"
VERROU_PROD = "/tmp/reco-tick.lock"
VERROU_BANDEAUX_PROD = "/tmp/reco-bandeaux.lock"

_SANS_SH = shutil.which("sh") is None
_SANS_ESSAI = sys.platform == "win32" or _SANS_SH or shutil.which("flock") is None

_FAUX_DOCKER = """#!/bin/sh
printf '%s\\n' "$*" >>"$FAUX_JOURNAL"
# Ce que voit la page pendant le passage.
if [ -f "${RECO_BORD_DIR:-/nulle-part}/en-cours" ]; then
  cp "${RECO_BORD_DIR}/en-cours" "$FAUX_JOURNAL.en-cours"
fi
case "$1" in stop) exit 0 ;; esac
# FAUX_CODES : « mot=code » ; le premier mot trouvé parmi les arguments fixe le code de sortie.
for regle in ${FAUX_CODES:-}; do
  case " $* " in *" ${regle%=*} "*) exit "${regle#*=}" ;; esac
done
# FAUX_LENT : un mot qui fait durer l'appel jusqu'au fichier `.libere`, 30 s au plus (plus que toute borne d'essai).
case " $* " in *" ${FAUX_LENT:-@} "*)
  i=0
  while [ ! -f "$FAUX_JOURNAL.libere" ] && [ "$i" -lt 300 ]; do sleep 0.1; i=$((i + 1)); done
  exit 0 ;;
esac
for dernier in "$@"; do :; done
case " ${FAUX_OUI:-} " in *" $dernier "*) exit 0 ;; esac
case " ${FAUX_ECHEC:-} " in *" $dernier "*) exit 1 ;; esac
# Les sondes des bandeaux disent « rien à faire » par 3, un code que Docker ne rend jamais ; les autres, par 1.
case "$dernier" in a-lire-bandeaux | a-rapprocher) exit 3 ;; a-*) exit 1 ;; esac
exit 0
"""
# `date` : seuls le jour (`+%u`) et l'heure (`+%H`) se fixent (FAUX_JOUR, FAUX_HEURE ; par
# défaut un lundi à midi) ; le reste va au vrai `date`, dont le chemin est posé à l'écriture.
_FAUX_DATE = """#!/bin/sh
case "$*" in
  "+%u") printf '%s\\n' "${FAUX_JOUR:-1}" ;;
  "+%H") printf '%s\\n' "${FAUX_HEURE:-12}" ;;
  *) exec @VRAI_DATE@ "$@" ;;
esac
"""
_FAUX_OUTIL = """#!/bin/sh
printf '%s %s\\n' "$(basename "$0")" "$*" >>"$FAUX_JOURNAL"
exit 0
"""


@pytest.mark.skipif(_SANS_SH, reason="sh absent")
def test_tick_sh_se_lit_sans_erreur_de_syntaxe():
    res = subprocess.run(["sh", "-n", str(TICK)], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stderr


@pytest.mark.skipif(shutil.which("shellcheck") is None, reason="shellcheck absent")
def test_tick_sh_passe_shellcheck():
    res = subprocess.run(["shellcheck", "-s", "sh", str(TICK)], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stdout + res.stderr


def _preparer(tmp_path: Path) -> tuple[Path, dict[str, str]]:
    """Copie de tick.sh qui travaille dans `tmp_path`, et l'environnement des faux."""
    travail = tmp_path / "reco"
    travail.mkdir(exist_ok=True)  # exist_ok : plusieurs passages dans le même dossier
    (travail / ".env").write_text("RECO_KUMA_PUSH_URL=https://kuma.invalid/push\n", encoding="utf-8")
    texte = TICK.read_text(encoding="utf-8")
    assert DOSSIER_PROD in texte and VERROU_PROD in texte and VERROU_BANDEAUX_PROD in texte, \
        "tick.sh a changé : revoir l'essai"
    texte = (texte.replace(DOSSIER_PROD, str(travail)).replace(VERROU_PROD, str(tmp_path / "tick.lock"))
             .replace(VERROU_BANDEAUX_PROD, str(tmp_path / "bandeaux.lock")))
    script = tmp_path / "tick.sh"
    script.write_text(texte, encoding="utf-8")
    faux = tmp_path / "bin"
    faux.mkdir(exist_ok=True)
    faux_date = _FAUX_DATE.replace("@VRAI_DATE@", shutil.which("date") or "/bin/date")
    for nom, corps in (("docker", _FAUX_DOCKER), ("git", _FAUX_OUTIL), ("curl", _FAUX_OUTIL),
                       ("date", faux_date)):
        (faux / nom).write_text(corps, encoding="utf-8")
        (faux / nom).chmod(0o755)
    env = {k: v for k, v in os.environ.items() if k != "RECO_BORD_DIR"}
    env.update(PATH=f"{faux}{os.pathsep}{env.get('PATH', '')}",
               FAUX_JOURNAL=str(tmp_path / "appels.txt"), FAUX_OUI="", FAUX_ECHEC="")
    return script, env


def _lancer(script: Path, env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["sh", str(script)], env=env, capture_output=True, text=True,
                          timeout=60, check=False)


def _lignes(chemin: Path) -> list[dict]:
    return [json.loads(x) for x in chemin.read_text(encoding="utf-8").splitlines()]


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


# ---- Les bandeaux de l'écran (« BV1 B », 1/12/2026) -------------------------
# Une panne de la lecture ou du rapprochement des bandeaux (Docker refusé, image absente, borne
# dépassée) ne doit jamais arrêter la chaîne : le passage la note et continue vers la suite. La lecture part
# détachée dès la détection, en parallèle de la transcription (demande d'Étienne du 4/12/2026) : le passage ne
# l'attend pas, et c'est le passage suivant qui note son code. Le rapprochement passe après l'extraction.


def _attendre(chemin: Path, secondes: float = 20) -> None:
    """Attend qu'un fichier apparaisse : la lecture détachée l'écrit après la fin du passage."""
    limite = time.monotonic() + secondes
    while not chemin.exists():
        assert time.monotonic() < limite, f"{chemin.name} n'est jamais apparu"
        time.sleep(0.05)


def _appels(tmp_path) -> list[str]:
    chemin = tmp_path / "appels.txt"
    return chemin.read_text(encoding="utf-8").splitlines() if chemin.exists() else []


def _journal(tmp_path) -> str:
    return next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")


def _passage_bandeaux(tmp_path, **env_en_plus):
    """Un passage ; si la lecture est partie, attend son code (sauf FAUX_LENT, qui la fait durer)."""
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    env.update(RECO_BORD_DIR=str(bord), FAUX_OUI="a-lire-bandeaux a-extraire")
    env.update(env_en_plus)
    res = _lancer(script, env)
    assert res.returncode == 0, res.stderr
    ligne = _lignes(bord / "passages.jsonl")[-1]
    if "lire-bandeaux" in ligne["lancees"] and "FAUX_LENT" not in env_en_plus:
        _attendre(bord / "lire-bandeaux.code")
    return _appels(tmp_path), ligne


def _rang(appels, mot):
    """Rang du premier appel qui lance l'étape `mot` (jamais `a-<mot>`), ou None."""
    return next((i for i, a in enumerate(appels) if f" {mot}" in a and "compose run" in a), None)


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_la_lecture_des_bandeaux_part_detachee_des_la_detection_avant_la_transcription(tmp_path):
    appels, ligne = _passage_bandeaux(tmp_path)
    assert ligne["lancees"] == ["lire-bandeaux", "extraire"] and ligne["echecs"] == []
    lecture = appels[_rang(appels, "lire-bandeaux")]
    assert "--rm" in lecture and lecture.endswith("lire-bandeaux --une")
    assert re.search(r"--name reco-bandeaux-\d+ ", lecture)
    ordre = [_rang(appels, m) for m in ("detecter", "a-lire-bandeaux", "transcrire")]
    assert None not in ordre and ordre == sorted(ordre)
    assert not any(a.startswith("stop ") for a in appels)
    assert (tmp_path / "bord" / "lire-bandeaux.code").read_text(encoding="utf-8").strip() == "0"


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_le_passage_finit_sans_attendre_la_lecture_et_le_suivant_ne_la_relance_pas(tmp_path):
    """F26 : un second passage pendant la lecture ne relance rien, et le verrou du passage est bien libre."""
    bord = tmp_path / "bord"
    code = bord / "lire-bandeaux.code"
    try:
        _, ligne = _passage_bandeaux(tmp_path, FAUX_LENT="lire-bandeaux")
        assert ligne["lancees"] == ["lire-bandeaux", "extraire"]
        assert not code.exists()  # la lecture tourne encore, le passage est fini
        _, second = _passage_bandeaux(tmp_path, FAUX_LENT="lire-bandeaux")
        assert second["lancees"] == ["extraire"] and second["echecs"] == []
        assert "lecture des bandeaux encore en cours" in _journal(tmp_path)
        assert sum(_rang([a], "lire-bandeaux") == 0 for a in _appels(tmp_path)) == 1
    finally:
        (tmp_path / "appels.txt.libere").touch()
    _attendre(code)
    _, troisieme = _passage_bandeaux(tmp_path, FAUX_OUI="a-extraire")
    assert troisieme["echecs"] == [] and not code.exists()  # code 0 lu puis effacé


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_une_lecture_en_echec_est_notee_au_passage_suivant(tmp_path):
    _, ligne = _passage_bandeaux(tmp_path, FAUX_CODES="lire-bandeaux=125")
    assert ligne["echecs"] == []  # le passage n'a pas attendu la lecture
    appels, suivant = _passage_bandeaux(tmp_path, FAUX_OUI="a-extraire")
    assert suivant["echecs"] == ["lire-bandeaux"] and suivant["lancees"] == ["extraire"]
    assert "lecture des bandeaux du passage précédent en échec (code 125)" in _journal(tmp_path)
    assert not (tmp_path / "bord" / "lire-bandeaux.code").exists()
    assert not any(a.startswith("stop ") for a in appels)  # 125 : rien ne tourne, rien à arrêter


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_une_sonde_qui_dit_non_ne_lance_pas_la_lecture(tmp_path):
    appels, ligne = _passage_bandeaux(tmp_path, FAUX_OUI="a-extraire", FAUX_CODES="a-lire-bandeaux=3")
    assert _rang(appels, "a-lire-bandeaux") is not None and _rang(appels, "lire-bandeaux") is None
    assert ligne["echecs"] == [] and ligne["lancees"] == ["extraire"]


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
@pytest.mark.parametrize("code", ["1", "2", "4", "125"])
def test_une_sonde_en_erreur_est_notee_et_la_chaine_continue(tmp_path, code):
    """`docker compose run` rend 1 quand le démon ne répond pas : ce n'est pas « rien à lire » (3)."""
    appels, ligne = _passage_bandeaux(tmp_path, FAUX_CODES=f"a-lire-bandeaux={code}")
    assert ligne["echecs"] == ["a-lire-bandeaux"]
    assert _rang(appels, "lire-bandeaux") is None
    assert ligne["lancees"] == ["extraire"]  # l'extraction part malgré la sonde en erreur
    assert "sonde des bandeaux en échec" in _journal(tmp_path)


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
@pytest.mark.parametrize(("code", "arrete"), [("124", True), ("137", True), ("1", False)])
def test_seules_la_borne_et_le_kill_arretent_le_conteneur(tmp_path, code, arrete):
    appels, _ = _passage_bandeaux(tmp_path, FAUX_CODES=f"lire-bandeaux={code}")
    nom = re.search(r"--name (reco-bandeaux-\d+) ", appels[_rang(appels, "lire-bandeaux")]).group(1)
    assert (f"stop {nom}" in _appels(tmp_path)) is arrete
    assert (tmp_path / "bord" / "lire-bandeaux.code").read_text(encoding="utf-8").strip() == code


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_une_lecture_qui_depasse_la_borne_est_coupee_et_son_conteneur_arrete(tmp_path):
    # Borne ramenée à 1 s (variable de l'essai) : le faux `docker` attend `.libere`, qui ne vient pas.
    _, ligne = _passage_bandeaux(tmp_path, RECO_BANDEAUX_BORNE="1", FAUX_LENT="lire-bandeaux")
    assert _rang(_appels(tmp_path), "extraire") is not None and ligne["echecs"] == []
    _attendre(tmp_path / "bord" / "lire-bandeaux.code")
    appels = _appels(tmp_path)
    nom = re.search(r"--name (reco-bandeaux-\d+) ", appels[_rang(appels, "lire-bandeaux")]).group(1)
    assert f"stop {nom}" in appels
    assert (tmp_path / "bord" / "lire-bandeaux.code").read_text(encoding="utf-8").strip() == "124"


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_le_rapprochement_vient_apres_l_extraction_et_avant_les_liens(tmp_path):
    appels, ligne = _passage_bandeaux(tmp_path, FAUX_OUI="a-extraire a-rapprocher")
    assert ligne["lancees"] == ["extraire", "rapprocher"] and ligne["echecs"] == []
    ordre = [_rang(appels, m) for m in ("transcrire", "a-extraire", "extraire", "a-rapprocher", "rapprocher",
                                         "a-chercher-liens")]
    assert None not in ordre and ordre == sorted(ordre)


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_une_sonde_du_rapprochement_qui_dit_oui_arrete_la_page_le_temps_de_l_etape(tmp_path):
    appels, ligne = _passage_bandeaux(tmp_path, FAUX_OUI="a-rapprocher")
    assert ligne["lancees"] == ["rapprocher"] and ligne["echecs"] == []
    assert appels.index("compose stop review") < _rang(appels, "rapprocher") < appels.index("compose start review")
    assert "rapprochement des bandeaux : arrêt de la page de validation" in _journal(tmp_path)


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_une_sonde_du_rapprochement_qui_dit_non_ne_lance_rien_et_ne_touche_pas_a_la_page(tmp_path):
    appels, ligne = _passage_bandeaux(tmp_path, FAUX_OUI="")
    assert _rang(appels, "a-rapprocher") is not None and _rang(appels, "rapprocher") is None
    assert ligne["lancees"] == [] and ligne["echecs"] == []
    assert not any("stop review" in a for a in appels)


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
@pytest.mark.parametrize("code", ["1", "2", "4", "125"])
def test_une_sonde_du_rapprochement_en_erreur_est_notee_et_la_chaine_continue(tmp_path, code):
    appels, ligne = _passage_bandeaux(tmp_path, FAUX_OUI="a-chercher-liens", FAUX_CODES=f"a-rapprocher={code}")
    assert ligne["echecs"] == ["a-rapprocher"] and ligne["lancees"] == ["chercher-liens"]
    assert _rang(appels, "rapprocher") is None and not any("stop review" in a for a in appels)
    journal = next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")
    assert "sonde du rapprochement en échec" in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_rapprochement_en_echec_est_note_la_page_repart_et_la_chaine_continue(tmp_path):
    appels, ligne = _passage_bandeaux(tmp_path, FAUX_OUI="a-rapprocher", FAUX_ECHEC="rapprocher")
    assert ligne["lancees"] == ["rapprocher"] and ligne["echecs"] == ["rapprocher"]
    assert _rang(appels, "rapprocher") < appels.index("compose start review")
    assert _rang(appels, "a-chercher-liens") > appels.index("compose start review")
    journal = next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")
    assert "rapprochement des bandeaux en échec" in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_le_rattrapage_des_graphies_part_a_chaque_passage_et_son_echec_est_note(tmp_path):
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    env.update(RECO_BORD_DIR=str(bord), FAUX_ECHEC="graphies.py")
    res = _lancer(script, env)
    assert res.returncode == 0, res.stderr
    [ligne] = _lignes(bord / "passages.jsonl")
    assert ligne["echecs"] == ["graphies"]
    assert "python graphies.py" in (tmp_path / "appels.txt").read_text(encoding="utf-8")


# ---- Les sorties TMDB du tableau de bord (décision du 2026-12-01) -----------
def _passage_sorties(tmp_path, **env_en_plus):
    script, env = _preparer(tmp_path)
    bord = tmp_path / "bord"
    env.update(RECO_BORD_DIR=str(bord))
    env.update(env_en_plus)
    res = _lancer(script, env)
    assert res.returncode == 0, res.stderr
    appels = (tmp_path / "appels.txt").read_text(encoding="utf-8").splitlines()
    [ligne] = _lignes(bord / "passages.jsonl")
    return appels, ligne


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_les_sorties_tmdb_partent_a_chaque_passage_sans_rien_noter_quand_elles_reussissent(tmp_path):
    appels, ligne = _passage_sorties(tmp_path)
    assert any("python sorties_tmdb.py" in a and "--name reco-sorties-tmdb-" in a for a in appels)
    assert ligne["echecs"] == []


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_une_cle_tmdb_absente_n_est_pas_un_echec_et_la_chaine_continue(tmp_path):
    appels, ligne = _passage_sorties(tmp_path, FAUX_CODES="sorties_tmdb.py=3")
    assert ligne["echecs"] == []  # inerte sans clé, comme l'envoi du résumé : rien n'est noté en échec
    assert not any(a.startswith("stop ") for a in appels)
    journal = next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")
    assert "sorties TMDB en échec" not in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_echec_des_sorties_tmdb_reste_note(tmp_path):
    _appels, ligne = _passage_sorties(tmp_path, FAUX_CODES="sorties_tmdb.py=1")
    assert ligne["echecs"] == ["sorties-tmdb"]


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_des_sorties_tmdb_trop_longues_sont_coupees_et_leur_conteneur_arrete(tmp_path):
    appels, ligne = _passage_sorties(tmp_path, RECO_SORTIES_BORNE="1", FAUX_LENT="sorties_tmdb.py")
    nom = re.search(r"--name (reco-sorties-tmdb-\d+) ", next(a for a in appels if "sorties_tmdb.py" in a)).group(1)
    assert f"stop {nom}" in appels
    assert ligne["echecs"] == ["sorties-tmdb"]


# ---- L'envoi du résumé au tableau de bord (décision du 2026-12-01) ----------
def _passage_envoi(tmp_path, **env_en_plus):
    appels, ligne = _passage_sorties(tmp_path, **env_en_plus)
    journal = next((tmp_path / "reco" / "logs").glob("tick-*.log")).read_text(encoding="utf-8")
    return appels, ligne, journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_l_envoi_part_juste_avant_les_clics_et_le_ping_sans_rien_noter_quand_il_reussit(tmp_path):
    appels, ligne, journal = _passage_envoi(tmp_path)
    envoi = next(i for i, a in enumerate(appels) if "python bord_envoi.py" in a and "--name reco-bord-envoi-" in a)
    suite = [a for a in appels[envoi + 1:] if "compose run" in a]
    assert len(suite) == 1 and "python bord_actions.py" in suite[0]  # rien d'autre entre l'envoi et le ping
    assert appels[-1].startswith("curl ") and envoi < len(appels) - 1  # le ping Kuma vient après
    assert ligne["echecs"] == [] and "bord-envoi" not in ligne["lancees"]
    assert "envoi du résumé" not in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_une_cle_absente_n_est_pas_un_echec(tmp_path):
    _, ligne, journal = _passage_envoi(tmp_path, FAUX_CODES="bord_envoi.py=3")
    assert ligne["echecs"] == [] and "envoi du résumé" not in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_envoi_en_echec_est_dit_au_journal_et_le_ping_part_quand_meme(tmp_path):
    appels, ligne, journal = _passage_envoi(tmp_path, FAUX_CODES="bord_envoi.py=1")
    assert "envoi du résumé au tableau de bord en échec (code 1)" in journal
    assert ligne["echecs"] == []  # passages.jsonl était déjà écrit
    assert not any(a.startswith("stop ") for a in appels)
    assert appels[-1].startswith("curl ")


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_envoi_trop_long_est_coupe_et_son_conteneur_arrete(tmp_path):
    appels, _, journal = _passage_envoi(tmp_path, RECO_BORD_ENVOI_BORNE="1", FAUX_LENT="bord_envoi.py")
    nom = re.search(r"--name (reco-bord-envoi-\d+) ", next(a for a in appels if "bord_envoi.py" in a)).group(1)
    assert f"stop {nom}" in appels
    assert "envoi du résumé au tableau de bord en échec" in journal
    assert appels[-1].startswith("curl ")


# ---- L'application des clics du tableau de bord, juste après l'envoi (décision du 2026-12-01) ----------
@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_les_clics_sont_appliques_apres_l_envoi_et_avant_le_ping_sans_rien_noter_quand_ils_reussissent(tmp_path):
    appels, ligne, journal = _passage_envoi(tmp_path)
    place = [i for i, a in enumerate(appels) if "python bord_envoi.py" in a or "python bord_actions.py" in a]
    assert [("bord_envoi" in appels[i]) for i in place] == [True, False]
    assert "--name reco-bord-actions-" in appels[place[1]] and "--source un-bon-moment" in appels[place[1]]
    assert appels[-1].startswith("curl ") and place[1] < len(appels) - 1
    assert ligne["echecs"] == [] and "clics du tableau de bord" not in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_aucun_clic_a_faire_n_est_pas_un_echec(tmp_path):
    _, ligne, journal = _passage_envoi(tmp_path, FAUX_CODES="bord_actions.py=3")
    assert ligne["echecs"] == [] and "clics du tableau de bord" not in journal


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_des_clics_non_appliques_sont_dits_au_journal_et_le_ping_part_quand_meme(tmp_path):
    appels, ligne, journal = _passage_envoi(tmp_path, FAUX_CODES="bord_actions.py=1")
    assert "clics du tableau de bord non appliqués (code 1)" in journal
    assert ligne["echecs"] == [] and not any(a.startswith("stop ") for a in appels)
    assert appels[-1].startswith("curl ")


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_un_envoi_en_echec_n_empeche_pas_d_appliquer_les_clics(tmp_path):
    appels, _, _ = _passage_envoi(tmp_path, FAUX_CODES="bord_envoi.py=1")
    assert any("python bord_actions.py" in a for a in appels)


@pytest.mark.skipif(_SANS_ESSAI, reason="sh ou flock absent, ou Windows")
def test_des_clics_trop_longs_sont_coupes_et_leur_conteneur_arrete(tmp_path):
    appels, _, journal = _passage_envoi(tmp_path, RECO_BORD_ACTIONS_BORNE="1", FAUX_LENT="bord_actions.py")
    nom = re.search(r"--name (reco-bord-actions-\d+) ", next(a for a in appels if "bord_actions.py" in a)).group(1)
    assert f"stop {nom}" in appels
    assert "clics du tableau de bord non appliqués" in journal
    assert appels[-1].startswith("curl ")
