"""Garde : aucune opération des corrections curées n'échappe à la recherche des mortes.

La recherche elle-même porte sur les vraies recos :
`donnees-reelles/test_corrections_mortes_reelles.py` (`npm run controle:donnees`).
"""
from __future__ import annotations

import fix_reco_anomalies as fra
from _corrections_effets import INSPECTEES


def test_toutes_les_cles_d_effet_sont_inspectees():
    """La recherche n'attrape que les effets qu'elle SAIT lire.

    Une opération ajoutée à `fix_reco_anomalies` sans être inspectée par
    `effets_non_realises` passerait pour « réalisée » quoi qu'il arrive, et une
    entrée muette la portant resterait invisible. C'est arrivé avec `citation`,
    ajoutée le 2026-08-18. La liste vit dans le module ; ce test vérifie qu'on
    ne l'a pas laissée nous distancer.
    """
    oubliees = sorted(set(fra.CLES_EFFET) - INSPECTEES)
    assert not oubliees, (
        f"`effets_non_realises` n'inspecte pas {oubliees} : une entrée "
        f"n'ayant que cette opération passerait pour realisee.")
