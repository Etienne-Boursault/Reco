"""brouillons_episode.py — les brouillons d'un épisode, lus pour la recherche des liens avant la relecture.

Sorti de `liens_avant_relecture.py` (499 lignes, plafond de 500) en B2b de PR-BANDEAUX-JUMELLE (1/12/2026), sans changer son
texte : seul le filtre des cartes du bouton « ajouter un bandeau » s'y ajoute, comme dans la V1, et seulement
interrupteur mis (JUMELLE-B, revue, tour 1, T1-2 : coupé, le bouton existe encore et sa carte reçoit ses liens, comme avant).
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

import bandeaux_v2
import common
from common import read_json


def brouillons(source_id: str, guid: str, *, illisibles: list[str] | None = None,
               toutes: bool = False) -> dict[str, tuple[Path, dict[str, Any]]]:
    """`{id: (chemin, reco)}` des brouillons de l'épisode, sans les cartes des bandeaux (`extractors == ["bandeau"]`) quand `RECO_BANDEAUX=1` :
    leur titre lu à l'écran chercherait de faux liens, Étienne les ajoute après l'avoir corrigé (1/12/2026, comme la V1).

    `toutes=True` (PR-VOIX, C1, remarque 13 : la voix se calcule pour chaque carte de l'épisode) rend aussi les cartes validées
    et celles des bandeaux : aucun des deux filtres ne joue.

    Avec une liste `illisibles` (les règles, D3), la lecture passe par
    `liens_brouillon.lire_carte` : un fichier illisible y est ajouté et sauté."""
    out = {}
    sans_bandeaux = bandeaux_v2.actif()
    for path in sorted(common.recos_dir_for(source_id).glob("*.json")):
        if illisibles is None:
            doc = read_json(path)
        else:
            import liens_brouillon as lb
            lecture = lb.lire_carte(path)
            if lecture.etat == "illisible" and path.name not in illisibles:
                illisibles.append(path.name)
            if lecture.doc is None:
                continue
            doc = lecture.doc
        if (doc.get("episodeGuid") == guid and doc.get("id")
                and (toutes or (doc.get("status", "draft") == "draft"
                                and not (sans_bandeaux and doc.get("extractors") == ["bandeau"])))):
            out[doc["id"]] = (path, doc)
    return out
