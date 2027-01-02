"""La garde des routes `/publier…` (PR-07b-2, tranche 2.2, 22/11 ; table T-ACCES du plan ; décisions
PR07b-D4, D5, D8, D9, D11).

Chaque requête passe par `Handler.do_GET` ou `do_POST`, donc par `servir_hors_relecture` : la garde
est jouée comme le serveur la joue. La doublure `Doublure` ne lit aucun socket ; sa connexion est une
vraie `ssl.SSLSocket` (non reliée) pour le HTTPS, un objet quelconque pour le HTTP. L'heure est celle
d'une horloge injectée (F15). L'écoute est le double `ecoute` (PR-07b-6, tranche 6.3) : aucune
écoute réelle, chaque appel noté.

- ACCES-T : une ligne de test par ligne de T-ACCES (A1 à A12), et la totalité.
- ACCES-401 : chaque route de `review_publier.ROUTES`, lue et non recopiée, refuse sans session ;
  aucun gestionnaire n'est appelé.
- ACCES-404 : l'interrupteur fermé rend 404 partout, POST d'une autre origine compris.
- ACCES-503 : sans HTTPS, et avec la variable du mot de passe mal formée (nommée, sans sa valeur).
- VECT-UI : `tests/fixtures/interrupteur-ui.json`, que TS joue aussi pour l'écoute
  (`tests/publieur/configurationEcoute.test.ts`, VECT-UI-TS, PR-07b-3).
"""
from __future__ import annotations

import io
import json
import logging
import socket
import ssl
import urllib.parse
from pathlib import Path

import pytest

import client_publieur
import common
import review_handler_base
import review_publier
import review_session
from client_publieur import Reponse
from review_alerte_connexion import Alerte
from review_hors_relecture import servir_hors_relecture
from review_routes import Handler

ETAT_ECRAN = json.loads((Path(__file__).parent / "fixtures" / "ecoute" / "ecran-200.json").read_bytes())
SIGNALER_FAIT = client_publieur._juger("/signaler", 200, (Path(__file__).parent / "fixtures" / "ecoute" / "signaler-fait.json").read_bytes(), "un")
MOT_DE_PASSE = "un mot de passe de test"
LIGNE = review_session.empreinte_mot_de_passe(MOT_DE_PASSE)
ADRESSE = "192.168.77.1"
HOTE = "relecture.test"
T0 = 1_800_000_000.0  # 2027-01-15 08:00:00 UTC
INTERRUPTEUR = Path(__file__).parent / "fixtures" / "interrupteur-ui.json"
TOUTES_LES_LIGNES = {f"A{n}" for n in range(1, 13)}


class Horloge:
    def __init__(self) -> None:
        self.t = T0

    def __call__(self) -> float:
        return self.t

    def avancer(self, secondes: float) -> None:
        self.t += secondes


@pytest.fixture(scope="module")
def socket_tls():
    contexte = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    contexte.check_hostname = False
    contexte.verify_mode = ssl.CERT_NONE
    tls = contexte.wrap_socket(socket.socket(), do_handshake_on_connect=False)
    yield tls
    tls.close()


@pytest.fixture
def horloge():
    return Horloge()


@pytest.fixture(autouse=True)
def ecran(monkeypatch, tmp_path, horloge):
    """L'écran ouvert, en mode LAN comme sur la machine, la sortie de la chaîne dans `tmp_path`."""
    monkeypatch.setenv(review_publier.VAR_UI, "1")
    monkeypatch.setenv(review_session.VAR_MOT_DE_PASSE, LIGNE)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path)
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", True)
    monkeypatch.setattr(review_publier, "horloge", horloge)
    monkeypatch.setattr(review_publier, "frein", review_session.Frein(horloge))
    monkeypatch.setattr(review_publier, "boite_avis", review_publier.BoiteAvis(horloge))
    # PR07b-7.T1-a : l'alerte des connexions part sur un lanceur synchrone, sans fil réel ; sa pause avance l'horloge (F15).
    monkeypatch.setattr(review_publier, "alerte", Alerte(lambda r, c: review_publier.appeler(r, c), horloge,
                                                         pause=horloge.avancer, lanceur=lambda tache: tache()), raising=False)


