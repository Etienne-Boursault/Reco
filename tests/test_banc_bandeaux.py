"""Tests de `--guids` du banc de modèles (réduits le 1/12/2026, quand le modèle a cessé de recevoir les bandeaux : l'option
`--bandeaux`, `lignes_jointes` et `bandeaux_sans_validee` sont retirés avec les bandeaux joints au modèle). Le client
est un double : aucun appel réel.

Mutations vues rouges (F6) : les `--guids` qui ne gardent pas l'ordre donné ; qui acceptent un guid répété, inconnu ou
sans transcription ; qui exigent un épisode relu.
"""
# ruff: noqa: F811 (la fixture `corpus`, importée de `test_banc_modeles`, est demandée par son nom)
from __future__ import annotations

import json

import banc_modeles as bm
import common
from test_banc_modeles import (  # noqa: F401 — fixtures et doublure partagées
    SOURCE,
    Client,
    _episode,
    corpus,
)


def _lancer(corpus, monkeypatch, *options):
    client = Client(["Fiascorama"])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: client)
    code = bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", *options])
    rapports = list((corpus / "output" / "banc_modeles").glob("*.json"))
    rapport = json.loads(rapports[0].read_text(encoding="utf-8")) if rapports else None
    return code, client, rapport


def test_les_guids_rejouent_seulement_ces_episodes_dans_l_ordre_donne(corpus, monkeypatch):
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    _episode(corpus, "yt-2", "2026-02-01", [("Fleabag", "validated")])
    _episode(corpus, "yt-3", "2026-01-01", [("Fleabag", "validated")])

    code, _, rapport = _lancer(corpus, monkeypatch, "--guids", "yt-3", "yt-1")

    assert code == 0
    assert rapport["episodes"] == ["yt-3", "yt-1"]


def test_un_guid_inconnu_sans_transcription_ou_repete_refuse_tout(corpus, monkeypatch):
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    _episode(corpus, "yt-nu", "2026-02-01", [("Fleabag", "validated")], transcrit=False)

    for guids in (["yt-1", "yt-absent"], ["yt-nu"], ["yt-1", "yt-1"]):
        code, client, rapport = _lancer(corpus, monkeypatch, "--guids", *guids)
        assert (code, client.modeles, rapport) == (1, [], None), guids


def test_un_guid_non_relu_se_rejoue(corpus, monkeypatch):
    _episode(corpus, "yt-brouillon", "2026-03-01", [("Fleabag", "draft")])

    code, _, rapport = _lancer(corpus, monkeypatch, "--guids", "yt-brouillon")

    assert code == 0 and rapport["episodes"] == ["yt-brouillon"]
