"""Les adresses nouvelles à l'écran « Publier » (PR-07b-R1, tranche R1.3r, 23/11 ; plan PR-07b-R § 3.2, T-LIENS-NOUVEAUX ;
constats S-1, L-3 ; PR07bR-D14).

`ecran-vue-liens.json` est écrite par `sortie.test.ts` avec les vraies `adressesNouvelles` et `placerAdresses` : les mêmes
adresses en lignes (LN3 à LN5) et en groupes (LN6). Les attendus sont écrits en dur (F6). Une adresse est montrée entière,
échappée, jamais en lien cliquable, et aucune liste n'est plafonnée à l'affichage.
"""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from client_publieur import ILLISIBLE
from review_render_publier import page_ecran
from test_review_render_publier import REELLE

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "ecoute" / "ecran-vue-liens.json").read_bytes())
LIGNES, GROUPES = FIXTURE["lignes"], FIXTURE["groupes"]
BOUTON = "Approuver et publier"
EXEMPLE = "par exemple oeuvres a description"


def page_avec(adresses: dict, liens: list | None = None) -> str:
    etat = copy.deepcopy(REELLE)
    alertes = etat["vue"]["donnees"]["alertes"]
    alertes["adresses"] = adresses
    if liens is not None:
        alertes["liens"] = liens
    return page_ecran(etat)


@pytest.mark.parametrize("attendu", [
    f"<li><code>https://youtube.com@piege.example/p</code> : adresse illisible (1 ; {EXEMPLE})</li>",  # LN5
    f"<li><code>https://exemple.fr/nouvelle</code> : domaine exemple.fr (1 ; {EXEMPLE})</li>",  # LN4, domaine connu
    f"<li><code>https://piege.example/p?a=1&amp;b=2</code> : domaine nouveau piege.example (2 ; {EXEMPLE})</li>",  # LN4
    f"<li><code>http://store.steampowered.com/app/7/</code> : même adresse, schéma changé, domaine store.steampowered.com (1 ; {EXEMPLE})</li>",  # LN3
])
def test_chaque_ligne_montre_son_adresse_entiere_et_sa_nature(attendu):
    page = page_avec(LIGNES)
    assert "<h3>Liens à vérifier</h3>" in page and attendu in page
    assert BOUTON in page


@pytest.mark.parametrize("attendu", [
    "<li>adresse illisible : 1 adresse : <code>https://youtube.com@piege.example/p</code></li>",
    "<li>domaine exemple.fr : 1 adresse, aucune montrée faute de place</li>",
    "<li>domaine nouveau piege.example : 1 adresse, aucune montrée faute de place</li>",
    "<li>domaine store.steampowered.com, schéma changé : 1 adresse, aucune montrée faute de place</li>",
])
def test_ln6_chaque_groupe_dit_son_domaine_et_son_compte(attendu):
    assert attendu in page_avec(GROUPES)


def test_ln6_le_compte_est_le_vrai_quand_il_differe_des_adresses_montrees():
    groupe = {"domaine": "piege.example", "domaineNouveau": True, "schemaChange": True, "nombre": 5,
              "adresses": ["https://piege.example/1", "https://piege.example/2"]}
    assert ("<li>domaine nouveau piege.example, schéma changé : 5 adresses, dont "
            "<code>https://piege.example/1</code>, <code>https://piege.example/2</code></li>") in page_avec({"lignes": [], "groupes": [groupe]})


def test_aucune_liste_n_est_plafonnee_a_l_affichage():
    lignes = [{"adresse": f"https://a.example/{i}", "domaine": "a.example", "domaineNouveau": True, "occurrences": 1, "exemple": "e"} for i in range(1500)]
    groupes = [{"domaine": f"d{i}.example", "domaineNouveau": True, "schemaChange": False, "nombre": 1, "adresses": []} for i in range(1500)]
    assert page_avec({"lignes": lignes, "groupes": []}).count("<code>https://a.example/") == 1500
    assert page_avec({"lignes": [], "groupes": groupes}).count("domaine nouveau d") == 1500


def test_les_alertes_de_forme_restent_avec_les_adresses():
    forme = [{"plateforme": "steam", "avant": "https://avant.example/", "apres": "https://apres.example/", "occurrences": 2, "exemple": "liens x url"}]
    page = page_avec(LIGNES, forme)
    assert "steam : https://avant.example/ → https://apres.example/ (2 ; par exemple liens x url)" in page
    assert "<code>https://exemple.fr/nouvelle</code>" in page


def test_sans_adresse_ni_alerte_la_section_n_existe_pas():
    assert "Liens à vérifier" not in page_avec({"lignes": [], "groupes": []}, [])


def test_tout_est_echappe_et_rien_n_est_cliquable():
    piege = '"><script>alert(1)</script>'
    ligne = {"adresse": f"https://x.example/{piege}", "domaine": f"d{piege}", "domaineNouveau": True, "occurrences": 1, "exemple": f"e{piege}"}
    groupe = {"domaine": f"g{piege}", "domaineNouveau": False, "schemaChange": False, "nombre": 2, "adresses": [f"https://y.example/{piege}"]}
    page = page_avec({"lignes": [ligne], "groupes": [groupe]})
    assert "<script>alert" not in page
    assert page.count("&lt;script&gt;alert(1)") == 5
    assert 'href="http' not in page


@pytest.mark.parametrize("adresses", [
    {"lignes": [{"adresse": "https://a.example/", "occurrences": 1, "exemple": "e"}], "groupes": []},  # sans `domaine`
    {"lignes": [{"adresse": "https://a.example/", "domaine": "a.example", "occurrences": 1, "exemple": "e"}], "groupes": []},  # sans sa nature
    {"lignes": [], "groupes": [{"domaine": "a.example", "domaineNouveau": True, "schemaChange": False, "adresses": []}]},  # sans `nombre`
    {"lignes": []},  # sans `groupes`
])
def test_une_liste_hors_de_sa_forme_est_illisible_et_sans_bouton(adresses):
    page = page_avec(adresses)
    assert ILLISIBLE in page and BOUTON not in page
