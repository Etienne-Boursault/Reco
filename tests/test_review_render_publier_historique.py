"""Le rendu de l'historique et de la tête d'une vue de retour (PR-07b-7, tranche 7.2, 23/11 ; plan PR-07b
§ 1.7, § 3.13 T-RETOUR et § 5.7 ; décisions PR07b-D35, PR07b-7.1-a, PR07v-D109, DV-07v-4 A).

- HISTO-1 (la partie écran) : les lignes dans l'ordre de l'écoute (la plus récente d'abord), le numéro,
  la date, l'appareil et le texte, « remise, sans approbation » compris ; « Revenir à la n° n » sur chaque
  ligne plus ancienne que C, jamais sur C ; le lien vers la page suivante si `suite` ; tout échappé.
- RETOUR-1 (la tête de la vue d'un retour) : les réapparitions, les retraits renouvelés, les
  rétablissements caducs, puis le rappel « le retour ne corrige pas les données de travail » (DV-07v-4 A).

Données : `ecoute/historique-200.json` et `ecoute/ecran-vue-retour-200.json`, écrites par le TypeScript
(F1) ; les attendus en dur (F6).
"""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

from review_render_publier import page_ecran, page_historique
from test_review_render_publier import VUE, etat

ECOUTE = Path(__file__).parent / "fixtures" / "ecoute"
HISTORIQUE = json.loads((ECOUTE / "historique-200.json").read_bytes())  # depuis 30 ; C = 75
VUE_RETOUR = json.loads((ECOUTE / "ecran-vue-retour-200.json").read_bytes())
RAPPEL = "Le retour ne corrige pas les données de travail"


def historique(**apres) -> dict:
    h = copy.deepcopy(HISTORIQUE)
    h["apres"].update(apres)
    return h


def boutons(page: str) -> list[str]:
    """Les numéros des formulaires « Revenir à la n° n », dans l'ordre de la page."""
    formes = re.findall(r'<form method="post" action="/publier/retour"><input type="hidden" name="numero" value="(\d+)">'
                        r'<button type="submit">Revenir à la n° (\d+)</button></form>', page)
    assert all(a == b for a, b in formes)
    return [a for a, _ in formes]


# --- T1-4 : la vue d'un retour ne s'affiche pas sous le compte rendu d'une actualisation d'avant ---------------------------

def test_t1_4_le_compte_rendu_d_une_autre_preparation_ne_s_affiche_pas_sous_la_vue():
    e = etat()
    e["actualisation"]["vue"] = "45-cdcdcdcdcdcd"  # l'actualisation d'avant a préparé une autre préparation que celle qu'on regarde

    page = page_ecran(e)

    assert "Dernière actualisation" not in page and "<h2>Préparation 41-abababababab</h2>" in page


def test_t1_4_le_compte_rendu_de_la_vue_montree_reste_dessus():
    e = etat()
    e["actualisation"]["vue"] = VUE["preparation"]

    assert "Dernière actualisation" in page_ecran(e)


def test_t1_4_sans_vue_le_compte_rendu_reste():
    e = etat()
    e["vue"] = None

    assert "Dernière actualisation" in page_ecran(e)


# --- T1-8 : une page d'historique refusée mène à l'écran ----------------------------------------------------------------

def test_t1_8_un_historique_refuse_a_son_lien_vers_l_ecran():
    h = {"v": 1, "commande": "historique", "code": 1, "issue": "refus", "texte": "approbations.jsonl : ligne 3 abîmée <b>"}

    page = page_historique(h, 0)

    assert "ligne 3 abîmée &lt;b&gt;" in page and '<a href="/publier?actualise=1">Revenir à l’écran</a>' in page


# --- HISTO-1 -------------------------------------------------------------------------------------

