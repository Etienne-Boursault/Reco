"""Les règles des liens en Python, gardées par les cas communs (O2-6, plan 2c § 4 et § 8).

`tools/liens_regles.py` et `tools/liens_fusion.py` portent `liens.ts`,
`plateforme.ts` et `liensOeuvre.ts`. Trois gardes :
- les cas de `tests/fixtures/liens/cas.json`, que joue aussi
  `tests/catalog/liensCas.test.ts` : l'attendu est le comportement du TS, un
  écart à la documentation y est noté (`ecart`) sans être corrigé ;
- la fidélité sur le corpus : chaque adresse distincte, telle que le TS la lit
  (`tests/fixtures/liens/fidelite.json`, écrite par `scripts/fidelite-liens.ts`) ;
- les méta-tests : chaque valeur de `regles-liens.json` a son cas, et
  `domain/item.py` (`_LINK_KINDS`, `_ETHICS_VALUES`) dit les mêmes listes.
"""
from __future__ import annotations

import copy
import json
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest

import _oeuvre_en_memoire as oem
import liens_fusion as lf
import liens_oeuvre as lo
import liens_regles as lr
from _croise_liens import differences_fidelite
from domain.item import _ETHICS_VALUES, _LINK_KINDS

RACINE = Path(__file__).resolve().parents[1]
CAS: dict[str, Any] = json.loads((RACINE / "tests/fixtures/liens/cas.json").read_text(encoding="utf-8"))
FIDELITE: dict[str, Any] = json.loads(
    (RACINE / "tests/fixtures/liens/fidelite.json").read_text(encoding="utf-8"))
REGLES: dict[str, Any] = json.loads(
    (RACINE / "src/lib/catalog/regles-liens.json").read_text(encoding="utf-8"))
SECTIONS = {s: liste for s, liste in CAS.items() if s != "description"}
CHAMPS_FUSION = {
    "liens": "liens", "formesEquivalentes": "formes_equivalentes",
    "formesReecrites": "formes_reecrites", "libellesReecrits": "libelles_reecrits",
    "doublons": "doublons", "illisibles": "illisibles", "attributsIllisibles": "attributs_illisibles",
    "retraits": "retraits", "contradictions": "contradictions",
    "attributsDivergents": "attributs_divergents", "libellesDivergents": "libelles_divergents",
    "ouRegarderAvances": "ou_regarder_avances",
    "rejetes": "rejetes", "rejetsIllisibles": "rejets_illisibles", "formesFixesEcartees": "formes_fixes_ecartees",
}
#: Plan 2c-3, § 6.1 : un attendu de `fusionner` sans ces champs les a vides (même règle que vitest).
DEFAUTS_FUSION = {"rejetes": [], "rejetsIllisibles": 0, "formesFixesEcartees": []}


def _adresse(entree: Any) -> Any:
    a = lr.adresse_lisible(entree)
    return None if a is None else {"hote": a.hote, "chemin": a.chemin, "requete": a.requete}


def _libelle(e: dict[str, Any]) -> dict[str, Any]:
    return {"valide": lr.libelle_valide(e["libelle"], e["url"], e.get("table")),
            "regle": lr.libelle_regle(e["libelle"], e["url"], e.get("table")),
            "respecte": lr.respecte_regle_libelle(e["libelle"])}


def _lire_lien(v: Any) -> dict[str, Any]:
    lecture = lf.lire_lien(v)
    return {"lien": lecture.lien, "attributsIllisibles": lecture.attributs_illisibles}


def _ou_regarder(liens: list[dict[str, Any]]) -> dict[str, Any]:
    out, avances = lf.ou_regarder_dabord(liens)
    return {"liens": out, "avances": avances}


def _fusionner(e: dict[str, Any]) -> dict[str, Any]:
    o = e.get("options") or {}
    r = lf.fusionner_liens(e["oeuvre"], e["listes"], contexte=o.get("contexte"),
                           forme_fixe=o.get("formeFixe", False), libelles=o.get("libelles"))
    return {cle: getattr(r, champ) for cle, champ in CHAMPS_FUSION.items()}


JOUEURS = {
    "adresses": lambda c: _adresse(c["entree"]),
    "plateforme": lambda c: lr.plateforme(c["entree"]),
    "estRecherche": lambda c: lr.est_recherche(c["entree"]),
    "cleAdresse": lambda c: lr.cle_adresse(c["entree"], c.get("contexte")),
    "canoniser": lambda c: lr.canoniser_url(c["entree"]),
    "formeFixe": lambda c: lr.forme_fixe(c["entree"], c.get("contexte")),
    "libelle": lambda c: _libelle(c["entree"]),
    "nature": lambda c: lr.nature_de_adresse(c["entree"]["url"], c["entree"]["nom"]),
    "poignee": lambda c: lr.poignee_des_liens(c["entree"]),
    "lireLien": lambda c: _lire_lien(c["entree"]),
    "ouRegarderDabord": lambda c: _ou_regarder(c["entree"]),
    "fusionner": lambda c: _fusionner(c["entree"]),
    "cleSure": lambda c: lf.cle_sure(c["entree"], c.get("contexte")),
    "nettoyer": lambda c: lo.nettoyer(c["entree"]),
    "fusionOeuvre": lambda c: oem.champs(c["entree"]),
}


