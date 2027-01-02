"""Le client de l'écoute par la socket Unix (PR-ATELIER, tranche D2b, 25/11 ; ATELIER-D16, S-2 ; essai SOC-3).

- SOC-3 : hors Windows, le client ne retombe jamais sur TCP. Un serveur TCP écoute l'ancien port, l'écoute
  est absente (socket absente, ou restée d'un arrêt brutal) : le client rend « l'écoute ne répond pas »
  et le serveur TCP n'a reçu aucune connexion. Même chose avec le port seul : TCP n'est pas tenté.
- Un aller-retour par une vraie socket (un double `http.server` sur `AF_UNIX`) : la route et le jeton
  voyagent dans l'en-tête, comme par le port ; un autre jeton rend 401.
- La configuration : la variable de la socket est un chemin absolu hors Windows ; sous `win32`, le
  port reste la règle et la socket est ignorée, jamais contactée (H12, T1-8). La plateforme s'injecte : ces cas tournent partout.

Les tests qui ouvrent une socket Unix sautent hors de Linux (échec sous `RECO_ATELIER_LINUX_EXIGE=1`).
Le chemin de la socket vit dans `tmp_path`, jamais une valeur de l'hôte. Aucune horloge (F15).
"""
# ruff: noqa: F811 (la fixture `journal`, importée, est demandée par son nom)
from __future__ import annotations

import socket
import socketserver
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

import client_publieur as cp
from atelier_linux import exiger_linux
from test_client_publieur import ACCORD, JETON, SOURCE, journal, octets  # noqa: F401 (la fixture)

AUTRE_JETON = "A" * 43
INJOIGNABLE = "l’écoute ne répond pas : elle redémarre, ou elle est arrêtée"


def _environ(tmp_path: Path, jeton: str = JETON, **en_plus: str) -> dict[str, str]:
    f = tmp_path / "jeton"
    f.write_bytes((jeton + "\n").encode("utf-8"))
    return {cp.VAR_JETON: str(f), cp.VAR_SOURCE: SOURCE, **en_plus}


class _Ecoute:
    """Une écoute d'essai sur une socket Unix : elle exige `JETON` (sinon 401 `jeton`), garde ce qu'elle reçoit."""

    def __init__(self, chemin: Path):
        self.recues: list[tuple[str, str | None, bytes]] = []
        self.retenue: threading.Event | None = None  # si posé, l'écoute répond au bout de 10 s au plus
        ecoute = self

        class Gestion(BaseHTTPRequestHandler):
            def do_POST(self):
                corps = self.rfile.read(int(self.headers["Content-Length"]))
                ecoute.recues.append((self.path, self.headers.get("Authorization"), corps))
                if ecoute.retenue is not None:
                    ecoute.retenue.wait(10)
                bon = self.headers.get("Authorization") == f"Bearer {JETON}"
                statut, rendu = (200, octets("lever-fait.json")) if bon else (401, b'{"erreur":"jeton"}')
                self.send_response(statut)
                self.send_header("Content-Length", str(len(rendu)))
                self.end_headers()
                self.wfile.write(rendu)

            def log_message(self, *args):
                pass

        class Serveur(ThreadingHTTPServer):
            address_family = socket.AF_UNIX  # hors de la classe de module : cet attribut n'existe pas sous Windows

            def server_bind(self):
                socketserver.TCPServer.server_bind(self)  # `HTTPServer.server_bind` lit un couple (hôte, port)
                self.server_name, self.server_port = "localhost", 0

        self.serveur = Serveur(str(chemin), Gestion)
        self.fil = threading.Thread(target=self.serveur.serve_forever, daemon=True)
        self.fil.start()

    def fermer(self) -> None:
        if self.retenue is not None:
            self.retenue.set()
        self.serveur.shutdown()
        self.serveur.server_close()
        self.fil.join(5)


@pytest.fixture
def ecoute_unix(tmp_path):
    exiger_linux()
    e = _Ecoute(tmp_path / "ecoute.sock")
    yield e
    e.fermer()


