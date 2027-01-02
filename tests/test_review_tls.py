"""La relecture en HTTPS, de bout en bout (PR-07b-1, 22/11 ; décisions PR07b-D5, D6, D11).

`review_server.main()` tourne dans un fil, sur un port libre, avec la fixture de
`tests/fixtures/tls/` (36 500 jours, F15) ; un vrai client le joint sur la boucle locale.

- TLS-1 : les deux variables posées, un GET HTTPS vérifié par l'autorité de la fixture répond 200.
- TLS-3 : un client muet ne bloque pas le fil unique ; bornes à 0,5 s, attente du client normal
  sous 5 s (F15 : la marge est large des deux côtés).
- SANTE-1 : `/sante` répond 200 alors que le corpus est illisible.

TLS-2 et TLS-5 (le démarrage, sans socket) sont dans `test_review_server_main.py`.
"""
from __future__ import annotations

import contextlib
import http.client
import socket
import ssl
import sys
import threading
from http.server import HTTPServer
from pathlib import Path

import pytest

import review_server as rs
import review_tls
from review_routes import Handler

FIXTURE = Path(__file__).parent / "fixtures" / "tls"
AUTORITE = FIXTURE / "autorite-de-test.pem"
#: Une source qui n'existe pas : son corpus est illisible.
SOURCE_ABSENTE = "source-absente-de-test"


@pytest.fixture
def relecture(monkeypatch):
    """Lance `review_server.main()` dans un fil ; rend une fonction `lancer(tls) -> port`."""
    serveurs: list[HTTPServer] = []
    pret = threading.Event()

    def enregistrer(classe):
        class Enregistre(classe):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                serveurs.append(self)
                pret.set()
        return Enregistre

    monkeypatch.setattr(rs, "HTTPServer", enregistrer(HTTPServer))
    monkeypatch.setattr(review_tls, "ServeurTLS", enregistrer(review_tls.ServeurTLS))
    monkeypatch.setattr(rs, "acquire_server_lock", contextlib.nullcontext)
    monkeypatch.setattr(rs, "_cleanup_orphan_tmp_files", lambda src: None)
    monkeypatch.setattr(rs, "load_dotenv", lambda *a, **k: False)
    monkeypatch.setattr(Handler, "timeout", Handler.timeout)  # main() le pose : rendu après le test
    for nom in (review_tls.VAR_CERTIFICAT, review_tls.VAR_CLE):
        monkeypatch.delenv(nom, raising=False)

    def lancer(tls: bool) -> int:
        if tls:
            monkeypatch.setenv(review_tls.VAR_CERTIFICAT, str(FIXTURE / "serveur-de-test.pem"))
            monkeypatch.setenv(review_tls.VAR_CLE, str(FIXTURE / "serveur-de-test-cle.pem"))
        monkeypatch.setattr(sys, "argv",
                            ["review_server.py", "--source", SOURCE_ABSENTE, "--port", "0"])
        threading.Thread(target=rs.main, daemon=True).start()
        assert pret.wait(5), "le serveur n'a pas démarré"
        return serveurs[0].server_address[1]

    yield lancer
    for serveur in serveurs:
        serveur.shutdown()
        serveur.server_close()


def _client_tls() -> ssl.SSLContext:
    return ssl.create_default_context(cafile=str(AUTORITE))


def _get(port: int, chemin: str, tls: bool) -> tuple[int, bytes]:
    if tls:
        connexion = http.client.HTTPSConnection("127.0.0.1", port, context=_client_tls(), timeout=5)
    else:
        connexion = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connexion.request("GET", chemin)
        reponse = connexion.getresponse()
        return reponse.status, reponse.read()
    finally:
        connexion.close()


def test_tls1_un_get_https_verifie_par_l_autorite_repond_200(relecture):
    port = relecture(tls=True)

    assert _get(port, "/sante", tls=True) == (200, b"ok")


@pytest.mark.parametrize("tls", [True, False], ids=["https", "http"])
def test_tls3_un_client_muet_ne_bloque_pas_le_fil_unique(relecture, monkeypatch, tls):
    """En HTTPS : un client muet avant la poignée, puis un client qui la finit et se tait.
    En HTTP : un client muet. Le client normal qui suit est servi.

    Mutations : « retirer le délai de la poignée » est vue par le cas HTTPS (client muet avant la
    poignée) ; « retirer `Handler.timeout` » l'est par le seul cas HTTP, car la socket TLS garde le
    délai posé dans `get_request` : le cas HTTPS ne joue pas `Handler.timeout` (T1-10)."""
    monkeypatch.setattr(review_tls, "DELAI_SECONDES", 0.5)
    port = relecture(tls=tls)
    muets: list[socket.socket] = [socket.create_connection(("127.0.0.1", port))]
    try:
        if tls:
            apres_poignee = socket.create_connection(("127.0.0.1", port))
            muets.append(apres_poignee)

            def poignee() -> None:
                with contextlib.suppress(OSError):
                    muets.append(_client_tls().wrap_socket(apres_poignee,
                                                           server_hostname="localhost"))

            threading.Thread(target=poignee, daemon=True).start()

        assert _get(port, "/sante", tls=tls) == (200, b"ok")
    finally:
        for muet in muets:
            muet.close()


def test_sante1_repond_200_alors_que_le_corpus_est_illisible(relecture):
    port = relecture(tls=False)

    assert _get(port, "/sante", tls=False) == (200, b"ok")
    # La prémisse : la page d'accueil, elle, lit le corpus et ne le peut pas.
    with pytest.raises((http.client.HTTPException, ConnectionError)):
        _get(port, "/", tls=False)


@pytest.mark.parametrize("panne", [ssl.SSLError("sans raison"), FileNotFoundError("retiré en route")],
                         ids=["raison-absente", "fichier-retire"])
def test_tls2_une_panne_du_chargement_est_une_configuration_refusee(monkeypatch, panne):
    """T1-13 : `reason` à `None` ne s'écrit pas « (None) » ; un `OSError` du chargement n'est pas une trace."""
    def charger(*args, **kwargs):
        raise panne

    monkeypatch.setattr(ssl.SSLContext, "load_cert_chain", charger)

    with pytest.raises(review_tls.ConfigurationTLS) as err:
        review_tls.contexte_tls({review_tls.VAR_CERTIFICAT: str(FIXTURE / "serveur-de-test.pem"),
                                 review_tls.VAR_CLE: str(FIXTURE / "serveur-de-test-cle.pem")})

    assert review_tls.VAR_CLE in str(err.value)
    assert "None" not in str(err.value)
    assert type(panne).__name__ in str(err.value)
