"""Tests de l'extraction avec des bandeaux de l'écran (PR-BANDEAUX-PARALLELE, tranche A, D1) : le modèle ne reçoit
jamais les bandeaux. Chaque chemin réel (synchrone, lot, OpenAI) tourne avec `RECO_BANDEAUX=1` et un fichier `lu` :
ce qu'il envoie est égal, à l'octet près, à ce qu'il envoie interrupteur coupé, et ne contient aucune ligne
`[À L'ÉCRAN]`. Les `EMPREINTE_ENVOYE_*` de `test_consigne_extraction.py` ne prouvent que la consigne seule : elles
ne passent ni par `_extract_for_episode` ni par `_build_batch_requests`, par où les bandeaux entraient (P-9). Le
client est un double : aucun appel réel, aucune vidéo lue.

Mutations vues rouges (F6) : `lire_bandeaux.texte_a_extraire` remis dans `_extract_for_episode`, puis dans
`_build_batch_requests` ; la garde de `_build_existing_index` (carte de bandeau) retirée.
"""
from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

import bandeaux_v1
import common
import extract_recos as er
import extraction_mesures
import telemetry
from test_telemetry_extraction import ClientLot, _lignes, _mesures

SOURCE = "demo-source"
MODELE = "claude-opus-5-5"
TRANSCRIPTION = "[00:00:10] dix\n[00:00:20] vingt\n[00:00:30] trente\n"
BANDEAU = {"debut": 15, "fin": 18, "titre": "Fiascorama", "acces": "DISPONIBLE SUR TV"}
LU = {"v": 1, "etat": "lu", "bandeaux": [BANDEAU]}
MARQUE = "[À L'ÉCRAN]"


@pytest.fixture
def depot(tmp_path, monkeypatch):
    """Deux épisodes à la même transcription, et une source ; aucun fichier de bandeaux, interrupteur coupé."""
    monkeypatch.delenv(bandeaux_v1.VARIABLE, raising=False)
    for nom, sous in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts"),
                      ("AUDIO_DIR", "output/audio")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    (tmp_path / "sources").mkdir()
    (tmp_path / "sources" / f"{SOURCE}.json").write_text(
        json.dumps({"id": SOURCE, "title": "Démo", "hosts": ["A"]}), encoding="utf-8")
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    chemins = {}
    for guid in ("yt-1", "yt-2"):
        chemins[guid] = tmp_path / "episodes" / SOURCE / f"{guid}.json"
        chemins[guid].write_text(json.dumps({
            "sourceId": SOURCE, "guid": guid, "title": f"Titre {guid}", "date": "2026-03-01", "season": 6,
            "transcriptStatus": "auto", "transcriptSource": "youtube"}), encoding="utf-8")
        transcription = common.transcript_path_for(SOURCE, guid)
        transcription.parent.mkdir(parents=True, exist_ok=True)
        transcription.write_text(TRANSCRIPTION, encoding="utf-8")
    return chemins


def _poser(guid, donnees):
    chemin = common.bandeaux_path_for(SOURCE, guid)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(donnees if isinstance(donnees, str) else json.dumps(donnees), encoding="utf-8")


def _corps():
    return json.dumps({"recos": [{"title": "Alien", "type": "film", "quote": "q", "timestamp": "00:00:10"}]})


class Client:
    """Anthropic : garde les messages de chaque appel ; répond une reco."""

    def __init__(self):
        self.appels = []
        self.models = SimpleNamespace()
        self.messages = SimpleNamespace(create=self._creer)

    def _creer(self, **params):
        self.appels.append(params)
        return SimpleNamespace(
            id="msg_1", content=[SimpleNamespace(type="text", text=_corps())],
            usage=SimpleNamespace(input_tokens=100, output_tokens=10,
                                  cache_read_input_tokens=0, cache_creation_input_tokens=0))


class ClientOpenAI:
    """OpenAI : garde les messages de chaque appel ; répond une reco."""

    def __init__(self):
        self.appels = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._creer))

    def _creer(self, **params):
        self.appels.append(params)
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=_corps()))], usage=None)


def _synchrone(depot):
    client = Client()
    er.extract_for_episode(SOURCE, depot["yt-1"], client, False, model=MODELE)
    return [a["messages"][0]["content"] for a in client.appels]


def _openai(depot):
    client = ClientOpenAI()
    er.extract_for_episode(SOURCE, depot["yt-1"], client, False, model="gpt-4o-mini", provider="openai")
    return [a["messages"][1]["content"] for a in client.appels]


