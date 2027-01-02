"""Le client juge `donnees.recuperation` de `/ecran` (PR-07b-8, tranche 8.4, 23/11 ; plan PR-07b § 3.15 T-CONFLIT ;
PR07b-D19, D36, PR07b-8.3-a).

Les formes bonnes sont les six fixtures écrites par le TypeScript (F1) ; chaque forme fausse est l'une d'elles, abîmée
à un seul endroit. Une réponse illisible est une erreur pour `/ecran` : rien n'a pu partir (6.1-c).
"""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest

import client_publieur as cp

RACINE = Path(__file__).parent.parent
ECOUTE = RACINE / "tests" / "fixtures" / "ecoute"
K = {"conflit": "ecran-conflit-200.json", "defauts": "ecran-defauts-200.json", "motif": "ecran-motif-200.json",
     "conflit-illisible": "ecran-conflit-illisible-200.json", "defauts-illisibles": "ecran-defauts-illisibles-200.json",
     "conflit-et-defauts": "ecran-conflit-et-defauts-200.json"}
PLAFONNE = "ecran-conflit-plafonne-200.json"  # PR07b-8.T1-a, T1-2 : 201 entités, 200 montrées, `plus` vaut 1


def lue(nom: str) -> dict:
    return json.loads((ECOUTE / nom).read_bytes())


def rec(o: dict) -> dict:
    return o["ecran"]["donnees"]["recuperation"]


def entite(o: dict, i: int = 0) -> dict:
    return rec(o)["conflit"]["entites"][i]


@pytest.mark.parametrize("nom", [*K.values(), PLAFONNE, "ecran-200.json", "ecran-bloque-200.json"])
def test_les_fixtures_du_typescript_passent(nom):
    cp.forme("/ecran", lue(nom))


def test_chaque_cas_du_typescript_a_sa_fixture():
    assert set(K) == set(cp.CHAMPS_DU_CAS)
    assert all(rec(lue(nom))["cas"] == cas for cas, nom in K.items())


def test_t1_2_la_fixture_plafonnee_dit_le_reste():
    o = lue(PLAFONNE)

    assert (len(rec(o)["conflit"]["entites"]), rec(o)["plus"], rec(o)["plusImpossibles"]) == (200, 1, 0)


@pytest.mark.parametrize("plus,impossibles", [(0, 0), (1, 0), (1, 1), (5, 5)])
def test_t2_2_plus_impossibles_va_de_zero_a_plus(plus, impossibles):
    o = lue(K["conflit"])
    rec(o).update(plus=plus, plusImpossibles=impossibles)

    cp.forme("/ecran", o)


def test_f2_les_tables_sont_celles_du_typescript():
    source = (RACINE / "src" / "lib" / "catalog" / "empreinte.ts").read_text(encoding="utf-8")
    assert tuple(re.findall(r"'(\w+)'", re.search(r"export const TABLES = \[(.+?)\]", source)[1])) == cp.TABLES


