"""Tests du banc de modèles avec et sans les bandeaux de l'écran (PR-BANDEAUX-V1, B5) : `--guids`, `--bandeaux
oui|non`, `lignes_jointes` et `bandeaux_sans_validee` du rapport. Le client est un double : aucun appel réel, aucune
vidéo lue. L'interrupteur de la chaîne est coupé partout : la mesure se fait avant sa mise en service.

Mutations vues rouges (F6) : `oui` qui obéit à l'interrupteur ; `non` qui joint quand même un fichier `lu` ; un `oui`
sans bandeau lu qui continue ; une consigne v1 sur un épisode `oui` (télémétrie) ; `bandeaux_sans_validee` qui
compte aussi les cartes écartées ; qui ne retranche rien ; les `--guids` qui ne gardent pas l'ordre donné.
"""
# ruff: noqa: F811 (la fixture `corpus`, importée de `test_banc_modeles`, est demandée par son nom)
from __future__ import annotations

import json
import logging

import pytest

import banc_modeles as bm
import bandeaux_v1
import common
import consigne_extraction as ce
import extract_recos
import extraction_mesures
from test_banc_modeles import (  # noqa: F401 — fixtures et doublure partagées
    SOURCE,
    Client,
    _episode,
    corpus,
)
from test_telemetry_extraction import _lignes

LIGNE = "[00:00:15] [À L'ÉCRAN] Fiascorama — DISPONIBLE SUR TV"
BANDEAU = {"debut": 15, "fin": 18, "titre": "Fiascorama", "acces": "DISPONIBLE SUR TV"}
AUTRE = {"debut": 40, "fin": 43, "titre": "Kaamelott", "acces": "DISPONIBLE SUR TV"}
LU = {"v": 1, "etat": "lu", "bandeaux": [BANDEAU]}
V1, V2 = "recos-extraction-v1", "recos-extraction-v2"


@pytest.fixture(autouse=True)
def interrupteur_coupe(monkeypatch):
    monkeypatch.delenv(bandeaux_v1.VARIABLE, raising=False)


def _poser(guid, donnees):
    chemin = common.bandeaux_path_for(SOURCE, guid)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(donnees), encoding="utf-8")


def _carte(corpus, guid, titre, statut, minutage):
    (corpus / "recos" / SOURCE / f"{guid}-{titre}.json").write_text(json.dumps(
        {"id": f"{guid}-{titre}", "episodeGuid": guid, "title": titre, "status": statut,
         "timestamp": minutage}), encoding="utf-8")


def _lancer(corpus, monkeypatch, *options):
    client = Client(["Fiascorama"])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: client)
    code = bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", *options])
    rapports = list((corpus / "output" / "banc_modeles").glob("*.json"))
    rapport = json.loads(rapports[0].read_text(encoding="utf-8")) if rapports else None
    return code, client, rapport


def _messages(client):
    return [a["messages"][0]["content"] for a in client.appels]


@pytest.fixture
def un_episode(corpus):
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    return corpus


@pytest.fixture(autouse=True)
def appels(monkeypatch):
    """Garde les paramètres de chaque appel du double de `test_banc_modeles`, qui ne garde que le modèle."""
    garde = []
    creer = Client._creer

    def _creer(self, **params):
        garde.append(params)
        self.appels = garde
        return creer(self, **params)
    monkeypatch.setattr(Client, "_creer", _creer)
    return garde


def test_oui_joint_les_bandeaux_meme_interrupteur_coupe_avec_leur_paragraphe(un_episode, monkeypatch):
    _poser("yt-1", LU)

    code, client, rapport = _lancer(un_episode, monkeypatch, "--bandeaux", "oui")

    assert code == 0
    (texte,) = _messages(client)
    assert LIGNE in texte and ce.PARAGRAPHE_BANDEAUX in texte
    assert rapport["bandeaux_joints"] is True
    assert rapport["lignes_jointes"] == {"yt-1": 1}


def test_non_laisse_la_transcription_seule_et_la_consigne_v1_a_l_octet_pres(un_episode, monkeypatch):
    _poser("yt-1", LU)
    transcription = "[00:00:01] bonjour\n"
    attendu = ce.consigne("Démo", "A ; invités de l'épisode : Titre", transcription, extract_recos.VALID_TYPES)[1]

    code, client, rapport = _lancer(un_episode, monkeypatch, "--bandeaux", "non")

    assert code == 0
    assert _messages(client) == [attendu]
    assert "[À L'ÉCRAN]" not in attendu
    assert rapport["bandeaux_joints"] is False
    assert rapport["lignes_jointes"] == {"yt-1": 0}


