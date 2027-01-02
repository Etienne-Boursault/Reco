"""Qobuz — lire une page par Obscura piloté, au nom honnête (plan `pr-liens-qobuz-pages`, v4, tranche T1).

POURQUOI UN NAVIGATEUR (NAVIGATEUR B, NAVIGATEUR-2 A, 17 et 18/12/2026)
------------------------------------------------------------------------
Qobuz refuse (403, Akamai) tout ce qui n'est pas un navigateur. Étienne accepte le
navigateur à deux conditions : qu'il dise son nom dans tout ce qu'il envoie de lui-même,
et qu'au premier refus on s'arrête. Obscura (`obscura serve`, 0.2.6) est piloté en CDP
sur une socket ; aucune bibliothèque WebSocket (§ 0 du plan : rien d'autre ne se télécharge).

CE QUE LE LECTEUR FAIT, ET POURQUOI (sonde T0 du 18/12/2026, serveur local puis Qobuz)
-------------------------------------------------------------------------------------
- `--user-agent` donne notre nom à la page ; `Network.setExtraHTTPHeaders` le donne à
  `Sec-CH-UA` (sans lui, Obscura envoie « Google Chrome »). Les deux sont posés sur chaque onglet.
- `Network.setBlockedURLs(["*"])` arrête toute sous-ressource (feuille de style, image, script,
  `fetch`) et laisse passer le document ; `Fetch.failRequest` n'y suffisait pas (vu en T0).
- Obscura suit seul les redirections du document, sans qu'aucun événement CDP ne les montre :
  on ne les bloque pas, on juge l'adresse finale (`location.href`) ; l'échéance borne une boucle.
- Un onglet neuf par page, fermé après (`Target.closeTarget`) ; rien n'est gardé d'une page à l'autre. Chez
  Obscura 0.2.6 les onglets sont propres à la connexion (vu en T1) : une connexion par page.
- Raccourci : un script de la page peut lire « Google Chrome » dans `navigator` et l'envoyer ;
  Étienne l'accepte (NAVIGATEUR-2 A). Un SIGKILL du processus Python, hors conteneur, laisse `serve`
  orphelin : dans la chaîne, la fin du conteneur de l'étape emporte tout (T4, 26/12/2026 : lu dans
  `lancer_etape` de `commun-v2.sh`, `docker compose run --rm`, un conteneur par étape, arrêté si la borne coupe ;
  non joué sur venus).

L'ÉTAT DE L'ÉTAPE (ARRET A, BUDGET A, 18/12/2026)
-------------------------------------------------
`PAGES` est ce que partagent tous les `run` d'une étape de la chaîne (comme `PROCESSUS`) : le
temps dépensé, l'arrêt et sa cause, les pages `inconnue` de suite, le `serve` lancé. Un refus
ferme B pour le reste de l'étape ; rien n'est écrit sur le disque, l'étape suivante réessaie.
"""
from __future__ import annotations

import atexit
import base64
import hashlib
import json
import os
import re
import shutil
import signal
import socket
import struct
import subprocess
import tempfile
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, NamedTuple
from urllib.parse import urlsplit

from boutique_matching import titre_de_defi
from common import log
from music_links_qobuz import chemin_qobuz
from qobuz_musicbrainz import USER_AGENT

#: Chemin du binaire ; absent, le nom `obscura` est cherché sur le PATH.
ENV_BINAIRE = "RECO_OBSCURA"
#: Interrupteur de B, lu une fois par passage par l'appelant (R-14) ; absent, B est allumée (MARCHE B).
ENV_SWITCH = "RECO_QOBUZ_PAGES"
HOTE_QOBUZ = "www.qobuz.com"
SEC_CH_UA = f'"{USER_AGENT.split("/")[0]}";v="1"'
ECHEANCE = 45.0
DEMARRAGE = 20.0
FERMETURE = 5.0
ECART = 5.0
BUDGET_ETAPE = 300.0
INCONNUES_DE_SUITE = 3
_TAILLE_MAX = 64 * 1024 * 1024

# Sort d'une page (table P).
ALBUM, ARTISTE, RECHERCHE, INTROUVABLE, INCONNUE, REFUS = (
    "album", "artiste", "recherche", "introuvable", "inconnue", "refus")
