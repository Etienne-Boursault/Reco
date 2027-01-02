"""CONFLIT-T, côté écran : la totalité de T-CONFLIT, K1 à K7 (PR-07b-8, tranche 8.4, 23/11 ; plan PR-07b § 3.15, § 9 Q2 ;
PR07b-D19, D20, D36, PR07b-8.3-a).

Les états sont les fixtures écrites par le TypeScript, lues par le client (F1) ; un blocage de plus s'y ajoute aux deux
endroits où `ecran` le rend. Les attendus sont en dur (F6).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import client_publieur as cp
import review_render_publier_conflit as conflit
from review_render_publier import (
    ATTENTE,
    ecart_acceptable,
    empreinte_defauts,
    page_ecran,
    rendre_ecran,
)
from test_review_render_publier import formulaire

ECOUTE = Path(__file__).parent / "fixtures" / "ecoute"
RECUPERATION = "BLOQUE-RECUPERATION"
MOTIF = "le motif du blocage"
# SHA-256 de `["premier défaut","second défaut"]` en JSON compact, UTF-8 (`json.dumps(..., ensure_ascii=False, separators=(",", ":"))`).
EMPREINTE = "d3090a7ed96406eca6fcb503b6877eca93464d35dde1bfc9f29dbcd693939f81"
CASE = "les imports jusqu’à la dernière publication confirmée sont tenus pour contrôlés par moi"


def brut(nom: str, *poses: str) -> dict:
    o = json.loads((ECOUTE / nom).read_bytes())
    for p in poses:
        o["ecran"]["apres"]["blocages"].append(p)
        o["ecran"]["donnees"]["blocages"].append({"nom": p, "le": "2026-11-23T10:00:00.000Z", "motif": "import en attente"})
    return o


def etat(nom: str, *poses: str) -> dict:
    r = cp._juger("/ecran", 200, json.dumps(brut(nom, *poses)).encode(), "un")
    assert r.conduite == "suite"
    return r.corps


def boutons(page: str) -> int:
    return page.count('action="/publier/lever"')


def test_k1_sans_blocage_rien():
    page = page_ecran(etat("ecran-200.json"))

    assert "Récupération" not in page and boutons(page) == 0


def test_k1_un_autre_blocage_garde_son_bouton_et_aucune_section():
    page = page_ecran(etat("ecran-bloque-200.json"))

    assert "Récupération" not in page and boutons(page) == 1


def test_k2_entite_par_entite_champ_par_champ_les_trois_valeurs():
    page = page_ecran(etat("ecran-conflit-200.json"))

    assert "<th>champ</th><th>avant</th><th>publiée</th><th>sur venus</th>" in page
    assert "<td>titre</td><td>&quot;Avant&quot;</td><td>&quot;Publiée&quot;</td><td>&quot;Venus&quot;</td>" in page
    assert "<td>rang</td><td>1</td><td>absente</td><td>2</td>" in page  # `null` se dit (C5d)
    assert "<h3>oeuvres e1</h3>" in page and "<h3>liens l1</h3>" in page and "<h3>citations c1</h3>" in page


def test_k2_un_impossible_dit_sa_raison():
    assert "impossible : la ligne a disparu" in page_ecran(etat("ecran-conflit-200.json"))


def test_k2_la_conduite_et_un_seul_lever():
    page = page_ecran(etat("ecran-conflit-200.json"))

    assert "puis lève le blocage : la récupération suivante importe" in page
    assert "prends la valeur publiée, puis remets la tienne après l’import" in page
    assert boutons(page) == 1 and f"Lever {RECUPERATION}" in page
    assert formulaire(page, "/publier/lever") == {"blocage": (RECUPERATION, "hidden"), "mot_de_passe": (None, "password")}
    assert "J’accepte l’écart" not in page


def test_k2_le_formulaire_porte_la_vue_ouverte():
    assert conflit._lever_recuperation("42-a9e5504dfc1b").count('name="vue" value="42-a9e5504dfc1b"') == 1


@pytest.mark.parametrize(("table", "indication", "conduite"), [
    ("oeuvres", "Le tableau des recos, dans la relecture : ", "« Modifier » d’une reco de cette œuvre"),
    ("citations", "Le tableau des recos, dans la relecture : ", "« Modifier » de cette reco"),
    ("liens", "Le tableau des recos, dans la relecture : ", "rattacher ou retirer le lien ; pour le rang, demande à une session de Claude"),
    ("episodes", "Épisode g/1&amp;x, dans la relecture : ", "l’invité ; pour le titre, la date ou le statut, demande à une session de Claude"),
    ("sources", None, "aucun formulaire : demande à une session de Claude"),
    ("redirections", None, "aucun formulaire : demande à une session de Claude"),
])
def test_q2_l_indication_et_la_conduite_de_chaque_table(table, indication, conduite):
    """T1-1 (PR-ATELIER, partie D, revue 1) : sur le nom de l'écran, la relecture rend 404 : l'indication est un texte, sans lien."""
    o = brut("ecran-conflit-200.json")
    e = o["ecran"]["donnees"]["recuperation"]["conflit"]["entites"]
    e[:] = [{**e[0], "table": table, "cle": "g/1&x"}]

    page = page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)

    assert conduite in page
    assert (f"<p>{indication}{conduite}</p>" in page) if indication else ("dans la relecture" not in page)
    assert "/ep?" not in page and 'href="/tableau"' not in page


def test_q2_chaque_table_a_sa_conduite():
    assert set(conflit.CONDUITES) == set(cp.TABLES)


def test_k3_chaque_defaut_lever_et_la_case_decochee():
    e = etat("ecran-defauts-200.json")  # la fixture du TypeScript pose déjà RECUPERATION-EN-ATTENTE
    page = page_ecran(e)

    assert "<li>premier défaut</li>" in page and "<li>second défaut</li>" in page
    assert f"Lever {RECUPERATION}" in page and boutons(page) == 2
    assert '<input type="checkbox" name="accepte" value="1" required>' in page  # la balise entière : décochée par défaut
    assert CASE in page and "J’accepte l’écart" in page
    assert f'name="blocage" value="{ATTENTE}"' in page
    assert ecart_acceptable(e["ecran"]) is True


def refuse(nom: str) -> dict:
    """La fixture K3 telle que le TypeScript la dit sans case : `acceptable` faux (T1-5), `ATTENTE` retiré ou non."""
    o = brut(nom)
    o["ecran"]["donnees"]["recuperation"]["acceptable"] = False
    return cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps


def test_k3_sans_case_quand_le_typescript_dit_inacceptable():
    """T1-5 : `ATTENTE` est posé (un dossier, par exemple) mais `acceptable` est faux : ni case, ni formulaire (F17)."""
    e = refuse("ecran-defauts-200.json")
    page = page_ecran(e)

    assert "premier défaut" in page and boutons(page) == 1 and 'name="accepte"' not in page
    assert ecart_acceptable(e["ecran"]) is False
    # T2-5 : les défauts sont affichés ; la ligne de l'état dit la vraie cause, pas « le contrôle n'a pas dit ses défauts »
    assert " (rien à accepter ici : RECUPERATION-EN-ATTENTE n’est pas un fichier, à retirer à la main)" in page
    assert "n’a pas dit ses défauts" not in page


def test_k3_python_lit_acceptable_sans_le_recalculer():
    """T1-5 (F2) : `acceptable` vrai suffit, même sans `ATTENTE` dans `apres.blocages` ; faux l'emporte sur sa présence."""
    o = brut("ecran-defauts-200.json")
    o["ecran"]["apres"]["blocages"].remove(ATTENTE)

    assert ecart_acceptable(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps["ecran"]) is True


