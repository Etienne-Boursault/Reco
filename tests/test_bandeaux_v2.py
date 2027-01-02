"""Tests de `tools/bandeaux_v2.py` — l'interrupteur, la règle « suivi », l'attente, la lecture abandonnée, `a_lire`, `lire`
et le message de l'épisode inconnu (PR-BANDEAUX-JUMELLE, B1).

Demande d'Étienne du 1/12/2026 (« R1 A » : la V2 reçoit les mêmes états que la V1), consigne : « j'ai toujours vu les
bandeaux comme un complément pas comme un remplacement ». Cas repris de `test_traiter_bandeaux.py` de la V1 et adaptés :
la V2 n'a pas encore l'étape `rapprocher` (B2a) ni la sonde câblée (B2b), donc aucun cas ne passe par la ligne de commande ;
l'inscription (`inscrits`) passe par la vraie marque de `rapprochement_bandeaux` (B2a ; B1 la doublait). Attendus écrits en
dur ; aucune horloge : la règle ne dépend que de l'état de la chaîne, de la marque et du fichier de bandeaux. La sonde
`a-rapprocher` (`a_rapprocher`, B2a) a ses cas en bas ; l'étape et la sonde jouées ensemble sont dans
`test_rapprochement_pannes.py` (une ligne par cas du plan § 4).
"""
# ruff: noqa: F811 (la fixture `contenu`, importée de `test_lire_bandeaux`, est demandée par son nom)
from __future__ import annotations

import json
import os
from types import SimpleNamespace

import pytest

import bandeaux_v2 as bv
import common
import lire_bandeaux as lb
import rapprochement_bandeaux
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


@pytest.fixture
def inscrits(contenu):
    """Inscrit un épisode au rapprochement par la vraie marque (`rapprochement_bandeaux.inscrire`, B2a) : `inscrits.add(guid)`."""
    return SimpleNamespace(add=lambda guid: rapprochement_bandeaux.inscrire(SOURCE, guid))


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


# Fichier absent, à reprendre, abîmé (JSON, hors forme, pas en UTF-8) : la lecture reste à faire.
ATTENTES = [
    pytest.param(None, "fichier absent", id="absent"),
    pytest.param(A_REPRENDRE, "à reprendre après 2 essais", id="a-reprendre"),
    pytest.param("{pas du json", "illisible", id="json"),
    pytest.param(json.dumps({"v": 1, "etat": "lu"}), "hors forme", id="hors-forme"),
    pytest.param(LATIN1, "illisible", id="latin1"),
]


