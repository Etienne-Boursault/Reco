"""Les aides partagées par les tests du rattachement de 2b rangés par comportement
(M3, ménage de PR-MC-outils-2, constat B1, 2026-11-14) : `itemid`, recopiée à
l'identique dans sept des anciens fichiers par tour de revue, `autre_fiche` et `_json`,
dont se servent plusieurs des fichiers neufs. Sans préfixe `test_`, comme
`_oeuvre_en_memoire.py` : pytest n'y cherche pas de tests.
"""
from __future__ import annotations

import json

from test_rattachement_relecture import SOURCE, commiter, fiche, lire


def itemid(depot, n: int) -> str:
    return lire(depot / "mentions" / SOURCE / f"ubm-{n}.json")["itemId"]


def autre_fiche(depot) -> None:
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)


def _json(r) -> dict:
    return json.loads(r.wfile.getvalue().decode("utf-8").split("\r\n\r\n")[-1])
