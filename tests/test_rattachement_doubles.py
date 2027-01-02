"""Le rattachement de 2b, les doubles et les refus : les doubles d'une fiche, ceux que
les types ajoutés créeraient, les cas ambigus, et la vraie cause d'un refus annoncée
à la relecture.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py` ;
les aides partagées par les fichiers du rattachement, de `_rattachement_aides.py`.
Ces tests étaient rangés par tour de revue (`test_rattachement_revue5.py` à `revue18.py`) ;
ils le sont par comportement depuis M3, le ménage de PR-MC-outils-2 (constat B1,
2026-11-14), sans une ligne changée.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

import publier_episode as pe
import rattachement_relecture as rr
from _rattachement_aides import autre_fiche
from review_rattachement import render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    SOURCE,
    carte,
    commiter,
    depot,
    ecrire,
    fiche,
    finaliser,
    lire,
)

# ===== les doubles ====================================================================

def test_un_titre_retenu_qui_doublerait_une_fiche_neuve_de_l_episode_est_refuse(depot):
    fiche(depot, "aaaa0001", titre="Autre titre", createur="C")
    commiter(depot)
    carte(depot, "ubm-8", titre="T", createur="C", rattachement={"oeuvre": rr.NOUVELLE})
    carte(depot, "ubm-9", titre="T", createur="C", rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert plan.refused and "sont ceux de la fiche" in plan.errors[0]


def test_le_double_se_cherche_avec_l_union_des_types(depot):
    fiche(depot, "aaaa0001", titre="Autre", createur="C", types=("film",))
    fiche(depot, "aaaa0002", titre="T", createur="C", types=("livre",))
    commiter(depot)
    carte(depot, "ubm-9", titre="T", createur="C", types=("film", "livre"), rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert plan.refused and "sont ceux de la fiche aaaa0002" in plan.errors[0]


def test_un_double_avec_une_fiche_neuve_se_voit_a_la_relecture(depot):
    fiche(depot, "aaaa0001", titre="Autre titre", createur="C")
    commiter(depot)
    carte(depot, "ubm-8", titre="T", createur="C", rattachement={"oeuvre": rr.NOUVELLE})
    bloc = render_rattachement(lire(carte(depot, "ubm-9", titre="T", createur="C",
                                           rattachement={"oeuvre": "aaaa0001"})), SOURCE)
    assert "La finalisation refuserait cette carte : l&#x27;alignement de la fiche aaaa0001 est refusé : " in bloc
    assert "le titre et le créateur retenus sont ceux de la fiche neuve" in bloc


def test_la_relecture_voit_le_double_d_une_fiche_neuve_creee_par_une_carte_ecartee(depot):
    fiche(depot, "aaaa0001", titre="Alpha", createur="X")
    commiter(depot)
    p_8 = carte(depot, "ubm-8", titre="Beta", createur="Y", rattachement={"oeuvre": "aaaa0001"})
    carte(depot, "ubm-9", titre="Beta", createur="Y", status="discarded")
    assert "le titre et le créateur retenus sont ceux de la fiche neuve" in render_rattachement(lire(p_8), SOURCE)
    assert finaliser().refused


def test_des_types_ajoutes_qui_feraient_un_double_sont_refuses(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur=None)
    fiche(depot, "aaaa0002", titre="Dune", createur=None, types=("livre",))
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Dune", createur=None, types=("livre", "film"), rattachement={"oeuvre": "aaaa0002"})
    attendu = "les types ajoutés en feraient le double de la fiche aaaa0001"
    assert attendu in render_rattachement(lire(p), SOURCE)
    plan = finaliser()
    assert plan.refused and attendu in plan.errors[0]


def test_un_double_deja_la_ne_bloque_pas_l_alignement(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur=None)
    fiche(depot, "aaaa0002", titre="Dune", createur=None)
    commiter(depot)
    p_f = depot / "items" / SOURCE / "aaaa0002.json"
    carte(depot, "ubm-9", titre="Dune", createur=None, types=("film", "livre"), rattachement={"oeuvre": "aaaa0002"})
    assert not finaliser().refused and set(lire(p_f)["types"]) == {"film", "livre"}


def test_deux_fiches_qui_echangent_leurs_cles_font_un_double_et_se_refusent(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Villeneuve")
    fiche(depot, "aaaa0002", titre="Dune, partie 1", createur="Villeneuve")
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune, première partie", createur="Villeneuve", rattachement={"oeuvre": "aaaa0001"})
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", rattachement={"oeuvre": "aaaa0002"})
    plan = finaliser()
    assert plan.refused and any("aaaa0001" in e for e in plan.errors if e.startswith("ubm-2 : "))


# ===== deux titres retenus, deux fiches neuves ========================================

def test_deux_titres_retenus_differents_se_voient_a_la_relecture(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8", titre="Mr Nobody")
    bloc = render_rattachement(lire(carte(depot, "ubm-9", titre="Mr. Nobody.")), SOURCE)
    assert "La finalisation refuserait cette carte : fiche aaaa0001 : plusieurs cartes retiennent un titre différent" in bloc
    assert 'name="titre"' in bloc  # l'écart reste à départager
    assert finaliser().refused


def test_une_carte_qui_rejoindrait_deux_fiches_neuves_est_ambigue(depot):
    autre_fiche(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve")
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", types=("livre",))
    p = carte(depot, "ubm-3", titre="Dune", createur="Villeneuve", types=("film", "livre"))
    assert "rejoindrait plusieurs fiches neuves de l’épisode" in render_rattachement(lire(p), SOURCE)
    plan = finaliser()
    assert plan.refused and any("rejoindrait plusieurs fiches neuves" in e for e in plan.errors)


# ===== la vraie cause d'un refus ======================================================

def test_la_vraie_cause_d_un_refus_se_montre(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", types=("inconnu",), rattachement={"oeuvre": rr.NOUVELLE})),
                               SOURCE)
    assert "n’existe plus" not in bloc and "Rattachement indisponible : reco.types contient un type inconnu" in bloc


def test_une_carte_soeur_a_l_identifiant_invalide_ne_casse_pas_les_autres(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8", id="ubm 8!")
    assert "Rattachée à « Mr. Nobody »" in render_rattachement(lire(carte(depot, "ubm-9")), SOURCE)


def test_une_carte_qui_echoue_apres_le_resolveur_n_est_pas_rattachee(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)

    def conversion(_reco, item_id_resolver):
        item_id_resolver("mr. nobody\x00jaco van dormael", "Jaco Van Dormael", ("film",))
        raise ValueError("année invalide")

    monkeypatch.setattr(pe, "reco_dict_to_item_mention", conversion)
    assert "Rattachement indisponible : année invalide" in render_rattachement(lire(carte(depot, "ubm-9")), SOURCE)


def test_une_carte_invalide_d_un_cas_ambigu_dit_sa_vraie_cause(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002")
    commiter(depot)
    p = carte(depot, "ubm-9")
    ecrire(p, {k: v for k, v in lire(p).items() if k != "sourceId"})
    bloc = render_rattachement(lire(p), SOURCE)
    assert "Rattachement indisponible : reco : champ requis manquant" in bloc and "Plusieurs fiches" not in bloc