def _lot(depot):
    client = ClientLot()
    er.extract_all_batch(SOURCE, [depot["yt-1"], depot["yt-2"]], client, MODELE, poll_seconds=0)
    return [r["params"]["messages"][0]["content"] for r in client.soumises]


def _morceau(contenu):
    """Le texte de transcription du message utilisateur, entre les deux repères du gabarit."""
    return contenu.split("--- TRANSCRIPTION (extrait) ---\n", 1)[1].split("--- FIN DE L'EXTRAIT ---", 1)[0].removesuffix("\n")


@pytest.mark.parametrize("chemin, attendus", [(_synchrone, 1), (_openai, 1), (_lot, 2)], ids=["synchrone", "openai", "lot"])
def test_les_bandeaux_n_atteignent_jamais_le_modele_par_aucun_chemin(depot, monkeypatch, chemin, attendus):
    """P-9 : le contenu envoyé avec `RECO_BANDEAUX=1` et un fichier `lu` est égal à celui du même chemin interrupteur
    coupé, et ne porte aucune ligne `[À L'ÉCRAN]`."""
    _poser("yt-1", LU)
    _poser("yt-2", LU)
    coupe = chemin(depot)
    monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")
    mis = chemin(depot)

    assert len(mis) == attendus and mis == coupe
    assert all(MARQUE not in c and _morceau(c) == TRANSCRIPTION for c in mis)


def test_la_reextraction_ne_verse_pas_une_reco_de_l_audio_dans_une_carte_de_bandeau(depot):
    """Une carte de bandeau écartée, puis une ré-extraction qui trouve son titre : une carte de l'audio neuve en
    brouillon, et la carte du bandeau identique à l'octet près."""
    carte = common.recos_dir_for(SOURCE) / "0001.json"
    carte.parent.mkdir(parents=True)
    carte.write_text(json.dumps({"id": "ds-0001", "episodeGuid": "yt-1", "title": "Alien", "status": "discarded",
                                 "timestamp": "00:00:12", "extractors": ["bandeau"]}), encoding="utf-8")
    avant = carte.read_bytes()

    er.extract_for_episode(SOURCE, depot["yt-1"], Client(), False, model=MODELE)

    assert carte.read_bytes() == avant
    (neuve,) = (p for p in carte.parent.glob("*.json") if p != carte)
    donnees = json.loads(neuve.read_text(encoding="utf-8"))
    assert (donnees["title"], donnees["status"], donnees["extractors"]) == ("Alien", "draft", ["anthropic"])


def _etapes(metrics_db):
    return {e["episode_guid"]: e for e in _lignes(metrics_db, "SELECT * FROM stage_attempts")}


def test_la_telemetrie_note_la_v1_et_aucune_ligne_de_bandeau_meme_interrupteur_mis(depot, monkeypatch, metrics_db):
    _poser("yt-1", LU)
    _poser("yt-2", LU)
    monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"):
        er.extract_for_episode(SOURCE, depot["yt-1"], Client(), False, model=MODELE)
        er.extract_all_batch(SOURCE, [depot["yt-2"]], ClientLot(), MODELE, poll_seconds=0)

    etapes = _etapes(metrics_db)
    assert set(etapes) == {"yt-1", "yt-2"}
    for etape in etapes.values():
        assert (etape["prompt_version"], etape["prompt_sha256"]) == (
            "recos-extraction-v1", extraction_mesures.empreinte_prompt())
        assert "screen_banner_lines" not in _mesures(etape)
    assert _mesures(etapes["yt-1"])["transcript_chars"] == len(TRANSCRIPTION)  # le chemin synchrone mesure le texte


@pytest.mark.parametrize("mis", [False, True], ids=["coupe", "mis"])
def test_t1_6_une_transcription_illisible_laisse_sa_tentative_en_echec_comme_avant(depot, monkeypatch, metrics_db, mis):
    """La lecture de la transcription reste dans l'étape de télémétrie : son erreur y laisse sa trace (T1-6)."""
    if mis:
        monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")
        _poser("yt-1", LU)
    common.transcript_path_for(SOURCE, "yt-1").write_bytes("[00:00:10] café".encode("latin-1") + bytes([10]))
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"), pytest.raises(UnicodeDecodeError):
        er.extract_for_episode(SOURCE, depot["yt-1"], Client(), False, model=MODELE)
    assert [e["status"] for e in _etapes(metrics_db).values()] == ["failed"]


def test_sans_transcription_le_lot_ignore_l_episode(depot):
    common.transcript_path_for(SOURCE, "yt-1").unlink()
    client = ClientLot()
    assert er.extract_all_batch(SOURCE, [depot["yt-1"]], client, MODELE, poll_seconds=0) == 0
    assert client.soumises == []