def test_t1_1_la_case_porte_l_empreinte_des_defauts_montres_et_c():
    page = page_ecran(etat("ecran-defauts-200.json"))
    champs = formulaire(page, "/publier/lever")

    assert champs["empreinte"] == (EMPREINTE, "hidden") and champs["c"] == ("aucune", "hidden")


def test_t1_1_l_empreinte_est_celle_de_la_fonction_unique_et_depend_de_chaque_defaut():
    e = etat("ecran-defauts-200.json")["ecran"]
    d = e["donnees"]["recuperation"]["defauts"]

    assert empreinte_defauts(d) == EMPREINTE
    assert empreinte_defauts([d[0]]) != EMPREINTE and empreinte_defauts([d[1], d[0]]) != EMPREINTE
    assert empreinte_defauts(["a", "b"]) != empreinte_defauts(["a\u0000b"]) != empreinte_defauts(["ab"])


def test_t1_1_c_est_dit_quand_il_existe():
    o = brut("ecran-defauts-200.json")
    o["ecran"]["apres"]["c"] = 41

    page = page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)

    assert formulaire(page, "/publier/lever")["c"] == ("41", "hidden")


@pytest.mark.parametrize("nom", ["ecran-200.json", "ecran-conflit-200.json", "ecran-motif-200.json", "ecran-conflit-illisible-200.json",
                                 "ecran-defauts-illisibles-200.json", "ecran-conflit-et-defauts-200.json"])
