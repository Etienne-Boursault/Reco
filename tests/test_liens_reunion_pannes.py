"""Les pannes et les reprises de la réunion des liens (plan 2c-3, § 6.3 et § 7.2, 2c-3b).

C4 : une panne de lecture ou d'écriture laisse l'épisode à reprendre ; une
donnée illisible ou refusée diffère la fiche, et l'épisode est finalisé. La
réunion n'a pas d'état d'une tentative à l'autre : une reprise relit,
recalcule, écrit en valeur, et les journaux ne se doublent pas. D13 : avec la
variable, une erreur d'import des modules de la réunion est une erreur
d'environnement de toute l'étape.
"""
from __future__ import annotations

import contextlib
import sys
from types import SimpleNamespace

import pytest

import _reunion_corpus as rc
import depot_oeuvres
import liens_avant_relecture as lar
import liens_journaux as lj
import liens_reunion
import traiter_nouveaux_episodes as tne
from _reunion_corpus import DZ, GUID, SOURCE, L

A1, A2 = DZ + "album/1", DZ + "album/2"
OK = SimpleNamespace(refused=False, errors=[], drafts=[], items_created=[], items_reused=[], mentions_created=[],
                     signalements=[])
_PASSES = ("oeuvre", "fiches", "video", "wikidata", "boutique", "plateformes", "jeux", "youtube_music")


@pytest.fixture
def chaine(contenu, role_pipeline, monkeypatch):
    import common
    for nom, sous in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("OUTPUT_DIR", "output"),
                      ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, nom, contenu / sous)
    rc.ecrire(contenu / "episodes" / SOURCE / f"{GUID}.json", {"sourceId": SOURCE, "guid": GUID, "title": "Un"})
    monkeypatch.setenv(lar.VARIABLE, "1")
    return contenu


def _rien(*_a):
    return SimpleNamespace(servies=[], linked=[], outcomes=[])


def finaliser(state, inbox, lock=contextlib.nullcontext):
    return tne.finaliser(SOURCE, inbox.append, state, liens=_rien, publier=lambda *_a, **_k: OK, lock=lock,
                         **{p: _rien for p in _PASSES})


def reunir(**k):
    return liens_reunion.reunir(SOURCE, {"ubm-1", "ubm-2"}, regles=True, ajoutes={}, **k)


def _deux_fiches():
    rc.fiche()
    rc.fiche("f2")
    rc.oeuvre("ubm-1", "f1", links=[L(DZ + "search/a"), L(A1)])
    rc.oeuvre("ubm-2", "f2", links=[L(DZ + "fr/album/2")])


def _journaux():
    return len(lj.lire(lj.RETRAITS)[0]), len(lj.lire(lj.ADRESSES)[0])


# --- Les pannes d'écriture : l'épisode est repris ---------------------------------------------------

def test_c4_une_panne_d_ecriture_de_la_fiche_1_n_empeche_pas_la_2_et_l_episode_est_repris(chaine, monkeypatch):
    _deux_fiches()
    state, inbox = tne.load_state(SOURCE), []
    state[tne.AJOUTS_DES_PASSES] = {GUID: {"ubm-1": [A1]}}
    vraie = depot_oeuvres.DepotJson.ecrire_fiche
    with monkeypatch.context() as m:
        m.setattr(depot_oeuvres.DepotJson, "ecrire_fiche", lambda self, s, i, d: (
            (_ for _ in ()).throw(OSError("disque plein")) if i == "f1" else vraie(self, s, i, d)))
        assert finaliser(state, inbox) == 0
    assert state["finalized"] == [] and state[tne.AJOUTS_DES_PASSES] == {GUID: {"ubm-1": [A1]}}
    assert rc.liens_de("f1") is None and rc.liens_de("f2") == [{"url": A2, "label": "Deezer", "etat": "non-verifie"}]  # N2-1
    assert inbox[0].startswith("⚠️ Finalisation à reprendre pour « Un » : réunion des liens en panne (f1 : disque plein)")
    assert f"R-L5 : 1 adresse(s) réécrite(s) en forme fixe sur la fiche, à vérifier dans un navigateur : `f2` `{DZ}fr/album/2` → `{A2}`" in inbox[0]
    journaux = _journaux()
    assert finaliser(state, inbox) == 0  # au tour suivant
    assert state["finalized"] == [GUID] and rc.liens_de("f1") == [{"url": A1, "label": "Deezer"}]
    assert _journaux() == journaux == (1, 1)  # aucune ligne doublée
    assert tne.AJOUTS_DES_PASSES not in state


