"""Les faibles du rendu de l'écran « Publier » (PR-07b-R2, tranche R2.3a, 23/11 ; plan PR-07b-R § 4.2 ; C-8, C-9, C-10, T2-5).

- C-8 : une ligne `/ecran` en refus n'a pas de `donnees` ; « rien à accepter » se dit au lieu de faire tomber la route.
- C-9 : chaque cas sans « Approuver et publier » dit sa raison, et le cas publiable n'en dit aucune.
- C-10, T2-5 : une alerte perdue ou incertaine se dit, avec le moment du constat, sur toute page d'une session ouverte,
  avis compris. La page de connexion ne la dit pas : le visiteur n'a pas encore donné le mot de passe.

Attendus en dur (F6), horloge injectée (F15).
"""
# ruff: noqa: F811 (les fixtures, importées, sont demandées par leur nom)
from __future__ import annotations

import json
from datetime import UTC, datetime

import pytest

import client_publieur
import review_publier
from client_publieur import Reponse
from review_render_publier import (
    _EVENEMENTS,
    ETAT_A_ACTUALISER,
    _evenement,
    page_ecran,
    rien_a_accepter,
)
from test_review_alerte_connexion import ERREUR, Banc
from test_review_alerte_connexion import FAIT as ALERTE_FAITE
from test_review_publier_actions import ECOUTE, agir, du_client, session  # noqa: F401
from test_review_publier_ecart import ATTENTE, VUS
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    _tls_de_la_doublure,
    ecoute,
    ecran,
    horloge,
    requete,
    socket_tls,
)
from test_review_render_publier import ARRIVEE, DEPART, VUE, etat, formulaire

BOUTON = "Approuver et publier"
QUAND = datetime(2026, 11, 23, 9, 2, tzinfo=UTC).timestamp()  # 10:02 à Paris
PERDUE_DITE = ("La dernière alerte des connexions n’est pas partie : vérifie le salon des signalements et le journal de la "
               "relecture. Constat du 23/11 à 10:02.")
INCERTAINE_DITE = ("La dernière alerte des connexions n’est pas confirmée : elle a peut-être été reçue. Vérifie le salon des "
                   "signalements et le journal de la relecture. Constat du 23/11 à 10:02.")


# --- C-8 ------------------------------------------------------------------------------------------

def _refus_ecran() -> Reponse:
    ligne = {"v": 1, "commande": "ecran", "code": 1, "issue": "refus", "texte": "écran refusé",
             "apres": {"blocages": [ATTENTE], "c": None}}
    return Reponse("suite", "", {"ecran": ligne, "vue": None, "actualisation": None})


def test_c8_une_ligne_en_refus_dit_que_l_etat_n_a_pas_pu_etre_lu():
    # R2T1-5 : la cause est une lecture ratée, pas « l'import attend » (celui-ci n'est dit que sur une ligne lue)
    assert rien_a_accepter(_refus_ecran().corps["ecran"]) == ETAT_A_ACTUALISER
    assert "actualise" in ETAT_A_ACTUALISER and "import" not in ETAT_A_ACTUALISER


def test_c8_la_route_rend_sa_page_sur_un_refus(ecoute, session):
    ecoute.reponses["/ecran"] = _refus_ecran()

    r = agir("lever", session, blocage=ATTENTE, accepte="1", **VUS)
    page = requete("GET", r.envoyes["Location"], **session)

    assert r.statut == 303 and ETAT_A_ACTUALISER in page.corps


def test_c8_une_ligne_lue_sans_recuperation_reste_illisible():
    """Le `.get` ne couvre que le refus : une ligne lue hors de sa forme lève toujours (F4)."""
    with pytest.raises(KeyError):
        rien_a_accepter({"issue": "lu", "donnees": {}})


# --- C-9 ------------------------------------------------------------------------------------------

DEPASSEE = "Publication impossible : la publication en ligne a changé depuis cette préparation : prépare-la de nouveau."
EN_LIGNE = "Publication impossible : cette préparation est déjà en ligne : actualise l’écran pour voir l’état de la publication."
SANS_CHANGEMENT = "Publication impossible : cette préparation ne change rien à la publication en ligne."
BLOQUEE = "Publication impossible : un blocage est posé : voir l’état ci-dessus."
ENVOI = "Publication impossible : un envoi n’est pas terminé : voir l’état ci-dessus."
ETAT_ILLISIBLE = "Publication impossible : l’état de la publication n’a pas pu être lu : voir ci-dessus."
TOUTES = (EN_LIGNE, DEPASSEE, SANS_CHANGEMENT, BLOQUEE, ENVOI, ETAT_ILLISIBLE)
UN_BLOCAGE = {"nom": "BLOQUE-ECHECS-REMISE", "motif": "trois échecs"}
UN_ENVOI = {"envoiId": "e1", "arrivee": None}


