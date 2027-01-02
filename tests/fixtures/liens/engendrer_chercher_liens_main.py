"""Écrit `chercher_liens_main.json`, la sortie figée de `chercher-liens` sur `main` (O2-7, plan 2c-2).

Plan `plans/2c-2-chercher-liens.md`, § 6.1 et remarque 2 de la passe 3 : la
fixture est produite sur le code de cc9959f1, avant tout code de 2c-2, et le
test de non-régression (`tests/test_chercher_liens_non_regression.py`) exige
ensuite que la sortie, sans `RECO_LIENS_REGLES`, n'en bouge pas.

    python tests/fixtures/liens/engendrer_chercher_liens_main.py

CE SCRIPT NE PEUT PLUS RIEN ÉCRIRE (revue de M2, 15/11). Il refuse d'écrire
si `tools/` ou le scénario diffèrent du commit courant, fichiers non suivis
compris (revue 1 de 2c-2a, dce886e6), et si HEAD n'est pas cc9959f1 (A4,
ménage de 2c-2a) ; or le scénario n'existe pas dans cc9959f1 : à cc9959f1, la
première garde refuse, et ailleurs la seconde. La fixture commitée est la
preuve figée de cc9959f1 : elle ne se régénère pas, et le test le vérifie.

Comment la preuve a réellement été faite : par la version d'ab646828 de ce
script, dont la seule garde était `git diff --quiet HEAD -- tools`, lancée
avec HEAD à cc9959f1 et `tests/scenario_chercher_liens.py` copié dans l'arbre
sans être suivi ; d'où `commit` = cc9959f1 dans la fixture. Le code ci-dessous
garde la trace de la sortie écrite (sa forme, sa description), pas une façon
de la refaire.
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

RACINE = Path(__file__).resolve().parents[3]
SORTIE = Path(__file__).resolve().with_name("chercher_liens_main.json")
#: Le commit dont la sortie est figée (2c-1 fusionnée, avant tout code de 2c-2).
BASE = "cc9959f1"


def _git(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", "-C", str(RACINE), *args], capture_output=True, text=True, check=False)


def main() -> int:
    etat = _git("status", "--porcelain", "--untracked-files=all", "--", "tools", "tests/scenario_chercher_liens.py")
    if etat.returncode != 0 or etat.stdout.strip():
        sys.stderr.write("tools/ ou le scénario diffèrent du commit courant : fixture non écrite.\n")
        return 1
    commit = _git("rev-parse", "HEAD").stdout.strip()
    if not commit.startswith(BASE):
        sys.stderr.write(f"HEAD n'est pas {BASE} : la fixture figée ne se régénère pas ; fixture non écrite.\n")
        return 1
    for dossier in ("tools", "tests"):
        sys.path.insert(0, str(RACINE / dossier))
    from scenario_chercher_liens import jouer

    with tempfile.TemporaryDirectory() as tmp:
        sortie = jouer(Path(tmp))
    fixture = {
        "description": ("Sortie de chercher-liens sans RECO_LIENS_REGLES (tests/scenario_chercher_liens.py), "
                        "écrite par « python tests/fixtures/liens/engendrer_chercher_liens_main.py » "
                        f"sur le code de tools/ au commit {commit} ; plan 2c-2, § 6.1."),
        "commit": commit,
        "sortie": sortie,
    }
    with open(SORTIE, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(fixture, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    sys.stdout.write(f"{SORTIE.relative_to(RACINE).as_posix()} écrit ({len(sortie['fichiers'])} fichiers).\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
