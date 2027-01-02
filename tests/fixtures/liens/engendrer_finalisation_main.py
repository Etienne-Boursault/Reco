"""Écrit `finalisation_main.json`, la sortie figée de la finalisation sans la variable (test B, plan 2c-3).

Plan `plans/2c-3-reunion.md`, § 7.0 et point 4 du § 14 : la fixture est
produite au premier commit de la branche de 2c-3a, dont `tools/` est celui de
705e7730, avant tout code de 2c-3 ; le test B
(`tests/test_finalisation_non_regression.py`) exige ensuite que la sortie, sans
`RECO_LIENS_REGLES`, n'en bouge pas.

    python tests/fixtures/liens/engendrer_finalisation_main.py

Le script refuse d'écrire si `tools/` ou le scénario diffèrent du commit
courant, fichiers non suivis compris : la fixture doit décrire un code commité,
que sa `description` nomme. La fixture commitée est la preuve figée : elle ne se
régénère pas, et le test le vérifie. Le script refuse donc aussi d'écrire si
`tools/` diffère de 705e7730 (`git diff --quiet 705e7730 HEAD -- tools/`, la
règle du test B ; A4, ménage de 2c-2a, 15/11) : il reste la trace de la façon
dont la preuve a été faite, il ne la refait pas.
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

RACINE = Path(__file__).resolve().parents[3]
SORTIE = Path(__file__).resolve().with_name("finalisation_main.json")
#: Le commit de `main` dont `tools/` est figé (2c-2b fusionnée).
BASE = "705e7730"


def _git(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", "-C", str(RACINE), *args], capture_output=True, text=True, check=False)


def main() -> int:
    etat = _git("status", "--porcelain", "--untracked-files=all", "--", "tools", "tests/scenario_finalisation.py")
    if etat.returncode != 0 or etat.stdout.strip():
        sys.stderr.write("tools/ ou le scénario diffèrent du commit courant : fixture non écrite.\n")
        return 1
    if _git("diff", "--quiet", BASE, "HEAD", "--", "tools/").returncode != 0:
        sys.stderr.write(f"tools/ diffère de {BASE} : la fixture figée ne se régénère pas ; fixture non écrite.\n")
        return 1
    commit = _git("rev-parse", "HEAD").stdout.strip()
    for dossier in ("tools", "tests"):
        sys.path.insert(0, str(RACINE / dossier))
    from scenario_finalisation import jouer

    with tempfile.TemporaryDirectory() as tmp:
        sortie = jouer(Path(tmp))
    fixture = {
        "description": ("Sortie de la finalisation sans RECO_LIENS_REGLES (tests/scenario_finalisation.py), "
                        "écrite par « python tests/fixtures/liens/engendrer_finalisation_main.py » "
                        f"au commit {commit}, dont tools/ est identique à {BASE} ; plan 2c-3, § 7.0."),
        "commit": commit,
        "sortie": sortie,
    }
    with open(SORTIE, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(fixture, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    sys.stdout.write(f"{SORTIE.relative_to(RACINE).as_posix()} écrit ({len(sortie['fichiers'])} fichiers).\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
