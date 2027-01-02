"""Une petite œuvre calculée comme la réunion le fera (plan 2c-3, § 7.1), pour les cas `fusionOeuvre`.

Jumeau de `tests/catalog/oeuvreEnMemoire.ts` : la fiche, ses mentions et ses
cartes passent par `liens_oeuvre`, comme la construction les passe par
`normaliser`. Partagé par le joueur des cas (`test_liens_cas.py`) et
l'idempotence (`test_liens_oeuvre.py`).
"""
from __future__ import annotations

from typing import Any, NamedTuple

import liens_oeuvre as lo
from depot_oeuvres import _resume as resume  # F2 (ménage de 2c-3a, 15/11) : importé, plus recopié


class Calculee(NamedTuple):
    fiche: dict[str, Any]
    lue: list[dict[str, Any]]
    chaine: Any
    reunie: lo.FusionOeuvre | None


def calculer(e: dict[str, Any]) -> Calculee:
    fiche = lo.nettoyer(e["fiche"])
    lue = lo.liens_lus_de_fiche(fiche)
    cartes: dict[str, Any] = {}
    for c in e["cartes"]:
        cartes.setdefault(c["id"], c)  # le premier fichier l'emporte, comme `indexer`
    prises = lo.cartes_prises([resume(m) for m in e["mentions"]], cartes, fiche["id"])
    if not prises:
        return Calculee(fiche, lue, None, None)
    chaine = lo.identifiant_de_chaine(fiche.get("externalIds"), [c.get("externalIds") for _, c in prises])
    return Calculee(fiche, lue, chaine, lo.fusion_de_l_oeuvre(fiche["id"], lue, chaine, prises))


def champs(e: dict[str, Any]) -> dict[str, Any]:
    """Les champs comparés par les deux joueurs : `cartesPrises`, `youtubeChannelId`, `liens`, `enAttente`, `liensDeLaFiche`."""
    c = calculer(e)
    if c.reunie is None:
        return {"cartesPrises": [], "youtubeChannelId": None, "liens": None, "enAttente": False, "liensDeLaFiche": c.lue}
    attente = lo.en_attente(c.reunie.fusion)
    return {"cartesPrises": c.reunie.cartes, "youtubeChannelId": c.chaine, "liens": c.reunie.fusion.liens,
            "enAttente": attente, "liensDeLaFiche": c.lue if attente else c.reunie.fusion.liens}