def _depart_autre() -> dict:
    return {**VUE, "depart": {**DEPART, "numero": DEPART["numero"] - 1}}


def _sans_changement() -> dict:
    return {**VUE, "arrivee": {**ARRIVEE, "empreinte": DEPART["empreinte"]}}


def _illisible() -> dict:
    e = etat()
    e["ecran"] = {"v": 1, "commande": "ecran", "code": 1, "issue": "refus", "texte": "écran refusé"}
    return e


def _deja_en_ligne() -> dict:
    """R2T1-3 : la publication confirmée, l'éditeur recharge ; C vaut l'arrivée de la préparation, le départ est l'ancien C."""
    return {**VUE, "depart": {**DEPART, "numero": DEPART["numero"] - 1}, "arrivee": DEPART}


def _sans_changement_perimee() -> dict:
    """R2T1-4 : une préparation sans changement, faite sur la n° 40, rouverte alors que la n° 41 est en ligne."""
    ancien = {**DEPART, "numero": DEPART["numero"] - 1, "empreinte": "0" * 64}
    return {**VUE, "depart": ancien, "arrivee": {**ARRIVEE, "empreinte": ancien["empreinte"]}}


# La table de R2T1-3 à R2T1-4 : D = « le départ est C », A = « l'arrivée est C », N = « l'arrivée a l'empreinte du départ ».
# D, A faux : « a changé » seul. D faux, A vrai : « déjà en ligne » seul. D vrai, N vrai : « ne change rien ».
# D faux, N vrai, A faux : « a changé » seul, jamais « ne change rien ». D vrai et A vrai : « déjà en ligne » et « ne change rien ».
@pytest.mark.parametrize(("construire", "phrases"), [
    (lambda: etat(vue=_deja_en_ligne()), [EN_LIGNE]),
    (lambda: etat(vue=_sans_changement_perimee()), [DEPASSEE]),
    (lambda: etat(vue={**VUE, "arrivee": DEPART}), [EN_LIGNE, SANS_CHANGEMENT]),
], ids=["deja-en-ligne", "sans-changement-perimee", "depart-et-arrivee-egaux-a-c"])
def test_r2t1_3_le_bouton_reste_retire_et_la_phrase_dit_vrai(construire, phrases):
    page = page_ecran(construire())

    assert BOUTON not in page and formulaire(page) == {} and [x for x in TOUTES if x in page] == phrases


@pytest.mark.parametrize(("construire", "phrase"), [
    (lambda: etat(vue=_depart_autre()), DEPASSEE),
    (lambda: etat(vue=_sans_changement()), SANS_CHANGEMENT),
    (lambda: etat(blocages=[UN_BLOCAGE]), BLOQUEE),
    (lambda: etat(envois=[UN_ENVOI]), ENVOI),
    (_illisible, ETAT_ILLISIBLE),
], ids=["depart", "sans-changement", "blocage", "envoi", "etat-illisible"])
def test_c9_chaque_cas_sans_bouton_dit_sa_raison_et_elle_seule(construire, phrase):
    page = page_ecran(construire())

    assert formulaire(page) == {} and f'<p class="flash flash-warning">{phrase}</p>' in page
    assert [x for x in TOUTES if x in page] == [phrase]


def test_c9_plusieurs_causes_se_disent_toutes():
    page = page_ecran(etat(blocages=[UN_BLOCAGE], envois=[UN_ENVOI], vue=_depart_autre()))

    assert formulaire(page) == {} and [x for x in TOUTES if x in page] == [DEPASSEE, BLOQUEE, ENVOI]


def test_c9_le_cas_publiable_a_son_bouton_et_aucune_phrase():
    page = page_ecran(etat())

    assert BOUTON in page and "Publication impossible" not in page


def test_c9_sans_vue_aucune_phrase():
    page = page_ecran({**etat(), "vue": None})

    assert BOUTON not in page and "Publication impossible" not in page