def test_l2_la_case_n_est_proposee_que_sous_k3(nom):
    e = etat(nom, ATTENTE)
    page = page_ecran(e)

    assert 'name="accepte"' not in page and ecart_acceptable(e["ecran"]) is False
    assert f'name="blocage" value="{ATTENTE}"' not in page
    assert "rien à accepter ici : l’import attend le tour de la chaîne, ou le contrôle n’a pas dit ses défauts" in page


def test_k4_le_motif():
    page = page_ecran(etat("ecran-motif-200.json"))

    assert f"<section><h2>Récupération</h2><p>{MOTIF}</p>" in page and boutons(page) == 1 and "illisible" not in page


@pytest.mark.parametrize(("nom", "attendu"), [
    ("ecran-conflit-illisible-200.json", "conflit illisible : imports/7.conflit.json"),
    ("ecran-defauts-illisibles-200.json", "défauts illisibles : imports/defauts.json"),
], ids=["K5", "K6"])
def test_k5_k6_illisible_et_le_motif_jamais_une_liste_vide(nom, attendu):
    page = page_ecran(etat(nom))

    assert f'<p class="flash flash-error">{attendu}</p><p>{MOTIF}</p>' in page
    assert boutons(page) == 1 and "<th>champ</th>" not in page


def test_k7_le_conflit_et_defauts_aussi_presents():
    page = page_ecran(etat("ecran-conflit-et-defauts-200.json", ATTENTE))

    assert "<td>titre</td>" in page
    assert ('<p class="flash flash-warning">défauts aussi présents : lever le blocage les efface, et la récupération suivante rejuge</p>'
            in page)  # PR07b-8.T1-a, K7 : « actualise » ne changeait rien (`recuperer` sort en `sous-blocage`)
    assert "présents : actualise" not in page and 'name="accepte"' not in page


def seulement(entites: list[dict]) -> str:
    o = brut("ecran-conflit-200.json")
    o["ecran"]["donnees"]["recuperation"]["conflit"]["entites"] = entites
    return page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)


IMPOSSIBLE = {"table": "citations", "cle": "c1", "ligne": "I2", "raison": "dans la projection, absente des données de travail"}
SIGNALER = "Un impossible ne se corrige pas ici : signale-le à une session de Claude."
CONDUITE = "Corrige la valeur, puis lève le blocage"


def test_t1_3_que_des_impossibles_pas_de_corrige_leve_mais_signaler():
    page = seulement([IMPOSSIBLE])

    assert SIGNALER in page and CONDUITE not in page and "remets la tienne" not in page
    assert boutons(page) == 1


def test_t1_3_un_conflit_a_champs_garde_la_conduite_sans_la_phrase_des_impossibles():
    page = seulement([brut("ecran-conflit-200.json")["ecran"]["donnees"]["recuperation"]["conflit"]["entites"][0]])

    assert CONDUITE in page and SIGNALER not in page


def test_t1_3_les_deux_ont_chacun_leur_phrase():
    page = page_ecran(etat("ecran-conflit-200.json"))

    assert CONDUITE in page and SIGNALER in page


def test_t1_2_et_n_de_plus_quand_le_ts_en_a_plafonne():
    page = page_ecran(etat("ecran-conflit-plafonne-200.json"))

    assert page.count("<h3>oeuvres e") == 200 and "<h3>oeuvres e199</h3>" in page and "e200" not in page
    assert "<p>… et 1 de plus, dans imports/7.conflit.json</p>" in page


@pytest.mark.parametrize("nom", ["ecran-conflit-200.json", "ecran-conflit-et-defauts-200.json"])
def test_t1_2_rien_a_dire_sans_reste(nom):
    assert "… et" not in page_ecran(etat(nom))


def avec_plus(nom: str, plus: int, impossibles: int, entites: list) -> str:
    o = brut(nom)
    r = o["ecran"]["donnees"]["recuperation"]
    r["plus"], r["plusImpossibles"], r["conflit"]["entites"] = plus, impossibles, entites
    return page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)


