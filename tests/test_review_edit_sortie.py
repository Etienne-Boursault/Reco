"""Tests de la saisie de la date de sortie annoncée (R4 B, 27/11/2026 ; R4a-T1, 7/12/2026).

Adaptés de ceux de la V1 : plus de git (la V2 ne le touche jamais), donc plus de cas « fichier
suivi ». À la place, « Q1 A » (7/12/2026) : le champ est offert même sur une carte déjà en
ligne ; et les trois interrupteurs d'O2-7 (`RECO_LIENS_REGLES`, `RECO_OEUVRE_RELECTURE`,
`RECO_RATTACHEMENT`) : un seul coupé, ou autre chose que `1` exact, masque le champ et fait
refuser une valeur postée. Le branchement dans `apply_edit` et le formulaire (leurs cas de la
V1 : `apply_edit`, `render_edit_form`, la route) vient avec R4a-T4. L'horloge est injectée.
"""
from __future__ import annotations

import logging
from datetime import UTC, datetime

import pytest

from review_edit_sortie import appliquer_sortie, champ_sortie

MAINTENANT = datetime(2026, 11, 27, 12, 0, tzinfo=UTC)
INTERRUPTEURS = ("RECO_LIENS_REGLES", "RECO_OEUVRE_RELECTURE", "RECO_RATTACHEMENT")


def _reco(**champs) -> dict:
    reco = {"id": "r1", "episodeGuid": "ep-1", "title": "Old", "types": ["album"],
            "sourceId": "src", "status": "draft"}
    reco.update(champs)
    return reco


@pytest.fixture(autouse=True)
def _interrupteurs_poses(monkeypatch):
    """Les trois interrupteurs à `1` (le conftest les retire) ; un test en coupe un."""
    for nom in INTERRUPTEURS:
        monkeypatch.setenv(nom, "1")


# ---- appliquer_sortie ------------------------------------------------------
def test_pose_la_date_et_l_annee():
    reco = _reco()
    msg = appliquer_sortie(reco, {"releaseDate": ["2026-12-04"]}, MAINTENANT)
    assert msg is None
    assert reco["releaseDate"] == "2026-12-04"
    assert reco["year"] == 2026


def test_ne_touche_pas_a_year_existant():
    reco = _reco(year=2025)
    appliquer_sortie(reco, {"releaseDate": ["2026-12-04"]}, MAINTENANT)
    assert reco["year"] == 2025


def test_champ_absent_ne_change_rien():
    reco = _reco()
    assert appliquer_sortie(reco, {}, MAINTENANT) is None
    assert "releaseDate" not in reco


def test_champ_vide_retire_la_date():
    reco = _reco(releaseDate="2026-12-04")
    assert appliquer_sortie(reco, {"releaseDate": ["  "]}, MAINTENANT) is None
    assert "releaseDate" not in reco


def test_champ_vide_sans_date_ne_fait_rien():
    assert appliquer_sortie(_reco(), {"releaseDate": [""]}, MAINTENANT) is None


@pytest.mark.parametrize("valeur, attendu", [
    ("2026-02-30", "date ignorée : 2026-02-30 n'existe pas dans le calendrier"),
    ("demain", "date ignorée : format attendu : AAAA-MM-JJ"),
    ("2030-01-01", "date ignorée : 2030-01-01 est à plus de 3 ans"),
])
def test_date_invalide_est_ignoree_avec_un_message(valeur, attendu):
    reco = _reco()
    assert appliquer_sortie(reco, {"releaseDate": [valeur]}, MAINTENANT) == attendu
    assert "releaseDate" not in reco
    assert "year" not in reco


def test_date_invalide_garde_l_ancienne_date():
    reco = _reco(releaseDate="2026-12-04")
    appliquer_sortie(reco, {"releaseDate": ["nawak"]}, MAINTENANT)
    assert reco["releaseDate"] == "2026-12-04"


def test_type_hors_v1_refuse():
    reco = _reco(types=["film"])
    msg = appliquer_sortie(reco, {"releaseDate": ["2026-12-04"]}, MAINTENANT)
    assert msg.startswith("date ignorée : ")
    assert "album" in msg and "film" not in msg
    assert "releaseDate" not in reco


def test_l_horloge_injectee_fixe_l_horizon():
    reco = _reco()
    tard = datetime(2029, 1, 1, tzinfo=UTC)
    assert appliquer_sortie(reco, {"releaseDate": ["2030-01-01"]}, tard) is None
    assert reco["releaseDate"] == "2030-01-01"


