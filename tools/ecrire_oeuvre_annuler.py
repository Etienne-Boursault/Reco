"""
ecrire_oeuvre_annuler.py — « ↩ Annuler » d'une correction d'œuvre : la fiche, puis ses cartes.

Sorti d'`ecrire_oeuvre.py` en 2c-3b (plan `plans/2c-3-reunion.md`, I3 et § 14,
point 1, 14/11) : la commande y aurait dépassé 500 lignes avec `links`, le champ
de la fiche seule (C6). Les règles ne changent pas (`02` § 8) : « ↩ Annuler »
ne défait que ce que la correction a changé, et seulement si rien n'y a touché
depuis ; il ne photographie pas `links`, que la relecture ne produit jamais.

Le module n'importe `ecrire_oeuvre` que dans ses fonctions : `ecrire_oeuvre` le
réexporte par un import placé en fin de module, et l'un peut s'importer avant
l'autre sans import circulaire. Les appelants (`review_undo.py`, les tests)
écrivent toujours `ecrire_oeuvre.retablir_oeuvre` et `ecrire_oeuvre.carte_a_retablir`.
"""

from __future__ import annotations

import copy
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:  # pragma: no cover
    from depot_oeuvres import Depot
    from ecrire_oeuvre import Ecriture


def _defaire(doc: dict[str, Any], champs: tuple[str, ...], avant: Mapping[str, Any],
             apres: Mapping[str, Any]) -> dict[str, Any]:
    """Les champs que la correction a changés (`avant` ≠ `apres`) reviennent à
    `avant`, seulement s'ils valent encore `apres` : un changement fait depuis,
    par la relecture ou la chaîne, n'est jamais défait."""
    from ecrire_oeuvre import ABSENT, _appliquer
    out = copy.deepcopy(doc)
    for c in champs:
        if avant.get(c) != apres.get(c) and doc.get(c) == apres.get(c):
            _appliquer(out, c, avant[c] if c in avant else ABSENT, fiche=True)
    return out


def retablir_oeuvre(avant: Mapping[str, Any], apres: Mapping[str, Any],
                    depot: Depot | None = None) -> Ecriture | None:
    """« ↩ Annuler » : ce que la correction a changé sur la fiche et ses cartes
    (de l'instantané `avant` à `apres`) revient en arrière, la fiche d'abord.
    Une fiche ou une carte disparue depuis n'est pas recréée : None sans fiche."""
    from ecrire_oeuvre import _CHAMPS_FICHE, _OPERATION, CHAMPS, DepotJson, Ecriture, exiger_verrou
    depot = depot or DepotJson()
    for inst in (avant, apres):
        if not isinstance(inst.get("fiche"), dict) or not isinstance(inst.get("cartes"), dict):
            raise ValueError("instantané d’œuvre illisible")
    source_id, item_id = str(avant.get("source") or ""), str(avant.get("id") or "")
    exiger_verrou(_OPERATION)
    fiche_avant = depot.lire_fiche(source_id, item_id)
    if fiche_avant is None:
        return None
    fiche = _defaire(fiche_avant, _CHAMPS_FICHE, avant["fiche"], apres["fiche"])
    # Une carte arrivée entre les deux instantanés n'a pas été corrigée : elle reste.
    communes = set(avant["cartes"]) & set(apres["cartes"])
    cartes = [(p, doc, _defaire(doc, CHAMPS, avant["cartes"][rid], apres["cartes"][rid]))
              for rid, (p, doc) in depot.cartes(source_id, communes).items()]
    fiche_ecrite = fiche != fiche_avant and depot.ecrire_fiche(source_id, item_id, fiche)
    ecrites = tuple(str(p) for p, doc, defait in cartes if defait != doc and depot.ecrire_carte(p, defait))
    return Ecriture(item_id, _CHAMPS_FICHE, bool(fiche_ecrite), ecrites)


def carte_a_retablir(snapshot: Mapping[str, Any], courante: Mapping[str, Any],
                     avant: Mapping[str, Any] | None, apres: Mapping[str, Any] | None) -> dict[str, Any]:
    """La carte que « ↩ Annuler » réécrit, quand son œuvre est publiée : la carte
    d'avant la décision, sauf ses champs d'œuvre, qui gardent leur valeur
    courante, à moins que la correction annulée ne les ait changés (`avant` ≠
    `apres`) et que rien n'y ait touché depuis. Une décision (« Valider »…) ne
    change aucun champ d'œuvre : `avant` et `apres` valent alors None."""
    from ecrire_oeuvre import ABSENT, CHAMPS, _appliquer
    out = copy.deepcopy(dict(snapshot))
    for c in CHAMPS:
        defaire = (avant is not None and apres is not None
                   and avant.get(c) != apres.get(c) and courante.get(c) == apres.get(c))
        valeur = avant.get(c, ABSENT) if defaire else courante.get(c, ABSENT)  # type: ignore[union-attr]
        _appliquer(out, c, valeur, fiche=False)
    return out


__all__ = ["carte_a_retablir", "retablir_oeuvre"]
