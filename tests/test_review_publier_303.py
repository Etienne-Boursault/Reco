"""T-ACTION, le 303 de chaque action (PR-07b-R1, tranches R1.7a et R1.7b, 23/11 ; plan PR-07b-R § 3.6, H1 à H5 ; PR07bR-D6, constats C-4 et C-7).

Après le bon mot de passe, toute issue de lever, retirer, rétablir et publier redirige et son avis s'affiche une fois sur la page
d'arrivée : recharger ne renvoie plus le formulaire. L'horloge est injectée (F15), les attendus en dur (F6) ;
l'écoute est le double de `test_review_publier_garde`, sur les fixtures du TypeScript (F1).
"""
# ruff: noqa: F811 (les fixtures, importées, sont demandées par leur nom)
from __future__ import annotations

import json
import logging

import pytest

import client_publieur
import review_publier
from client_publieur import ACCORD, ILLISIBLE, RELIRE, Reponse
from test_review_publier_actions import (  # noqa: F401
    ECOUTE,
    FAIT,
    L1,
    ROUTES,
    agir,
    du_client,
    ecran_avec,
    routes,
    session,
)
from test_review_publier_ecart import ATTENTE, CHANGE, L2, TENUS, VUS, ecran_k
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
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
from test_review_publier_publier import NOM, publier

VUE = "42-a9e5504dfc1b"
REFUS = "BLOQUE-ECHECS-REMISE n’est pas posé : rien à lever"
ECART = {"blocage": ATTENTE, "accepte": "1", **VUS}
CIBLE = "/publier?actualise=1"


def flash(classe: str, texte: str) -> str:
    return f'<p class="flash {classe}" role="alert">{texte}</p>'


def jeton(session: dict) -> str:
    return session["entetes"]["Cookie"].split(f"{review_publier.COOKIE}=")[1]


def _l1(e):
    e.reponses["/ecran"] = ecran_avec("BLOQUE-REMISE-INCERTAINE")
    return {}, "flash-warning", L1


def _l2(e):
    e.reponses["/ecran"] = ecran_k("ecran-conflit-200.json", ATTENTE)
    return ECART, "flash-warning", L2


def _change(e):
    e.reponses["/ecran"] = ecran_k("ecran-defauts-200.json", defauts=["premier défaut", "un autre défaut"])
    return ECART, "flash-warning", CHANGE


def _fait(e):
    return {}, "flash-info", FAIT


def _l4(e):
    e.reponses["/ecran"] = ecran_k("ecran-defauts-200.json")
    return ECART, "flash-info", f"{FAIT} : {TENUS}"


def _refus(e):
    e.reponses["/lever"] = du_client("/lever", "lever-refus.json")
    return {}, "flash-error", REFUS


def _lever_attendre(e):
    e.reponses["/lever"] = Reponse("attendre", RELIRE)
    return {}, "flash-warning", RELIRE


def _lever_rien(e):
    e.reponses["/lever"] = Reponse("rien", "publication coupée")
    return {}, "flash-info", "publication coupée"


def _lever_erreur(e):
    e.reponses["/lever"] = Reponse("erreur", ACCORD)
    return {}, "flash-error", ACCORD


def _ecran_attendre(e):
    e.reponses["/ecran"] = [Reponse("attendre", RELIRE), ecran_avec("BLOQUE-ECHECS-REMISE")]
    return {}, "flash-warning", RELIRE


def _ecran_erreur(e):
    e.reponses["/ecran"] = [Reponse("erreur", ILLISIBLE), ecran_avec("BLOQUE-ECHECS-REMISE")]
    return {}, "flash-error", ILLISIBLE


H1 = [_l1, _l2, _change, _fait, _l4, _refus, _lever_attendre, _lever_rien, _lever_erreur, _ecran_attendre, _ecran_erreur]


