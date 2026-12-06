"""Les bandeaux de l'écran dans `deploy/venus/tick.sh` (« BV1 B », 1/12/2026) : la lecture détachée et
son plafond (F26), le rapprochement après l'extraction. Les faux programmes : `_tick_fakes.py`.
"""
from __future__ import annotations

import re
import time
from pathlib import Path

import pytest

from _tick_fakes import _SANS_ESSAI, _lancer, _lignes, _preparer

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
        # Deux lignes : le second passage a bien tourné. Sous dash, `fond 9>&- &` gardait le verrou du passage
        # dans le sous-shell, et le second sortait sans rien noter (vu par la CI de la PR #280, 6/12/2026).
        assert len(_lignes(bord / "passages.jsonl")) == 2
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
