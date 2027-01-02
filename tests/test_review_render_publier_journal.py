"""Le journal des épisodes à l'écran « Publier » (PR-07b-R1, tranche R1.1b-2, 23/11 ; plan PR-07b-R § 3.1, T-JOURNAL ;
constat C-1, L-6 ; décision PR07bR-1.1a-a).

- J2 : la vue d'un lot dont le journal a bougé (`ecran-vue-journal-bouge.json`, écrite par `sortie.test.ts`) n'a pas de
  bouton, et dit le remède de son cas, avec les mots du clic (`publierEcran.ts`, F2).
- J6a, J1c : `enTete.enAttente` s'affiche, échappé, et le bouton reste.
- Un `journal` hors de sa forme : « réponse de l'écoute illisible », journalisée, sans bouton (F4).
- L-6 : le vrai formulaire rendu, renvoyé tel quel, passe le contrôle de corps de `/publier`. Les clés se lisent dans
  `ecoute.ts`, et le corps que le vrai code d'envoi en tire se compare en octets à `tests/fixtures/formulaire-publier/`
  (R1.1b-3, 23/11 : le test n'appelle plus Node, rien ne s'y saute, même sur un dépôt sans `node_modules`). Le vrai
  schéma `ROUTES['/publier'].args` juge ces fixtures dans `tests/publieur/publierCorps.test.ts`. Pour les réécrire :
  `RECO_FIXTURES_ECRIRE=1` (le test échoue toujours dans ce mode).
"""
from __future__ import annotations

import copy
import json
import logging
import os
import re
from pathlib import Path

import pytest

from client_publieur import Reponse
from review_render_publier import page_ecran
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    MOT_DE_PASSE,
    _tls_de_la_doublure,
    ecoute,
    ecran,
    horloge,
    socket_tls,
)
from test_review_publier_publier import (  # noqa: F401 (`session` : une fixture)
    PUBLIEE,
    get,
    post,
    session,
)
from test_review_render_publier import REELLE, formulaire

RACINE = Path(__file__).parent.parent
BOUGE = json.loads((RACINE / "tests" / "fixtures" / "ecoute" / "ecran-vue-journal-bouge.json").read_bytes())
BOUTON = "Approuver et publier"
ACTUALISE = "Actualise pour préparer un nouveau lot"
RELIS = "relis cette page"
CORPS = RACINE / "tests" / "fixtures" / "formulaire-publier"


def source(*chemin: str) -> str:
    return (RACINE.joinpath("src", "publieur", *chemin)).read_text(encoding="utf-8")


def avec_journal(**change) -> dict:
    """La vue du TypeScript, son `journal` changé."""
    e = copy.deepcopy(BOUGE)
    e["vue"]["donnees"]["journal"].update(change)
    return e


def renvoyer(vue_ts: dict, ecoute, session) -> tuple[dict, dict]:  # noqa: F811
    """Les champs cachés du formulaire rendu, et le corps que leur renvoi tel quel fait partir à `/publier`."""
    ecoute.reponses["/ecran"] = Reponse("suite", "", vue_ts)
    rendus = formulaire(get(f"/publier?vue={vue_ts['vue']['donnees']['preparation']}", session).corps)
    caches = {nom: valeur for nom, (valeur, genre) in rendus.items() if genre == "hidden"}
    ecoute.reponses["/publier"] = Reponse("suite", PUBLIEE["texte"], PUBLIEE)
    post("/publier/publier", {**caches, "mot_de_passe": MOT_DE_PASSE}, session)
    route, corps = ecoute.appels[-1]
    assert route == "/publier"
    return caches, corps


# --- J2 : le bouton et sa phrase ------------------------------------------------------------------

def test_j2_la_vue_du_ts_dont_le_journal_a_bouge_n_a_pas_de_bouton_et_dit_son_remede():
    page = page_ecran(BOUGE)
    assert BOUTON not in page and formulaire(page) == {}
    assert f'<p class="flash flash-warning">Publication impossible : le journal des épisodes a changé depuis cette préparation : {ACTUALISE}.</p>' in page


def test_j4_la_meme_vue_sans_bouge_a_son_bouton_et_son_journal():
    page = page_ecran(avec_journal(bouge=False))
    assert BOUTON in page and "Publication impossible" not in page
    assert formulaire(page)["journal"] == ("1", "hidden")


def test_f8_un_complet_qui_bougerait_dit_son_propre_remede():
    e = avec_journal()
    e["vue"]["donnees"].update(type="complet", motif="migration")
    page = page_ecran(e)
    assert BOUTON not in page and f"cette préparation : {RELIS}." in page and ACTUALISE not in page


def test_f2_les_deux_remedes_sont_les_mots_du_clic():
    ts = source("publierEcran.ts")
    assert f"'{ACTUALISE}' : '{RELIS}'" in ts


# --- J6a, J1c : ce qui reste en attente -----------------------------------------------------------

def test_j1c_la_phrase_de_la_marque_du_ts_s_affiche_et_le_bouton_reste():
    phrase = re.search(r"const MARQUE_ILLISIBLE = '([^']+)';", source("vuePreparation.ts"))[1]
    e = avec_journal(bouge=False, partiront=0)
    e["vue"]["donnees"].update(type="complet", motif="premiere")
    e["vue"]["donnees"]["enTete"]["enAttente"] = [phrase]
    page = page_ecran(e)
    assert f"<li>{phrase}</li>" in page and BOUTON in page


