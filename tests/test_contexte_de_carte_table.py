"""T1-4, F2 : `contexte_de_carte` joue la table que `tests/catalog/etatDesLiens.test.ts` joue côté TS (`contexteDeCarte`)."""
from __future__ import annotations

import json
from pathlib import Path

import liens_brouillon as lb

TABLE = json.loads((Path(__file__).parent / "fixtures" / "liens" / "contextes-de-carte.json").read_text(encoding="utf-8"))


def test_t1_4_la_poignee_du_contexte_suit_la_table_commune_avec_le_ts() -> None:
    assert len(TABLE) >= 4
    for cas in TABLE:
        assert lb.contexte_de_carte(cas["carte"], cas["carte"], cas["carte"]).ctx["poignee"] == cas["poignee"], cas["nom"]
