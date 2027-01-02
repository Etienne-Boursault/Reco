"""Le rattachement de 2b, la fiche neuve et la reprise : la fiche neuve de l'épisode et
les cartes qui la rejoignent, l'alignement qui échoue, et la reprise de l'alignement
à la finalisation suivante.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py` ;
les aides partagées par les fichiers du rattachement, de `_rattachement_aides.py`.
Ces tests étaient rangés par tour de revue (`test_rattachement_revue5.py` à `revue18.py`) ;
ils le sont par comportement depuis M3, le ménage de PR-MC-outils-2 (constat B1,
2026-11-14), sans une ligne changée.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

import pytest

import ecrire_oeuvre as eo
import publier_episode as pe
import rattachement_relecture as rr
from _rattachement_aides import autre_fiche, itemid
from repository.item_repo import ItemRepoJson
from review_lock import acquire_pipeline_lock
from review_rattachement import render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    GUID,
    SOURCE,
    carte,
    commiter,
    depot,
    ecrire,
    fiche,
    finaliser,
    lire,
    mention,
)
from test_review_rattachement import poster

# ===== les aides de ce fichier ========================================================

def note(oeuvre: str, **valeurs) -> dict:
    return {"oeuvre": oeuvre, "titre": "carte", "createur": "carte", "valeurs": valeurs}


def panne_d_ecriture(monkeypatch):
    vraie = pe.ecrire_oeuvre.ecrire_oeuvre
    monkeypatch.setattr(pe.ecrire_oeuvre, "ecrire_oeuvre", lambda *a, **k: vraie(*a, **k) if k.get("simuler")
                        else (_ for _ in ()).throw(OSError("disque plein")))
    return vraie


# ===== la fiche neuve et les cartes qui la rejoignent =================================

def test_une_fiche_neuve_aligne_les_cartes_qui_la_rejoignent(depot):
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)
    p_8 = carte(depot, "ubm-8", titre="the office", createur=None, rattachement={"oeuvre": rr.NOUVELLE})
    p_9 = carte(depot, "ubm-9", titre="The Office", createur=None, types=("film", "livre"))
    bloc = render_rattachement(lire(p_9), SOURCE)
    assert "elle prendra le titre « the office »" in bloc and 'name="titre"' not in bloc
    plan = finaliser()
    n = itemid(depot, 8)
    assert not plan.refused and itemid(depot, 9) == n
    f = lire(depot / "items" / SOURCE / f"{n}.json")
    assert f["title"] == lire(p_9)["title"] == "the office"
    assert set(f["types"]) == set(lire(p_8)["types"]) == set(lire(p_9)["types"]) == {"film", "livre"}
    assert f["aliases"] == ["The Office"]  # la graphie remplacée reste un autre nom (R-ID-4)
    assert any(s.startswith(f"ubm-8, ubm-9 : la fiche {n} et") for s in plan.signalements)


def test_une_fiche_neuve_n_emporte_que_les_cartes_d_un_type_commun(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Villeneuve")
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve", types=("livre",))
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve")
    assert not finaliser().refused
    neuve = itemid(depot, 1)
    assert neuve != "aaaa0001" and itemid(depot, 2) == "aaaa0001"
    assert lire(depot / "items" / SOURCE / f"{neuve}.json")["types"] == ["livre"]


def test_une_carte_ecartee_n_apporte_pas_ses_types_a_la_fiche_neuve(depot):
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)
    p_8 = carte(depot, "ubm-8", titre="Dune", createur="Villeneuve")
    p_9 = carte(depot, "ubm-9", titre="Dune", createur="Villeneuve", types=("livre",), status="discarded")
    assert "elle prendra" not in render_rattachement(lire(p_9), SOURCE)
    assert not finaliser().refused
    assert lire(depot / "items" / SOURCE / f"{itemid(depot, 8)}.json")["types"] == ["film"]
    assert lire(p_8)["types"] == ["film"] and lire(p_9)["types"] == ["livre"]


def test_une_carte_ecartee_qui_rejoint_une_fiche_neuve_ne_lui_donne_pas_ses_types(depot):
    autre_fiche(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve")
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", types=("film", "livre"), status="discarded")
    carte(depot, "ubm-3", titre="Dune", createur="Villeneuve", types=("livre",), status="discarded")
    assert not finaliser().refused
    assert itemid(depot, 2) == itemid(depot, 1) != itemid(depot, 3)


def test_deux_cartes_ecartees_d_une_meme_oeuvre_neuve_partagent_sa_fiche(depot):
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve", status="discarded")
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", status="discarded")
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1 and itemid(depot, 1) == itemid(depot, 2)


def test_une_carte_refusee_ne_laisse_pas_de_fiche_neuve_a_rejoindre(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Villeneuve")
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve", aliases="pas une liste",
          rattachement={"oeuvre": rr.NOUVELLE})
    p = carte(depot, "ubm-2", titre="Dune", createur="Villeneuve")
    assert "Rattachée à « Dune »" in render_rattachement(lire(p), SOURCE)
    assert rr._plan(SOURCE, lire(p)).cartes["ubm-2"].fiche == "aaaa0001"


def test_sans_le_rattachement_le_registre_garde_son_identifiant_par_cle(depot, monkeypatch):
    monkeypatch.delenv(rr.VARIABLE)
    autre_fiche(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve")
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", types=("livre",))
    assert not finaliser().refused and itemid(depot, 1) == itemid(depot, 2)


# ===== un alignement qui échoue =======================================================

def test_l_alignement_d_une_fiche_neuve_qui_echoue_garde_ses_notes(depot, monkeypatch):
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)
    p_8 = carte(depot, "ubm-8", titre="Dune", createur=None, rattachement={"oeuvre": rr.NOUVELLE})
    p_9 = carte(depot, "ubm-9", titre="DUNE", createur=None, types=("film", "livre"), rattachement={"oeuvre": rr.NOUVELLE})
    vraie = panne_d_ecriture(monkeypatch)
    assert finaliser().refused
    assert rr.CHAMP in lire(p_8) and rr.CHAMP in lire(p_9)
    monkeypatch.setattr(pe.ecrire_oeuvre, "ecrire_oeuvre", vraie)
    assert not finaliser().refused
    assert lire(p_9)["title"] == "Dune" and set(lire(p_9)["types"]) == {"film", "livre"}
    assert rr.CHAMP not in lire(p_8) and rr.CHAMP not in lire(p_9)


def test_une_panne_avant_la_fiche_neuve_ne_laisse_pas_de_note_sur_ses_cartes(depot, monkeypatch):
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)
    carte(depot, "ubm-8", titre="the office", createur=None, rattachement={"oeuvre": rr.NOUVELLE})
    p_9 = carte(depot, "ubm-9", titre="The Office", createur=None)
    vraie = ItemRepoJson.upsert
    monkeypatch.setattr(ItemRepoJson, "upsert", lambda *_a: (_ for _ in ()).throw(OSError("disque plein")))
    with pytest.raises(OSError):
        finaliser()
    assert rr.CHAMP not in lire(p_9)
    monkeypatch.setattr(ItemRepoJson, "upsert", vraie)
    assert not finaliser().refused and lire(p_9)["title"] == "the office"


# ===== la reprise =====================================================================

def test_un_alignement_repris_impossible_s_abandonne_a_la_relecture(depot):
    fiche(depot, "aaaa0001", titre="Mr Nobody")
    fiche(depot, "aaaa0002", titre="Mister Nobody")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mister Nobody", rattachement=note("aaaa0001", title="Mister Nobody"))
    plan = finaliser()
    assert plan.refused and "la relecture permet de l'abandonner" in plan.errors[0]
    bloc = render_rattachement(lire(p), SOURCE)
    assert "Alignement de la fiche aaaa0001 en attente" in bloc and "titre « Mister Nobody »" in bloc
    assert 'name="choix" value="proposition"' in bloc and 'data-rattachement-de="ubm-9"' in bloc
    poster(id="ubm-9", choix="proposition")
    assert rr.CHAMP not in lire(p) and not finaliser().refused


def test_une_correction_faite_depuis_l_emporte_sur_les_valeurs_notees(depot):
    p_f = fiche(depot, "aaaa0001", titre="Dune", createur=None)
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Dune", createur=None)
    ecrire(p_9, rr.noter_reprise(lire(p_9), "aaaa0001", {"title": "Dune"}))
    assert lire(p_9)[rr.CHAMP]["avant"] == {"title": "Dune"}
    with acquire_pipeline_lock():  # la relecture de 2a corrige la carte, sa fiche et ses copies
        eo.ecrire_oeuvre("aaaa0001", {"title": "Dune : deuxième partie"}, source_id=SOURCE)
    assert not finaliser().refused
    assert lire(p_f)["title"] == lire(p_9)["title"] == "Dune : deuxième partie" and rr.CHAMP not in lire(p_9)


def test_une_reprise_n_ecrit_que_les_champs_de_l_ecriture_d_origine(depot, monkeypatch):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = carte(depot, "ubm-1", titre="Mr Nobody", guid="g1")  # un écart connu, dans un autre épisode
    commiter(depot)
    p_9 = carte(depot, "ubm-9", types=("film", "livre"))
    vraie = panne_d_ecriture(monkeypatch)
    assert finaliser().refused
    assert lire(p_9)[rr.CHAMP]["champs"] == ["types"]
    monkeypatch.setattr(pe.ecrire_oeuvre, "ecrire_oeuvre", vraie)
    assert not finaliser().refused
    assert lire(p_1)["title"] == "Mr Nobody" and "aliases" not in lire(p_f)
    assert set(lire(p_f)["types"]) == {"film", "livre"}


def test_une_reprise_sur_une_carte_sans_createur_garde_celui_de_la_fiche(depot):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    note = {"oeuvre": "aaaa0001", "titre": "carte", "createur": "carte", "valeurs": {"creator": "Jaco V."},
            "avant": {"creator": "Jaco Van Dormael"}, "champs": ["creator"]}
    p = carte(depot, "ubm-9", createur=None, rattachement=note)
    assert not finaliser().refused
    assert lire(p_f)["creator"] == lire(p)["creator"] == "Jaco Van Dormael"


def test_une_carte_publiee_ecartee_n_annonce_pas_de_reprise(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID, status="discarded")
    commiter(depot)
    note = {"oeuvre": "aaaa0001", "titre": "carte", "createur": "carte", "valeurs": {"title": "Mr Nobody"}}
    assert render_rattachement(lire(carte(depot, "ubm-9", status="discarded", rattachement=note)), SOURCE) == ""


def test_la_relecture_compte_les_reprises_de_l_episode(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", GUID)
    commiter(depot)
    p_1 = carte(depot, "ubm-1", titre="Mr Nobody A")
    ecrire(p_1, rr.noter_reprise(lire(p_1), "aaaa0001", {"title": "Mr Nobody A"}))
    p = rr.proposer(SOURCE, lire(carte(depot, "ubm-9", titre="MR NOBODY")))
    assert p.refus is not None and p.refus.startswith("fiche aaaa0001 : plusieurs cartes retiennent un titre différent")
    assert finaliser().refused


def test_l_alignement_en_attente_montre_ce_que_la_reprise_ecrira(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mr Nobody")
    ecrire(p, rr.noter_reprise(lire(p), "aaaa0001", {"title": "Mr Nobody"}))
    ecrire(p, {**lire(p), "title": "Mr Nobody 2"})  # corrigée depuis : la reprise la suit
    bloc = render_rattachement(lire(p), SOURCE)
    assert "titre « Mr Nobody 2 »" in bloc and "« Mr Nobody »" not in bloc
    (depot / "items" / SOURCE / "aaaa0001.json").unlink()
    assert "La reprise sera refusée : l&#x27;alignement de la fiche aaaa0001 est refusé : fiche aaaa0001 absente" in (
        render_rattachement(lire(p), SOURCE))


def test_un_alignement_qui_n_a_plus_rien_a_ecrire_ne_s_affiche_pas(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p = carte(depot, "ubm-9")
    ecrire(p, rr.noter_reprise(lire(p), "aaaa0001", {}))  # alignée à la main depuis : plus rien à écrire
    assert render_rattachement(lire(p), SOURCE) == ""
