"""Le journal de `_tmdb_get` et l'exception qu'il lève ne portent jamais la clé TMDB.

Décision du 2026-12-01 (tableau de bord sur le site, famille F15 du registre des constats) :
le message d'une panne `requests` contient l'adresse demandée, donc la clé passée en
paramètre. Le journal garde le type de l'exception et le chemin sans paramètres.
"""
from __future__ import annotations

import logging
import traceback

import pytest
import requests
import responses

import enrich_tmdb

CLE = "cle-secrete-0123456789abcdef"


def _session_en_panne(monkeypatch) -> requests.Session:
    session = requests.Session()

    def panne(*_a, **_kw):
        raise requests.ConnectionError(
            f"HTTPSConnectionPool: Max retries exceeded with url: /3/movie/1?api_key={CLE}")

    monkeypatch.setattr(session, "get", panne)
    return session


def test_panne_reseau_journal_sans_la_cle(monkeypatch, caplog):
    session = _session_en_panne(monkeypatch)
    with caplog.at_level(logging.DEBUG):
        assert enrich_tmdb._tmdb_get(session, "/movie/1", api_key=CLE) is None
    assert CLE not in caplog.text
    assert "ConnectionError" in caplog.text
    assert "/movie/1" in caplog.text


def test_panne_reseau_stricte_exception_sans_la_cle(monkeypatch):
    session = _session_en_panne(monkeypatch)
    with pytest.raises(enrich_tmdb.TMDBAPIError) as info:
        enrich_tmdb._tmdb_get(session, "/movie/1", api_key=CLE, strict=True)
    exc = info.value
    rendu = "".join(traceback.format_exception(exc))
    assert CLE not in str(exc) + repr(exc) + rendu
    # Ni la cause ni le contexte ne gardent l'exception de `requests`, qui porte la clé.
    assert exc.__cause__ is None
    assert exc.__context__ is None
    assert "ConnectionError" in str(exc)


@responses.activate
def test_reponse_http_qui_repete_la_cle_journal_sans_la_cle(caplog):
    responses.add(responses.GET, "https://api.themoviedb.org/3/movie/1",
                  json={"status_message": f"Invalid API key {CLE}"}, status=401)
    with caplog.at_level(logging.DEBUG):
        assert enrich_tmdb._tmdb_get(requests.Session(), "/movie/1", api_key=CLE) is None
    assert CLE not in caplog.text
    assert "401" in caplog.text


@responses.activate
def test_reponse_http_stricte_exception_sans_la_cle():
    responses.add(responses.GET, "https://api.themoviedb.org/3/movie/1",
                  json={"status_message": f"Invalid API key {CLE}"}, status=401)
    with pytest.raises(enrich_tmdb.TMDBAPIError) as info:
        enrich_tmdb._tmdb_get(requests.Session(), "/movie/1", api_key=CLE, strict=True)
    assert CLE not in str(info.value) + repr(info.value)
    assert info.value.status_code == 401


@responses.activate
def test_une_cle_a_cheval_sur_la_coupe_du_corps_ne_laisse_pas_son_debut_au_journal(caplog):
    """La clé est remplacée avant la coupe à 200 signes : coupée avant, il en resterait un morceau."""
    responses.add(responses.GET, "https://api.themoviedb.org/3/movie/1",
                  body="x" * 195 + CLE, status=401)
    with caplog.at_level(logging.DEBUG):
        assert enrich_tmdb._tmdb_get(requests.Session(), "/movie/1", api_key=CLE) is None
    assert CLE[:5] not in caplog.text and "401" in caplog.text