def test_c9_la_premiere_publication_sans_c_garde_son_bouton():
    vide = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    page = page_ecran(etat(c=None, vue={**VUE, "depart": {"numero": 0, "empreinte": vide}}))

    assert BOUTON in page and "Publication impossible" not in page


# --- C-10, T2-5 : l'état et son heure ---------------------------------------------------------------

@pytest.mark.parametrize(("reponse", "attendu"), [(ERREUR, "perdue"), (Reponse("attendre", "coupée"), "incertaine")],
                         ids=["perdue", "incertaine"])
def test_t2_5_le_constat_garde_l_heure_de_la_fin(reponse, attendu):
    b = Banc([reponse])
    b.alerte._mur = lambda: QUAND

    b.alerte.fermer()

    assert b.alerte.constat() == (attendu, QUAND)


def test_t2_5_un_lanceur_qui_leve_date_aussi_le_constat():
    b = Banc([ALERTE_FAITE])
    b.alerte._mur = lambda: QUAND

    def lever(_tache):
        raise RuntimeError("plus de fil")
    b.alerte._lanceur = lever
    b.alerte.fermer()

    assert b.alerte.constat() == ("perdue", QUAND)


def test_t2_5_l_heure_du_constat_est_l_heure_murale_de_l_ecran(monkeypatch):
    monkeypatch.setattr(review_publier, "horloge", lambda: QUAND)
    monkeypatch.setattr(review_publier, "horloge_alerte", lambda: 5.0)  # la monotone ne se lit pas comme une date

    assert review_publier.nouvelle_alerte()._mur() == QUAND


def test_t2_5_une_alerte_partie_efface_le_constat():
    b = Banc([ERREUR, ALERTE_FAITE])
    b.alerte._mur = lambda: QUAND
    b.alerte.fermer()
    b.alerte.fermer()

    assert b.alerte.constat()[0] == "aucune"


@pytest.mark.parametrize(("etat_alerte", "t", "attendu"), [
    ("aucune", None, ""),
    ("perdue", QUAND, PERDUE_DITE),
    ("incertaine", QUAND, INCERTAINE_DITE),
], ids=["aucune", "perdue", "incertaine"])
def test_t2_5_la_phrase_de_chaque_etat(monkeypatch, etat_alerte, t, attendu):
    monkeypatch.setattr(review_publier.alerte, "constat", lambda: (etat_alerte, t))

    assert review_publier._alerte_dite() == attendu


def test_t2_5_la_date_est_celle_de_paris_passe_minuit(monkeypatch):
    t = datetime(2026, 11, 23, 23, 30, tzinfo=UTC).timestamp()  # 00:30 le 24 à Paris
    monkeypatch.setattr(review_publier.alerte, "constat", lambda: ("perdue", t))

    assert review_publier._alerte_dite().endswith("Constat du 24/11 à 00:30.")


# --- C-10 : sur toute page d'une session ------------------------------------------------------------

def _ecran_lisible(ecoute, s):
    return requete("GET", "/publier?actualise=1", **s)


def _avis_attendre(ecoute, s):
    ecoute.reponses["/ecran"] = Reponse("attendre", "l’écoute est occupée")
    return requete("GET", "/publier?actualise=1", **s)


def _avis_erreur(ecoute, s):
    ecoute.reponses["/ecran"] = Reponse("erreur", "l’écoute ne répond pas")
    return requete("GET", "/publier?actualise=1", **s)


def _historique(ecoute, s):
    ecoute.reponses["/historique"] = client_publieur._juger("/historique", 200, (ECOUTE / "historique-200.json").read_bytes(), "un")
    return requete("GET", "/publier?historique=0", **s)


def _historique_refuse(ecoute, s):
    o = json.loads((ECOUTE / "historique-200.json").read_bytes())
    ecoute.reponses["/historique"] = Reponse("suite", "", {**o, "issue": "refus", "texte": "historique refusé"})
    return requete("GET", "/publier?historique=0", **s)


def _historique_indisponible(ecoute, s):
    ecoute.reponses["/historique"] = Reponse("attendre", "historique indisponible")
    return requete("GET", "/publier?historique=0", **s)


def _retour_refuse(ecoute, s):
    ecoute.reponses["/retour"] = du_client("/retour", "retour-refus.json")
    return requete("POST", "/publier/retour", b"numero=42", **s)


