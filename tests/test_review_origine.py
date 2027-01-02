"""Une origine, un hôte ou un chemin mal formés (S-3, PR-07b-R1, 23/11 ; plan, § 3.8 T-ORIGINE).

Avant : un port hors bornes ou un IPv6 mal formé levait `ValueError`, la connexion tombait sans
réponse et `socketserver` écrivait l'adresse du client au journal. Chaque forme est jouée par
`do_POST` (relecture et écran « Publier »), sans socket : 403 pour un en-tête, 400 pour un chemin,
aucune action, et le texte exact du journal, qui ne porte ni l'adresse ni la valeur reçue.
"""
from __future__ import annotations

import contextlib
import io
import logging
import socket
import ssl
import sys
from types import SimpleNamespace
from typing import ClassVar

import pytest

import review_handler_base
import review_publier
import review_server as rs
import review_session
import review_tls
from review_routes import Handler

HOTE = "relecture.example:8443"
ORIGINE = f"https://{HOTE}"
ADRESSE = "192.0.2.7"  # plage de documentation, vue comme privée par `ipaddress`
CORPS = b"mot_de_passe=x"
MOTIF_ORIGINE = "Requête refusée : en-tête Origin ou Referer mal formé"
MOTIF_HOTE = "Requête refusée : en-tête Host mal formé"
MOTIF_CHEMIN = "Requête refusée : chemin mal formé"
MOTIF_RELECTURE = "POST refusé : origine non admise"
CHEMINS = {"relecture": "/save", "publier": "/publier/connexion"}

# Chaque forme, lue sans précaution, redonnerait l'hôte attendu ou lèverait.
ORIGINES = {
    "espace": "https://relecture.example :8443",
    "espace-en-tete": f" {ORIGINE}",
    "tabulation": "https://relecture\t.example:8443",
    "saut-de-ligne": f"{ORIGINE}\n",
    "controle": "https://relecture\x01.example:8443",
    "suppression": f"{ORIGINE}\x7f",
    "utilisateur": "https://moi@relecture.example:8443",
    "port-vide": "https://relecture.example:",
    "port-hors-bornes": "https://relecture.example:65536",
    "port-zero": "https://relecture.example:0",
    "port-non-numerique": "https://relecture.example:abc",
    "port-non-ascii": "https://relecture.example:٨٤٤٣",
    "ipv6-non-ferme": "https://[::1",
    "ipv6-faux": "https://[:::::]:8443",
    "ipv4-entre-crochets": "https://[192.0.2.7]:8443",
    "s-long": "https://relecture.exampleſ:8443",
}
HOTES = {
    "espace": "relecture.example :8443",
    "controle": "relecture\x01.example:8443",
    "utilisateur": "moi@relecture.example:8443",
    "port-vide": "relecture.example:",
    "port-hors-bornes": "relecture.example:65536",
    "port-non-ascii": "relecture.example:٨٤٤٣",
    "ipv6-non-ferme": "[::1",
    "ipv6-faux": "[:::::]:8443",  # `urlsplit` ne juge pas un Host : seule notre lecture le voit
    "ipv4-entre-crochets": "[192.0.2.7]:8443",
    "vide": "",
}


class Requete(Handler):
    """Un `Handler` sans socket, joué par `do_GET` ou `do_POST`."""

    tls: ssl.SSLSocket | None = None

    def __init__(self, chemin: str, **entetes: str | None) -> None:
        self.source_id = "source-de-test"
        self.path = chemin
        self.rfile = io.BytesIO(CORPS)
        self.wfile = io.BytesIO()
        valeurs = {"Host": HOTE, "Origin": ORIGINE, "Content-Length": str(len(CORPS)), **entetes}
        self.headers = {nom: valeur for nom, valeur in valeurs.items() if valeur is not None}
        self.client_address = (ADRESSE, 50000)
        self.server = SimpleNamespace(server_address=("0.0.0.0", 8443))  # noqa: S104 (doublure)
        self.connection = Requete.tls
        self.statut: int | None = None

    def send_response(self, code, *args, **kwargs):
        self.statut = code

    def send_header(self, nom, valeur):
        pass

    def end_headers(self):
        pass