# Cause dite d'une fermeture de B (table O) ; la `qobuz-non-lu` du rapport la reprend.
CAUSE_COUPEE = "pages Qobuz coupées"
CAUSE_ABSENT = "navigateur absent"
CAUSE_REFUS = "Qobuz a refusé"
CAUSE_ILLISIBLE = "page illisible"
CAUSE_BUDGET = "budget de l'étape"

_RE_JSON_LD = re.compile(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)
_RE_OG_ARTISTE = re.compile(r'<meta\s+property="og:type"\s+content="artist"', re.IGNORECASE)
# « Aucun résultat pour » seul figure dans le gabarit de la barre de recherche de TOUTES les pages (vu en T1 sur les
# pages de T0) : le marqueur d'une recherche vide est le titre de son état vide.
_MARQUE_VIDE = 'class="EmptyStateTitle">Aucun résultat pour'
_RE_RECHERCHE = re.compile(r"/[a-z]{2}-[a-z]{2}/search/.+")
_EVENEMENTS = frozenset({"Network.responseReceived", "Page.loadEventFired"})
_LIRE = "JSON.stringify({h: location.href, html: document.documentElement.outerHTML})"


class Page(NamedTuple):
    """Ce qu'une lecture rend : le sort (table P), l'adresse finale, l'identifiant lu dans elle, le HTML."""

    sort: str
    adresse: str = ""
    ident: str = ""
    html: str = ""


class Echeance(Exception):
    """L'échéance de la page est dépassée (P1)."""


class ErreurCdp(Exception):
    """Obscura a répondu à une commande par une erreur."""


# ===== Un client WebSocket minimal (RFC 6455) ================================
_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


class _Ws:
    """Texte seul, trames masquées à l'envoi, fragments recollés ; chaque lecture reçoit le temps qui reste."""

    def __init__(self, hote: str, port: int, chemin: str, fin: float) -> None:
        self.fin, self.tampon = fin, bytearray()
        self.sock = socket.create_connection((hote, port), timeout=self._reste())
        cle = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET {chemin} HTTP/1.1\r\nHost: {hote}:{port}\r\nUpgrade: websocket\r\n"
                           f"Connection: Upgrade\r\nSec-WebSocket-Key: {cle}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        entete = self._jusqua(b"\r\n\r\n").decode("latin-1")
        attendu = base64.b64encode(hashlib.sha1((cle + _GUID).encode(), usedforsecurity=False).digest()).decode()
        if " 101 " not in entete.split("\r\n")[0] or f"accept: {attendu}".lower() not in entete.lower():
            self.sock.close()
            raise ConnectionError("poignée de main WebSocket refusée")

    def _reste(self) -> float:
        reste = self.fin - time.monotonic()
        if reste <= 0:
            raise Echeance
        return reste

    def _plus(self) -> None:
        self.sock.settimeout(self._reste())
        try:
            morceau = self.sock.recv(65536)
        except TimeoutError as exc:
            raise Echeance from exc
        if not morceau:
            raise ConnectionError("connexion fermée")
        self.tampon += morceau

    def _jusqua(self, borne: bytes) -> bytes:
        while (i := self.tampon.find(borne)) < 0:
            self._plus()
        sortie = bytes(self.tampon[:i + len(borne)])
        del self.tampon[:i + len(borne)]
        return sortie

    def _lire(self, n: int) -> bytes:
        if n > _TAILLE_MAX:
            raise ConnectionError("trame trop grande")
        while len(self.tampon) < n:
            self._plus()
        sortie = bytes(self.tampon[:n])
        del self.tampon[:n]
        return sortie

    def _trame(self, code: int, donnee: bytes) -> None:
        n = len(donnee)
        tete = (bytes([0x80 | code, 0x80 | n]) if n < 126 else bytes([0x80 | code, 0x80 | 126]) + struct.pack(">H", n)
                if n < 65536 else bytes([0x80 | code, 0x80 | 127]) + struct.pack(">Q", n))
        masque = os.urandom(4)
        self.sock.settimeout(self._reste())
        self.sock.sendall(tete + masque + bytes(b ^ masque[i % 4] for i, b in enumerate(donnee)))

    def envoyer(self, texte: str) -> None:
        self._trame(0x1, texte.encode())

    def recevoir(self) -> str:
        morceaux: list[bytes] = []
        while True:
            b0, b1 = self._lire(2)
            n = b1 & 0x7F
            n = struct.unpack(">H", self._lire(2))[0] if n == 126 else struct.unpack(">Q", self._lire(8))[0] if n == 127 else n
            donnee = self._lire(n)
            code = b0 & 0x0F
            if code == 0x8:
                raise ConnectionError("connexion fermée par Obscura")
            if code == 0x9:
                self._trame(0xA, donnee)
            elif code in (0x0, 0x1):
                morceaux.append(donnee)
                if b0 & 0x80:
                    return b"".join(morceaux).decode()

    def fermer(self) -> None:
        self.sock.close()


