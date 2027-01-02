"""Les contrôles croisés TS ↔ Python des liens, écrits une seule fois (F2).

La suite les joue sur les petites fixtures du corpus d'exemple
(`test_liens_cas.py`, `test_liens_oeuvre.py`, `test_liens_rejets.py`) ;
`tests/donnees-reelles/test_croises.py`, sur les fixtures que
`npm run controle:donnees` écrit à partir des vraies données (PR sans données,
tranche 6b). Chaque fonction rend les différences, jamais un booléen.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import _oeuvre_en_memoire as oem
import liens_fusion as lf
import liens_oeuvre as lo
import liens_regles as lr

RACINE = Path(__file__).resolve().parents[1]
REGLES: dict[str, Any] = json.loads(
    (RACINE / "src/lib/catalog/regles-liens.json").read_text(encoding="utf-8"))
#: Les dossiers que les chargeurs du schéma excluent (`DOSSIERS_EXCLUS` de `lireCorpus.ts`).
EXCLUS = {"items": {"__cross_stack_fixture__"}, "mentions": {"__cross_stack_fixture__"}}


# --- La fidélité des règles sur chaque adresse (plan 2c § 8) ---------------------------

def _ligne(url: str, libelles: list[str]) -> dict[str, Any]:
    natures = {}
    for nom in dict.fromkeys(r["nom"] for r in REGLES["naturesAdresse"]):
        n = lr.nature_de_adresse(url, nom)
        if n is not None:
            natures[nom] = n
    return {"url": url, "plateforme": lr.plateforme(url), "estRecherche": lr.est_recherche(url),
            "canoniser": lr.canoniser_url(url), "cleAdresse": lr.cle_adresse(url),
            "formeFixe": lr.forme_fixe(url), "cleSure": lf.cle_sure(url, None), "natures": natures,
            "libelles": [[x, lr.libelle_regle(x, url)] for x in libelles]}


def _depliee(l: dict[str, Any]) -> dict[str, Any]:
    """Une ligne de la fixture avec ses valeurs par défaut (`compacter` de `fideliteLiens.ts`)."""
    return {"url": l["url"], "plateforme": l["plateforme"],
            "estRecherche": l.get("estRecherche", False),
            **{k: l.get(k, l["url"]) for k in ("canoniser", "cleAdresse", "formeFixe", "cleSure")},
            "natures": l.get("natures", {}), "libelles": l.get("libelles", [])}


def differences_fidelite(lignes: list[dict[str, Any]]) -> list[str]:
    """Les adresses pour lesquelles Python ne rend pas la ligne du TS."""
    return [l["url"] for l in lignes
            if _ligne(l["url"], [x for x, _ in _depliee(l)["libelles"]]) != _depliee(l)]


def differences_forme_gardee(cas: list[tuple[str, dict[str, str] | None]]) -> list[str]:
    """R-L5 : la forme fixe gardée a la clé de l'adresse."""
    return [u for u, ctx in cas if lf.cle_sure(lf.forme_fixe_gardee(u, ctx)[0], ctx) != lf.cle_sure(u, ctx)]


def differences_idempotence_des_libelles(lignes: list[dict[str, Any]]) -> list[tuple[str, str]]:
    """R-L6 : la règle rejouée sur son propre libellé ne change rien."""
    return [(l["url"], regle) for l in lignes for _brut, regle in l.get("libelles", [])
            if lr.libelle_regle(regle, l["url"]) != regle]


def differences_des_libelles_gardes(lignes: list[dict[str, Any]]) -> list[tuple[str, str]]:
    """R-L6 : le même libellé sur l'adresse brute et sur sa forme gardée."""
    differents = []
    for l in lignes:
        gardee = lf.forme_fixe_gardee(l["url"], None)[0]
        differents += [(l["url"], brut) for brut, _regle in l.get("libelles", [])
                       if lr.libelle_regle(brut, l["url"]) != lr.libelle_regle(brut, gardee)]
    return differents


# --- La réunion des liens de chaque œuvre (plan 2c-3, § 6.1) ---------------------------

def gardes(r: lo.FusionOeuvre) -> dict[str, Any]:
    f = r.fusion
    return {"liens": f.liens, "contradictions": f.contradictions, "retraits": f.retraits,
            "attributsDivergents": f.attributs_divergents, "libellesDivergents": f.libelles_divergents,
            "enAttente": lo.en_attente(f)}


