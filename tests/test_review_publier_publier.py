"""Les routes de l'écran « Publier » (PR-07b-6, tranche 6.3, 23/11 ; plan PR-07b § 1.6, § 3.4
T-ACTION, § 3.10 T-PUBLIER et § 5.6 ; décisions PR07b-D17, D31, D35, D38, PR07b-6.1-c et 6.2-b).

Chaque requête passe par la garde (la `Doublure` de `test_review_publier_garde`), une session
ouverte ; l'écoute est le double `ecoute` de ce module-là : chaque appel noté, aucune écoute réelle.
L'heure est celle de l'horloge injectée (F15). Les attendus sont en dur (F6).

- NOM-PY (D38) : `forme_du_nom` et `GET /publier?vue=` jouent `noms-preparation.json` ; un nom hors
  de sa forme rend 400, l'écoute jamais appelée.
- PAGE-BOUCLE (D35) : le script sur `GET /publier` seul ; `POST /publier/actualiser` en 303 vers
  la préparation faite, sinon vers `?actualise=1`.
- ECRAN-503 (6.1-c) : une erreur de `/ecran`, la source étrangère (D33) comprise, en 503.
- T-ACTION, T1 à T5 ; PUBLIER-MDP (D31, F17) : `/publier` n'est jamais appelée avant le bon mot
  de passe ; T3 ne relit que l'écran (`/ecran`), pour montrer la vue de nouveau.
- PAGE-3 : les champs du formulaire rendu sont transmis tels quels ; PAGE-DC : le second de deux
  POST dit « déjà publiée sous le n° 42 ».
- CSP : la politique envoyée admet le script en ligne et les formulaires de la page.
- F2 (6.2-b) : la copie Python d'`EMPREINTE_VIDE` est la valeur du TypeScript.
"""
# ruff: noqa: F811 (la fixture `ecoute`, importée de la garde, est demandée par son nom)
from __future__ import annotations

import json
import logging
import re
import urllib.parse
from pathlib import Path

import pytest

import review_publier
import review_render_publier
from client_publieur import ILLISIBLE, Reponse
from test_review_publier_actions import suivre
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
from test_review_render_publier import ARRIVEE, BLOQUEE, LOT, NOM_REEL, REELLE, etat, formulaire

RACINE = Path(__file__).parent.parent
NOMS = json.loads((RACINE / "tests" / "fixtures" / "noms-preparation.json").read_bytes())["cas"]
COMPTE_RENDU = json.loads((RACINE / "tests" / "fixtures" / "ecoute" / "actualiser-200.json").read_bytes())
NOM = "41-abababababab"
CHAMPS = {"preparation": NOM, "lot": LOT, "arrivee": ARRIVEE["empreinte"], "journal": "3",
          "resume": "lot publication, du n° 41 au n° 42 ; oeuvres : ajout 2"}
SCRIPT = "<script"


@pytest.fixture
def session(ecoute):
    ecoute.reponses["/ecran"] = Reponse("suite", "", etat())  # la vue de 41-abababababab, approuvable
    return avec_cookie(jeton_de(connecter()))


def get(chemin: str, session: dict):
    return requete("GET", chemin, **session)


def post(chemin: str, champs: dict, session: dict):
    corps = urllib.parse.urlencode({k: v for k, v in champs.items() if v is not None}, doseq=True).encode()
    return requete("POST", chemin, corps, **session)


def publier(session: dict, mot=MOT_DE_PASSE, **changes):
    return post("/publier/publier", {**CHAMPS, "mot_de_passe": mot, **changes}, session)


PUBLIEE = json.loads((RACINE / "tests" / "fixtures" / "ecoute" / "publier-publiee.json").read_bytes())  # écrite par le TypeScript (T1-1)


def ligne(issue: str, texte: str, code: int = 0) -> Reponse:
    return Reponse("suite", texte, {**PUBLIEE, "code": code, "issue": issue, "texte": texte})


def routes(ecoute) -> list[str]:
    return [route for route, _ in ecoute.appels]


