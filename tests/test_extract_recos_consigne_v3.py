"""Consigne v3 de l'extraction (« PISTES A », 26/12/2026, PR #295) : le champ `kind` et les
noms validés envoyés au modèle.

Sortis de `test_extract_recos.py`, figé à 1 167 lignes par `test_longueur_des_fichiers.py` ;
la fixture `tmp_source` et le faux message Anthropic viennent de ce fichier.
"""

from __future__ import annotations

import json
from unittest.mock import MagicMock

import common
import extract_recos
import test_extract_recos
from extract_recos import _dedupe, _normalize_reco, _persist_recos, extract_for_episode
from test_extract_recos import _fake_anthropic_message

tmp_source = test_extract_recos.tmp_source  # la fixture, reprise sous son nom


def test_dedupe_une_reco_l_emporte_sur_une_citation_de_la_meme_oeuvre():
    # Revue de la PR #295 : le premier `kind` rencontré gagnait ; un morceau qui cite l'œuvre en
    # passant ne doit pas effacer la recommandation faite dans un autre.
    out = _dedupe([{"title": "X", "kind": "citation"}, {"title": "X", "kind": "reco"}])
    assert out[0]["kind"] == "reco"
    out = _dedupe([{"title": "Y", "kind": "reco"}, {"title": "Y", "kind": "citation"}])
    assert out[0]["kind"] == "reco"


def test_normalize_reco_garde_le_kind_reco_ou_citation():
    # Consigne v2 (« PISTES A », 26/12/2026) : le modèle range chaque objet en reco ou citation.
    assert _normalize_reco({"title": "Foo", "type": "film", "kind": "citation"})["kind"] == "citation"
    assert _normalize_reco({"title": "Foo", "type": "film", "kind": "reco"})["kind"] == "reco"
    assert "kind" not in _normalize_reco({"title": "Foo", "type": "film", "kind": "autre"})


def test_merge_reco_une_citation_en_brouillon_ne_verrouille_pas_la_quote(tmp_source):
    # Revue de la PR #295 : depuis la consigne v3, le modèle écrit lui-même `kind=citation`.
    # Seule la validation de l'éditeur verrouille la quote, pas ce champ.
    existing = {
        "id": "ubm-0002", "sourceId": tmp_source.source_id,
        "episodeGuid": tmp_source.guid, "title": "Titanic", "types": ["film"],
        "quote": "quote d'un premier passage", "links": [], "status": "draft",
        "kind": "citation", "extractors": ["anthropic"],
    }
    (tmp_source.recos_dir / "fichier-titanic.json").write_text(
        json.dumps(existing, ensure_ascii=False), encoding="utf-8")

    _persist_recos(tmp_source.source_id, tmp_source.guid,
                   [{"title": "Titanic", "type": "film", "quote": "quote plus juste",
                     "timestamp": "00:12:00"}], "anthropic")
    data = json.loads((tmp_source.recos_dir / "fichier-titanic.json").read_text(encoding="utf-8"))
    assert data["quote"] == "quote plus juste"


def test_extract_for_episode_envoie_les_noms_valides_et_garde_le_kind(tmp_source, monkeypatch):
    vus = []
    monkeypatch.setattr(extract_recos, "noms_valides",
                        lambda source_id, episode: vus.append((source_id, episode["guid"]))
                        or "Noms : Témoin Validé.")
    client = MagicMock(spec=["messages"])
    client.messages.create.return_value = _fake_anthropic_message(
        {"recos": [{"title": "Fight Club", "type": "film", "kind": "citation"}]}
    )
    assert extract_for_episode(tmp_source.source_id, tmp_source.episode_path,
                               client=client, dry_run=False) == 1
    assert vus == [(tmp_source.source_id, tmp_source.guid)]
    envoye = client.messages.create.call_args.kwargs["messages"][0]["content"]
    assert "Noms : Témoin Validé." in envoye
    (ecrite,) = [json.loads(p.read_text(encoding="utf-8"))
                 for p in tmp_source.recos_dir.glob("**/*.json")]
    assert ecrite["kind"] == "citation"


def test_le_lot_lit_le_corpus_des_noms_une_seule_fois(tmp_source, monkeypatch):
    # Revue de la PR #295 : le lot relisait tout le corpus pour chaque épisode.
    second = tmp_source.episode_path.with_name("autre.json")
    ep = json.loads(tmp_source.episode_path.read_text(encoding="utf-8"))
    second.write_text(json.dumps({**ep, "guid": "g-2"}), encoding="utf-8")
    common.transcript_path_for(tmp_source.source_id, "g-2").write_text("bla", encoding="utf-8")
    chargements = []
    monkeypatch.setattr(extract_recos, "charger_corpus",
                        lambda source: chargements.append(source) or "CORPUS")
    vus = []
    monkeypatch.setattr(extract_recos, "noms_valides",
                        lambda source, episode, corpus=None: vus.append(corpus) or "Noms : A.")

    requetes, _, guids = extract_recos._build_batch_requests(
        tmp_source.source_id, [tmp_source.episode_path, second], "P", "h", "m")

    assert len(guids) == 2 and chargements == [tmp_source.source_id]
    assert vus == ["CORPUS", "CORPUS"]
