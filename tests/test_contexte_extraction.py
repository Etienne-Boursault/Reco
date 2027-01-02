"""
Tests de `tools/contexte_extraction.py` : ce que la consigne apprend de l'épisode et du corpus.

Les noms déjà validés (décision « PISTES A », 26/12/2026) ne viennent que des épisodes plus anciens
que celui qu'on extrait : le banc mesure ainsi la même consigne que la chaîne, sans fuite. Les
fichiers d'essai portent un nom différent de l'id de leur reco (famille F30).
"""

from __future__ import annotations

import json
import logging

import pytest

import common
import contexte_extraction as cx
import graphies

SOURCE = "demo-podcast"


def _noms(bloc):
    return set(bloc.split("Noms : ")[1].split("\n")[0].rstrip(".").split(" ; "))


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    monkeypatch.setattr(common, "EPISODES_DIR", tmp_path / "episodes")
    monkeypatch.setattr(common, "RECOS_DIR", tmp_path / "recos")
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)

    def episode(guid, date):
        chemin = tmp_path / "episodes" / SOURCE / f"fichier-{guid}.json"
        chemin.write_text(json.dumps({"guid": guid, "date": date}), encoding="utf-8")
        return {"guid": guid, "date": date}

    def reco(nom_fichier, **champs):
        chemin = tmp_path / "recos" / SOURCE / f"{nom_fichier}.json"
        chemin.write_text(json.dumps({"status": "validated", **champs}), encoding="utf-8")
        return chemin

    return episode, reco, tmp_path


def test_les_noms_viennent_des_seules_recos_validees_des_episodes_plus_anciens(corpus):
    episode, reco, _ = corpus
    episode("e1", "2026-10-01")
    courant = episode("e2", "2026-11-01")
    episode("e3", "2026-12-01")
    reco("a", id="x-1", episodeGuid="e1", title="Film", creator="Agnès Varda & Jacques Demy",
         types=["film"])
    reco("b", id="x-2", episodeGuid="e1", title="Pierre Hillairet", types=["artiste"])
    reco("c", id="x-3", episodeGuid="e1", title="Brouillon", creator="Personne Brouillon",
         status="draft", types=["film"])
    reco("d", id="x-4", episodeGuid="e2", title="Même épisode", creator="Nom Du Jour",
         types=["film"])
    reco("e", id="x-5", episodeGuid="e3", title="Plus tard", creator="Nom Futur", types=["film"])

    bloc = cx.noms_valides(SOURCE, courant)

    assert _noms(bloc) == {"Agnès Varda", "Jacques Demy", "Pierre Hillairet"}


def test_les_createurs_se_decoupent_et_les_plus_frequents_passent_d_abord(corpus):
    episode, reco, _ = corpus
    episode("e1", "2026-10-01")
    courant = episode("e2", "2026-11-01")
    reco("a", id="x-1", episodeGuid="e1", title="A",
         creator="Anne Rare, Paul Fréquent et Léa Autre", types=["film"])
    reco("b", id="x-2", episodeGuid="e1", title="B", creator="Paul Fréquent", types=["livre"])

    bloc = cx.noms_valides(SOURCE, courant)

    assert bloc.split("Noms : ")[1].startswith("Paul Fréquent ; ")
    assert _noms(bloc) == {"Paul Fréquent", "Anne Rare", "Léa Autre"}


def test_un_groupe_au_nom_compose_reste_entier(corpus):
    # Revue de la PR #295 : « Earth, Wind & Fire » donnait « Wind » et « Fire ». On ne découpe que
    # des noms complets (prénom et nom) ; un groupe ou un duo de pseudonymes reste d'un seul tenant.
    episode, reco, _ = corpus
    episode("e1", "2026-10-01")
    courant = episode("e2", "2026-11-01")
    reco("a", id="x-1", episodeGuid="e1", title="A", creator="Earth, Wind & Fire", types=["album"])
    reco("b", id="x-2", episodeGuid="e1", title="B", creator="Bigflo & Oli", types=["album"])
    reco("c", id="x-3", episodeGuid="e1", title="C", creator="Simon et Garfunkel", types=["album"])

    assert _noms(cx.noms_valides(SOURCE, courant)) == {
        "Earth, Wind & Fire", "Bigflo & Oli", "Simon et Garfunkel"}


def test_une_reco_mal_formee_est_sautee_et_comptee_sans_arreter_l_extraction(corpus, caplog):
    # Revue de la PR #295 : un `creator` en liste levait TypeError et arrêtait toute l'extraction.
    episode, reco, tmp_path = corpus
    episode("e1", "2026-10-01")
    courant = episode("e2", "2026-11-01")
    reco("a", id="x-1", episodeGuid="e1", title="T", creator="Lisible", types=["film"])
    reco("b", id="x-2", episodeGuid="e1", title="T", creator=["A", "B"], types=["film"])
    reco("c", id="x-3", episodeGuid="e1", title=["T"], types="artiste")
    (tmp_path / "recos" / SOURCE / "liste.json").write_text("[1, 2]", encoding="utf-8")

    with caplog.at_level(logging.WARNING, logger="contexte_extraction"):
        bloc = cx.noms_valides(SOURCE, courant)

    assert _noms(bloc) == {"Lisible"}
    assert "3 fichier(s) de reco illisible(s)" in caplog.text


