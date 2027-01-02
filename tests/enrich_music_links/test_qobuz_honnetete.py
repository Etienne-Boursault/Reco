"""Le lecteur Qobuz dit son nom, et rien d'autre ne part de lui (PR 6b, T1, NAVIGATEUR B et NAVIGATEUR-2 A, 18/12/2026).

Étienne accepte un navigateur à une condition : qu'il se présente sous notre nom dans tout ce qu'il envoie de lui-même.
Ces tests lancent le vrai Obscura contre un serveur local qui note chaque requête reçue (sautés sans binaire : le nom est
le seul garant, et il ne se joue qu'avec le vrai navigateur). Ils lisent DEUX pages de suite avec le même lecteur : le
réglage posé sur un onglet ne doit pas être celui d'un seul onglet.
"""
from __future__ import annotations

import time

import pytest

import qobuz_obscura as qo
from qobuz_musicbrainz import USER_AGENT

# Une page qui réclame tout ce qu'une vraie page réclame : feuille de style, script, image, `fetch`, `XMLHttpRequest`,
# et une image posée par un script.
PAGE = (
    b'<html><head><title>x - Qobuz</title><link rel="stylesheet" href="/style.css"><script src="/script.js"></script></head>'
    b'<body><img src="/image.png"><script>fetch("/fetch"); var x = new XMLHttpRequest(); x.open("GET", "/xhr"); x.send();'
    b'var i = new Image(); i.src = "/image-script.png";</script></body></html>'
)


@pytest.fixture
def deux_pages_lues(binaire_obscura, serveur_local):
    for chemin in ("/p1", "/p2"):
        serveur_local.routes[chemin] = (200, {}, PAGE, 0.0)
    etat = qo.EtatPages(options=("--allow-private-network",), attente=lambda _s: None)
    try:
        for chemin in ("/p1", "/p2"):
            etat.lire(serveur_local.url(chemin))
            time.sleep(0.3)  # les requêtes de sous-ressources, s'il y en avait, arriveraient peu après la page
    finally:
        etat.arreter()
    return serveur_local


def test_chaque_page_se_presente_sous_notre_nom_et_aucun_en_tete_ne_dit_chrome_ni_google(deux_pages_lues):
    vus = deux_pages_lues.vus
    assert [chemin for chemin, _ in vus] == ["/p1", "/p2"]  # les deux pages, chacune une fois
    for chemin, entetes in vus:
        assert entetes["user-agent"] == "reco-liens-musique/1.0 (+https://unebonnere.co)" == USER_AGENT, chemin
        assert entetes["sec-ch-ua"] == '"reco-liens-musique";v="1"', chemin
        assert entetes["accept-language"] == "fr-FR,fr;q=0.9", chemin
        for nom, valeur in entetes.items():
            assert "chrome" not in valeur.lower() and "google" not in valeur.lower(), (chemin, nom, valeur)


def test_aucune_sous_ressource_ni_fetch_ni_xhr_ne_part_vers_le_site(deux_pages_lues):
    assert deux_pages_lues.chemins() == ["/p1", "/p2"]  # ni /style.css, /script.js, /image.png, /fetch, /xhr, /image-script.png