@pytest.fixture(scope="module")
def socket_tls():
    contexte = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    contexte.check_hostname = False
    contexte.verify_mode = ssl.CERT_NONE
    tls = contexte.wrap_socket(socket.socket(), do_handshake_on_connect=False)
    yield tls
    tls.close()


@pytest.fixture(autouse=True)
def actions(monkeypatch, socket_tls):
    """L'écran ouvert, en mode LAN ; chaque action qui aurait lieu est notée au lieu d'être jouée."""
    notees: list[str] = []
    monkeypatch.setattr(Requete, "tls", socket_tls)
    monkeypatch.setenv(review_publier.VAR_UI, "1")
    monkeypatch.setenv(review_session.VAR_MOT_DE_PASSE, review_session.empreinte_mot_de_passe("mot"))
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", True)
    monkeypatch.setattr(Handler, "_router_post", lambda self, route, data: notees.append(route))
    monkeypatch.setattr(review_publier, "_connexion", lambda handler, data: notees.append("connexion"))
    return notees


def journal(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records]


def jouer_post(caplog, chemin: str, **entetes) -> Requete:
    r = Requete(chemin, **entetes)
    with caplog.at_level(logging.WARNING):
        r.do_POST()
    return r


@pytest.mark.parametrize("cle", CHEMINS)
@pytest.mark.parametrize("origine", ORIGINES.values(), ids=ORIGINES.keys())
def test_une_origine_mal_formee_est_refusee_sans_action(cle, origine, actions, caplog):
    r = jouer_post(caplog, CHEMINS[cle], Origin=origine)

    assert r.statut == 403
    assert actions == []
    assert r.rfile.tell() == 0  # le corps n'est pas lu
    assert journal(caplog) == ([MOTIF_ORIGINE, MOTIF_RELECTURE] if cle == "relecture" else [MOTIF_ORIGINE])


@pytest.mark.parametrize("cle", CHEMINS)
@pytest.mark.parametrize("hote", HOTES.values(), ids=HOTES.keys())
def test_un_hote_mal_forme_est_refuse_sans_action(cle, hote, actions, caplog):
    r = jouer_post(caplog, CHEMINS[cle], Host=hote)

    assert r.statut == 403
    assert actions == []
    assert r.rfile.tell() == 0
    assert journal(caplog) == ([MOTIF_HOTE, MOTIF_RELECTURE] if cle == "relecture" else [MOTIF_HOTE])


@pytest.mark.parametrize("cle", CHEMINS)
def test_un_referer_mal_forme_est_refuse_comme_une_origine(cle, actions, caplog):
    r = jouer_post(caplog, CHEMINS[cle], Origin=None, Referer="https://relecture.example:65536/doutes")

    assert r.statut == 403
    assert actions == []
    assert MOTIF_ORIGINE in journal(caplog)


@pytest.mark.parametrize("origine", ORIGINES.values(), ids=ORIGINES.keys())
def test_origine_https_ne_leve_pas_et_refuse_seule(origine):
    # Sans dépendre de l'ordre de la garde : `_is_same_origin` n'est pas joué ici.
    assert review_publier._origine_https(Requete("/publier/connexion", Origin=origine)) is False


@pytest.mark.parametrize("methode", ["do_GET", "do_POST"])
@pytest.mark.parametrize("chemin", ["//[::1/publier", "//[/sante"], ids=["ipv6-non-ferme", "crochet"])
def test_un_chemin_mal_forme_rend_400_sans_action(methode, chemin, actions, caplog, monkeypatch):
    monkeypatch.setattr(review_publier, "servir", lambda *a: actions.append("publier"))
    r = Requete(chemin)
    with caplog.at_level(logging.WARNING):
        getattr(r, methode)()

    assert r.statut == 400
    assert actions == []
    assert r.rfile.tell() == 0
    assert journal(caplog) == [MOTIF_CHEMIN]


