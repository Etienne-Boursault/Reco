"""Fusion des candidates d'un épisode, et choix de la carte déjà écrite qu'une candidate complète.

Demandé par Étienne le 2026-11-27 (S6-E11) : l'album « Karma » de Bigflo & Oli et le film « Karma » de
Guillaume Canet, cités à quelques secondes d'écart, fusionnaient avant l'écriture des cartes, car la clé
n'était que le titre (PR-EXTRACTION, T1b, décision EXT-D). Deux candidates de même titre normalisé ne
fusionnent plus quand `reco_dedup.oeuvres_distinctes` (règle de la V1, PR #218) les juge distinctes.

- Groupes (P5) : une candidate est jugée contre CHAQUE membre du groupe, pas contre l'union de leurs types.
- Ambiguë : si elle peut rejoindre deux groupes (ou deux cartes déjà écrites) distincts entre eux, elle reste
  à part et ne se fond avec aucune autre ; la relecture la montre en doublon de l'une d'elles (`02` § 10).
  Seule exception : une autre ambiguë identique (mêmes types, même créateur) du même passage s'y fond.
- Minutage (P13) : celui de la première candidate est gardé tel quel, le bon moment est un choix éditorial.
- Journal (F4) : une ligne par fusion et par mise à part, jamais un repli muet.
"""
from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

from common import log, normalize_text
from reco_dedup import oeuvres_distinctes, types_proches

_CHAMPS_A_COMPLETER = ("creator", "year", "recommendedBy", "quote", "timestamp", "kind")


def libelle(reco: dict[str, Any]) -> str:
    """« album de Bigflo & Oli (00:00:26) » : ce qui distingue une œuvre dans une ligne de journal."""
    types = "+".join(reco.get("types") or []) or "type inconnu"
    createur = f" de {reco['creator']}" if reco.get("creator") else " sans créateur"
    return f"{types}{createur} ({reco.get('timestamp') or 'minutage inconnu'})"


def types_fusionnes(base: dict[str, Any], autre: dict[str, Any]) -> list[str]:
    """Les types de `base` plus ceux de `autre`, ordre stable (E1 de la revue, 2026-11-30).

    Quand `base` a un créateur et que `autre` n'en a pas, `autre` n'apporte que des types de la même
    famille : l'œuvre de Bigflo & Oli ne devient pas « album+film » parce qu'un « Karma » sans créateur
    est un film, sinon le film de Guillaume Canet s'y recollerait (types proches). Sans créateur sur
    `base`, le créateur de `autre` la complète et ses types aussi (Dune livre, puis Dune film de Villeneuve).
    """
    types = [t for t in base.get("types") or [] if t]
    reference = set(types) - {"autre"}
    sans_preuve = bool(base.get("creator")) and not autre.get("creator")
    for t in autre.get("types") or []:
        if t and t not in types and (not sans_preuve or not reference or types_proches({t}, reference)):
            types.append(t)
    return types


