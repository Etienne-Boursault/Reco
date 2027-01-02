"""Rattrapage du registre des graphies (`graphies.rattraper`, 2026-12-01).

Cas réel : S6-E11, dont les noms ont été corrigés par un commit direct sur main
APRÈS la finalisation ; à la finalisation, brouillons et recos étaient identiques
et le registre est resté vide.

R6 A (27/11/2026), reprise dans la V2 (R6, T4) : copie du fichier de la V1, sans écart.
"""
from __future__ import annotations

import json
import logging
import os
import time

import pytest

import common
import graphies
import traiter_nouveaux_episodes as chaine

SOURCE = "demo"
GUID = "yt-abc"


@pytest.fixture
def clone(tmp_path, monkeypatch):
    """Recos temporaires (le conftest isole déjà le registre) : jamais `src/content`."""
    monkeypatch.setattr(common, "RECOS_DIR", tmp_path / "recos")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")  # état de la chaîne
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)
    return tmp_path


def _finaliser(guid=GUID):
    """L'état de la chaîne dit l'épisode finalisé : seul alors le rattrapage s'en occupe."""
    etat = chaine.load_state(SOURCE)
    etat["finalized"].append(guid)
    chaine.save_state(SOURCE, etat)


def _reco(**champs):
    base = {"id": "ubm-0001", "episodeGuid": GUID, "status": "validated",
            "title": "Le Titre", "types": ["film"]}
    base.update(champs)
    return base


def _poser(clone, reco):
    """Comme l'extraction : `ubm-0001` est rangée sous `0001.json`, pas sous son identifiant."""
    (clone / "recos" / SOURCE / f"{reco['id'].rsplit('-', 1)[-1]}.json").write_text(
        json.dumps(reco), encoding="utf-8")


def test_une_correction_faite_apres_la_finalisation_est_rattrapee(clone):
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    graphies.enregistrer(SOURCE, GUID, [_reco(creator="Pierre Hilleret")])
    assert graphies.charger() == []
    _poser(clone, _reco(creator="Pierre Hillairet"))
    assert graphies.rattraper() == (1, 0)
    assert graphies.charger() == [{
        "fausse": "Hilleret", "juste": "Hillairet", "champs": ["creator"],
        "episodes": [GUID], "vu": 1}]


def test_un_second_rattrapage_n_ajoute_rien(clone):
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    assert graphies.rattraper() == (1, 0)
    avant = graphies._registre().read_bytes()
    assert graphies.rattraper() == (0, 0)
    assert graphies._registre().read_bytes() == avant


def test_une_correction_de_plus_s_ajoute_au_second_passage(clone):
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret",
                                            quote="Hilleret parle de Dussolier."))
    _poser(clone, _reco(creator="Pierre Hillairet", quote="Hilleret parle de Dussolier."))
    assert graphies.rattraper() == (1, 0)
    _poser(clone, _reco(creator="Pierre Hillairet", quote="Hillairet parle de Dussollier."))
    assert graphies.rattraper() == (1, 0)
    assert [e["fausse"] for e in graphies.charger()] == ["Hilleret", "Dussolier"]


def test_une_reco_non_validee_ou_absente_est_ignoree(clone):
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    graphies.garder_brouillon(SOURCE, _reco(id="ubm-0002", status="draft",
                                            creator="Pierre Hilleret"))
    _poser(clone, _reco(status="draft", creator="Pierre Hillairet"))  # ubm-0002 : absente
    assert graphies.rattraper() == (0, 0)
    assert graphies.charger() == []