# ---- Q1 A : la carte déjà en ligne ------------------------------------------
def test_une_carte_en_ligne_recoit_une_date():
    # V1 : un fichier suivi par git refusait la date (« après publication : PR de contenu »).
    # V2 : plus de git ; la date de la carte en ligne passe par l'œuvre (R4a-T3 et T4).
    reco = _reco(status="published")
    assert appliquer_sortie(reco, {"releaseDate": ["2026-12-04"]}, MAINTENANT) is None
    assert reco["releaseDate"] == "2026-12-04"


def test_une_carte_en_ligne_offre_le_champ():
    out = champ_sortie(_reco(status="published", releaseDate="2026-12-04"))
    assert 'name="releaseDate"' in out
    assert 'value="2026-12-04"' in out
    assert "après publication" not in out


# ---- champ_sortie ------------------------------------------------------------
def test_champ_present_pour_un_album():
    out = champ_sortie({"types": ["album"]})
    assert 'name="releaseDate"' in out
    assert "album" in out and "livre" in out and "jeu" in out  # il dit ce qu'il sert


def test_champ_prerempli_et_echappe():
    out = champ_sortie({"types": ["album"], "releaseDate": '"><script>'})
    assert "<script>" not in out
    assert "&quot;&gt;&lt;script&gt;" in out


def test_champ_absent_pour_un_type_hors_v1():
    assert champ_sortie({"types": ["film"]}) == ""


# ---- les trois interrupteurs --------------------------------------------------
@pytest.mark.parametrize("coupe", INTERRUPTEURS)
def test_un_interrupteur_coupe_masque_le_champ(monkeypatch, coupe):
    monkeypatch.delenv(coupe)
    assert champ_sortie({"types": ["album"]}) == ""


@pytest.mark.parametrize("coupe", INTERRUPTEURS)
def test_un_interrupteur_coupe_fait_refuser_la_valeur_postee(monkeypatch, caplog, coupe):
    monkeypatch.delenv(coupe)
    reco = _reco(releaseDate="2026-12-04", year=2026)
    avant = dict(reco)
    with caplog.at_level(logging.WARNING):
        msg = appliquer_sortie(reco, {"releaseDate": ["2027-01-15"]}, MAINTENANT)
    assert msg == f"date ignorée : réglage coupé ({coupe} doit valoir 1)"
    assert reco == avant  # ni la nouvelle date, ni l'année
    assert coupe in caplog.text  # F4 : le refus est journalisé


def test_un_interrupteur_coupe_refuse_aussi_un_champ_vide(monkeypatch):
    # Un champ vide retirerait la date : refusé de même, la date n'est pas touchée.
    monkeypatch.delenv("RECO_RATTACHEMENT")
    reco = _reco(releaseDate="2026-12-04")
    assert appliquer_sortie(reco, {"releaseDate": [""]}, MAINTENANT).startswith("date ignorée : réglage coupé")
    assert reco["releaseDate"] == "2026-12-04"


def test_le_message_nomme_tous_les_interrupteurs_coupes(monkeypatch):
    monkeypatch.delenv("RECO_LIENS_REGLES")
    monkeypatch.delenv("RECO_RATTACHEMENT")
    msg = appliquer_sortie(_reco(), {"releaseDate": ["2026-12-04"]}, MAINTENANT)
    assert "RECO_LIENS_REGLES" in msg and "RECO_RATTACHEMENT" in msg
    assert "RECO_OEUVRE_RELECTURE" not in msg


def test_un_interrupteur_coupe_sans_valeur_postee_ne_dit_rien(monkeypatch):
    monkeypatch.delenv("RECO_LIENS_REGLES")
    assert appliquer_sortie(_reco(), {}, MAINTENANT) is None


@pytest.mark.parametrize("coupe", INTERRUPTEURS)
@pytest.mark.parametrize("valeur", ["true", "0", "", "2", "on", " 1"])
def test_seule_la_valeur_1_exacte_active(monkeypatch, coupe, valeur):
    monkeypatch.setenv(coupe, valeur)
    assert champ_sortie({"types": ["album"]}) == ""
    reco = _reco()
    assert appliquer_sortie(reco, {"releaseDate": ["2026-12-04"]}, MAINTENANT).startswith("date ignorée : réglage coupé")
    assert "releaseDate" not in reco