# --- NOM-PY (D38) ------------------------------------------------------------------------------

@pytest.mark.parametrize("cas", NOMS, ids=[c["nom"] for c in NOMS])
def test_nom_py_la_table_commune(cas, ecoute, session):
    assert review_publier.forme_du_nom(cas["preparation"]) is cas["valide"]

    r = get(f"/publier?vue={urllib.parse.quote(cas['preparation'], safe='')}", session)

    if cas["valide"]:
        assert (r.statut, ecoute.appels) == (200, [("/ecran", {"vue": cas["preparation"]})])
    else:
        assert (r.statut, ecoute.appels) == (400, [])


@pytest.mark.parametrize("requete_", [f"vue={NOM}&vue={NOM}", f"vue={NOM}&actualise=1", "actualise=2", "autre=1", "vue"],
                         ids=["vue-deux-fois", "vue-et-actualise", "actualise-2", "autre", "vue-sans-valeur"])
def test_nom_py_un_parametre_inconnu_ou_repete_rend_400(requete_, ecoute, session):
    r = get(f"/publier?{requete_}", session)

    assert (r.statut, ecoute.appels) == (400, [])


# --- PAGE-BOUCLE (D35) et ECRAN-503 ------------------------------------------------------------

def test_page_boucle_le_script_seulement_sans_parametre(ecoute, session):
    sans_vue = etat()
    sans_vue["vue"] = None  # `/ecran {}` ne nomme aucune vue ; le compte rendu se montre alors (T1-4 : seulement sous sa propre vue)
    ecoute.reponses["/ecran"] = [Reponse("suite", "", etat()), Reponse("suite", "", etat()), Reponse("suite", "", sans_vue)]
    sans = get("/publier", session)
    vue, actualise = get(f"/publier?vue={NOM}", session), get("/publier?actualise=1", session)

    assert [r.statut for r in (sans, vue, actualise)] == [200, 200, 200]
    assert SCRIPT in sans.corps
    assert SCRIPT not in vue.corps and SCRIPT not in actualise.corps
    assert "<h2>Préparation 41-abababababab</h2>" in vue.corps
    assert "Dernière actualisation" in actualise.corps  # le compte rendu
    assert ecoute.appels == [("/ecran", {}), ("/ecran", {"vue": NOM}), ("/ecran", {})]


