"""Tests de `tools/bandeaux_v1.py` — l'interrupteur, la sonde et l'attente bornée de `a_extraire` (tranche B3a).

Demande d'Étienne du 1/12/2026 (« Tu peux ajouter la lecture des bandeaux à la v1 aussi ? »), consigne : « j'ai toujours
vu les bandeaux comme un complément pas comme un remplacement ». Une ligne de la table d'états par cas, attendus écrits
en dur ; l'heure est injectée (F15), jamais l'horloge réelle : la transcription est datée de `T0`, l'épisode est jugé
`T0` plus une durée. Les cas qui passent par la ligne de commande sont à la fin.
"""
# ruff: noqa: F811 (la fixture `contenu`, importée de `test_lire_bandeaux`, est demandée par son nom)
from __future__ import annotations

import json
import os
from datetime import UTC, datetime, timedelta

import pytest

import bandeaux_v1 as bv
import common
import lire_bandeaux as lb
import traiter_nouveaux_episodes as tne
from test_lire_bandeaux import (  # noqa: F401
    SOURCE,
    URL,
    _echoue,
    _episode,
    _fichier,
    _poser,
    contenu,
)

T0 = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
MIS = {"RECO_BANDEAUX": "1"}
LATIN1 = b'{"v": 1, "etat": "sans", "raison": "caf\xe9"}'
LU = {"v": 1, "etat": "lu", "bandeaux": []}


def _transcrit(contenu, guid: str = "yt-a", **champs) -> None:
    """Un épisode transcrit à `T0` (l'âge se prend sur l'heure de modification du fichier de transcription)."""
    _episode(contenu, guid, **champs)
    instant = T0.timestamp()
    os.utime(common.transcript_path_for(SOURCE, guid), (instant, instant))


def _poser_etat(guid: str, etat) -> None:
    """`None` : pas de fichier ; des octets : tels quels ; sinon `_poser`."""
    if isinstance(etat, bytes):
        chemin = common.bandeaux_path_for(SOURCE, guid)
        chemin.parent.mkdir(parents=True, exist_ok=True)
        chemin.write_bytes(etat)
    elif etat is not None:
        _poser(guid, etat)


def _attend(apres: timedelta, *, env=MIS) -> bool:
    return bv.attend(SOURCE, "yt-a", env=env, maintenant=T0 + apres)


MOINS_DE_30 = timedelta(minutes=29, seconds=59)
TRENTE = timedelta(minutes=30)
# Fichier absent, à reprendre, abîmé (JSON, hors forme, pas en UTF-8) : l'épisode attend ses bandeaux.
ATTENTES = [
    pytest.param(None, "fichier absent", id="absent"),
    pytest.param({"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429"}, "à reprendre après 2 essais", id="a-reprendre"),
    pytest.param("{pas du json", "illisible", id="json"),
    pytest.param(json.dumps({"v": 1, "etat": "lu"}), "hors forme", id="hors-forme"),
    pytest.param(LATIN1, "illisible", id="latin1"),
]


@pytest.mark.parametrize(("essais", "attendu"), [(1, "à reprendre après 1 essai"), (2, "à reprendre après 2 essais")])
def test_t1_11_la_cause_accorde_essai_au_nombre(contenu, essais, attendu):
    _transcrit(contenu)
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": essais, "raison": "429"})

    assert bv._cause(SOURCE, "yt-a") == attendu


# ===== ligne 1 : interrupteur coupé =========================================
@pytest.mark.parametrize("env", [{}, {"RECO_BANDEAUX": "0"}, {"RECO_BANDEAUX": ""}, {"RECO_BANDEAUX": "oui"}],
                         ids=["absent", "zero", "vide", "oui"])
@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
def test_interrupteur_coupe_l_extraction_n_attend_jamais_et_rien_n_est_journalise(contenu, caplog, env, etat, cause):
    """Seule la valeur « 1 » met l'interrupteur (comme `RECO_SORTIES_ANNONCEES`) ; coupé, le comportement d'avant."""
    _transcrit(contenu)
    _poser_etat("yt-a", etat)

    with caplog.at_level("INFO"):
        assert not _attend(timedelta(0), env=env)

    assert caplog.text == ""