def test_histo_1_les_lignes_dans_l_ordre_de_l_ecoute():
    page = page_historique(HISTORIQUE, 30)
    attendus = ["n° 45 du 2026-11-17T12:45:00.000Z (venus-2026-11) : lot n° 45",
                "n° 44 du 2026-11-17T12:44:00.000Z (venus-2026-11) : lot n° 44",
                "n° 43 du 2026-11-17T12:43:00.000Z (venus-2026-11) : remise, sans approbation",
                "n° 42 du 2026-11-17T12:42:00.000Z (poste-2026-11) : lot du poste n° 42",
                "n° 41 du 2026-11-17T12:41:00.000Z (venus-2026-11) : lot n° 41"]
    positions = [page.index(a) for a in attendus]
    assert positions == sorted(positions)
    assert "<h2>Historique des publications</h2>" in page


def test_histo_1_un_bouton_sur_chaque_ligne_plus_ancienne_que_c():
    assert boutons(page_historique(HISTORIQUE, 30)) == ["45", "44", "43", "42", "41"]  # C = 75


def test_histo_1_jamais_sur_c():
    assert boutons(page_historique(historique(c=45), 0)) == ["44", "43", "42", "41"]


def test_histo_1_sans_c_ni_apres_aucun_bouton():
    assert boutons(page_historique(historique(c=None), 0)) == []
    sans = copy.deepcopy(HISTORIQUE)
    del sans["apres"]
    assert boutons(page_historique(sans, 0)) == []


def test_histo_1_le_lien_vers_la_page_suivante_si_suite():
    assert "?historique=" not in page_historique(HISTORIQUE, 30)  # suite : faux
    suite = copy.deepcopy(HISTORIQUE)
    suite["donnees"]["suite"] = True
    assert '<a href="/publier?historique=35">Publications plus anciennes</a>' in page_historique(suite, 30)


def test_histo_1_le_lien_vers_l_ecran():
    assert '<a href="/publier?actualise=1">Revenir à l’écran</a>' in page_historique(HISTORIQUE, 0)


def test_histo_1_tout_est_echappe():
    x = '"><script>x</script>'
    h = copy.deepcopy(HISTORIQUE)
    h["donnees"]["lignes"][0].update(le=x, cleId=x, texte=x)
    page = page_historique(h, 0)
    assert "<script>" not in page
    assert "n° 45 du &quot;&gt;&lt;script&gt;x&lt;/script&gt; (&quot;&gt;&lt;script&gt;x&lt;/script&gt;) : &quot;&gt;&lt;script&gt;x&lt;/script&gt;" in page


def test_histo_1_un_refus_dit_son_texte_sans_ligne():
    refus = {"v": 1, "commande": "historique", "code": 1, "issue": "refus", "texte": "publications.jsonl <illisible>"}
    page = page_historique(refus, 0)
    assert "publications.jsonl &lt;illisible&gt;" in page and boutons(page) == []


def test_histo_1_aucune_publication():
    vide = copy.deepcopy(HISTORIQUE)
    vide["donnees"]["lignes"] = []
    assert "aucune publication confirmée" in page_historique(vide, 0)


def test_histo_1_l_ecran_mene_a_l_historique():
    assert '<a href="/publier?historique=0">Historique des publications</a>' in page_ecran(etat())
    assert '<a href="/publier?historique=0">Historique des publications</a>' in page_ecran(None)


# --- RETOUR-1 : la tête de la vue d'un retour ----------------------------------------------------

def test_retour_1_la_vue_du_code_dit_le_renouvellement_et_le_rappel():
    page = page_ecran(VUE_RETOUR)
    tete = page[page.index("<h3>En tête</h3>"):page.index("<h3>Comptes</h3>")]
    assert "<li>épisode e5 retiré que le retour n° 43 fait revenir : retiré de nouveau à sa confirmation (retrait renouvelé)</li>" in tete
    assert RAPPEL in tete
    assert "Approuver et publier" in page  # départ C (42), arrivée d'une autre empreinte


def test_retour_1_l_ordre_de_la_tete():
    v = copy.deepcopy(VUE)
    v["motif"] = "retour"
    page = page_ecran(etat(vue=v))
    ordre = ["œuvre supprimée au registre que le retour fait revenir (o7)", "g3 renouvelé",
             "rétablissement de g9 sans objet depuis le retour n° 30", RAPPEL]
    positions = [page.index(a) for a in ordre]
    assert positions == sorted(positions)


def test_retour_1_un_lot_n_a_pas_le_rappel():
    assert RAPPEL not in page_ecran(etat())
