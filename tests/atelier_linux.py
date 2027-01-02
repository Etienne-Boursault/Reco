"""Les tests de PR-ATELIER qui demandent Linux (vrai `flock`) : saut ailleurs, échec sous exigence (plan du 25/11/2026, § 5).

Sous Windows, ces tests sautent. `scripts/avant-fusion.sh` pose `RECO_ATELIER_LINUX_EXIGE=1` quand il tourne sous Linux,
sur le modèle de `RECO_BDD_TEST_EXIGEE` : là, un saut cacherait un trou, il devient un échec (remarque 13 de la passe 1).
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

import pytest


def exiger_linux(*outils: str, dossiers: tuple[Path, ...] = ()) -> None:
    """Saute le test hors de Linux, sans l'un des `outils` ou sans l'un des `dossiers` (par exemple `node_modules/astro`,
    revue 1, T1-1 : l'avant-fusion lance pytest avant `npm ci`) ; sous `RECO_ATELIER_LINUX_EXIGE=1`, échoue à la place."""
    manquants = [o for o in outils if shutil.which(o) is None]
    absents = [str(d) for d in dossiers if not d.is_dir()]
    if not sys.platform.startswith("linux"):
        raison = f"Linux demandé, ici {sys.platform}"
    elif manquants:
        raison = f"outils absents : {', '.join(manquants)}"
    elif absents:
        raison = f"dossiers absents : {', '.join(absents)}"
    else:
        return
    _sauter_ou_echouer(raison)


def sans_root() -> None:
    """Revue 1, T1-8 : un cas de fichier en 0444 ou 0000 demande un compte ordinaire (root lit tout) ; saut, ou échec
    sous `RECO_ATELIER_LINUX_EXIGE=1`, avant-fusion comprise : elle tourne sous un compte ordinaire, et un saut y cacherait
    le trou (revue 2 : l'ancien texte la disait en root)."""
    if os.geteuid() == 0:
        _sauter_ou_echouer("root lit et écrit un fichier en 0444 ou 0000 : ce cas demande un compte ordinaire")


def _sauter_ou_echouer(raison: str) -> None:
    if os.environ.get("RECO_ATELIER_LINUX_EXIGE") == "1":
        pytest.fail(f"{raison}, et RECO_ATELIER_LINUX_EXIGE=1 interdit le saut")
    pytest.skip(raison)