def test_chaque_section_du_fichier_de_cas_a_son_joueur() -> None:
    assert list(SECTIONS) == list(JOUEURS)


@pytest.mark.parametrize(
    ("section", "cas"),
    [(s, c) for s, liste in SECTIONS.items() for c in liste],
    ids=[f"{s} — {c['nom']}" for s, liste in SECTIONS.items() for c in liste],
)
def test_cas_commun(section: str, cas: dict[str, Any]) -> None:
    """O2-6 : Python rend l'attendu du cas, celui du TS (passé par JSON, `undefined` valant `null`)."""
    rendu = JOUEURS[section](copy.deepcopy(cas))
    attendu = {**DEFAUTS_FUSION, **cas["attendu"]} if section == "fusionner" else cas["attendu"]
    assert json.loads(json.dumps(rendu, ensure_ascii=False)) == attendu


# --- La fidélité sur le corpus (plan 2c § 8) ------------------------------------------

def test_fidelite_python_rend_ce_que_rend_le_ts_sur_chaque_adresse_du_corpus() -> None:
    """Le corpus d'exemple ; les vraies données, dans `donnees-reelles/test_croises.py`."""
    lignes = FIDELITE["adresses"]
    assert len(lignes) == 2
    assert differences_fidelite(lignes) == []


# --- Les méta-tests ----------------------------------------------------------------------

def _degelee(v: Any) -> Any:
    """C3 : une règle gelée rendue en `dict` et `list`, pour la comparer au JSON (un `tuple` n'égale pas une `list`)."""
    if isinstance(v, Mapping):
        return {k: _degelee(x) for k, x in v.items()}
    if isinstance(v, tuple):
        return [_degelee(x) for x in v]
    return v


def test_les_modules_lisent_regles_liens_json() -> None:
    assert _degelee(lr.REGLES) == REGLES
    assert lf.KINDS == tuple(REGLES["kinds"])
    assert lf.ETHIQUES == tuple(REGLES["ethiques"])
    assert _degelee(lf.DEFAUTS_LIEN) == REGLES["defautsLien"]


_PLATEFORME_LIBELLEE = next(iter(lr.LIBELLES_VALIDES))


#: Chaque modification réécrit la valeur qu'elle trouve : sans le gel, elle ne change rien aux autres tests.
@pytest.mark.parametrize("modifier", [
    lambda: lr.REGLES.__setitem__("kinds", lr.REGLES["kinds"]),
    lambda: lr.REGLES["parametresRetires"].__setitem__("noms", lr.REGLES["parametresRetires"]["noms"]),
    lambda: lr.REGLES["kinds"].extend(()),
    lambda: lr.LIBELLES_VALIDES[_PLATEFORME_LIBELLEE].update(lr.LIBELLES_VALIDES[_PLATEFORME_LIBELLEE]),
    lambda: lf.DEFAUTS_LIEN.__setitem__("kind", lf.DEFAUTS_LIEN["kind"]),
], ids=["REGLES", "REGLES imbriquées", "une liste de REGLES", "LIBELLES_VALIDES", "DEFAUTS_LIEN"])
def test_c3_les_regles_lues_ne_se_modifient_pas(modifier: Any) -> None:
    """Ménage de 2c-1 (C3) : une règle lue du JSON est la même pour tous les appelants, aucun ne la change."""
    with pytest.raises((TypeError, AttributeError)):
        modifier()


def test_item_py_dit_les_memes_kind_et_ethics_que_regles_liens_json() -> None:
    """C11 : `_LINK_KINDS` et `_ETHICS_VALUES` de `domain/item.py`, troisième copie, accordées au JSON."""
    assert _LINK_KINDS - {None} == set(REGLES["kinds"])
    assert _ETHICS_VALUES - {None} == set(REGLES["ethiques"])


def _noms_parametres(url: str) -> set[str]:
    a = lr.adresse_lisible(url)
    return set() if a is None else a.noms_parametres()


def _segments(url: str) -> set[str]:
    a = lr.adresse_lisible(url)
    return set() if a is None else {s.lower() for s in a.chemin.split("/")}


