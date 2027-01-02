"""L'historique et « Revenir à la n° n » de l'écran « Publier » (PR-07b-7, tranche 7.2, 23/11 ; plan PR-07b
§ 1.7, § 3.13 T-RETOUR et § 5.7 ; décisions PR07b-D35, PR07b-7.1-a, PR07v-D109, DV-07v-4 A).

Chaque requête passe par la garde (la `Doublure` de `test_review_publier_garde`), une session ouverte ;
l'écoute est le double `ecoute`, qui rend ce que le client tirerait des fixtures écrites par le TypeScript
(F1 : `client_publieur._juger` sur leurs octets). Les attendus sont en dur (F6).

- RETOUR-T : T-RETOUR, une ligne par cas (R1 à R4) ; aucun mot de passe : le retour ne fait que préparer.
- HISTO-1 (la route) : `?historique=<depuis>`, un entier sûr, sinon 400 sans appel ; jamais le script (D35).
- RETOUR-1 (la partie écran) : le 303 mène à la vue nommée, dont la tête dit le renouvellement et le rappel.
"""
# ruff: noqa: F811 (la fixture `ecoute`, importée de la garde, est demandée par son nom)
from __future__ import annotations

import json
import logging
import re
import urllib.parse
from pathlib import Path

import pytest

import client_publieur
import review_publier
import review_render_publier
from client_publieur import Reponse
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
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

RACINE = Path(__file__).parent.parent
ECOUTE = RACINE / "tests" / "fixtures" / "ecoute"
NOM_RETOUR = "42-a9e5504dfc1b"  # la préparation de `retour-preparee.json`
REMEDE = "depuis le poste"


def du_client(route: str, nom: str, **change) -> Reponse:
    """La `Reponse` que le client tire de la fixture `nom` (changée par `change` dans `donnees`)."""
    o = json.loads((ECOUTE / nom).read_bytes())
    if change:
        o["donnees"].update(change)
    return client_publieur._juger(route, 200, json.dumps(o).encode(), "un")


@pytest.fixture
def session(ecoute):
    return avec_cookie(jeton_de(connecter()))


def retour(session: dict, numero="41", **entetes):
    champs = {} if numero is None else {"numero": numero}
    corps = urllib.parse.urlencode(champs, doseq=True).encode()
    if entetes:
        session = {"entetes": {**session["entetes"], **entetes}}
    return requete("POST", "/publier/retour", corps, **session)


# --- RETOUR-T ------------------------------------------------------------------------------------

def _r1(ecoute, session):  # n = C : le refus, aucun bouton, aucun remède
    ecoute.reponses["/retour"] = du_client("/retour", "retour-refus.json")
    r = retour(session, "42")
    assert (r.statut, ecoute.appels) == (200, [("/retour", {"numero": 42})])
    assert "le n° 42 est la publication en ligne : un retour revient à une publication antérieure : rien n’est préparé" in r.corps
    assert REMEDE not in r.corps and "Approuver et publier" not in r.corps and "Revenir à la n°" not in r.corps


def _r2(ecoute, session):  # inconnu, ou au-delà de C
    ecoute.reponses["/retour"] = du_client("/retour", "retour-refus.json", refus="le n° 99 n’est pas une publication connue de venus : rien n’est préparé")
    r = retour(session, "99")
    assert (r.statut, ecoute.appels) == (200, [("/retour", {"numero": 99})])
    assert "le n° 99 n’est pas une publication connue de venus" in r.corps
    assert REMEDE not in r.corps and "Approuver et publier" not in r.corps


def _r3(ecoute, session):  # l'export de n absent, illisible ou d'une autre empreinte : le refus nommé et le remède
    for refus in ("41.export.gz absent : rien n’est préparé", "41.export.gz illisible : ligne 3 : rien n’est préparé",
                  "41.export.gz : d’une autre empreinte que celle du registre : rien n’est préparé"):
        ecoute.appels.clear()
        ecoute.reponses["/retour"] = du_client("/retour", "retour-refus.json", refus=refus)
        r = retour(session, "41")
        assert (r.statut, ecoute.appels) == (200, [("/retour", {"numero": 41})])
        assert refus in r.corps and REMEDE in r.corps and "Approuver et publier" not in r.corps


def _r4(ecoute, session):  # bon : 303 vers la vue nommée
    ecoute.reponses["/retour"] = du_client("/retour", "retour-preparee.json")
    r = retour(session, "41")
    assert (r.statut, r.envoyes["Location"], ecoute.appels) == (303, f"/publier?vue={NOM_RETOUR}", [("/retour", {"numero": 41})])


