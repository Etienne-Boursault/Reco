"""Registre des graphies : les deux branchements de la chaîne (R6, T2b, décision R6 A du 2026-11-27).

Reprise des tests de chaîne et de publication de `test_graphies.py` de la V1, que T1 avait laissés de côté : le brouillon
est gardé après la réécoute et le calage (`traiter_nouveaux_episodes._extract_one`), l'épisode est noté une fois inscrit finalisé
(`traiter_nouveaux_episodes._finaliser_un`, puis `publier_episode.noter_graphies` ; RV3-1, revue, tour 3, 7/12/2026 : l'appel était
dans `preparer`, avant les liens et la réunion, donc même quand la finalisation échouait ensuite). Ajout propre à la V2 (FA-2) :
`noter_episode` ne capte que quatre exceptions, une autre ne doit ni arrêter la finalisation ni passer sans trace (F4).
"""
from __future__ import annotations

import json
import logging
from types import SimpleNamespace

import pytest

import bandeaux_v2
import common
import graphies
import liens_reunion
import publier_episode
import traiter_nouveaux_episodes as chaine

SOURCE = "demo"
GUID = "yt-abc"


@pytest.fixture
def sortie(tmp_path, monkeypatch):
    """Dossier de sortie temporaire : jamais le vrai registre de venus."""
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path)
    return tmp_path / "graphies"


def _reco(**champs):
    base = {"id": "ubm-0001", "episodeGuid": GUID, "status": "validated", "title": "Le Titre", "types": ["film"]}
    base.update(champs)
    return base


def _extraire(tmp_path, monkeypatch, *, preciseur, caleur, notify):
    monkeypatch.setattr(bandeaux_v2, "inscrire", lambda *_a, **_k: True)
    monkeypatch.setattr(chaine, "_remove_audio", lambda *_a: None)
    monkeypatch.setattr(chaine, "_resume_calage", lambda _r: "")
    chaine._extract_one(SOURCE, tmp_path / "ep.json", {"guid": GUID, "title": "Ep"},
                        {"lastErrors": {}, "extracted": []}, notify,
                        extractor=lambda *_a, **_k: 1, client=None, source=None, model="m", secours=None,
                        preciseur=preciseur, caleur=caleur, review_url="http://relecture")


def test_la_chaine_garde_le_brouillon_apres_la_reecoute_et_le_calage(tmp_path, monkeypatch):
    ordre = []

    def preciseur(*_a, **_k):
        ordre.append("réécoute")
        return type("R", (), {"precisees": []})()

    def caleur(*_a, **_k):
        ordre.append("calage")

    monkeypatch.setattr(graphies, "garder_brouillons_episode", lambda s, g: ordre.append(("brouillons", s, g)))
    _extraire(tmp_path, monkeypatch, preciseur=preciseur, caleur=caleur,
             notify=lambda _m: ordre.append("notify"))
    assert ordre == ["réécoute", "calage", ("brouillons", SOURCE, GUID), "notify"]


def _contenu(tmp_path, monkeypatch):
    content = tmp_path / "content"
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "RECOS_DIR", content / "recos")
    for sub in ("recos", "items", "mentions"):
        (content / sub / SOURCE).mkdir(parents=True)
    reco = _reco(sourceId=SOURCE, creator="Pierre Hillairet")
    (content / "recos" / SOURCE / "0001.json").write_text(json.dumps(reco), encoding="utf-8")
    graphies.garder_brouillon(SOURCE, {**reco, "status": "draft", "creator": "Pierre Hilleret"})
    return content / "mentions" / SOURCE


def _finaliser(tmp_path, monkeypatch, *, reunion=None, state=None):
    """Une finalisation de la chaîne (`_finaliser_un`) avec la vraie publication ; la réunion des liens est rendue (`reunion`, sinon réussie)."""
    mentions = _contenu(tmp_path, monkeypatch)
    monkeypatch.setattr(liens_reunion, "reunir", lambda *_a, **_k: reunion or liens_reunion.Reunion())
    state = state if state is not None else {"finalized": [], "lastErrors": {}}
    ok = chaine._finaliser_un(SOURCE, {"guid": GUID, "title": "Ep"}, state, lambda _m: None,
                              liens=lambda *_a: SimpleNamespace(linked=[], outcomes=[]), complements=[],
                              oeuvre=lambda *_a: SimpleNamespace(servies=set()), publier=publier_episode.preparer)
    return ok, state, mentions


def test_la_finalisation_complete_d_un_episode_remplit_le_registre(tmp_path, monkeypatch, sortie):
    ok, state, _ = _finaliser(tmp_path, monkeypatch)
    assert ok and state["finalized"] == [GUID]
    assert graphies.charger()[0]["juste"] == "Hillairet"


def test_une_reunion_des_liens_en_panne_ne_touche_pas_au_registre(tmp_path, monkeypatch, sortie):
    """RV3-1 : la publication a écrit les mentions, mais la réunion échoue : l'épisode n'est pas finalisé, ses corrections ne comptent pas."""
    ok, state, mentions = _finaliser(tmp_path, monkeypatch, reunion=liens_reunion.Reunion(ok=False, pannes=[("f1", "disque plein")]))
    assert not ok and state["finalized"] == [] and list(mentions.glob("*.json"))
    assert graphies.charger() == []


def test_le_registre_apprend_apres_l_inscription_de_l_episode(tmp_path, monkeypatch, sortie):
    """RV3-1 : au moment où le registre apprend, l'épisode est déjà dans `finalized` ; une erreur du registre ne peut plus le défaire."""
    state = {"finalized": [], "lastErrors": {}}
    vus = []
    monkeypatch.setattr(graphies, "noter_episode", lambda *_a: vus.append(GUID in state["finalized"]) or 0)
    _finaliser(tmp_path, monkeypatch, state=state)
    assert vus == [True]


@pytest.mark.parametrize("apply", [True, False])
def test_la_publication_seule_n_apprend_pas_les_graphies(tmp_path, monkeypatch, sortie, apply):
    """RV3-1 : `preparer` ne note plus rien, ni en écriture ni en simulation ; c'est la chaîne qui le fait, une fois l'épisode inscrit."""
    _contenu(tmp_path, monkeypatch)
    publier_episode.preparer(SOURCE, GUID, apply=apply)
    assert graphies.charger() == []


def test_un_registre_qui_leve_une_erreur_inattendue_n_arrete_pas_la_finalisation(tmp_path, monkeypatch, sortie, caplog):
    def casse(*_a, **_k):
        raise RuntimeError("registre cassé")
    monkeypatch.setattr(graphies, "enregistrer", casse)
    with caplog.at_level(logging.WARNING):
        ok, state, mentions = _finaliser(tmp_path, monkeypatch)
    assert ok and state["finalized"] == [GUID] and list(mentions.glob("*.json"))  # inscrit, mention écrite : l'épisode va au bout
    assert "registre cassé" in caplog.text and GUID in caplog.text  # F4 : la panne laisse une trace
