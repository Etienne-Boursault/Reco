"""`sorties_tmdb.py`, revue de BV-4b-2, tour 1 (9/12/2026) : les cas que cette revue a ajoutés à `test_sorties_tmdb.py` (journée tout en échec reprise,
fichier illisible, délai d'un appel et échéance sous la borne de l'étape, règle de 6 h partagée, interrupteur `RECO_BORD_CLICS`). Mêmes aides.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

import enrich_tmdb
import sorties_annoncees
import sorties_tmdb
from _sorties_tmdb_aides import (
    AUJOURDHUI,
    CLE,
    MIDI,
    FausseSession,
    _jour,
    creer_dossiers,
    film_fr,
    lancer,
    lu,
    poser,
    reco,
)


@pytest.fixture
def dossiers(tmp_path):
    return creer_dossiers(tmp_path)


def test_la_regle_de_six_heures_est_celle_des_sorties_annoncees():
    """F2 (revue de BV-4b-2, tour 1, constat 12) : une règle, une fonction ; `sorties_tmdb` ne la recopie plus."""
    assert sorties_tmdb._ouvert is sorties_annoncees._ouvert


@pytest.mark.parametrize("release_dates", [5, True, 1.5])
def test_une_charge_dont_les_dates_ne_se_parcourent_pas_compte_pour_cette_fiche_seule(dossiers, caplog, release_dates):
    """Revue de BV-4b-2, tour 1, constat 5 : `release_dates` vrai mais non itérable levait `TypeError`, non capté, et tout le passage était perdu."""
    poser(dossiers[0], reco("r1", tmdb="11"), reco("r2", tmdb="12"))
    session = FausseSession({"/movie/11/release_dates": {"results": [{"iso_3166_1": "FR", "release_dates": release_dates}]},
                             "/movie/12/release_dates": film_fr(_jour(5))})
    with caplog.at_level(logging.WARNING):
        assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"]) == (2, 1)
    assert [e["id"] for e in sortie["liste"]] == ["r2"]
    assert "r1" in caplog.text and "TypeError" in caplog.text  # F4 : la fiche et la cause se disent


def test_une_journee_tout_en_echec_est_reprise_au_passage_suivant_puis_se_leve(dossiers):
    """Constat 1, lignes 9 et 14 de la table du journal : TMDB en panne le matin, rétabli à midi : la journée n'est pas perdue."""
    poser(dossiers[0], reco("r1", tmdb="11"), reco("r2", tmdb="12"))
    session = FausseSession({"/movie/11/release_dates": 500, "/movie/12/release_dates": 401})
    assert lancer(dossiers, session) == 1
    assert lancer(dossiers, session, maintenant=MIDI + timedelta(hours=3)) == 1  # même jour : on retente, et l'alerte reste posée
    assert len(session.appels) == 4
    session.reponses = {"/movie/11/release_dates": film_fr(_jour(5)), "/movie/12/release_dates": film_fr(_jour(6))}
    assert lancer(dossiers, session, maintenant=MIDI + timedelta(hours=6)) == 0
    sortie = lu(dossiers)
    assert sortie["complet"] is True and (sortie["interroges"], sortie["echecs"]) == (2, 0)
    session.appels.clear()
    assert lancer(dossiers, session, maintenant=MIDI + timedelta(hours=7)) == 0 and session.appels == []  # fait : plus rien avant demain


@pytest.mark.parametrize("complet", ["absent", "oui", 1, None])
def test_un_fichier_du_jour_dont_complet_n_est_pas_vrai_est_repris(dossiers, complet):
    """Ligne 10 de la table : « complet » absent ou qui n'est pas un booléen ne vaut jamais « fait »."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    assert lancer(dossiers, session) == 0
    etat = lu(dossiers)
    if complet == "absent":
        del etat["complet"]
    else:
        etat["complet"] = complet
    dossiers[1].write_text(json.dumps(etat), encoding="utf-8")
    session.appels.clear()
    assert lancer(dossiers, session, maintenant=MIDI + timedelta(hours=1)) == 0
    # La fiche, vérifiée plus tôt ce jour, n'est pas rappelée ; mais le passage a bien eu lieu : il a réécrit « complet ».
    assert lu(dossiers)["complet"] is True


def test_un_fichier_du_jour_tout_en_echec_mais_marque_complet_est_repris(dossiers):
    """Ligne 9, second cas : un fichier écrit avant ce tour (complet vrai, toutes les fiches en échec) n'est pas « fait » non plus."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    dossiers[1].parent.mkdir(parents=True)
    dossiers[1].write_text(json.dumps({"jour": AUJOURDHUI.isoformat(), "interroges": 1, "echecs": 1, "complet": True,
                                       "illisibles": 0, "liste": [], "vus": {}}), encoding="utf-8")
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    assert lancer(dossiers, session) == 0
    assert session.appels == ["/movie/11/release_dates"]


