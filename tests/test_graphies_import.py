"""Import des graphies de la V1 (`tools/graphies_import.py`, décision Q3 A du 7/12/2026).

Attendus écrits en dur : ni comptes ni entrées recalculés par le code testé.
"""
from __future__ import annotations

import json
import logging
import os

import pytest

import common
import graphies_import
import review_lock


@pytest.fixture
def v2(tmp_path, caplog):
    """Chemin du registre de la V2 : `conftest` range déjà le dossier des graphies sous `tmp_path`."""
    caplog.set_level(logging.INFO)
    return tmp_path / "graphies" / "registre.json"


def _entree(fausse, juste, champs=("creator",), episodes=("g1",), vu=1):
    return {"fausse": fausse, "juste": juste, "champs": list(champs),
            "episodes": list(episodes), "vu": vu}


def _ecrire_v2(chemin, entrees):
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"version": 1, "entrees": entrees}), encoding="utf-8")


def _v1(tmp_path, contenu):
    chemin = tmp_path / "v1.json"
    chemin.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu), encoding="utf-8")
    return str(chemin)


def _lancer(tmp_path, entrees_v1):
    return graphies_import.main([_v1(tmp_path, {"version": 1, "entrees": entrees_v1})])


def test_registre_v2_absent_deux_entrees_importees(tmp_path, v2, caplog):
    assert _lancer(tmp_path, [_entree("Hilleret", "Hillairet", vu=3, episodes=["g1", "g2", "g3"]),
                              _entree("Gat Buzzy", "Get Busy", champs=["title"], episodes=["g4"])]) == 0
    assert json.loads(v2.read_text(encoding="utf-8")) == {"version": 1, "entrees": [
        _entree("Hilleret", "Hillairet", vu=3, episodes=["g1", "g2", "g3"]),
        _entree("Gat Buzzy", "Get Busy", champs=["title"], episodes=["g4"])]}
    assert "2 nouvelle(s), 0 fusionnée(s), 0 écartée(s)." in caplog.text


def test_entree_existante_fusionnee_et_mal_formee_gardee(tmp_path, v2, caplog):
    _ecrire_v2(v2, [_entree("Hilleret", "Hillairet", champs=["creator"], episodes=["g1"], vu=2), "x"])
    assert _lancer(tmp_path, [_entree("Hilleret", "Hillairet", champs=["creator", "title"],
                                      episodes=["g1", "g2", "g3"], vu=9)]) == 0
    assert json.loads(v2.read_text(encoding="utf-8"))["entrees"] == [
        _entree("Hilleret", "Hillairet", champs=["creator", "title"], episodes=["g1", "g2", "g3"], vu=4),
        "x"]
    assert "0 nouvelle(s), 1 fusionnée(s), 0 écartée(s)." in caplog.text


def test_les_comptes_different_entre_eux_et_du_nombre_d_entrees_lues(tmp_path, v2, caplog):
    _ecrire_v2(v2, [_entree("Connu", "Connue"), _entree("Hilleret", "Hillairet", episodes=["g1"])])
    assert _lancer(tmp_path, [_entree("Connu", "Connue"),
                              _entree("Hilleret", "Hillairet", episodes=["g1", "g2"]),
                              _entree("Dussolier", "Dussollier"),
                              "pas une entrée"]) == 0
    assert "1 nouvelle(s), 1 fusionnée(s), 1 écartée(s)." in caplog.text
    assert [e["fausse"] for e in json.loads(v2.read_text(encoding="utf-8"))["entrees"]] == [
        "Connu", "Hilleret", "Dussolier"]


def test_un_second_import_ne_change_rien(tmp_path, v2, caplog):
    entrees_v1 = [_entree("Hilleret", "Hillairet", episodes=["g1", "g2"]), _entree("A", "B")]
    _lancer(tmp_path, entrees_v1)
    avant = v2.read_bytes()
    caplog.clear()
    assert _lancer(tmp_path, entrees_v1) == 0
    assert v2.read_bytes() == avant
    assert "0 nouvelle(s), 0 fusionnée(s), 0 écartée(s)." in caplog.text


def test_doublon_dans_la_v1_nouvelle_cle(tmp_path, v2, caplog):
    _lancer(tmp_path, [_entree("Hilleret", "Hillairet", champs=["creator"], episodes=["g1"]),
                       _entree("Hilleret", "Hillairet", champs=["title"], episodes=["g2"])])
    assert json.loads(v2.read_text(encoding="utf-8"))["entrees"] == [
        _entree("Hilleret", "Hillairet", champs=["creator", "title"], episodes=["g1", "g2"], vu=2)]
    assert "1 nouvelle(s), 0 fusionnée(s), 0 écartée(s)." in caplog.text


def test_doublon_dans_la_v1_cle_connue_compte_une_fusion(tmp_path, v2, caplog):
    _ecrire_v2(v2, [_entree("Hilleret", "Hillairet", episodes=["g1"], vu=1)])
    _lancer(tmp_path, [_entree("Hilleret", "Hillairet", episodes=["g2"]),
                       _entree("Hilleret", "Hillairet", episodes=["g3"])])
    assert json.loads(v2.read_text(encoding="utf-8"))["entrees"][0]["vu"] == 3
    assert "0 nouvelle(s), 1 fusionnée(s), 0 écartée(s)." in caplog.text


