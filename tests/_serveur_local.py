"""Un serveur HTTP local (127.0.0.1) qui note tout ce qu'on lui envoie, pour les tests du lecteur Qobuz.

Aucun test ne lit qobuz.com ni un vrai site : Obscura (lancé avec `--allow-private-network`) vient ici.
`vus` garde, pour chaque requête reçue, son chemin et ses en-têtes (clés en minuscules).
"""
from __future__ import annotations

import http.server
import threading
from typing import Any


class ServeurLocal:
    """`routes[chemin] = (statut, en-têtes, corps, délai)` ; un chemin absent répond 404. Le délai est interrompu par `arreter`."""

    def __init__(self) -> None:
        self.vus: list[tuple[str, dict[str, str]]] = []
        self.routes: dict[str, tuple[int, dict[str, str], bytes, float]] = {}
        self._libere = threading.Event()
        serveur = self

        class Gestionnaire(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_a: Any) -> None:
                pass

            def do_GET(self) -> None:
                serveur.vus.append((self.path, {k.lower(): v for k, v in self.headers.items()}))
                statut, entetes, corps, delai = serveur.routes.get(self.path, (404, {}, b"", 0.0))
                if delai:
                    serveur._libere.wait(delai)
                self.send_response(statut)
                for cle, valeur in {"Content-Type": "text/html; charset=utf-8", **entetes}.items():
                    self.send_header(cle, valeur)
                self.send_header("Content-Length", str(len(corps)))
                self.end_headers()
                try:
                    self.wfile.write(corps)
                except OSError:
                    pass  # le lecteur a coupé avant la fin (échéance) : c'est ce que certains tests provoquent

        self._http = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Gestionnaire)
        self._http.daemon_threads = True
        threading.Thread(target=self._http.serve_forever, daemon=True).start()
        self.port = self._http.server_address[1]

    def url(self, chemin: str) -> str:
        return f"http://127.0.0.1:{self.port}{chemin}"

    def chemins(self) -> list[str]:
        return [chemin for chemin, _ in self.vus]

    def arreter(self) -> None:
        self._libere.set()
        self._http.shutdown()
        self._http.server_close()