@pytest.mark.parametrize("vue", [None, VUE], ids=["sans-vue", "avec-vue"])
@pytest.mark.parametrize("issue", H1, ids=[f.__name__[1:] for f in H1])
def test_h1_toute_issue_redirige_et_l_avis_se_dit_une_fois(issue, vue, ecoute, session):
    champs, classe, texte = issue(ecoute)

    r = agir("lever", session, **champs, **({"vue": vue} if vue else {}))

    assert r.statut == 303 and r.corps == ""
    assert r.envoyes["Location"] == (f"/publier?vue={VUE}" if vue else CIBLE)
    assert r.envoyes["Cache-Control"] == "no-store"
    ecoute.appels.clear()
    page = requete("GET", r.envoyes["Location"], **session)
    assert page.statut == 200 and flash(classe, texte) in page.corps
    assert ecoute.appels == [("/ecran", {"vue": VUE} if vue else {})]
    if isinstance(ecoute.reponses["/ecran"], list):
        ecoute.reponses["/ecran"] = ecran_avec("BLOQUE-ECHECS-REMISE")
    assert flash(classe, texte) not in requete("GET", r.envoyes["Location"], **session).corps  # recharger ne le redit pas


def test_f17_recharger_la_page_d_arrivee_ne_relance_jamais_l_action(ecoute, session):
    r = agir("lever", session)

    for _ in range(3):
        assert requete("GET", r.envoyes["Location"], **session).statut == 200

    assert routes(ecoute) == ["/ecran", "/lever", "/ecran", "/ecran", "/ecran"]


@pytest.mark.parametrize("champs", [{"blocage": None}, {"blocage": "x"}, {"accepte": "0"}], ids=["t1-absent", "t1-forme", "t1-case"])
def test_h4_la_forme_reste_un_400_sans_avis(champs, ecoute, session):
    r = agir("lever", session, **champs)

    assert r.statut == 400 and "Location" not in r.envoyes
    assert review_publier.boite_avis._avis == {}


