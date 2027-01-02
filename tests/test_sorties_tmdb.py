"""`sorties_tmdb.py` : les sorties à venir des films et séries recommandés, pour le `/bord` (BV-4b-2, T2 ; décision Q-B4a-3 A,
7/12/2026 ; port du test de la V1, décision du 2026-12-01). Aucun appel réseau : une fausse session répond.

Ce que la V2 ajoute au test de la V1 : le fichier s'écrit en octets `\\n` (F13), la clé TMDB n'apparaît ni au journal, ni dans
l'exception, ni dans `sorties.json` (panne réseau et corps d'une réponse d'erreur, `enrich_tmdb._tmdb_get` réel, jamais remplacé),
et la clé absente se dit sans le message de `cle_api`, qui cite un chemin de l'hôte (F4).
"""
from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfoNotFoundError

import pytest
import requests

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
    film_sans_fr,
    lancer,
    lu,
    poser,
    reco,
    serie,
)


@pytest.fixture
def dossiers(tmp_path):
    return creer_dossiers(tmp_path)


def test_film_avec_date_francaise(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11", titre="Un film"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert sortie["liste"] == [{"id": "r1", "titre": "Un film", "date": _jour(5), "detail": None, "origine": "tmdb"}]
    assert (sortie["interroges"], sortie["echecs"], sortie["illisibles"]) == (1, 0, 0)
    assert sortie["jour"] == AUJOURDHUI.isoformat()
    assert sortie["genere"] == "2026-12-02T08:00:00+00:00"


def test_le_fichier_s_ecrit_en_octets_lf_et_sans_fichier_temporaire_restant(dossiers):
    """F13 : `\\n` partout, même sous Windows ; l'écriture est atomique (aucun `.tmp` ne reste à côté)."""
    poser(dossiers[0], reco("r1", tmdb="11", titre="Un film"))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    octets = dossiers[1].read_bytes()
    assert b"\r" not in octets and octets.endswith(b"}\n")
    assert [p.name for p in dossiers[1].parent.iterdir()] == ["sorties.json"]


def test_la_date_francaise_l_emporte_sur_celle_d_ailleurs(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5), mondiale=_jour(-100))})
    lancer(dossiers, session)
    assert [e["date"] for e in lu(dossiers)["liste"]] == [_jour(5)]


def test_film_sans_date_francaise_n_est_pas_liste(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_sans_fr(_jour(5))}))
    sortie = lu(dossiers)
    assert sortie["liste"] == []
    assert sortie["interroges"] == 1 and sortie["echecs"] == 0


def test_serie_en_cours_premier_episode_dit_saison(dossiers):
    poser(dossiers[0], reco("s1", tmdb="21", genre="tv"))
    prochain = {"air_date": _jour(3), "season_number": 2, "episode_number": 1}
    lancer(dossiers, FausseSession({"/tv/21": serie(prochain)}))
    assert lu(dossiers)["liste"][0]["detail"] == "saison 2"


def test_serie_en_cours_autre_episode_dit_episode(dossiers):
    poser(dossiers[0], reco("s1", tmdb="21", genre="tv"))
    prochain = {"air_date": _jour(3), "season_number": 2, "episode_number": 5}
    lancer(dossiers, FausseSession({"/tv/21": serie(prochain)}))
    sortie = lu(dossiers)["liste"][0]
    assert (sortie["detail"], sortie["date"]) == ("épisode 5", _jour(3))


def test_serie_finie_n_est_pas_listee(dossiers):
    poser(dossiers[0], reco("s1", tmdb="21", genre="tv"))
    lancer(dossiers, FausseSession({"/tv/21": serie(None)}))
    assert lu(dossiers)["liste"] == []


@pytest.mark.parametrize(("decalage", "dedans"), [(-8, False), (-7, True), (0, True), (60, True), (61, False)])
def test_fenetre_de_sept_jours_avant_a_soixante_apres(dossiers, decalage, dedans):
    poser(dossiers[0], reco("r1", tmdb="11"))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(decalage))}))
    assert bool(lu(dossiers)["liste"]) is dedans


def test_sortie_annoncee_a_la_main_reste_dans_la_liste_sans_appel(dossiers):
    poser(dossiers[0],
          reco("a1", titre="Un album", releaseDate=_jour(10), types=["album"]),
          reco("a2", titre="Trop loin", releaseDate=_jour(200), types=["album"]))
    session = FausseSession()
    lancer(dossiers, session)
    sortie = lu(dossiers)
    assert [(e["id"], e["origine"]) for e in sortie["liste"]] == [("a1", "annoncee")]
    assert session.appels == [] and sortie["interroges"] == 0


