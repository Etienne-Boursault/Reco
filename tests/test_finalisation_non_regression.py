"""Test B : sans `RECO_LIENS_REGLES`, la finalisation est celle de 705e7730 (O2-7, plan 2c-3, § 7.0).

La sortie du scénario figé (`tests/scenario_finalisation.py`) : la chaîne,
puis `publier_episode --apply --json`, doit égaler, octet pour octet, la
fixture écrite au premier commit de la branche de 2c-3a, dont `tools/` est
celui de 705e7730 (`tests/fixtures/liens/finalisation_main.json`). 2c-3a
touche `depot_oeuvres.py`, que la finalisation utilise ; 2c-3b y branchera la
réunion des liens.
"""
from __future__ import annotations

import importlib.util
import json
import shutil
import subprocess
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from scenario_finalisation import jouer

RACINE = Path(__file__).resolve().parents[1]
CHEMIN_FIXTURE = RACINE / "tests/fixtures/liens/finalisation_main.json"
FIXTURE = json.loads(CHEMIN_FIXTURE.read_text(encoding="utf-8"))
BASE = "705e7730"


def _textes(valeur: Any) -> Iterator[str]:
    """Chaque texte d'une valeur JSON décodée, clés comprises."""
    if isinstance(valeur, str):
        yield valeur
    elif isinstance(valeur, dict):
        for cle, v in valeur.items():
            yield cle
            yield from _textes(v)
    elif isinstance(valeur, list):
        for v in valeur:
            yield from _textes(v)


def test_b_sans_la_variable_la_finalisation_est_celle_de_705e7730(tmp_path):
    sortie = jouer(tmp_path)
    assert [t for t in _textes(sortie) if str(tmp_path) in t] == []
    assert sortie == FIXTURE["sortie"]


@pytest.mark.skipif(shutil.which("git") is None, reason="git absent")
def test_b_la_fixture_est_ecrite_sur_le_tools_de_705e7730():
    """Point 4 du § 14 du plan : le commit de la fixture a le `tools/` de 705e7730."""
    connus = subprocess.run(["git", "-C", str(RACINE), "cat-file", "-e", f"{FIXTURE['commit']}^{{commit}}"],
                            capture_output=True, check=False)
    if connus.returncode != 0:  # un clone partiel : le commit n'y est pas
        pytest.skip("le commit de la fixture n'est pas dans ce clone")
    diff = subprocess.run(["git", "-C", str(RACINE), "diff", "--quiet", BASE, FIXTURE["commit"], "--", "tools/"],
                          capture_output=True, check=False)
    assert diff.returncode == 0, "tools/ du commit de la fixture diffère de 705e7730 : la fixture ne se régénère pas"
    assert FIXTURE["commit"] in FIXTURE["description"] and BASE in FIXTURE["description"]


def _generateur():
    spec = importlib.util.spec_from_file_location(
        "engendrer_finalisation_main", RACINE / "tests/fixtures/liens/engendrer_finalisation_main.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("etat", ["?? tools/nouveau.py\n", " M tools/depot_oeuvres.py\n",
                                  " M tests/scenario_finalisation.py\n", "?? tests/scenario_finalisation.py\n"])
def test_le_generateur_refuse_un_arbre_qui_n_est_pas_celui_de_head(monkeypatch, capsys, tmp_path, etat):
    generateur = _generateur()
    monkeypatch.setattr(generateur, "SORTIE", tmp_path / "fixture.json")  # jamais la vraie fixture

    def git(*args):
        sortie = etat if args[0] == "status" else "80734f16\n"
        return subprocess.CompletedProcess(["git", *args], 0, sortie, "")

    monkeypatch.setattr(generateur, "_git", git)
    assert generateur.main() == 1
    assert "fixture non écrite" in capsys.readouterr().err
    assert not (tmp_path / "fixture.json").exists()


def test_a4_le_generateur_ne_refait_pas_la_preuve_figee_sur_un_autre_tools(monkeypatch, capsys, tmp_path):
    """Ménage de 2c-2a (A4) : sur un arbre propre dont `tools/` diffère de 705e7730, la commande de l'en-tête
    réécrivait la preuve, et le test B rougissait ensuite."""
    generateur = _generateur()
    monkeypatch.setattr(generateur, "SORTIE", tmp_path / "fixture.json")  # jamais la vraie fixture
    codes, sorties = {"status": 0, "diff": 1, "rev-parse": 0}, {"status": "", "diff": "", "rev-parse": "85777d85\n"}
    monkeypatch.setattr(generateur, "_git", lambda *a: subprocess.CompletedProcess(["git", *a], codes[a[0]], sorties[a[0]], ""))
    assert generateur.main() == 1
    assert "fixture non écrite" in capsys.readouterr().err
    assert not (tmp_path / "fixture.json").exists()