@pytest.fixture
def ancien_port():
    """Un serveur TCP qui écoute l'ancien port : une connexion, même sans `accept`, attend dans sa file."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        yield s


def _aucune_connexion(s: socket.socket) -> bool:
    s.setblocking(False)
    try:
        s.accept()
    except BlockingIOError:
        return True
    return False


# --- l'aller-retour par la socket ----------------------------------------------------------------------------------


def test_soc_aller_retour_par_la_socket_la_route_et_le_jeton_dans_l_en_tete(tmp_path, ecoute_unix, journal):
    environ = _environ(tmp_path, **{cp.VAR_SOCKET: str(tmp_path / "ecoute.sock")})
    r = cp.appeler("/lever", {"blocage": "x"}, environ, "linux")
    assert (r.conduite, r.texte) == ("suite", "BLOQUE-ECHECS-REMISE levé")
    assert ecoute_unix.recues == [("/lever", f"Bearer {JETON}", b'{"blocage": "x"}')]
    assert JETON not in journal.text and str(tmp_path) not in journal.text


def test_soc_la_borne_vaut_aussi_par_la_socket(tmp_path, ecoute_unix, journal, monkeypatch):
    monkeypatch.setitem(cp.BORNES, "/lever", 1)
    ecoute_unix.retenue = threading.Event()  # l'écoute répond au bout de 10 s, bien après la borne
    r = cp.appeler("/lever", {}, _environ(tmp_path, **{cp.VAR_SOCKET: str(tmp_path / "ecoute.sock")}), "linux")
    assert (r.conduite, r.texte, r.retentable) == ("attendre", "l’état se relit à l’actualisation", False)
    assert "pas de réponse" in journal.text


def test_soc_un_autre_jeton_est_refuse_par_l_ecoute(tmp_path, ecoute_unix, journal):
    environ = _environ(tmp_path, AUTRE_JETON, **{cp.VAR_SOCKET: str(tmp_path / "ecoute.sock")})
    r = cp.appeler("/lever", {}, environ, "linux")
    assert (r.conduite, r.texte) == ("erreur", ACCORD)
    assert [x[1] for x in ecoute_unix.recues] == [f"Bearer {AUTRE_JETON}"]
    assert AUTRE_JETON not in journal.text


# --- SOC-3 : jamais TCP --------------------------------------------------------------------------------------------


def _socket_restee(chemin: Path) -> None:
    """Une socket restée d'un arrêt brutal : le fichier existe, personne n'écoute."""
    with socket.socket(socket.AF_UNIX) as s:
        s.bind(str(chemin))


@pytest.mark.parametrize("etat", ["absente", "restee"])
def test_soc3_l_ecoute_absente_le_client_ne_retombe_pas_sur_tcp(tmp_path, ancien_port, journal, monkeypatch, etat):
    exiger_linux()
    monkeypatch.setitem(cp.BORNES, "/lever", 3)  # un client qui tenterait TCP attendrait en vain : la borne fait échouer le test vite
    chemin = tmp_path / "ecoute.sock"
    if etat == "restee":
        _socket_restee(chemin)
    environ = _environ(tmp_path, **{cp.VAR_SOCKET: str(chemin), cp.VAR_PORT: str(ancien_port.getsockname()[1])})
    r = cp.appeler("/lever", {}, environ, "linux")
    assert (r.conduite, r.texte, r.retentable) == ("attendre", INJOIGNABLE, True)
    assert "connexion refusée" in journal.text and str(chemin) not in journal.text
    assert _aucune_connexion(ancien_port)


@pytest.mark.parametrize("erreur", [PermissionError, OSError])
def test_soc3_toute_erreur_de_connect_veut_dire_rien_n_est_parti(tmp_path, journal, monkeypatch, erreur):
    """T1-2 (revue 1) : droit refusé, chemin trop long, ce n'est pas une réponse perdue : rien n'est parti, retentable.
    La socket est une doublure : le cas tourne partout, et le chemin (dans le texte de l'erreur) ne va pas au journal."""
    chemin = "/ecoute/ecoute.sock"  # absolu au sens POSIX, même sous Windows ; rien n'est ouvert

    class Doublure:
        def settimeout(self, borne):
            pass

        def connect(self, cible):
            raise erreur(88, "refus", str(cible))  # 88 : aucun nom propre, `OSError(88)` reste une `OSError`

        def close(self):
            pass

    monkeypatch.setattr(cp.socket, "AF_UNIX", 1, raising=False)
    monkeypatch.setattr(cp.socket, "socket", lambda *args: Doublure())
    r = cp.appeler("/lever", {}, _environ(tmp_path, **{cp.VAR_SOCKET: str(chemin)}), "linux")
    assert (r.conduite, r.texte, r.retentable) == ("attendre", INJOIGNABLE, True)
    assert "connexion refusée" in journal.text and erreur.__name__ in journal.text and str(chemin) not in journal.text


def test_soc3_le_port_seul_hors_windows_n_est_pas_tente(tmp_path, ancien_port, journal, monkeypatch):
    monkeypatch.setitem(cp.BORNES, "/lever", 3)
    environ = _environ(tmp_path, **{cp.VAR_PORT: str(ancien_port.getsockname()[1])})
    r = cp.appeler("/lever", {}, environ, "linux")
    assert (r.conduite, r.texte) == ("erreur", "écran mal configuré : RECO_PUBLICATION_ECOUTE_SOCKET")
    assert "RECO_PUBLICATION_ECOUTE_SOCKET" in journal.text
    assert _aucune_connexion(ancien_port)


# --- la configuration, plateforme injectée -------------------------------------------------------------------------


@pytest.mark.parametrize("valeur", ["", "ecoute.sock", "./ecoute.sock", "ecoute/ecoute.sock"])
def test_soc_hors_windows_la_socket_est_un_chemin_absolu(tmp_path, journal, valeur):
    r = cp.appeler("/lever", {}, _environ(tmp_path, **{cp.VAR_SOCKET: valeur}), "linux")
    assert (r.conduite, r.texte) == ("erreur", "écran mal configuré : RECO_PUBLICATION_ECOUTE_SOCKET")
    if valeur:
        assert valeur not in r.texte and valeur not in journal.text


def test_soc_sous_windows_la_socket_seule_ne_suffit_pas_le_port_est_dit_manquant(tmp_path, journal):
    r = cp.appeler("/lever", {}, _environ(tmp_path, **{cp.VAR_SOCKET: "/ecoute/ecoute.sock"}), "win32")
    assert (r.conduite, r.texte) == ("erreur", "écran mal configuré : RECO_PUBLICATION_ECOUTE_PORT")


def test_soc_sous_windows_la_socket_posee_avec_le_port_n_est_jamais_contactee(tmp_path, journal, monkeypatch):
    """T1-8 (revue 1) : le port est la règle, la socket est ignorée (H12) ; le port ci-dessous n'écoute personne."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]  # libéré à la sortie : la connexion est refusée

    def interdite(*args):
        raise AssertionError("la socket ne doit pas être ouverte sous win32")

    monkeypatch.setattr(cp, "_ConnexionSocket", interdite)
    environ = _environ(tmp_path, **{cp.VAR_SOCKET: "/ecoute/ecoute.sock", cp.VAR_PORT: str(port)})
    r = cp.appeler("/lever", {}, environ, "win32")
    assert (r.conduite, r.texte, r.retentable) == ("attendre", INJOIGNABLE, True)


def test_soc_la_plateforme_par_defaut_est_celle_du_processus(tmp_path, monkeypatch, journal):
    monkeypatch.setattr(cp.sys, "platform", "win32")
    r = cp.appeler("/lever", {}, _environ(tmp_path))
    assert r.texte == "écran mal configuré : RECO_PUBLICATION_ECOUTE_PORT"
    monkeypatch.setattr(cp.sys, "platform", "linux")
    r = cp.appeler("/lever", {}, _environ(tmp_path))
    assert r.texte == "écran mal configuré : RECO_PUBLICATION_ECOUTE_SOCKET"
