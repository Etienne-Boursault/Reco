"""La connexion et la déconnexion de l'écran « Publier » (PR-07b-2, tranche 2.2, 22/11 ; table
T-CONNEXION du plan ; décisions PR07b-D9, D10, D11 ; ADR 0059).

Toutes les requêtes passent par la garde (`Handler.do_POST`, puis `servir_hors_relecture`) : par la
doublure de `test_review_publier_garde`, et, pour CONN-1, par un vrai serveur HTTPS sur la boucle
locale (la fixture TLS de 07b-1). L'heure est celle d'une horloge injectée (F15).

- C1 à C6 : une ligne de test par ligne de T-CONNEXION.
- CONN-1 : le cookie et ses attributs, de bout en bout ; le fichier ne garde que le SHA-256.
- CONN-2 : le frein par adresse, de bout en bout.
- CONN-3 : la déconnexion n'est qu'un POST, et elle efface la session.
- SESS-3 : un fichier des sessions illisible rend un 503 nommé, aucun cookie.
- JOURNAL-1 : ni la télémétrie, ni les journaux ne reçoivent le mot de passe ou l'adresse.
"""
from __future__ import annotations

import hashlib
import http.client
import logging
import threading
import urllib.parse
from datetime import UTC, datetime
from functools import partial
from pathlib import Path

import pytest

import review_publier
import review_session
import review_telemetrie
import review_tls
from review_routes import Handler
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    ADRESSE,
    MOT_DE_PASSE,
    _tls_de_la_doublure,
    avec_cookie,
    connecter,
    ecoute,
    ecran,
    horloge,
    jeton_de,
    requete,
    sessions_illisibles,
    socket_tls,
)

FIXTURE_TLS = Path(__file__).parent / "fixtures" / "tls"
ATTRIBUTS = "Path=/publier; Secure; HttpOnly; SameSite=Strict"
AUTRE_ADRESSE = "192.168.77.2"


def _sessions(tmp_path: Path) -> str:
    return (tmp_path / "publier" / "sessions.json").read_text(encoding="utf-8")


# --- T-CONNEXION, une ligne par ligne ----------------------------------------------------------

@pytest.mark.parametrize("corps", [b"", b"autre=1", b"mot_de_passe=a&mot_de_passe=b",
                                   b"mot_de_passe=" + b"x" * 1025],
                         ids=["vide", "sans-le-champ", "deux-fois", "plus-de-1-kio"])
def test_c1_corps_refuse_rien_ecrit(corps, tmp_path):
    r = requete("POST", "/publier/connexion", corps)

    assert r.statut == 400
    assert "Set-Cookie" not in r.envoyes
    assert not (tmp_path / "publier").exists()
    assert review_publier.frein._echecs == {}  # aucun échec compté


def test_c1_un_champ_de_1_kio_tout_juste_est_compare():
    assert connecter(mot="x" * 1024).statut == 401


def test_c2_adresse_fermee_le_mot_de_passe_n_est_pas_compare(monkeypatch):
    for _ in range(5):
        connecter(mot="faux")
    compares: list[str] = []
    monkeypatch.setattr(review_publier, "verifier_mot_de_passe", lambda s, e: compares.append(s) or True)

    r = connecter()

    assert r.statut == 429
    assert compares == []
    assert "Set-Cookie" not in r.envoyes


def test_c2_l_heure_de_reouverture_est_arrondie_a_la_minute_suivante_et_dite_a_paris():
    review_publier.horloge.t += 30  # l'horloge de la fixture `ecran` ; 08:00:30 UTC : fermée jusqu'à 08:15:30
    for _ in range(4):
        connecter(mot="faux")

    cinquieme, sixieme = connecter(mot="faux"), connecter()

    assert "réessaie à 09:16" in cinquieme.corps  # T1-1 : 08:16 UTC en hiver = 09:16 à Paris
    assert "réessaie à 09:16" in sixieme.corps


