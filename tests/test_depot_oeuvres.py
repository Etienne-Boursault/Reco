"""Le `Depot` distingue la panne de lecture de la donnée illisible (D26, plan 2c-3, § 5.3, 2c-3a).

- Une `OSError` (droits, disque) à la lecture d'une fiche, d'un fichier
  d'index, à `os.scandir`, à `stat` ou au test d'existence devient
  `LectureEnPanne`, une `ValueError` : les appelants qui n'attrapent que
  `ValueError` (la relecture, `publier_episode`) ne changent pas, et la
  réunion (2c-3b) reprendra l'épisode au lieu de différer la fiche.
- Un JSON invalide reste une `ValueError` qui n'en est pas une.
- `mentions()` rend `sourceId`, et ne lit `sourceRef` que s'il est un objet
  (I10, comme `lecture.objet` en TS) : un texte n'y fait plus lever le `Depot`.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import common
import depot_oeuvres as do

SOURCE = "demo"


@pytest.fixture
def depot(tmp_path):
    for sous in ("items", "mentions", "recos"):
        (tmp_path / sous / SOURCE).mkdir(parents=True)
    return do.DepotJson(items=tmp_path / "items", mentions_dir=tmp_path / "mentions", recos=tmp_path / "recos")


def _ecrire(path: Path, doc: object) -> None:
    path.write_text(json.dumps(doc), encoding="utf-8")


def _refus(*_a, **_k):
    raise PermissionError("accès refusé")


def test_d26_une_erreur_de_droits_sur_une_fiche_est_une_panne_de_lecture(depot, tmp_path, monkeypatch):
    _ecrire(tmp_path / "items" / SOURCE / "aaaa0001.json", {"id": "aaaa0001"})
    monkeypatch.setattr(common, "read_json", _refus)
    with pytest.raises(do.LectureEnPanne, match="fiche aaaa0001 illisible : accès refusé") as exc:
        depot.lire_fiche(SOURCE, "aaaa0001")
    assert isinstance(exc.value, ValueError) and isinstance(exc.value.__cause__, PermissionError)


def test_d26_le_test_d_existence_de_la_fiche_qui_echoue_est_une_panne(depot, monkeypatch):
    monkeypatch.setattr(Path, "exists", _refus)
    with pytest.raises(do.LectureEnPanne):
        depot.lire_fiche(SOURCE, "aaaa0001")


def test_d26_une_erreur_de_droits_sur_un_fichier_d_index_est_une_panne(depot, tmp_path, monkeypatch):
    _ecrire(tmp_path / "mentions" / SOURCE / "ubm-1.json", {"id": "ubm-1"})
    monkeypatch.setattr(common, "read_json", _refus)
    with pytest.raises(do.LectureEnPanne, match=r"mention illisible ubm-1.json"):
        depot.mentions(SOURCE)


@pytest.mark.parametrize("cible", ["scandir", "signature_fichier", "is_dir"])
def test_d26_scandir_stat_et_is_dir_qui_echouent_sont_des_pannes(depot, tmp_path, monkeypatch, cible):
    _ecrire(tmp_path / "recos" / SOURCE / "ubm-1.json", {"id": "ubm-1"})
    if cible == "scandir":
        monkeypatch.setattr(do.os, "scandir", _refus)
    elif cible == "is_dir":
        monkeypatch.setattr(Path, "is_dir", _refus)
    else:
        monkeypatch.setattr(do, "signature_fichier", _refus)
    with pytest.raises(do.LectureEnPanne, match="carte"):
        depot.cartes(SOURCE, ["ubm-1"])


def test_d26_un_json_invalide_reste_une_donnee_illisible(depot, tmp_path):
    (tmp_path / "items" / SOURCE / "aaaa0001.json").write_text("{", encoding="utf-8")
    (tmp_path / "mentions" / SOURCE / "ubm-1.json").write_text("{", encoding="utf-8")
    for appel in (lambda: depot.lire_fiche(SOURCE, "aaaa0001"), lambda: depot.mentions(SOURCE)):
        with pytest.raises(ValueError) as exc:
            appel()
        assert not isinstance(exc.value, do.LectureEnPanne)


def test_i10_mentions_rend_source_id_et_ne_lit_source_ref_que_s_il_est_un_objet(depot, tmp_path):
    _ecrire(tmp_path / "mentions" / SOURCE / "ubm-1.json",
            {"id": "ubm-1", "itemId": "f1", "status": "validated", "sourceRef": {"episodeGuid": "e1", "sourceId": SOURCE}})
    _ecrire(tmp_path / "mentions" / SOURCE / "ubm-2.json", {"id": "ubm-2", "itemId": "f1", "sourceRef": "e1"})
    _ecrire(tmp_path / "mentions" / SOURCE / "ubm-3.json", {"id": "ubm-3", "itemId": "f1", "sourceRef": None})
    assert depot.mentions(SOURCE) == [
        {"id": "ubm-1", "itemId": "f1", "status": "validated", "episodeGuid": "e1", "sourceId": SOURCE},
        {"id": "ubm-2", "itemId": "f1", "status": None, "episodeGuid": None, "sourceId": None},
        {"id": "ubm-3", "itemId": "f1", "status": None, "episodeGuid": None, "sourceId": None},
    ]


def test_point_7_une_carte_en_double_garde_son_premier_fichier(depot, tmp_path):
    """Plan 2c-3, § 14, point 7 (revue 1 de 2c-3a) : comme `indexer` du TS, le premier fichier par nom l'emporte."""
    _ecrire(tmp_path / "recos" / SOURCE / "0001.json", {"id": "ubm-1", "status": "validated"})
    _ecrire(tmp_path / "recos" / SOURCE / "0002.json", {"id": "ubm-1", "status": "discarded"})
    chemin, doc = depot.cartes(SOURCE, ["ubm-1"])["ubm-1"]
    assert chemin.name == "0001.json" and doc["status"] == "validated"


def test_b6_l_existence_de_la_mention_se_teste_dans_le_depot(depot, tmp_path, monkeypatch):
    """Ménage M1 de PR-MC-outils-2 (B6) : « Corriger » une carte écartée regarde si sa
    mention existe dans le `Depot` reçu, pas sous `common.MENTIONS_DIR`."""
    import ecrire_oeuvre as eo
    monkeypatch.setattr(common, "MENTIONS_DIR", tmp_path / "ailleurs")
    _ecrire(tmp_path / "mentions" / SOURCE / "ubm-1.json", {"id": "ubm-1", "status": "discarded"})
    p = tmp_path / "recos" / SOURCE / "ubm-1.json"
    _ecrire(p, {"id": "ubm-1", "status": "discarded", "title": "T", "externalIds": {"tmdb": "603", "tmdbType": "movie"}})
    reco = {**json.loads(p.read_text(encoding="utf-8")), "externalIds": {"tmdb": "1399", "tmdbType": "movie"}}
    assert eo.ecrire_carte(p, reco, source_id=SOURCE, depot=depot) is None
    assert reco["externalIds"] == {"tmdb": "1399"}  # la carte suit la règle de `tmdb` : sa mention existe


def test_b6_un_test_d_existence_de_la_mention_qui_echoue_est_une_panne(depot, monkeypatch):
    monkeypatch.setattr(Path, "exists", _refus)
    with pytest.raises(do.LectureEnPanne, match="mention ubm-1"):
        depot.a_mention(SOURCE, "ubm-1")