def _couvertes(sections: Mapping[str, list[dict[str, Any]]] = SECTIONS) -> dict[str, set[str]]:
    """Pour chaque liste de `regles-liens.json`, les valeurs qu'un cas fait jouer."""

    def _cas(section: str) -> list[dict[str, Any]]:
        return list(sections.get(section, []))

    seg = {s.lower() for s in REGLES["segmentsRecherche"]}
    out: dict[str, set[str]] = {k: set() for k in (
        "aliasPlateformes", "prefixesHote", "segmentsRecherche", "parametresRecherche",
        "parametresRetires.noms", "parametresRetires.prefixes", "naturesAdresse", "kinds",
        "ethiques", "defautsLien")}
    for c in _cas("plateforme"):
        a = lr.adresse_lisible(c["entree"])
        if a is None:
            continue
        for p in REGLES["prefixesHote"]:
            if a.hote.startswith(p) and c["attendu"] != a.hote:
                out["prefixesHote"].add(p)
        nu = next((a.hote[len(p):] for p in REGLES["prefixesHote"] if a.hote.startswith(p)), a.hote)
        if REGLES["aliasPlateformes"].get(nu) == c["attendu"]:
            out["aliasPlateformes"].add(nu)
    for c in _cas("estRecherche"):
        if c["attendu"] is not True:
            continue
        noms, segments = _noms_parametres(c["entree"]), _segments(c["entree"])
        if not noms & set(REGLES["parametresRecherche"]):
            out["segmentsRecherche"] |= {s for s in REGLES["segmentsRecherche"] if s.lower() in segments}
        if not segments & seg:
            out["parametresRecherche"] |= noms & set(REGLES["parametresRecherche"])
    for c in _cas("canoniser") + _cas("cleAdresse"):
        if c["attendu"] != lr.sans_parametres_retires(c["entree"]):
            continue  # C2 : une règle de plateforme a joué ; la règle commune seule ne l'explique pas
        avant, apres = _noms_parametres(c["entree"]), _noms_parametres(c["attendu"])
        out["parametresRetires.noms"] |= (avant - apres) & set(REGLES["parametresRetires"]["noms"])
        out["parametresRetires.prefixes"] |= {
            p for p in REGLES["parametresRetires"]["prefixes"]
            if any(n.startswith(p) for n in avant - apres)}
    for i, r in enumerate(REGLES["naturesAdresse"]):
        for c in _cas("nature"):
            e, a = c["entree"], lr.adresse_lisible(c["entree"]["url"])
            if (a is not None and e["nom"] == r["nom"] and c["attendu"] == r["nature"]
                    and lr.plateforme(e["url"]) == r["plateforme"] and re.search(r["chemin"], a.chemin)):
                out["naturesAdresse"].add(str(i))
    for c in _cas("lireLien"):
        lien = c["attendu"]["lien"] or {}
        out["kinds"] |= {lien["kind"]} if "kind" in lien else set()
        out["ethiques"] |= {lien["ethics"]} if "ethics" in lien else set()
    for c in _cas("fusionner"):
        liens = [l for x in c["entree"]["listes"] for l in (x.get("liens") or []) if isinstance(l, dict)]
        for a, v in REGLES["defautsLien"].items():
            if any(l.get(a) == v for l in liens) and any(a not in l for l in liens):
                out["defautsLien"].add(a)
    return out


def test_meta_chaque_valeur_de_regles_liens_json_a_son_cas() -> None:
    """Plan 2c § 4 et § 8 : une valeur ajoutée au JSON sans cas qui la fasse jouer est refusée."""
    attendues = {
        "aliasPlateformes": set(REGLES["aliasPlateformes"]),
        "prefixesHote": set(REGLES["prefixesHote"]),
        "segmentsRecherche": set(REGLES["segmentsRecherche"]),
        "parametresRecherche": set(REGLES["parametresRecherche"]),
        "parametresRetires.noms": set(REGLES["parametresRetires"]["noms"]),
        "parametresRetires.prefixes": set(REGLES["parametresRetires"]["prefixes"]),
        "naturesAdresse": {str(i) for i in range(len(REGLES["naturesAdresse"]))},
        "kinds": set(REGLES["kinds"]),
        "ethiques": set(REGLES["ethiques"]),
        "defautsLien": set(REGLES["defautsLien"]),
    }
    couvertes = _couvertes()
    assert {k: sorted(v - couvertes[k]) for k, v in attendues.items() if v - couvertes[k]} == {}
    cles = set(REGLES) - {"description"}
    assert {k.split(".")[0] for k in attendues} == cles


def test_c2_un_parametre_retire_par_une_regle_de_plateforme_ne_compte_pas() -> None:
    """Ménage de 2c-1 (C2) : la règle TMDB retire aussi `hl` ; seul un cas que la règle commune
    explique à elle seule couvre `parametresRetires`."""
    tmdb = [{"entree": "https://www.themoviedb.org/movie/12-nemo?hl=fr", "attendu": "https://www.themoviedb.org/movie/12"}]
    commune = [{"entree": "https://exemple.fr/a?hl=fr", "attendu": "https://exemple.fr/a"}]
    assert _couvertes({"canoniser": tmdb})["parametresRetires.noms"] == set()
    assert _couvertes({"cleAdresse": commune})["parametresRetires.noms"] == {"hl"}