# ===== l'interrupteur ========================================================
@pytest.mark.parametrize(("valeur", "attendu"), [("1", True), ("0", False), ("", False), ("oui", False), (None, False)])
def test_l_interrupteur_se_lit_dans_l_environnement_et_seule_la_valeur_1_le_met(monkeypatch, valeur, attendu):
    """R-15 : `os.environ` par défaut, comme la V1 ; `RECO_BANDEAUX` s'appelle ainsi, même nom que dans la V1."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    if valeur is not None:
        monkeypatch.setenv("RECO_BANDEAUX", valeur)

    assert bv.VARIABLE == "RECO_BANDEAUX" and bv.actif() is attendu
    assert bv.actif({"RECO_BANDEAUX": "1"}) is True and bv.actif({}) is False


# ===== la cause ==============================================================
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
    pytest.param("yt-a", {"transcriptStatus": "pending"}, False, False, False, False, id="pas-transcrit"),
    pytest.param("yt-a", {"transcriptStatus": "validated"}, False, False, False, True, id="transcription-validee"),
])
def test_suivi_dit_si_la_chaine_lit_encore_l_episode(contenu, inscrits, guid, champs, extrait, inscrit, finalise, attendu):
    _episode(contenu, guid, **champs)
    if inscrit:
        inscrits.add(guid)
    etat = {"extracted": [guid] * extrait, "finalized": [guid] * finalise}

    assert bv.suivi(SOURCE, _fiche(guid), etat) is attendu


def test_suivi_sans_fichier_de_transcription_est_faux(contenu, inscrits):
    _episode(contenu, "yt-a")
    common.transcript_path_for(SOURCE, "yt-a").unlink()

    assert bv.suivi(SOURCE, _fiche(), _etat()) is False


# ===== attente : le tableau de bord ==========================================
@pytest.mark.parametrize("env", [{}, {"RECO_BANDEAUX": "0"}, {"RECO_BANDEAUX": ""}, {"RECO_BANDEAUX": "oui"}],
                         ids=["absent", "zero", "vide", "oui"])
@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
def test_interrupteur_coupe_rien_n_est_dit_ni_journalise(contenu, inscrits, caplog, env, etat, cause):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    with caplog.at_level("INFO"):
        assert bv.attente(SOURCE, _fiche(), _etat(), env=env) is None

    assert caplog.text == ""


@pytest.mark.parametrize(("etat", "cause"), ATTENTES)
@pytest.mark.parametrize("age_s", [0, 3 * 86400], ids=["a-l-instant", "3-jours"])
def test_attente_dit_la_cause_d_un_episode_suivi_a_tout_age(contenu, inscrits, etat, cause, age_s):
    """Aucune horloge : la transcription d'il y a trois jours attend comme celle d'à l'instant."""
    _episode(contenu, "yt-a")
    passe = os.stat(common.transcript_path_for(SOURCE, "yt-a")).st_mtime - age_s
    os.utime(common.transcript_path_for(SOURCE, "yt-a"), (passe, passe))
    _poser_etat("yt-a", etat)

    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS).startswith(cause)


@pytest.mark.parametrize("etat", [LU, SANS], ids=["lu", "sans"])
def test_attente_ne_dit_rien_d_un_fichier_lu_ou_sans(contenu, inscrits, etat):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS) is None


def test_attente_ne_dit_rien_d_un_fichier_inaccessible(contenu, inscrits, monkeypatch):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", LU)
    monkeypatch.setattr(common, "read_json", _echoue(PermissionError("refusé")))

    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS) is None


@pytest.mark.parametrize(("extrait", "inscrit", "finalise", "attendu"), [
    (True, False, False, None),
    (True, True, False, "fichier absent"),
    (False, False, True, None),
])
def test_attente_suit_la_regle_suivi(contenu, inscrits, extrait, inscrit, finalise, attendu):
    _episode(contenu, "yt-a")
    if inscrit:
        inscrits.add("yt-a")

    assert bv.attente(SOURCE, _fiche(), _etat(extrait, finalise), env=MIS) == attendu


def test_attente_etat_illisible_dit_inconnu_seulement_quand_la_lecture_reste_a_faire(contenu, inscrits):
    _episode(contenu, "yt-a")

    assert bv.attente(SOURCE, _fiche(), None, env=MIS) == "inconnu"
    _poser("yt-a", LU)
    assert bv.attente(SOURCE, _fiche(), None, env=MIS) is None


def test_attente_sans_fiche_ou_pas_transcrit_ne_dit_rien(contenu, inscrits):
    _episode(contenu, "yt-a", transcriptStatus="pending")

    assert bv.attente(SOURCE, None, _etat(), env=MIS) is None
    assert bv.attente(SOURCE, _fiche(), _etat(), env=MIS) is None
    assert bv.attente(SOURCE, _fiche(), None, env=MIS) is None


# ===== lecture abandonnée ====================================================
@pytest.mark.parametrize(("etat", "raison"), [
    pytest.param(A_REPRENDRE, "429", id="a-reprendre"),
    pytest.param("{pas du json", "illisible", id="abime"),
])
@pytest.mark.parametrize(("extrait", "finalise"), [(True, False), (False, True)],
                         ids=["extrait-sans-inscription", "finalise"])
def test_lecture_abandonnee_quand_la_chaine_ne_suit_plus_l_episode(contenu, inscrits, etat, raison, extrait, finalise):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    dit = bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat(extrait, finalise))

    assert dit.startswith(raison)


