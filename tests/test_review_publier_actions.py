"""Lever, retirer, rétablir sous le mot de passe, et l'alerte des connexions (PR-07b-7, tranche 7.3, 23/11 ;
plan PR-07b § 1.7, § 3.4 T-ACTION, § 3.2 C5, § 3.14 T-LEVER et § 5.7 ; décisions PR07b-D10, D31, PR07b-6.3-a).

Chaque requête passe par la garde (la `Doublure` de `test_review_publier_garde`), une session ouverte ; l'écoute
est le double `ecoute`, qui rend ce que le client tire des fixtures écrites par le TypeScript (F1 :
`client_publieur._juger` sur leurs octets). L'heure est celle de l'horloge injectée (F15). Attendus en dur (F6).

- ACTION-T : T1 à T5 sur `/publier/lever`, `/publier/retirer`, `/publier/retablir` (`/publier/publier` :
  `test_review_publier_publier`) ; le 4e faux : 401, le 5e : 429 et un appel à `/signaler`.
- LEVER-T : L1, L5, L6, L7 (L2 à L4, la case « j'accepte l'écart » : `test_review_publier_ecart.py`).
- EPISODE-1 : retirer puis rétablir par l'écran ; un motif vide : 400 (le journal des deux lignes : `sortie.test.ts`).
- SIGNAL-1 : une fermeture, un appel à `/signaler`, ni adresse ni navigateur ; l'échec suivant, aucun.
- SIGNAL-2 : `/signaler` en échec : journalisé, la page du 5e échec porte une phrase fixe (R2T1-2), l'écran suivant
  dit « la dernière alerte des connexions n'est pas partie » (F4, PR07b-7.T1-a ; la table de l'alerte : `test_review_alerte_connexion.py`).
"""
# ruff: noqa: F811 (la fixture `ecoute`, importée de la garde, est demandée par son nom)
from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import sys
import urllib.parse
from pathlib import Path

import pytest

import client_publieur
import review_publier
import review_publier_actions
from client_publieur import Reponse
from review_render_publier import page_ecran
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
    socket_tls,
)
from test_review_render_publier import formulaire

review_publier_actions.inscrire()

RACINE = Path(__file__).parent.parent
ECOUTE = RACINE / "tests" / "fixtures" / "ecoute"
PHRASE = "Ces essais répétés peuvent déclencher une alerte."  # R2T1-2, PR07bR-2.T1-a
FAIT = "BLOQUE-ECHECS-REMISE levé"  # le texte de `lever-fait.json`
RETIRE = "épisode e5 : retrait noté au journal ; le site ne le retire qu’à la confirmation d’un lot qui porte cet événement"
RETABLI = ("épisode e5 : rétablissement noté au journal ; le site ne le rétablit qu’à la confirmation d’un lot qui porte "
           "cet événement, et seulement s’il est déjà publié ou finalisé")
L1 = "déjà levé, ou jamais posé : actualise"


def du_client(route: str, nom: str) -> Reponse:
    return client_publieur._juger(route, 200, (ECOUTE / nom).read_bytes(), "un")


def ecran_avec(*blocages: str) -> Reponse:
    """Le `/ecran` d'`ecran-bloque-200.json`, ses blocages posés (`apres.blocages`) remplacés, jugé par le client."""
    o = json.loads((ECOUTE / "ecran-bloque-200.json").read_bytes())
    o["ecran"]["apres"]["blocages"] = list(blocages)
    return client_publieur._juger("/ecran", 200, json.dumps(o).encode(), "un")


# Chaque route : son chemin, ses champs bons, la route de l'écoute et le corps qu'elle reçoit, le texte de `fait`.
ROUTES = {
    "lever": ("/publier/lever", {"blocage": "BLOQUE-ECHECS-REMISE"}, "/lever", FAIT),
    "retirer": ("/publier/retirer", {"guid": "e5", "motif": "doublon"}, "/retirer-episode", RETIRE),
    "retablir": ("/publier/retablir", {"guid": "e5"}, "/retablir-episode", RETABLI),
}


@pytest.fixture
def session(ecoute):
    ecoute.reponses.update({"/ecran": ecran_avec("BLOQUE-ECHECS-REMISE"), "/lever": du_client("/lever", "lever-fait.json"),
                            "/retirer-episode": du_client("/retirer-episode", "retirer-fait.json"),
                            "/retablir-episode": du_client("/retablir-episode", "retablir-fait.json")})
    s = avec_cookie(jeton_de(connecter()))
    ecoute.appels.clear()
    return s


