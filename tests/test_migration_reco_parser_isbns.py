"""ISBN-MULTI A (14/12/2026) : `externalIds.isbns` traverse `reco_parser`, comme `isbn`.

Fichier à part : `tests/test_migration_reco_parser.py` est figé à 974 lignes (`PLAFONDS`), et son voisin le plus
proche, `test_external_ids_social_handles_propagated`, ne dit que les pseudos des réseaux.
"""
from __future__ import annotations

from repository.migration.reco_parser import reco_dict_to_item_mention


def test_une_carte_x_y_donne_une_fiche_x_y() -> None:
    reco = {
        "id": "x-1", "sourceId": "x", "title": "Le Petit Prince", "types": ["livre"],
        "externalIds": {"isbn": "9780306406157", "isbns": "9780306406157 9780470059029"},
    }
    item, _mention = reco_dict_to_item_mention(reco, item_id_resolver=lambda _canon, _creator, _types: "abc12345")
    assert item.external_ids.isbn == "9780306406157"
    assert item.external_ids.isbns == "9780306406157 9780470059029"
