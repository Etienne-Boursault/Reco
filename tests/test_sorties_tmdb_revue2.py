"""`sorties_tmdb.py`, revue de BV-4b-2, tour 2 (9/12/2026) : les cas que ce tour a ajoutés (constats 1, 2, 6 et 10). Mêmes aides que `test_sorties_tmdb.py`.

Constat 1 : une entrée malformée de `vus` ou un `externalIds` qui n'est pas un objet faisaient planter tout le passage, à chaque passage.
Constat 2 : une fiche toujours en 404 passait pour « TMDB en panne » (`panne`, table d'états du journal).
Constat 6 : une exception imprévue sort par le code 4, sans le message de l'exception (il peut citer la clé).
Constat 10 : `sorties.json` s'écrit aussi en cours de passage, toutes les 25 fiches.
"""
from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta

import pytest
import requests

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


def _etat(dossiers, etat: dict) -> None:
    dossiers[1].parent.mkdir(parents=True, exist_ok=True)
    dossiers[1].write_text(json.dumps(etat), encoding="utf-8")


# --- Constat 1 : l'entrée malformée est écartée, dite et revérifiée -----------------------------------------------------------

@pytest.mark.parametrize("valeur", ["2026-11-01", ["2026-11-01"], 3, None, True])
def test_une_valeur_de_vus_qui_n_est_pas_un_objet_est_ecartee_dite_et_la_fiche_revue(dossiers, caplog, valeur):
    poser(dossiers[0], reco("r1", tmdb="11"), reco("r2", tmdb="12"))
    vieux = {"date": None, "detail": None, "mondiale": "2020-01-01", "verifie": "2026-11-01"}  # film sorti il y a plus d'un an : plus interrogé
    _etat(dossiers, {"jour": "2026-12-01", "vus": {"r1": valeur, "r2": vieux}})
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    with caplog.at_level(logging.WARNING):
        assert lancer(dossiers, session) == 0
    assert session.appels == ["/movie/11/release_dates"]  # r1 revue, r2 gardée telle quelle
    sortie = lu(dossiers)
    assert [e["id"] for e in sortie["liste"]] == ["r1"] and sortie["vus"]["r2"] == vieux
    assert "1 entrée" in caplog.text  # F4 : l'écart se dit, avec son nombre


@pytest.mark.parametrize("ext", ["x", ["tmdb"], 3, "", []])
def test_une_reco_dont_external_ids_n_est_pas_un_objet_est_ecartee_comptee_et_dite(dossiers, caplog, ext):
    poser(dossiers[0], {**reco("r1"), "externalIds": ext}, reco("r2", tmdb="12"))
    session = FausseSession({"/movie/12/release_dates": film_fr(_jour(5))})
    with caplog.at_level(logging.ERROR):
        assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert sortie["illisibles"] == 1 and [e["id"] for e in sortie["liste"]] == ["r2"]
    assert "r1.json" in caplog.text and "externalIds" in caplog.text


def test_external_ids_absent_ou_null_et_une_reco_non_validee_ne_comptent_pas_comme_illisibles(dossiers):
    poser(dossiers[0], {**reco("r1"), "externalIds": None}, reco("r2"), {**reco("r3", statut="draft"), "externalIds": "x"})
    assert lancer(dossiers, FausseSession()) == 0
    assert lu(dossiers)["illisibles"] == 0


# --- Constat 2 : un échec de fiche n'est pas une panne ------------------------------------------------------------------------

@pytest.mark.parametrize(("genre", "chemin"), [("movie", "/movie/11/release_dates"), ("tv", "/tv/11")])
def test_une_fiche_toujours_en_404_ne_passe_pas_pour_une_panne_de_tmdb(dossiers, genre, chemin):
    poser(dossiers[0], reco("r1", tmdb="11", genre=genre))
    session = FausseSession({chemin: 404})
    assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"], sortie["complet"], sortie["panne"]) == (1, 1, True, False)
    assert sortie["vus"]["r1"]["verifie"] == AUJOURDHUI.isoformat()  # marquée : elle ne repasse pas en tête chaque jour
    session.appels.clear()
    assert lancer(dossiers, session, maintenant=MIDI + timedelta(hours=1)) == 0 and session.appels == []  # journée faite