def test_un_type_non_servi_fait_retirer_la_date_interrupteurs_ouverts_sans_toucher_l_annee():
    # Tour 2 de revue de R4a (RV2-1, 7/12) : le retrait de la V1 est rétabli (les types sont ceux de l'œuvre).
    reco = _reco(types=["film"], releaseDate="2026-12-04", year=2026)
    assert appliquer_sortie(reco, {}, MAINTENANT, ["album"]) == "date de sortie retirée : type non servi"
    assert "releaseDate" not in reco and reco["year"] == 2026


def test_le_champ_pre_rempli_d_un_type_non_servi_ne_declenche_pas_date_ignoree():
    # RV2-1 : le formulaire poste la date pré-remplie en même temps que le nouveau type ; le retrait passe avant le refus.
    reco = _reco(types=["film"], releaseDate="2026-12-04")
    assert appliquer_sortie(reco, {"releaseDate": ["2026-12-04"]}, MAINTENANT, ["album"]) == "date de sortie retirée : type non servi"
    assert "releaseDate" not in reco


@pytest.mark.parametrize("types_avant, types_apres", [
    (["film"], ["film"]),             # une coquille corrigée sur la carte « film » : aucun type ne change
    (["film", "serie"], ["film"]),    # le type retiré n'était pas servi non plus
    (["album"], ["album", "film"]),   # un type servi reste
    (["album"], ["livre"]),           # un type servi en remplace un autre
    (None, ["film"]),                 # types d'avant inconnus : rien ne se retire
])
def test_une_edition_qui_ne_fait_pas_perdre_son_dernier_type_servi_garde_la_date(types_avant, types_apres):
    # D1 (dernier tour, 7/12) : une œuvre [album, film] ne perd pas sa date pour une coquille sur sa carte « film ».
    reco = _reco(types=types_apres, releaseDate="2026-12-04", year=2026)
    avant = dict(reco)
    message = appliquer_sortie(reco, {}, MAINTENANT, types_avant)
    assert message is None and reco == avant


@pytest.mark.parametrize("coupe", INTERRUPTEURS)
def test_un_type_non_servi_n_est_pas_touche_interrupteur_coupe(monkeypatch, coupe):
    # RV2-1 : interrupteur coupé, ni retrait ni message, que le champ soit posté ou non.
    monkeypatch.setenv(coupe, "0")
    for data in ({}, {"releaseDate": ["2026-12-04"]}):
        reco = _reco(types=["film"], releaseDate="2026-12-04")
        message = appliquer_sortie(reco, data, MAINTENANT, ["album"])
        assert reco["releaseDate"] == "2026-12-04"
        assert message is None or message.startswith("date ignorée : réglage coupé")
        assert (message is None) == (not data)


# ---- tour 1 de revue, PR #227 de la V1 : l'année déduite de la date, et le type qui n'est plus servi ----
def test_l_annee_deduite_suit_la_date_quand_elle_change():
    reco = _reco()
    appliquer_sortie(reco, {"releaseDate": ["2026-12-04"]}, MAINTENANT)
    assert reco["year"] == 2026
    appliquer_sortie(reco, {"releaseDate": ["2027-01-15"]}, MAINTENANT)
    assert reco["releaseDate"] == "2027-01-15" and reco["year"] == 2027


def test_une_annee_qui_ne_venait_pas_de_la_date_n_est_jamais_touchee():
    reco = _reco(releaseDate="2026-12-04", year=1999)
    appliquer_sortie(reco, {"releaseDate": ["2027-01-15"]}, MAINTENANT)
    assert reco["year"] == 1999


def test_une_annee_posee_avant_la_date_reste_quand_la_date_est_retiree():
    reco = _reco(releaseDate="2026-12-04", year=2026)
    assert appliquer_sortie(reco, {"releaseDate": [""]}, MAINTENANT) is None
    assert "releaseDate" not in reco and reco["year"] == 2026


def test_une_annee_etrangere_reste_quand_la_date_disparait():
    reco = _reco(releaseDate="2026-12-04", year=1999)
    appliquer_sortie(reco, {"releaseDate": [""]}, MAINTENANT)
    assert "releaseDate" not in reco and reco["year"] == 1999


def test_un_type_non_servi_sans_date_ne_dit_rien():
    assert appliquer_sortie(_reco(types=["film"]), {}, MAINTENANT) is None