class _Cdp:
    """Une connexion CDP : les commandes attendent leur réponse et rangent les événements qui servent."""

    def __init__(self, ws: _Ws) -> None:
        self.ws, self.n, self.session = ws, 0, None
        self.evenements: list[dict[str, Any]] = []

    def appeler(self, methode: str, params: dict[str, Any] | None = None, *, onglet: bool = True) -> dict[str, Any]:
        self.n += 1
        message = {"id": self.n, "method": methode, "params": params or {}}
        if onglet and self.session:
            message["sessionId"] = self.session
        self.ws.envoyer(json.dumps(message))
        while True:
            r = json.loads(self.ws.recevoir())
            if r.get("id") == self.n:
                if "error" in r:
                    raise ErreurCdp(f"{methode} : {r['error']}")
                return r.get("result", {})
            if r.get("method") in _EVENEMENTS:
                self.evenements.append(r)


# ===== Le sort d'une page (table P) ==========================================
def _types_json_ld(html: str) -> set[str]:
    """Les `@type` de premier niveau des blocs JSON-LD de la page (un bloc illisible est ignoré)."""
    types: set[str] = set()
    for bloc in _RE_JSON_LD.findall(html):
        try:
            objet = json.loads(bloc)
        except ValueError:
            continue
        for o in objet if isinstance(objet, list) else [objet]:
            t = o.get("@type") if isinstance(o, dict) else None
            types.update(t if isinstance(t, list) else [t] if isinstance(t, str) else [])
    return types


def reconnaitre(code: int | None, adresse: str, html: str) -> Page:
    """Le sort de la page lue : la table P (P2 à P9) du plan ; la première ligne vraie gagne (F2, une seule règle)."""
    if code in (403, 429) or titre_de_defi(html):  # P2
        log.warning("  Qobuz : page refusée (%s) : %s", f"HTTP {code}" if code in (403, 429) else "page de défi", adresse)  # F4
        return Page(REFUS, adresse)
    coupe = urlsplit(adresse)
    if coupe.scheme != "https" or coupe.netloc != HOTE_QOBUZ:  # P3 : Obscura a suivi une redirection hors de Qobuz
        return Page(INCONNUE, adresse)
    if code == 404:  # P4
        return Page(INTROUVABLE, adresse)
    if code != 200 or not html.strip():  # P5
        return Page(INCONNUE, adresse)
    chemin = chemin_qobuz(adresse)
    if chemin:  # P6, ou P8 si les marqueurs manquent
        if chemin.kind == "album" and "MusicAlbum" in _types_json_ld(html):
            return Page(ALBUM, adresse, chemin.ident, html)
        if chemin.kind == "artist" and _RE_OG_ARTISTE.search(html):
            return Page(ARTISTE, adresse, chemin.ident, html)
        return Page(INCONNUE, adresse)
    if _RE_RECHERCHE.fullmatch(coupe.path) and ("SearchResultsPage" in _types_json_ld(html) or _MARQUE_VIDE in html):  # P7
        return Page(RECHERCHE, adresse, "", html)
    return Page(INCONNUE, adresse)  # P9


