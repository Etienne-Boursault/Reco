"""L'ancien `/bord` de la page de relecture est retiré (2026-12-02) : le tableau de bord vit sur le site,
à `/bord`, avec la clé de `/audience`. La relecture répond 404 comme à toute adresse inconnue, et la page
d'accueil ne propose plus un lien qui mène à ce 404.
"""
from __future__ import annotations

import pytest

from test_review_server import _FakeHandler, fake_source  # noqa: F401 — fixture réutilisée


@pytest.mark.parametrize("chemin", ["/bord", "/bord?flash=x&kind=info", "/polices/inter-latin-400-normal.woff2"])
def test_la_relecture_ne_sert_plus_l_ancien_bord(fake_source, chemin):
    h = _FakeHandler(fake_source, chemin)
    h.do_GET()
    assert h._status == 404


def test_la_relecture_n_accepte_plus_les_cases_de_l_ancien_bord(fake_source):
    h = _FakeHandler(fake_source, "/bord/reseau", b"guid=ep-001&reseau=deezer&fait=1")
    h.do_POST()
    assert h._status == 404


def test_l_accueil_de_la_relecture_ne_lie_plus_l_ancien_bord(fake_source):
    h = _FakeHandler(fake_source, "/")
    h.do_GET()
    corps = h.wfile.getvalue().decode("utf-8")
    assert 'href="/bord"' not in corps and "/tableau" in corps