def test_c2_l_heure_de_reouverture_est_celle_de_paris_en_ete_aussi():
    review_publier.horloge.t = 1_815_638_430.0  # 2027-07-15 08:00:30 UTC
    for _ in range(4):
        connecter(mot="faux")

    assert "réessaie à 10:16" in connecter(mot="faux").corps  # T1-1 : 08:16 UTC en été = 10:16


@pytest.mark.parametrize(("utc", "attendu"), [
    ("2027-03-28T00:59:59", "01:59"),  # dernier dimanche de mars, 1 h UTC : le passage à l'heure d'été
    ("2027-03-28T01:00:00", "03:00"),
    ("2027-10-31T00:59:59", "02:59"),  # dernier dimanche d'octobre, 1 h UTC : retour à l'heure d'hiver
    ("2027-10-31T01:00:00", "02:00"),
], ids=["mars-avant", "mars-apres", "octobre-avant", "octobre-apres"])
def test_c2_les_bornes_du_changement_d_heure_de_paris(utc, attendu):
    t = datetime.fromisoformat(utc).replace(tzinfo=UTC).timestamp()

    assert review_publier._heure_de_paris(t) == attendu


def test_c3_le_max_age_du_cookie_est_la_duree_de_la_session(monkeypatch):
    monkeypatch.setattr(review_session, "DUREE_SESSION", 100)  # T1-3 : une seule valeur (F2)

    assert connecter().envoyes["Set-Cookie"].endswith("; Max-Age=100")


def test_c3_bon_mot_de_passe_303_et_cookie(tmp_path):
    r = connecter()

    assert r.statut == 303
    assert r.envoyes["Location"] == "/publier"
    assert hashlib.sha256(jeton_de(r).encode()).hexdigest() in _sessions(tmp_path)


def test_c4_faux_401_le_formulaire():
    r = connecter(mot="faux")

    assert r.statut == 401
    assert 'name="mot_de_passe"' in r.corps
    assert "Set-Cookie" not in r.envoyes


def test_c5_le_cinquieme_faux_ferme_et_alerte_sans_adresse(caplog):
    with caplog.at_level(logging.DEBUG):
        statuts = [connecter(mot="faux").statut for _ in range(5)]

    assert statuts == [401] * 4 + [429]
    assert "5 échecs" in caplog.text
    assert ADRESSE not in caplog.text


def test_c6_sess_3_sessions_illisibles_503_nomme_sans_cookie(tmp_path, caplog):
    sessions_illisibles(tmp_path)

    with caplog.at_level(logging.ERROR):
        r = connecter()

    assert r.statut == 503
    assert "sessions.json" in r.corps
    assert "Set-Cookie" not in r.envoyes
    assert "sessions.json" in caplog.text


# --- CONN-1 : de bout en bout, sur un vrai serveur HTTPS ---------------------------------------

@pytest.fixture
def serveur_https():
    contexte = review_tls.contexte_tls({review_tls.VAR_CERTIFICAT: str(FIXTURE_TLS / "serveur-de-test.pem"),
                                        review_tls.VAR_CLE: str(FIXTURE_TLS / "serveur-de-test-cle.pem")})
    serveur = review_tls.ServeurTLS(("127.0.0.1", 0), partial(Handler, source_id="source-de-test"), contexte)
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    yield serveur.server_address[1]
    serveur.shutdown()
    serveur.server_close()


def _https(port: int, methode: str, chemin: str, corps: str = "", entetes: dict | None = None):
    import ssl
    client = ssl.create_default_context(cafile=str(FIXTURE_TLS / "autorite-de-test.pem"))
    connexion = http.client.HTTPSConnection("127.0.0.1", port, context=client, timeout=5)
    try:
        connexion.request(methode, chemin, body=corps.encode(), headers={
            "Origin": f"https://127.0.0.1:{port}", "Content-Type": "application/x-www-form-urlencoded",
            **(entetes or {})})
        reponse = connexion.getresponse()
        return reponse.status, dict(reponse.getheaders()), reponse.read().decode("utf-8")
    finally:
        connexion.close()