class EcouteDouble:
    """L'écoute remplacée (PR-07b-6, tranche 6.3) : chaque appel noté ; la réponse de la route, ou la
    suivante d'une liste. Par défaut, `/ecran` rend l'état de `ecoute/ecran-200.json`, et `/signaler`
    (l'alerte à la fermeture d'une adresse, PR-07b-7, tranche 7.3) ce que le client tire de `signaler-fait.json` (F1)."""

    def __init__(self) -> None:
        self.appels: list[tuple[str, dict]] = []
        self.reponses: dict = {"/ecran": Reponse("suite", "", ETAT_ECRAN), "/signaler": SIGNALER_FAIT}

    def __call__(self, route: str, corps: dict) -> Reponse:
        self.appels.append((route, corps))
        r = self.reponses[route]
        return r.pop(0) if isinstance(r, list) else r


@pytest.fixture(autouse=True)
def ecoute(monkeypatch):
    """Aucune écoute réelle : `review_publier.appeler` est le double."""
    double = EcouteDouble()
    monkeypatch.setattr(review_publier, "appeler", double)
    return double


class Doublure(Handler):
    """Un `Handler` sans socket ; `jouer()` passe par `do_GET` ou `do_POST`."""

    tls: ssl.SSLSocket | None = None

    def __init__(self, methode: str, chemin: str, corps: bytes = b"", *, tls: bool = True,
                 adresse: str = ADRESSE, entetes: dict | None = None):
        self.source_id = "source-de-test"
        self.methode = methode
        self.path = chemin
        self.rfile = io.BytesIO(corps)
        self.wfile = io.BytesIO()
        self.headers = {"Host": HOTE, "Origin": f"https://{HOTE}", "Content-Length": str(len(corps))}
        for nom, valeur in (entetes or {}).items():
            if valeur is None:
                self.headers.pop(nom, None)
            else:
                self.headers[nom] = valeur
        self.client_address = (adresse, 50000)
        self.connection = Doublure.tls if tls else object()
        self.statut: int | None = None
        self.envoyes: dict[str, str] = {}

    def send_response(self, code, *args, **kwargs):
        self.statut = code

    def send_header(self, nom, valeur):
        self.envoyes[nom] = valeur

    def end_headers(self):
        pass

    def jouer(self) -> Doublure:
        (self.do_GET if self.methode == "GET" else self.do_POST)()
        return self

    @property
    def corps(self) -> str:
        return self.wfile.getvalue().decode("utf-8")


@pytest.fixture(autouse=True)
def _tls_de_la_doublure(socket_tls, monkeypatch):
    monkeypatch.setattr(Doublure, "tls", socket_tls)


def requete(methode: str, chemin: str, corps: bytes = b"", **options) -> Doublure:
    return Doublure(methode, chemin, corps, **options).jouer()


def connecter(adresse: str = ADRESSE, mot: str = MOT_DE_PASSE) -> Doublure:
    corps = urllib.parse.urlencode({"mot_de_passe": mot}).encode()
    return requete("POST", "/publier/connexion", corps, adresse=adresse)


def jeton_de(reponse: Doublure) -> str:
    return reponse.envoyes["Set-Cookie"].split(";")[0].removeprefix(f"{review_publier.COOKIE}=")


def avec_cookie(jeton: str) -> dict:
    return {"entetes": {"Cookie": f"autre=1; {review_publier.COOKIE}={jeton}"}}


def sessions_illisibles(tmp_path: Path) -> None:
    """Un dossier à la place du fichier : toute lecture lève."""
    (tmp_path / "publier" / "sessions.json").mkdir(parents=True)


# --- ACCES-T : une ligne de test par ligne de T-ACCES -------------------------------------------

def _a1(monkeypatch, tmp_path, horloge):
    monkeypatch.setenv(review_publier.VAR_UI, "0")
    monkeypatch.delenv(review_session.VAR_MOT_DE_PASSE)  # T1-2 : l'état de venus, en HTTP et sans variable
    assert requete("GET", "/publier", tls=False).statut == 404
    r = requete("POST", "/publier/connexion", b"mot_de_passe=x")
    assert r.rfile.tell() == 0  # rien lu
    return r, 404


