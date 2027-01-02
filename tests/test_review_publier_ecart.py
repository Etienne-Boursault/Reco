"""LEVER-ECART : « J'accepte l'écart », T-LEVER L2 à L4 sous T-ACTION (PR-07b-8, tranche 8.4, 23/11 ; plan PR-07b § 3.4, § 3.14 ;
PR07b-D31, D36, PR07b-8.2-a, PR07b-8.3-a).

PR-07b-R1, tranche R1.4 (23/11, PR07bR-D4, C-2) : L4 dit « écart accepté », et ce qu'il reste à lever, sur `fait` seulement.

Chaque requête passe par la garde, une session ouverte ; l'écoute est le double, qui rend ce que le client tire des fixtures
écrites par le TypeScript (F1). L2 à L4 se jugent sur le dernier `/ecran`, lu après le mot de passe et avant `/lever`.
"""
# ruff: noqa: F811 (les fixtures, importées, sont demandées par leur nom)
from __future__ import annotations

import json
from pathlib import Path

import pytest

import client_publieur
import review_publier
from test_review_publier_actions import (  # noqa: F401
    FAIT,
    L1,
    comparer_rien,
    du_client,
    routes,
    session,
)
from test_review_publier_actions import (
    agir_suivi as agir,  # C-4 : `lever` redirige, la page d'arrivée dit l'avis
)
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    _tls_de_la_doublure,
    ecoute,
    ecran,
    horloge,
    socket_tls,
)

ECOUTE = Path(__file__).parent / "fixtures" / "ecoute"
ATTENTE = "RECUPERATION-EN-ATTENTE"
L2 = "rien à accepter ici : l’import attend le tour de la chaîne, ou le contrôle n’a pas dit ses défauts"
TENUS = "les imports jusqu’à la dernière publication confirmée sont tenus pour contrôlés par toi"


# SHA-256 de `["premier défaut","second défaut"]` en JSON compact, UTF-8, en dur (F6) ; `ecran-defauts-200.json` n'a pas de C.
EMPREINTE = "d3090a7ed96406eca6fcb503b6877eca93464d35dde1bfc9f29dbcd693939f81"
VUS = {"empreinte": EMPREINTE, "c": "aucune"}
CHANGE = "les défauts ont changé : relis-les"
RESTE = "écart accepté : il reste à lever BLOQUE-RECUPERATION avant de reprendre les publications"


def ecran_k(nom: str, *poses: str, defauts=None, c="aucune"):
    o = json.loads((ECOUTE / nom).read_bytes())
    if defauts is not None:
        o["ecran"]["donnees"]["recuperation"]["defauts"] = defauts
    if c != "aucune":
        o["ecran"]["apres"]["c"] = c
    for p in poses:
        o["ecran"]["apres"]["blocages"].append(p)
        o["ecran"]["donnees"]["blocages"].append({"nom": p, "le": "2026-11-23T10:00:00.000Z", "motif": "import en attente"})
    return client_publieur._juger("/ecran", 200, json.dumps(o).encode(), "un")


