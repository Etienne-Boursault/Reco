"""Tests de l'extraction qui ne reçoit plus les bandeaux de l'écran (1/12/2026, « au lieu d'être en séquentielle, elles
sont en parallèle et se complètent ») : chaque chemin réel (synchrone, lot, OpenAI, banc) envoie la transcription seule,
quel que soit le fichier de bandeaux ; l'extraction de la chaîne ne l'attend plus ; la consigne n'a plus son paragraphe
« [À L'ÉCRAN] » et passe en v5. Le client est un double : aucun appel réel, aucune vidéo lue.

Mutations vues rouges (F6) : `texte_a_extraire` remis dans `_extract_for_episode`, puis dans `_build_batch_requests`,
puis dans le texte du banc ; `lire_bandeaux.attend` remis dans `a_extraire` ; le paragraphe « [À L'ÉCRAN] » remis dans
`USER_TEMPLATE` ; `PROMPT_VERSION` laissé à `v4` ; `mesurer_episode` qui note `screen_banner_lines`.
"""
from __future__ import annotations

import json
import sqlite3
from types import SimpleNamespace

import pytest

import banc_modeles as bm
import common
import consigne_extraction as ce
import extract_recos as er
import extraction_mesures
import lire_bandeaux
import telemetry
import traiter_nouveaux_episodes as tne
from test_telemetry_extraction import ClientLot

SOURCE = "demo-source"
MODELE = "claude-opus-5-5"
TRANSCRIPTION = "[00:00:10] dix\n[00:00:20] vingt\n[00:00:30] trente\n"
BANDEAU = {"debut": 15, "fin": 18, "titre": "Fiascorama", "acces": "DISPONIBLE SUR TV"}
LU = {"v": 1, "etat": "lu", "bandeaux": [BANDEAU]}
MARQUE = "[À L'ÉCRAN]"


@pytest.fixture
def depot(tmp_path, monkeypatch):
    """Deux épisodes à la même transcription, et une source ; aucun fichier de bandeaux."""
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


def _synchrone(depot, monkeypatch):
    client = Client()
    er.extract_for_episode(SOURCE, depot["yt-1"], client, False, model=MODELE)
    return [a["messages"][0]["content"] for a in client.appels]


def _openai(depot, monkeypatch):
    client = ClientOpenAI()
    er.extract_for_episode(SOURCE, depot["yt-1"], client, False, model="gpt-4o-mini", provider="openai")
    return [a["messages"][1]["content"] for a in client.appels]


def _lot(depot, monkeypatch):
    client = ClientLot()
    er.extract_all_batch(SOURCE, [depot["yt-1"], depot["yt-2"]], client, MODELE, poll_seconds=0)
    return [r["params"]["messages"][0]["content"] for r in client.soumises]


def _banc(depot, monkeypatch):
    client = Client()
    monkeypatch.setattr(common, "make_anthropic_client", lambda: client)
    assert bm.main(["--source", SOURCE, "--modeles", MODELE, "--guid", "yt-1"]) == 0
    return [a["messages"][0]["content"] for a in client.appels]


def _morceau(contenu):
    """Le texte de transcription du message utilisateur, entre les deux repères du gabarit."""
    return contenu.split("--- TRANSCRIPTION (extrait) ---\n", 1)[1].split("--- FIN DE L'EXTRAIT ---", 1)[0].removesuffix("\n")


@pytest.mark.parametrize("chemin, attendus", [(_synchrone, 1), (_openai, 1), (_lot, 2), (_banc, 1)],
                         ids=["synchrone", "openai", "lot", "banc"])
def test_les_bandeaux_n_atteignent_jamais_le_modele_par_aucun_chemin(depot, monkeypatch, chemin, attendus):
    """Un fichier `lu` ne change rien à ce que reçoit le modèle : la transcription seule, sans ligne `[À L'ÉCRAN]`."""
    _poser("yt-1", LU)
    _poser("yt-2", LU)

    envoyes = chemin(depot, monkeypatch)

    assert len(envoyes) == attendus
    assert all(MARQUE not in c and _morceau(c) == TRANSCRIPTION for c in envoyes)


def test_le_banc_ne_garde_plus_l_option_sans_bandeaux(depot):
    with pytest.raises(SystemExit):
        bm.main(["--source", SOURCE, "--modeles", MODELE, "--guid", "yt-1", "--sans-bandeaux"])


@pytest.mark.parametrize("fichier", [
    None,
    {"v": 1, "etat": "sans", "raison": "pas de vidéo"},
    {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau"},
], ids=["absent", "sans", "a-reprendre"])
def test_r8_un_episode_transcrit_est_extrait_sans_attendre_son_fichier_de_bandeaux(depot, fichier):
    """R-8 : un fichier absent ou « à reprendre » faisait attendre l'extraction (D5) ; elle ne l'attend plus."""
    if fichier is not None:
        _poser("yt-1", fichier)
    pending = tne.a_extraire(SOURCE, {"extracted": [], "lastErrors": {}})
    assert [ep["guid"] for _, ep in pending] == ["yt-1", "yt-2"]


def test_a_extraire_n_ouvre_pas_le_fichier_de_bandeaux(depot, monkeypatch):
    monkeypatch.setattr(lire_bandeaux, "attend", lambda *_a, **_k: pytest.fail("l'extraction attend les bandeaux"))
    assert len(tne.a_extraire(SOURCE, {"extracted": [], "lastErrors": {}})) == 2


def _etapes(metrics_db):
    with sqlite3.connect(metrics_db) as conn:
        conn.row_factory = sqlite3.Row
        return {r["episode_guid"]: r for r in conn.execute("SELECT * FROM stage_attempts")}


def test_la_telemetrie_note_la_v6_et_aucune_ligne_de_bandeau(depot, metrics_db):
    _poser("yt-1", LU)
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"):
        er.extract_for_episode(SOURCE, depot["yt-1"], Client(), False, model=MODELE)
        er.extract_all_batch(SOURCE, [depot["yt-2"]], ClientLot(), MODELE, poll_seconds=0)

    etapes = _etapes(metrics_db)
    assert set(etapes) == {"yt-1", "yt-2"}
    for etape in etapes.values():
        assert (etape["prompt_version"], etape["prompt_sha256"]) == (
            "recos-extraction-v6", extraction_mesures.empreinte_prompt())
        assert "screen_banner_lines" not in json.loads(etape["measurements_json"])
    assert json.loads(etapes["yt-1"]["measurements_json"])["transcript_chars"]["value"] == len(TRANSCRIPTION)


# ===== la consigne ===========================================================
def test_la_consigne_n_a_plus_le_paragraphe_des_bandeaux_et_est_la_v6():
    assert MARQUE not in ce.USER_TEMPLATE and "bandeau" not in ce.USER_TEMPLATE
    assert extraction_mesures.version_prompt() == "recos-extraction-v6"