def agir(nom: str, session: dict, mot=MOT_DE_PASSE, **changes):
    chemin, champs, _route, _texte = ROUTES[nom]
    valeurs = {k: v for k, v in {**champs, "mot_de_passe": mot, **changes}.items() if v is not None}
    return requete("POST", chemin, urllib.parse.urlencode(valeurs, doseq=True).encode(), **session)


def suivre(r, session: dict):
    """Le 303 d'une action (C-4), suivi une fois ; les appels de la page d'arrivée ne comptent pas dans ceux de l'action."""
    if r.statut != 303:
        return r
    appels = list(review_publier.appeler.appels)
    page = requete("GET", r.envoyes["Location"], **session)
    review_publier.appeler.appels[:] = appels
    return page


def agir_suivi(nom: str, session: dict, **options):
    return suivre(agir(nom, session, **options), session)


def routes(ecoute) -> list[str]:
    return [route for route, _ in ecoute.appels]


def comparer_rien(monkeypatch) -> list[str]:
    compares: list[str] = []
    monkeypatch.setattr(review_publier, "verifier_mot_de_passe", lambda s, e: compares.append(s) or True)
    return compares


# --- ACTION-T : T1 à T5 sur chaque route ---------------------------------------------------------

T1 = [
    ("lever", {"blocage": None}), ("lever", {"blocage": ["BLOQUE-X", "BLOQUE-X"]}), ("lever", {"blocage": "x"}),
    ("lever", {"blocage": "bloque-x"}), ("lever", {"blocage": "../BLOQUE-X"}), ("lever", {"blocage": "BLOQUE-"}),
    ("retirer", {"guid": None}), ("retirer", {"guid": ["e5", "e5"]}), ("retirer", {"guid": "a/b"}), ("retirer", {"guid": "x" * 301}),
    ("retirer", {"motif": None}), ("retirer", {"motif": ""}), ("retirer", {"motif": "x" * 1001}), ("retirer", {"motif": "a\0b"}),
    ("retirer", {"motif": "\U0001F600" * 501}),  # 1002 unités UTF-16, la mesure de `MOTIF` (zod)
    ("retablir", {"guid": None}), ("retablir", {"guid": "a b"}),
]


@pytest.mark.parametrize(("nom", "changes"), T1, ids=[f"{n}-{i}" for i, (n, _) in enumerate(T1)])
def test_t1_un_champ_absent_ou_hors_de_sa_forme_400_mot_de_passe_non_lu(nom, changes, ecoute, session, monkeypatch):
    compares = comparer_rien(monkeypatch)

    r = agir(nom, session, **changes)

    assert r.statut == 400
    assert ecoute.appels == [] and compares == []
    assert review_publier.frein._echecs == {}


@pytest.mark.parametrize(("nom", "changes"), [
    ("retirer", {"guid": "x" * 300, "motif": "x" * 1000}), ("retirer", {"motif": "\U0001F600" * 500}),
    ("retablir", {"guid": "--e5._~"}), ("lever", {"blocage": "BLOQUE-0"}),
], ids=["300-et-1000", "500-emojis", "guid-tirets", "blocage-court"])
def test_t1_les_bornes_passent(nom, changes, ecoute, session):
    assert agir(nom, session, mot="faux", **changes).statut == 401


@pytest.mark.parametrize("nom", ROUTES)
def test_t2_adresse_fermee_429_le_mot_de_passe_n_est_pas_compare(nom, ecoute, session, monkeypatch):
    for _ in range(5):
        connecter(mot="faux")
    ecoute.appels.clear()
    compares = comparer_rien(monkeypatch)

    r = agir(nom, session)

    assert r.statut == 429 and "réessaie à" in r.corps
    assert ecoute.appels == [] and compares == []


@pytest.mark.parametrize("mot", [None, "", "x" * 1025, "faux", [MOT_DE_PASSE, MOT_DE_PASSE]],
                         ids=["absent", "vide", "plus-de-1-kio", "faux", "repete"])
@pytest.mark.parametrize("nom", ROUTES)
def test_t3_401_l_ecran_de_nouveau_l_echec_compte(nom, mot, ecoute, session):
    r = agir(nom, session, mot=mot)

    assert r.statut == 401
    assert "Mot de passe faux" in r.corps and "blocages : BLOQUE-ECHECS-REMISE" in r.corps  # l'écran relu
    assert ecoute.appels == [("/ecran", {})]  # rien qui écrive (F17, 6.3-a)
    assert len(review_publier.frein._echecs[ADRESSE]) == 1