def test_reco_non_validee_ou_sans_identifiant_n_est_pas_interrogee(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11", statut="discarded"), reco("r2"))
    session = FausseSession()
    lancer(dossiers, session)
    assert session.appels == [] and lu(dossiers)["interroges"] == 0


def test_film_sorti_depuis_plus_d_un_an_n_est_pas_reinterroge(dossiers):
    poser(dossiers[0], reco("vieux", tmdb="1"), reco("recent", tmdb="2"))
    session = FausseSession({
        "/movie/1/release_dates": film_fr(_jour(-400), mondiale=_jour(-400)),
        "/movie/2/release_dates": film_fr(_jour(-100), mondiale=_jour(-100)),
    })
    lancer(dossiers, session)
    assert sorted(session.appels) == ["/movie/1/release_dates", "/movie/2/release_dates"]
    session.appels.clear()
    lancer(dossiers, session, maintenant=MIDI + timedelta(days=1))
    assert session.appels == ["/movie/2/release_dates"]
    assert lu(dossiers)["interroges"] == 1


def test_serie_finie_est_reinterrogee_apres_une_semaine(dossiers):
    poser(dossiers[0], reco("s1", tmdb="21", genre="tv"))
    session = FausseSession({"/tv/21": serie(None)})
    lancer(dossiers, session)
    lancer(dossiers, session, maintenant=MIDI + timedelta(days=3))
    assert len(session.appels) == 1
    lancer(dossiers, session, maintenant=MIDI + timedelta(days=8))
    assert len(session.appels) == 2


def test_cadence_une_fois_par_jour_apres_six_heures(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    avant_six_heures = datetime(2026, 12, 2, 4, 0, tzinfo=UTC)  # 5 h à Paris
    assert lancer(dossiers, session, maintenant=avant_six_heures) == 0
    assert session.appels == [] and not dossiers[1].exists()
    lancer(dossiers, session)
    lancer(dossiers, session, maintenant=MIDI + timedelta(hours=3))  # même jour
    assert len(session.appels) == 1
    lancer(dossiers, session, maintenant=MIDI + timedelta(days=1))
    assert len(session.appels) == 2


def test_sans_base_des_fuseaux_la_cadence_se_lit_en_utc_a_cinq_heures(dossiers, monkeypatch):
    """Le repli de `_ouvert` (sans `tzdata`, 5 h passées en UTC) : sur Linux le test de cadence ne passe que par la branche de Paris."""
    def sans_fuseau(_nom):
        raise ZoneInfoNotFoundError("Europe/Paris")
    monkeypatch.setattr(sorties_annoncees, "ZoneInfo", sans_fuseau)
    poser(dossiers[0], reco("r1", tmdb="11"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    assert lancer(dossiers, session, maintenant=datetime(2026, 12, 2, 4, 59, tzinfo=UTC)) == 0 and session.appels == []
    lancer(dossiers, session, maintenant=datetime(2026, 12, 2, 5, 0, tzinfo=UTC))
    assert len(session.appels) == 1


def test_un_echec_sur_dix_est_compte_et_les_autres_sont_listes(dossiers):
    docs = [reco(f"r{i}", tmdb=str(i)) for i in range(10)]
    poser(dossiers[0], *docs)
    reponses = {f"/movie/{i}/release_dates": film_fr(_jour(i + 1)) for i in range(10)}
    reponses["/movie/3/release_dates"] = 500
    assert lancer(dossiers, FausseSession(reponses)) == 0
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"]) == (10, 1)
    assert sorted(e["id"] for e in sortie["liste"]) == sorted(f"r{i}" for i in range(10) if i != 3)


def test_une_fiche_en_echec_garde_sa_derniere_valeur_connue(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": requests.ConnectionError(f"url?api_key={CLE}")}),
           maintenant=MIDI + timedelta(days=1))
    sortie = lu(dossiers)
    assert (sortie["echecs"], [e["date"] for e in sortie["liste"]]) == (1, [_jour(5)])
    assert CLE not in dossiers[1].read_text(encoding="utf-8")


def test_tout_en_echec_ecrit_le_fichier_et_rend_1(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"), reco("r2", tmdb="12"))
    session = FausseSession({"/movie/11/release_dates": 500, "/movie/12/release_dates": 401})
    assert lancer(dossiers, session) == 1
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"]) == (2, 2)
    assert sortie["complet"] is False  # une journée tout en échec n'est pas « faite » (revue de BV-4b-2, tour 1, constat 1)


def test_cle_absente_rend_3_sans_rien_ecrire_et_le_dit_sans_le_message_de_cle_api(dossiers, caplog):
    poser(dossiers[0], reco("r1", tmdb="11"))

    def sans_cle() -> str:
        raise RuntimeError("TMDB_API_KEY absent (tools/.env en local, ~/docker/reco/.env sur venus)")

    session = FausseSession()
    with caplog.at_level(logging.INFO):
        assert lancer(dossiers, session, cle=sans_cle) == 3
    assert session.appels == [] and not dossiers[1].exists()
    assert "clé absente" in caplog.text and "venus" not in caplog.text and ".env" not in caplog.text


def test_cle_absente_garde_le_dernier_fichier(dossiers):
    """Le fichier du jour d'avant reste, intact : le bord montre l'ancienne liste plutôt que rien."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    avant = dossiers[1].read_bytes()

    def sans_cle() -> str:
        raise RuntimeError("absente")

    assert lancer(dossiers, FausseSession(), cle=sans_cle, maintenant=MIDI + timedelta(days=1)) == 3
    assert dossiers[1].read_bytes() == avant


def test_etat_illisible_n_est_pas_ecrase(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    dossiers[1].parent.mkdir(parents=True)
    dossiers[1].write_text("{pas du json", encoding="utf-8")
    session = FausseSession()
    assert lancer(dossiers, session) == 1
    assert session.appels == [] and dossiers[1].read_text(encoding="utf-8") == "{pas du json"


def test_reco_illisible_est_comptee_et_les_autres_continuent(dossiers, caplog):
    poser(dossiers[0], reco("r1", tmdb="11"))
    (dossiers[0] / "casse.json").write_text("{", encoding="utf-8")
    with caplog.at_level(logging.ERROR):
        lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    sortie = lu(dossiers)
    assert sortie["illisibles"] == 1 and len(sortie["liste"]) == 1
    assert "reco illisible : casse.json" in caplog.text  # F4 : le journal dit laquelle est comptée illisible (BV-4b-2, mutation P188)


def test_au_plus_trois_cents_appels_par_passage_les_plus_anciens_d_abord(dossiers, monkeypatch):
    assert sorties_tmdb.MAX_APPELS == 300
    monkeypatch.setattr(sorties_tmdb, "MAX_APPELS", 2)
    poser(dossiers[0], *(reco(f"r{i}", tmdb=str(i)) for i in range(3)))
    reponses = {f"/movie/{i}/release_dates": film_fr(_jour(5)) for i in range(3)}
    session = FausseSession(reponses)
    lancer(dossiers, session)
    assert len(session.appels) == 2 and lu(dossiers)["interroges"] == 2
    session.appels.clear()
    lancer(dossiers, session, maintenant=MIDI + timedelta(days=1))
    # Celle qui n'avait jamais été vue passe avant les deux déjà vérifiées.
    assert session.appels[0] == "/movie/2/release_dates"


def test_une_reco_en_json_valide_qui_n_est_pas_un_objet_est_comptee_illisible(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    (dossiers[0] / "liste.json").write_text("[1, 2]", encoding="utf-8")  # F22 : ni sautée en silence, ni « aucune »
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    sortie = lu(dossiers)
    assert sortie["illisibles"] == 1 and len(sortie["liste"]) == 1


def test_une_etape_qui_depasse_son_echeance_ecrit_ce_qui_est_fait_et_reprend_au_passage_suivant(dossiers):
    """5 fiches, 100 s par appel, échéance de 200 s : 2 interrogées, 3 non vérifiées, dites telles quelles."""
    assert sorties_tmdb.ECHEANCE_S == 200
    poser(dossiers[0], *(reco(f"r{i}", tmdb=str(i)) for i in range(5)))
    reponses = {f"/movie/{i}/release_dates": film_fr(_jour(i + 1)) for i in range(5)}
    horloge = [0.0]
    session = FausseSession(reponses)

    assert lancer(dossiers, session, horloge=lambda: horloge[0],
                  pause=lambda _s: horloge.__setitem__(0, horloge[0] + 100)) == 0

    sortie = lu(dossiers)
    assert len(session.appels) == 2 and sortie["complet"] is False
    assert (sortie["interroges"], sortie["echecs"]) == (5, 3)  # les 3 non interrogées sont « non vérifiées »
    assert len(sortie["liste"]) == 2  # sans date connue, elles ne sont ni listées ni dites « sans sortie »

    # Le même jour, le passage suivant reprend où l'étape s'est arrêtée : il n'interroge que les 3 restantes.
    session.appels.clear()
    assert lancer(dossiers, session) == 0
    assert sorted(session.appels) == ["/movie/2/release_dates", "/movie/3/release_dates", "/movie/4/release_dates"]
    sortie = lu(dossiers)
    assert sortie["complet"] is True and (sortie["interroges"], sortie["echecs"]) == (3, 0)
    assert len(sortie["liste"]) == 5

    session.appels.clear()  # puis plus rien avant demain
    assert lancer(dossiers, session) == 0 and session.appels == []


# --- La clé TMDB ne sort jamais (décision du 2026-12-01, F15) : `_tmdb_get` réel, panne réseau et corps d'erreur ------------------


def _tout_ce_qui_sort(caplog, dossiers) -> str:
    """Le journal, les arguments bruts de chaque enregistrement et le fichier écrit."""
    brut = " ".join(str(a) for r in caplog.records for a in (r.args if isinstance(r.args, tuple) else ()))
    fichier = dossiers[1].read_text(encoding="utf-8") if dossiers[1].exists() else ""
    return caplog.text + brut + fichier


def test_la_cle_n_apparait_ni_au_journal_ni_dans_le_fichier_apres_une_panne_reseau(dossiers, caplog):
    poser(dossiers[0], reco("r1", tmdb="11"))
    panne = requests.ConnectionError(f"HTTPSConnectionPool: /movie/11/release_dates?api_key={CLE}&language=fr")
    with caplog.at_level(logging.DEBUG):
        lancer(dossiers, FausseSession({"/movie/11/release_dates": panne}))
    assert "ConnectionError" in caplog.text  # le type de la panne est dit
    assert CLE not in _tout_ce_qui_sort(caplog, dossiers)


def test_la_cle_n_apparait_ni_au_journal_ni_dans_le_fichier_quand_le_corps_d_une_erreur_la_repete(dossiers, caplog):
    poser(dossiers[0], reco("r1", tmdb="11"))
    corps = {"status_message": f"Invalid API key: {CLE}"}
    with caplog.at_level(logging.DEBUG):
        lancer(dossiers, FausseSession({"/movie/11/release_dates": (401, corps)}))
    assert "401" in caplog.text
    assert CLE not in _tout_ce_qui_sort(caplog, dossiers)


@pytest.mark.parametrize("strict", [True, False])
def test_tmdb_get_ne_chaine_pas_l_exception_de_requests_et_ne_la_dit_pas(caplog, strict):
    session = FausseSession({"/x": requests.ConnectionError(f"?api_key={CLE}")})
    with caplog.at_level(logging.DEBUG):
        if strict:
            with pytest.raises(enrich_tmdb.TMDBAPIError) as exc:
                enrich_tmdb._tmdb_get(session, "/x", api_key=CLE, strict=True)
            assert CLE not in str(exc.value) and exc.value.__cause__ is None and exc.value.__context__ is None
        else:
            assert enrich_tmdb._tmdb_get(session, "/x", api_key=CLE) is None
    assert CLE not in caplog.text


def test_main_sans_cle_rend_3(monkeypatch, tmp_path, caplog):
    monkeypatch.setenv("RECO_BORD_CLICS", "1")
    monkeypatch.delenv("TMDB_API_KEY", raising=False)
    monkeypatch.delenv("RECO_GARDE_ECRITURE", raising=False)
    monkeypatch.setenv("RECO_BORD_DIR", str(tmp_path / "bord"))
    monkeypatch.setattr(enrich_tmdb, "load_dotenv", lambda *_a, **_k: None)
    monkeypatch.setattr(sorties_tmdb, "_maintenant", lambda: MIDI)
    with caplog.at_level(logging.INFO):
        assert sorties_tmdb.main(["--source", "source-inexistante"]) == 3
    assert not (tmp_path / "bord" / "sorties.json").exists()
    assert "clé absente" in caplog.text


def test_le_fichier_se_trouve_dans_le_dossier_du_bord(monkeypatch, tmp_path):
    """Le même dossier que `reseaux.json` et `remises.json` (`bord_distant.dossier`), donc celui de la sauvegarde (IP-0)."""
    monkeypatch.delenv("RECO_BORD_DIR", raising=False)
    monkeypatch.setattr(sorties_tmdb.common, "OUTPUT_DIR", tmp_path / "output")
    assert sorties_tmdb.chemin_sorties() == tmp_path / "output" / "bord" / "sorties.json"