def _r5(ecoute, session):  # n < C, l'export est bon, un plafond est dépassé : le refus et chaque bloquant, échappé (T1-6)
    ecoute.reponses["/retour"] = du_client(
        "/retour", "retour-refus.json", refus="le constructeur refuse (code 1) : 2 bloquant(s) : rien n’est préparé",
        bloquants=[{"message": "le lot dépasse le plafond <b>de taille</b>"}, {"message": "pages : 9 000 pour 8 000 au plus"}])
    r = retour(session, "41")
    assert (r.statut, ecoute.appels) == (200, [("/retour", {"numero": 41})])
    assert "2 bloquant(s)" in r.corps and "<li>le lot dépasse le plafond &lt;b&gt;de taille&lt;/b&gt;</li>" in r.corps
    assert "<li>pages : 9 000 pour 8 000 au plus</li>" in r.corps and "<b>de taille</b>" not in r.corps
    assert REMEDE not in r.corps and "Approuver et publier" not in r.corps


def test_d6_le_vrai_refus_d_un_retour_dit_son_bloquant(ecoute, session):  # garde C-1 : la fixture vient de `principal`
    ecoute.reponses["/retour"] = du_client("/retour", "retour-refus-bloquants.json")
    r = retour(session, "41")
    assert r.statut == 200 and "le constructeur refuse (code 1) : 1 bloquant(s)" in r.corps
    assert "<li>octets décompressés : 1811, au-delà de la limite 4 (plafond 33554432, quatre fois --mesure)</li>" in r.corps


RETOUR_T = {"R1": _r1, "R2": _r2, "R3": _r3, "R4": _r4, "R5": _r5}


def test_retour_t_chaque_ligne_de_la_table_a_un_cas_et_un_seul():
    assert list(RETOUR_T) == ["R1", "R2", "R3", "R4", "R5"]  # plan § 3.13, en dur, et la ligne R5 de la revue de 07b-7 (T1-6)


@pytest.mark.parametrize("ligne", RETOUR_T)
def test_retour_t_ligne(ligne, ecoute, session):
    RETOUR_T[ligne](ecoute, session)


def test_retour_t_le_remede_suit_le_message_de_l_export_du_typescript():
    """F2 : la marque du remède se lit dans les trois refus d'`exportDe` (`registres.ts`)."""
    source = (RACINE / "src" / "publieur" / "registres.ts").read_text(encoding="utf-8")
    corps = source[source.index("export function exportDe("):]
    corps = corps[:corps.index("\n}")]
    lances = re.findall(r"throw new ErreurDossier\(`([^`]*)`\)", corps)
    assert len(lances) == 3 and all(review_publier.MARQUE_EXPORT in m for m in lances)


def test_retour_1_le_303_mene_a_la_vue_avec_sa_tete(ecoute, session):
    ecoute.reponses["/retour"] = du_client("/retour", "retour-preparee.json")
    ecoute.reponses["/ecran"] = Reponse("suite", "", json.loads((ECOUTE / "ecran-vue-retour-200.json").read_bytes()))
    vers = retour(session, "41").envoyes["Location"]

    r = requete("GET", vers, **session)

    assert (r.statut, ecoute.appels[-1]) == (200, ("/ecran", {"vue": NOM_RETOUR}))
    assert "retiré de nouveau à sa confirmation (retrait renouvelé)" in r.corps
    assert "Le retour ne corrige pas les données de travail" in r.corps
    assert "Approuver et publier" in r.corps and "<script" not in r.corps


def test_retour_sans_mot_de_passe_et_sous_la_garde_d_origine(ecoute, session):
    ecoute.reponses["/retour"] = du_client("/retour", "retour-preparee.json")
    assert retour(session, "41", Origin="https://ailleurs.test").statut == 403
    assert ecoute.appels == []
    assert retour(session, "41").statut == 303  # aucun champ `mot_de_passe`


@pytest.mark.parametrize("numero", [None, ["1", "2"], "", "-1", "01", "1.0", " 1", "abc", "9007199254740992"],
                         ids=["absent", "repete", "vide", "negatif", "zero-de-tete", "decimal", "espace", "texte", "au-dela-du-sur"])
def test_retour_un_numero_hors_de_sa_forme_rend_400_sans_appel(numero, ecoute, session):
    r = retour(session, numero)
    assert (r.statut, ecoute.appels) == (400, [])


def test_retour_le_plus_grand_entier_sur_passe(ecoute, session):
    ecoute.reponses["/retour"] = du_client("/retour", "retour-refus.json")
    retour(session, "9007199254740991")
    assert ecoute.appels == [("/retour", {"numero": 9007199254740991})]


