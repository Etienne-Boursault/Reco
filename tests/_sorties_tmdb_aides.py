"""Les aides des tests de `sorties_tmdb.py` (`test_sorties_tmdb.py`, `test_sorties_tmdb_revue.py`) : fausse session TMDB, recos, passage.
Hors de `test_sorties_tmdb.py` pour tenir les 500 lignes par fichier (F9) quand la revue de BV-4b-2, tour 1, y a ajouté ses cas."""
from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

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
    """`reponses[chemin]` : une charge (200), un entier (statut d'erreur), `(statut, corps)` ou une exception."""

    def __init__(self, reponses: dict[str, object] | None = None):
        self.reponses = reponses or {}
        self.appels: list[str] = []
        self.delais: list[float | None] = []

    def get(self, url: str, params=None, timeout=None):
        chemin = url.removeprefix(enrich_tmdb.TMDB_BASE)
        self.appels.append(chemin)
        self.delais.append(timeout)
        rep = self.reponses[chemin]
        if isinstance(rep, Exception):
            raise rep
        if isinstance(rep, int):
            return FausseReponse(rep, {"status_message": "erreur"})
        if isinstance(rep, tuple):
            return FausseReponse(*rep)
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


def creer_dossiers(tmp_path):
    """Le corps de la fixture `dossiers` de chaque fichier de test : (dossier des recos, chemin de `sorties.json`)."""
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