def _a2(monkeypatch, tmp_path, horloge):
    monkeypatch.delenv(review_session.VAR_MOT_DE_PASSE)  # T1-2 : le HTTPS se juge avant la variable
    r = requete("GET", "/publier", tls=False)
    assert "exige HTTPS" in r.corps
    return r, 503


def _a3(monkeypatch, tmp_path, horloge):
    monkeypatch.delenv(review_session.VAR_MOT_DE_PASSE)
    r = requete("GET", "/publier/connexion")
    assert review_session.VAR_MOT_DE_PASSE in r.corps
    return r, 503


def _a4(monkeypatch, tmp_path, horloge):
    r = requete("POST", "/publier/connexion", b"mot_de_passe=x", entetes={"Origin": "https://ailleurs.test"})
    assert r.rfile.tell() == 0  # corps non lu
    return r, 403


def _a5(monkeypatch, tmp_path, horloge):
    r = requete("POST", "/publier/connexion", b"x" * (review_publier.MAX_CORPS + 1))
    return r, 413


def _a6(monkeypatch, tmp_path, horloge):
    return requete("GET", "/publier/inconnue"), 404


def _a7(monkeypatch, tmp_path, horloge):
    r = requete("GET", "/publier/connexion")
    assert 'name="mot_de_passe"' in r.corps and 'type="password"' in r.corps
    return r, 200


def _a8(monkeypatch, tmp_path, horloge):
    r = connecter()
    assert r.envoyes["Location"] == "/publier"
    return r, 303


def _a9(monkeypatch, tmp_path, horloge):
    sessions_illisibles(tmp_path)  # lu, il rendrait 503 : le 401 prouve qu'il ne l'est pas
    r = requete("GET", "/publier", **avec_cookie("trop-court"))
    assert 'name="mot_de_passe"' in r.corps
    return r, 401


def _a10(monkeypatch, tmp_path, horloge):
    sessions_illisibles(tmp_path)
    r = requete("GET", "/publier", **avec_cookie("a" * 43))
    assert "sessions.json illisible" in r.corps
    return r, 503


def _a11(monkeypatch, tmp_path, horloge):
    return requete("GET", "/publier", **avec_cookie("a" * 43)), 401


def _a12(monkeypatch, tmp_path, horloge):
    r = requete("GET", "/publier", **avec_cookie(jeton_de(connecter())))
    assert "deconnexion" in r.corps
    return r, 200


CAS_ACCES = {f"A{n}": f for n, f in enumerate(
    [_a1, _a2, _a3, _a4, _a5, _a6, _a7, _a8, _a9, _a10, _a11, _a12], start=1)}


def test_acces_t_chaque_ligne_de_la_table_a_un_cas_et_un_seul():
    assert set(CAS_ACCES) == TOUTES_LES_LIGNES
    assert len(set(CAS_ACCES.values())) == len(CAS_ACCES)


@pytest.mark.parametrize("ligne", sorted(CAS_ACCES, key=lambda x: int(x[1:])))
def test_acces_t_ligne(ligne, monkeypatch, tmp_path, horloge):
    reponse, attendu = CAS_ACCES[ligne](monkeypatch, tmp_path, horloge)

    assert reponse.statut == attendu


@pytest.mark.parametrize(("longueur", "attendu"), [(None, 400), ("abc", 400), ("-1", 400),
                                                   (str(16 * 1024 + 1), 413)],
                         ids=["absente", "fausse", "negative", "trop-grande"])
def test_acces_t_a5_longueur_refusee(longueur, attendu):
    r = requete("POST", "/publier/inconnue", entetes={"Content-Length": longueur})  # lue 0, 404

    assert r.statut == attendu
    assert r.rfile.tell() == 0


def test_acces_t_a5_16_kio_tout_juste_passe_la_borne():
    r = requete("POST", "/publier/inconnue", b"x" * (16 * 1024))

    assert r.statut == 404  # A6 : la taille est acceptée, la route ne l'est pas


@pytest.mark.parametrize(("methode", "chemin"), [("POST", "/publier"), ("GET", "/publier/"),
                                                 ("GET", "/publier/deconnexion")])
def test_acces_t_a6_route_inconnue_sous_publier(methode, chemin):
    assert requete(methode, chemin).statut == 404


def test_acces_t_a11_session_finie(horloge):
    jeton = jeton_de(connecter())
    horloge.t += review_session.DUREE_SESSION

    r = requete("GET", "/publier", **avec_cookie(jeton))

    assert r.statut == 401


