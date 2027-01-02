"""La date de sortie annoncée sur la fiche (R4 B, 27/11/2026 ; R4a-T2, 7/12/2026).

La règle de forme de `Item.release_date` est une copie de `date_sortie.analyser_date_sortie`
(le domaine n'importe rien hors de la bibliothèque standard) : une même table de cas joue les
deux (F2). L'horizon de 3 ans n'est pas dans la fiche (il dépend du jour) : il reste dans
`valider_date_sortie`, appelé aux écritures.
"""
from __future__ import annotations

import json

import pytest

from date_sortie import DateSortieInvalide, analyser_date_sortie
from domain.item import Item, ItemType
from repository.migration.reco_parser import reco_dict_to_item_mention
from repository.serialization.item_codec import item_from_dict, item_to_dict

# (valeur, acceptée) : la forme AAAA-MM-JJ et un jour de calendrier réel, rien d'autre.
CAS = [
    ("2026-12-07", True), ("2024-02-29", True), ("1999-01-01", True), ("2100-12-31", True),
    ("2026-02-30", False), ("2023-02-29", False), ("2026-13-01", False), ("2026-00-10", False),
    ("2026-12-00", False), ("0000-01-01", False), ("2026-12-07\n", False), (" 2026-12-07", False),
    ("2026-1-7", False), ("26-12-07", False), ("2026/12/07", False), ("20261207", False),
    ("", False), ("demain", False), ("2026-12-07T10:00", False),
    # Chiffres pleine chasse : `\d` de `re` les accepte, et `int()` les lit. L'analyseur de la V1
    # (copie identique, « BV1 B ») les accepte ; la fiche en fait autant, pour que les deux s'accordent.
    ("２０２６-12-07", True),
    (20261207, False),
]


def _fiche(**kw) -> Item:
    return Item(id="abc12345", types=(ItemType.ALBUM,), title="Titre", **kw)


def _accepte_item(valeur) -> bool:
    try:
        _fiche(release_date=valeur)
    except ValueError:
        return False
    return True


def _accepte_analyseur(valeur) -> bool:
    try:
        analyser_date_sortie(valeur)
    except DateSortieInvalide:
        return False
    return True


@pytest.mark.parametrize(("valeur", "attendu"), CAS)
def test_la_fiche_et_l_analyseur_jugent_pareil_la_forme_et_le_calendrier(valeur, attendu):
    assert _accepte_item(valeur) is attendu
    assert _accepte_analyseur(valeur) is attendu


def test_la_fiche_n_a_pas_d_horizon():
    assert _fiche(release_date="2099-01-01").release_date == "2099-01-01"


def test_une_fiche_sans_date_n_en_a_pas():
    assert _fiche().release_date is None


def test_aller_retour_avec_date():
    fiche = _fiche(release_date="2026-12-07")
    assert item_to_dict(fiche)["releaseDate"] == "2026-12-07"
    assert item_from_dict(item_to_dict(fiche)) == fiche


def test_releaseDate_n_est_pas_un_champ_inconnu(caplog):
    with caplog.at_level("WARNING"):
        item_from_dict(item_to_dict(_fiche(release_date="2026-12-07")))
    assert "champs inconnus" not in caplog.text


def test_une_fiche_sans_date_garde_son_json_a_l_octet():
    avant = '{"id":"abc12345","types":["album"],"title":"Titre","schemaVersion":1}'
    sortie = item_to_dict(_fiche())
    assert "releaseDate" not in sortie
    assert json.dumps(sortie, separators=(",", ":")) == avant
    assert item_from_dict(json.loads(avant)) == _fiche()


def test_une_date_mal_formee_dans_le_json_est_refusee():
    with pytest.raises(ValueError, match="release_date"):
        item_from_dict({**item_to_dict(_fiche()), "releaseDate": "2026-02-30"})


def _carte(**kw) -> dict:
    return {"id": "r1", "title": "Titre", "sourceId": "s", "types": ["album"], **kw}


def test_un_brouillon_date_donne_une_fiche_datee():
    item, _ = reco_dict_to_item_mention(_carte(releaseDate="2026-12-07"),
                                        item_id_resolver=lambda *_a: "abc12345")
    assert item.release_date == "2026-12-07"
    sans, _ = reco_dict_to_item_mention(_carte(), item_id_resolver=lambda *_a: "abc12345")
    assert sans.release_date is None


def test_un_brouillon_a_date_invalide_est_refuse_avec_la_valeur():
    with pytest.raises(ValueError, match=r"release_date.*2026-02-30"):
        reco_dict_to_item_mention(_carte(releaseDate="2026-02-30"),
                                  item_id_resolver=lambda *_a: "abc12345")
