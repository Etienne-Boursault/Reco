"""`publication.Git.suivis` : les fiches déjà suivies par Git, en une requête (C7, plan 2c-3, § 6.2, 2c-3b).

Le vrai git, sur un dépôt temporaire, comme les autres tests de `Git`.
"""
from __future__ import annotations

import shutil
import subprocess

import pytest

import publication

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="git absent")


@pytest.fixture
def depot(tmp_path, monkeypatch):
    monkeypatch.setenv("GIT_CEILING_DIRECTORIES", str(tmp_path.parent))
    racine = tmp_path / "depot"
    (racine / "items").mkdir(parents=True)
    git = lambda *a: subprocess.run(["git", "-C", str(racine), *a], check=True, capture_output=True)
    git("init", "-q")
    git("config", "user.email", "t@t")
    git("config", "user.name", "t")
    (racine / "items" / "suivie.json").write_text("{}", encoding="utf-8")
    git("add", "-A")
    git("commit", "-q", "-m", "une fiche")
    (racine / "items" / "neuve.json").write_text("{}", encoding="utf-8")
    return racine


def test_c7_suivis_rend_les_seuls_chemins_que_git_suit(depot):
    suivie, neuve, absente = (depot / "items" / n for n in ("suivie.json", "neuve.json", "absente.json"))
    assert publication.Git(depot).suivis([suivie, neuve, absente]) == {suivie}
    assert publication.Git(depot).suivis([]) == set()


def test_c7_un_chemin_hors_du_depot_leve_avant_tout_appel(depot, tmp_path, monkeypatch):
    appels = []
    monkeypatch.setattr(publication.Git, "_git", lambda self, *a, **k: appels.append(a) or "")
    with pytest.raises(publication.ErreurGit, match="hors du dépôt"):
        publication.Git(depot).suivis([depot / "items" / "suivie.json", tmp_path / "ailleurs.json"])
    assert appels == []


def test_c7_une_erreur_de_git_leve_erreur_git(tmp_path, monkeypatch):
    monkeypatch.setenv("GIT_CEILING_DIRECTORIES", str(tmp_path.parent))
    (tmp_path / "items").mkdir()
    with pytest.raises(publication.ErreurGit):
        publication.Git(tmp_path).suivis([tmp_path / "items" / "x.json"])
