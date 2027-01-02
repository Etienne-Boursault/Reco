"""Le bloc `reseaux` du résumé, interrupteur `RECO_BORD_CLICS` allumé, et la case YouTube cochée à l'envoi
(BV-4b-1, T5 ; F1, F4, F13, F17). Même monde d'essai que `tests/test_bord_resume.py`, dont les aides sont reprises telles quelles.

`tests/fixtures/bord/resume-chaine-reseaux.json` est écrit par le vrai `construire`, comparé à l'octet (LF), puis passé à
`validerResume` du site par `tests/bord/resumeChaine.test.ts` (`RECO_FIXTURES_ECRIRE=1` la réécrit).
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

import bord_resume
import common
import reseaux_episode
import test_bord_resume as base
from test_bord_resume import (
    ALLUME,
    GUID,
    RACINE,
    SOURCE,
    TITRE_RECO,
    _json,
    _remises,
    faire,
    octets,
)

monde = base.monde  # les fixtures du monde d'essai, reprises telles quelles
monde_clics = base.monde_clics


@pytest.fixture(autouse=True)
def publies_d_essai(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """`reseaux_publies.json` du monde d'essai (absent par défaut), jamais celui du dépôt."""
    chemin = tmp_path / "data" / "reseaux_publies.json"
    monkeypatch.setattr(reseaux_episode, "PUBLIES", chemin)
    return chemin

# --- Le bloc « reseaux » et la case YouTube cochée à l'envoi -------------------------------------

FIXTURE_RESEAUX = RACINE / "fixtures" / "bord" / "resume-chaine-reseaux.json"
ID_YOUTUBE_12 = "076c15435a3f9939"  # sha256("youtube-fait\0yt-ep12")[:16], en dur (F6)
YOUTUBE_12 = {"id": ID_YOUTUBE_12, "type": "youtube-fait", "cible": GUID}
YOUTUBE_11 = {"id": "5c5076125462cb62", "type": "youtube-fait", "cible": "yt-ep11"}


def _publies(monde: SimpleNamespace, *guids: str) -> None:
    _json(monde.tmp / "output" / "publication" / "deja-publies.json", {"v": 1, "source": SOURCE, "jusqua": 0, "guids": list(guids)})


def _reseaux_json(monde: SimpleNamespace) -> Path:
    return monde.tmp / "output" / "bord" / "reseaux.json"


def test_coupe_ou_autre_que_1_reseaux_reste_a_null_meme_avec_un_episode_publie(monde_clics: SimpleNamespace) -> None:
    _publies(monde_clics, GUID)
    for env in ({}, {"RECO_BORD_CLICS": "0"}, {"RECO_BORD_CLICS": "true"}):
        assert faire(monde_clics, env={"RECO_MODELE_EXTRACTION": "claude-x", **env})["reseaux"] is None


def test_allume_le_bloc_reseaux_montre_l_episode_publie_au_registre_du_publieur(monde_clics: SimpleNamespace) -> None:
    assert faire(monde_clics, env=ALLUME)["reseaux"] == {"episodes": []}  # rien publié : une liste vide, pas `null`
    _publies(monde_clics, GUID)
    e = faire(monde_clics, env=ALLUME)["reseaux"]["episodes"]
    assert [x["guid"] for x in e] == [GUID] and e[0]["titre"] == "S6-E12 Un épisode 😀"
    assert e[0]["youtube"]["etat"] == "a-faire" and e[0]["instagram"]["etat"] == "pas-enregistre"


def test_un_registre_du_publieur_illisible_met_reseaux_a_null_et_les_clics_youtube_attendent(monde_clics: SimpleNamespace) -> None:
    (monde_clics.tmp / "output" / "publication").mkdir(parents=True)
    (monde_clics.tmp / "output" / "publication" / "deja-publies.json").write_text("{pas du json", encoding="utf-8")
    _remises(monde_clics, YOUTUBE_12)
    r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert r["reseaux"] is None and r["actions"] == {"liste": [], "total": 0}
    assert not _reseaux_json(monde_clics).exists()


