"""La relecture du rattachement lit le plan de la vraie finalisation (2b, REV2B A,
12/11) : `publier_episode.preparer`, lancée sans écrire, carte par carte ; et
les règles de la finalisation que la dixième revue a trouvées en défaut (une
fiche neuve que l'union des types fait doubler, deux fiches alignées sur la
même clé, un double avec une fiche neuve, une carte entre deux fiches neuves).

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py`.
"""
# ruff: noqa: F811 (la fixture `depot` vient du fichier d'aides)
from __future__ import annotations

import json

import publier_episode as pe
import rattachement_relecture as rr
import review_rattachement
from review_rattachement import render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    GUID,
    SOURCE,
    carte,
    commiter,
    depot,
    fiche,
    finaliser,
    lire,
)
from test_review_rattachement import poster


def itemid(depot, n: int) -> str:
    return lire(depot / "mentions" / SOURCE / f"ubm-{n}.json")["itemId"]


def autre_fiche(depot) -> None:
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)


# ===== une seule copie des règles ======================================================

def test_la_relecture_affiche_le_refus_que_donne_le_plan_de_la_finalisation(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9")
    vraie = pe.preparer

    def preparer(*a, **kw):
        plan = vraie(*a, **kw)
        plan.cartes["ubm-9"].refus.append("un motif que seule la finalisation connaît")
        return plan

    monkeypatch.setattr(pe, "preparer", preparer)
    assert "La finalisation refuserait cette carte : un motif que seule la finalisation connaît" in (
        render_rattachement(lire(p), SOURCE))


def test_la_finalisation_a_blanc_ne_tourne_qu_une_fois_par_requete(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p_8 = carte(depot, "ubm-8")
    carte(depot, "ubm-9")
    appels: list[int] = []
    vraie = pe.preparer
    monkeypatch.setattr(pe, "preparer", lambda *a, **kw: appels.append(1) or vraie(*a, **kw))
    with rr.une_requete():
        render_rattachement(lire(p_8), SOURCE)
        assert list(review_rattachement.rattachements_de(SOURCE, GUID, "ubm-8")) == ["ubm-9"]
    assert len(appels) == 1


def test_la_finalisation_a_blanc_n_ecrit_rien(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mr Nobody", status="draft")
    avant = sorted((q.name, q.read_bytes()) for q in depot.rglob("*.json"))
    render_rattachement(lire(p), SOURCE)
    assert sorted((q.name, q.read_bytes()) for q in depot.rglob("*.json")) == avant


def test_une_carte_en_brouillon_compte_comme_validee(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8", titre="Mr Nobody", status="draft")
    p = carte(depot, "ubm-9", titre="Mr. Nobody.", status="draft")
    assert "plusieurs cartes retiennent un titre différent" in render_rattachement(lire(p), SOURCE)


def test_une_erreur_de_tout_l_episode_rend_le_rattachement_indisponible(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9")
    p_f.write_text("{pas du json", encoding="utf-8")
    bloc = render_rattachement(lire(p), SOURCE)
    assert bloc.startswith('<p class="rattachement erreur"') and "illisible" in bloc


# ===== une fiche neuve que l'union des types ferait doubler (constat 1) ==================

def test_une_fiche_neuve_que_l_union_des_types_ferait_doubler_est_refusee(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Villeneuve", types=("serie",))
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve", rattachement={"oeuvre": rr.NOUVELLE})
    p = carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", types=("film", "serie"))
    attendu = "les types ajoutés en feraient le double de la fiche aaaa0001"
    bloc = render_rattachement(lire(p), SOURCE)
    assert "La finalisation refuserait cette carte : la fiche neuve" in bloc and attendu in bloc
    plan = finaliser()
    assert plan.refused and any(e.startswith("ubm-1, ubm-2 : ") and attendu in e for e in plan.errors)
    assert not (depot / "mentions" / SOURCE / "ubm-2.json").exists()


# ===== une carte entre deux fiches neuves (constat 2) ====================================

def test_une_carte_entre_deux_fiches_neuves_se_tranche_a_la_relecture(depot):
    autre_fiche(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve")
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", types=("livre",))
    p = carte(depot, "ubm-3", titre="Dune", createur="Villeneuve", types=("film", "livre"))
    bloc = render_rattachement(lire(p), SOURCE)
    assert "La finalisation refuserait cette carte : rejoindrait plusieurs fiches neuves" in bloc
    assert f'value="{rr.NOUVELLE_SEULE}"' in bloc and "<button" in bloc and "« dune »" not in bloc
    assert f'value="{rr.NOUVELLE}" checked' not in bloc
    poster(id="ubm-3", choix=rr.NOUVELLE_SEULE, retenue="")
    assert not finaliser().refused and itemid(depot, 3) not in (itemid(depot, 1), itemid(depot, 2))


# ===== deux fiches alignées sur la même clé (constat 6) ===================================

def test_deux_fiches_alignees_sur_la_meme_cle_se_voient(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Villeneuve")
    fiche(depot, "aaaa0002", titre="Dune Part Two", createur="Villeneuve")
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune Deux", createur="Villeneuve", rattachement={"oeuvre": "aaaa0001"})
    p = carte(depot, "ubm-2", titre="Dune Deux", createur="Villeneuve", rattachement={"oeuvre": "aaaa0002"})
    plan = finaliser()
    assert plan.refused and any(e.startswith("ubm-2 : ") and "aaaa0001" in e for e in plan.errors)
    assert "La finalisation refuserait cette carte" in render_rattachement(lire(p), SOURCE)


# ===== un double avec une fiche neuve (constat 7) =========================================

def test_un_double_avec_une_fiche_neuve_dit_quelle_carte_rattacher(depot):
    fiche(depot, "aaaa0001", titre="Dune: Part One", createur="Villeneuve")
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve", rattachement={"oeuvre": "aaaa0001"})
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve")
    plan = finaliser()
    erreur = next(e for e in plan.errors if e.startswith("ubm-1 : "))
    assert "que crée la carte ubm-2" in erreur and "rattache-la à la fiche aaaa0001" in erreur
    assert "choisis-la" not in erreur


# ===== une carte écartée « Nouvelle œuvre » après une fiche émise (constat 9) ==============

def test_une_carte_ecartee_nouvelle_qui_suit_une_fiche_emise_le_montre(depot):
    autre_fiche(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve")
    p = carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", status="discarded",
              rattachement={"oeuvre": rr.NOUVELLE})
    assert "Nouvelle œuvre, la même que la carte ubm-1" in render_rattachement(lire(p), SOURCE)
    poster(id="ubm-2", choix=rr.NOUVELLE_SEULE, retenue=rr.PROPOSITION)
    assert not finaliser().refused and itemid(depot, 1) != itemid(depot, 2)



# ===== un autre nom pas encore commité (constat 5) ========================================

def test_un_autre_nom_pas_encore_commite_sert_au_rattachement(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_f.write_text(json.dumps({**lire(p_f), "aliases": ["Mr Nobody (2009)"]}), encoding="utf-8")
    p = rr.proposer(SOURCE, lire(carte(depot, "ubm-9", titre="Mr Nobody (2009)")))
    assert p is not None and p.fiche is not None and p.fiche.id == "aaaa0001"
    assert not finaliser().refused and itemid(depot, 9) == "aaaa0001"
