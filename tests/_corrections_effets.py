"""Ce qu'une entrée de `fix_reco_anomalies.CORRECTIONS` voulait faire et n'a pas fait.

Partagé entre `test_corrections_mortes.py` (chaque opération de la table est
lue) et `donnees-reelles/test_corrections_mortes_reelles.py` (aucune entrée
n'est morte sur les vraies recos).
"""
from __future__ import annotations

#: Les opérations que `effets_non_realises` sait lire.
INSPECTEES = frozenset({"types", "titre", "creator", "citation", "recommande_par",
                        "liens", "retirer_liens", "ajouter_liens",
                        "retirer_external_ids", "retirer_alias"})


def _urls(doc: dict) -> list[str]:
    return [lien.get("url") or "" for lien in (doc.get("links") or [])
            if isinstance(lien, dict)]


def effets_non_realises(doc: dict, fix: dict) -> list[str]:
    """Ce que l'entrée voulait faire et qui n'est toujours pas fait."""
    restants = []
    if "citation" in fix and doc.get("quote") != fix["citation"]:
        restants.append("citation non corrigée")
    if "types" in fix and sorted(doc.get("types") or []) != sorted(fix["types"]):
        restants.append(f"types encore {doc.get('types')}")
    if "titre" in fix and doc.get("title") != fix["titre"]:
        restants.append("titre non corrigé")
    if "creator" in fix:
        vise = fix["creator"]
        actuel = doc.get("creator")
        if (vise is None and "creator" in doc) or (vise is not None and actuel != vise):
            restants.append("creator non corrigé")
    if "recommande_par" in fix and doc.get("recommendedBy") != fix["recommande_par"]:
        restants.append("recommendedBy non corrigé")
    if "liens" in fix and _urls(doc) != [lien["url"] for lien in fix["liens"]]:
        restants.append("liste de liens non conforme")
    for fragment in fix.get("retirer_liens", ()):
        if any(fragment in url for url in _urls(doc)):
            restants.append(f"lien à retirer encore présent : {fragment}")
    for lien in fix.get("ajouter_liens", ()):
        if lien["url"] not in _urls(doc):
            restants.append(f"lien à ajouter absent : {lien['url'][:48]}")
    ids = doc.get("externalIds")
    if isinstance(ids, dict):
        for cle in fix.get("retirer_external_ids", ()):
            if cle in ids:
                restants.append(f"externalIds.{cle} encore présent")
    for alias in fix.get("retirer_alias", ()):
        if alias in (doc.get("aliases") or []):
            restants.append(f"alias encore présent : {alias}")
    return restants