def test_c10_une_panne_du_journal_des_retraits_laisse_la_fiche_et_la_reprise_ne_double_rien(chaine, monkeypatch):
    _deux_fiches()
    with monkeypatch.context() as m:
        vraie = lj.ajouter_retraits
        m.setattr(lj, "ajouter_retraits", lambda lignes, **k: (
            (_ for _ in ()).throw(OSError("journal en lecture seule")) if lignes else vraie(lignes, **k)))
        r = reunir()
    assert not r.ok and r.pannes == [("f1", "journal des liens : journal en lecture seule")]
    assert rc.liens_de("f1") is None and r.ecrites == ["f2"]
    r = reunir()
    assert r.ok and r.ecrites == ["f1"] and _journaux() == (1, 1)


def test_c4_une_coupure_entre_les_journaux_et_la_fiche_se_reprend_sans_doublon(chaine, monkeypatch):
    import ecrire_oeuvre
    _deux_fiches()
    vraie = ecrire_oeuvre.ecrire_oeuvre

    def coupee(*a, simuler=False, **k):
        if not simuler:
            raise KeyboardInterrupt("processus coupé")
        return vraie(*a, simuler=True, **k)

    with monkeypatch.context() as m:
        m.setattr(ecrire_oeuvre, "ecrire_oeuvre", coupee)
        with pytest.raises(KeyboardInterrupt):
            reunir()
    assert rc.liens_de("f1") is None and _journaux() == (1, 0)  # la ligne décrit ce qui n'a pas eu lieu
    assert reunir().ecrites == ["f1", "f2"] and _journaux() == (1, 1)


@pytest.mark.parametrize("ou", ["fiche", "mentions", "scandir", "etat", "simulation", "ecriture"])
def test_d26_une_panne_de_lecture_ou_d_ecriture_rend_ok_faux(chaine, monkeypatch, ou):
    import ecrire_oeuvre
    _deux_fiches()
    panne = depot_oeuvres.LectureEnPanne("accès refusé")
    vraie = ecrire_oeuvre.ecrire_oeuvre
    if ou == "fiche":
        monkeypatch.setattr(depot_oeuvres.DepotJson, "lire_fiche", lambda *_a: (_ for _ in ()).throw(panne))
    elif ou == "mentions":
        monkeypatch.setattr(depot_oeuvres.DepotJson, "mentions", lambda *_a: (_ for _ in ()).throw(panne))
    elif ou == "scandir":
        monkeypatch.setattr(depot_oeuvres.os, "scandir", lambda *_a: (_ for _ in ()).throw(PermissionError("refus")))
    elif ou == "etat":
        monkeypatch.setattr(lj, "etat_des_journaux", lambda: (_ for _ in ()).throw(OSError("journal illisible")))
    else:
        monkeypatch.setattr(ecrire_oeuvre, "ecrire_oeuvre", lambda *a, simuler=False, **k: (
            (_ for _ in ()).throw(OSError("disque")) if simuler == (ou == "simulation") else vraie(*a, simuler=simuler, **k)))
    r = reunir()
    assert not r.ok and r.pannes and r.ecrites == []


# --- Les données illisibles ou refusées : la fiche est différée ----------------------------------

def test_c4_des_mentions_illisibles_different_toutes_les_fiches_et_l_episode_est_finalise(chaine):
    _deux_fiches()
    (rc.common.MENTIONS_DIR / SOURCE / "casse.json").write_text("{", encoding="utf-8")
    state, inbox = tne.load_state(SOURCE), []
    assert finaliser(state, inbox) == 0 and state["finalized"] == [GUID]
    assert rc.liens_de("f1") is None and "`*` (mentions ou cartes illisibles : mention illisible casse.json" in inbox[0]


@pytest.mark.parametrize(("casse", "cause"), [
    ("json", "fiche ou cartes illisibles"), ("absente", "fiche absente"), ("refus", "fiche refusée : "),
])
def test_c4_une_fiche_illisible_absente_ou_refusee_est_differee(chaine, monkeypatch, casse, cause):
    _deux_fiches()
    chemin = rc.common.ITEMS_DIR / SOURCE / "f1.json"
    if casse == "json":
        chemin.write_text("{", encoding="utf-8")
    elif casse == "absente":
        chemin.unlink()
    else:
        rc.fiche(types=[])  # au moins un type est attendu : la commande refuse
    r = reunir()
    assert r.ok and r.ecrites == ["f2"] and r.a_corriger[0][0] == "f1" and r.a_corriger[0][1].startswith(cause)