def test_un_bloc_reseaux_a_null_n_ajoute_pas_un_second_avertissement_pour_les_cases(
        monde_clics: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    """P88 : la panne est déjà dite pour `reseaux` ; chercher à cocher une case dans un bloc absent ferait lever (et dire) `cases des réseaux`."""
    (monde_clics.tmp / "output" / "publication").mkdir(parents=True)
    (monde_clics.tmp / "output" / "publication" / "deja-publies.json").write_text("{pas du json", encoding="utf-8")
    _remises(monde_clics, YOUTUBE_12)
    with caplog.at_level(logging.WARNING):
        faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert not any("cases des réseaux" in m for m in caplog.messages)


def test_a_l_envoi_le_clic_coche_la_case_le_bloc_dit_fait_et_le_rapport_dit_appliquee(monde_clics: SimpleNamespace) -> None:
    _publies(monde_clics, GUID)
    _remises(monde_clics, YOUTUBE_12)
    r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert json.loads(_reseaux_json(monde_clics).read_text(encoding="utf-8")) == {GUID: {"youtube": "2026-12-08T12:00:00+00:00"}}
    assert r["reseaux"]["episodes"][0]["youtube"] == {"etat": "fait", "lien": None, "date": "2026-12-08T12:00:00+00:00"}
    assert r["reseaux"]["episodes"][0]["commentaire"] is None
    assert r["actions"] == {"liste": [{"id": ID_YOUTUBE_12, "etat": "appliquee", "raison": None, "pr": None}], "total": 1}


def test_sans_appliquer_le_resume_n_ecrit_rien_et_ne_rapporte_pas_un_clic_qu_il_n_a_pas_applique(monde_clics: SimpleNamespace) -> None:
    # La commande d'affichage (`bord_resume.main`) construit sans appliquer : « appliquée » serait faux, et aucun fichier ne bouge.
    _publies(monde_clics, GUID)
    _remises(monde_clics, YOUTUBE_12)
    r = faire(monde_clics, env=ALLUME)
    assert not _reseaux_json(monde_clics).exists()
    assert r["reseaux"]["episodes"][0]["youtube"]["etat"] == "a-faire" and r["actions"] == {"liste": [], "total": 0}


def test_un_clic_pour_un_episode_plus_a_l_affiche_est_refuse_sans_rien_ecrire(monde_clics: SimpleNamespace) -> None:
    _publies(monde_clics, GUID)
    _remises(monde_clics, YOUTUBE_11)
    r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert r["actions"]["liste"] == [{"id": YOUTUBE_11["id"], "etat": "refusee", "raison": "épisode plus à l'affiche", "pr": None}]
    assert not _reseaux_json(monde_clics).exists()


def test_un_episode_deja_coche_est_rapporte_appliquee_sans_reecrire_la_date(monde_clics: SimpleNamespace) -> None:
    _publies(monde_clics, GUID)
    _json(_reseaux_json(monde_clics), {GUID: {"youtube": "2026-12-01T08:00:00+00:00"}})
    avant = _reseaux_json(monde_clics).read_bytes()
    _remises(monde_clics, YOUTUBE_12)
    r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert _reseaux_json(monde_clics).read_bytes() == avant
    assert r["reseaux"]["episodes"][0]["youtube"]["date"] == "2026-12-01T08:00:00+00:00"
    assert [a["etat"] for a in r["actions"]["liste"]] == ["appliquee"]


def test_un_reseaux_json_illisible_met_le_bloc_a_null_n_est_pas_ecrase_et_le_clic_attend(monde_clics: SimpleNamespace) -> None:
    _publies(monde_clics, GUID)
    _reseaux_json(monde_clics).parent.mkdir(parents=True)
    _reseaux_json(monde_clics).write_text("{pas du json", encoding="utf-8")
    _remises(monde_clics, YOUTUBE_12)
    r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert r["reseaux"] is None and r["actions"] == {"liste": [], "total": 0}
    assert _reseaux_json(monde_clics).read_text(encoding="utf-8") == "{pas du json"


def test_une_case_qui_ne_s_ecrit_pas_laisse_le_clic_sans_rapport_et_le_bloc_a_faire(monde_clics: SimpleNamespace,
                                                                                    monkeypatch: pytest.MonkeyPatch) -> None:
    # Le rapport « appliquée » ne part jamais avant l'écriture : une panne d'écriture rend l'issue « attendre » (F17, F4).
    _publies(monde_clics, GUID)
    _remises(monde_clics, YOUTUBE_12)

    def panne(*_a: Any, **_k: Any) -> None:
        raise OSError("disque plein")
    monkeypatch.setattr(common, "atomic_write_text", panne)
    r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert r["reseaux"]["episodes"][0]["youtube"]["etat"] == "a-faire" and r["actions"] == {"liste": [], "total": 0}


def test_un_bloc_reseaux_qui_leve_part_a_null_et_les_autres_blocs_aussi(monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch,
                                                                         caplog: pytest.LogCaptureFixture) -> None:
    def casse(*_a: Any, **_k: Any) -> Any:
        raise RuntimeError("défaut")
    monkeypatch.setattr(bord_resume.bord_reseaux, "construire_bloc", casse)
    with caplog.at_level(logging.WARNING):
        r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert r["reseaux"] is None and r["passages"] is not None and "réseaux" in caplog.text


def test_la_fixture_des_reseaux_est_ce_que_le_vrai_code_ecrit_en_octets_lf(monde_clics: SimpleNamespace, publies_d_essai: Path) -> None:
    # Deux épisodes publiés : le plus récent à faire (avec son commentaire), l'autre coché ; un clic remis, non appliqué (affichage).
    # Les posts : adresses, comptes et dates que le site relit, et une valeur refusée (adresse, date), ramenée à `null`.
    _json(publies_d_essai, {GUID: {"date": "2026-12-11", "instagram": "https://www.instagram.com/unebonnere.co/p/abc/",
                                   "threads": "https://www.threads.com/@unebonnere.co/post/a b", "titres": 0},
                            "yt-ep11": {"date": "hier", "threads": "https://www.threads.com/@unebonnere.co/post/abc", "oeuvres": 5}})
    _json(monde_clics.tmp / "episodes" / SOURCE / "yt-ep11.json", {"guid": "yt-ep11", "date": "2026-12-01", "title": "S6-E11 Avant"})
    _publies(monde_clics, GUID, "yt-ep11")
    _json(monde_clics.tmp / "recos" / SOURCE / "0006.json", {"id": "ubm-0006", "title": TITRE_RECO, "status": "validated",
                                                              "kind": "reco", "episodeGuid": GUID, "types": ["film"]})
    _json(_reseaux_json(monde_clics), {"yt-ep11": {"youtube": "2026-12-03T08:00:00+00:00"}})
    _remises(monde_clics, YOUTUBE_11)
    attendu = octets(faire(monde_clics, env=ALLUME))
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE_RESEAUX.write_bytes(attendu)
    assert b"\r" not in attendu and FIXTURE_RESEAUX.read_bytes() == attendu


def test_une_application_des_cases_qui_leve_laisse_le_clic_sans_rapport_et_garde_le_bloc(
        monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    # Un défaut inattendu de l'application ne fait pas croire « appliquée » : le clic attend le passage suivant (F4, F17).
    _publies(monde_clics, GUID)
    _remises(monde_clics, YOUTUBE_12)

    def casse(*_a: Any, **_k: Any) -> Any:
        raise RuntimeError("défaut")
    monkeypatch.setattr(bord_resume.bord_reseaux, "appliquer", casse)
    with caplog.at_level(logging.WARNING):
        r = faire(monde_clics, env=ALLUME, appliquer_cases=True)
    assert r["reseaux"]["episodes"][0]["youtube"]["etat"] == "a-faire" and r["actions"] == {"liste": [], "total": 0}
    assert "cases des réseaux" in caplog.text and not _reseaux_json(monde_clics).exists()
