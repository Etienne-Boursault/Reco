"""La publication par Git d'un épisode que Git ignore (PR sans données, tranche 11, 1/1/2027).

Le dépôt de la V2 ignore `src/content` : `git status` n'y voit plus rien, et l'épisode passait pour « déjà publié ».
"""
from __future__ import annotations

import shutil

import pytest

from test_publication import (  # noqa: F401 (`depot` : fixture reprise)
    _episode_complet,
    _git,
    _publier,
    depot,
)

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="git absent")


def test_un_episode_ignore_par_git_est_refuse_et_non_dit_deja_publie(depot):  # noqa: F811
    (depot / ".gitignore").write_text("/src/content/\n", encoding="utf-8")
    _git(depot, "add", ".gitignore")
    _git(depot, "commit", "-m", "donnees ignorees")
    _git(depot, "push", "origin", "main")
    _episode_complet(depot)

    resultat = _publier(depot)

    assert not resultat.deja_publie
    assert resultat.refus == ("yt-abc.json est ignoré par Git : les données ne se publient plus par Git, "
                              "poser RECO_PUBLICATION_PAR_GIT=0")