def test_un_corpus_charge_une_fois_sert_a_plusieurs_episodes(corpus, monkeypatch):
    # Revue de la PR #295 : le lot relisait tout le corpus pour chaque épisode.
    episode, reco, _ = corpus
    episode("e1", "2026-10-01")
    e2 = episode("e2", "2026-11-01")
    e3 = episode("e3", "2026-12-01")
    reco("a", id="x-1", episodeGuid="e1", title="T", creator="Nom Ancien", types=["film"])
    reco("b", id="x-2", episodeGuid="e2", title="T", creator="Nom Récent", types=["film"])
    charge = cx.charger_corpus(SOURCE)
    lectures = []
    monkeypatch.setattr(cx, "read_json", lambda chemin: lectures.append(chemin))

    assert _noms(cx.noms_valides(SOURCE, e2, charge)) == {"Nom Ancien"}
    assert _noms(cx.noms_valides(SOURCE, e3, charge)) == {"Nom Ancien", "Nom Récent"}
    assert lectures == []


def test_seuls_les_derniers_episodes_et_un_plafond_de_noms_comptent(corpus, monkeypatch):
    episode, reco, _ = corpus
    for i in range(1, 5):
        episode(f"e{i}", f"2026-10-0{i}")
        reco(f"r{i}", id=f"x-{i}", episodeGuid=f"e{i}", title="T", creator=f"Nom{i}",
             types=["film"])
    courant = episode("e9", "2026-12-01")
    monkeypatch.setattr(cx, "NOMBRE_EPISODES", 2)

    assert _noms(cx.noms_valides(SOURCE, courant)) == {"Nom3", "Nom4"}

    monkeypatch.setattr(cx, "NOMBRE_EPISODES", 20)
    monkeypatch.setattr(cx, "PLAFOND_NOMS", 1)
    assert len(_noms(cx.noms_valides(SOURCE, courant))) == 1


def test_les_graphies_viennent_des_seuls_episodes_plus_anciens(corpus, monkeypatch):
    episode, _, _ = corpus
    episode("e1", "2026-10-01")
    courant = episode("e2", "2026-11-01")
    episode("e3", "2026-12-01")
    monkeypatch.setattr(graphies, "charger", lambda: [
        {"fausse": "Hilleret", "juste": "Hillairet", "episodes": ["e1"]},
        {"fausse": "Dussolier", "juste": "Dussollier", "episodes": ["e2", "e3"]},
    ])

    bloc = cx.noms_valides(SOURCE, courant)

    assert "« Hilleret » → « Hillairet »" in bloc
    assert "Dussolier" not in bloc


def test_sans_aucun_nom_le_bloc_le_dit_sans_pretendre_que_la_liste_est_vide(corpus):
    episode, _, _ = corpus
    courant = episode("e1", "2026-10-01")

    bloc = cx.noms_valides(SOURCE, courant)

    assert "pas de liste" in bloc
    assert "Graphies" not in bloc


def test_une_reco_illisible_est_comptee_et_journalisee(corpus, caplog):
    episode, reco, tmp_path = corpus
    episode("e1", "2026-10-01")
    courant = episode("e2", "2026-11-01")
    reco("a", id="x-1", episodeGuid="e1", title="T", creator="Lisible", types=["film"])
    (tmp_path / "recos" / SOURCE / "casse.json").write_text("{pas du json", encoding="utf-8")

    with caplog.at_level(logging.WARNING, logger="contexte_extraction"):
        bloc = cx.noms_valides(SOURCE, courant)

    assert "Lisible" in bloc
    assert "1 fichier(s) de reco illisible(s)" in caplog.text
    assert SOURCE in caplog.text


def test_un_episode_sans_date_ne_recoit_pas_de_liste(corpus):
    episode, reco, _ = corpus
    episode("e1", "2026-10-01")
    reco("a", id="x-1", episodeGuid="e1", title="T", creator="Nom", types=["film"])

    assert "pas de liste" in cx.noms_valides(SOURCE, {"guid": "inconnu"})


def test_les_intervenants_restent_accessibles_par_l_ancien_nom():
    import extract_recos

    assert extract_recos._intervenants is cx.intervenants


def test_un_episode_illisible_ou_sans_guid_est_saute_et_journalise(corpus, caplog):
    episode, reco, tmp_path = corpus
    episode("e1", "2026-10-01")
    courant = episode("e2", "2026-11-01")
    reco("a", id="x-1", episodeGuid="e1", title="T", creator="Lisible", types=["film"])
    dossier = tmp_path / "episodes" / SOURCE
    (dossier / "casse.json").write_text("{pas du json", encoding="utf-8")
    (dossier / "sans-guid.json").write_text(json.dumps({"date": "2026-09-01"}), encoding="utf-8")

    with caplog.at_level(logging.WARNING, logger="contexte_extraction"):
        assert _noms(cx.noms_valides(SOURCE, courant)) == {"Lisible"}

    assert "casse.json" in caplog.text