# ===== Le processus `obscura serve` ==========================================
class _Serve:
    """Un `obscura serve` lancé : son processus, son dossier temporaire, où le joindre."""

    def __init__(self, processus: subprocess.Popen[bytes], dossier: Path, hote: str, port: int, chemin: str) -> None:
        self.processus, self.dossier = processus, dossier
        self.hote, self.port, self.chemin = hote, port, chemin
        self.incertain = False

    def tuer(self) -> None:
        """Tue `serve` et ses enfants (le groupe sur Linux, `taskkill /T` sur Windows), puis efface son dossier temporaire."""
        try:
            if os.name == "nt":  # pragma: no cover - joué sur Windows seulement ; la couverture se mesure sur Linux
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.processus.pid)], capture_output=True, check=False)
            else:
                os.killpg(self.processus.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass  # déjà mort
        self.processus.wait()
        shutil.rmtree(self.dossier, ignore_errors=True)


def _lancer(options: tuple[str, ...]) -> _Serve | None:
    """Lance `obscura serve` (port libre, agent à notre nom) ; None, et le journal dit pourquoi, s'il ne démarre pas."""
    binaire = os.environ.get(ENV_BINAIRE) or "obscura"
    dossier = Path(tempfile.mkdtemp(prefix="reco-obscura-"))
    pret = dossier / "pret.json"
    commande = [binaire, "serve", "--port", "0", "--user-agent", USER_AGENT, "--storage-dir", str(dossier / "stock"),
                "--quiet", "--ready-file", str(pret), *options]
    systeme = ({"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW}  # type: ignore[attr-defined]
               if os.name == "nt" else {"start_new_session": True})
    try:
        processus = subprocess.Popen(commande, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL, **systeme)
    except OSError as exc:
        log.error("  Qobuz : navigateur absent (%s : %s)", binaire, type(exc).__name__)
        shutil.rmtree(dossier, ignore_errors=True)
        return None
    fin = time.monotonic() + DEMARRAGE
    while time.monotonic() < fin and processus.poll() is None:
        try:
            pret_json = json.loads(pret.read_text(encoding="utf-8"))
            return _Serve(processus, dossier, pret_json["host"], int(pret_json["port"]), pret_json["websocket_path"])
        except (OSError, ValueError, KeyError):
            time.sleep(0.1)
    log.error("  Qobuz : `obscura serve` ne démarre pas en %.0f s", DEMARRAGE)
    _Serve(processus, dossier, "", 0, "").tuer()
    return None


def _lire_onglet(serve: _Serve, url: str, fin: float) -> tuple[int | None, str, str]:
    """Un onglet neuf : en-têtes à notre nom, sous-ressources bloquées, `url` chargée ; code, adresse finale, HTML.

    Chez Obscura 0.2.6 l'onglet vit et meurt avec sa connexion (vu en T1) : une connexion par page, et `closeTarget`
    avant de la couper, pour qu'un navigateur dont les onglets survivraient n'en accumule pas. Si la fermeture échoue
    (échéance, connexion rompue), l'état de `serve` est incertain : l'appelant le tue.
    """
    cible = None
    cdp = _Cdp(_Ws(serve.hote, serve.port, serve.chemin, fin))
    try:
        cible = cdp.appeler("Target.createTarget", {"url": "about:blank"}, onglet=False)["targetId"]
        cdp.session = cdp.appeler("Target.attachToTarget", {"targetId": cible, "flatten": True}, onglet=False)["sessionId"]
        cdp.appeler("Network.enable")
        cdp.appeler("Network.setBlockedURLs", {"urls": ["*"]})
        cdp.appeler("Network.setExtraHTTPHeaders", {"headers": {"Sec-CH-UA": SEC_CH_UA, "Accept-Language": "fr-FR,fr;q=0.9"}})
        cdp.appeler("Page.enable")
        cdp.appeler("Page.navigate", {"url": url})
        lu = json.loads(cdp.appeler("Runtime.evaluate", {"expression": _LIRE, "returnByValue": True})["result"]["value"])
        reponses = [e["params"]["response"] for e in cdp.evenements
                    if e["method"] == "Network.responseReceived" and e["params"].get("type") == "Document"]
        return (reponses[-1].get("status") if reponses else None), lu["h"], lu["html"]
    finally:
        try:
            if cible is None:
                raise ConnectionError("aucun onglet à fermer")
            cdp.ws.fin = time.monotonic() + FERMETURE
            cdp.appeler("Target.closeTarget", {"targetId": cible}, onglet=False)
        except Exception as exc:  # noqa: BLE001 - l'état d'Obscura est incertain, quelle que soit la cause
            log.warning("  Qobuz : onglet non fermé (%s), `serve` sera relancé", type(exc).__name__)
            serve.incertain = True
        cdp.ws.fermer()


# ===== L'état de l'étape (ARRET A, BUDGET A) =================================
@dataclass
class EtatPages:
    """Ce que partagent tous les `run` d'une étape : le temps dépensé, l'arrêt et sa cause, le `serve` lancé.

    Un refus, trois pages `inconnue` de suite ou un navigateur absent ferment B pour le reste de l'étape ; l'étape
    suivante (un autre processus) réessaie. Horloge, attente et échéance s'injectent (F15) ; `options` ajoute des
    options à `obscura serve` (les tests ajoutent `--allow-private-network`, jamais le code livré).
    """

    depense: float = 0.0
    arret: str = ""
    inconnues: int = 0
    dernier_fin: float | None = None
    serve: _Serve | None = None
    options: tuple[str, ...] = ()
    echeance: float = ECHEANCE
    horloge: Callable[[], float] = time.monotonic
    attente: Callable[[float], None] = time.sleep
    _ancien_sigterm: Any = None

    def fermeture(self, actif: bool = True, budget: float = BUDGET_ETAPE) -> str | None:
        """La table O : la cause qui ferme B, ou None si elle est ouverte. `actif` est `RECO_QOBUZ_PAGES`, lu par l'appelant."""
        if not actif:  # O1, pour le passage seul
            return CAUSE_COUPEE
        if self.arret:  # O2 et O3, pour l'étape
            return self.arret
        return CAUSE_BUDGET if self.depense >= budget else None  # O4, sinon O5

    def compter(self, sort: str) -> None:
        """Le sort d'une page, pour l'arrêt : un refus ferme B ; trois `inconnue` de suite aussi."""
        if sort == REFUS:
            self.arret = self.arret or CAUSE_REFUS
        elif sort == INCONNUE:
            self.inconnues += 1
            if self.inconnues >= INCONNUES_DE_SUITE:
                self.arret = self.arret or CAUSE_ILLISIBLE
        else:
            self.inconnues = 0

    def lire(self, url: str) -> Page:
        """Lit une page (5 s après la précédente, 45 s au plus) ; le sort est compté pour l'arrêt, le temps pour le budget."""
        if self.serve is None and not self._demarrer():
            return Page(INCONNUE)
        if self.dernier_fin is not None:
            self.attente(max(0.0, ECART - (self.horloge() - self.dernier_fin)))
        debut = self.horloge()
        try:
            page = reconnaitre(*_lire_onglet(self.serve, url, time.monotonic() + self.echeance))
        except Exception as exc:  # noqa: BLE001 - P1 : échéance ou exception, la page est `inconnue`
            log.warning("  Qobuz : page non lue (%s)", type(exc).__name__)
            page = Page(INCONNUE)
        if self.serve.incertain:
            self.arreter()
        self.depense += self.horloge() - debut
        self.dernier_fin = self.horloge()
        self.compter(page.sort)
        return page

    def _demarrer(self) -> bool:
        self.serve = _lancer(self.options)
        if self.serve is None:  # O2
            self.arret = self.arret or CAUSE_ABSENT
            return False
        atexit.register(self.arreter)
        if threading.current_thread() is threading.main_thread():
            self._ancien_sigterm = signal.signal(signal.SIGTERM, self._sur_sigterm)
        return True

    def arreter(self) -> None:
        """Tue `serve` en entier et efface son dossier ; rend le signal à son gestionnaire d'avant. Sans effet si rien ne tourne."""
        if self.serve is not None:
            self.serve.tuer()
            self.serve = None
            atexit.unregister(self.arreter)
            if threading.current_thread() is threading.main_thread() and signal.getsignal(signal.SIGTERM) == self._sur_sigterm:
                signal.signal(signal.SIGTERM, self._ancien_sigterm if self._ancien_sigterm is not None else signal.SIG_DFL)

    def _sur_sigterm(self, signum: int, frame: Any) -> None:
        ancien = self._ancien_sigterm
        self.arreter()
        if callable(ancien):
            ancien(signum, frame)
        elif ancien != signal.SIG_IGN:  # SIG_DFL : le signal reprend son cours et termine le processus
            os.kill(os.getpid(), signum)


PAGES = EtatPages()