@pytest.fixture
def k3(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json")  # la fixture du TypeScript pose déjà RECUPERATION-EN-ATTENTE
    return session


@pytest.mark.parametrize("accepte", [None, "1"], ids=["sans-case", "case-forgee"])
@pytest.mark.parametrize("nom", ["ecran-200.json", "ecran-conflit-200.json", "ecran-motif-200.json", "ecran-conflit-illisible-200.json",
                                 "ecran-defauts-illisibles-200.json", "ecran-conflit-et-defauts-200.json"])
def test_l2_pas_cas_defauts_le_message_rien_de_lance(nom, accepte, ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k(nom, ATTENTE)

    r = agir("lever", session, blocage=ATTENTE, accepte=accepte, **VUS)

    assert r.statut == 200 and f'<p class="flash flash-warning" role="alert">{L2}</p>' in r.corps
    assert routes(ecoute) == ["/ecran"] and 'name="accepte"' not in r.corps


def test_l2_sous_k3_le_blocage_qui_n_est_pas_un_fichier_se_dit_aussi_a_la_route(ecoute, session):
    """T2-5 : une page ouverte avant que le blocage devienne un dossier ; la route dit la vraie cause, comme la ligne de l'état."""
    o = json.loads((ECOUTE / "ecran-defauts-200.json").read_bytes())
    o["ecran"]["donnees"]["recuperation"]["acceptable"] = False
    ecoute.reponses["/ecran"] = client_publieur._juger("/ecran", 200, json.dumps(o).encode(), "un")

    r = agir("lever", session, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 200 and "RECUPERATION-EN-ATTENTE n’est pas un fichier, à retirer à la main" in r.corps and L2 not in r.corps
    assert routes(ecoute) == ["/ecran"]


def test_l1_sous_k3_sans_recuperation_en_attente(ecoute, session):
    o = json.loads((ECOUTE / "ecran-defauts-200.json").read_bytes())
    o["ecran"]["apres"]["blocages"].remove(ATTENTE)
    ecoute.reponses["/ecran"] = client_publieur._juger("/ecran", 200, json.dumps(o).encode(), "un")

    r = agir("lever", session, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 200 and L1 in r.corps and routes(ecoute) == ["/ecran"]


def test_l3_case_non_cochee_400_rien_de_lance(ecoute, k3):
    r = agir("lever", k3, blocage=ATTENTE, **VUS)

    assert r.statut == 400 and "non cochée" in r.corps
    assert routes(ecoute) == ["/ecran"]


def test_l4_cochee_lance_lever_sans_la_case_et_dit_ce_qu_elle_engage(ecoute, k3):
    r = agir("lever", k3, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 200
    assert ecoute.appels == [("/ecran", {}), ("/lever", {"blocage": ATTENTE})]
    assert f'<p class="flash flash-info" role="alert">{FAIT} : {TENUS}</p>' in r.corps


def test_l7_un_refus_ne_dit_pas_les_imports_tenus_pour_controles(ecoute, k3):
    ecoute.reponses["/lever"] = du_client("/lever", "lever-refus.json")

    r = agir("lever", k3, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 200 and "flash-error" in r.corps and TENUS not in r.corps  # le formulaire, encore là, dit « par moi »


def _lever_rend(fixture: str, *blocages: str):
    o = json.loads((ECOUTE / fixture).read_bytes())
    o["apres"]["blocages"] = list(blocages)
    return client_publieur._juger("/lever", 200, json.dumps(o).encode(), "un")


@pytest.mark.parametrize("blocages", [("BLOQUE-RECUPERATION",), ("BLOQUE-APRES-RESTAURATION", "BLOQUE-RECUPERATION")], ids=["seul", "avec-un-autre"])
def test_l4_c2_dit_qu_il_reste_a_lever_le_blocage_encore_pose(blocages, ecoute, k3):
    """Avec un autre blocage, lever celui-ci ne suffit pas : la phrase dit « avant de reprendre », jamais que ça reprend (F8)."""
    ecoute.reponses["/lever"] = _lever_rend("lever-fait.json", *blocages)

    r = agir("lever", k3, blocage=ATTENTE, accepte="1", **VUS)

    assert f'<p class="flash flash-info" role="alert">{FAIT} : {TENUS} ; {RESTE}</p>' in r.corps


def test_l4_c2_le_blocage_deja_parti_rien_ne_reste_a_lever(ecoute, k3):
    ecoute.reponses["/lever"] = _lever_rend("lever-fait.json", "BLOQUE-APRES-RESTAURATION")

    r = agir("lever", k3, blocage=ATTENTE, accepte="1", **VUS)

    assert f'role="alert">{FAIT} : {TENUS}</p>' in r.corps and "il reste à lever" not in r.corps and "écart accepté" not in r.corps


def test_l7_c2_un_refus_ne_dit_ni_accepte_ni_ce_qu_il_reste(ecoute, k3):
    ecoute.reponses["/lever"] = _lever_rend("lever-refus.json", "BLOQUE-RECUPERATION")

    r = agir("lever", k3, blocage=ATTENTE, accepte="1", **VUS)

    assert "flash-error" in r.corps and "écart accepté" not in r.corps and "il reste à lever" not in r.corps


def test_l5_c2_lever_un_autre_blocage_ne_dit_pas_ecart_accepte(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-conflit-200.json", "BLOQUE-ECHECS-REMISE")
    ecoute.reponses["/lever"] = _lever_rend("lever-fait.json", "BLOQUE-RECUPERATION")

    r = agir("lever", session, blocage="BLOQUE-ECHECS-REMISE")

    assert f'role="alert">{FAIT}</p>' in r.corps and "écart accepté" not in r.corps


def test_f2_la_fin_de_la_phrase_est_celle_du_motif_affiche():
    """Deux langues, une même promesse : lue dans la source de `motifAffiche` (F2)."""
    fin = RESTE.removeprefix("écart accepté : ")
    assert f"n’est plus posé : {fin}" in (Path(__file__).parents[1] / "src" / "publieur" / "blocages.ts").read_text(encoding="utf-8")


@pytest.mark.parametrize("mot", [None, "", "faux"], ids=["absent", "vide", "faux"])
def test_t3_l_ecart_sous_le_mot_de_passe(mot, ecoute, k3):
    r = agir("lever", k3, mot=mot, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 401 and "Mot de passe faux : rien n’est levé." in r.corps
    assert routes(ecoute) == ["/ecran"]
    assert len(review_publier.frein._echecs) == 1


@pytest.mark.parametrize("accepte", ["0", "on", "", ["1", "1"]], ids=["zero", "on", "vide", "repete"])
def test_t1_une_case_hors_de_sa_forme_400_mot_de_passe_non_lu(accepte, ecoute, k3, monkeypatch):
    compares = comparer_rien(monkeypatch)

    r = agir("lever", k3, blocage=ATTENTE, accepte=accepte, **VUS)

    assert r.statut == 400 and ecoute.appels == [] and compares == []


# --- T1-1 (PR07b-8.T1-a, F17) : la case ne vaut que pour ce qui a été montré -------------------------------------

@pytest.mark.parametrize("vus", [
    {"empreinte": None}, {"c": None}, {"empreinte": ""}, {"empreinte": "abc"}, {"empreinte": EMPREINTE.upper()}, {"empreinte": EMPREINTE + "0"},
    {"empreinte": [EMPREINTE, EMPREINTE]}, {"c": ""}, {"c": "x"}, {"c": "-1"}, {"c": "1.5"}, {"c": "12345678901234567"}, {"c": ["1", "1"]},
], ids=str)
def test_t1_1_empreinte_ou_c_absents_ou_hors_de_forme_400_avant_le_mot_de_passe(vus, ecoute, k3, monkeypatch):
    compares = comparer_rien(monkeypatch)

    r = agir("lever", k3, blocage=ATTENTE, accepte="1", **{**VUS, **vus})

    assert r.statut == 400 and ecoute.appels == [] and compares == []


def test_t1_1_les_defauts_ont_change_entre_la_page_et_le_clic(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json", defauts=["premier défaut", "un autre défaut"])

    r = agir("lever", session, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 200 and f'<p class="flash flash-warning" role="alert">{CHANGE}</p>' in r.corps
    assert routes(ecoute) == ["/ecran"] and "un autre défaut" in r.corps  # l'écran remontré montre les nouveaux défauts
    assert len(review_publier.frein._echecs) == 0  # un mot de passe bon : ce n'est pas un échec


def test_t1_1_le_numero_c_a_change_entre_la_page_et_le_clic(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json", c=6)

    r = agir("lever", session, blocage=ATTENTE, accepte="1", **{**VUS, "c": "5"})

    assert r.statut == 200 and CHANGE in r.corps and routes(ecoute) == ["/ecran"]


def test_t1_1_c_apparu_depuis_la_page(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json", c=6)

    r = agir("lever", session, blocage=ATTENTE, accepte="1", **VUS)

    assert CHANGE in r.corps and routes(ecoute) == ["/ecran"]


def test_t1_1_les_memes_defauts_et_le_meme_c_levent(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-defauts-200.json", c=6)

    r = agir("lever", session, blocage=ATTENTE, accepte="1", empreinte=EMPREINTE, c="6")

    assert r.statut == 200 and CHANGE not in r.corps
    assert ecoute.appels == [("/ecran", {}), ("/lever", {"blocage": ATTENTE})]


def test_t1_1_la_comparaison_vient_apres_l1_et_l2(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-conflit-200.json", ATTENTE)

    r = agir("lever", session, blocage=ATTENTE, accepte="1", empreinte=EMPREINTE, c="5")

    assert f'role="alert">{L2}</p>' in r.corps and CHANGE not in r.corps


def test_t1_1_un_autre_blocage_n_exige_ni_empreinte_ni_c(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-conflit-200.json")

    agir("lever", session, blocage="BLOQUE-RECUPERATION")

    assert ecoute.appels == [("/ecran", {}), ("/lever", {"blocage": "BLOQUE-RECUPERATION"})]


def test_l5_un_autre_blocage_n_exige_pas_la_case_et_ne_la_transmet_pas(ecoute, session):
    ecoute.reponses["/ecran"] = ecran_k("ecran-conflit-200.json")

    agir("lever", session, blocage="BLOQUE-RECUPERATION", accepte="1")

    assert ecoute.appels == [("/ecran", {}), ("/lever", {"blocage": "BLOQUE-RECUPERATION"})]
