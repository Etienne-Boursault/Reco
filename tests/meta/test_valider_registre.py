"""REG-2 (plan PR-06 § 9.1, PR06-D45) : `tests/meta/valider_registre.py`, joué comme BOUT-1 le lance.

Un registre valide sort en 0 avec « registre valide » ; un JSON tronqué, un champ inconnu ou un
fichier absent sortent en 1 avec le motif. Le document de départ est celui de `test_validator.py`.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent / "valider_registre.py"


def _valide() -> dict:
    return {
        "schemaVersion": 1,
        "siteUrl": "https://exemple.fr",
        "podcast": {"title": "Un Bon Moment", "hosts": ["Kyan"], "language": "fr"},
        "stats": {"itemsCount": 1, "mentionsCount": 2, "episodesCount": 3, "guestsCount": 0, "lastUpdatedAt": "2026-11-17T02:10:00.123Z"},
        "meta": {"generator": "Reco/0.1.0", "generatedAt": "2026-11-17T02:10:00.123Z"},
        "endpoints": {},
    }


def _lancer(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True, encoding="utf-8", check=False)


def _ecrire(tmp_path: Path, texte: str) -> str:
    f = tmp_path / "registre.json"
    f.write_text(texte, encoding="utf-8", newline="\n")
    return str(f)


def test_un_registre_valide_sort_en_0_avec_la_ligne(tmp_path: Path) -> None:
    r = _lancer(_ecrire(tmp_path, json.dumps(_valide())))
    assert (r.returncode, r.stdout.strip()) == (0, "registre valide")


def test_un_json_tronque_sort_en_1_avec_le_motif(tmp_path: Path) -> None:
    texte = json.dumps(_valide())
    r = _lancer(_ecrire(tmp_path, texte[: len(texte) // 2]))
    assert r.returncode == 1
    assert r.stdout.startswith("registre refusé : JSON illisible")


def test_un_champ_inconnu_sort_en_1_avec_le_motif(tmp_path: Path) -> None:
    r = _lancer(_ecrire(tmp_path, json.dumps({**_valide(), "inconnu": 1})))
    assert r.returncode == 1
    assert "registre refusé : " in r.stdout and "inconnu" in r.stdout


@pytest.mark.parametrize("args", [["absent.json"], []])
def test_un_fichier_absent_ou_aucun_argument_sort_en_1(tmp_path: Path, args: list[str]) -> None:
    r = _lancer(*[str(tmp_path / a) for a in args])
    assert r.returncode == 1
    assert r.stdout.startswith("registre refusé : fichier absent" if args else "usage")
