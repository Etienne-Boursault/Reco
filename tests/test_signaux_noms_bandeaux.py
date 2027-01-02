"""Les mots d'un bandeau lu à l'écran comptent comme entendus pour le signal « nom jamais entendu »
(PR-BANDEAUX, B5b).

Cas de S6-E11 (30/11/2026) : l'épisode dit « Pierre Hilleret », l'écran affiche le nom que la carte porte. Un mot
que l'écran affiche et que l'épisode ne prononce pas n'est plus signalé comme jamais entendu (« Thévenoux » est le
mot de la carte 3399 : absent de la transcription).

Mutations vues rouges (F6) : les bandeaux ignorés par `noms_jamais_entendus` (le cas Thévenoux) ; le filtre appliqué
sans la ressemblance (mot de la carte retiré dès qu'un bandeau existe) ; le résultat gardé en mémoire sans tenir compte
d'un fichier de bandeaux qui change.
"""
from __future__ import annotations

import json

import pytest

import common
import review_signals as rsig
import signaux_noms as sn

GUID = "yt-DNoUz4FJ_Z8"
EP = {"guid": GUID, "sourceId": "ubm"}
TRANSCRIPTION = "[01:08:35] Très souvent, il y a Pierre Hilleret qui vient nous faire une petite chronique.\n"
TITRE = "Pierre Thévenoux"


@pytest.fixture
def episode(tmp_path, monkeypatch):
    monkeypatch.setattr(common, "TRANSCRIPTS_DIR", tmp_path / "transcripts")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    chemin = common.transcript_path_for("ubm", GUID)
    chemin.parent.mkdir(parents=True)
    chemin.write_text(TRANSCRIPTION, encoding="utf-8")
    sn._EPISODES.clear()
    sn._ABSENTES.clear()

    def bandeaux(contenu):
        fichier = common.bandeaux_path_for("ubm", GUID)
        fichier.parent.mkdir(parents=True, exist_ok=True)
        fichier.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu), encoding="utf-8")
    return bandeaux


def lu(*titres: str, acces: str = "DISPONIBLE SUR TV") -> dict:
    return {"v": 1, "etat": "lu", "bandeaux": [
        {"debut": 4093 + i, "fin": 4096 + i, "titre": t, "acces": acces} for i, t in enumerate(titres)]}


def test_un_mot_affiche_sur_un_bandeau_est_entendu(episode):
    assert sn.noms_jamais_entendus("ubm", GUID, "Pierre Thévenoux") == ["Thévenoux"]
    episode(lu("PIERRE THÉVENOUX - JOUR DE PLUIE"))
    assert sn.noms_jamais_entendus("ubm", GUID, "Pierre Thévenoux") == []


def test_un_bandeau_qui_ne_porte_pas_le_mot_ne_change_rien(episode):
    episode(lu("FIASCORAMA"))
    assert sn.noms_jamais_entendus("ubm", GUID, "Pierre Thévenoux") == ["Thévenoux"]


def test_l_acces_du_bandeau_compte_aussi(episode):
    episode(lu("FIASCORAMA", acces="DISPONIBLE SUR NETFLIX"))
    assert sn.noms_jamais_entendus("ubm", GUID, "Netflix") == []


def test_une_lecture_deformee_de_l_ecran_approche_le_mot(episode):
    episode(lu("PIERRE THEVENOUX"))  # l'OCR perd l'accent : le mot reste proche à 0,70
    assert sn.noms_jamais_entendus("ubm", GUID, "Pierre Thévenoux") == []


@pytest.mark.parametrize("contenu", [
    None,
    {"v": 1, "etat": "sans", "raison": "pas de bandeau"},
    {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau"},
    "pas du json",
    {"v": 9},
])
def test_sans_bandeaux_exploitables_le_signal_est_celui_d_avant(episode, contenu):
    if contenu is not None:
        episode(contenu)
    assert sn.noms_jamais_entendus("ubm", GUID, TITRE) == ["Thévenoux"]
    assert [s.kind for s in rsig.reco_signals({"id": "a", "title": TITRE, "timestamp": "01:08:35", "quote": "q",
                                               "status": "draft"}, EP, [])] == ["name-unheard"]


def test_le_fichier_de_bandeaux_qui_change_change_le_resultat(episode):
    assert sn.noms_jamais_entendus("ubm", GUID, TITRE) == ["Thévenoux"]  # mis en mémoire
    episode(lu("PIERRE THÉVENOUX"))
    assert sn.noms_jamais_entendus("ubm", GUID, TITRE) == []
    episode({"v": 1, "etat": "sans", "raison": "x"})
    assert sn.noms_jamais_entendus("ubm", GUID, TITRE) == ["Thévenoux"]


def test_le_signal_de_la_carte_se_tait_grace_au_bandeau(episode):
    carte = {"id": "a", "title": TITRE, "timestamp": "01:08:35", "quote": "q", "status": "draft"}
    assert [s.kind for s in rsig.reco_signals(carte, EP, [])] == ["name-unheard"]
    episode(lu("PIERRE THÉVENOUX - JOUR DE PLUIE"))
    assert rsig.reco_signals(carte, EP, []) == []


def test_avec_le_vocabulaire_fourni_les_bandeaux_comptent_aussi(episode):
    carte = {"id": "a", "title": TITRE, "timestamp": "01:08:35", "quote": "q", "status": "draft"}
    vocab = sn.vocabulaire(TRANSCRIPTION)
    assert [s.kind for s in rsig.reco_signals(carte, EP, [], vocabulaire=vocab)] == ["name-unheard"]
    episode(lu("PIERRE THÉVENOUX - JOUR DE PLUIE"))
    assert rsig.reco_signals(carte, EP, [], vocabulaire=vocab) == []
