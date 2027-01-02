"""Le client WebSocket, le pilotage CDP et la fin sur signal de `qobuz_obscura`, sans navigateur (PR 6b, T1).

Ce fichier existe à côté de `test_qobuz_obscura.py` parce que celui-ci, avec les cas du vrai Obscura, approche les 500
lignes de la garde F9. Le faux serveur parle RFC 6455 à la main : aucune bibliothèque, comme le client.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import signal
import socket
import struct
import threading
import time

import pytest

import qobuz_obscura as qo

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def trame(code: int, donnee: bytes, *, fin: bool = True, tete_longue: int | None = None) -> bytes:
    """Une trame du serveur (jamais masquée)."""
    n = len(donnee)
    premier = (0x80 if fin else 0) | code
    if tete_longue == 127 or n >= 65536:
        return bytes([premier, 127]) + struct.pack(">Q", n) + donnee
    if tete_longue == 126 or n >= 126:
        return bytes([premier, 126]) + struct.pack(">H", n) + donnee
    return bytes([premier, n]) + donnee


class FauxWs:
    """Accepte une connexion, fait la poignée de main (ou la refuse), puis laisse le test scripter la suite."""

    def __init__(self, scenario, *, accept_faux: bool = False, statut: str = "101 Switching Protocols") -> None:
        self.recus: list[tuple[int, bool, bytes]] = []  # (code, masqué, charge) des trames reçues du client
        self.scenario, self.accept_faux, self.statut = scenario, accept_faux, statut
        self.pong_lu = threading.Event()
        self.ecoute = socket.socket()
        self.ecoute.bind(("127.0.0.1", 0))
        self.ecoute.listen(1)
        self.port = self.ecoute.getsockname()[1]
        self.fils = threading.Thread(target=self._servir, daemon=True)
        self.fils.start()

    def _servir(self) -> None:
        conn, _ = self.ecoute.accept()
        with conn:
            requete = b""
            while b"\r\n\r\n" not in requete:
                requete += conn.recv(4096)
            cle = next(ligne.split(": ")[1] for ligne in requete.decode().split("\r\n") if ligne.lower().startswith("sec-websocket-key"))
            accept = "faux" if self.accept_faux else base64.b64encode(hashlib.sha1((cle + GUID).encode(), usedforsecurity=False).digest()).decode()
            conn.sendall(f"HTTP/1.1 {self.statut}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n".encode())
            if self.statut.startswith("101"):
                try:
                    self.scenario(self, conn)
                except OSError:
                    pass

    def lire_client(self, conn) -> tuple[int, bytes]:
        """Lit une trame du client, la démasque, la note (avec : était-elle masquée ?)."""
        def n_octets(n):
            tampon = b""
            while len(tampon) < n:
                morceau = conn.recv(n - len(tampon))
                if not morceau:
                    raise OSError
                tampon += morceau
            return tampon
        b0, b1 = n_octets(2)
        n = b1 & 0x7F
        n = struct.unpack(">H", n_octets(2))[0] if n == 126 else struct.unpack(">Q", n_octets(8))[0] if n == 127 else n
        masque = n_octets(4) if b1 & 0x80 else b""
        charge = n_octets(n)
        if masque:
            charge = bytes(c ^ masque[i % 4] for i, c in enumerate(charge))
        self.recus.append((b0 & 0x0F, bool(b1 & 0x80), charge))
        return b0 & 0x0F, charge

    def ws(self, delai: float = 10.0) -> qo._Ws:
        return qo._Ws("127.0.0.1", self.port, "/devtools/browser", time.monotonic() + delai)


def repondre(resultat: dict, **plus):
    """Un scénario : lit une commande, répond à son `id` avec `resultat` (après les trames de `avant`, s'il y en a)."""
    def scenario(faux, conn):
        _, charge = faux.lire_client(conn)
        for avant in plus.get("avant", []):
            conn.sendall(avant)
        conn.sendall(trame(0x1, json.dumps({"id": json.loads(charge)["id"], "result": resultat}).encode()))
        time.sleep(0.3)  # le client lit avant que la connexion ne se ferme
    return scenario


def test_la_poignee_de_main_refusee_ou_mal_signee_leve():
    for faux in (FauxWs(lambda *_: None, statut="200 OK"), FauxWs(lambda *_: None, accept_faux=True)):
        with pytest.raises(ConnectionError, match="poignée de main"):
            faux.ws()


@pytest.mark.parametrize("taille", [10, 200, 70000])
def test_une_commande_part_masquee_quelle_que_soit_sa_taille_et_la_reponse_longue_est_lue(taille):
    texte = "é" * taille  # plus long, en octets, que `taille` : les trois formes de longueur sont jouées côté client
    faux = FauxWs(repondre({"v": texte}))
    cdp = qo._Cdp(faux.ws())
    assert cdp.appeler("Runtime.evaluate", {"expression": texte}, onglet=False) == {"v": texte}
    (code, masquee, charge), = faux.recus
    assert (code, masquee, json.loads(charge)["params"]["expression"]) == (1, True, texte)


def test_un_message_en_fragments_un_ping_et_des_evenements_inutiles_sont_traites_comme_il_faut():
    reponse = json.dumps({"id": 1, "result": {"ok": 1}}).encode()
    evenement = json.dumps({"method": "Network.responseReceived", "params": {"type": "Document"}}).encode()
    autre = json.dumps({"method": "Network.dataReceived", "params": {}}).encode()
    avant = [trame(0xA, b""), trame(0x9, b"ping"), trame(0x1, autre), trame(0x1, evenement)]

    def scenario(faux, conn):
        faux.lire_client(conn)
        for t in avant:
            conn.sendall(t)
        conn.sendall(trame(0x1, reponse[:5], fin=False) + trame(0x0, reponse[5:9], fin=False) + trame(0x0, reponse[9:]))
        faux.lire_client(conn)  # le pong du ping
        faux.pong_lu.set()

    faux = FauxWs(scenario)
    cdp = qo._Cdp(faux.ws())
    assert cdp.appeler("X.y", onglet=False) == {"ok": 1}
    assert [e["method"] for e in cdp.evenements] == ["Network.responseReceived"]  # l'autre événement n'est pas gardé
    assert faux.pong_lu.wait(10)
    assert (0xA, True, b"ping") in faux.recus  # le ping a reçu son pong


def test_la_session_de_l_onglet_est_jointe_aux_commandes_de_l_onglet_seulement():
    def scenario(faux, conn):
        for _ in range(2):
            _, charge = faux.lire_client(conn)
            conn.sendall(trame(0x1, json.dumps({"id": json.loads(charge)["id"], "result": {}}).encode()))
        time.sleep(0.3)

    faux = FauxWs(scenario)
    cdp = qo._Cdp(faux.ws())
    cdp.session = "S1"
    cdp.appeler("Page.enable")
    cdp.appeler("Target.closeTarget", onglet=False)
    envoyes = [json.loads(c) for _, _, c in faux.recus]
    assert [e.get("sessionId") for e in envoyes] == ["S1", None]


def test_une_erreur_cdp_leve_avec_la_commande_en_cause():
    def scenario(faux, conn):
        _, charge = faux.lire_client(conn)
        conn.sendall(trame(0x1, json.dumps({"id": json.loads(charge)["id"], "error": {"code": -32000}}).encode()))
        time.sleep(0.3)

    with pytest.raises(qo.ErreurCdp, match=r"Page\.navigate"):
        qo._Cdp(FauxWs(scenario).ws()).appeler("Page.navigate")


@pytest.mark.parametrize(("ligne", "envoi"), [
    ("trame de fermeture", trame(0x8, b"")),
    ("trame de plus de 64 Mio", bytes([0x81, 127]) + struct.pack(">Q", 2 ** 40)),
])
def test_une_fermeture_ou_une_trame_demesuree_levent_une_erreur_de_connexion(ligne, envoi):
    def scenario(faux, conn):
        faux.lire_client(conn)
        conn.sendall(envoi)
        time.sleep(5)  # la connexion reste ouverte : sans la garde de taille, le client attendrait 64 Gio jusqu'à l'échéance

    with pytest.raises(ConnectionError):
        qo._Cdp(FauxWs(scenario).ws(delai=2.0)).appeler("X.y", onglet=False)


def test_une_connexion_coupee_leve_une_erreur_de_connexion():
    def scenario(faux, conn):
        faux.lire_client(conn)  # puis la connexion se ferme

    with pytest.raises(ConnectionError, match="fermée"):
        qo._Cdp(FauxWs(scenario).ws()).appeler("X.y", onglet=False)


def test_un_serveur_muet_est_coupe_a_l_echeance_et_pas_plus_tard():
    def scenario(faux, conn):
        faux.lire_client(conn)
        time.sleep(15)  # ne répond jamais dans le délai

    cdp = qo._Cdp(FauxWs(scenario).ws(delai=1.0))
    debut = time.monotonic()
    with pytest.raises(qo.Echeance):
        cdp.appeler("X.y", onglet=False)
    assert time.monotonic() - debut < 10  # l'échéance est 1 s ; la marge est large des deux côtés (F15)


def test_une_echeance_deja_passee_leve_sans_rien_envoyer():
    faux = FauxWs(lambda *_: time.sleep(1))
    ws = faux.ws()
    ws.fin = time.monotonic() - 1
    with pytest.raises(qo.Echeance):
        ws.envoyer("x")


# ===== `_lire_onglet` : le déroulé des commandes, sans navigateur ==============================================
class FauxCdp:
    """Rend à chaque commande une réponse posée d'avance ; `echecs` : les commandes qui lèvent."""

    def __init__(self, ws) -> None:
        self.ws, self.session, self.evenements, self.appels = ws, None, [], []
        FauxCdp.derniere = self

    def appeler(self, methode, params=None, *, onglet=True):
        self.appels.append((methode, params, onglet))
        if methode in FauxCdp.echecs:
            raise qo.ErreurCdp(methode)
        if methode == "Target.createTarget":
            return {"targetId": "T1"}
        if methode == "Target.attachToTarget":
            return {"sessionId": "S1"}
        if methode == "Runtime.evaluate":
            self.evenements = FauxCdp.evenements_a_rendre
            return {"result": {"value": json.dumps({"h": "https://www.qobuz.com/x", "html": "<p>é</p>"})}}
        return {}


class FauxSock:
    def __init__(self, *_a) -> None:
        self.ferme = False
        self.fin = 0.0

    def fermer(self) -> None:
        self.ferme = True


@pytest.fixture
def onglet_factice(monkeypatch):
    FauxCdp.echecs, FauxCdp.evenements_a_rendre = set(), []
    monkeypatch.setattr(qo, "_Cdp", FauxCdp)
    monkeypatch.setattr(qo, "_Ws", FauxSock)
    return FauxCdp


def evenement(statut, type_="Document"):
    return {"method": "Network.responseReceived", "params": {"type": type_, "response": {"status": statut}}}


class UnServe:
    hote, port, chemin, incertain = "127.0.0.1", 1, "/x", False


def test_l_onglet_regle_les_en_tetes_et_le_blocage_avant_de_naviguer_puis_se_ferme(onglet_factice):
    onglet_factice.evenements_a_rendre = [evenement(404, "Image"), evenement(301), evenement(200)]
    serve = UnServe()
    assert qo._lire_onglet(serve, "https://www.qobuz.com/x", time.monotonic() + 30) == (200, "https://www.qobuz.com/x", "<p>é</p>")
    appels = onglet_factice.derniere.appels
    assert [a[0] for a in appels] == ["Target.createTarget", "Target.attachToTarget", "Network.enable", "Network.setBlockedURLs",
                                      "Network.setExtraHTTPHeaders", "Page.enable", "Page.navigate", "Runtime.evaluate",
                                      "Target.closeTarget"]
    assert appels[3][1] == {"urls": ["*"]}
    assert appels[4][1]["headers"] == {"Sec-CH-UA": '"reco-liens-musique";v="1"', "Accept-Language": "fr-FR,fr;q=0.9"}
    assert appels[-1][1:] == ({"targetId": "T1"}, False) and onglet_factice.derniere.session == "S1"
    assert serve.incertain is False and onglet_factice.derniere.ws.ferme


def test_sans_reponse_de_document_le_code_est_inconnu(onglet_factice):
    onglet_factice.evenements_a_rendre = [evenement(200, "Image")]
    assert qo._lire_onglet(UnServe(), "u", time.monotonic() + 30)[0] is None


def test_une_fermeture_d_onglet_qui_echoue_rend_serve_incertain_et_le_dit(onglet_factice, caplog):
    onglet_factice.echecs = {"Target.closeTarget"}
    serve = UnServe()
    qo._lire_onglet(serve, "u", time.monotonic() + 30)
    assert serve.incertain is True and "onglet non fermé" in caplog.text


def test_une_lecture_qui_echoue_laisse_l_exception_ferme_l_onglet_et_la_connexion(onglet_factice):
    onglet_factice.echecs = {"Page.navigate"}
    serve = UnServe()
    with pytest.raises(qo.ErreurCdp, match=r"Page\.navigate"):
        qo._lire_onglet(serve, "u", time.monotonic() + 30)
    assert ("Target.closeTarget", {"targetId": "T1"}, False) in onglet_factice.derniere.appels
    assert onglet_factice.derniere.ws.ferme and serve.incertain is False


def test_sans_onglet_cree_rien_n_est_a_fermer_mais_serve_est_dit_incertain(onglet_factice):
    onglet_factice.echecs = {"Target.createTarget"}
    serve = UnServe()
    with pytest.raises(qo.ErreurCdp):
        qo._lire_onglet(serve, "u", time.monotonic() + 30)
    assert [a[0] for a in onglet_factice.derniere.appels] == ["Target.createTarget"] and serve.incertain is True


# ===== La fin de `serve` sur SIGTERM : ce que devient le signal (le vrai signal : test_qobuz_obscura.py) =========
class ServeTuable:
    tue = 0

    def tuer(self) -> None:
        ServeTuable.tue += 1


@pytest.mark.parametrize(("ancien", "kill_attendu"), [
    (signal.SIG_DFL, True),  # personne d'autre ne l'attendait : le signal reprend son cours et termine le processus
    (signal.SIG_IGN, False),  # le processus l'ignorait : on ne le tue pas à sa place
])
def test_apres_avoir_tue_serve_sigterm_reprend_son_cours_sauf_s_il_etait_ignore(monkeypatch, ancien, kill_attendu):
    envoyes: list = []
    monkeypatch.setattr(os, "kill", lambda pid, signum: envoyes.append((pid, signum)))
    monkeypatch.setattr(qo.atexit, "unregister", lambda *_a: None)
    ServeTuable.tue = 0
    etat = qo.EtatPages(serve=ServeTuable(), _ancien_sigterm=ancien)
    etat._sur_sigterm(signal.SIGTERM, None)
    assert ServeTuable.tue == 1 and etat.serve is None
    assert envoyes == ([(os.getpid(), signal.SIGTERM)] if kill_attendu else [])


def test_hors_du_fil_principal_aucun_gestionnaire_de_signal_n_est_pose_ni_rendu(monkeypatch):
    monkeypatch.setattr(qo, "_lancer", lambda _o: ServeTuable())
    monkeypatch.setattr(qo.atexit, "register", lambda *_a: None)
    monkeypatch.setattr(qo.atexit, "unregister", lambda *_a: None)
    avant = signal.getsignal(signal.SIGTERM)
    etat = qo.EtatPages()
    resultats: list = []

    def travail():
        resultats.append(etat._demarrer())
        resultats.append(signal.getsignal(signal.SIGTERM))
        etat.arreter()
        resultats.append(signal.getsignal(signal.SIGTERM))

    fil = threading.Thread(target=travail)
    fil.start()
    fil.join(10)
    assert resultats == [True, avant, avant] and etat.serve is None
