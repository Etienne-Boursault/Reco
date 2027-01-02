"""Le client de l'écoute, routes de 07b-7 (PR-07b-7, tranche 7.2, 23/11 ; plan PR-07b § 1.7, T-ROUTES,
T-REPONSE ; PR07v-D109) : `/historique`, `/retour` et `/signaler` lisent les fixtures écrites par le
TypeScript (F1) ; les `donnees` d'une page de l'historique, le nom ou le refus d'un retour hors de leur forme
lèvent `ReponseIllisible`. Les bornes et l'illisible d'une lecture sont joués dans `test_client_publieur.py`.
"""
# ruff: noqa: F811 (les fixtures `ecoute`, `environ`, `journal`, importées, sont demandées par leur nom)
from __future__ import annotations

import json

import pytest

import client_publieur as cp
from test_client_publieur import (  # noqa: F401 (les fixtures)
    _avec,
    _plus,
    appeler,
    ecoute,
    environ,
    fixture,
    journal,
    octets,
)

ROUTES_07B7 = [
    ("/historique", "historique-200.json"), ("/retour", "retour-preparee.json"), ("/retour", "retour-refus.json"),
    ("/signaler", "signaler-fait.json"), ("/signaler", "signaler-refus.json"), ("/signaler", "signaler-salon-refus.json"),
    ("/ecran", "ecran-vue-retour-200.json"),
]


@pytest.mark.parametrize(("route", "nom"), ROUTES_07B7)
def test_client_f1_les_lignes_de_07b7_se_lisent_par_leur_route(route, nom):
    cp.forme(route, fixture(nom))


def test_client_f1_un_refus_de_preparer_sans_donnees_se_lit():
    # `principal` rend un arrêt nommé (`ErreurDossier`) sans `donnees` : le texte seul.
    cp.forme("/retour", {k: v for k, v in fixture("retour-refus.json").items() if k != "donnees"})


def _historique(**ligne):
    o = fixture("historique-200.json")
    o["donnees"]["lignes"][0].update(ligne)
    return o


HORS_FORME_07B7 = [
    ("/historique", "numéro en texte", _historique(numero="45")),
    ("/historique", "numéro booléen", _historique(numero=True)),
    ("/historique", "date absente", {**fixture("historique-200.json"), "donnees": {"lignes": [{"numero": 1, "cleId": "k", "texte": "t"}], "suite": False}}),
    ("/historique", "appareil non texte", _historique(cleId=None)),
    ("/historique", "texte non texte", _historique(texte=3)),
    ("/historique", "suite non booléenne", {**fixture("historique-200.json"), "donnees": {"lignes": [], "suite": 0}}),
    ("/historique", "lignes pas une liste", {**fixture("historique-200.json"), "donnees": {"lignes": {}, "suite": False}}),
    ("/historique", "lu sans donnees", {k: v for k, v in fixture("historique-200.json").items() if k != "donnees"}),
    ("/retour", "préparée sans nom", _avec("retour-preparee.json", donnees={"type": "complet"})),
    ("/retour", "préparée sans donnees", {k: v for k, v in fixture("retour-preparee.json").items() if k != "donnees"}),
    ("/retour", "refus non texte", _avec("retour-refus.json", donnees={"refus": ["x"]})),
    ("/retour", "ligne d'une autre commande", fixture("historique-200.json")),
]


@pytest.mark.parametrize(("route", "cas", "o"), HORS_FORME_07B7, ids=[c for _, c, _ in HORS_FORME_07B7])
def test_client_f1_07b7_hors_de_sa_forme_leve(route, cas, o):
    with pytest.raises(cp.ReponseIllisible):
        cp.forme(route, o)


@pytest.mark.parametrize(("route", "nom", "chemin"), [
    ("/historique", "historique-200.json", ("donnees",)), ("/historique", "historique-200.json", ("donnees", "lignes", 0)),
])
def test_client_f1_07b7_un_champ_en_plus_leve(route, nom, chemin):
    o = fixture(nom)
    _plus(o, *chemin)
    with pytest.raises(cp.ReponseIllisible):
        cp.forme(route, o)


def test_reponse_t_retour_preparee_et_refus_vont_a_la_route(ecoute, environ, journal):
    for nom in ("retour-preparee.json", "retour-refus.json"):
        r = appeler(ecoute, environ, journal, "/retour", 200, octets(nom), {"numero": 41})
        assert (r.conduite, r.corps) == ("suite", fixture(nom))
    assert [(route, json.loads(corps)) for route, _, corps in ecoute.recues] == [("/retour", {"numero": 41})] * 2
    hors = json.dumps(_avec("retour-preparee.json", donnees={})).encode()
    r = appeler(ecoute, environ, journal, "/retour", 200, hors, {"numero": 41})
    assert (r.conduite, r.texte) == ("attendre", cp.ILLISIBLE)  # une action a pu partir (D30)


# --- Revue de 07b-7, tour 2, T2-4 : les bloquants d'un refus de retour ---------------------------

def _bloquants(valeur):
    o = fixture("retour-refus.json")
    o["donnees"]["bloquants"] = valeur
    return o


def test_t2_4_des_bloquants_en_forme_se_lisent():
    cp.forme("/retour", _bloquants([{"regle": "plafond", "message": "pages : 9 000 pour 8 000 au plus"}, {"message": "x"}]))
    cp.forme("/retour", _bloquants([]))


@pytest.mark.parametrize("valeur", ["texte", {"message": "x"}, ["x"], [{"regle": "r"}], [{"message": 3}], [{"message": "x"}, None]],
                         ids=["texte", "objet", "chaine", "sans message", "message non texte", "un bloquant nul"])
def test_t2_4_des_bloquants_hors_de_leur_forme_levent(valeur):
    with pytest.raises(cp.ReponseIllisible):
        cp.forme("/retour", _bloquants(valeur))
