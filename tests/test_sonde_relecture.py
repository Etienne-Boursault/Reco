"""La sonde de la relecture en HTTPS (PR-07b-1, 22/11 ; `tools/sonde_relecture.py`).

SONDE-1 : 0 sur le serveur de la fixture ; 1 sur un certificat d'une autre autorité ; 1 sur un
500 ; l'horloge `maintenant` posée à la fin du certificat moins 31 jours : 0, moins 29 jours : 1
(F15 : jamais l'heure réelle quand le test fixe l'heure). La fin se lit dans la fixture, pas dans
la sonde (F6).
"""
from __future__ import annotations

import http.client
import ssl
import threading
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from types import SimpleNamespace

import pytest

import review_tls
import sonde_relecture

FIXTURE = Path(__file__).parent / "fixtures" / "tls"
AUTORITE = str(FIXTURE / "autorite-de-test.pem")
SERVEUR = (FIXTURE / "serveur-de-test.pem", FIXTURE / "serveur-de-test-cle.pem")
AUTRE = (FIXTURE / "autre-de-test.pem", FIXTURE / "autre-de-test-cle.pem")
JOUR = 86_400
# `_test_decode_cert` lit le premier certificat du fichier : celui du serveur, pas l'autorité.
FIN = ssl.cert_time_to_seconds(ssl._ssl._test_decode_cert(str(SERVEUR[0]))["notAfter"])


@pytest.fixture
def serveur():
    """Rend `lancer(certificat, statut) -> port` : un `ServeurTLS` dans un fil, sur un port libre."""
    lances = []

    def lancer(certificat: tuple[Path, Path], statut: int = 200) -> int:
        class Repond(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(statut)
                self.end_headers()
                self.wfile.write(b"ok")

            def log_message(self, *args):
                pass

        contexte = review_tls.contexte_tls({review_tls.VAR_CERTIFICAT: str(certificat[0]),
                                            review_tls.VAR_CLE: str(certificat[1])})
        srv = review_tls.ServeurTLS(("127.0.0.1", 0), Repond, contexte)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        lances.append(srv)
        return srv.server_address[1]

    yield lancer
    for srv in lances:
        srv.shutdown()
        srv.server_close()


def test_sonde1_zero_sur_le_serveur_de_la_fixture(serveur):
    code, message = sonde_relecture.sonder(serveur(SERVEUR), AUTORITE, maintenant=FIN - 31 * JOUR)

    assert code == 0
    assert "31 jours" in message


def test_sonde1_un_sur_un_certificat_d_une_autre_autorite(serveur):
    code, _ = sonde_relecture.sonder(serveur(AUTRE), AUTORITE, maintenant=FIN - 31 * JOUR)

    assert code == 1


def test_sonde1_un_sur_un_500(serveur):
    code, message = sonde_relecture.sonder(serveur(SERVEUR, statut=500), AUTORITE,
                                           maintenant=FIN - 31 * JOUR)

    assert code == 1
    assert "500" in message


def test_sonde1_un_sous_trente_jours_de_la_fin(serveur):
    code, message = sonde_relecture.sonder(serveur(SERVEUR), AUTORITE, maintenant=FIN - 29 * JOUR)

    assert code == 1
    assert "29 jours" in message


def test_la_sonde_sans_autorite_sort_en_un_et_nomme_la_variable(monkeypatch, capsys):
    monkeypatch.delenv(sonde_relecture.VAR_AUTORITE, raising=False)

    assert sonde_relecture.main(["--port", "1"]) == 1
    assert sonde_relecture.VAR_AUTORITE in capsys.readouterr().err


def test_la_sonde_dit_les_jours_restants_a_l_heure_reelle(serveur, monkeypatch, capsys):
    monkeypatch.setenv(sonde_relecture.VAR_AUTORITE, AUTORITE)

    assert sonde_relecture.main(["--port", str(serveur(SERVEUR))]) == 0
    assert "jours" in capsys.readouterr().out


def test_sonde1_une_autorite_illisible_est_nommee_et_n_accuse_pas_la_relecture():
    code, message = sonde_relecture.sonder(1, str(FIXTURE / "absente.pem"))

    assert code == 1
    assert sonde_relecture.VAR_AUTORITE in message
    assert "ne répond pas" not in message


def test_sonde1_le_delai_de_la_sonde_depasse_la_borne_de_silence_du_serveur(serveur, monkeypatch):
    """T1-3 : derrière une connexion muette (10 s), la sonde attend sa poignée sans rougir."""
    delais = []
    vraie = http.client.HTTPSConnection

    def espionne(*args, **kwargs):
        delais.append(kwargs["timeout"])
        return vraie(*args, **kwargs)

    # Le module est remplacé, pas la classe : `HTTPSConnection` s'appelle elle-même par `super()`.
    client = SimpleNamespace(HTTPSConnection=espionne, HTTPException=http.client.HTTPException)
    monkeypatch.setattr(sonde_relecture, "http", SimpleNamespace(client=client))

    sonde_relecture.sonder(serveur(SERVEUR), AUTORITE, maintenant=FIN - 31 * JOUR)

    assert delais and min(delais) > 2 * review_tls.DELAI_SECONDES