def test_j6a_en_attente_est_echappe():
    e = avec_journal(bouge=False)
    e["vue"]["donnees"]["enTete"]["enAttente"] = ["<script>x</script>"]
    page = page_ecran(e)
    assert "<li>&lt;script&gt;x&lt;/script&gt;</li>" in page and "<script>x" not in page


# --- V3 (T-VALEUR, PR07bR-D14) : un écart qui ne se montre pas retire le bouton ---------------------

def test_v3_une_phrase_dans_incomplet_retire_le_bouton_et_s_affiche_echappee():
    e = avec_journal(bouge=False)
    e["vue"]["donnees"]["incomplet"] = ["oeuvres a, champ <b>title</b> : un écart de 1001 caractères"]
    page = page_ecran(e)
    assert BOUTON not in page
    assert "Publication impossible depuis cet écran : oeuvres a, champ &lt;b&gt;title&lt;/b&gt; : un écart de 1001 caractères ; le secours au terminal reste possible." in page


def test_v3_sans_phrase_le_bouton_reste():
    assert BOUTON in page_ecran(avec_journal(bouge=False))


# --- B-V2 (T-BUDGET, PR07bR-D14) : un ajout sans ses champs le dit, et garde le bouton --------------

def test_b_v2_une_entite_sans_ses_champs_le_dit_et_garde_le_bouton():
    e = avec_journal(bouge=False)
    x = e["vue"]["donnees"]["entites"][0]
    x["champs"], x["champsCoupes"] = [], True
    page = page_ecran(e)
    assert BOUTON in page
    assert f"{x['table']} {x['cle']} : {x['op']} ; champs non montrés, faute de place" in page


def test_b_v2_une_entite_entiere_ne_dit_rien():
    assert "champs non montrés" not in page_ecran(avec_journal(bouge=False))


@pytest.mark.parametrize("valeur", [None, False, 0, "", {}])
def test_f4_un_incomplet_hors_de_sa_forme_est_illisible_et_sans_bouton(valeur, caplog):
    caplog.set_level(logging.ERROR)
    e = avec_journal(bouge=False)
    e["vue"]["donnees"]["incomplet"] = valeur
    page = page_ecran(e)
    assert BOUTON not in page and "illisible" in page
    assert "incomplet hors de sa forme" in caplog.text


# --- F4 : un journal hors de sa forme -------------------------------------------------------------

@pytest.mark.parametrize(("champ", "valeur"), [
    ("lignes", -1), ("lignes", 1.5), ("lignes", True), ("lignes", "1"), ("lignes", 2**53), ("lignes", None),
    ("bouge", "false"), ("bouge", 0), ("bouge", None),
])
def test_f4_un_journal_hors_de_sa_forme_est_illisible_et_sans_bouton(champ, valeur, caplog):
    caplog.set_level(logging.ERROR)
    page = page_ecran(avec_journal(**{"bouge": False, champ: valeur}))
    assert "réponse de l’écoute illisible" in page and BOUTON not in page
    assert "illisible au rendu (TypeError" in caplog.text


def test_f4_un_journal_absent_est_illisible_et_sans_bouton(caplog):
    e = copy.deepcopy(BOUGE)
    del e["vue"]["donnees"]["journal"]
    caplog.set_level(logging.ERROR)
    page = page_ecran(e)
    assert "réponse de l’écoute illisible" in page and BOUTON not in page
    assert "illisible au rendu (KeyError" in caplog.text


# --- L-6 : le formulaire rendu, renvoyé tel quel, contre le corps de `/publier` -------------------

@pytest.mark.parametrize(("vue_ts", "lignes"), [(REELLE, 0), (avec_journal(bouge=False), 1)], ids=["zero-ligne", "une-ligne"])
def test_l6_le_formulaire_rendu_porte_les_cles_du_corps_de_l_ecoute(vue_ts, lignes, ecoute, session):  # noqa: F811
    ts = source("ecoute.ts")
    schema = re.search(r"'/publier': route\('publier-ecran'.*?z\.strictObject\(\{(.*?)\}\)", ts, re.DOTALL)[1]
    assert "journal: POINT.shape.numero" in schema

    _caches, corps = renvoyer(vue_ts, ecoute, session)

    assert set(corps) == set(re.findall(r"(\w+):", schema))
    assert type(corps["journal"]) is int and corps["journal"] == lignes


@pytest.mark.parametrize(("vue_ts", "nom"), [(REELLE, "corps-zero-ligne.json"), (avec_journal(bouge=False), "corps-une-ligne.json")],
                         ids=["zero-ligne", "une-ligne"])
def test_l6_le_corps_du_formulaire_rendu_est_la_fixture_que_vitest_juge_par_le_vrai_schema(vue_ts, nom, ecoute, session):  # noqa: F811
    _caches, corps = renvoyer(vue_ts, ecoute, session)
    texte = json.dumps(corps, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":  # le mode d'écriture finit toujours en échec (F13 : LF)
        CORPS.mkdir(exist_ok=True)
        with open(CORPS / nom, "w", encoding="utf-8", newline="\n") as f:
            f.write(texte)
        pytest.fail("fixtures réécrites : relancer sans la variable")
    assert (CORPS / nom).read_bytes() == texte.encode("utf-8")