@pytest.mark.parametrize("nom", ROUTES)
def test_t4_le_5e_faux_429_l_adresse_fermee_et_une_alerte(nom, ecoute, session, caplog):
    with caplog.at_level(logging.DEBUG):
        statuts = [agir(nom, session, mot="faux").statut for _ in range(5)]

    assert statuts == [401] * 4 + [429]
    assert ecoute.appels[4:] == [("/signaler", {"cause": "connexion"})] and routes(ecoute) == ["/ecran"] * 4 + ["/signaler"]
    assert ADRESSE not in caplog.text
    assert agir(nom, session).statut == 429  # le bon mot de passe ne passe plus, et rien n'est appelé
    assert len(ecoute.appels) == 5


@pytest.mark.parametrize("nom", ROUTES)
def test_t5_le_bon_mot_de_passe_lance_et_dit_le_texte(nom, ecoute, session):
    _chemin, champs, route, texte = ROUTES[nom]

    r = agir_suivi(nom, session)

    assert r.statut == 200
    assert ecoute.appels[-1] == (route, champs)
    assert f'<p class="flash flash-info" role="alert">{texte}</p>' in r.corps
    assert review_publier.frein._echecs == {}


@pytest.mark.parametrize(("reponse", "classe"), [
    (Reponse("attendre", client_publieur.RELIRE), "flash-warning"),
    (Reponse("rien", "publication coupée"), "flash-info"),
    (Reponse("erreur", client_publieur.ACCORD), "flash-error"),
], ids=["attendre", "rien", "erreur"])
@pytest.mark.parametrize("nom", ROUTES)
def test_t5_une_reponse_sans_ligne_s_affiche(nom, reponse, classe, ecoute, session):
    ecoute.reponses[ROUTES[nom][2]] = reponse

    r = agir_suivi(nom, session)

    assert r.statut == 200  # la page d'arrivée, l'état restant lisible (C-4)
    assert f'<p class="flash {classe}" role="alert">{reponse.texte}</p>' in r.corps


# --- LEVER-T : L1, L5, L6, L7 (L2 à L4 : `test_review_publier_ecart.py`) --------------------------