def test_une_fiche_en_404_garde_sa_derniere_valeur_connue_et_recoit_verifie(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11", genre="tv"))
    connu = {"date": _jour(5), "detail": "saison 2", "mondiale": None, "verifie": "2026-11-20"}
    _etat(dossiers, {"jour": "2026-12-01", "vus": {"r1": connu}})
    assert lancer(dossiers, FausseSession({"/tv/11": 404})) == 0
    sortie = lu(dossiers)
    assert sortie["vus"]["r1"] == {**connu, "verifie": AUJOURDHUI.isoformat()}
    assert [(e["id"], e["detail"]) for e in sortie["liste"]] == [("r1", "saison 2")]


@pytest.mark.parametrize("reponse", [503, 500, 401, 429, requests.ConnectionError("x"), requests.Timeout("x")])
def test_une_panne_generale_de_tmdb_rend_1_ne_marque_rien_et_la_journee_est_reprise(dossiers, reponse):
    poser(dossiers[0], reco("r1", tmdb="11"))
    session = FausseSession({"/movie/11/release_dates": reponse})
    assert lancer(dossiers, session) == 1
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"], sortie["complet"], sortie["panne"]) == (1, 1, False, True)
    assert "r1" not in sortie["vus"]  # rien de marqué : la fiche repart au passage suivant
    session.reponses = {"/movie/11/release_dates": film_fr(_jour(5))}
    assert lancer(dossiers, session, maintenant=MIDI + timedelta(hours=1)) == 0
    sortie = lu(dossiers)
    assert (sortie["complet"], sortie["panne"], sortie["echecs"]) == (True, False, 0)


def test_une_fiche_en_404_et_une_fiche_en_503_ne_font_pas_une_panne_generale(dossiers):
    """Table du journal, ligne 13 : une réponse de TMDB (même un 404) prouve qu'il répond ; ce n'est pas « tout en panne »."""
    poser(dossiers[0], reco("r1", tmdb="11"), reco("r2", tmdb="12"))
    session = FausseSession({"/movie/11/release_dates": 404, "/movie/12/release_dates": 503})
    assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"], sortie["complet"], sortie["panne"]) == (2, 2, True, False)
    assert set(sortie["vus"]) == {"r1"}  # la fiche en 404 est marquée, celle en 503 repart demain


@pytest.mark.parametrize("charge", [{"results": "x"}, [], "texte"])
def test_une_reponse_malformee_est_un_echec_de_fiche_pas_une_panne(dossiers, charge):
    poser(dossiers[0], reco("r1", tmdb="11"))
    assert lancer(dossiers, FausseSession({"/movie/11/release_dates": charge})) == 0
    sortie = lu(dossiers)
    assert (sortie["echecs"], sortie["panne"], sortie["complet"]) == (1, False, True)
    assert sortie["vus"]["r1"]["verifie"] == AUJOURDHUI.isoformat()


def test_avant_six_heures_seule_une_panne_garde_l_alerte_posee(dossiers):
    """Ligne 5 de la table : un dernier passage avec une fiche en 404 est sain (0) ; avec `panne` vraie, non (1)."""
    tot = datetime(2026, 12, 3, 2, 0, tzinfo=UTC)  # 3 h à Paris, le lendemain
    etat = {"jour": AUJOURDHUI.isoformat(), "interroges": 1, "echecs": 1, "complet": True, "illisibles": 0, "liste": [], "vus": {}}
    _etat(dossiers, {**etat, "panne": False})
    assert lancer(dossiers, FausseSession(), maintenant=tot) == 0
    _etat(dossiers, {**etat, "complet": False, "panne": True})
    assert lancer(dossiers, FausseSession(), maintenant=tot) == 1


def test_un_fichier_du_jour_dont_panne_vaut_vrai_est_repris_meme_complet(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    _etat(dossiers, {"jour": AUJOURDHUI.isoformat(), "interroges": 1, "echecs": 1, "complet": True, "panne": True, "liste": [], "vus": {}})
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    assert lancer(dossiers, session) == 0 and session.appels == ["/movie/11/release_dates"]


@pytest.mark.parametrize(("premiere", "code", "panne"), [(503, 1, True), (404, 0, False)])
def test_une_coupure_par_l_echeance_dit_panne_seulement_si_toutes_les_fiches_appelees_sont_en_panne(dossiers, premiere, code, panne):
    poser(dossiers[0], *(reco(f"r{n}", tmdb=str(10 + n)) for n in range(3)))
    session = FausseSession({"/movie/10/release_dates": premiere})
    horloge = iter([0, 0, 1000, 1000])  # le début, le premier appel, puis l'échéance dépassée
    assert lancer(dossiers, session, horloge=lambda: next(horloge)) == code
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"], sortie["complet"], sortie["panne"]) == (3, 3, False, panne)


# --- Constat 10 : l'écriture en cours de passage ------------------------------------------------------------------------------

class Coupure(BaseException):
    """La borne de l'étape qui tue le conteneur : rien n'est attrapé en route."""


def _coupe_au(n: int):
    vus = []

    def pause(_s: float) -> None:
        vus.append(1)
        if len(vus) == n:
            raise Coupure
    return pause


def _fiches(dossiers, nombre: int):
    ids = [f"r{n:02d}" for n in range(nombre)]
    poser(dossiers[0], *(reco(i, tmdb=str(100 + n)) for n, i in enumerate(ids)))
    return FausseSession({f"/movie/{100 + n}/release_dates": film_fr(_jour(5)) for n in range(nombre)}), ids


def test_une_coupure_apres_30_fiches_laisse_un_fichier_avec_les_25_premieres_et_le_passage_suivant_reprend_le_reste(dossiers):
    session, ids = _fiches(dossiers, 30)
    with pytest.raises(Coupure):
        lancer(dossiers, session, pause=_coupe_au(30))
    sortie = lu(dossiers)
    assert sorted(sortie["vus"]) == ids[:25]
    assert {v["verifie"] for v in sortie["vus"].values()} == {AUJOURDHUI.isoformat()}
    assert (sortie["interroges"], sortie["echecs"], sortie["complet"]) == (30, 5, False)  # les 5 restantes : « non vérifiées »
    assert [e["id"] for e in sortie["liste"]] == ids[:25]
    session.appels.clear()
    assert lancer(dossiers, session, maintenant=MIDI + timedelta(hours=1)) == 0
    assert len(session.appels) == 5 and lu(dossiers)["complet"] is True  # seules les 5 fiches non vérifiées sont rappelées


def test_une_coupure_apres_25_fiches_garde_les_25_la_ecriture_precede_la_pause(dossiers):
    session, ids = _fiches(dossiers, 30)
    with pytest.raises(Coupure):
        lancer(dossiers, session, pause=_coupe_au(25))
    assert sorted(lu(dossiers)["vus"]) == ids[:25]


def test_une_coupure_apres_24_fiches_ne_laisse_aucun_fichier_ecrit(dossiers):
    session, _ids = _fiches(dossiers, 30)
    with pytest.raises(Coupure):
        lancer(dossiers, session, pause=_coupe_au(24))
    assert not dossiers[1].exists()


def test_vingt_cinq_fiches_exactement_s_ecrivent_une_fois_et_completes(dossiers):
    session, ids = _fiches(dossiers, 25)
    assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"], sortie["complet"]) == (25, 0, True) and sorted(sortie["vus"]) == ids


def test_l_ecriture_en_cours_de_passage_dit_panne_quand_toutes_les_fiches_vues_sont_en_panne(dossiers):
    session, _ids = _fiches(dossiers, 30)
    session.reponses = {chemin: 503 for chemin in session.reponses}
    with pytest.raises(Coupure):
        lancer(dossiers, session, pause=_coupe_au(26))
    sortie = lu(dossiers)
    assert (sortie["panne"], sortie["complet"], sortie["vus"]) == (True, False, {})


# --- Constat 6 : un plantage imprévu sort par le code 4 -----------------------------------------------------------------------

@pytest.fixture
def allume(monkeypatch, tmp_path):
    monkeypatch.setenv("RECO_BORD_CLICS", "1")
    monkeypatch.setenv("RECO_BORD_DIR", str(tmp_path / "bord"))


def test_main_un_plantage_imprevu_rend_4_le_dit_et_ne_cite_ni_le_message_ni_la_cle(allume, monkeypatch, caplog):
    def casse(*_a, **_k):
        raise RuntimeError(f"https://api.example.org/3/movie/1?api_key={CLE}")
    monkeypatch.setattr(sorties_tmdb, "produire", casse)
    with caplog.at_level(logging.ERROR):
        assert sorties_tmdb.main(["--source", "source-inexistante"]) == 4
    assert "plantage" in caplog.text and "RuntimeError" in caplog.text and "test_sorties_tmdb_revue2.py" in caplog.text  # le type et l'endroit
    assert CLE not in caplog.text and "api_key" not in caplog.text and "example.org" not in caplog.text  # jamais le message


def test_main_une_erreur_de_disque_rend_4_et_dit_la_cause_du_systeme(allume, monkeypatch, caplog):
    def plein(*_a, **_k):
        raise OSError(28, "No space left on device", "/chemin/de/l-hote")
    monkeypatch.setattr(sorties_tmdb, "produire", plein)
    with caplog.at_level(logging.ERROR):
        assert sorties_tmdb.main(["--source", "source-inexistante"]) == 4
    assert "OSError" in caplog.text and "No space left on device" in caplog.text and "/chemin/de/l-hote" not in caplog.text


@pytest.mark.parametrize("exception", [KeyboardInterrupt, SystemExit(2)])
def test_main_ne_capte_ni_l_interruption_ni_la_sortie_demandee(allume, monkeypatch, exception):
    def sort(*_a, **_k):
        raise exception
    monkeypatch.setattr(sorties_tmdb, "produire", sort)
    with pytest.raises((KeyboardInterrupt, SystemExit)):
        sorties_tmdb.main(["--source", "source-inexistante"])


def test_main_un_passage_sans_plantage_rend_son_code_inchange(allume, monkeypatch):
    monkeypatch.setattr(sorties_tmdb, "produire", lambda *_a, **_k: 3)
    assert sorties_tmdb.main(["--source", "source-inexistante"]) == 3

