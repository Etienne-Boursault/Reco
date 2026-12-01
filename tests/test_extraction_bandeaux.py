"""Tests de l'extraction qui reçoit les bandeaux de l'écran (PR-BANDEAUX-V1, B4b) : l'interrupteur `RECO_BANDEAUX`, les
deux lectures de `extract_recos` (synchrone et lot), la consigne posée avec elles, la version et la mesure. Adapté de
la V2, où les bandeaux sont toujours joints : ici, interrupteur coupé, tout reste comme avant. Le client est un
double : aucun appel réel, aucune vidéo lue.

Mutations vues rouges (F6) : `texte_remis` qui ignore l'interrupteur ; le paragraphe posé sans ligne `[À L'ÉCRAN]` ;
la version figée à v1 ; la lecture du lot qui relit la transcription sans passer par `bandeaux_v1` ; `mesurer_episode`
qui mesure le texte augmenté ; `screen_banner_lines` mesuré interrupteur coupé ; la ligne « sans (raison) » retirée.
"""
from __future__ import annotations

import json
import logging
from types import SimpleNamespace

import pytest

import bandeaux_v1
import common
import consigne_extraction as ce
import extract_recos as er
import extraction_mesures
import lire_bandeaux
import telemetry
from test_telemetry_extraction import ClientLot, _lignes, _mesures