CORRIGE = {"table": "oeuvres", "cle": "e1", "ligne": "C2", "champs": [{"champ": "titre", "avant": "A", "publiee": "P", "venus": "V"}]}
IMPOSSIBLE = {"table": "citations", "cle": "c1", "ligne": "I1", "raison": "disparue"}


@pytest.mark.parametrize("nom", ["ecran-conflit-200.json", "ecran-conflit-et-defauts-200.json"])
def test_t2_2_la_conduite_se_juge_sur_le_conflit_entier(nom):
    """Une valeur à corriger montrée et un impossible coupé : « signale-le » paraît ; et inversement (K2 et K7)."""
    avec_impossible_coupe = avec_plus(nom, 1, 1, [CORRIGE])
    assert CONDUITE in avec_impossible_coupe and SIGNALER in avec_impossible_coupe

    avec_valeur_coupee = avec_plus(nom, 1, 0, [IMPOSSIBLE])
    assert SIGNALER in avec_valeur_coupee and CONDUITE in avec_valeur_coupee

    rien_de_coupe = avec_plus(nom, 0, 0, [CORRIGE])
    assert CONDUITE in rien_de_coupe and SIGNALER not in rien_de_coupe
    seulement_impossibles = avec_plus(nom, 2, 2, [IMPOSSIBLE])
    assert SIGNALER in seulement_impossibles and CONDUITE not in seulement_impossibles


def test_t1_2_k7_dit_aussi_le_reste():
    o = brut("ecran-conflit-et-defauts-200.json")
    o["ecran"]["donnees"]["recuperation"]["plus"] = 3
    o["ecran"]["donnees"]["recuperation"]["plusImpossibles"] = 0

    assert "… et 3 de plus" in page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)


def test_k2_ne_dit_pas_les_defauts_aussi_presents():
    assert "défauts aussi présents" not in page_ecran(etat("ecran-conflit-200.json"))


def test_un_cas_sans_son_blocage_est_illisible():
    o = etat("ecran-motif-200.json")
    o["ecran"]["donnees"]["blocages"] = []

    page, lisible = rendre_ecran(o)

    assert lisible is False and cp.ILLISIBLE in page


PIEGE = '<script>"x"</script>'
ECHAPPE = "&lt;script&gt;"


@pytest.mark.parametrize("chemin", ["cle", "cle-episode", "champ", "avant", "publiee", "venus", "raison"])
def test_chaque_valeur_du_conflit_est_echappee(chemin):
    o = brut("ecran-conflit-200.json")
    e = o["ecran"]["donnees"]["recuperation"]["conflit"]["entites"]
    if chemin == "cle":
        e[0]["cle"] = PIEGE
    elif chemin == "cle-episode":  # la clé d'un épisode est aussi dite dans l'indication (T1-1, revue 1 de la partie D)
        e[0]["table"], e[0]["cle"] = "episodes", PIEGE
    elif chemin == "raison":
        e[2]["raison"] = PIEGE
    else:
        e[0]["champs"][0][chemin] = PIEGE

    page = page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)

    assert "<script>" not in page and ECHAPPE in page


@pytest.mark.parametrize(("nom", "cle", "valeur"), [
    ("ecran-defauts-200.json", "defauts", [PIEGE]),
    ("ecran-conflit-illisible-200.json", "fichier", PIEGE),
    ("ecran-defauts-illisibles-200.json", "fichier", PIEGE),
], ids=["defaut", "conflit-illisible", "defauts-illisibles"])
def test_les_defauts_et_le_fichier_sont_echappes(nom, cle, valeur):
    o = brut(nom)
    o["ecran"]["donnees"]["recuperation"][cle] = valeur

    page = page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)

    assert "<script>" not in page and ECHAPPE in page


@pytest.mark.parametrize("nom", ["ecran-motif-200.json", "ecran-conflit-illisible-200.json", "ecran-defauts-illisibles-200.json"])
def test_le_motif_est_echappe(nom):
    o = brut(nom)
    o["ecran"]["donnees"]["blocages"][0]["motif"] = PIEGE

    page = page_ecran(cp._juger("/ecran", 200, json.dumps(o).encode(), "un").corps)

    assert "<script>" not in page and ECHAPPE in page