@pytest.mark.parametrize(("cle", "action"), [("relecture", "/save"), ("publier", "connexion")])
@pytest.mark.parametrize("entetes", [
    {},
    {"Origin": None, "Referer": f"{ORIGINE}/doutes?x=1"},
], ids=["origine", "referer-avec-chemin"])
def test_temoin_une_origine_bien_formee_passe_comme_avant(cle, action, entetes, actions, caplog):
    jouer_post(caplog, CHEMINS[cle], **entetes)

    assert actions == [action]
    assert journal(caplog) == []


def test_temoin_hors_lan_localhost_avec_son_port_passe(actions, monkeypatch, caplog):
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", False)
    r = Requete("/save", Origin="http://localhost:8443", Host="localhost:8443")
    r.client_address = ("127.0.0.1", 50000)
    with caplog.at_level(logging.WARNING):
        r.do_POST()

    assert actions == ["/save"]


def test_temoin_un_ipv6_identique_a_l_hote_passe_en_lan(actions, caplog):
    # Règle de la V1, reprise le 31/12/2026 avec la garde des noms d'hôte : avant, l'hôte était coupé
    # au premier « : », et tout enregistrement par une adresse IPv6 était refusé.
    jouer_post(caplog, "/save", Origin="https://[fd00::1]:8443", Host="[fd00::1]:8443")

    assert actions == ["/save"]
    assert journal(caplog) == []


def test_un_autre_ipv6_bien_forme_est_refuse_en_lan_sans_motif_de_forme(actions, caplog):
    r = jouer_post(caplog, "/save", Origin="https://[fd00::2]:8443", Host="[fd00::1]:8443")

    assert r.statut == 403
    assert actions == []
    assert journal(caplog) == [MOTIF_RELECTURE]


def test_le_journal_du_refus_cross_site_ne_recopie_pas_la_valeur_recue(actions, caplog):
    r = jouer_post(caplog, "/save", Origin="https://ailleurs.example")

    assert r.statut == 403
    assert journal(caplog) == [MOTIF_RELECTURE]


def test_erreur_sans_adresse_ne_garde_que_le_type(caplog, capsys):
    with caplog.at_level(logging.ERROR):
        try:
            raise ValueError("valeur reçue hostile")
        except ValueError:
            review_tls.erreur_sans_adresse(None, (ADRESSE, 50000))

    assert journal(caplog) == ["Requête abandonnée (ValueError)"]
    assert capsys.readouterr().err.count(ADRESSE) == 0


@pytest.mark.parametrize("en_tls", [False, True], ids=["http", "https"])
def test_main_branche_le_journal_sans_adresse_sur_les_deux_serveurs(en_tls, monkeypatch):
    class Serveur:
        instances: ClassVar[list] = []

        def __init__(self, *args):
            Serveur.instances.append(self)

        def serve_forever(self):
            raise KeyboardInterrupt

    monkeypatch.setattr(rs.Handler, "timeout", rs.Handler.timeout)
    monkeypatch.setattr(rs, "HTTPServer", Serveur)
    monkeypatch.setattr(review_tls, "ServeurTLS", Serveur)
    monkeypatch.setattr(review_tls, "contexte_tls", lambda environ: object() if en_tls else None)
    monkeypatch.setattr(rs, "_cleanup_orphan_tmp_files", lambda src: None)
    monkeypatch.setattr(rs, "load_dotenv", lambda *a, **k: False)
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: contextlib.nullcontext())
    monkeypatch.setattr(rs.publication, "exiger_perimetre", lambda: None)
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    rs.main()

    assert Serveur.instances[0].handle_error is review_tls.erreur_sans_adresse