def test_interrupteur_coupe_a_extraire_garde_l_episode_comme_avant_les_bandeaux(contenu, monkeypatch):
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _transcrit(contenu)

    assert [e["guid"] for _, e in tne.a_extraire(SOURCE, tne.load_state(SOURCE))] == ["yt-a"]


# ===== lignes 2 et 3 : lu, sans =============================================
@pytest.mark.parametrize("etat", [LU, {"v": 1, "etat": "sans", "raison": "pas de vidéo"}], ids=["lu", "sans"])
def test_fichier_lu_ou_sans_l_extraction_part_a_tout_age(contenu, etat):
    _transcrit(contenu)
    _poser_etat("yt-a", etat)

    assert not _attend(timedelta(0))
    assert not _attend(timedelta(days=2))


# ===== ligne 4 : inaccessible ===============================================
def test_fichier_inaccessible_l_extraction_part_et_l_avertissement_le_dit(contenu, caplog, monkeypatch):
    _transcrit(contenu)
    _poser_etat("yt-a", LU)
    monkeypatch.setattr(common, "read_json", _echoue(PermissionError("refusé")))

    with caplog.at_level("WARNING"):
        assert not _attend(timedelta(0))

    assert "yt-a" in caplog.text and "inaccessible" in caplog.text and "extrait sans bandeaux" in caplog.text


# ===== ligne 5 : moins de 30 min, l'épisode attend ==========================
@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
@pytest.mark.parametrize("age", [timedelta(0), MOINS_DE_30], ids=["a-l-instant", "29-min-59"])
def test_moins_de_30_min_apres_la_transcription_l_extraction_attend(contenu, etat, cause, age):
    _transcrit(contenu)
    _poser_etat("yt-a", etat)

    assert _attend(age)


@pytest.mark.parametrize("etat", ["{pas du json", json.dumps({"v": 1, "etat": "lu"}), LATIN1], ids=["json", "hors-forme", "latin1"])
def test_un_fichier_abime_qui_fait_attendre_est_dit_au_journal(contenu, caplog, etat):
    _transcrit(contenu)
    _poser_etat("yt-a", etat)

    with caplog.at_level("WARNING"):
        assert _attend(timedelta(minutes=1))

    assert "yt-a" in caplog.text and "sera relu, l'extraction attend" in caplog.text


# ===== ligne 6 : 30 min ou plus, l'épisode n'attend plus ====================
@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
@pytest.mark.parametrize("age", [TRENTE, timedelta(hours=2)], ids=["30-min-pile", "2-h"])
def test_30_min_apres_la_transcription_l_extraction_n_attend_plus_et_dit_la_cause(contenu, caplog, etat, cause, age):
    _transcrit(contenu)
    _poser_etat("yt-a", etat)

    with caplog.at_level("WARNING"):
        assert not _attend(age)

    assert f"Bandeaux de yt-a : attente des bandeaux dépassée ({cause}" in caplog.text
    assert "extrait sans bandeaux" in caplog.text


# ===== ligne 7 : âge inconnu ================================================
def test_age_inconnu_transcription_illisible_l_extraction_n_attend_plus_et_le_dit(contenu, caplog):
    _transcrit(contenu)
    common.transcript_path_for(SOURCE, "yt-a").unlink()

    with caplog.at_level("WARNING"):
        assert not _attend(timedelta(0))

    assert "yt-a" in caplog.text and "âge de la transcription inconnu" in caplog.text


def test_age_inconnu_date_de_la_transcription_dans_le_futur_l_extraction_n_attend_plus(contenu, caplog):
    """Raccourci : un âge négatif vaut « inconnu » ; une horloge qui avance d'une seconde en sauterait l'attente."""
    _transcrit(contenu)

    with caplog.at_level("WARNING"):
        assert not bv.attend(SOURCE, "yt-a", env=MIS, maintenant=T0 - timedelta(seconds=1))

    assert "âge de la transcription inconnu" in caplog.text


