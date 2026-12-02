"""`sorties_tmdb.py` : les sorties à venir des films et séries recommandés (décision du
2026-12-01, tableau de bord sur le site). Aucun appel réseau : une fausse session répond."""
from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
import requests

import enrich_tmdb
import sorties_tmdb

CLE = "cle-secrete-0123456789abcdef"
MIDI = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)  # 9 h à Paris
AUJOURDHUI = MIDI.date()


def _jour(decalage: int) -> str:
    return (AUJOURDHUI + timedelta(days=decalage)).isoformat()


class FausseReponse:
    def __init__(self, statut: int, charge: object):
        self.status_code = statut
        self._charge = charge
        self.text = json.dumps(charge)

    def json(self):
        return self._charge


class FausseSession:
    """`reponses[chemin]` : une charge (200), un entier (statut d'erreur) ou une exception."""

    def __init__(self, reponses: dict[str, object] | None = None):
        self.reponses = reponses or {}
        self.appels: list[str] = []

    def get(self, url: str, params=None, timeout=None):
        chemin = url.removeprefix(enrich_tmdb.TMDB_BASE)
        self.appels.append(chemin)
        rep = self.reponses[chemin]
        if isinstance(rep, Exception):
            raise rep
        if isinstance(rep, int):
            return FausseReponse(rep, {"status_message": "erreur"})
        return FausseReponse(200, rep)


def film_fr(jour: str, *, mondiale: str | None = None) -> dict:
    """Charge de `/movie/<id>/release_dates` : une date française, et parfois une autre ailleurs."""
    pays = [{"iso_3166_1": "FR", "release_dates": [{"release_date": f"{jour}T00:00:00.000Z", "type": 3}]}]
    if mondiale:
        pays.append({"iso_3166_1": "US", "release_dates": [{"release_date": f"{mondiale}T00:00:00.000Z", "type": 3}]})
    return {"results": pays}


def film_sans_fr(jour: str) -> dict:
    return {"results": [{"iso_3166_1": "US", "release_dates": [{"release_date": f"{jour}T00:00:00.000Z", "type": 3}]}]}


def serie(prochain: dict | None) -> dict:
    return {"status": "Returning Series" if prochain else "Ended", "next_episode_to_air": prochain}


def reco(ident: str, *, tmdb: str | None = None, genre: str = "movie", titre: str | None = None,
         statut: str = "validated", **champs) -> dict:
    doc = {"id": ident, "title": titre or f"Titre {ident}", "status": statut,
           "types": ["film" if genre == "movie" else "serie"], **champs}
    if tmdb:
        doc["externalIds"] = {"tmdb": tmdb, "tmdbType": genre}
    return doc


@pytest.fixture
def dossiers(tmp_path):
    recos = tmp_path / "recos"
    recos.mkdir()
    return recos, tmp_path / "bord" / "sorties.json"


def poser(recos: Path, *docs: dict) -> None:
    for doc in docs:
        (recos / f"{doc['id']}.json").write_text(json.dumps(doc), encoding="utf-8")


def lancer(dossiers, session, *, maintenant=MIDI, cle=lambda: CLE, **options) -> int:
    recos, chemin = dossiers
    options.setdefault("pause", lambda _s: None)
    return sorties_tmdb.produire(recos, chemin, cle_api=cle, session=session, maintenant=maintenant, **options)


def lu(dossiers) -> dict:
    return json.loads(dossiers[1].read_text(encoding="utf-8"))


def test_film_avec_date_francaise(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11", titre="Un film"))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert sortie["liste"] == [{"id": "r1", "titre": "Un film", "date": _jour(5), "detail": None, "origine": "tmdb"}]
    assert (sortie["interroges"], sortie["echecs"], sortie["illisibles"]) == (1, 0, 0)
    assert sortie["jour"] == AUJOURDHUI.isoformat()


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
    # Le fichier porte le jour : TMDB en panne n'est pas rappelé à chaque passage.
    assert lancer(dossiers, session) == 0
    assert len(session.appels) == 2


def test_cle_absente_rend_3_sans_rien_ecrire(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))

    def sans_cle() -> str:
        raise RuntimeError("TMDB_API_KEY absent")

    session = FausseSession()
    assert lancer(dossiers, session, cle=sans_cle) == 3
    assert session.appels == [] and not dossiers[1].exists()


def test_etat_illisible_n_est_pas_ecrase(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    dossiers[1].parent.mkdir(parents=True)
    dossiers[1].write_text("{pas du json", encoding="utf-8")
    session = FausseSession()
    assert lancer(dossiers, session) == 1
    assert session.appels == [] and dossiers[1].read_text(encoding="utf-8") == "{pas du json"


def test_reco_illisible_est_comptee_et_les_autres_continuent(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    (dossiers[0] / "casse.json").write_text("{", encoding="utf-8")
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    sortie = lu(dossiers)
    assert sortie["illisibles"] == 1 and len(sortie["liste"]) == 1


def test_au_plus_trois_cents_appels_par_passage_les_plus_anciens_d_abord(dossiers, monkeypatch):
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
    """5 fiches, 100 s par appel, échéance de 240 s : 3 interrogées, 2 non vérifiées, dites telles quelles."""
    poser(dossiers[0], *(reco(f"r{i}", tmdb=str(i)) for i in range(5)))
    reponses = {f"/movie/{i}/release_dates": film_fr(_jour(i + 1)) for i in range(5)}
    horloge = [0.0]
    session = FausseSession(reponses)

    assert lancer(dossiers, session, horloge=lambda: horloge[0],
                  pause=lambda _s: horloge.__setitem__(0, horloge[0] + 100)) == 0

    sortie = lu(dossiers)
    assert len(session.appels) == 3 and sortie["complet"] is False
    assert (sortie["interroges"], sortie["echecs"]) == (5, 2)  # les 2 non interrogées sont « non vérifiées »
    assert len(sortie["liste"]) == 3  # sans date connue, elles ne sont ni listées ni dites « sans sortie »

    # Le même jour, le passage suivant reprend où l'étape s'est arrêtée : il n'interroge que les 2 restantes.
    session.appels.clear()
    assert lancer(dossiers, session) == 0
    assert sorted(session.appels) == ["/movie/3/release_dates", "/movie/4/release_dates"]
    sortie = lu(dossiers)
    assert sortie["complet"] is True and (sortie["interroges"], sortie["echecs"]) == (2, 0)
    assert len(sortie["liste"]) == 5

    session.appels.clear()  # puis plus rien avant demain
    assert lancer(dossiers, session) == 0 and session.appels == []


def test_main_sans_cle_rend_3(monkeypatch, tmp_path):
    monkeypatch.delenv("TMDB_API_KEY", raising=False)
    monkeypatch.setenv("RECO_BORD_DIR", str(tmp_path / "bord"))
    monkeypatch.setattr(enrich_tmdb, "load_dotenv", lambda *_a, **_k: None)
    monkeypatch.setattr(sorties_tmdb, "_maintenant", lambda: MIDI)
    assert sorties_tmdb.main(["--source", "source-inexistante"]) == 3
    assert not (tmp_path / "bord" / "sorties.json").exists()