def test_page_boucle_sans_etat_pas_de_script(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("attendre", "une opération est en cours : actualise dans un moment")

    r = get("/publier", session)

    assert r.statut == 200
    assert "une opération est en cours" in r.corps
    assert SCRIPT not in r.corps


@pytest.mark.parametrize("chemin", ["/publier", f"/publier?vue={NOM}", "/publier?actualise=1"])
def test_ecran_503_une_erreur_de_l_ecran_la_source_etrangere_comprise(chemin, ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("erreur", "l’écoute sert une autre source")

    r = get(chemin, session)

    assert r.statut == 503
    assert '<p class="flash flash-error" role="alert">l’écoute sert une autre source</p>' in r.corps
    assert SCRIPT not in r.corps


@pytest.mark.parametrize(("vue", "location"), [(NOM, f"/publier?vue={NOM}"), (None, "/publier?actualise=1")],
                         ids=["preparation-faite", "rien-de-prepare"])
def test_page_boucle_actualiser_303(vue, location, ecoute, session):
    ecoute.reponses["/actualiser"] = Reponse("suite", COMPTE_RENDU["texte"], {**COMPTE_RENDU, "vue": vue})

    r = post("/publier/actualiser", {}, session)

    assert (r.statut, r.envoyes["Location"]) == (303, location)
    assert ecoute.appels == [("/actualiser", {})]


def test_page_boucle_actualiser_la_vue_de_la_fixture(ecoute, session):
    ecoute.reponses["/actualiser"] = Reponse("suite", COMPTE_RENDU["texte"], COMPTE_RENDU)

    assert post("/publier/actualiser", {}, session).envoyes["Location"] == "/publier?vue=41-abababababab"


def test_page_boucle_actualiser_un_nom_hors_de_sa_forme_n_entre_pas_dans_l_adresse(ecoute, session, caplog):
    ecoute.reponses["/actualiser"] = Reponse("suite", "", {**COMPTE_RENDU, "vue": "41-abababababab\r\nSet-Cookie: x=1"})

    with caplog.at_level(logging.ERROR):
        r = post("/publier/actualiser", {}, session)

    assert (r.statut, r.envoyes["Location"]) == (303, "/publier?actualise=1")
    assert "hors de sa forme" in caplog.text


@pytest.mark.parametrize(("reponse", "statut", "classe"), [
    (Reponse("attendre", "l’état se relit à l’actualisation"), 200, "flash-warning"),
    (Reponse("erreur", "réponse de l’écoute illisible"), 503, "flash-error"),
], ids=["attendre", "erreur"])
def test_page_boucle_actualiser_attendre_ou_erreur_s_affiche(reponse, statut, classe, ecoute, session):
    ecoute.reponses["/actualiser"] = reponse

    r = post("/publier/actualiser", {}, session)

    assert r.statut == statut
    assert "Location" not in r.envoyes
    assert f'<p class="flash {classe}" role="alert">{reponse.texte}</p>' in r.corps


def test_page_boucle_actualiser_publication_coupee_montre_le_compte_rendu(ecoute, session):
    ecoute.reponses["/actualiser"] = Reponse("rien", "publication coupée")

    r = post("/publier/actualiser", {}, session)

    assert (r.statut, r.envoyes["Location"]) == (303, "/publier?actualise=1")


# --- T-ACTION : POST /publier/publier ----------------------------------------------------------

@pytest.mark.parametrize("changes", [
    {"preparation": None}, {"lot": None}, {"arrivee": None}, {"journal": None}, {"resume": None},
    {"preparation": [NOM, NOM]}, {"lot": [LOT, LOT]},
    {"preparation": ".."}, {"preparation": "../41-0123456789ab"},
    {"lot": LOT[:-1]}, {"lot": LOT.upper()}, {"arrivee": "z" * 64},
    {"resume": ""}, {"resume": "x" * 1001}, {"resume": "a\0b"},
    {"journal": ["3", "3"]}, {"journal": ""}, {"journal": "03"}, {"journal": "-1"}, {"journal": "1.0"}, {"journal": " 3"},
    {"journal": "٣"}, {"journal": str(2**53)},
], ids=["sans-preparation", "sans-lot", "sans-arrivee", "sans-journal", "sans-resume", "preparation-deux-fois", "lot-deux-fois",
        "remonter", "remonter-avant-un-nom", "lot-63", "lot-majuscules", "arrivee-pas-hex",
        "resume-vide", "resume-1001", "resume-nul",
        "journal-deux-fois", "journal-vide", "journal-zero-de-tete", "journal-negatif", "journal-decimal", "journal-espace",
        "journal-chiffre-arabe", "journal-non-sur"])
def test_t1_un_champ_absent_ou_hors_de_sa_forme_400_mot_de_passe_non_lu(changes, ecoute, session, monkeypatch):
    compares: list[str] = []
    monkeypatch.setattr(review_publier, "verifier_mot_de_passe", lambda s, e: compares.append(s) or True)

    r = publier(session, **changes)

    assert r.statut == 400
    assert ecoute.appels == [] and compares == []
    assert review_publier.frein._echecs == {}


@pytest.mark.parametrize(("texte", "entier"), [("0", 0), (str(2**53 - 1), 2**53 - 1)], ids=["zero", "plus-grand-sur"])
def test_t1_le_journal_part_en_entier_json(texte, entier, ecoute, session):
    ecoute.reponses["/publier"] = ligne("publiee", "publiée sous le n° 42")

    publier(session, journal=texte)

    assert ecoute.appels == [("/publier", {**CHAMPS, "journal": entier})]
    assert type(ecoute.appels[0][1]["journal"]) is int


def test_t1_un_resume_de_1000_signes_tout_juste_passe(ecoute, session):
    assert publier(session, mot="faux", resume="x" * 1000).statut == 401


def test_t2_adresse_fermee_429_le_mot_de_passe_n_est_pas_compare(ecoute, session, monkeypatch):
    for _ in range(5):
        connecter(mot="faux")
    ecoute.appels.clear()  # l'alerte de la fermeture (PR-07b-7, tranche 7.3)
    compares: list[str] = []
    monkeypatch.setattr(review_publier, "verifier_mot_de_passe", lambda s, e: compares.append(s) or True)

    r = publier(session)

    assert r.statut == 429
    assert "réessaie à" in r.corps
    assert ecoute.appels == [] and compares == []


@pytest.mark.parametrize("mot", [None, "", "x" * 1025, "faux"], ids=["absent", "vide", "plus-de-1-kio", "faux"])
def test_t3_publier_mdp_401_la_vue_de_nouveau_l_echec_compte(mot, ecoute, session):
    r = publier(session, mot=mot)

    assert r.statut == 401
    assert "Mot de passe faux : rien n’est publié." in r.corps
    assert formulaire(r.corps)["preparation"] == (NOM, "hidden")  # la vue de nouveau, avec son bouton
    assert ecoute.appels == [("/ecran", {"vue": NOM})]  # l'écran relu, jamais `/publier` (F17)
    assert len(review_publier.frein._echecs[ADRESSE]) == 1


def test_t3_un_mot_de_passe_repete_est_faux(ecoute, session):
    r = publier(session, mot=[MOT_DE_PASSE, MOT_DE_PASSE])

    assert r.statut == 401
    assert "/publier" not in routes(ecoute)


def test_t4_publier_mdp_le_cinquieme_faux_429_l_adresse_fermee(ecoute, session, caplog):
    with caplog.at_level(logging.WARNING):
        statuts = [publier(session, mot="faux").statut for _ in range(5)]

    assert statuts == [401] * 4 + [429]
    # le 5e ne relit rien, mais lance l'alerte (PR-07b-7, tranche 7.3, ACTION-T, D10) ; `/publier` jamais
    assert ecoute.appels[4:] == [("/signaler", {"cause": "connexion"})] and routes(ecoute) == ["/ecran"] * 4 + ["/signaler"]
    assert "5 échecs" in caplog.text and ADRESSE not in caplog.text
    assert review_publier.frein.ferme_jusqu_a(ADRESSE) is not None
    assert publier(session).statut == 429  # le bon mot de passe ne passe plus


def test_t3_et_connexion_partagent_le_frein(ecoute, session):
    for _ in range(4):
        connecter(mot="faux")

    assert publier(session, mot="faux").statut == 429


@pytest.mark.parametrize(("issue", "texte", "classe"), [
    ("publiee", "publiée sous le n° 42", "flash-info"),
    ("deja-publiee", "préparation 41-abababababab : déjà publiée sous le n° 42", "flash-info"),
    ("en-cours", "un envoi est en cours (e-42) : la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs ; rien n’est approuvé", "flash-warning"),
    ("refus", "rien n’est approuvé sous BLOQUE-ENVOI", "flash-error"),
])
def test_t5_le_bon_mot_de_passe_transmet_et_dit_l_issue(issue, texte, classe, ecoute, session):
    ecoute.reponses["/publier"] = ligne(issue, texte)

    r = suivre(publier(session), session)

    assert r.statut == 200
    assert ecoute.appels == [("/publier", {**CHAMPS, "journal": 3})]
    assert f'<p class="flash {classe}" role="alert">{texte}</p>' in r.corps
    assert review_publier.frein._echecs == {}


@pytest.mark.parametrize(("reponse", "classe"), [
    (Reponse("attendre", "l’état se relit à l’actualisation"), "flash-warning"),
    (Reponse("rien", "publication coupée"), "flash-info"),
    (Reponse("erreur", "l’écran et l’écoute ne s’accordent pas"), "flash-error"),
], ids=["attendre", "rien", "erreur"])
def test_t5_une_reponse_sans_ligne_s_affiche(reponse, classe, ecoute, session):
    ecoute.reponses["/publier"] = reponse

    r = suivre(publier(session), session)

    assert r.statut == 200  # la page d'arrivée, l'état restant lisible (C-4)
    assert f'<p class="flash {classe}" role="alert">{reponse.texte}</p>' in r.corps


def test_page_3_les_champs_du_formulaire_rendu_sont_transmis_tels_quels(ecoute, session):
    rendus = formulaire(get(f"/publier?vue={NOM}", session).corps)
    caches = {nom: valeur for nom, (valeur, genre) in rendus.items() if genre == "hidden"}
    assert set(caches) == {"preparation", "lot", "arrivee", "journal", "resume"}
    ecoute.reponses["/publier"] = ligne("publiee", "publiée sous le n° 42")

    post("/publier/publier", {**caches, "mot_de_passe": MOT_DE_PASSE}, session)

    assert ecoute.appels[-1] == ("/publier", {**caches, "journal": 0})  # le seul champ changé : du texte à l'entier JSON
    assert caches["lot"] == LOT and caches["arrivee"] == ARRIVEE["empreinte"]


def test_page_dc_le_second_post_dit_deja_publiee(ecoute, session):
    ecoute.reponses["/publier"] = [ligne("publiee", "publiée sous le n° 42"),
                                   ligne("deja-publiee", "préparation 41-abababababab : déjà publiée sous le n° 42")]

    premier, second = publier(session), publier(session)

    assert (premier.statut, second.statut) == (303, 303)
    assert '<p class="flash flash-info" role="alert">préparation 41-abababababab : déjà publiée sous le n° 42</p>' in suivre(second, session).corps
    assert routes(ecoute) == ["/publier", "/publier"]


# --- CSP ---------------------------------------------------------------------------------------

def test_csp_le_script_en_ligne_et_les_formulaires_passent_la_politique(session):
    r = get("/publier", session)
    politique = dict(d.strip().split(" ", 1) for d in r.envoyes["Content-Security-Policy"].split(";") if d.strip())
    script = politique["script-src"].split()

    assert len(script) == 1 and script[0].startswith("'sha256-")  # S-4 (PR07bR-D9) : le script par son empreinte, sans 'unsafe-inline'
    assert politique["form-action"] == "'self'"
    actions = re.findall(r'<form [^>]*action="([^"]*)"', r.corps)
    assert sorted(actions) == ["/publier/actualiser", "/publier/deconnexion", "/publier/publier", "/publier/retablir", "/publier/retirer"]  # même origine
    assert re.search(r"<script>[^<]*</script>", r.corps)  # en ligne, sans `src`


# --- F2 (6.2-b) : la copie d'EMPREINTE_VIDE ----------------------------------------------------

def test_f2_la_copie_d_empreinte_vide_est_la_valeur_du_typescript():
    ts = (RACINE / "src" / "lib" / "catalog" / "empreinte.ts").read_text(encoding="utf-8")
    assert "export const EMPREINTE_VIDE = empreinte({});" in ts
    debut, fin = re.search(r"`([0-9a-f]{8})…([0-9a-f]{4})`", ts).groups()  # « le catalogue vide a `e3b0c442…b855` »
    # La valeur entière de `empreinte` d'un catalogue vide, figée par le test du module TypeScript.
    vide = re.search(r"const VIDE = '([0-9a-f]{64})';", (RACINE / "tests" / "catalog" / "empreinte.test.ts").read_text(encoding="utf-8"))[1]

    assert review_render_publier.EMPREINTE_VIDE == vide
    assert vide.startswith(debut) and vide.endswith(fin)


# --- PR-07b-6, tour 1 : T1-1, T1-3, T1-4, T1-5, T1-8 ---------------------------------------------

@pytest.mark.parametrize("issue", ["fait", "lu", "preparee", "attend-tour"])
def test_t1_3_une_issue_hors_de_t_publier_n_est_jamais_dite_en_vert(issue, ecoute, session):
    """Une écoute d'une autre version : le désaccord se voit (T-REPONSE), jamais une réussite."""
    ecoute.reponses["/publier"] = ligne(issue, "publiée sous le n° 42")

    r = suivre(publier(session), session)

    assert r.statut == 200
    assert f'<p class="flash flash-warning" role="alert">{ILLISIBLE}</p>' in r.corps
    assert 'class="flash flash-info"' not in r.corps and "publiée sous le n° 42" not in r.corps


def test_t1_4_un_mot_de_passe_faux_se_dit_quand_ecran_attend(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("attendre", "la vérification ou la copie de nuit tient le verrou : réessaie dans une minute")

    r = publier(session, mot="faux")

    assert r.statut == 401  # T-ACTION T3
    assert "Mot de passe faux : rien n’est publié." in r.corps and "tient le verrou" in r.corps
    assert routes(ecoute) == ["/ecran"] and len(review_publier.frein._echecs[ADRESSE]) == 1


def test_t1_4_un_mot_de_passe_faux_se_dit_quand_la_vue_n_a_plus_de_bouton(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("suite", "", BLOQUEE)  # un blocage posé entre-temps, et un envoi

    r = publier(session, mot="faux", preparation=NOM_REEL)

    assert r.statut == 401
    assert "Mot de passe faux : rien n’est publié." in r.corps and "Approuver et publier" not in r.corps


def test_t1_4_un_mot_de_passe_faux_se_dit_quand_ecran_est_en_erreur(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("erreur", "l’écran et l’écoute ne s’accordent pas")

    r = publier(session, mot="faux")

    assert r.statut == 503  # 6.1-c : toute erreur de l'écoute
    assert "Mot de passe faux : rien n’est publié." in r.corps and "ne s’accordent pas" in r.corps


def test_t1_5_un_etat_illisible_au_rendu_n_a_pas_le_script_et_se_sert_en_503(ecoute, session):
    ecoute.reponses["/ecran"] = Reponse("suite", "", {"ecran": {"issue": "lu"}, "vue": None, "actualisation": None})

    r = get("/publier", session)

    assert r.statut == 503
    assert ILLISIBLE in r.corps and SCRIPT not in r.corps


def test_t1_8_le_script_remplace_l_entree_d_historique_avant_d_envoyer(ecoute, session):
    corps = get("/publier", session).corps

    assert corps.index('history.replaceState(null, "", "/publier?actualise=1")') < corps.index('document.getElementById("actualiser").submit()')
    assert "history.replaceState" not in get("/publier?actualise=1", session).corps  # sans script : rien à remplacer


def test_t1_1_la_vue_du_code_se_rend_puis_se_publie_par_les_routes(ecoute, session):
    """La réponse `/ecran` et la ligne `publier-ecran` des fixtures écrites par le TypeScript, de bout en bout."""
    ecoute.reponses["/ecran"] = Reponse("suite", "", REELLE)
    rendus = formulaire(get(f"/publier?vue={NOM_REEL}", session).corps)
    caches = {nom: valeur for nom, (valeur, genre) in rendus.items() if genre == "hidden"}
    assert caches["preparation"] == NOM_REEL and caches["lot"] == REELLE["vue"]["donnees"]["lotSha256"]
    ecoute.reponses["/publier"] = Reponse("suite", PUBLIEE["texte"], PUBLIEE)

    r = suivre(post("/publier/publier", {**caches, "mot_de_passe": MOT_DE_PASSE}, session), session)

    assert ecoute.appels[-1] == ("/publier", {**caches, "journal": REELLE["vue"]["donnees"]["journal"]["lignes"]})
    assert (r.statut, f'<p class="flash flash-info" role="alert">{PUBLIEE["texte"]}</p>' in r.corps) == (200, True)
