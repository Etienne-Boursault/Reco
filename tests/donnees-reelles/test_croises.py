"""Python rend ce que rend le TS sur les VRAIES données (plan 2c § 8 et 2c-3 § 7.1).

`npm run controle:donnees` écrit les deux fixtures à partir des vraies données
dans un dossier temporaire (`RECO_FIXTURES_REELLES`), puis lance ce fichier.
Les comparaisons sont celles de la suite (`_croise_liens.py`) ; les seuils
disent que les fixtures portent bien tout le corpus, et non un extrait.
"""
from __future__ import annotations

import json
import os
from functools import cache
from pathlib import Path
from typing import Any

from _croise_liens import (
    calcul_reunion,
    differences_des_libelles_gardes,
    differences_fidelite,
    differences_forme_gardee,
    differences_idempotence,
    differences_idempotence_des_libelles,
    differences_reunion,
    differences_serialisation,
)
from _donnees_reelles import contenu_reel


def _fixture(nom: str) -> dict[str, Any]:
    dossier = os.environ.get("RECO_FIXTURES_REELLES", "")
    if not dossier:
        raise RuntimeError("RECO_FIXTURES_REELLES n'est pas posée : lancer « npm run controle:donnees ».")
    return json.loads((Path(dossier) / nom).read_text(encoding="utf-8"))


@cache
def _calcul() -> dict[str, Any]:
    return calcul_reunion(contenu_reel())


def test_fidelite_des_regles_sur_chaque_adresse_reelle() -> None:
    lignes = _fixture("fidelite.json")["adresses"]
    assert len(lignes) > 5000
    assert differences_fidelite(lignes) == []
    assert differences_forme_gardee([(l["url"], None) for l in lignes]) == []
    assert differences_idempotence_des_libelles(lignes) == []
    assert differences_des_libelles_gardes(lignes) == []


def test_reunion_sur_chaque_oeuvre_reelle() -> None:
    fixture = _fixture("reunion.json")
    assert len(fixture["oeuvres"]) > 1000
    assert differences_reunion(fixture, _calcul()) == []
    assert differences_serialisation(fixture) == []


def test_idempotence_sur_chaque_oeuvre_reelle() -> None:
    assert len(_calcul()) > 1000
    assert differences_idempotence(_calcul()) == []
