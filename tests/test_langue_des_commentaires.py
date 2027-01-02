"""Aucun commentaire « shortcut: » dans le code de `tools/`, `src/` et `scripts/` (PR-MENAGE-IMPORT, A-9, 25/11/2026).

Les commentaires s'écrivent en français, et la forme du dépôt est « raccourci : » (`tools/rattachement_etat.py`,
`tools/reprise_v1.py`). La forme anglaise a été vue deux fois en revue (PR-IMPORT, T1-15 puis N2) : la règle C-1 en
fait cette garde. Elle ne lit que les fichiers de code suivis par Git (N-9), hors `tools/cache/`.
"""
from __future__ import annotations

import re
import subprocess
from pathlib import Path

RACINE = Path(__file__).resolve().parents[1]
EXTENSIONS = frozenset({".py", ".ts", ".mjs", ".js", ".sh"})
MOTIF = re.compile(rb"(?i)shortcut\s*:")  # T1-F6 : ni la casse ni l'espace avant les deux-points n'échappent


def sites(racine: Path, chemins: list[str]) -> list[str]:
    """Les `chemin:ligne` qui portent le motif, parmi les fichiers de code donnés."""
    return [f"{c}:{n}" for c in chemins if Path(c).suffix in EXTENSIONS and not c.startswith("tools/cache/")
            for n, ligne in enumerate((racine / c).read_bytes().splitlines(), 1) if MOTIF.search(ligne)]


def test_a9_aucun_shortcut_dans_le_code_suivi() -> None:
    suivis = subprocess.run(["git", "ls-files", "-z", "--", "tools", "src", "scripts"], cwd=RACINE, check=True,
                            capture_output=True, text=True, encoding="utf-8").stdout.split("\0")
    trouves = sites(RACINE, [c for c in suivis if c])
    assert trouves == [], ("les commentaires s'écrivent en français (règle de langue) : écrire « raccourci : » "
                           f"au lieu de « shortcut: » dans {trouves}")


def test_a9_la_garde_refuse_un_shortcut_et_ne_lit_que_le_code_hors_du_cache(tmp_path: Path) -> None:
    for chemin in ("tools/a.py", "tools/cache/b.py", "src/c.md", "scripts/d.sh"):
        (tmp_path / chemin).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / chemin).write_bytes(b"x = 1\n# shortcut: une limite\n")
    (tmp_path / "src/e.ts").write_bytes(b"// raccourci : une limite\n")
    (tmp_path / "src/f.ts").write_bytes(b"x\n// Shortcut: une limite\n")  # T1-F6 : la casse
    (tmp_path / "src/g.ts").write_bytes(b"x\n// shortcut : une limite\n")  # T1-F6 : l'espace avant les deux-points
    chemins = ["tools/a.py", "tools/cache/b.py", "src/c.md", "scripts/d.sh", "src/e.ts", "src/f.ts", "src/g.ts"]
    assert sites(tmp_path, chemins) == ["tools/a.py:2", "scripts/d.sh:2", "src/f.ts:2", "src/g.ts:2"]