def test_conn_1_de_bout_en_bout_cookie_et_attributs(serveur_https, tmp_path):
    corps = urllib.parse.urlencode({"mot_de_passe": MOT_DE_PASSE})

    statut, entetes, _ = _https(serveur_https, "POST", "/publier/connexion", corps)

    assert statut == 303
    assert entetes["Location"] == "/publier"
    cookie = entetes["Set-Cookie"]
    jeton = cookie.split(";")[0].removeprefix("reco_publier=")
    assert cookie == f"reco_publier={jeton}; {ATTRIBUTS}; Max-Age=28800"
    fichier = _sessions(tmp_path)
    assert jeton not in fichier
    assert hashlib.sha256(jeton.encode()).hexdigest() in fichier

    statut, _, page = _https(serveur_https, "GET", "/publier", entetes={"Cookie": f"reco_publier={jeton}"})
    assert statut == 200
    assert "deconnexion" in page


def test_acces_503_de_bout_en_bout_sur_un_serveur_http():
    from http.server import HTTPServer
    serveur = HTTPServer(("127.0.0.1", 0), partial(Handler, source_id="source-de-test"))
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    try:
        connexion = http.client.HTTPConnection("127.0.0.1", serveur.server_address[1], timeout=5)
        connexion.request("GET", "/publier/connexion")
        reponse = connexion.getresponse()
        assert (reponse.status, "exige HTTPS" in reponse.read().decode("utf-8")) == (503, True)
        connexion.close()
    finally:
        serveur.shutdown()
        serveur.server_close()


# --- CONN-2 : le frein par adresse -------------------------------------------------------------

def test_conn_2_le_frein_ferme_une_adresse_seule_pendant_15_minutes():
    statuts = [connecter(mot="faux").statut for _ in range(5)]
    assert statuts == [401, 401, 401, 401, 429]

    assert connecter().statut == 429  # le 6e, juste
    assert connecter(adresse=AUTRE_ADRESSE).statut == 303

    review_publier.horloge.t += 15 * 60
    assert connecter().statut == 303


# --- CONN-3 : la déconnexion -------------------------------------------------------------------

def test_conn_3_la_deconnexion_efface_la_session_et_le_cookie(tmp_path):
    jeton = jeton_de(connecter())
    cle = hashlib.sha256(jeton.encode()).hexdigest()
    assert cle in _sessions(tmp_path)

    assert requete("GET", "/publier/deconnexion", **avec_cookie(jeton)).statut == 404
    r = requete("POST", "/publier/deconnexion", **avec_cookie(jeton))

    assert r.statut == 303
    assert r.envoyes["Location"] == "/publier/connexion"
    assert r.envoyes["Set-Cookie"] == f"reco_publier=; {ATTRIBUTS}; Max-Age=0"
    assert cle not in _sessions(tmp_path)
    assert requete("GET", "/publier", **avec_cookie(jeton)).statut == 401


# --- JOURNAL-1 ---------------------------------------------------------------------------------

def test_journal_1_ni_telemetrie_ni_mot_de_passe_dans_les_journaux(monkeypatch, caplog):
    evenements: list[tuple] = []
    monkeypatch.setattr(review_telemetrie, "enregistrer_evenement", lambda *a, **k: evenements.append(a))
    revues: list[str] = []
    journal = Handler._journal_revue

    def espion(self, route, data):
        revues.append(route)
        return journal(self, route, data)

    monkeypatch.setattr(Handler, "_journal_revue", espion)

    with caplog.at_level(logging.DEBUG):
        jeton = jeton_de(connecter())
        connecter(mot="faux")
        requete("POST", "/publier/deconnexion", **avec_cookie(jeton))

    assert revues == []
    assert evenements == []
    assert MOT_DE_PASSE not in caplog.text
    assert jeton not in caplog.text
    assert ADRESSE not in caplog.text