FAUSSES = {
    "absent": ("motif", lambda o: o["ecran"]["donnees"].pop("recuperation")),
    "pas-un-objet": ("motif", lambda o: o["ecran"]["donnees"].update(recuperation="motif")),
    "cas-inconnu": ("motif", lambda o: rec(o).update(cas="autre")),
    "cas-liste": ("motif", lambda o: rec(o).update(cas=["motif"])),
    "cas-absent": ("motif", lambda o: rec(o).pop("cas")),
    "motif-champ-en-plus": ("motif", lambda o: rec(o).update(fichier="x")),
    "defauts-vides": ("defauts", lambda o: rec(o).update(defauts=[])),
    "defauts-pas-liste": ("defauts", lambda o: rec(o).update(defauts="x")),
    "defaut-pas-texte": ("defauts", lambda o: rec(o)["defauts"].append(1)),
    "defauts-absents": ("defauts", lambda o: rec(o).pop("defauts")),
    "fichier-absent": ("conflit-illisible", lambda o: rec(o).pop("fichier")),
    "fichier-pas-texte": ("defauts-illisibles", lambda o: rec(o).update(fichier=1)),
    "conflit-absent": ("conflit", lambda o: rec(o).pop("conflit")),
    "conflit-en-plus": ("conflit", lambda o: rec(o)["conflit"].update(x=1)),
    "v-2": ("conflit", lambda o: rec(o)["conflit"].update(v=2)),
    "v-booleen": ("conflit", lambda o: rec(o)["conflit"].update(v=True)),
    "numero-negatif": ("conflit", lambda o: rec(o)["conflit"].update(numero=-1)),
    "numero-decimal": ("conflit", lambda o: rec(o)["conflit"].update(numero=1.5)),
    "numero-booleen": ("conflit", lambda o: rec(o)["conflit"].update(numero=True)),
    "numero-trop-grand": ("conflit", lambda o: rec(o)["conflit"].update(numero=2**53)),
    "entites-vides": ("conflit", lambda o: rec(o)["conflit"].update(entites=[])),
    "entites-pas-liste": ("conflit", lambda o: rec(o)["conflit"].update(entites={})),
    "entite-pas-objet": ("conflit", lambda o: rec(o)["conflit"]["entites"].append("x")),
    "ligne-inconnue": ("conflit", lambda o: entite(o).update(ligne="C9")),
    "ligne-liste": ("conflit", lambda o: entite(o).update(ligne=["C2"])),
    "table-inconnue": ("conflit", lambda o: entite(o).update(table="autre")),
    "table-liste": ("conflit", lambda o: entite(o).update(table=["oeuvres"])),
    "cle-pas-texte": ("conflit", lambda o: entite(o).update(cle=1)),
    "conflit-sans-champs": ("conflit", lambda o: entite(o).pop("champs")),
    "conflit-champs-vides": ("conflit", lambda o: entite(o).update(champs=[])),
    "conflit-champs-pas-liste": ("conflit", lambda o: entite(o).update(champs={})),
    "conflit-avec-raison": ("conflit", lambda o: entite(o).update(raison="x")),
    "champ-sans-publiee": ("conflit", lambda o: entite(o)["champs"][0].pop("publiee")),
    "champ-en-plus": ("conflit", lambda o: entite(o)["champs"][0].update(x=1)),
    "champ-nom-pas-texte": ("conflit", lambda o: entite(o)["champs"][0].update(champ=1)),
    "impossible-sans-raison": ("conflit", lambda o: entite(o, 2).pop("raison")),
    "impossible-raison-nombre": ("conflit", lambda o: entite(o, 2).update(raison=1)),
    "impossible-avec-champs": ("conflit", lambda o: entite(o, 2).update(champs=[])),
    "k7-entite-fausse": ("conflit-et-defauts", lambda o: entite(o).update(ligne="C9")),
    "plus-absent": ("conflit", lambda o: rec(o).pop("plus")),
    "plus-negatif": ("conflit", lambda o: rec(o).update(plus=-1)),
    "plus-booleen": ("conflit", lambda o: rec(o).update(plus=False)),
    "plus-texte": ("conflit", lambda o: rec(o).update(plus="1")),
    "plus-decimal": ("conflit", lambda o: rec(o).update(plus=1.5)),
    "k7-plus-absent": ("conflit-et-defauts", lambda o: rec(o).pop("plus")),
    "plus-impossibles-absent": ("conflit", lambda o: rec(o).pop("plusImpossibles")),
    "k7-plus-impossibles-absent": ("conflit-et-defauts", lambda o: rec(o).pop("plusImpossibles")),
    "plus-impossibles-negatif": ("conflit", lambda o: rec(o).update(plusImpossibles=-1)),
    "plus-impossibles-booleen": ("conflit", lambda o: rec(o).update(plusImpossibles=False)),
    "plus-impossibles-texte": ("conflit", lambda o: rec(o).update(plusImpossibles="0")),
    "plus-impossibles-decimal": ("conflit", lambda o: rec(o).update(plusImpossibles=0.0)),
    "plus-impossibles-au-dela-de-plus": ("conflit", lambda o: rec(o).update(plus=1, plusImpossibles=2)),
    "k7-plus-impossibles-au-dela-de-plus": ("conflit-et-defauts", lambda o: rec(o).update(plus=0, plusImpossibles=1)),
    "acceptable-absent": ("defauts", lambda o: rec(o).pop("acceptable")),
    "acceptable-entier": ("defauts", lambda o: rec(o).update(acceptable=1)),
    "acceptable-texte": ("defauts", lambda o: rec(o).update(acceptable="true")),
}


@pytest.mark.parametrize("cas", FAUSSES)
def test_une_forme_fausse_est_illisible(cas):
    k, abimer = FAUSSES[cas]
    o = copy.deepcopy(lue(K[k]))
    abimer(o)

    with pytest.raises(cp.ReponseIllisible):
        cp.forme("/ecran", o)
    r = cp._juger("/ecran", 200, json.dumps(o).encode(), "un")
    assert (r.conduite, r.texte) == ("erreur", cp.ILLISIBLE)


@pytest.mark.parametrize("valeur", [None, 1, 1.5, True, "x", [1], {"a": [None]}], ids=str)
@pytest.mark.parametrize("cote", ["avant", "publiee", "venus"])
def test_une_valeur_de_champ_est_tout_json(cote, valeur):
    o = lue(K["conflit"])
    entite(o)["champs"][0][cote] = valeur

    cp.forme("/ecran", o)


def test_le_plus_grand_numero_sur_passe():
    o = lue(K["conflit"])
    rec(o)["conflit"]["numero"] = 2**53 - 1

    cp.forme("/ecran", o)


def test_t2_n1_chaque_verdict_impossible_du_typescript_est_connu_du_client():
    """F1 : les verdicts impossibles se lisent dans le schéma du TS (`fichiersConflit.ts`), non dans une liste écrite ici ;
    un verdict ajouté côté TS que `_entite_du_conflit` ne connaît pas fait rougir ce test (T2-N1 : I3 n'était pas connu)."""
    source = (RACINE / "src" / "publieur" / "fichiersConflit.ts").read_text(encoding="utf-8")
    verdicts = re.findall(r"ligne: z\.enum\(\[([^\]]*)\]\), raison", source)
    assert len(verdicts) == 1
    lignes = re.findall(r"'(I\d+)'", verdicts[0])
    modele = dict(entite(lue(K["conflit"]), 2))  # la fixture du TS porte un impossible (I1) : sa forme est celle du TS
    assert modele["ligne"] in lignes
    for ligne in lignes:
        cp._entite_du_conflit({**modele, "ligne": ligne})