@pytest.mark.parametrize(("reponse", "statut"), [
    (Reponse("attendre", client_publieur.RELIRE), 200), (Reponse("erreur", "l’écoute n’a pas pu lancer la commande ; rien n’est parti"), 503),
    (Reponse("rien", "publication coupée"), 200),
])
def test_retour_une_reponse_sans_ligne_dit_son_texte(reponse, statut, ecoute, session):
    ecoute.reponses["/retour"] = reponse
    r = retour(session, "41")
    assert r.statut == statut and reponse.texte in r.corps


def test_retour_une_preparation_au_nom_hors_de_sa_forme_n_est_pas_suivie(ecoute, session, caplog):
    caplog.set_level(logging.ERROR)
    ecoute.reponses["/retour"] = du_client("/retour", "retour-preparee.json", preparation="../x")
    r = retour(session, "41")
    assert r.statut == 200 and "Location" not in r.envoyes and client_publieur.ILLISIBLE in r.corps
    assert "hors de sa forme" in caplog.text


def test_retour_un_refus_sans_donnees_dit_son_texte(ecoute, session):
    o = json.loads((ECOUTE / "retour-refus.json").read_bytes())
    del o["donnees"]
    o["texte"] = "[publieur] l’envoi E1 <coupé>"
    ecoute.reponses["/retour"] = client_publieur._juger("/retour", 200, json.dumps(o).encode(), "un")
    r = retour(session, "41")
    assert r.statut == 200 and "[publieur] l’envoi E1 &lt;coupé&gt;" in r.corps


# --- HISTO-1 : la route --------------------------------------------------------------------------

def test_histo_1_la_page_demandee_sans_script(ecoute, session):
    ecoute.reponses["/historique"] = du_client("/historique", "historique-200.json")
    r = requete("GET", "/publier?historique=30", **session)
    assert (r.statut, ecoute.appels) == (200, [("/historique", {"depuis": 30})])
    assert "n° 43 du 2026-11-17T12:43:00.000Z (venus-2026-11) : remise, sans approbation" in r.corps
    assert "Revenir à la n° 41" in r.corps and "<script" not in r.corps


@pytest.mark.parametrize("requete_", ["historique=", "historique=x", "historique=01", "historique=-1", "historique=1&historique=2",
                                      "historique=0&actualise=1", "historique=9007199254740992", "historique"],
                         ids=["vide", "texte", "zero-de-tete", "negatif", "repete", "avec-actualise", "au-dela-du-sur", "sans-valeur"])
def test_histo_1_depuis_hors_de_sa_forme_rend_400_sans_appel(requete_, ecoute, session):
    r = requete("GET", f"/publier?{requete_}", **session)
    assert (r.statut, ecoute.appels) == (400, [])


@pytest.mark.parametrize(("reponse", "statut"), [
    (Reponse("attendre", client_publieur.RELIRE), 200), (Reponse("erreur", client_publieur.ILLISIBLE), 503),
])
def test_histo_1_une_erreur_de_l_ecoute(reponse, statut, ecoute, session):
    ecoute.reponses["/historique"] = reponse
    r = requete("GET", "/publier?historique=0", **session)
    assert r.statut == statut and reponse.texte in r.corps


def test_t2_4_l_ecran_n_affiche_que_les_vingt_premiers_bloquants_puis_le_reste(ecoute, session):
    ecoute.reponses["/retour"] = du_client(
        "/retour", "retour-refus.json", refus="le constructeur refuse (code 1) : 500 bloquant(s) : rien n’est préparé",
        bloquants=[{"message": f"bloquant n° {i}"} for i in range(1, 501)])
    r = retour(session, "41")

    assert r.statut == 200 and r.corps.count("<li>bloquant n° ") == 20
    assert "<li>bloquant n° 20</li>" in r.corps and "bloquant n° 21<" not in r.corps
    assert "<li>et 480 de plus</li>" in r.corps


def test_t2_4_vingt_bloquants_exactement_n_ajoutent_pas_de_ligne_de_reste(ecoute, session):
    ecoute.reponses["/retour"] = du_client("/retour", "retour-refus.json", bloquants=[{"message": f"b{i}"} for i in range(20)])
    r = retour(session, "41")

    assert r.corps.count("<li>b") == 20 and "<li>et " not in r.corps


def test_c3_le_compte_rendu_et_les_lignes_de_preparer_ne_montrent_aucun_json():
    """C-3, D-2 (PR07bR-D5, 23/11) : le `texte` de `preparer` est une phrase ; le JSON reste dans `donnees`."""
    cr = json.loads((ECOUTE / "actualiser-200.json").read_bytes())
    rendu = review_render_publier._compte_rendu(cr, cr["vue"], {"issue": "erreur"}, None)

    assert "préparation 41-abababababab faite" in rendu and "{" not in rendu
    for nom in ("retour-preparee.json", "retour-refus.json"):
        assert "{" not in json.loads((ECOUTE / nom).read_bytes())["texte"]
