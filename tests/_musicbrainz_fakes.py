"""Doublures et fixtures communes aux tests de Qobuz par MusicBrainz (PR 6 des liens).

Sorties de `test_qobuz_musicbrainz.py` quand il a atteint 480 lignes (plafond de 500, F9),
pour que `test_qobuz_musicbrainz_coupure.py` les partage : l'horloge simulée, le faux
MusicBrainz (`responses`), les fixtures lues en octets (F13).
"""
from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import responses

import qobuz_musicbrainz as qm

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "liens" / "musicbrainz"
ALBUM = {"title": "Civilisation", "creator": "Orelsan", "types": ["album"]}


def _octets(nom: str) -> bytes:
    return (FIXTURES / nom).read_bytes()


def _json(nom: str) -> dict:
    return json.loads(_octets(nom))


class Temps:
    """Horloge et attente simulées : attendre fait avancer l'horloge."""

    def __init__(self) -> None:
        self.t = 1000.0
        self.attentes: list[float] = []

    def horloge(self) -> float:
        return self.t

    def attente(self, secondes: float) -> None:
        self.attentes.append(secondes)
        self.t += secondes


def _nouveau(temps: Temps, **kw) -> qm.ClientMusicBrainz:
    kw.setdefault("etat", qm.EtatProcessus())
    return qm.ClientMusicBrainz(horloge=temps.horloge, attente=temps.attente, **kw)


def _servir(mb, chemin, *reponses, temps=None, cout=0.0):
    """Sert `reponses` dans l'ordre, la dernière se répète : des octets (200), un dict, ou (statut, octets, en-têtes)."""
    suite = [r if isinstance(r, tuple) else (200, r, {}) for r in reponses]

    def rappel(_requete):
        statut, corps, entetes = suite.pop(0) if len(suite) > 1 else suite[0]
        if temps is not None:
            temps.t += cout
        return statut, entetes, corps if isinstance(corps, bytes) else json.dumps(corps).encode()

    mb.add_callback(responses.GET, qm.BASE + chemin, callback=rappel, content_type="application/json")


def _requetes(mb) -> list[tuple[str, dict]]:
    sorties = []
    for appel in mb.calls:
        u = urlsplit(appel.request.url)
        sorties.append((u.path, {k: v[0] for k, v in parse_qs(u.query).items()}))
    return sorties


def _release(ident, *, titre="Civilisation", statut="Official", pays="FR", date="2021-11-19",
             locale="fr-fr", url=None):
    prefixe = f"/{locale}" if locale else ""
    adresse = url or f"https://www.qobuz.com{prefixe}/album/civilisation-orelsan/{ident}"
    return {"id": f"r{ident}", "title": titre, "status": statut, "country": pays, "date": date,
            "relations": [{"type": "streaming", "target-type": "url", "url": {"resource": adresse}}]}


def _page(releases, total=None):
    return {"release-count": len(releases) if total is None else total, "release-offset": 0,
            "releases": releases}