def test_non_ignore_l_interrupteur_mis(un_episode, monkeypatch):
    _poser("yt-1", LU)
    monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")

    _, client, rapport = _lancer(un_episode, monkeypatch, "--bandeaux", "non")

    assert "[À L'ÉCRAN]" not in _messages(client)[0]
    assert rapport["lignes_jointes"] == {"yt-1": 0}


def test_le_defaut_est_non(un_episode, monkeypatch):
    _poser("yt-1", LU)

    _, client, rapport = _lancer(un_episode, monkeypatch)

    assert "[À L'ÉCRAN]" not in _messages(client)[0]
    assert rapport["bandeaux_joints"] is False


def test_une_valeur_inconnue_est_refusee(un_episode):
    with pytest.raises(SystemExit):
        bm.main(["--source", SOURCE, "--bandeaux", "peut-etre"])


@pytest.mark.parametrize("fichier", [None, {"v": 1, "etat": "sans", "raison": "minutages d'Acast"},
                                     {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau"}])
def test_oui_sans_bandeau_lu_s_arrete_sans_rien_appeler_et_le_dit(un_episode, monkeypatch, caplog, fichier):
    if fichier:
        _poser("yt-1", fichier)
    caplog.set_level(logging.ERROR, logger="reco.banc")

    code, client, rapport = _lancer(un_episode, monkeypatch, "--bandeaux", "oui")

    assert code == 1
    assert client.modeles == [] and rapport is None
    assert "yt-1" in caplog.text and "bandeau" in caplog.text


def test_oui_sans_bandeau_lu_s_arrete_aussi_avec_plan(un_episode, monkeypatch):
    assert bm.main(["--source", SOURCE, "--plan", "--bandeaux", "oui"]) == 1


def test_oui_avec_plan_compte_les_appels_du_texte_joint(un_episode, monkeypatch):
    _poser("yt-1", LU)
    assert bm.main(["--source", SOURCE, "--plan", "--bandeaux", "oui"]) == 0


def test_la_telemetrie_suit_les_bandeaux_joints(corpus, monkeypatch, metrics_db):
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    _episode(corpus, "yt-2", "2026-02-01", [("Fleabag", "validated")])
    _poser("yt-1", LU)
    _poser("yt-2", LU)

    _lancer(corpus, monkeypatch, "--bandeaux", "oui")
    _lancer(corpus, monkeypatch, "--bandeaux", "non")

    etapes = _lignes(metrics_db, "SELECT * FROM stage_attempts ORDER BY rowid")
    assert [e["prompt_version"] for e in etapes] == [V2, V2, V1, V1]
    assert etapes[0]["prompt_sha256"] == extraction_mesures.empreinte_prompt(True)
    assert etapes[2]["prompt_sha256"] == extraction_mesures.empreinte_prompt()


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


def test_bandeaux_sans_validee_ne_compte_que_les_bandeaux_qu_aucune_validee_n_apparie(corpus, monkeypatch):
    _episode(corpus, "yt-1", "2026-03-01", [])
    _poser("yt-1", {"v": 1, "etat": "lu", "bandeaux": [BANDEAU, AUTRE]})
    _carte(corpus, "yt-1", "Fiascorama", "validated", "00:00:16")  # apparie le premier bandeau
    _carte(corpus, "yt-1", "Kaamelott", "discarded", "00:00:41")  # écartée : le second reste sans validée

    code, _, rapport = _lancer(corpus, monkeypatch, "--bandeaux", "oui")

    assert code == 0
    assert rapport["lignes_jointes"] == {"yt-1": 2}
    assert rapport["bandeaux_sans_validee"] == {"yt-1": 1}


def test_bandeaux_sans_validee_est_inconnu_sans_fichier_lu(un_episode, monkeypatch):
    """T1-9 (F22) : un fichier absent, `sans`, `a-reprendre` ou abîmé n'est pas « tous les bandeaux sont appariés »."""
    _, _, rapport = _lancer(un_episode, monkeypatch, "--bandeaux", "non")

    assert rapport["bandeaux_sans_validee"] == {"yt-1": None}
    _poser("yt-1", {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"})
    _, _, rapport = _lancer(un_episode, monkeypatch, "--bandeaux", "non")
    assert rapport["bandeaux_sans_validee"] == {"yt-1": None}
    _poser("yt-1", {"v": 1, "etat": "lu", "bandeaux": []})
    _, _, rapport = _lancer(un_episode, monkeypatch, "--bandeaux", "non")
    assert rapport["bandeaux_sans_validee"] == {"yt-1": 0}  # lu sans bandeau : 0 est vrai
