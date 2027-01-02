"""Le compte rendu de la dernière actualisation (PR-07b-R1, tranche R1.6, 23/11 ; plan PR-07b-R § 3.6, T-COMPTE-RENDU ; C-6, L-7, PR07bR-D15).

« Prête » n'est dit que si la vue X est ouverte et que `_peut_publier` est vrai : la règle du bouton, et elle seule (F2).
Chaque cas où la promesse serait fausse a son test (F8) : O17, retrait sous `?actualise=1`, `premiere`, journal qui a bougé, vue incomplète.
Les attendus sont en dur (F6).
"""
from __future__ import annotations

import copy
import html
import json
import logging
import re
from pathlib import Path

import pytest

from review_render_publier import page_ecran, rendre_ecran
from test_review_render_publier import ARRIVEE, DEPART, VIDE, VUE, C, etat

NOM = VUE["preparation"]
PRETE = f"la préparation {NOM} est prête : à voir avant de l’approuver"
NEUTRE = f"préparation {NOM} faite : actualise pour savoir si elle est toujours à jour"
PERIME = "ce compte rendu ne vaut plus : la publication en ligne a changé, actualise"
BLOQUEE = f"préparation {NOM} faite, mais elle ne peut pas être publiée telle quelle : voir l’état ci-dessus et la préparation ci-dessous"
BOUTON = "Approuver et publier"
O18 = json.loads((Path(__file__).parent / "fixtures" / "ecoute" / "actualiser-200.json").read_bytes())


def rendu(nom: str = NOM, cas: str = "O18", texte: str | None = None) -> dict:
    """Le compte rendu O18 de la fixture, au nom et au cas donnés."""
    return {**copy.deepcopy(O18), "vue": nom, "cas": cas, "texte": PRETE if texte is None else texte}


def avec(cr: dict | None = None, **options) -> dict:
    e = etat(**options)
    e["actualisation"] = rendu() if cr is None else cr
    return e


def tete(page: str) -> str:
    """La phrase du compte rendu, sans sa date ; une page sans compte rendu lève."""
    p = re.search(r"<h2>Dernière actualisation</h2><p>(.*?)</p>", page)
    return html.unescape(p.group(1)).split(" : ", 1)[1]


def vue_avec(**champs) -> dict:
    return {**copy.deepcopy(VUE), **champs}


BLOCAGE = {"nom": "BLOQUE-TEST", "motif": "un motif"}
ENVOI = {"envoiId": "e-42", "arrivee": None}
JOURNAL_BOUGE = {"lignes": 3, "bouge": True, "partiront": 0, "caducs": 0}
AUTRE_EMPREINTE = {"numero": 41, "empreinte": "f" * 64}
PREMIERE = {**VUE, "preparation": "0-abababababab", "type": "premiere", "depart": {"numero": 0, "empreinte": VIDE}}


# --- CR1, CR2 : ni compte rendu, ni autre cas qu'O18 -------------------------------------------------------------------------

def test_cr1_le_compte_rendu_d_une_autre_preparation_ne_s_affiche_pas():
    page = page_ecran(avec(rendu("45-cdcdcdcdcdcd")))

    assert "Dernière actualisation" not in page and "prête" not in page


@pytest.mark.parametrize("options", [{}, {"blocages": [BLOCAGE]}, {"vue": vue_avec(journal=JOURNAL_BOUGE)}], ids=["publiable", "blocage", "journal"])
def test_cr2_o17_garde_rien_ne_change(options):
    assert tete(page_ecran(avec(rendu(cas="O17", texte="rien ne change"), **options))) == "rien ne change"


def test_cr2_un_autre_cas_garde_son_texte_meme_sous_un_ecran_illisible():
    e = avec(rendu(cas="O11", texte="attendre : le tour de la chaîne"))
    e["ecran"] = {"issue": "erreur", "texte": "état illisible"}

    assert tete(page_ecran(e)) == "attendre : le tour de la chaîne"


# --- CR3 : l'écran ne dit rien de l'état ---------------------------------------------------------------------------------------

@pytest.mark.parametrize("avec_vue", [True, False], ids=["vue ouverte", "sans vue"])
def test_cr3_ecran_illisible_phrase_neutre(avec_vue):
    e = avec()
    e["ecran"] = {"issue": "erreur", "texte": "état illisible"}
    if not avec_vue:
        e["vue"] = None

    page = page_ecran(e)

    assert tete(page) == NEUTRE and "prête" not in page and BOUTON not in page