def test_une_carte_ecartee_entre_les_deux_lectures_ne_fait_rien_ecrire(chaine, monkeypatch):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    vraies = depot_oeuvres.DepotJson.cartes
    lectures = []

    def cartes(self, source_id, ids):
        lectures.append(1)
        lues = vraies(self, source_id, ids)
        return lues if len(lectures) == 1 else {k: (p, {**d, "status": "discarded"}) for k, (p, d) in lues.items()}

    monkeypatch.setattr(depot_oeuvres.DepotJson, "cartes", cartes)
    r = liens_reunion.reunir(SOURCE, {"ubm-1"}, regles=True, ajoutes={})
    assert r.ok and r.ecrites == [] and rc.liens_de() is None


# --- L'éditeur entre deux tentatives (§ 6.3) ----------------------------------------------------

def test_d18_un_rejet_pose_apres_une_premiere_reunion_retire_le_lien_de_la_fiche(chaine):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    rc.oeuvre("ubm-2", links=[L(A2)])
    reunir()
    assert [l["url"] for l in rc.liens_de()] == [A1, A2]
    rc.carte("ubm-1", [L(A1)], rejets=[A2])
    reunir()
    assert [l["url"] for l in rc.liens_de()] == [A1]


def test_l1_une_carte_ecartee_apres_la_reunion_ne_compte_plus_mais_ses_liens_restent(chaine):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    rc.oeuvre("ubm-2", links=[L(A2)])
    reunir()
    rc.carte("ubm-2", [L(A2)], status="discarded")
    r = reunir()
    assert r.ecrites == [] and [l["url"] for l in rc.liens_de()] == [A1, A2]  # L1 : la fiche les garde


def test_c7_une_fiche_devenue_suivie_est_calculee_et_signalee_pas_ecrite(chaine, git_de_la_reunion):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    reunir()
    rc.carte("ubm-1", [L(A1), L(A2)])
    git_de_la_reunion.deja_suivis = {rc.common.ITEMS_DIR / SOURCE / "f1.json"}
    r = reunir()
    assert r.deja_publiees == ["f1"] and [l["url"] for l in rc.liens_de()] == [A1]


# --- Le verrou et D13 ----------------------------------------------------------------------------

def test_sans_le_role_de_la_chaine_la_reunion_refuse_et_la_finalisation_est_impossible(contenu, monkeypatch):
    import common
    from requalifier_mention import VerrouAbsent
    for nom, sous in (("EPISODES_DIR", "episodes"), ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, contenu / sous)
    rc.ecrire(contenu / "episodes" / SOURCE / f"{GUID}.json", {"sourceId": SOURCE, "guid": GUID, "title": "Un"})
    monkeypatch.setenv(lar.VARIABLE, "1")
    _deux_fiches()
    with pytest.raises(VerrouAbsent):
        reunir()
    state, inbox = tne.load_state(SOURCE), []
    assert finaliser(state, inbox) == 0 and state["finalized"] == []
    assert inbox[0].startswith("⚠️ Finalisation impossible pour « Un » : Réunion des liens refusée")


class _Introuvable:
    def __init__(self, nom):
        self.nom = nom

    def find_spec(self, name, path=None, target=None):
        if name == self.nom:
            raise FileNotFoundError(f"{name} introuvable")
        return None


@pytest.mark.parametrize("module", ["liens_oeuvre", "liens_journaux"])
@pytest.mark.parametrize("forme", ["module", "chercheur"])
def test_d13_une_erreur_d_import_d_un_module_de_la_reunion_rend_la_finalisation_impossible(chaine, monkeypatch,
                                                                                           module, forme):
    _deux_fiches()
    monkeypatch.delitem(sys.modules, module, raising=False)
    if forme == "module":
        monkeypatch.setitem(sys.modules, module, None)
    else:
        monkeypatch.setattr(sys, "meta_path", [_Introuvable(module), *sys.meta_path])
    verrous, inbox = [], []
    state = tne.load_state(SOURCE)
    assert finaliser(state, inbox, lock=lambda: verrous.append(1) or contextlib.nullcontext()) == 1
    assert verrous == [] and len(inbox) == 1 and inbox[0].startswith("⚠️ Finalisation impossible : règles des liens")