def test_h4_l3_la_case_non_cochee_reste_un_400_sans_avis(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json")

    r = agir("lever", session, blocage=ATTENTE, **VUS)

    assert r.statut == 400 and "non cochée" in r.corps and "Location" not in r.envoyes
    assert routes(ecoute) == ["/ecran"] and review_publier.boite_avis._avis == {}


def test_h5_un_mot_de_passe_faux_garde_sa_reponse_sans_avis(ecoute, session):
    r = agir("lever", session, mot="faux")

    assert r.statut == 401 and "Mot de passe faux : rien n’est levé." in r.corps and "Location" not in r.envoyes
    assert routes(ecoute) == ["/ecran"] and review_publier.boite_avis._avis == {}


def test_h5_l_adresse_fermee_garde_son_429_sans_avis(ecoute, session):
    for _ in range(5):
        connecter(mot="faux")

    r = agir("lever", session)

    assert r.statut == 429 and "Location" not in r.envoyes and review_publier.boite_avis._avis == {}


def test_aucun_secret_dans_l_avis_l_adresse_ni_le_journal(ecoute, session, caplog):
    with caplog.at_level(logging.DEBUG):
        r = agir("lever", session)
        boite = repr(review_publier.boite_avis._avis)
        page = requete("GET", r.envoyes["Location"], **session)

    for secret in (MOT_DE_PASSE, jeton(session)):
        assert secret not in r.envoyes["Location"] and secret not in boite and secret not in caplog.text and secret not in page.corps


def test_l_avis_d_une_session_n_est_pas_lu_par_une_autre(ecoute, session):
    autre = avec_cookie(jeton_de(connecter()))
    r = agir("lever", session)

    assert flash("flash-info", FAIT) not in requete("GET", CIBLE, **autre).corps
    assert flash("flash-info", FAIT) in requete("GET", r.envoyes["Location"], **session).corps


@pytest.mark.parametrize("vue", ["//ailleurs.example", "https://ailleurs.example", f"{VUE}\r\nSet-Cookie: x=1", f"{VUE}&actualise=1"],
                         ids=["double-barre", "absolue", "entete", "parametre"])
def test_pas_de_redirection_ouverte_une_vue_forgee_est_refusee(vue, ecoute, session):
    r = agir("lever", session, vue=vue)

    assert r.statut == 400 and "Location" not in r.envoyes and ecoute.appels == []


def test_l_avis_est_echappe(ecoute, session):
    ecoute.reponses["/lever"] = Reponse("attendre", "<img src=x onerror=alert(1)>")

    r = agir("lever", session)
    page = requete("GET", r.envoyes["Location"], **session)

    assert "<img src=x" not in page.corps and "&lt;img src=x" in page.corps


def test_un_avis_expire_ne_se_dit_plus(ecoute, session, horloge):
    r = agir("lever", session)
    horloge.avancer(120)

    assert flash("flash-info", FAIT) not in requete("GET", r.envoyes["Location"], **session).corps


@pytest.mark.parametrize("chemin", ["/publier", "/publier?historique=0", "/publier?autre=1", "/publier?vue=hors-forme"],
                         ids=["sans-parametre", "historique", "inconnu", "vue-hors-forme"])
def test_seules_vue_et_actualise_lisent_l_avis(chemin, ecoute, session):
    ecoute.reponses["/historique"] = Reponse("attendre", "historique indisponible")
    r = agir("lever", session)

    assert flash("flash-info", FAIT) not in requete("GET", chemin, **session).corps
    assert flash("flash-info", FAIT) in requete("GET", r.envoyes["Location"], **session).corps


def test_ecran_en_echec_a_l_arrivee_l_avis_passe_en_details(ecoute, session):
    r = agir("lever", session)
    ecoute.reponses["/ecran"] = Reponse("erreur", ILLISIBLE)

    page = requete("GET", r.envoyes["Location"], **session)

    assert page.statut == 503 and flash("flash-error", ILLISIBLE) in page.corps and f"<li>{FAIT}</li>" in page.corps


def test_ecran_en_echec_les_details_de_l_avis_suivent(ecoute, session):
    review_publier.boite_avis.deposer(jeton(session), Reponse("erreur", "un refus"), ("un bloquant",))
    ecoute.reponses["/ecran"] = Reponse("attendre", RELIRE)

    page = requete("GET", CIBLE, **session)

    assert page.statut == 200 and "<li>un refus</li><li>un bloquant</li>" in page.corps


def test_ecran_en_echec_le_meme_texte_ne_se_dit_pas_deux_fois(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("erreur", ILLISIBLE)
    r = agir("lever", session)

    page = requete("GET", r.envoyes["Location"], **session)

    assert page.corps.count(ILLISIBLE) == 1 and "<ul><li>" not in page.corps


def test_ecran_en_echec_sans_avis_pas_de_details(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("erreur", ILLISIBLE)

    page = requete("GET", CIBLE, **session)

    assert page.statut == 503 and "<ul><li>" not in page.corps


def test_c7_change_relit_l_ecran_avec_sa_vue(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json", defauts=["premier défaut", "un autre défaut"])

    r = agir("lever", session, **ECART, vue=VUE)
    page = requete("GET", r.envoyes["Location"], **session)

    assert routes(ecoute) == ["/ecran", "/ecran"] and ecoute.appels[-1] == ("/ecran", {"vue": VUE})
    assert flash("flash-warning", CHANGE) in page.corps and "un autre défaut" in page.corps


def test_c7_change_sur_un_etat_illisible_sert_un_503(ecoute, session):
    ecoute.reponses["/ecran"] = [ecran_k("ecran-defauts-200.json", defauts=["un autre défaut"]), Reponse("suite", "", {"ecran": {}})]

    r = agir("lever", session, **ECART)
    page = requete("GET", r.envoyes["Location"], **session)

    assert page.statut == 503 and flash("flash-warning", CHANGE) in page.corps and client_publieur.ILLISIBLE in page.corps


def test_c7_change_dit_l_alerte_perdue(ecoute, session, monkeypatch):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json", defauts=["un autre défaut"])
    monkeypatch.setattr(review_publier.alerte, "constat", lambda: ("perdue", 1_800_000_000.0))

    r = agir("lever", session, **ECART)
    page = requete("GET", r.envoyes["Location"], **session)

    assert "dernière alerte des connexions" in page.corps


# --- R1.7b : retirer et rétablir (H1) ----------------------------------------------------------

RETRAITS = ("retirer", "retablir")
REFUS_RETRAIT = "épisode e5 : déjà dans cet état, rien n’est noté"


def _retrait(nom: str, cas: str) -> tuple[Reponse, str, str]:
    """La réponse de l'écoute pour ce cas, la classe et le texte attendus sur la page d'arrivée."""
    route, texte = ROUTES[nom][2], ROUTES[nom][3]
    if cas == "fait":
        return client_publieur._juger(route, 200, (ECOUTE / f"{nom}-fait.json").read_bytes(), "un"), "flash-info", texte
    if cas == "refus":
        o = {**json.loads((ECOUTE / f"{nom}-fait.json").read_bytes()), "issue": "refus", "code": 1, "texte": REFUS_RETRAIT}
        return client_publieur._juger(route, 200, json.dumps(o).encode(), "un"), "flash-error", REFUS_RETRAIT
    return {"attendre": (Reponse("attendre", RELIRE), "flash-warning", RELIRE),
            "rien": (Reponse("rien", "publication coupée"), "flash-info", "publication coupée"),
            "erreur": (Reponse("erreur", ACCORD), "flash-error", ACCORD)}[cas]


@pytest.mark.parametrize("vue", [None, VUE], ids=["sans-vue", "avec-vue"])
@pytest.mark.parametrize("cas", ["fait", "refus", "attendre", "rien", "erreur"])
@pytest.mark.parametrize("nom", RETRAITS)
def test_h1_retirer_retablir_toute_issue_redirige_et_l_avis_se_dit_une_fois(nom, cas, vue, ecoute, session):
    ecoute.reponses[ROUTES[nom][2]], classe, texte = _retrait(nom, cas)

    r = agir(nom, session, **({"vue": vue} if vue else {}))

    assert r.statut == 303 and r.corps == ""
    assert r.envoyes["Location"] == (f"/publier?vue={VUE}" if vue else CIBLE)
    page = requete("GET", r.envoyes["Location"], **session)
    assert page.statut == 200 and flash(classe, texte) in page.corps
    assert flash(classe, texte) not in requete("GET", r.envoyes["Location"], **session).corps
    assert routes(ecoute).count(ROUTES[nom][2]) == 1  # recharger ne relance pas l'action


@pytest.mark.parametrize("nom", RETRAITS)
def test_h4_h5_retirer_retablir_gardent_leur_reponse_sans_avis(nom, ecoute, session):
    forme, faux = agir(nom, session, guid=None), agir(nom, session, mot="faux")

    assert (forme.statut, faux.statut) == (400, 401)
    assert "Location" not in forme.envoyes and "Location" not in faux.envoyes
    assert ROUTES[nom][2] not in routes(ecoute) and review_publier.boite_avis._avis == {}


@pytest.mark.parametrize("nom", RETRAITS)
def test_retirer_retablir_aucun_secret_dans_l_avis_l_adresse_ni_le_journal(nom, ecoute, session, caplog):
    with caplog.at_level(logging.DEBUG):
        r = agir(nom, session)
        boite = repr(review_publier.boite_avis._avis)
        page = requete("GET", r.envoyes["Location"], **session)

    for secret in (MOT_DE_PASSE, jeton(session)):
        assert secret not in r.envoyes["Location"] and secret not in boite and secret not in caplog.text and secret not in page.corps


# --- R1.7b : publier (H2, H3), une ligne par issue de `publierEcran` (F10) ----------------------

VERS_VUE = f"/publier?vue={NOM}"
APRES = {"c": 41, "blocages": [], "envoiEnCours": False}
NEUTRE = "la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs"

# id, issue, code, texte de la ligne, cible, classe, en dur (F6). Les phrases fixes sont celles de `publierEcran.ts` ; celles
# que rendent `approuver` ou `publier` (U8, U10, U11, U13 à U15) sont des exemples : la route les transmet sans les lire.
ISSUES = [
    ("U1", "refus", 1, f"préparation {NOM} absente : à préparer de nouveau ; rien n’est écrit", VERS_VUE, "flash-error"),
    ("U2", "refus", 1, f"préparation {NOM} : ce que tu as vu n’est plus cette préparation (son lot ou son arrivée a changé) : à actualiser ; rien n’est écrit", VERS_VUE, "flash-error"),
    ("U3", "refus", 1, f"préparation {NOM} : rien ne change (l’arrivée est le départ) ; rien n’est écrit", VERS_VUE, "flash-error"),
    ("U4", "deja-publiee", 0, f"préparation {NOM} : déjà publiée sous le n° 42", CIBLE, "flash-info"),
    ("U5", "refus", 1, f"préparation {NOM} : la publication en ligne a changé (n° 42, la préparation part du n° 41) : à préparer de nouveau ; rien n’est écrit", VERS_VUE, "flash-error"),
    ("U6", "refus", 1, "rien n’est approuvé sous BLOQUE-ENVOI", VERS_VUE, "flash-error"),
    ("U7", "en-cours", 1, f"un envoi est en cours (e-42) : {NEUTRE} ; rien n’est approuvé", VERS_VUE, "flash-warning"),
    ("U7bis", "refus", 1, f"préparation {NOM} : le journal des épisodes a changé depuis ce que tu as vu : relis cette page ; rien n’est écrit", VERS_VUE, "flash-error"),
    ("U7ter", "refus", 1, f"préparation {NOM} : cette préparation ne se montre pas en entier : elle ne se publie pas ici ; rien n’est écrit", VERS_VUE, "flash-error"),
    ("U8", "refus", 1, "approbation refusée : la source n’est pas celle de la préparation", VERS_VUE, "flash-error"),
    ("U9", "publiee", 0, "publiée sous le n° 42", CIBLE, "flash-info"),
    ("U10", "refus", 1, "l’envoi a été refusé par le site", VERS_VUE, "flash-error"),
    ("U11-U14a", "en-cours", 1, "envoi e-42 parti : la vérification des 10 minutes le confirmera", VERS_VUE, "flash-warning"),
    ("U12", "publiee", 0, "publiée sous le n° 43", CIBLE, "flash-info"),
    ("U13", "refus", 1, "l’envoi a échoué : le site a répondu un refus", VERS_VUE, "flash-error"),
    ("U14b", "en-cours", 1, f"envoi e-42 interrompu : {NEUTRE}", VERS_VUE, "flash-warning"),
    ("U14c", "en-cours", 1, f"approbations illisibles : {NEUTRE}", VERS_VUE, "flash-warning"),
    ("U15", "refus", 1, "rien n’est parti : l’approbation a expiré", VERS_VUE, "flash-error"),
]


def _ligne(issue: str, code: int, texte: str, apres=APRES) -> Reponse:
    """Une ligne de `publier-ecran`, jugée par le client comme en production."""
    o = {"v": 1, "commande": "publier-ecran", "code": code, "issue": issue, "texte": texte, **({"apres": apres} if apres else {})}
    return client_publieur._juger("/publier", 200, json.dumps(o).encode(), "un")


@pytest.mark.parametrize(("issue", "code", "texte", "cible", "classe"), [x[1:] for x in ISSUES], ids=[x[0] for x in ISSUES])
def test_h2_h3_chaque_issue_de_publier_redirige_et_se_dit_une_fois(issue, code, texte, cible, classe, ecoute, session):
    ecoute.reponses["/publier"] = _ligne(issue, code, texte)

    r = publier(session)

    assert r.statut == 303 and r.corps == "" and r.envoyes["Location"] == cible
    page = requete("GET", cible, **session)
    assert page.statut == 200 and flash(classe, texte) in page.corps
    assert flash(classe, texte) not in requete("GET", cible, **session).corps
    assert routes(ecoute).count("/publier") == 1


@pytest.mark.parametrize(("reponse", "classe", "texte"), [
    (lambda: _ligne("configuration", 2, "preuve absente", None), "flash-error", "erreur de configuration : preuve absente"),
    (lambda: _ligne("usage", 2, "option inconnue", None), "flash-error", "erreur de configuration : option inconnue"),
    (lambda: _ligne("vecteurs", 3, "vecteurs faux", None), "flash-error", "erreur de configuration : vecteurs faux"),
    (lambda: _ligne("coupee", 0, "publication coupée", None), "flash-info", "publication coupée"),
    (lambda: _ligne("refus", 1, "dossier arrêté", {"illisible": "registre coupé"}), "flash-error", "état de publication illisible : dossier arrêté ; registre coupé"),
    (lambda: Reponse("attendre", RELIRE), "flash-warning", RELIRE),
    (lambda: Reponse("erreur", ACCORD), "flash-error", ACCORD),
    (lambda: Reponse("suite", "publiée sous le n° 42", {"issue": "fait"}), "flash-warning", ILLISIBLE),
], ids=["configuration", "usage", "vecteurs", "coupee", "apres-illisible", "attendre", "erreur", "issue-hors-table"])
def test_h3_ce_qui_n_est_pas_une_issue_revient_a_la_preparation(reponse, classe, texte, ecoute, session):
    ecoute.reponses["/publier"] = reponse()

    r = publier(session)

    assert r.statut == 303 and r.envoyes["Location"] == VERS_VUE
    page = requete("GET", VERS_VUE, **session)
    assert flash(classe, texte) in page.corps and "publiée sous le n° 42" not in page.corps  # F8 : jamais dite sans avoir eu lieu


def test_u6_un_refus_recharge_ne_republie_rien(ecoute, session):
    """Le chemin du navigateur : POST, 303, GET ; le blocage est levé, puis la page rechargée : un renvoi publierait."""
    ecoute.reponses["/publier"] = _ligne("refus", 1, "rien n’est approuvé sous BLOQUE-ENVOI")

    r = publier(session)
    arrivee = requete("GET", r.envoyes["Location"], **session)
    ecoute.reponses["/publier"] = _ligne("publiee", 0, "publiée sous le n° 42")
    recharge = requete("GET", r.envoyes["Location"], **session)

    assert (r.statut, arrivee.statut, recharge.statut) == (303, 200, 200)
    assert routes(ecoute) == ["/publier", "/ecran", "/ecran"]
    assert "publiée sous le n° 42" not in recharge.corps


@pytest.mark.parametrize(("issue", "code", "texte", "cible"), [
    ("publiee", 0, "publiée sous le n° 42", CIBLE),
    ("refus", 1, "rien n’est approuvé sous BLOQUE-ENVOI", VERS_VUE),
], ids=["H2", "H3"])
def test_publier_ecran_en_echec_a_l_arrivee_l_avis_passe_en_details(issue, code, texte, cible, ecoute, session):
    ecoute.reponses["/publier"] = _ligne(issue, code, texte)
    r = publier(session)
    ecoute.reponses["/ecran"] = Reponse("erreur", ILLISIBLE)

    page = requete("GET", r.envoyes["Location"], **session)

    assert r.envoyes["Location"] == cible and page.statut == 503 and f"<ul><li>{texte}</li></ul>" in page.corps


@pytest.mark.parametrize("forgee", ["//ailleurs.example", f"{VUE}\r\nSet-Cookie: x=1", f"{VUE}&actualise=1"], ids=["double-barre", "entete", "parametre"])
def test_publier_une_preparation_hors_de_sa_forme_ne_devient_jamais_une_adresse(forgee, ecoute, session, monkeypatch, caplog):
    """T1 passée de force : `conclure` rejuge la forme, se replie sur `?actualise=1` et le journalise (F4)."""
    monkeypatch.setattr(review_publier, "forme_du_nom", lambda _nom: True)
    ecoute.reponses["/publier"] = _ligne("refus", 1, "rien n’est approuvé sous BLOQUE-ENVOI")

    with caplog.at_level(logging.ERROR):
        r = publier(session, preparation=forgee)

    assert r.statut == 303 and r.envoyes["Location"] == CIBLE
    assert "hors de sa forme" in caplog.text and forgee not in caplog.text


@pytest.mark.parametrize(("changes", "statut"), [({"lot": "x"}, 400), ({"mot": "faux"}, 401)], ids=["H4", "H5"])
def test_h4_h5_publier_garde_sa_reponse_sans_avis(changes, statut, ecoute, session):
    ecoute.reponses["/publier"] = _ligne("publiee", 0, "publiée sous le n° 42")

    r = publier(session, **changes)

    assert r.statut == statut and "Location" not in r.envoyes
    assert "/publier" not in routes(ecoute) and review_publier.boite_avis._avis == {}


def test_h5_publier_l_adresse_fermee_garde_son_429_sans_avis(ecoute, session):
    for _ in range(5):
        connecter(mot="faux")

    r = publier(session)

    assert r.statut == 429 and "Location" not in r.envoyes and "/publier" not in routes(ecoute)
    assert review_publier.boite_avis._avis == {}


def test_publier_aucun_secret_dans_l_avis_l_adresse_ni_le_journal(ecoute, session, caplog):
    ecoute.reponses["/publier"] = _ligne("refus", 1, "rien n’est approuvé sous BLOQUE-ENVOI")

    with caplog.at_level(logging.DEBUG):
        r = publier(session)
        boite = repr(review_publier.boite_avis._avis)
        page = requete("GET", r.envoyes["Location"], **session)

    for secret in (MOT_DE_PASSE, jeton(session)):
        assert secret not in r.envoyes["Location"] and secret not in boite and secret not in caplog.text and secret not in page.corps