def test_une_reco_ou_un_brouillon_illisible_est_saute_et_dit(clone, caplog):
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    graphies.garder_brouillon(SOURCE, _reco(id="ubm-0002", status="draft", title="Autre"))
    graphies.garder_brouillon(SOURCE, _reco(id="ubm-0003", status="draft", title="Troisième"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    (clone / "recos" / SOURCE / "0002.json").write_text("{pas du json", encoding="utf-8")
    (graphies._dossier() / "brouillons" / SOURCE / "ubm-0003.json").write_text(
        "{pas du json", encoding="utf-8")
    _poser(clone, _reco(id="ubm-0003", title="Troisième"))
    with caplog.at_level(logging.WARNING):
        assert graphies.rattraper() == (1, 2)  # deux lectures ratées : F22
    assert "ubm-0002" in caplog.text
    assert "ubm-0003" in caplog.text


def test_pas_de_brouillon_rien_a_rattraper(clone):
    assert graphies.rattraper() == (0, 0)


def test_une_reco_validee_d_un_episode_non_finalise_n_apprend_rien(clone):
    """La page de relecture écrit « validated » dès le clic : une faute de frappe
    recorrigée avant la finalisation ne doit pas entrer au registre."""
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    assert graphies.rattraper() == (0, 0)
    assert graphies.charger() == []


def test_un_brouillon_de_plus_de_30_jours_n_est_plus_rattrape(clone):
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    vieux = time.time() - (graphies.JOURS_RATTRAPAGE + 1) * 86400
    os.utime(graphies._brouillon(SOURCE, "ubm-0001"), (vieux, vieux))
    assert graphies.rattraper() == (0, 0)
    assert graphies.charger() == []


def test_un_etat_illisible_ne_rattrape_rien_et_compte_un_echec(clone):
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    chaine.state_path(SOURCE).parent.mkdir(parents=True, exist_ok=True)
    chaine.state_path(SOURCE).write_text("{pas du json", encoding="utf-8")
    assert graphies.rattraper() == (0, 1)
    assert graphies.charger() == []


def test_un_registre_illisible_compte_un_echec(clone):
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    _poser(clone, _reco(creator="Pierre Hillairet"))
    graphies._dossier().mkdir(parents=True, exist_ok=True)
    graphies._registre().write_text("{pas du json", encoding="utf-8")
    assert graphies.rattraper() == (0, 1)
    assert graphies._registre().read_text(encoding="utf-8") == "{pas du json"


def test_le_code_de_sortie_dit_les_lectures_ratees(clone):
    _finaliser()
    assert graphies.main() == 0
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    (graphies._dossier() / "brouillons" / SOURCE / "ubm-0001.json").write_text(
        "{pas du json", encoding="utf-8")
    _poser(clone, _reco(creator="Pierre Hillairet"))
    assert graphies.main() == 1

def test_un_champ_de_plus_pour_un_episode_deja_note_est_ecrit(clone):
    """`enregistrer` réécrit le registre quand seul un champ s'ajoute (revue de la PR #260)."""
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret",
                                            quote="Hilleret parle."))
    graphies.enregistrer(SOURCE, GUID, [_reco(creator="Pierre Hillairet",
                                              quote="Hilleret parle.")])
    assert graphies.enregistrer(SOURCE, GUID, [_reco(creator="Pierre Hillairet",
                                                     quote="Hillairet parle.")]) == 0
    assert graphies.charger()[0]["champs"] == ["creator", "quote"]


def test_un_fichier_qui_porte_une_autre_reco_n_est_pas_compare(clone):
    """Le fichier `0001.json` qui porte une autre reco ne se compare pas au brouillon de `ubm-0001`."""
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    _poser(clone, _reco(id="xyz-0001", creator="Pierre Hillairet"))
    assert graphies.rattraper() == (0, 1)
    assert graphies.charger() == []


def test_des_brouillons_sans_aucune_reco_retrouvee_le_disent(clone, caplog):
    """Aucune reco trouvée pour des brouillons récents : un avertissement, pas un silence (F22)."""
    _finaliser()
    graphies.garder_brouillon(SOURCE, _reco(status="draft", creator="Pierre Hilleret"))
    with caplog.at_level(logging.WARNING):
        assert graphies.rattraper() == (0, 0)
    assert "aucune reco retrouvée" in caplog.text