def test_l1_absent_du_dernier_ecran_rien_n_est_lance(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_avec("BLOQUE-REMISE-INCERTAINE")

    r = agir_suivi("lever", session)

    assert r.statut == 200 and f'<p class="flash flash-warning" role="alert">{L1}</p>' in r.corps
    assert ecoute.appels == [("/ecran", {})]


def test_l1_l_ecran_illisible_rien_n_est_lance(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("erreur", client_publieur.ILLISIBLE)

    r = agir_suivi("lever", session)

    assert r.statut == 503 and client_publieur.ILLISIBLE in r.corps
    assert routes(ecoute) == ["/ecran"]


@pytest.mark.parametrize("blocage", ["BLOQUE-RECUPERATION", "BLOQUE-ECHECS-REMISE"], ids=["L5", "L6"])
def test_l5_l6_un_blocage_pose_est_leve(blocage, ecoute, session):
    ecoute.reponses["/ecran"] = ecran_avec("BLOQUE-REMISE-INCERTAINE", blocage)

    r = agir_suivi("lever", session, blocage=blocage)

    assert r.statut == 200
    assert ecoute.appels == [("/ecran", {}), ("/lever", {"blocage": blocage})]


def test_l7_un_refus_se_dit_en_erreur(ecoute, session):
    ecoute.reponses["/lever"] = du_client("/lever", "lever-refus.json")

    r = agir_suivi("lever", session)

    assert r.statut == 200
    assert '<p class="flash flash-error" role="alert">BLOQUE-ECHECS-REMISE n’est pas posé : rien à lever</p>' in r.corps


def test_lever_t_les_boutons_sur_chaque_blocage_sauf_recuperation_en_attente():
    o = json.loads((ECOUTE / "ecran-bloque-200.json").read_bytes())
    o["ecran"]["donnees"]["blocages"].append({"nom": "RECUPERATION-EN-ATTENTE", "le": None, "motif": "import en attente"})
    page = page_ecran(o)

    vue = o["vue"]["donnees"]["preparation"]  # T1-9 : la vue ouverte, champ caché facultatif
    assert formulaire(page, "/publier/lever") == {"blocage": ("BLOQUE-ECHECS-REMISE", "hidden"), "vue": (vue, "hidden"), "mot_de_passe": (None, "password")}
    assert page.count('action="/publier/lever"') == 1 and "RECUPERATION-EN-ATTENTE (import en attente)" in page


@pytest.mark.parametrize("nom", ["BLOQUE-test.old", "BLOQUE-note", "bloque-x", "BLOQUE-", "BLOQUE-X<b>"])
def test_t1_3_pas_de_bouton_sur_un_nom_que_la_route_refuse_toujours(nom, ecoute, session):
    o = json.loads((ECOUTE / "ecran-bloque-200.json").read_bytes())
    o["ecran"]["donnees"]["blocages"] = [{"nom": nom, "le": None, "motif": "posé à la main"}]
    page = page_ecran(o)

    assert 'action="/publier/lever"' not in page and "à lever au terminal" in page  # le texte remplace le bouton
    assert agir("lever", session, blocage=nom).statut == 400  # et la route le refuse bien : une seule règle (F2)


def test_t1_3_le_bouton_et_la_route_jugent_par_la_meme_fonction():
    assert review_publier_actions.FORMES["blocage"] is review_publier_actions.se_leve


# --- T1-5 : le mot de passe faux nomme l'action en cours ----------------------------------------

@pytest.mark.parametrize(("nom", "attendu"), [("lever", "rien n’est levé"), ("retirer", "rien n’est retiré"), ("retablir", "rien n’est rétabli")])
def test_t1_5_un_mot_de_passe_faux_nomme_l_action_et_non_une_publication(nom, attendu, ecoute, session):
    r = agir(nom, session, mot="faux")

    assert r.statut == 401 and f"Mot de passe faux : {attendu}." in r.corps and "rien n’est publié" not in r.corps


# --- T1-9 : un mot de passe faux garde la vue ouverte -------------------------------------------

VUE_OUVERTE = "42-a9e5504dfc1b"


def test_t1_9_les_formulaires_de_l_etat_portent_la_vue_ouverte():
    o = json.loads((ECOUTE / "ecran-vue-retour-200.json").read_bytes())
    o["ecran"]["donnees"]["blocages"] = [{"nom": "BLOQUE-ECHECS-REMISE", "le": None, "motif": "x"}]
    page = page_ecran(o)

    assert formulaire(page, "/publier/lever")["vue"] == (VUE_OUVERTE, "hidden")
    assert formulaire(page, "/publier/retirer")["vue"] == (VUE_OUVERTE, "hidden")
    assert formulaire(page, "/publier/retablir")["vue"] == (VUE_OUVERTE, "hidden")


@pytest.mark.parametrize("nom", ROUTES)
def test_t1_9_un_mot_de_passe_faux_relit_l_ecran_avec_la_vue(nom, ecoute, session):
    r = agir(nom, session, mot="faux", vue=VUE_OUVERTE)

    assert r.statut == 401 and ecoute.appels == [("/ecran", {"vue": VUE_OUVERTE})]


@pytest.mark.parametrize("vue", [["a", "b"], "../x", "42-ZZZ", ""], ids=["repetee", "chemin", "hors-forme", "vide"])
@pytest.mark.parametrize("nom", ROUTES)
def test_t1_9_une_vue_hors_de_sa_forme_est_refusee_sans_rien_lire(nom, vue, ecoute, session, monkeypatch):
    compares = comparer_rien(monkeypatch)

    r = agir(nom, session, vue=vue)

    assert r.statut == 400 and ecoute.appels == [] and compares == []


@pytest.mark.parametrize("nom", ROUTES)
def test_t1_9_le_bon_mot_de_passe_n_envoie_pas_la_vue_a_l_ecoute(nom, ecoute, session):
    agir(nom, session, vue=VUE_OUVERTE)

    assert ecoute.appels[-1] == (ROUTES[nom][2], ROUTES[nom][1])


# --- EPISODE-1 ---------------------------------------------------------------------------------

def test_episode_1_retirer_puis_retablir_par_l_ecran(ecoute, session):
    assert agir("retirer", session).statut == 303
    assert agir("retablir", session).statut == 303

    assert ecoute.appels == [("/retirer-episode", {"guid": "e5", "motif": "doublon"}), ("/retablir-episode", {"guid": "e5"})]


def test_episode_1_les_formulaires_portent_le_mot_de_passe():
    page = page_ecran(json.loads((ECOUTE / "ecran-200.json").read_bytes()))

    assert formulaire(page, "/publier/retirer") == {"guid": (None, "text"), "motif": (None, "text"), "mot_de_passe": (None, "password")}
    assert formulaire(page, "/publier/retablir") == {"guid": (None, "text"), "mot_de_passe": (None, "password")}
    assert 'action="/publier/retirer"' not in page_ecran(None, Reponse("attendre", client_publieur.RELIRE))  # sans état, aucun


# --- SIGNAL-1, SIGNAL-2 ------------------------------------------------------------------------

def test_signal_1_une_fermeture_une_alerte_sans_adresse_ni_navigateur(ecoute, session, caplog):
    with caplog.at_level(logging.DEBUG):
        statuts = [connecter(mot="faux").statut for _ in range(6)]  # C4 ×4, C5, puis C2

    assert statuts == [401] * 4 + [429, 429]
    assert ecoute.appels == [("/signaler", {"cause": "connexion"})]  # la cause seule : ni adresse ni navigateur
    assert ADRESSE not in caplog.text
    review_publier.horloge.t += 15 * 60  # l'adresse rouvre : une nouvelle fermeture, une nouvelle alerte
    for _ in range(5):
        connecter(mot="faux")
    assert routes(ecoute) == ["/signaler", "/signaler"]


def test_signal_1_une_autre_adresse_moins_de_quinze_minutes_apres_n_envoie_rien_de_plus(ecoute, session):
    for _ in range(5):
        connecter(mot="faux")
    review_publier.horloge.t += 60  # une autre adresse se ferme à son tour, 1 min après
    r = [connecter(adresse="192.168.77.2", mot="faux") for _ in range(5)][-1]

    assert r.statut == 429 and routes(ecoute) == ["/signaler"]  # une alerte au plus par 15 min, quelle que soit l'adresse
    assert PHRASE in r.corps and "déjà de partir" not in r.corps  # R2T1-2 : la même phrase, quel que soit l'état


def test_signal_1_la_page_du_5e_echec_porte_la_phrase_fixe(ecoute, session):
    r = [connecter(mot="faux") for _ in range(5)][-1]

    assert r.statut == 429 and PHRASE in r.corps and "part vers le salon" not in r.corps


@pytest.mark.parametrize("reponse", [
    Reponse("attendre", client_publieur.RELIRE, retentable=True), Reponse("erreur", client_publieur.ACCORD),
    du_client("/signaler", "signaler-refus.json"),
    du_client("/signaler", "signaler-salon-refus.json"),
], ids=["attendre", "erreur", "refus", "salon"])
def test_signal_2_un_echec_se_journalise_et_se_dit(reponse, ecoute, session, caplog):
    ecoute.reponses["/signaler"] = reponse
    with caplog.at_level(logging.ERROR):
        r = [agir("retablir", session, mot="faux") for _ in range(5)][-1]
        suivant = requete("GET", "/publier", **session)  # l'écran suivant

    assert r.statut == 429 and PHRASE in r.corps and "n’est pas partie" not in r.corps  # R2T1-2
    assert "alerte des connexions non envoyée" in caplog.text and ADRESSE not in caplog.text
    assert suivant.statut == 200 and "La dernière alerte des connexions n’est pas partie" in suivant.corps


def test_signal_2_attendre_puis_fait_au_nouvel_essai_ne_dit_rien_de_perdu(ecoute, session):
    ecoute.reponses["/signaler"] = [Reponse("attendre", client_publieur.RELIRE, retentable=True), du_client("/signaler", "signaler-fait.json")]
    for _ in range(5):
        connecter(mot="faux")

    assert routes(ecoute) == ["/signaler", "/signaler"]
    assert "n’est pas partie" not in requete("GET", "/publier", **session).corps


def test_signal_2_attendre_pendant_quinze_minutes_est_dit_a_l_ecran_suivant(ecoute, session):
    ecoute.reponses["/signaler"] = Reponse("attendre", client_publieur.RELIRE, retentable=True)
    for _ in range(5):
        connecter(mot="faux")

    assert len(routes(ecoute)) == 16  # une minute entre deux essais, 15 min au plus
    assert "La dernière alerte des connexions n’est pas partie" in requete("GET", "/publier", **session).corps


def test_r18_un_envoi_incertain_n_est_pas_rejoue_et_se_dit_non_confirme(ecoute, session):
    ecoute.reponses["/signaler"] = Reponse("attendre", client_publieur.RELIRE)  # borne, fils, illisible ou connexion coupée
    for _ in range(5):
        connecter(mot="faux")

    assert routes(ecoute) == ["/signaler"]
    corps = requete("GET", "/publier", **session).corps
    assert "La dernière alerte des connexions n’est pas confirmée : elle a peut-être été reçue." in corps
    assert "n’est pas partie" not in corps


def test_signal_2_une_alerte_envoyee_ne_dit_rien_de_plus(ecoute, session):
    r = [connecter(mot="faux") for _ in range(5)][-1]

    assert r.statut == 429 and "n’est pas partie" not in requete("GET", "/publier", **session).corps


# --- F2 : les formes recopiées du TypeScript ---------------------------------------------------

def test_f2_les_formes_sont_celles_du_typescript():
    principal = (RACINE / "src" / "publieur" / "principal.ts").read_text(encoding="utf-8")
    lever = re.search(r"lever: \{ argument: \{ nom: 'blocage', forme: \(v\) => /\^\((.+?)\)\$/\.test\(v\)", principal)[1]
    assert lever == review_publier_actions.BLOCAGE.pattern
    formes = (RACINE / "src" / "lib" / "catalog" / "formes.ts").read_text(encoding="utf-8")
    assert f"  episode: /^{review_publier_actions._EPISODE.pattern}$/," in formes
    assert "export const MOTIF = z.string().min(1).max(1000);" in (RACINE / "src" / "publieur" / "retraits.ts").read_text(encoding="utf-8")
    assert review_publier_actions.MAX_MOTIF == 1000


# --- T1-10 : les routes d'action, atteintes par l'entrée réelle (PR-07b-R2, R2.5a, 24/11) ----------

# Un processus neuf, où aucun autre test n'a rempli `ROUTES` : l'entrée est chargée comme au démarrage, hors `__main__` pour
# ne pas lancer le serveur. Sans session, une route inscrite répond 401 ; une route oubliée répondrait 404, sans autre signe.
SONDE_ENTREE = """
import io, pathlib, runpy, socket, ssl, sys
runpy.run_path(sys.argv[1], run_name="chargement")
import common, review_hors_relecture
common.OUTPUT_DIR = pathlib.Path(sys.argv[2])
contexte = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
contexte.check_hostname = False
contexte.verify_mode = ssl.CERT_NONE
class Requete:
    client_address = ("127.0.0.1", 1)
    headers = {"Host": "h", "Origin": "https://h", "Content-Length": "0"}
    rfile = io.BytesIO()
    connection = contexte.wrap_socket(socket.socket(), do_handshake_on_connect=False)
    def __init__(self, path): self.path, self.code = path, None
    def _is_same_origin(self): return True
    def _send(self, code, *_, **__): self.code = code
    def _send_404(self): self.code = 404
codes = []
for nom in ("lever", "retirer", "retablir", "inconnue"):
    requete = Requete(f"/publier/{nom}")
    review_hors_relecture.servir_hors_relecture(requete, "POST")
    codes.append(requete.code)
print(*codes)
"""


def _processus_neuf(*commande: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-c", *commande], capture_output=True, encoding="utf-8", timeout=60, check=False,
                          stdin=subprocess.DEVNULL, env={**os.environ, "PYTHONPATH": str(RACINE / "tools")})


@pytest.mark.parametrize("entree", ["tools/review_server.py", "docker/review_launcher.py"])
def test_t1_10_l_entree_reelle_atteint_les_routes_d_action(entree, tmp_path):
    sortie = _processus_neuf(SONDE_ENTREE, str(RACINE / entree), str(tmp_path))
    assert sortie.stdout.split() == ["401", "401", "401", "404"], sortie.stderr


def test_t1_10_plus_d_import_circulaire_et_inscrire_est_idempotente():
    code = ("import sys, review_publier as rp\n"
            "assert 'review_publier_actions' not in sys.modules\n"
            "avant = len(rp.ROUTES)\n"
            "import review_publier_actions as actions\n"
            "assert len(rp.ROUTES) == avant\n"
            "actions.inscrire()\n"
            "actions.inscrire()\n"
            "print(len(rp.ROUTES) - avant)")
    sortie = _processus_neuf(code)
    assert sortie.stdout.strip() == "3", sortie.stderr