def test_rien_a_importer_et_v2_absent_ne_cree_aucun_fichier(tmp_path, v2, caplog):
    assert _lancer(tmp_path, []) == 0
    assert not v2.exists() and not v2.parent.exists()
    assert "0 nouvelle(s), 0 fusionnée(s), 0 écartée(s)." in caplog.text


def test_que_des_entrees_ecartees_ne_cree_aucun_fichier(tmp_path, v2, caplog):
    assert _lancer(tmp_path, [{"fausse": "", "juste": "x"}, 5]) == 0
    assert not v2.exists()
    assert "0 nouvelle(s), 0 fusionnée(s), 2 écartée(s)." in caplog.text


@pytest.mark.parametrize("v1", [
    "absent", "{pas du json", '{"version": 1, "entrees": "texte"}', '{"version": 1}', "[1, 2]"])
def test_v1_inutilisable_refuse_sans_toucher_la_v2(tmp_path, v2, caplog, v1):
    _ecrire_v2(v2, [_entree("A", "B")])
    avant = v2.read_bytes()
    chemin = str(tmp_path / "absent.json") if v1 == "absent" else _v1(tmp_path, v1)
    assert graphies_import.main([chemin]) == 2
    assert v2.read_bytes() == avant
    assert "refusé" in caplog.text and "rien n'est écrit" in caplog.text


def test_v2_illisible_refuse_sans_la_reecrire(tmp_path, v2, caplog):
    v2.parent.mkdir(parents=True)
    v2.write_text("{pas du json", encoding="utf-8")
    assert _lancer(tmp_path, [_entree("A", "B")]) == 2
    assert v2.read_text(encoding="utf-8") == "{pas du json"
    assert "refusé" in caplog.text and "laissé intact" in caplog.text


@pytest.mark.parametrize("argv", [[], ["a.json", "b.json"]])
def test_mauvais_nombre_d_arguments(v2, caplog, argv):
    assert graphies_import.main(argv) == 2
    assert not v2.exists()
    assert "Usage" in caplog.text


def test_ecriture_impossible_refuse_et_laisse_la_v2_telle_quelle(tmp_path, v2, caplog, monkeypatch):
    _ecrire_v2(v2, [_entree("A", "B")])
    avant = v2.read_bytes()

    def disque_plein(*_args, **_kwargs):
        raise OSError(28, "disque plein")

    monkeypatch.setattr(os, "replace", disque_plein)
    assert _lancer(tmp_path, [_entree("C", "D")]) == 2
    assert v2.read_bytes() == avant
    assert [p.name for p in v2.parent.iterdir()] == ["registre.json"]  # pas de .tmp resté
    assert "refusé" in caplog.text and "disque plein" in caplog.text and "laissé tel quel" in caplog.text


def test_garde_d_ecriture_qui_refuse_donne_le_code_2(tmp_path, v2, caplog, monkeypatch):
    _ecrire_v2(v2, [_entree("A", "B")])
    avant = v2.read_bytes()
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    monkeypatch.delenv("RECO_TOUR_VERROU", raising=False)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path)  # le registre est alors sous un dossier gardé
    monkeypatch.setattr(review_lock, "_ROLES_TENUS", set())  # aucun rôle : la garde refuse (G5)
    assert _lancer(tmp_path, [_entree("C", "D")]) == 2
    assert v2.read_bytes() == avant
    refus = [r.getMessage() for r in caplog.records if r.getMessage().startswith("Import des graphies refusé")]
    assert len(refus) == 1  # l'enregistrement de l'import, pas celui de la garde
    assert "G5" in refus[0] and "laissé tel quel" in refus[0]


@pytest.mark.parametrize("abime", [
    {"fausse": "Caf\ud83d", "juste": "Café"}, {"fausse": "Cafe", "juste": "Caf\ud83d"},
    {"fausse": "Cafe", "juste": "Café", "champs": ["cr\ud83d"]},
    {"fausse": "Cafe", "juste": "Café", "episodes": ["g\ud83d"]},
    {"fausse": "Cafe", "juste": "Café", "autre": "\ud83d"}])
def test_demi_caractere_dans_la_v1_ecarte_l_entree_et_importe_les_autres(tmp_path, v2, caplog, abime):
    assert _lancer(tmp_path, [abime, _entree("A", "B")]) == 0
    assert json.loads(v2.read_text(encoding="utf-8"))["entrees"] == [_entree("A", "B")]
    assert "1 nouvelle(s), 0 fusionnée(s), 1 écartée(s)." in caplog.text


def test_demi_caractere_dans_la_v2_refuse_sans_la_reecrire(tmp_path, v2, caplog):
    _ecrire_v2(v2, [_entree("Caf\ud83d", "Café")])
    avant = v2.read_bytes()
    assert _lancer(tmp_path, [_entree("A", "B")]) == 2
    assert v2.read_bytes() == avant
    assert "refusé" in caplog.text and "laissé tel quel" in caplog.text