# --- CR4 : la publication en ligne a changé -------------------------------------------------------------------------------------

@pytest.mark.parametrize("c", [{**C, "apres": {"numero": 42, "empreinte": "9" * 64}}, None], ids=["C a avancé", "plus de C"])
@pytest.mark.parametrize("avec_vue", [True, False], ids=["vue ouverte", "sans vue"])
def test_cr4_le_depart_du_nom_n_est_plus_c(c, avec_vue):
    e = avec(c=c)
    if not avec_vue:
        e["vue"] = None

    page = page_ecran(e)

    assert tete(page) == PERIME and "prête" not in page and BOUTON not in page


def test_cr4_un_nom_a_tres_nombreux_chiffres_ne_casse_pas_la_page():
    """La forme du nom n'a pas de longueur maximale, et `int` lève au-delà de 4 300 chiffres."""
    e = avec(rendu("1" * 5000 + "-abababababab"))
    e["vue"] = None

    page, lisible = rendre_ecran(e)

    assert lisible and tete(page) == PERIME


# --- CR5 : même départ, aucune vue ouverte ---------------------------------------------------------------------------------------

def test_cr5_retrait_sous_actualise_sans_vue():
    e = avec()
    e["vue"] = None  # `?actualise=1`, par exemple après un retrait (H1) : le lot préparé ne vaut peut-être plus

    page = page_ecran(e)

    assert tete(page) == NEUTRE and "prête" not in page


def test_cr5_vue_illisible():
    page = page_ecran(avec(issue_vue="erreur"))

    assert tete(page) == NEUTRE and "prête" not in page and BOUTON not in page


# --- CR6 : vue X ouverte, le bouton refuse ------------------------------------------------------------------------------------------

REFUS = {
    "journal qui a bougé": {"vue": vue_avec(journal=JOURNAL_BOUGE)},
    "blocage": {"blocages": [BLOCAGE]},
    "envoi en cours": {"envois": [ENVOI]},
    "vue incomplète": {"vue": vue_avec(incomplet=["un champ ne se montre pas"])},
    "arrivée égale au départ": {"vue": vue_avec(arrivee={**ARRIVEE, "empreinte": DEPART["empreinte"]})},
    "même numéro, autre empreinte": {"vue": vue_avec(depart=AUTRE_EMPREINTE)},
}


@pytest.mark.parametrize("options", REFUS.values(), ids=REFUS.keys())
def test_cr6_le_bouton_refuse_donc_pas_pret(options):
    page = page_ecran(avec(**options))

    assert tete(page) == BLOQUEE and "prête" not in page and BOUTON not in page


# --- CR7 : la seule voie vers « prête » ------------------------------------------------------------------------------------------------

def test_cr7_vue_ouverte_et_bouton_present():
    page = page_ecran(avec())

    assert tete(page) == PRETE and BOUTON in page


def test_cr7_une_premiere_part_de_zero():
    nom = PREMIERE["preparation"]
    texte = f"la préparation {nom} est prête : à voir avant de l’approuver"

    page = page_ecran(avec(rendu(nom, texte=texte), c=None, vue=PREMIERE))

    assert tete(page) == texte and BOUTON in page


def test_une_premiere_sans_vue_reste_neutre():
    nom = PREMIERE["preparation"]
    e = avec(rendu(nom, texte=f"la préparation {nom} est prête : à voir avant de l’approuver"), c=None)
    e["vue"] = None

    page = page_ecran(e)

    assert tete(page) == f"préparation {nom} faite : actualise pour savoir si elle est toujours à jour" and "prête" not in page


# --- Hors de sa forme (F4) ------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("nom", [None, "pas-un-nom"], ids=["sans nom", "nom hors de sa forme"])
def test_o18_sans_nom_valide_rend_l_ecran_illisible_et_journalise(nom, caplog):
    e = avec(rendu(nom))
    e["vue"] = None

    with caplog.at_level(logging.ERROR):
        page, lisible = rendre_ecran(e)

    assert not lisible and "prête" not in page and BOUTON not in page and "illisible au rendu" in caplog.text


def test_o18_nom_hors_de_sa_forme_leve_aussi_sous_un_ecran_illisible():
    """Le nom se juge avant CR3 : sinon la phrase neutre répéterait un nom hors de sa forme."""
    e = avec(rendu("pas-un-nom"))
    e["vue"] = None
    e["ecran"] = {"issue": "erreur", "texte": "état illisible"}

    assert rendre_ecran(e)[1] is False