def _documents(contenu: Path, nom: str) -> list[dict[str, Any]]:
    racine = contenu / nom
    chemins = sorted((p for p in racine.rglob("*.json") if not EXCLUS.get(nom, set()) & set(p.relative_to(racine).parts[:-1])),
                     key=lambda p: p.relative_to(contenu).as_posix())
    out = []
    for p in chemins:
        try:
            doc = json.loads(p.read_text(encoding="utf-8"))
        except ValueError:
            continue
        if isinstance(doc, dict):
            out.append(doc)
    return out


def _collection(contenu: Path, nom: str) -> dict[str, dict[str, Any]]:
    """`indexer` : par identifiant non vide, le premier chemin l'emportant."""
    out: dict[str, dict[str, Any]] = {}
    for doc in _documents(contenu, nom):
        if isinstance(doc.get("id"), str) and doc["id"] != "":
            out.setdefault(doc["id"], doc)
    return out


def empreinte(ligne: dict[str, Any]) -> str:
    texte = json.dumps(ligne, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(texte.encode("utf-8")).hexdigest()


def calcul_reunion(contenu: Path) -> dict[str, tuple[dict[str, Any], lo.FusionOeuvre, list[dict[str, Any]], Any, list[Any]]]:
    """Chaque œuvre qui a une carte prise : sa ligne, sa fusion, et ce qu'il faut pour la refaire."""
    items = _collection(contenu, "items")
    mentions, cartes = _documents(contenu, "mentions"), _collection(contenu, "recos")
    # Dédoublonnées sur toute la source, puis rangées par œuvre : `cartes_prises` refait le même dédoublonnage.
    par_oeuvre: dict[str, list[Any]] = {}
    for m in lo.mentions_uniques(oem.resume(m) for m in mentions):
        par_oeuvre.setdefault(m.get("itemId"), []).append(m)
    out = {}
    for oeuvre, brute in items.items():
        prises = lo.cartes_prises(par_oeuvre.get(oeuvre, []), cartes, oeuvre)
        if not prises:
            continue
        fiche = lo.nettoyer(brute)
        lue = lo.liens_lus_de_fiche(fiche)
        chaine = lo.identifiant_de_chaine(fiche.get("externalIds"), [c.get("externalIds") for _, c in prises])
        r = lo.fusion_de_l_oeuvre(oeuvre, lue, chaine, prises)
        f = r.fusion
        ligne = {"oeuvre": oeuvre, "cartesPrises": r.cartes, "youtubeChannelId": chaine,
                 "poignee": r.contexte.get("poignee"), "enAttente": lo.en_attente(f), "liens": f.liens,
                 "retraits": f.retraits, "contradictions": f.contradictions, "formesReecrites": f.formes_reecrites,
                 "formesFixesEcartees": f.formes_fixes_ecartees, "rejetes": f.rejetes,
                 "rejetsIllisibles": f.rejets_illisibles}
        out[oeuvre] = (json.loads(json.dumps(ligne, ensure_ascii=False)), r, lue, chaine, prises)
    return out


def differences_reunion(fixture: dict[str, Any], calcul: dict[str, Any]) -> list[str]:
    """Les œuvres que Python ne réunit pas comme le TS, manquantes et en trop comprises."""
    attendues = {l["oeuvre"]: l for l in fixture["oeuvres"]}
    differentes = sorted(set(attendues) ^ set(calcul))
    for oeuvre in sorted(set(attendues) & set(calcul)):
        attendue, ligne = attendues[oeuvre], calcul[oeuvre][0]
        detail = {k: v for k, v in attendue.items() if k != "empreinte"}
        if empreinte(ligne) != attendue["empreinte"] or (len(detail) > 1 and ligne != detail):
            differentes.append(oeuvre)
    return differentes


def differences_serialisation(fixture: dict[str, Any]) -> list[str]:
    """Sur les lignes détaillées, la sérialisation Python donne l'empreinte du TS."""
    return [l["oeuvre"] for l in fixture["oeuvres"] if "liens" in l
            and empreinte({k: v for k, v in l.items() if k != "empreinte"}) != l["empreinte"]]


def differences_idempotence(calcul: dict[str, Any]) -> list[str]:
    """Une fusion qui reprend ses propres liens rend la même chose."""
    return [oeuvre for oeuvre, (_ligne_, r, _lue, chaine, prises) in calcul.items()
            if gardes(lo.fusion_de_l_oeuvre(oeuvre, r.fusion.liens, chaine, prises)) != gardes(r)]
