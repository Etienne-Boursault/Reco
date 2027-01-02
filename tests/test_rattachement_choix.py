"""Le rattachement de 2b, le choix de l'éditeur : « Nouvelle œuvre » et les cartes
voisines, un choix qui suit le titre et le créateur pour lesquels il a été fait, un
choix périmé ou fusionné depuis, et les notes de reprise qui ne sont pas des choix.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py` ;
les aides partagées par les fichiers du rattachement, de `_rattachement_aides.py`.
Ces tests étaient rangés par tour de revue (`test_rattachement_revue5.py` à `revue18.py`) ;
ils le sont par comportement depuis M3, le ménage de PR-MC-outils-2 (constat B1,
2026-11-14), sans une ligne changée.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

from pathlib import Path

import pytest

import rattachement_relecture as rr
import review_rattachement
from _rattachement_aides import autre_fiche, itemid
from domain import registre_oeuvres
from domain.registre_oeuvres import FUSIONNE, VIVANT, Entree, Registre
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
    fusionner,
    lire,
    mention,
)
from test_review_rattachement import poster

# ===== « Nouvelle œuvre » et les cartes voisines ======================================

def test_une_voisine_garde_la_proposition_si_rien_ne_change(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE})
    p = carte(depot, "ubm-9")
    bloc = render_rattachement(lire(p), SOURCE)
    assert 'value="proposition" checked' in bloc and 'name="retenue" value="proposition"' in bloc
    assert 'value="aaaa0001" checked' not in bloc
    poster(id="ubm-9", choix="proposition", retenue="proposition")
    assert rr.CHAMP not in lire(p)
    assert not finaliser().refused and itemid(depot, 8) == itemid(depot, 9) != "aaaa0001"


def test_nouvelle_emporte_les_cartes_de_meme_cle_et_d_un_type_commun(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Villeneuve")
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve", rattachement={"oeuvre": rr.NOUVELLE})
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve")
    carte(depot, "ubm-3", titre="Dune", createur="Villeneuve", types=("livre",))
    assert not finaliser().refused
    assert itemid(depot, 1) == itemid(depot, 2) != "aaaa0001" and itemid(depot, 3) not in (itemid(depot, 1), "aaaa0001")


def test_nouvelle_oeuvre_choisie_sur_une_voisine_la_separe(depot):
    autre_fiche(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve")
    p = carte(depot, "ubm-2", titre="Dune", createur="Villeneuve")
    bloc = render_rattachement(lire(p), SOURCE)
    assert f'value="{rr.NOUVELLE_SEULE}"' in bloc and 'value="proposition" checked' in bloc
    poster(id="ubm-2", choix=rr.NOUVELLE_SEULE, retenue=rr.PROPOSITION)
    assert "Nouvelle œuvre, distincte des cartes de même titre, comme tu l’as choisi" in render_rattachement(
        lire(p), SOURCE)
    assert not finaliser().refused and itemid(depot, 1) != itemid(depot, 2)


def test_une_voisine_marquee_nouvelle_ne_montre_pas_d_ecart_a_retenir(depot):
    autre_fiche(depot)
    carte(depot, "ubm-1", titre="Dune", createur=None, rattachement={"oeuvre": rr.NOUVELLE})
    p = carte(depot, "ubm-2", titre="DUNE", createur=None, rattachement={"oeuvre": rr.NOUVELLE})
    bloc = render_rattachement(lire(p), SOURCE)
    assert "elle prendra le titre « Dune »" in bloc and 'name="titre"' not in bloc
    assert f'value="{rr.NOUVELLE}" checked' in bloc  # son propre choix, gardé (treizième revue)


def test_entre_deux_fiches_neuves_nouvelle_oeuvre_n_est_pas_offerte(depot):
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve")
    carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", types=("livre",))
    p = carte(depot, "ubm-3", titre="Dune", createur="Villeneuve", types=("film", "livre"))
    bloc = render_rattachement(lire(p), SOURCE)
    assert f'value="{rr.NOUVELLE_SEULE}"' in bloc and f'value="{rr.NOUVELLE}"' not in bloc


def test_une_voisine_qui_porte_nouvelle_oeuvre_la_garde_a_l_enregistrement(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Villeneuve")
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur="Villeneuve", rattachement={"oeuvre": rr.NOUVELLE})
    p = carte(depot, "ubm-2", titre="Dune", createur="Villeneuve", rattachement={"oeuvre": rr.NOUVELLE})
    bloc = render_rattachement(lire(p), SOURCE)
    assert "la même que la carte ubm-1" in bloc
    assert f'name="retenue" value="{rr.NOUVELLE}"' in bloc and f'value="{rr.NOUVELLE}" checked' in bloc
    poster(id="ubm-2", choix=rr.NOUVELLE, retenue=rr.NOUVELLE)
    assert lire(p)[rr.CHAMP]["oeuvre"] == rr.NOUVELLE


@pytest.mark.parametrize("statut", ["validated", "discarded"])
def test_la_valeur_cochee_suit_le_choix(depot, statut):
    fiche(depot, "aaaa0001")
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", status=statut, rattachement={"oeuvre": rr.NOUVELLE})), SOURCE)
    assert f'name="retenue" value="{rr.NOUVELLE}"' in bloc


# ===== un choix suit sa clé, un choix périmé s'efface =================================

def test_un_choix_ne_survit_pas_a_un_autre_titre(depot):
    p_f = fiche(depot, "aaaa0001", titre="Dune", createur=None)
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Dune", createur=None)
    poster(id="ubm-9", choix="aaaa0001", retenue="aaaa0001")
    ecrire(p, {**lire(p), "title": "dune"})  # la casse : la même œuvre, le choix tient
    assert rr.choix_de(lire(p))["oeuvre"] == "aaaa0001"
    ecrire(p, {**lire(p), "title": "Dune : deuxième partie"})
    assert rr.choix_de(lire(p)) is None
    assert not finaliser().refused
    assert lire(p_f)["title"] == "Dune" and itemid(depot, 9) != "aaaa0001" and rr.CHAMP not in lire(p)


def test_un_choix_sans_rien_a_ecrire_s_efface(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001"})
    assert not finaliser().refused and itemid(depot, 9) == "aaaa0001" and rr.CHAMP not in lire(p)


def test_un_choix_simple_reste_sur_une_carte_publiee_est_perime(depot):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mr Nobody", rattachement={"oeuvre": "aaaa0001", "titre": "carte"})
    assert not finaliser().refused
    assert lire(p_f)["title"] == "Mr. Nobody" and rr.CHAMP not in lire(p)


# ===== un choix fusionné depuis =======================================================

def test_un_choix_fusionne_depuis_suit_la_fiche_gardee():
    registre = Registre(SOURCE, {"aaaa0001": Entree(FUSIONNE, [("mr. nobody", "")], vers="bbbb0002"),
                                 "bbbb0002": Entree(VIVANT, [("mr nobody", "")])})
    signales: list[str] = []
    resoudre, reutilisees = registre_oeuvres.resolveur(
        {}, depot=Path("."), source=SOURCE, signaler=signales.append, environ={"RECO_REGISTRE_IDS": "1"},
        courant=(registre, {"bbbb0002": ("film",)}))
    assert resoudre("mr. nobody", None, ("film",), choix="aaaa0001") == "bbbb0002"
    assert reutilisees == {"bbbb0002"} and signales == [
        "la fiche choisie à la relecture, aaaa0001, a été fusionnée dans bbbb0002 : rattachée à bbbb0002"]
    with pytest.raises(ValueError, match="n'existe plus"):
        resoudre("mr. nobody", None, ("film",), choix="cccc0003")


def test_la_relecture_dit_la_fiche_qui_a_absorbe_le_choix(depot):
    fusionner(depot, "aaaa0001", "aaaa0002")
    bloc = render_rattachement(lire(carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001"})), SOURCE)
    assert "qui a absorbé la fiche choisie, aaaa0001" in bloc


def test_n6_la_relecture_nomme_l_identifiant_absorbe_sans_le_prefixe_de_la_v1(depot, monkeypatch):
    # PR-MENAGE-IMPORT, C-4 : la `Proposition` est fabriquée, car le parcours réel n'atteint pas cette branche (« qui a
    # absorbé la fiche choisie ») avec un choix `v1:` ; seul un choix de la V2 y mène
    # (`test_un_choix_fusionne_se_reenregistre_sur_la_fiche_gardee`). Le test garde l'affichage sans préfixe, si le cas
    # le devient un jour ; le `removeprefix` de la comparaison, lui, sert déjà (F-6).
    gardee = rr.Fiche("aaaa0002", "Mr. Nobody", "Jaco Van Dormael", 0, {})
    proposition = rr.Proposition("rattacher", gardee, (), None, gardee, {}, None)  # la fiche retenue n'est pas celle du choix
    monkeypatch.setattr(rr, "proposer", lambda *_a: proposition)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", rattachement={"oeuvre": "v1:aaaa0001"})), SOURCE)
    assert "qui a absorbé la fiche choisie, aaaa0001" in bloc and "choisie, v1:" not in bloc


def test_un_choix_fusionne_se_reenregistre_sur_la_fiche_gardee(depot):
    fusionner(depot, "aaaa0001", "aaaa0002")
    bloc = render_rattachement(lire(carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001"})), SOURCE)
    assert 'name="retenue" value="aaaa0002"' in bloc and 'value="aaaa0001"' not in bloc


# ===== une note de reprise n'est pas un choix =========================================

def test_une_note_de_reprise_n_est_pas_un_choix_de_l_editeur(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mr Nobody")
    ecrire(p, rr.noter_reprise(lire(p), "aaaa0001", {"title": "Mr Nobody"}))
    bloc = render_rattachement(lire(p), SOURCE)  # sur une carte pas encore publiée, la note n'est rien
    assert "comme tu l’as choisi" not in bloc and "Rattachée à" in bloc
    choisie = rr.noter_reprise(rr.poser_choix(SOURCE, lire(carte(depot, "ubm-8")), "aaaa0001"), "aaaa0001", {})
    assert "choisi" not in choisie[rr.CHAMP]


def test_une_note_sur_un_brouillon_ne_suit_pas_une_carte_qui_change_d_oeuvre(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mr Nobody")
    ecrire(p, rr.noter_reprise(lire(p), "aaaa0001", {"title": "Mr Nobody"}))
    ecrire(p, {**lire(p), "title": "Inception", "creator": "Christopher Nolan"})
    assert rr.proposer(SOURCE, lire(p)).action == "emettre"
    assert not finaliser().refused
    assert lire(p_f)["title"] == "Mr. Nobody" and itemid(depot, 9) != "aaaa0001" and rr.CHAMP not in lire(p)


def test_une_note_sur_un_brouillon_garde_le_choix_de_l_editeur(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002", createur="Autre")
    commiter(depot)
    p = carte(depot, "ubm-9")
    choisie = rr.poser_choix(SOURCE, lire(p), "aaaa0002", "carte", "fiche")  # sinon un double de aaaa0001
    attendu = dict(choisie[rr.CHAMP])
    ecrire(p, rr.noter_reprise(choisie, "aaaa0002", {"creator": "Autre"}))
    assert rr.sans_reprise(lire(p))[rr.CHAMP] == attendu
    assert "comme tu l’as choisi" in render_rattachement(lire(p), SOURCE)
    assert not finaliser().refused and itemid(depot, 9) == "aaaa0002"


def test_une_note_de_reprise_aux_valeurs_illisibles_est_ignoree(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p = carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001", "valeurs": {"title": ["Dune"]}})
    assert rr.choix_de(lire(p)) is None
    render_rattachement(lire(p), SOURCE)
    assert not finaliser().refused


def test_une_note_corrompue_sur_une_carte_pas_encore_publiee_n_est_pas_un_choix(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001", "valeurs": {"title": ["Dune"]}})
    assert rr.CHAMP not in rr.sans_reprise(lire(p))
    assert "comme tu l’as choisi" not in review_rattachement.render_rattachement(lire(p), SOURCE)


# ===== les ISBN d'un livre (« ISBN-MULTI A », 14/12/2026) ==============================
# Quatre ISBN-13 valides, écrits en dur : A, B, C et D.
A, B, C, D = "9782070360024", "9782253007029", "9782017101017", "9782843860010"


def _ids(isbn=None, isbns=None) -> dict:
    return {"externalIds": {k: v for k, v in (("isbn", isbn), ("isbns", isbns)) if v}}


@pytest.mark.parametrize(("fiche_ids", "cartes", "attendu"), [
    # Une fiche « A B » et une carte « B C » : l'union « A B C », l'isbn de la fiche en tête de chaque copie.
    (_ids(A, f"{A} {B}"), [_ids(B, f"{B} {C}")], {"externalIds.isbn": A, "externalIds.isbns": f"{A} {B} {C}"}),
    # Une fiche sans ISBN reçoit l'ensemble de la carte.
    ({}, [_ids(A, f"{A} {B}")], {"externalIds.isbn": A, "externalIds.isbns": f"{A} {B}"}),
    # Deux cartes d'accord entre elles par la fiche : « A B » puis « B ».
    ({}, [_ids(A, f"{A} {B}"), _ids(B)], {"externalIds.isbn": A, "externalIds.isbns": f"{A} {B}"}),
    # Un ISBN sans rien de commun (D) : ni union ni conflit.
    (_ids(A, f"{A} {B}"), [_ids(D)], {}),
    # Revue, tour 1, R3 : une carte finalisée sans rien de commun (D) suffit : l'union s'écrirait sur sa copie et lui prendrait son ISBN.
    (_ids(A), [_ids(D), _ids(A, f"{A} {C}")], {}),
    # Une carte sans ISBN, une carte qui n'apporte rien : rien à écrire.
    (_ids(A, f"{A} {B}"), [{}], {}),
    (_ids(A, f"{A} {B}"), [_ids(A, f"{A} {B}")], {}),
    # Une carte qui n'a que « B » reçoit l'ensemble de la fiche : chaque copie porte le même.
    (_ids(A, f"{A} {B}"), [_ids(B)], {"externalIds.isbn": A, "externalIds.isbns": f"{A} {B}"}),
    ({}, [{}], {}),
])
def test_les_isbn_s_unissent_quand_ils_ont_un_isbn_commun(fiche_ids, cartes, attendu):
    f = {"title": "X", "types": ["film"], **fiche_ids}
    champs, conflits = rr.champs_de_fiche(f, [{"id": f"ubm-{i}", "title": "X", "types": ["film"], **c}
                                              for i, c in enumerate(cartes, 1)])
    assert champs == attendu and conflits == []


@pytest.mark.parametrize(("fiche_ids", "cartes", "existantes", "attendu"), [
    # R3 : table d'états, fiche x copies déjà rattachées x cartes finalisées (cases vides, d'accord, C3).
    # Fiche avec ISBN, aucune copie existante : rien de nouveau (les cas ci-dessus).
    (_ids(A), [_ids(A)], [_ids(D)], {}),  # une copie existante en C3 : rien n'est écrit, elle garde D
    (_ids(A), [_ids(A, f"{A} {B}")], [_ids(D)], {}),  # même avec une carte finalisée qui apporterait B
    (_ids(A), [_ids(A)], [_ids(A, f"{A} {C}")], {"externalIds.isbn": A, "externalIds.isbns": f"{A} {C}"}),  # une publiée « A C » : C reste
    (_ids(A, f"{A} {B}"), [_ids(B)], [_ids(A, f"{A} {C}")], {"externalIds.isbn": A, "externalIds.isbns": f"{A} {B} {C}"}),
    (_ids(A), [_ids(A)], [{}], {}),  # une copie existante sans ISBN ne dit rien
    (_ids(A), [_ids(A)], [_ids(A)], {}),  # d'accord partout : rien à écrire
    (_ids(A), [_ids(D)], [_ids(A, f"{A} {C}")], {}),  # carte finalisée en C3, copie d'accord : rien
    # Fiche vide : la référence est la première copie qui a des ISBN (les copies existantes d'abord).
    ({}, [_ids(B)], [_ids(A, f"{A} {B}")], {"externalIds.isbn": A, "externalIds.isbns": f"{A} {B}"}),
    ({}, [_ids(D)], [_ids(A)], {}),  # la carte finalisée n'a rien de commun avec la copie de référence
    ({}, [{}], [_ids(A), _ids(D)], {}),  # deux copies existantes en C3 entre elles : ni union ni écrasement
    ({}, [{}], [{}], {}),
])
def test_les_isbn_des_copies_deja_rattachees_comptent_dans_l_union_et_une_en_c3_l_interdit(fiche_ids, cartes, existantes, attendu):
    """« ISBN-MULTI A », revue, tour 1, R3 : `ecrire_oeuvre` écrit l'ISBN sur toutes les copies de l'œuvre, pas seulement
    sur celles qu'on finalise : l'union porte les ISBN de toutes, et une seule copie sans rien de commun avec la
    référence (C3) l'empêche, sa lacune de catalogue restant à l'éditeur."""
    f = {"title": "X", "types": ["film"], **fiche_ids}
    champs, conflits = rr.champs_de_fiche(
        f, [{"id": f"ubm-{i}", "title": "X", "types": ["film"], **c} for i, c in enumerate(cartes, 1)],
        [{"id": f"ubm-{i}", "title": "X", "types": ["film"], **c} for i, c in enumerate(existantes, 10)])
    assert champs == attendu and conflits == []


def _avec_isbn(chemin, isbn, isbns=None):
    doc = lire(chemin)
    return ecrire(chemin, {**doc, **_ids(isbn, isbns)})


def test_une_fiche_existante_et_une_carte_d_isbn_communs_prennent_l_union(depot):
    p_f = _avec_isbn(fiche(depot, "aaaa0001"), A, f"{A} {B}")
    commiter(depot)
    p_9 = _avec_isbn(carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001"}), B, f"{B} {C}")
    assert not finaliser().refused
    assert lire(p_f)["externalIds"] == lire(p_9)["externalIds"] == {"isbn": A, "isbns": f"{A} {B} {C}"}


def test_une_carte_d_un_autre_isbn_se_finalise_sans_refus_ni_union(depot):
    """Un ISBN sans rien de commun n'est pas un conflit : l'éditeur ne peut pas le lever (`review_edit` n'expose
    pas `isbns`), la finalisation refuserait pour toujours."""
    p_f = _avec_isbn(fiche(depot, "aaaa0001"), A, f"{A} {B}")
    commiter(depot)
    p_9 = _avec_isbn(carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001"}), D)
    plan = finaliser()
    assert not plan.refused and plan.items_reused == ["aaaa0001"]
    assert lire(p_f)["externalIds"] == {"isbn": A, "isbns": f"{A} {B}"} and lire(p_9)["externalIds"] == {"isbn": D}


def test_deux_cartes_d_isbn_communs_font_naitre_une_fiche_neuve_avec_l_union(depot):
    fiche(depot, "aaaa0001", titre="Un autre livre", createur="Un autre auteur")  # le dépôt Git doit suivre un fichier
    commiter(depot)
    p_1 = _avec_isbn(carte(depot, "ubm-1"), A, f"{A} {B}")
    p_2 = _avec_isbn(carte(depot, "ubm-2"), B)
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1
    fiche_neuve = depot / "items" / SOURCE / f"{plan.items_created[0]}.json"
    attendu = {"isbn": A, "isbns": f"{A} {B}"}
    assert lire(fiche_neuve)["externalIds"] == lire(p_1)["externalIds"] == lire(p_2)["externalIds"] == attendu


@pytest.mark.parametrize(("premiere", "autre", "attendu"), [
    (_ids(A, f"{A} {B}"), _ids(B, f"{B} {C}"), {"isbn": A, "isbns": f"{A} {B} {C}"}),  # l'union, l'isbn de la première
    ({}, _ids(B, f"{B} {C}"), {"isbn": B, "isbns": f"{B} {C}"}),  # sans ISBN, la première prend celui de l'autre
    (_ids(A, f"{A} {B}"), _ids(D), {"isbn": A, "isbns": f"{A} {B}"}),  # rien de commun : la première reste telle quelle
])
def test_avec_la_carte_unit_les_isbn_de_la_fiche_neuve_et_de_l_autre_carte(premiere, autre, attendu):
    """La fiche neuve (domaine) que rejoint une autre carte : `avec_la_carte` seule, que `neuves_a_aligner` rattrape sinon."""
    from rattachement_choix import avec_la_carte
    from repository.serialization.item_codec import item_from_dict
    base = {"id": "i1", "types": ["film"], "title": "T", "schemaVersion": 1}
    ids = avec_la_carte(item_from_dict({**base, **premiere}), item_from_dict({**base, **autre})).external_ids
    assert {"isbn": ids.isbn, "isbns": ids.isbns} == {k: attendu.get(k) for k in ("isbn", "isbns")}


def test_une_copie_deja_rattachee_en_c3_garde_son_isbn_quand_une_carte_se_finalise(depot):
    """R3 : la finalisation d'une carte d'accord ne fait pas perdre son ISBN à une copie rattachée plus tôt, en C3."""
    p_f = _avec_isbn(fiche(depot, "aaaa0001"), A)
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = _avec_isbn(carte(depot, "ubm-1", guid="g1"), D)
    commiter(depot)
    p_9 = _avec_isbn(carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001"}), A, f"{A} {B}")
    assert not finaliser().refused
    assert lire(p_1)["externalIds"] == {"isbn": D}  # la lacune du catalogue reste
    assert lire(p_f)["externalIds"] == {"isbn": A} and lire(p_9)["externalIds"] == {"isbn": A, "isbns": f"{A} {B}"}


def test_une_carte_deja_publiee_avec_un_isbn_de_plus_le_garde_dans_l_union(depot):
    """R3 : la carte publiée « A C » apporte C à l'union, que toutes les copies reçoivent."""
    p_f = _avec_isbn(fiche(depot, "aaaa0001"), A, f"{A} {B}")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = _avec_isbn(carte(depot, "ubm-1", guid="g1"), A, f"{A} {C}")
    commiter(depot)
    p_9 = _avec_isbn(carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001"}), B)
    assert not finaliser().refused
    tous = {"isbn": A, "isbns": f"{A} {B} {C}"}
    assert lire(p_f)["externalIds"] == lire(p_1)["externalIds"] == lire(p_9)["externalIds"] == tous