@pytest.mark.parametrize("etat", [None, LU, SANS], ids=["absent", "lu", "sans"])
def test_pas_de_lecture_abandonnee_sans_fichier_a_reprendre(contenu, inscrits, etat):
    _episode(contenu, "yt-a")
    _poser_etat("yt-a", etat)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat(finalise=True)) is None


def test_pas_de_lecture_abandonnee_tant_que_l_episode_est_suivi(contenu, inscrits):
    _episode(contenu, "yt-a")
    _poser("yt-a", A_REPRENDRE)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat()) is None


def test_un_etat_de_la_chaine_illisible_dit_le_suivi_inconnu_au_lieu_de_promettre_la_reprise(contenu, inscrits):
    _episode(contenu, "yt-a")
    _poser("yt-a", A_REPRENDRE)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), None) == "état de la chaîne illisible ou absent : suivi inconnu"
    _poser("yt-a", LU)
    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), None) is None


def test_pas_de_lecture_abandonnee_pour_un_episode_hors_youtube(contenu, inscrits):
    _episode(contenu, "yt-a", transcriptSource="acast")
    _poser("yt-a", A_REPRENDRE)

    assert bv.lecture_abandonnee(SOURCE, "yt-a", _fiche(), _etat(finalise=True)) is None


# ===== a_lire : la sonde `a-lire-bandeaux` ===================================
def test_a_lire_rend_un_episode_extrait_et_inscrit_que_la_copie_aurait_ecarte(contenu, inscrits):
    """Le contournement du filtre de la copie, qui écarte tout épisode de `extracted` : on lui passe `extracted` vide."""
    _episode(contenu, "yt-a")
    inscrits.add("yt-a")
    etat = _etat(extrait=True)

    assert lb.a_lire(SOURCE, tne._transcrits(SOURCE), etat) == []
    assert [e["guid"] for _, e in bv.a_lire(SOURCE, tne._transcrits(SOURCE), etat, env=MIS)] == ["yt-a"]


def test_a_lire_ne_rend_ni_un_extrait_sans_inscription_ni_un_finalise(contenu, inscrits):
    _episode(contenu, "yt-a")

    assert bv.a_lire(SOURCE, tne._transcrits(SOURCE), _etat(extrait=True), env=MIS) == []
    inscrits.add("yt-a")
    assert bv.a_lire(SOURCE, tne._transcrits(SOURCE), _etat(extrait=True, finalise=True), env=MIS) == []


def test_a_lire_interrupteur_coupe_ne_rend_rien_et_ne_lit_aucun_fichier(contenu, inscrits, monkeypatch):
    _episode(contenu, "yt-a")
    monkeypatch.setattr(lb, "_etat", _echoue(AssertionError("rien ne se lit interrupteur coupé")))

    assert bv.a_lire(SOURCE, tne._transcrits(SOURCE), _etat(), env={}) == []