def test_acces_t_a10_le_journal_nomme_le_fichier(tmp_path, caplog):
    sessions_illisibles(tmp_path)

    with caplog.at_level(logging.ERROR):
        requete("GET", "/publier", **avec_cookie("a" * 43))

    assert "sessions.json illisible" in caplog.text


def test_une_route_hors_de_publier_n_est_pas_servie_ici():
    r = Doublure("GET", "/publierx")

    assert servir_hors_relecture(r, "GET") is False
    assert r.statut is None


# --- ACCES-401 : chaque route, sans session valide ---------------------------------------------

ROUTES_GARDEES = [cle for cle in review_publier.ROUTES if cle[1] != review_publier.CONNEXION]


def test_acces_401_toutes_les_routes_sont_lues():
    assert ("GET", "/publier") in ROUTES_GARDEES
    assert ("POST", "/publier/deconnexion") in ROUTES_GARDEES


@pytest.mark.parametrize("route", ROUTES_GARDEES, ids=[f"{m} {c}" for m, c in ROUTES_GARDEES])
def test_acces_401_sans_session_aucun_gestionnaire_n_est_appele(route, monkeypatch, horloge):
    appels: list[tuple] = []
    for cle in review_publier.ROUTES:
        monkeypatch.setitem(review_publier.ROUTES, cle, lambda h, d, j, cle=cle: appels.append(cle))
    fini = jeton_de(connecter())
    horloge.t += review_session.DUREE_SESSION
    methode, chemin = route

    for options in ({}, avec_cookie("b" * 43), avec_cookie(fini)):
        assert requete(methode, chemin, **options).statut == 401
    assert appels == []

    # Le témoin : avec une session valide, l'espion de la route est bien appelé.
    requete(methode, chemin, **avec_cookie(jeton_de(connecter())))
    assert appels == [route]


# --- ACCES-404 : l'interrupteur fermé ----------------------------------------------------------

@pytest.mark.parametrize("valeur", ["0", None, "oui", " 1", "1 "],
                         ids=["zero", "absente", "oui", "espace-avant", "espace-apres"])
def test_acces_404_interrupteur_ferme(valeur, monkeypatch):
    if valeur is None:
        monkeypatch.delenv(review_publier.VAR_UI)
    else:
        monkeypatch.setenv(review_publier.VAR_UI, valeur)
    autre_origine = {"entetes": {"Origin": "https://ailleurs.test"}}

    reponses = [requete("GET", "/publier"), requete("GET", "/publier/connexion"),
                requete("POST", "/publier/connexion", b"mot_de_passe=x", **autre_origine),
                requete("POST", "/publier/deconnexion", **autre_origine)]

    assert [r.statut for r in reponses] == [404] * 4


@pytest.mark.parametrize("tls", [True, False], ids=["https", "http"])
@pytest.mark.parametrize("variable", [True, False], ids=["avec-variable", "sans-variable"])
def test_acces_404_l_interrupteur_est_juge_avant_le_https_et_la_variable(tls, variable, monkeypatch):
    # T1-2 : l'état de venus (interrupteur fermé, HTTP, sans variable) et chaque mélange.
    monkeypatch.setenv(review_publier.VAR_UI, "0")
    if not variable:
        monkeypatch.delenv(review_session.VAR_MOT_DE_PASSE)

    reponses = [requete("GET", "/publier", tls=tls), requete("POST", "/publier/connexion", b"mot_de_passe=x", tls=tls)]

    assert [r.statut for r in reponses] == [404, 404]
    assert reponses[1].rfile.tell() == 0


def test_acces_503_le_https_est_juge_avant_la_variable(monkeypatch):
    monkeypatch.delenv(review_session.VAR_MOT_DE_PASSE)

    r = requete("GET", "/publier", tls=False)

    assert r.statut == 503
    assert "exige HTTPS" in r.corps
    assert review_session.VAR_MOT_DE_PASSE not in r.corps


