"""Règle d'accord des ISBN d'un livre, `tools/isbn_accord.py` (PR 4b des liens, « ISBN-MULTI A », 14/12/2026).

Les attendus sont écrits en dur dans `tests/fixtures/isbn/accord.json`, que le module TS de T2 (`accordIsbn.ts`)
jouera aussi (F2 : une règle, deux langages, une table de cas). Ici : l'ensemble d'ISBN d'une copie, l'accord
carte / fiche (aucun, C2, C3), le contrôle de forme du texte `isbns` et la règle de suite.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from isbn_accord import accord_isbn, cartes_en_ecart, controler_isbns, ensemble_isbn, suivre_isbn

TABLE = json.loads((Path(__file__).parent / "fixtures" / "isbn" / "accord.json").read_text(encoding="utf-8"))


def _ids(cas: list[dict]) -> list[str]:
    return [c["nom"] for c in cas]


@pytest.mark.parametrize("cas", TABLE["ensemble"], ids=_ids(TABLE["ensemble"]))
def test_ensemble_d_une_copie(cas) -> None:
    assert ensemble_isbn(cas["copie"]["isbn"], cas["copie"]["isbns"]) == cas["attendu"]


@pytest.mark.parametrize("cas", TABLE["accord"], ids=_ids(TABLE["accord"]))
def test_accord_de_la_carte_et_de_la_fiche(cas) -> None:
    carte, fiche = cas["carte"], cas["fiche"]
    assert accord_isbn(ensemble_isbn(carte["isbn"], carte["isbns"]), ensemble_isbn(fiche["isbn"], fiche["isbns"])) == cas["attendu"]


@pytest.mark.parametrize("cas", TABLE["reference"], ids=_ids(TABLE["reference"]))
def test_cartes_en_ecart_contre_la_reference(cas) -> None:
    """« ISBN-MULTI A », revue, tour 1, R2 : la référence est la fiche, sinon la première carte qui a des ISBN."""
    def lire(c):
        return ensemble_isbn(c["isbn"], c["isbns"])
    assert cartes_en_ecart(lire(cas["fiche"]), [lire(c) for c in cas["cartes"]]) == cas["attendu"]


@pytest.mark.parametrize("cas", TABLE["suite"]["cas"], ids=_ids(TABLE["suite"]["cas"]))
def test_regle_de_suite(cas) -> None:
    assert suivre_isbn(cas["isbns"], cas["nouvel_isbn"]) == cas["attendu"]


@pytest.mark.parametrize("cas", TABLE["forme"]["cas"], ids=_ids(TABLE["forme"]["cas"]))
def test_forme_de_isbns(cas) -> None:
    if cas["valide"]:
        controler_isbns(cas["isbns"])
    else:
        with pytest.raises(ValueError, match="isbns"):
            controler_isbns(cas["isbns"])


def test_les_cas_de_la_table_couvrent_les_trois_accords() -> None:
    assert {c["attendu"] for c in TABLE["accord"]} == {"aucun", "C2", "C3"}