def test_avant_six_heures_un_dernier_passage_tout_en_echec_garde_l_alerte_posee(dossiers, caplog):
    """Ligne 5 : la veille tout en échec, 5 h à Paris : rien n'est appelé, mais ce n'est pas « sain » (code 1, pas 0)."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    session = FausseSession({"/movie/11/release_dates": 500})
    assert lancer(dossiers, session) == 1
    avant = dossiers[1].read_bytes()
    session.appels.clear()
    tot = datetime(2026, 12, 3, 4, 0, tzinfo=UTC)  # 5 h à Paris, le lendemain
    with caplog.at_level(logging.WARNING):
        assert lancer(dossiers, session, maintenant=tot) == 1
    assert session.appels == [] and dossiers[1].read_bytes() == avant
    assert "6 h" in caplog.text  # F4 : la raison se dit


def test_avant_six_heures_un_dernier_passage_sain_rend_0(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"), reco("r2", tmdb="12"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5)), "/movie/12/release_dates": 500})
    assert lancer(dossiers, session) == 0  # une fiche sur deux en échec : sain
    assert lancer(dossiers, session, maintenant=datetime(2026, 12, 3, 4, 0, tzinfo=UTC)) == 0


@pytest.mark.parametrize("heure", [4, 8])  # 5 h et 9 h à Paris
def test_un_fichier_illisible_rend_1_a_toute_heure_et_n_est_pas_leve(dossiers, heure):
    """Ligne 1 : le test d'heure passait avant la lecture, et un fichier illisible rendait 1 puis 0 : l'alerte se levait."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    dossiers[1].parent.mkdir(parents=True)
    dossiers[1].write_text("{pas du json", encoding="utf-8")
    session = FausseSession()
    assert lancer(dossiers, session, maintenant=datetime(2026, 12, 2, heure, 0, tzinfo=UTC)) == 1
    assert session.appels == [] and dossiers[1].read_text(encoding="utf-8") == "{pas du json"


def test_l_echeance_et_le_delai_d_un_appel_tiennent_sous_la_borne_de_l_etape_posee_par_bord_v2_sh():
    """Revue de BV-4b-2, tour 1, constat 2 : 240 s d'échéance + le dernier appel (15 s, deux attentes possibles) ne tenait pas sous 270 s.

    La borne se lit dans le script (jamais recopiée) ; le pire dernier appel dure deux délais (connexion, puis réponse)."""
    script = (Path(__file__).resolve().parents[1] / "deploy" / "venus-v2" / "bord-v2.sh").read_text(encoding="utf-8")
    borne = int(re.search(r"RECO_BORD_SORTIES_BORNE:-(\d+)", script).group(1))
    assert borne == 270
    pire = sorties_tmdb.ECHEANCE_S + 2 * sorties_tmdb.TIMEOUT_APPEL_S + enrich_tmdb.RATE_LIMIT_SLEEP
    assert pire <= borne - 30  # 30 s de marge : l'écriture, le démarrage du conteneur


def test_chaque_appel_porte_le_delai_court_du_passage_et_tmdb_get_garde_le_sien_ailleurs(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    lancer(dossiers, session)
    assert session.delais == [sorties_tmdb.TIMEOUT_APPEL_S] and sorties_tmdb.TIMEOUT_APPEL_S < 15
    session.delais.clear()
    enrich_tmdb._tmdb_get(session, "/movie/11/release_dates", api_key=CLE)  # les autres appelants : 15 s, inchangé
    assert session.delais == [15]


@pytest.mark.parametrize("valeur", [None, "", "0", "oui", "true"])
def test_main_interrupteur_coupe_ne_fait_aucun_appel_rend_0_et_le_dit(monkeypatch, tmp_path, caplog, valeur):
    """Revue de BV-4b-2, tour 1, constat 11 : sans `RECO_BORD_CLICS=1`, le site ne montre pas le bloc `sorties` ; l'étape ne consomme pas
    d'appels TMDB pour rien, rend 0 (l'alerte `bord-sorties` se lève) et le dit au journal."""
    monkeypatch.delenv("RECO_BORD_CLICS", raising=False)
    if valeur is not None:
        monkeypatch.setenv("RECO_BORD_CLICS", valeur)
    monkeypatch.setenv("RECO_BORD_DIR", str(tmp_path / "bord"))
    appels = []
    monkeypatch.setattr(sorties_tmdb, "produire", lambda *a, **k: appels.append(a) or 1)
    with caplog.at_level(logging.INFO):
        assert sorties_tmdb.main(["--source", "source-inexistante"]) == 0
    assert appels == [] and "RECO_BORD_CLICS" in caplog.text and not (tmp_path / "bord").exists()


def test_main_interrupteur_allume_lance_le_passage(monkeypatch, tmp_path):
    monkeypatch.setenv("RECO_BORD_CLICS", "1")
    monkeypatch.setenv("RECO_BORD_DIR", str(tmp_path / "bord"))
    monkeypatch.setattr(sorties_tmdb, "produire", lambda *a, **k: 7)
    assert sorties_tmdb.main(["--source", "source-inexistante"]) == 7
