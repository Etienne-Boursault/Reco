"""CMN-4, revue de BV-4b-2, tour 1, constat 3 : le nom du conteneur d'une étape de `lancer_etape` (`commun-v2.sh`, `etape_nom`) porte le suffixe
`ETAPE_SUFFIXE` (`envoi`, `sorties`, `rappel`, `marquage` dans `bord-v2.sh`), pour que les quatre conteneurs d'un passage n'aient pas le même nom.
Même banc que `test_atelier_commun.py` (tenu à moins de 500 lignes, F9). Ces tests demandent Linux (`atelier_linux`).
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from test_atelier_commun import UNE_SECONDE, Banc


@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed")
    return Banc(tmp_path)


def test_cmn4_le_suffixe_d_etape_donne_un_nom_propre_et_le_docker_stop_vise_ce_nom(banc: Banc) -> None:
    """Revue de BV-4b-2, tour 1, constat 3 : sans suffixe le nom ne change pas ; avec lui, `reco-v2-etape-<pid>-<suffixe>`, et la coupe l'arrête."""
    r = banc.jouer("lancer_etape etape detecter; ETAPE_SUFFIXE=sorties; lancer_etape etape detecter; ETAPE_SUFFIXE=")
    assert r.returncode == 0
    sans, avec = (ligne.split()[5] for ligne in banc.journal())
    assert re.fullmatch(r"reco-v2-etape-\d+", sans) and re.fullmatch(r"reco-v2-etape-\d+-sorties", avec)


def test_cmn4_une_etape_a_suffixe_coupee_arrete_le_conteneur_de_son_nom_suffixe(banc: Banc) -> None:
    banc.jouer("ETAPE_SUFFIXE=rappel; lancer_etape etape transcrire", RECO_HORAIRE_MAINTENANT=UNE_SECONDE, FAUX_DORT="30")
    run, stop = banc.journal()
    nom = run.split()[5]
    assert re.fullmatch(r"reco-v2-etape-\d+-rappel", nom) and stop == f"stop {nom}"