@pytest.mark.parametrize(("methode", "chemin", "corps", "options"), [
    ("GET", "/publier", b"", {}),
    ("GET", "/publier/connexion", b"", {}),
    ("GET", "/publier/inconnue", b"", {}),
    ("GET", "/publier", b"", {"tls": False}),
    ("POST", "/publier/connexion", b"mot_de_passe=faux", {}),
    ("POST", "/publier/connexion", b"x", {"entetes": {"Origin": "https://ailleurs.test"}}),
])
def test_acces_t_toute_reponse_de_l_ecran_est_no_store(methode, chemin, corps, options):
    # T1-6 : pages, erreurs (401, 403, 404, 503) et redirections.
    assert requete(methode, chemin, corps, **options).envoyes["Cache-Control"] == "no-store"


def test_acces_t_le_no_store_ne_reste_pas_sur_le_gestionnaire():
    """T2-1 (07b-2, tour 2) : sur une connexion gardée ouverte, la requête suivante hors de l'écran
    ne doit pas hériter de l'enveloppe."""
    r = requete("GET", "/publier")

    assert "_send" not in vars(r)


def test_acces_t_les_redirections_et_l_interrupteur_ferme_sont_no_store(monkeypatch):
    assert connecter().envoyes["Cache-Control"] == "no-store"
    monkeypatch.setenv(review_publier.VAR_UI, "0")
    assert requete("GET", "/publier").envoyes["Cache-Control"] == "no-store"


@pytest.mark.parametrize(("origine", "hote"), [
    ("https://relecture.test", "relecture.test:8443"),  # sans port, alors que le serveur en a un
    ("https://relecture.test:443", "relecture.test:8443"),
    ("http://relecture.test:8443", "relecture.test:8443"),  # pas https
    ("https://relecture.test:8444", "relecture.test:8443"),
], ids=["sans-port", "autre-port", "http", "port-voisin"])
def test_acces_t_a4_origine_sans_https_ou_sans_le_port_exact_refusee(origine, hote):
    # T1-7 : en LAN, `_is_same_origin` admet un schéma quelconque et une origine sans port.
    r = requete("POST", "/publier/connexion", b"mot_de_passe=x", entetes={"Origin": origine, "Host": hote})

    assert r.statut == 403
    assert r.rfile.tell() == 0


def test_acces_t_a4_l_origine_https_avec_le_port_exact_passe():
    r = requete("POST", "/publier/connexion", b"mot_de_passe=faux",
                entetes={"Origin": "https://relecture.test:8443", "Host": "relecture.test:8443"})

    assert r.statut == 401


def test_acces_t_a4_sans_origine_l_ecran_refuse_meme_avec_l_en_tete_de_confiance():
    r = requete("POST", "/publier/connexion", b"mot_de_passe=faux",
                entetes={"Origin": None, "X-Reco-CSRF": "1"})

    assert r.statut == 403


# --- ACCES-503 ---------------------------------------------------------------------------------

@pytest.mark.parametrize(("methode", "chemin"), [("GET", "/publier/connexion"),
                                                 ("POST", "/publier/connexion")])
def test_acces_503_l_ecran_exige_https(methode, chemin):
    r = requete(methode, chemin, f"mot_de_passe={MOT_DE_PASSE}".encode(), tls=False)

    assert r.statut == 503
    assert "Set-Cookie" not in r.envoyes


def test_acces_503_variable_mal_formee_nommee_sans_sa_valeur(monkeypatch, caplog):
    valeur = "scrypt:15:8:1:valeur-secrete-de-test"
    monkeypatch.setenv(review_session.VAR_MOT_DE_PASSE, valeur)

    with caplog.at_level(logging.DEBUG):
        r = requete("GET", "/publier/connexion")

    assert r.statut == 503
    assert review_session.VAR_MOT_DE_PASSE in r.corps
    assert "valeur-secrete" not in r.corps + caplog.text
    assert r.envoyes["Content-Type"].startswith("text/plain")


# --- VECT-UI -----------------------------------------------------------------------------------

def test_vect_ui_python_joue_la_table_commune():
    table = json.loads(INTERRUPTEUR.read_bytes())
    assert table["variable"] == review_publier.VAR_UI

    for cas in table["cas"]:
        environ = {} if cas["valeur"] is None else {table["variable"]: cas["valeur"]}
        assert review_publier.ui_ouverte(environ) is cas["ouverte"], cas


def test_vect_ui_la_fixture_est_en_lf():
    assert b"\r" not in INTERRUPTEUR.read_bytes()