def _retour_illisible(ecoute, s):
    ecoute.reponses["/retour"] = Reponse("suite", "", {"issue": "preparee", "donnees": {"preparation": "hors de sa forme"}})
    return requete("POST", "/publier/retour", b"numero=41", **s)


@pytest.mark.parametrize("etat_alerte", ["perdue", "incertaine"])
@pytest.mark.parametrize("ouvrir", [_ecran_lisible, _avis_attendre, _avis_erreur, _historique, _historique_refuse,
                                    _historique_indisponible, _retour_refuse, _retour_illisible],
                         ids=lambda f: f.__name__.strip("_"))
def test_c10_l_alerte_se_dit_sur_toute_page_de_la_session(ecoute, session, monkeypatch, ouvrir, etat_alerte):
    monkeypatch.setattr(review_publier.alerte, "constat", lambda: (etat_alerte, QUAND))

    page = ouvrir(ecoute, session)

    attendue, autre = (PERDUE_DITE, INCERTAINE_DITE) if etat_alerte == "perdue" else (INCERTAINE_DITE, PERDUE_DITE)
    assert f'<p class="flash flash-error" role="alert">{attendue}</p>' in page.corps and autre not in page.corps


def test_c10_aucune_alerte_aucun_bandeau(ecoute, session, monkeypatch):
    monkeypatch.setattr(review_publier.alerte, "constat", lambda: ("aucune", None))

    assert "dernière alerte des connexions" not in _historique(ecoute, session).corps


def test_c10_la_page_de_connexion_ne_dit_rien_a_un_visiteur(ecoute, monkeypatch):
    monkeypatch.setattr(review_publier.alerte, "constat", lambda: ("perdue", QUAND))

    page = requete("GET", "/publier")

    assert page.statut == 401 and 'name="mot_de_passe"' in page.corps and "dernière alerte" not in page.corps


def test_t2_5_le_texte_de_l_alerte_reste_echappe():
    page = page_ecran(None, alerte="<b>piège</b>")

    assert "<b>piège</b>" not in page and "&lt;b&gt;piège&lt;/b&gt;" in page


def test_d7_chaque_type_reel_a_sa_phrase():
    """D-7 : les types viennent de `evenements-types.json`, écrite par le TS ; un type ajouté sans phrase rougit."""
    reels = json.loads((ECOUTE / "evenements-types.json").read_bytes())

    assert {e["type"] for e in reels} == set(_EVENEMENTS)
    assert [_evenement(e) for e in reels] == [
        "retirer l’épisode e1", "rétablir l’épisode e2", "émettre l’œuvre o1 (clés : tmdb = 42, isbn = 9)",
        "fusionner l’œuvre o2 dans o3", "scinder l’œuvre o4 depuis o5", "supprimer l’œuvre o6",
    ]


def test_d7_une_phrase_echappe_ce_qu_elle_cite():
    assert _evenement({"type": "retirerEpisode", "guid": "<b>"}) == "retirer l’épisode &lt;b&gt;"
    assert _evenement({"type": "emettre", "id": "o", "cles": [["<a>", "<b>"]]}) == "émettre l’œuvre o (clés : &lt;a&gt; = &lt;b&gt;)"


@pytest.mark.parametrize("x", [
    {"type": "nouveau", "id": "o"}, {"type": "retirerEpisode"}, {"type": "fusionner", "id": "o", "vers": 3}, {"type": ["x"]}, "texte",
    {"type": "emettre", "id": "o", "cles": "a"}, {"type": "emettre", "id": "o", "cles": [["a"]]}, {"type": "emettre", "id": "o", "cles": [["a", 1]]},
], ids=["inconnu", "champ-absent", "champ-pas-texte", "type-pas-texte", "pas-un-objet", "cles-texte", "cle-coupee", "cle-pas-texte"])
def test_d7_ce_qui_n_a_pas_sa_forme_le_dit_sans_tomber(x):
    assert _evenement(x).startswith("événement non reconnu : ")


def test_t2_1_la_table_de_publier_couvre_chaque_issue_que_le_client_lui_laisse():
    """T2-1 : les quatre autres issues communes ont déjà leur conduite dans `_juger`, et n'atteignent pas la table."""
    assert set(review_publier.ISSUES_PUBLIER) == set(client_publieur.issues_de("publier-ecran")) - {"usage", "configuration", "vecteurs", "coupee"}