# ===== la règle jouée par la chaîne =========================================
def test_a_extraire_attend_quand_l_interrupteur_est_mis_et_le_fichier_manque(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a")  # transcrit à l'instant : moins de 30 min

    assert tne.a_extraire(SOURCE, tne.load_state(SOURCE)) == []

    _poser("yt-a", LU)
    assert [e["guid"] for _, e in tne.a_extraire(SOURCE, tne.load_state(SOURCE))] == ["yt-a"]


def test_a_extraire_n_attend_plus_une_transcription_de_plus_de_30_min(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a")
    os.utime(common.transcript_path_for(SOURCE, "yt-a"), (T0.timestamp(),) * 2)
    monkeypatch.setattr(bv, "_maintenant", lambda: T0 + TRENTE)

    assert [e["guid"] for _, e in tne.a_extraire(SOURCE, tne.load_state(SOURCE))] == ["yt-a"]


# ===== la sonde et les étapes ===============================================
def test_sonde_interrupteur_coupe_repond_3_meme_avec_un_episode_a_lire(contenu, monkeypatch):
    """T1-3 : « rien à lire » est 3, un code que `docker compose run` ne rend pas (il rend 1 quand le démon ne répond pas)."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _transcrit(contenu)

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_sonde_interrupteur_coupe_ne_lit_pas_les_fiches_d_episode(contenu, monkeypatch):
    """T1-4 : une fiche illisible ne fait pas rendre 2 à la sonde d'une fonction éteinte."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _episode(contenu, "yt-a").write_text("{pas du json", encoding="utf-8")

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_sonde_interrupteur_mis_repond_0_puis_3_quand_le_fichier_est_la(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3
    _transcrit(contenu)
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    _poser("yt-a", LU)
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_une_sonde_autre_que_celle_des_bandeaux_garde_le_code_1_pour_rien(contenu):
    assert tne.main(["a-publier", "--source", SOURCE]) == 1


def test_a_lire_avec_guid_passe_outre_l_interrupteur_pour_la_mesure(contenu):
    _transcrit(contenu)
    episodes = tne._transcrits(SOURCE)
    state = tne.load_state(SOURCE)

    assert bv.a_lire(SOURCE, episodes, state, env={}) == []
    assert [e["guid"] for _, e in bv.a_lire(SOURCE, episodes, state, "yt-a", env={})] == ["yt-a"]
    assert [e["guid"] for _, e in bv.a_lire(SOURCE, episodes, state, env=MIS)] == ["yt-a"]


def test_sonde_en_panne_rend_2_et_le_journal_dit_laquelle(contenu, monkeypatch, caplog):
    """Une exception non rattrapée rendrait 1 : la panne ne doit être ni « rien à lire » (3) ni un code de Docker."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    monkeypatch.setattr(tne, "_transcrits", _echoue(OSError("disque")))

    with caplog.at_level("ERROR"):
        assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 2

    assert "a-lire-bandeaux" in caplog.text and "OSError" in caplog.text and "disque" in caplog.text


def test_une_autre_sonde_en_panne_se_comporte_comme_avant(contenu, monkeypatch):
    monkeypatch.setitem(tne.SONDES, "a-publier", ("à publier", _echoue(ZeroDivisionError("bogue"))))

    with pytest.raises(ZeroDivisionError):
        tne.main(["a-publier", "--source", SOURCE])


def test_etape_interrupteur_coupe_ne_lit_rien_et_rend_0(contenu, monkeypatch, caplog):
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _transcrit(contenu)
    monkeypatch.setattr(lb, "_telecharger", _echoue(AssertionError("rien ne doit se télécharger")))

    with caplog.at_level("INFO"):
        assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert _fichier("yt-a") is None and "RECO_BANDEAUX" in caplog.text


def test_etape_interrupteur_mis_lit_un_seul_episode_avec_une(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _transcrit(contenu, "yt-a", transcriptSource="acast")
    _transcrit(contenu, "yt-b", transcriptSource="acast")

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert [_fichier(g) is not None for g in ("yt-a", "yt-b")].count(True) == 1


def _doublures(monkeypatch, appels: list) -> None:
    """Une lecture qui réussit : un bandeau à la seconde 2 et 3, sans réseau ni binaire."""
    def telecharger(url, dossier):
        appels.append(url)
        return dossier / "video.mp4"

    def passage(video, dossier):
        for seconde in (1, 2, 3, 4):
            (dossier / f"{seconde}.pgm").write_bytes(b"image")
        return [0, 0, 30, 30, 0, 0]

    monkeypatch.setattr(lb, "_telecharger", telecharger)
    monkeypatch.setattr(lb, "_passage_ffmpeg", passage)
    monkeypatch.setattr(lb, "_tesseract", lambda image: "TASK\nSPECTACLE DISPONIBLE SUR LA TV" if image.stem in "23" else "")


@pytest.mark.parametrize("interrupteur", [None, "1"], ids=["coupe", "mis"])
def test_remede_guid_relit_un_episode_deja_extrait_dont_le_fichier_a_ete_efface(contenu, monkeypatch, interrupteur):
    """F8 : le remède de la mesure, joué dans l'état qu'il décrit (extrait, fichier effacé), et `--guid` passe outre l'interrupteur."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    if interrupteur:
        monkeypatch.setenv("RECO_BANDEAUX", interrupteur)
    _transcrit(contenu)
    state = tne.load_state(SOURCE)
    state["extracted"].append("yt-a")
    tne.save_state(SOURCE, state)
    _poser("yt-a", LU)
    appels: list = []
    _doublures(monkeypatch, appels)

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--guid", "yt-a"]) == 0
    assert appels == [] and _fichier("yt-a") == LU  # le fichier est là : rien n'est relu

    common.bandeaux_path_for(SOURCE, "yt-a").unlink()
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--guid", "yt-a"]) == 0

    assert appels == [URL]
    assert _fichier("yt-a") == {"v": 1, "etat": "lu", "bandeaux": [
        {"debut": 2, "fin": 3, "titre": "TASK", "acces": "SPECTACLE DISPONIBLE SUR LA TV"}]}
    assert tne.load_state(SOURCE)["extracted"] == ["yt-a"]  # la lecture ne défait pas l'extraction


def test_etape_ne_reecrit_pas_l_etat_de_la_chaine_qu_un_passage_a_change_pendant_la_lecture(contenu, monkeypatch):
    """T1-1 : la lecture manuelle dure des minutes sans verrou ; elle ne touche pas à l'état, donc ne le sauve pas."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _transcrit(contenu)
    appels: list = []
    _doublures(monkeypatch, appels)
    telecharger = lb._telecharger

    def telecharger_pendant_un_passage(url, dossier):
        etat = tne.load_state(SOURCE)  # un passage extrait yt-y pendant que la lecture tourne
        etat["extracted"].append("yt-y")
        tne.save_state(SOURCE, etat)
        return telecharger(url, dossier)

    monkeypatch.setattr(lb, "_telecharger", telecharger_pendant_un_passage)

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert appels == [URL] and _fichier("yt-a")["etat"] == "lu"
    assert tne.load_state(SOURCE)["extracted"] == ["yt-y"]


def test_une_a_la_fois_la_transcription_la_plus_ancienne_est_lue_d_abord(contenu, monkeypatch):
    """T1-5 : au-delà de 30 min la transcription part sans bandeaux ; l'épisode le plus proche de la borne passe avant
    celui qui a le moins d'échecs, et avant l'ordre des noms de fichier."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    monkeypatch.setattr(bv, "_maintenant", lambda: T0 + timedelta(minutes=20))
    for guid, minutes in (("yt-a", 15), ("yt-b", 5), ("yt-c", 10)):
        _transcrit(contenu, guid)
        instant = (T0 + timedelta(minutes=minutes)).timestamp()
        os.utime(common.transcript_path_for(SOURCE, guid), (instant, instant))
    _poser("yt-b", {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"})  # le plus ancien est le plus essayé
    _doublures(monkeypatch, [])
    episodes, state = tne._transcrits(SOURCE), tne.load_state(SOURCE)
    assert [e["guid"] for _, e in bv.a_lire(SOURCE, episodes, state)] == ["yt-b", "yt-c", "yt-a"]

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert [_fichier(g) is not None and _fichier(g)["etat"] == "lu" for g in ("yt-a", "yt-b", "yt-c")] == [False, True, False]
