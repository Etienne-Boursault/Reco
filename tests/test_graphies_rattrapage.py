"""Rattrapage du registre des graphies (`graphies.rattraper`, 2026-12-01).

Cas réel : S6-E11, dont les noms ont été corrigés par un commit direct sur main
APRÈS la finalisation ; à la finalisation, brouillons et recos étaient identiques
et le registre est resté vide.
"""
from __future__ import annotations

import json
import logging

import pytest

import common
import graphies

SOURCE = "demo"
GUID = "yt-abc"


@pytest.fixture
def clone(tmp_path, monkeypatch):
    """Recos temporaires (le conftest isole déjà le registre) : jamais `src/content`."""
    monkeypatch.setattr(common, "RECOS_DIR", tmp_path / "recos")
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)
    return tmp_path


def _reco(**champs):
    base = {"id": "ubm-0001", "episodeGuid": GUID, "status": "validated",
            "title": "Le Titre", "types": ["film"]}
    base.update(champs)
    return base


def _poser(clone, reco):
    (clone / "recos" / SOURCE / f"{reco['id']}.json").write_text(
        json.dumps(reco), encoding="utf-8")


def test_une_correction_faite_apres_la_finalisation_est_rattrapee(clone):
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    graphies.enregistrer(SOURCE, GUID, [_reco(creator="Pierre Hilleret")])
    assert graphies.charger() == []
    _poser(clone, _reco(creator="Pierre Hillairet"))
    assert graphies.rattraper() == 1
    assert graphies.charger() == [{
        "fausse": "Hilleret", "juste": "Hillairet", "champs": ["creator"],
        "episodes": [GUID], "vu": 1}]


def test_un_second_rattrapage_n_ajoute_rien(clone):
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    assert graphies.rattraper() == 1
    avant = graphies._registre().read_bytes()
    assert graphies.rattraper() == 0
    assert graphies._registre().read_bytes() == avant


def test_une_correction_de_plus_s_ajoute_au_second_passage(clone):
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret",
                                            quote="Hilleret parle de Dussolier."))
    _poser(clone, _reco(creator="Pierre Hillairet", quote="Hilleret parle de Dussolier."))
    assert graphies.rattraper() == 1
    _poser(clone, _reco(creator="Pierre Hillairet", quote="Hillairet parle de Dussollier."))
    assert graphies.rattraper() == 1
    assert [e["fausse"] for e in graphies.charger()] == ["Hilleret", "Dussolier"]


def test_une_reco_non_validee_ou_absente_est_ignoree(clone):
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    graphies.garder_brouillon(SOURCE, _reco(id="ubm-0002", status="draft",
                                            creator="Pierre Hilleret"))
    _poser(clone, _reco(status="draft", creator="Pierre Hillairet"))  # ubm-0002 : absente
    assert graphies.rattraper() == 0
    assert graphies.charger() == []


def test_une_reco_ou_un_brouillon_illisible_est_saute_et_dit(clone, caplog):
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    graphies.garder_brouillon(SOURCE, _reco(id="ubm-0002", status="draft", title="Autre"))
    graphies.garder_brouillon(SOURCE, _reco(id="ubm-0003", status="draft", title="Troisième"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    (clone / "recos" / SOURCE / "ubm-0002.json").write_text("{pas du json", encoding="utf-8")
    (graphies._dossier() / "brouillons" / SOURCE / "ubm-0003.json").write_text(
        "{pas du json", encoding="utf-8")
    _poser(clone, _reco(id="ubm-0003", title="Troisième"))
    with caplog.at_level(logging.WARNING):
        assert graphies.rattraper() == 1
    assert "ubm-0002" in caplog.text
    assert "ubm-0003" in caplog.text


def test_pas_de_brouillon_rien_a_rattraper(clone):
    assert graphies.rattraper() == 0
