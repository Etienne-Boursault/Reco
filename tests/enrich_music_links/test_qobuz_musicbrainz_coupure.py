"""La lecture des éditions coupée à `PAGES_MAX` (PR 6 des liens, revue du 17/12/2026).

Voisin non étendu : `test_qobuz_musicbrainz.py` porte déjà les scénarios d'éditions,
mais il est à 480 lignes (plafond de 500, F9) ; ce fichier partage ses doublures par
`tests/_musicbrainz_fakes.py` et y emporte `test_au_plus_trois_pages_d_editions`.
"""
from __future__ import annotations

import json
from unittest.mock import MagicMock
from urllib.parse import parse_qs, urlsplit

import pytest
import responses

import qobuz_musicbrainz as qm
from _musicbrainz_fakes import ALBUM, _octets, _page, _release, _requetes, _servir

UNE = "https://www.qobuz.com/fr-fr/album/civilisation-orelsan/1"
#: L'adresse de l'édition n° 320, en page 4, que la lecture coupée ne voit jamais.
REFUSEE_PAGE_4 = "https://www.qobuz.com/fr-fr/album/civilisation-ultime-orelsan/0060075480022"


def _pages_pleines(mb, total, premieres):
    """Sert des pages de 100 éditions sans adresse, `premieres` (décalage -> édition) remplaçant la première."""
    def page(decalage):
        releases = [{"id": f"f{decalage + i}", "title": "Civilisation", "relations": []} for i in range(100)]
        if decalage in premieres:
            releases[0] = premieres[decalage]
        return _page(releases, total)

    _servir(mb, "/release-group", _octets("civilisation-groupes.json"))
    mb.add_callback(responses.GET, qm.BASE + "/release", content_type="application/json",
                    callback=lambda r: (200, {}, json.dumps(page(int(parse_qs(urlsplit(r.url).query)["offset"][0]))).encode()))


def test_au_plus_trois_pages_d_editions(mb, client):
    """450 éditions : trois pages de 100 sont lues, une adresse en page 4 n'est jamais vue."""
    _pages_pleines(mb, 450, {300: _release(4)})
    assert qm.chercher(client, ALBUM, "album") == qm.Lecture(None, "no-match", "aucun lien Qobuz")
    assert [q["offset"] for chemin, q in _requetes(mb) if chemin.endswith("/release")] == ["0", "100", "200"]


@pytest.mark.parametrize(("total", "rejets", "url", "raison", "detail", "journal"), [
    # coupée, un lien Qobuz refusé sur la carte : le rejet a pu viser une édition non lue
    (320, [REFUSEE_PAGE_4], None, "qobuz-rejete",
     "éditions lues en partie (300 sur 320), un lien Qobuz déjà refusé", True),
    # coupée, aucun rejet Qobuz (rien à bloquer) : le lien est posé, la coupure est journalisée
    (320, [], UNE, "linked", "", True),
    (320, ["https://open.spotify.com/album/1"], UNE, "linked", "", True),
    # pas coupée : 300 éditions annoncées, 300 lues ; un rejet d'un autre album ne bloque pas
    (300, [REFUSEE_PAGE_4], UNE, "linked", "", False),
])
def test_une_lecture_coupee_avec_un_rejet_qobuz_sur_la_carte_ne_pose_rien(
        mb, client, monkeypatch, total, rejets, url, raison, detail, journal):
    """Trois pages pleines, une 4e jamais lue : 320 éditions annoncées, la 320e refusée par l'éditeur."""
    espion = MagicMock()
    monkeypatch.setattr(qm, "log", espion)
    _pages_pleines(mb, total, {0: _release(1)})
    assert qm.chercher(client, {**ALBUM, "linksRejected": rejets}, "album") == qm.Lecture(url, raison, detail)
    coupees = [c.args for c in espion.info.call_args_list if "coupée" in c.args[0]]
    assert coupees == ([("  MusicBrainz : lecture coupée, %d édition(s) lue(s) sur %d annoncée(s)", 300, 320)]
                       if journal else [])
