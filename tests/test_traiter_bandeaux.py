"""Tests de `tools/bandeaux_v1.py` — l'interrupteur, la sonde, la règle « suivi » et la lecture découplée de l'extraction.

Demande d'Étienne du 1/12/2026 (« Tu peux ajouter la lecture des bandeaux à la v1 aussi ? »), consigne : « j'ai toujours
vu les bandeaux comme un complément pas comme un remplacement », puis « R1 A » du même jour : l'extraction de l'audio
n'attend plus jamais la lecture de l'écran. Attendus écrits en dur ; aucune horloge : la règle ne dépend que de l'état de
la chaîne, de la marque du rapprochement et du fichier de bandeaux. Les cas qui passent par la ligne de commande sont à la
fin.
"""
# ruff: noqa: F811 (la fixture `contenu`, importée de `test_lire_bandeaux`, est demandée par son nom)
from __future__ import annotations

import json
import os

import pytest

import bandeaux_v1 as bv
import common
import lire_bandeaux as lb
import rapprochement_bandeaux as rap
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

MIS = {"RECO_BANDEAUX": "1"}
LATIN1 = b'{"v": 1, "etat": "sans", "raison": "caf\xe9"}'
LU = {"v": 1, "etat": "lu", "bandeaux": []}
SANS = {"v": 1, "etat": "sans", "raison": "pas de vidéo"}
A_REPRENDRE = {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429"}


def _poser_etat(guid: str, etat) -> None:
    """`None` : pas de fichier ; des octets : tels quels ; sinon `_poser`."""
    if isinstance(etat, bytes):
        chemin = common.bandeaux_path_for(SOURCE, guid)
        chemin.parent.mkdir(parents=True, exist_ok=True)
        chemin.write_bytes(etat)
    elif etat is not None:
        _poser(guid, etat)


def _etat(extrait: bool = False, finalise: bool = False) -> dict:
    """L'état de la chaîne, tel que `load_state` le rend, avec `yt-a` extrait ou finalisé s'il y a lieu."""
    etat = tne.load_state(SOURCE)
    if extrait:
        etat["extracted"].append("yt-a")
    if finalise:
        etat["finalized"].append("yt-a")
    return etat


def _fiche(guid: str = "yt-a") -> dict:
    return json.loads((common.EPISODES_DIR / SOURCE / f"{common.slugify(guid)}.json").read_text(encoding="utf-8"))


# Fichier absent, à reprendre, abîmé (JSON, hors forme, pas en UTF-8) : la lecture reste à faire.
ATTENTES = [
    pytest.param(None, "fichier absent", id="absent"),
    pytest.param(A_REPRENDRE, "à reprendre après 2 essais", id="a-reprendre"),
    pytest.param("{pas du json", "illisible", id="json"),
    pytest.param(json.dumps({"v": 1, "etat": "lu"}), "hors forme", id="hors-forme"),
    pytest.param(LATIN1, "illisible", id="latin1"),
]


@pytest.mark.parametrize(("essais", "attendu"), [(1, "à reprendre après 1 essai"), (2, "à reprendre après 2 essais")])
def test_la_cause_accorde_essai_au_nombre(contenu, essais, attendu):
    _episode(contenu, "yt-a")
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": essais, "raison": "429"})

    assert bv._cause(SOURCE, "yt-a") == attendu


# ===== la règle « suivi » ====================================================
@pytest.mark.parametrize(("guid", "champs", "extrait", "inscrit", "finalise", "attendu"), [
    pytest.param("yt-a", {}, False, False, False, True, id="transcrit-pas-extrait"),
    pytest.param("yt-a", {}, True, False, False, False, id="extrait-sans-inscription"),
    pytest.param("yt-a", {}, True, True, False, True, id="extrait-et-inscrit"),
    pytest.param("yt-a", {}, True, True, True, False, id="extrait-inscrit-finalise"),
    pytest.param("yt-a", {}, False, False, True, False, id="pas-extrait-mais-finalise"),
    pytest.param("S6-E01", {}, False, False, False, False, id="acast"),
    pytest.param("yt-a", {"transcriptStatus": "pending"}, False, False, False, True, id="pas-transcrit"),
    pytest.param("yt-a", {"youtubeUrl": None}, False, False, False, False, id="sans-video"),
    pytest.param("yt-a", {"transcriptStatus": "validated"}, False, False, False, True, id="transcription-validee"),
])
def test_suivi_dit_si_la_chaine_lit_encore_l_episode(contenu, guid, champs, extrait, inscrit, finalise, attendu):
    _episode(contenu, guid, **champs)
    if inscrit:
        rap.inscrire(SOURCE, guid)
    etat = {"extracted": [guid] * extrait, "finalized": [guid] * finalise}

    assert bv.suivi(SOURCE, _fiche(guid), etat) is attendu


def _detecte(contenu, guid: str = "yt-a") -> None:
    """Un épisode tel que la détection l'écrit : sa vidéo, ni transcription, ni `transcriptSource`."""
    _episode(contenu, guid, transcriptStatus="none")
    fiche = _fiche(guid)
    del fiche["transcriptSource"]
    (common.EPISODES_DIR / SOURCE / f"{common.slugify(guid)}.json").write_text(json.dumps(fiche), encoding="utf-8")
    common.transcript_path_for(SOURCE, guid).unlink()


def test_suivi_part_de_la_detection_sans_attendre_la_transcription(contenu):
    """Demande d'Étienne du 4/12/2026 : lire les bandeaux en parallèle de la transcription, dès la détection."""
    _detecte(contenu)

    assert bv.suivi(SOURCE, _fiche(), _etat()) is True


def test_la_sonde_et_la_lecture_lisent_un_episode_tout_juste_detecte(contenu, monkeypatch):
    """La transcription posera `transcriptSource: youtube` (la vidéo d'abord) : la lecture le suppose, sans l'écrire."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _detecte(contenu)
    avant = _fiche()
    appels: list = []
    _doublures(monkeypatch, appels)

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert appels == [URL] and _fichier("yt-a")["etat"] == "lu"
    assert _fiche() == avant  # la fiche de l'épisode n'est pas touchée
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_un_episode_transcrit_depuis_acast_n_est_pas_lu_mais_marque_sans(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a", transcriptSource="acast")
    appels: list = []
    _doublures(monkeypatch, appels)

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert appels == [] and _fichier("yt-a")["etat"] == "sans"


# ===== ligne 1 : interrupteur coupé =========================================
@pytest.mark.parametrize("env", [{}, {"RECO_BANDEAUX": "0"}, {"RECO_BANDEAUX": ""}, {"RECO_BANDEAUX": "oui"}],
                         ids=["absent", "zero", "vide", "oui"])
@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
def test_interrupteur_coupe_rien_n_est_dit_ni_journalise(contenu, caplog, env, etat, cause):
    """Seule la valeur « 1 » met l'interrupteur (comme `RECO_SORTIES_ANNONCEES`) ; coupé, le comportement d'avant."""
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    with caplog.at_level("INFO"):
        assert bv.attente(SOURCE, _fiche(), _etat(), env=env) is None

    assert caplog.text == ""


# ===== l'extraction n'attend plus jamais les bandeaux ========================
@pytest.mark.parametrize("interrupteur", [None, "1"], ids=["coupe", "mis"])
@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
def test_a_extraire_rend_l_episode_sans_lire_ni_attendre_les_bandeaux(contenu, monkeypatch, interrupteur, etat, cause):
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    if interrupteur:
        monkeypatch.setenv("RECO_BANDEAUX", interrupteur)
    _episode(contenu, "yt-a")  # transcrit à l'instant : l'ancienne attente de 30 min aurait retenu l'épisode
    _poser_etat("yt-a", etat)
    for nom in ("_etat", "fichier_bandeaux", "bandeaux_lus"):
        monkeypatch.setattr(lb, nom, _echoue(AssertionError(f"{nom} ne se lit pas à l'extraction")))

    assert [e["guid"] for _, e in tne.a_extraire(SOURCE, tne.load_state(SOURCE))] == ["yt-a"]


# ===== lecture : quels épisodes =============================================
def _extrait_inscrit(contenu, guid="yt-a", *, inscrit=True):
    """Un épisode transcrit, déjà extrait, inscrit ou non au rapprochement."""
    _episode(contenu, guid)
    etat = tne.load_state(SOURCE)
    etat["extracted"].append(guid)
    tne.save_state(SOURCE, etat)
    if inscrit:
        rap.inscrire(SOURCE, guid)


def test_la_sonde_et_la_lecture_lisent_un_episode_extrait_et_inscrit(contenu, monkeypatch):
    """Le contournement du filtre de la copie, qui écarte tout épisode de `extracted` : on lui passe `extracted` vide."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _extrait_inscrit(contenu)
    episodes, etat = tne._transcrits(SOURCE), tne.load_state(SOURCE)
    assert etat["extracted"] == ["yt-a"]
    appels: list = []
    _doublures(monkeypatch, appels)

    assert [e["guid"] for _, e in bv.a_lire(SOURCE, episodes, etat, env=MIS)] == ["yt-a"]
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert appels == [URL] and _fichier("yt-a")["etat"] == "lu"
    assert tne.load_state(SOURCE)["extracted"] == ["yt-a"]  # la lecture ne défait pas l'extraction
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_la_sonde_et_la_lecture_ne_lisent_pas_un_episode_extrait_sans_inscription(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _extrait_inscrit(contenu, inscrit=False)
    appels: list = []
    _doublures(monkeypatch, appels)

    assert bv.a_lire(SOURCE, tne._transcrits(SOURCE), tne.load_state(SOURCE), env=MIS) == []
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert appels == [] and _fichier("yt-a") is None


def test_la_sonde_et_la_lecture_ne_lisent_pas_un_episode_finalise(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _extrait_inscrit(contenu)
    etat = tne.load_state(SOURCE)
    etat["finalized"].append("yt-a")
    tne.save_state(SOURCE, etat)
    appels: list = []
    _doublures(monkeypatch, appels)

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert appels == []


def test_une_lit_l_episode_le_moins_essaye_d_abord(contenu, monkeypatch):
    """L'ordre est celui de la copie (sans échec d'abord, puis les moins essayés) : plus d'ordre par âge."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    for guid in ("yt-a", "yt-b"):
        _episode(contenu, guid)
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429"})
    _poser("yt-b", {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"})
    _doublures(monkeypatch, [])
    episodes, etat = tne._transcrits(SOURCE), tne.load_state(SOURCE)
    assert [e["guid"] for _, e in bv.a_lire(SOURCE, episodes, etat)] == ["yt-b", "yt-a"]

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert [_fichier(g)["etat"] for g in ("yt-a", "yt-b")] == ["a-reprendre", "lu"]


# ===== attente : le tableau de bord ========================================
@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
@pytest.mark.parametrize("age_s", [0, 3 * 86400], ids=["a-l-instant", "3-jours"])
def test_attente_dit_la_cause_d_un_episode_suivi_a_tout_age(contenu, etat, cause, age_s):
    """Plus d'horloge : la transcription d'il y a trois jours attend comme celle d'à l'instant."""
    _episode(contenu, "yt-a")
    passe = os.stat(common.transcript_path_for(SOURCE, "yt-a")).st_mtime - age_s
    os.utime(common.transcript_path_for(SOURCE, "yt-a"), (passe, passe))
    _poser_etat("yt-a", etat)

    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS).startswith(cause)


@pytest.mark.parametrize("etat", [LU, SANS], ids=["lu", "sans"])
def test_attente_ne_dit_rien_d_un_fichier_lu_ou_sans(contenu, etat):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS) is None


def test_attente_ne_dit_rien_d_un_fichier_inaccessible(contenu, monkeypatch):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", LU)
    monkeypatch.setattr(common, "read_json", _echoue(PermissionError("refusé")))

    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS) is None


@pytest.mark.parametrize(("extrait", "inscrit", "finalise", "attendu"), [
    (True, False, False, None),
    (True, True, False, "fichier absent"),
    (False, False, True, None),
])
def test_attente_suit_la_regle_suivi(contenu, extrait, inscrit, finalise, attendu):
    _episode(contenu, "yt-a")
    if inscrit:
        rap.inscrire(SOURCE, "yt-a")

    assert bv.attente(SOURCE, _fiche(), _etat(extrait, finalise), env=MIS) == attendu


def test_attente_etat_illisible_dit_inconnu_seulement_quand_la_lecture_reste_a_faire(contenu):
    _episode(contenu, "yt-a")

    assert bv.attente(SOURCE, _fiche(), None, env=MIS) == "inconnu"
    _poser("yt-a", LU)
    assert bv.attente(SOURCE, _fiche(), None, env=MIS) is None


def test_attente_sans_fiche_ou_sans_video_ne_dit_rien(contenu):
    _episode(contenu, "yt-a", youtubeUrl=None)

    assert bv.attente(SOURCE, None, _etat(), env=MIS) is None
    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS) is None
    assert bv.attente(SOURCE, _fiche(), None, env=MIS) is None


def test_attente_d_un_episode_tout_juste_detecte(contenu):
    _detecte(contenu)

    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS) == "fichier absent"


# ===== lecture abandonnée ==================================================
@pytest.mark.parametrize(("etat", "raison"), [
    pytest.param(A_REPRENDRE, "429", id="a-reprendre"),
    pytest.param("{pas du json", "illisible", id="abime"),
])
@pytest.mark.parametrize(("extrait", "finalise"), [(True, False), (False, True)], ids=["extrait-sans-inscription", "finalise"])
def test_lecture_abandonnee_quand_la_chaine_ne_suit_plus_l_episode(contenu, etat, raison, extrait, finalise):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    dit = bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat(extrait, finalise))

    assert dit.startswith(raison)


@pytest.mark.parametrize("etat", [None, LU, SANS], ids=["absent", "lu", "sans"])
def test_pas_de_lecture_abandonnee_sans_fichier_a_reprendre(contenu, etat):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat(finalise=True)) is None


def test_pas_de_lecture_abandonnee_tant_que_l_episode_est_suivi(contenu):
    _episode(contenu, "yt-a")
    _poser("yt-a", A_REPRENDRE)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat()) is None


def test_un_etat_de_la_chaine_illisible_dit_le_suivi_inconnu_au_lieu_de_promettre_la_reprise(contenu):
    _episode(contenu, "yt-a")
    _poser("yt-a", A_REPRENDRE)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), None) == "état de la chaîne illisible ou absent : suivi inconnu"
    _poser("yt-a", LU)
    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), None) is None


def test_pas_de_lecture_abandonnee_pour_un_episode_hors_youtube(contenu):
    _episode(contenu, "yt-a", transcriptSource="acast")
    _poser("yt-a", A_REPRENDRE)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat(finalise=True)) is None


# ===== la sonde et les étapes ===============================================
def test_sonde_interrupteur_coupe_repond_3_meme_avec_un_episode_a_lire(contenu, monkeypatch):
    """« rien à lire » est 3, un code que `docker compose run` ne rend pas (il rend 1 quand le démon ne répond pas)."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _episode(contenu, "yt-a")

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_sonde_interrupteur_coupe_ne_lit_pas_les_fiches_d_episode(contenu, monkeypatch):
    """Une fiche illisible ne fait pas rendre 2 à la sonde d'une fonction éteinte."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _episode(contenu, "yt-a").write_text("{pas du json", encoding="utf-8")

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_sonde_interrupteur_mis_repond_0_puis_3_quand_le_fichier_est_la(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3
    _episode(contenu, "yt-a")
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    _poser("yt-a", LU)
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_une_sonde_autre_que_celle_des_bandeaux_garde_le_code_1_pour_rien(contenu):
    assert tne.main(["a-publier", "--source", SOURCE]) == 1


def test_a_lire_avec_guid_passe_outre_l_interrupteur_et_le_suivi_pour_la_mesure(contenu):
    _extrait_inscrit(contenu, inscrit=False)
    episodes = tne._transcrits(SOURCE)
    state = tne.load_state(SOURCE)

    assert bv.a_lire(SOURCE, episodes, state, env={}) == []
    assert [e["guid"] for _, e in bv.a_lire(SOURCE, episodes, state, "yt-a", env={})] == ["yt-a"]
    assert bv.a_lire(SOURCE, episodes, state, env=MIS) == []


def test_sonde_en_panne_rend_2_et_le_journal_dit_laquelle(contenu, monkeypatch, caplog):
    """Une exception non rattrapée rendrait 1 : la panne ne doit être ni « rien à lire » (3) ni un code de Docker."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    monkeypatch.setattr(tne, "_youtube_episodes", _echoue(OSError("disque")))

    with caplog.at_level("ERROR"):
        assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 2

    assert "a-lire-bandeaux" in caplog.text and "OSError" in caplog.text and "disque" in caplog.text


def test_une_autre_sonde_en_panne_se_comporte_comme_avant(contenu, monkeypatch):
    monkeypatch.setitem(tne.SONDES, "a-publier", ("à publier", _echoue(ZeroDivisionError("bogue"))))

    with pytest.raises(ZeroDivisionError):
        tne.main(["a-publier", "--source", SOURCE])


def test_etape_interrupteur_coupe_ne_lit_rien_et_rend_0(contenu, monkeypatch, caplog):
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _episode(contenu, "yt-a")
    monkeypatch.setattr(lb, "_telecharger", _echoue(AssertionError("rien ne doit se télécharger")))

    with caplog.at_level("INFO"):
        assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert _fichier("yt-a") is None and "RECO_BANDEAUX" in caplog.text


def test_etape_interrupteur_mis_lit_un_seul_episode_avec_une(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a", transcriptSource="acast")
    _episode(contenu, "yt-b", transcriptSource="acast")

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert [_fichier(g) is not None for g in ("yt-a", "yt-b")].count(True) == 1


def _doublures(monkeypatch, appels: list) -> None:
    """Une lecture qui réussit : un bandeau à la seconde 2 et 3, sans réseau ni binaire."""
    def telecharger(url, dossier):
        appels.append(url)
        return dossier / "video.mp4"

    def passage(video, dossier):
        for seconde in (1, 2, 3, 4):
            (dossier / f"{seconde}.ppm").write_bytes(b"image")
        return [0, 0, 30, 30, 0, 0]

    monkeypatch.setattr(lb, "_telecharger", telecharger)
    monkeypatch.setattr(lb, "_passage_ffmpeg", passage)
    monkeypatch.setattr(lb, "_tesseract", lambda image: "TASK\nSPECTACLE DISPONIBLE SUR LA TV" if image.stem in "23" else "")


@pytest.mark.parametrize("interrupteur", [None, "1"], ids=["coupe", "mis"])
def test_remede_guid_relit_un_episode_deja_extrait_dont_le_fichier_a_ete_efface(contenu, monkeypatch, interrupteur):
    """Le remède de la mesure, joué dans l'état qu'il décrit (extrait, fichier effacé), et `--guid` passe outre l'interrupteur."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    if interrupteur:
        monkeypatch.setenv("RECO_BANDEAUX", interrupteur)
    _extrait_inscrit(contenu, inscrit=False)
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
    """La lecture manuelle dure des minutes sans verrou ; elle ne touche pas à l'état, donc ne le sauve pas."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a")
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
