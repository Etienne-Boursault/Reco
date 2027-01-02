"""Le rattachement de 2b, « ↩ Annuler » et la correction d'une œuvre (2a) : l'annulation
garde ou efface le choix de rattachement comme il faut, et une correction ne suit que
les cartes que leur statut désigne.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py` ;
les aides partagées par les fichiers du rattachement, de `_rattachement_aides.py`.
Ces tests étaient rangés par tour de revue (`test_rattachement_revue5.py` à `revue18.py`) ;
ils le sont par comportement depuis M3, le ménage de PR-MC-outils-2 (constat B1,
2026-11-14), sans une ligne changée.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

import json
import pathlib
import urllib.parse

import ecrire_oeuvre as eo
import rattachement_relecture as rr
import review_routes_edit
import review_undo
from _rattachement_aides import _json
from rattachement_choix import cle_de
from review_lock import acquire_pipeline_lock, acquire_server_lock
from test_rattachement_relecture import (  # noqa: F401
    GUID,
    SOURCE,
    carte,
    commiter,
    depot,
    ecrire,
    fiche,
    lire,
    mention,
)
from test_review_rattachement import _Requete

# ===== « ↩ Annuler » ==================================================================

def test_annuler_retablit_une_carte_ecartee_apres_la_correction(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur=None)
    mention(depot, "ubm-8", "aaaa0001", "g1")
    mention(depot, "ubm-9", "aaaa0001", "g2")
    carte(depot, "ubm-8", titre="Dune", createur=None, guid="g1")
    p_9 = carte(depot, "ubm-9", titre="Dune", createur=None, guid="g2")
    commiter(depot)
    avant = eo.instantane_de_carte(SOURCE, "ubm-8")
    with acquire_pipeline_lock():
        apres = eo.ecrire_oeuvre("aaaa0001", {"title": "Dune 2"}, source_id=SOURCE).apres
        ecrire(p_9, {**lire(p_9), "status": "discarded"})
        ecrire(depot / "mentions" / SOURCE / "ubm-9.json",
               {**lire(depot / "mentions" / SOURCE / "ubm-9.json"), "status": "discarded"})
        eo.retablir_oeuvre(avant, apres)
    assert lire(p_9)["title"] == "Dune"


def test_annuler_renvoie_les_encadres_des_autres_cartes(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8")
    carte(depot, "ubm-9")
    monkeypatch.setattr(review_routes_edit._undo, "pop_and_restore",
                        lambda _s: {"restored": True, "reco_id": "ubm-8", "guid": GUID})
    r = _Requete("/undo-save", urllib.parse.urlencode({}).encode("utf-8"))
    r.headers["Accept"] = "application/json"
    with acquire_server_lock():
        r.do_POST()
    reponse = json.loads(r.wfile.getvalue().decode("utf-8").split("\r\n\r\n")[-1])
    assert reponse["restored"] and list(reponse["rattachements"]) == ["ubm-9"]


def test_annuler_garde_le_choix_quand_la_carte_courante_ne_se_lit_pas(depot):
    p = carte(depot, "ubm-9", status="draft", rattachement={"oeuvre": "aaaa0001"})
    p.write_text("{tronqué", encoding="utf-8")
    instantane = {"id": "ubm-9", "title": "Mr. Nobody", rr.CHAMP: {"oeuvre": "aaaa0001"}}
    assert review_undo._carte_a_ecrire(SOURCE, "ubm-9", pathlib.Path(p), instantane, None)[rr.CHAMP] == {
        "oeuvre": "aaaa0001"}


def test_annuler_une_correction_garde_un_choix_pose_depuis(depot):
    corrigee = {"id": "ubm-9", "title": "Dune (1984)", "creator": "Lynch"}
    p = pathlib.Path(depot / "recos" / SOURCE / "9.json")
    p.write_text(json.dumps({**corrigee, rr.CHAMP: {"oeuvre": "aaaa0001", "pour": cle_de(corrigee)}}),
                 encoding="utf-8")
    carte_ = review_undo._carte_a_ecrire(SOURCE, "ubm-9", p, {"id": "ubm-9", "title": "Dune", "creator": "Lynch"}, None)
    assert rr.choix_de(carte_) == {"oeuvre": "aaaa0001", "titre": "carte", "createur": "carte"}


def test_annuler_sur_les_doutes_ne_calcule_pas_les_encadres(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8")
    carte(depot, "ubm-9")
    monkeypatch.setattr(review_routes_edit._undo, "pop_and_restore",
                        lambda _s: {"restored": True, "reco_id": "ubm-8", "guid": GUID})
    r = _Requete("/undo-save", b"")
    r.headers["Referer"] = "http://127.0.0.1:8000/doutes"
    r.headers["Accept"] = "application/json"
    with acquire_server_lock():
        r.do_POST()
    assert _json(r)["restored"] and "rattachements" not in _json(r)


def test_annuler_ne_fait_pas_revivre_un_choix_perime(depot):
    lynch = {"title": "Dune", "creator": "Lynch"}
    p = pathlib.Path(depot / "recos" / SOURCE / "9.json")
    p.write_text(json.dumps({"id": "ubm-9", "title": "Dune", "creator": "Villeneuve",
                             rr.CHAMP: {"oeuvre": "aaaa0001", "pour": cle_de(lynch)}}), encoding="utf-8")
    instantane = {"id": "ubm-9", "title": "Dune", "creator": "Villeneuve"}
    assert rr.choix_de(review_undo._carte_a_ecrire(SOURCE, "ubm-9", p, instantane, None)) is None


# ===== 2a : la correction d'une œuvre, d'après la carte ===============================

def test_les_copies_d_une_oeuvre_suivent_le_statut_de_la_carte(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur=None)
    mention(depot, "ubm-1", "aaaa0001", "g1")  # la mention dit validée, la carte a été écartée
    mention(depot, "ubm-2", "aaaa0001", "g2", status="discarded")  # et l'inverse
    p_1 = carte(depot, "ubm-1", titre="Dune", createur=None, guid="g1", status="discarded")
    p_2 = carte(depot, "ubm-2", titre="Dune", createur=None, guid="g2")
    commiter(depot)
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("aaaa0001", {"title": "Dune 2"}, source_id=SOURCE)
    assert lire(p_1)["title"] == "Dune" and lire(p_2)["title"] == "Dune 2"
    assert eo.impact(SOURCE, "ubm-2").cartes == 1


def test_corriger_une_carte_publiee_ecartee_n_ecrit_pas_sa_fiche(depot):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID, status="discarded")
    commiter(depot)
    p = carte(depot, "ubm-9", status="discarded")
    assert eo.ecrire_carte(p, {**lire(p), "title": "Une autre œuvre"}, source_id=SOURCE) is None
    assert lire(p_f)["title"] == "Mr. Nobody"


def test_controler_n_est_plus_une_api_publique():
    assert "controler" not in eo.__all__ and not hasattr(eo, "controler")