SOURCE = "demo-source"
MODELE = "claude-opus-5-5"
TRANSCRIPTION = "[00:00:10] dix\n[00:00:20] vingt\n[00:00:30] trente\n"
LIGNE = "[00:00:15] [À L'ÉCRAN] Fiascorama — DISPONIBLE SUR TV"
AVEC_BANDEAU = "[00:00:10] dix\n" + LIGNE + "\n[00:00:20] vingt\n[00:00:30] trente\n"
BANDEAU = {"debut": 15, "fin": 18, "titre": "Fiascorama", "acces": "DISPONIBLE SUR TV"}
LU = {"v": 1, "etat": "lu", "bandeaux": [BANDEAU]}
SANS = {"v": 1, "etat": "sans", "raison": "minutages d'Acast"}
A_REPRENDRE = {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau"}
V1, V2 = "recos-extraction-v1", "recos-extraction-v2"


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


@pytest.fixture
def interrupteur_mis(monkeypatch):
    monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")


def _poser(guid, donnees):
    chemin = common.bandeaux_path_for(SOURCE, guid)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(donnees if isinstance(donnees, str) else json.dumps(donnees), encoding="utf-8")


class Client:
    """Garde les messages de chaque appel ; répond une reco."""

    def __init__(self):
        self.appels = []
        self.models = SimpleNamespace()
        self.messages = SimpleNamespace(create=self._creer)

    def _creer(self, **params):
        self.appels.append(params)
        corps = json.dumps({"recos": [{"title": "Alien", "type": "film", "quote": "q", "timestamp": "00:00:10"}]})
        return SimpleNamespace(
            id="msg_1", content=[SimpleNamespace(type="text", text=corps)],
            usage=SimpleNamespace(input_tokens=100, output_tokens=10,
                                  cache_read_input_tokens=0, cache_creation_input_tokens=0))

    def textes(self):
        return [a["messages"][0]["content"] for a in self.appels]


def _extraire(chemin, client):
    return er.extract_for_episode(SOURCE, chemin, client, False, model=MODELE)


def _morceau(contenu):
    """Le texte de transcription du message utilisateur, entre les deux repères du gabarit."""
    return contenu.split("--- TRANSCRIPTION (extrait) ---\n", 1)[1].split("--- FIN DE L'EXTRAIT ---", 1)[0].removesuffix("\n")


def _etapes(metrics_db):
    return {e["episode_guid"]: e for e in _lignes(metrics_db, "SELECT * FROM stage_attempts")}


# ===== la règle commune : `bandeaux_v1.texte_remis` ==========================
def test_interrupteur_coupe_la_transcription_reste_exacte_meme_avec_un_fichier_lu(depot):
    _poser("yt-1", LU)
    assert bandeaux_v1.texte_remis(SOURCE, "yt-1") == (TRANSCRIPTION, TRANSCRIPTION, None)


def test_interrupteur_mis_et_fichier_lu_joint_les_bandeaux_a_leur_place(depot, interrupteur_mis):
    _poser("yt-1", LU)
    assert bandeaux_v1.texte_remis(SOURCE, "yt-1") == (TRANSCRIPTION, AVEC_BANDEAU, 1)


def test_sans_transcription_rien_n_est_rendu(depot, interrupteur_mis):
    common.transcript_path_for(SOURCE, "yt-1").unlink()
    assert bandeaux_v1.texte_remis(SOURCE, "yt-1") is None


@pytest.mark.parametrize("fichier, dit", [
    (None, "fichier absent"),
    (SANS, "sans (minutages d'Acast)"),
    (A_REPRENDRE, "a-reprendre (réseau)"),
])
def test_interrupteur_mis_un_fichier_pas_lu_n_ajoute_rien_et_le_journal_le_dit(depot, interrupteur_mis, caplog, fichier, dit):
    """La ligne « sans (raison) » de la table d'états du plan : écrite ici, pas par `attend`."""
    if fichier is not None:
        _poser("yt-1", fichier)
    with caplog.at_level(logging.INFO):
        assert bandeaux_v1.texte_remis(SOURCE, "yt-1") == (TRANSCRIPTION, TRANSCRIPTION, 0)
    messages = [r.getMessage() for r in caplog.records]
    assert any("yt-1" in m and "extrait sans bandeaux" in m and dit in m for m in messages), messages


def test_interrupteur_coupe_rien_n_est_dit_au_journal(depot, caplog):
    _poser("yt-1", SANS)
    with caplog.at_level(logging.INFO):
        bandeaux_v1.texte_remis(SOURCE, "yt-1")
    assert [r for r in caplog.records if "yt-1" in r.getMessage()] == []


# ===== l'extraction synchrone ================================================
def test_interrupteur_coupe_le_modele_recoit_la_consigne_d_aujourd_hui(depot):
    _poser("yt-1", LU)
    client = Client()
    _extraire(depot["yt-1"], client)
    (contenu,) = client.textes()
    assert _morceau(contenu) == TRANSCRIPTION
    assert ce.PARAGRAPHE_BANDEAUX not in contenu and "[À L'ÉCRAN]" not in contenu


def test_interrupteur_mis_le_modele_recoit_le_bandeau_et_son_paragraphe(depot, interrupteur_mis):
    _poser("yt-1", LU)
    client = Client()
    _extraire(depot["yt-1"], client)
    (contenu,) = client.textes()
    assert _morceau(contenu) == AVEC_BANDEAU
    assert ce.PARAGRAPHE_BANDEAUX in contenu
    assert contenu.index("FORME OFFICIELLE correcte") < contenu.index(ce.PARAGRAPHE_BANDEAUX) < contenu.index("FORMAT du podcast")


@pytest.mark.parametrize("fichier", [None, SANS, A_REPRENDRE])
def test_interrupteur_mis_sans_bandeau_lu_la_consigne_est_celle_d_aujourd_hui(depot, interrupteur_mis, fichier):
    if fichier is not None:
        _poser("yt-1", fichier)
    client = Client()
    _extraire(depot["yt-1"], client)
    (contenu,) = client.textes()
    assert _morceau(contenu) == TRANSCRIPTION and ce.PARAGRAPHE_BANDEAUX not in contenu


def test_un_fichier_hors_forme_extrait_sans_bandeaux_et_le_dit(depot, interrupteur_mis, caplog):
    _poser("yt-1", {"v": 1, "etat": "lu", "bandeaux": "oups"})
    client = Client()
    with caplog.at_level(logging.WARNING):
        _extraire(depot["yt-1"], client)
    assert _morceau(client.textes()[0]) == TRANSCRIPTION
    assert any("yt-1" in r.getMessage() and "hors forme" in r.getMessage() for r in caplog.records)


# ===== le lot ================================================================
def _lot(depot):
    return er._build_batch_requests(SOURCE, [depot["yt-1"], depot["yt-2"]], "Démo", "A", MODELE)


def test_le_lot_recoit_aussi_le_bandeau_et_son_paragraphe(depot, interrupteur_mis):
    _poser("yt-1", LU)
    requetes, _, guids = _lot(depot)
    assert guids == ["yt-1", "yt-2"]
    contenus = [r["params"]["messages"][0]["content"] for r in requetes]
    assert [_morceau(c) for c in contenus] == [AVEC_BANDEAU, TRANSCRIPTION]
    assert ce.PARAGRAPHE_BANDEAUX in contenus[0] and ce.PARAGRAPHE_BANDEAUX not in contenus[1]


def test_le_lot_interrupteur_coupe_est_celui_d_aujourd_hui(depot):
    _poser("yt-1", LU)
    requetes, _, _ = _lot(depot)
    contenus = [r["params"]["messages"][0]["content"] for r in requetes]
    assert [_morceau(c) for c in contenus] == [TRANSCRIPTION, TRANSCRIPTION]
    assert all(ce.PARAGRAPHE_BANDEAUX not in c for c in contenus)


def test_le_lot_note_les_lignes_jointes_de_chaque_episode_dans_sa_meta(depot, interrupteur_mis):
    _poser("yt-1", LU)
    meta: dict = {}
    er._build_batch_requests(SOURCE, [depot["yt-1"], depot["yt-2"]], "Démo", "A", MODELE, meta=meta)
    assert {m["guid"]: m["bandeaux"] for m in meta.values()} == {"yt-1": 1, "yt-2": 0}


# ===== la mesure =============================================================
def test_interrupteur_mis_la_version_et_la_mesure_suivent_les_bandeaux_joints(depot, interrupteur_mis, metrics_db):
    _poser("yt-1", LU)
    _poser("yt-2", SANS)
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"):
        _extraire(depot["yt-1"], Client())
        _extraire(depot["yt-2"], Client())
    etapes = _etapes(metrics_db)
    assert (etapes["yt-1"]["prompt_version"], etapes["yt-2"]["prompt_version"]) == (V2, V1)
    assert etapes["yt-1"]["prompt_sha256"] == extraction_mesures.empreinte_prompt(True)
    assert etapes["yt-2"]["prompt_sha256"] == extraction_mesures.empreinte_prompt()
    assert etapes["yt-1"]["config_fingerprint"] != etapes["yt-2"]["config_fingerprint"]
    mesures = {g: _mesures(e) for g, e in etapes.items()}
    # Même transcription : mêmes longueur et empreinte, avec ou sans bandeau ; le bandeau est compté à part.
    assert mesures["yt-1"]["transcript_chars"] == mesures["yt-2"]["transcript_chars"] == len(TRANSCRIPTION)
    assert etapes["yt-1"]["transcript_id_or_hash"] == etapes["yt-2"]["transcript_id_or_hash"]
    assert (mesures["yt-1"]["screen_banner_lines"], mesures["yt-2"]["screen_banner_lines"]) == (1, 0)


def test_interrupteur_coupe_rien_ne_change_dans_la_mesure(depot, metrics_db):
    _poser("yt-1", LU)
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"):
        _extraire(depot["yt-1"], Client())
    etape = _etapes(metrics_db)["yt-1"]
    assert (etape["prompt_version"], etape["prompt_sha256"]) == (V1, extraction_mesures.empreinte_prompt())
    assert "screen_banner_lines" not in _mesures(etape)
    assert _mesures(etape)["transcript_chars"] == len(TRANSCRIPTION)


def test_le_lot_note_la_version_et_les_lignes_jointes_de_chaque_episode(depot, interrupteur_mis, metrics_db):
    _poser("yt-1", LU)
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"):
        er.extract_all_batch(SOURCE, [depot["yt-1"], depot["yt-2"]], ClientLot(), MODELE, poll_seconds=0)
    etapes = _etapes(metrics_db)
    assert (etapes["yt-1"]["prompt_version"], etapes["yt-2"]["prompt_version"]) == (V2, V1)
    assert (_mesures(etapes["yt-1"])["screen_banner_lines"], _mesures(etapes["yt-2"])["screen_banner_lines"]) == (1, 0)


def test_le_lot_interrupteur_coupe_ne_mesure_aucune_ligne(depot, metrics_db):
    _poser("yt-1", LU)
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"):
        er.extract_all_batch(SOURCE, [depot["yt-1"], depot["yt-2"]], ClientLot(), MODELE, poll_seconds=0)
    for etape in _etapes(metrics_db).values():
        assert etape["prompt_version"] == V1 and "screen_banner_lines" not in _mesures(etape)


def test_la_fonction_commune_sait_ne_pas_joindre_les_bandeaux_meme_avec_un_fichier_lu(depot):
    """`avec_bandeaux=False` : le choix du banc (`--bandeaux non`), qui ne passe pas par l'interrupteur."""
    _poser("yt-1", LU)
    assert lire_bandeaux.texte_a_extraire(SOURCE, "yt-1", TRANSCRIPTION, avec_bandeaux=False) == (TRANSCRIPTION, 0)


@pytest.mark.parametrize("mis", [False, True], ids=["coupe", "mis"])
def test_t1_6_une_transcription_illisible_laisse_sa_tentative_en_echec_comme_avant(depot, monkeypatch, metrics_db, mis):
    """La lecture de la transcription reste dans l'étape de télémétrie : son erreur y laisse sa trace (T1-6)."""
    if mis:
        monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")
        _poser("yt-1", LU)
    common.transcript_path_for(SOURCE, "yt-1").write_bytes("[00:00:10] café".encode("latin-1") + bytes([10]))
    with telemetry.workflow_run(SOURCE, trigger="cli", command="t"), pytest.raises(UnicodeDecodeError):
        _extraire(depot["yt-1"], Client())
    assert [e["status"] for e in _etapes(metrics_db).values()] == ["failed"]


def test_joints_dit_oui_comme_texte_remis_sans_lire_la_transcription(depot, interrupteur_mis):
    _poser("yt-1", LU)
    assert bandeaux_v1.joints(SOURCE, "yt-1") and bandeaux_v1.joints(SOURCE, "yt-1", env={}) is False
    assert not bandeaux_v1.joints(SOURCE, "yt-2")  # fichier absent
    common.transcript_path_for(SOURCE, "yt-1").unlink()
    assert not bandeaux_v1.joints(SOURCE, "yt-1") and bandeaux_v1.texte_remis(SOURCE, "yt-1") is None