def _identiques(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """Mêmes types et même créateur (vide compris) : la même œuvre pour une ambiguë.

    « autre » ne compte pas : il n'est jamais une preuve (`types_fusionnes`, `oeuvres_distinctes`)."""
    return (set(a.get("types") or []) - {"autre"} == set(b.get("types") or []) - {"autre"}
            and normalize_text(a.get("creator")) == normalize_text(b.get("creator")))


def _rejoindre(reco: dict[str, Any], groupes: list[tuple[str, list[dict[str, Any]]]],
               deja_ambigues: Sequence[dict[str, Any]] = ()) -> tuple[int | None, bool]:
    """Le groupe (indice) que `reco` rejoint, et si elle est ambiguë.

    `(None, False)` : aucun groupe n'est compatible, c'est une œuvre nouvelle. `(None, True)` : deux groupes
    distincts entre eux lui conviennent, elle reste à part (ligne au journal, sauf si elle est identique à
    une de `deja_ambigues` : l'appelant la fond, et la fusion a sa propre ligne ; revue du ménage, F-2).
    """
    compatibles = [i for i, (_, membres) in enumerate(groupes)
                   if not any(oeuvres_distinctes(reco, m) for m in membres)]
    if len(compatibles) < 2:
        return (compatibles[0] if compatibles else None), False
    distincts = any(oeuvres_distinctes(a, b)
                    for n, i in enumerate(compatibles) for j in compatibles[n + 1:]
                    for a in groupes[i][1] for b in groupes[j][1])
    if not distincts:
        return compatibles[0], False
    # Une ambiguë déjà écrite (même types, même créateur, vide compris) : la revenue la complète (M1 de la revue).
    for i in compatibles:
        if any(_identiques(m, reco) for m in groupes[i][1]):
            return i, False
    if any(_identiques(a, reco) for a in deja_ambigues):
        return None, True
    log.info("Candidate « %s » mise à part (minutage %s) : elle peut rejoindre %s, distincts entre eux.",
             reco.get("title"), reco.get("timestamp") or "inconnu", " et ".join(groupes[i][0] for i in compatibles))
    return None, True


def _fondre(gardee: dict[str, Any], autre: dict[str, Any]) -> None:
    """Complète `gardee` avec `autre` : champs manquants, types (`types_fusionnes`)."""
    minutage_garde = gardee.get("timestamp")
    types = types_fusionnes(gardee, autre)  # avant le remplissage du créateur : il en dépend
    for champ in _CHAMPS_A_COMPLETER:
        if champ in autre and not gardee.get(champ):
            gardee[champ] = autre[champ]
    if autre.get("kind") == "reco":  # une reco l'emporte sur une citation (PR #295 de la V1)
        gardee["kind"] = "reco"
    if types:
        gardee["types"] = types
    log.info("Fusion de deux candidates « %s » (types %s ; minutages %s gardé, %s fondu).",
             gardee.get("title"), "+".join(types), minutage_garde or "inconnu", autre.get("timestamp") or "inconnu")


def fusionner_candidates(recos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Fond les candidates d'un épisode de même titre normalisé qui ne sont pas deux œuvres distinctes."""
    sortie: list[dict[str, Any]] = []
    par_titre: dict[str, list[tuple[dict[str, Any], list[dict[str, Any]]]]] = {}
    ambigues: dict[str, list[dict[str, Any]]] = {}  # par titre ; jamais jugées contre les groupes
    for reco in recos:
        titre = normalize_text(reco["title"])
        groupes = par_titre.setdefault(titre, [])
        instantane = {**reco, "types": list(reco.get("types") or [])}  # le groupe est jugé sur ses membres d'origine
        i, ambigue = _rejoindre(reco, [(libelle(gardee), membres) for gardee, membres in groupes],
                                ambigues.get(titre, []))
        if i is not None:
            gardee, membres = groupes[i]
            _fondre(gardee, reco)
            membres.append(instantane)
            continue
        if ambigue:
            # Deux ambiguës identiques d'un même passage ne font qu'une sortie : sinon deux cartes, et au
            # rejeu la règle M1 les renvoie toutes deux vers la première (ménage de PR-EXTRACTION, 30/11/2026).
            deja = next((a for a in ambigues.setdefault(titre, []) if _identiques(a, reco)), None)
            if deja is not None:
                _fondre(deja, reco)
                continue
            ambigues[titre].append(reco)
        sortie.append(reco)
        if not ambigue:
            groupes.append((reco, [instantane]))
    return sortie


def choisir_carte(reco: dict[str, Any], cartes: list[tuple[Path, dict[str, Any]]]) -> Path | None:
    """La carte déjà écrite (même épisode et même titre) que `reco` complète, ou `None` pour en écrire une.

    `None` aussi pour une candidate ambiguë (journalisée) : elle devient une carte de plus.
    """
    i, _ = _rejoindre(reco, [(f"{chemin.name} ({libelle(carte)})", [carte]) for chemin, carte in cartes])
    return None if i is None else cartes[i][0]
