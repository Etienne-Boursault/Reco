"""La racine des vraies données pour les tests Python de `tests/donnees-reelles/`.

Elles sortent de Git (PR sans données, tranche 6b) : leur dossier se lit dans
`RECO_DONNEES_REELLES`, et son absence est un échec, jamais un saut. Le jumeau
TypeScript est `tests/donnees-reelles/racine.ts`.
"""
from __future__ import annotations

import os
from pathlib import Path


def racine_reelle() -> Path:
    """Le dossier qui contient `src/content`, `public/vignettes` et `tools/data`."""
    donne = os.environ.get("RECO_DONNEES_REELLES", "")
    if not donne or not (Path(donne) / "src" / "content").is_dir():
        raise RuntimeError(
            f"RECO_DONNEES_REELLES doit désigner un dossier qui contient src/content (reçu : « {donne} »).")
    return Path(donne).resolve()


def contenu_reel() -> Path:
    return racine_reelle() / "src" / "content"
