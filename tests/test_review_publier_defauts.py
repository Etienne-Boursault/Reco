"""T2-4, L-9, M-5 : B1 à B5 du TypeScript au rendu (PR-07b-R2, tranche R2.2, 23/11 ; plan PR-07b-R § 3.10 ; PR07bR-D13).

Chaque état est une fixture écrite par le vrai `ecran` (FIXT-ECOUTE), lue par le vrai client (F1) : la règle reste en TypeScript, et
Python ne fait que dire ses sorties (F2). Des défauts coupés ne s'acceptent pas : ni la page ni la route ne le permettent.
"""
# ruff: noqa: F811 (les fixtures, importées, sont demandées par leur nom)
from __future__ import annotations

import json
from pathlib import Path

import pytest

import client_publieur as cp
from review_render_publier import ecart_acceptable, page_ecran, rien_a_accepter
from test_review_publier_actions import L1, agir_suivi, routes, session  # noqa: F401
from test_review_publier_garde import (  # noqa: F401
    _tls_de_la_doublure,
    ecoute,
    ecran,
    horloge,
    socket_tls,
)

ECOUTE = Path(__file__).parent / "fixtures" / "ecoute"
ATTENTE = "RECUPERATION-EN-ATTENTE"
PAS_UN_FICHIER = "rien à accepter ici : RECUPERATION-EN-ATTENTE n’est pas un fichier, à retirer à la main"
TROP = "trop de défauts pour les accepter ici : demande à une session de Claude"
LES_DEUX = f"{PAS_UN_FICHIER} ; {TROP}"
RIEN = "rien à accepter ici : l’import attend le tour de la chaîne, ou le contrôle n’a pas dit ses défauts"
COUPES = "… et 1 de plus, 1 coupé(s) à l’affichage : la liste entière est dans imports/defauts.json"
VUS = {"empreinte": "0" * 64, "c": "aucune"}

# fixture, phrase de `rien_a_accepter`, la ligne de l'état la montre, la section dit la coupe
TABLE = {
    "B2": ("ecran-defauts-coupes-200.json", TROP, True, True),
    "B2-bis-dossier": ("ecran-defauts-coupes-dossier-200.json", LES_DEUX, True, True),
    "B2-bis-non-pose": ("ecran-defauts-coupes-sans-attente-200.json", LES_DEUX, False, True),
    "B3": ("ecran-defauts-dossier-200.json", PAS_UN_FICHIER, True, False),
    "B4": ("ecran-defauts-sans-attente-200.json", PAS_UN_FICHIER, False, False),
    "B5": ("ecran-defauts-illisibles-200.json", RIEN, False, False),
}


def jugee(nom: str):
    return cp._juger("/ecran", 200, (ECOUTE / nom).read_bytes(), "un")


def test_b1_entiers_la_case_et_lever():
    e = jugee("ecran-defauts-200.json").corps
    page = page_ecran(e)

    assert ecart_acceptable(e["ecran"]) is True and 'name="accepte"' in page and "Lever BLOQUE-RECUPERATION" in page
    assert "coupé(s)" not in page and TROP not in page


@pytest.mark.parametrize("cas", TABLE)
def test_sans_case_la_phrase_et_lever(cas):
    nom, phrase, sur_la_ligne, coupe = TABLE[cas]
    e = jugee(nom).corps
    page = page_ecran(e)

    assert ecart_acceptable(e["ecran"]) is False and 'name="accepte"' not in page
    assert rien_a_accepter(e["ecran"]) == phrase
    assert (f"({phrase})" in page) is sur_la_ligne
    assert (COUPES in page) is coupe
    assert "Lever BLOQUE-RECUPERATION" in page


@pytest.mark.parametrize(("cas", "phrase"), [("B2", TROP), ("B2-bis-dossier", LES_DEUX), ("B3", PAS_UN_FICHIER)])
def test_la_route_refuse_une_case_forgee_et_dit_la_meme_phrase(cas, phrase, ecoute, session):
    ecoute.reponses["/ecran"] = jugee(TABLE[cas][0])

    r = agir_suivi("lever", session, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 200 and f'<p class="flash flash-warning" role="alert">{phrase}</p>' in r.corps
    assert routes(ecoute) == ["/ecran"]


@pytest.mark.parametrize("cas", ["B2-bis-non-pose", "B4"])
def test_la_route_sans_attente_dit_deja_leve(cas, ecoute, session):
    ecoute.reponses["/ecran"] = jugee(TABLE[cas][0])

    r = agir_suivi("lever", session, blocage=ATTENTE, accepte="1", **VUS)

    assert r.statut == 200 and L1 in r.corps and routes(ecoute) == ["/ecran"]


def _recuperation(o: dict) -> dict:
    return o["ecran"]["donnees"]["recuperation"]


def _forme(**champs):
    """Un compte hors de sa forme, `acceptable` faux : seule la garde de forme peut le refuser, pas celle de la case (F6)."""
    return lambda r: (r.update(acceptable=False), r["defautsCoupes"].update(champs))


FAUSSES = {
    "absent": lambda r: r.pop("defautsCoupes"),
    "pas-un-objet": lambda r: r.update(defautsCoupes=1),
    "cle-en-trop": _forme(autre=1),
    "cle-manquante": lambda r: r["defautsCoupes"].pop("tronques"),
    "en-plus-negatif": _forme(enPlus=-1),
    "en-plus-booleen": _forme(enPlus=True),
    "en-plus-decimal": _forme(enPlus=1.0),
    "tronques-negatif": _forme(tronques=-1),
    "tronques-booleen": _forme(tronques=True),
    "tronques-decimal": _forme(tronques=0.0),
    "tronques-au-dela-des-montres": _forme(tronques=3),  # la fixture montre deux défauts
    "sans-fichier-entier": _forme(sansFichier=1),
    "acceptable-malgre-en-plus": lambda r: r["defautsCoupes"].update(enPlus=1),
    "acceptable-malgre-tronques": lambda r: r["defautsCoupes"].update(tronques=1),
    "acceptable-sans-fichier": lambda r: r["defautsCoupes"].update(sansFichier=True),
}


@pytest.mark.parametrize("cas", FAUSSES)
def test_le_client_refuse_un_compte_faux(cas):
    o = json.loads((ECOUTE / "ecran-defauts-200.json").read_bytes())
    FAUSSES[cas](_recuperation(o))

    with pytest.raises(cp.ReponseIllisible):
        cp.forme("/ecran", o)