def test_a_lire_rend_le_moins_essaye_d_abord(contenu, inscrits):
    """L'ordre est celui de la copie (sans échec d'abord, puis les moins essayés)."""
    for guid in ("yt-a", "yt-b"):
        _episode(contenu, guid)
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429"})
    _poser("yt-b", {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"})

    assert [e["guid"] for _, e in bv.a_lire(SOURCE, tne._transcrits(SOURCE), _etat(), env=MIS)] == ["yt-b", "yt-a"]


def test_a_lire_avec_guid_passe_outre_l_interrupteur_et_le_suivi_pour_la_mesure(contenu, inscrits):
    _episode(contenu, "yt-a")
    etat = _etat(extrait=True)  # extrait, jamais inscrit : la chaîne ne le suit pas

    assert bv.a_lire(SOURCE, tne._transcrits(SOURCE), etat, env={}) == []
    assert [e["guid"] for _, e in bv.a_lire(SOURCE, tne._transcrits(SOURCE), etat, "yt-a", env={})] == ["yt-a"]
    assert bv.a_lire(SOURCE, tne._transcrits(SOURCE), etat, env=MIS) == []


# ===== lire : l'étape `lire-bandeaux` =========================================
def test_lire_interrupteur_coupe_ne_lit_rien_et_rend_0(contenu, inscrits, monkeypatch, caplog):
    _episode(contenu, "yt-a")
    monkeypatch.setattr(lb, "_telecharger", _echoue(AssertionError("rien ne doit se télécharger")))

    with caplog.at_level("INFO"):
        code = bv.lire(SOURCE, _etat(), tne._transcrits(SOURCE), une=True, env={})

    assert code == 0 and _fichier("yt-a") is None and "RECO_BANDEAUX" in caplog.text


def test_lire_interrupteur_mis_lit_un_episode_extrait_et_inscrit_sans_defaire_l_extraction(contenu, inscrits, monkeypatch):
    _episode(contenu, "yt-a")
    inscrits.add("yt-a")
    appels: list = []
    _doublures(monkeypatch, appels)
    etat = _etat(extrait=True)

    assert bv.lire(SOURCE, etat, tne._transcrits(SOURCE), une=True, env=MIS) == 0

    assert appels == [URL] and _fichier("yt-a")["etat"] == "lu"
    assert etat["extracted"] == ["yt-a"]  # la copie reçoit un autre état : le nôtre garde son extraction


def test_lire_ne_lit_ni_un_episode_extrait_sans_inscription_ni_un_finalise(contenu, inscrits, monkeypatch):
    _episode(contenu, "yt-a")
    appels: list = []
    _doublures(monkeypatch, appels)

    assert bv.lire(SOURCE, _etat(extrait=True), tne._transcrits(SOURCE), une=True, env=MIS) == 0
    inscrits.add("yt-a")
    assert bv.lire(SOURCE, _etat(extrait=True, finalise=True), tne._transcrits(SOURCE), une=True, env=MIS) == 0

    assert appels == [] and _fichier("yt-a") is None


@pytest.mark.parametrize("env", [{}, MIS], ids=["coupe", "mis"])
def test_lire_avec_guid_relit_un_episode_extrait_dont_le_fichier_a_ete_efface(contenu, inscrits, monkeypatch, env):
    """Le remède de la mesure, joué dans l'état qu'il décrit (extrait, fichier effacé) : `--guid` passe outre l'interrupteur."""
    _episode(contenu, "yt-a")
    _poser("yt-a", LU)
    appels: list = []
    _doublures(monkeypatch, appels)
    etat = _etat(extrait=True)

    assert bv.lire(SOURCE, etat, tne._transcrits(SOURCE), guid="yt-a", env=env) == 0
    assert appels == [] and _fichier("yt-a") == LU  # le fichier est là : rien n'est relu

    common.bandeaux_path_for(SOURCE, "yt-a").unlink()
    assert bv.lire(SOURCE, etat, tne._transcrits(SOURCE), guid="yt-a", env=env) == 0

    assert appels == [URL] and _fichier("yt-a")["etat"] == "lu"
    assert etat["extracted"] == ["yt-a"]


# ===== l'épisode inconnu : une seule fonction pour la clé et le message (R-10) =========================
def test_inconnu_donne_la_cle_et_le_message_de_l_episode():
    assert bv.inconnu({"guid": "yt-a", "title": "Titre yt-a"}, "fichier de bandeaux inaccessible") == (
        "rapprochement:yt-a",
        "⚠️ Rapprochement des bandeaux impossible pour « Titre yt-a » : fichier de bandeaux inaccessible")


def test_inconnu_sans_titre_nomme_l_episode_par_son_guid():
    assert bv.inconnu({"guid": "yt-a"}, "marque illisible")[1].endswith("pour « yt-a » : marque illisible")
    assert bv.inconnu({"guid": "yt-a", "title": ""}, "x")[1] == "⚠️ Rapprochement des bandeaux impossible pour « yt-a » : x"
