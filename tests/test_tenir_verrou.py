"""`tools/tenir_verrou.py` (plan PR-IMPORT, § 4.1) : les deux pannes que la revue du tour 1 a nommées (T1-8),
et `occupe` ou `erreur` jamais vus vides par `guetter` (PR-MENAGE-IMPORT, A-1, 25/11)."""
from __future__ import annotations

import contextlib
import importlib
import os
import sys
import threading
from pathlib import Path

import pytest

import review_lock


def test_t1_8_un_import_de_review_lock_en_panne_est_dit_dans_erreur(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "review_lock", None)  # `import review_lock` lève `ImportError`
    monkeypatch.delitem(sys.modules, "tenir_verrou", raising=False)
    import tenir_verrou
    assert tenir_verrou.main([str(tmp_path)]) == 2
    assert "ModuleNotFoundError" in (tmp_path / "erreur").read_text(encoding="utf-8")
    monkeypatch.delitem(sys.modules, "tenir_verrou", raising=False)


def _renommages(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str, str, bool]]:
    """Espionne `os.replace` : le nom du temporaire, celui du fichier vu par `guetter`, le texte posé, et si ce fichier
    existait déjà au moment du renommage (il ne doit pas : sinon `guetter` a pu le voir avant son texte)."""
    vus: list[tuple[str, str, str, bool]] = []
    vrai_replace = os.replace

    def replace(src: str | Path, dst: str | Path) -> None:
        vus.append((Path(src).name, Path(dst).name, Path(src).read_text(encoding="utf-8"), Path(dst).exists()))
        vrai_replace(src, dst)

    monkeypatch.setattr(os, "replace", replace)
    return vus


def test_a1_occupe_est_ecrit_a_cote_puis_renomme(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def verrou():
        raise review_lock.LockBusy("tenu par le pid 42")

    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", verrou)
    vus = _renommages(monkeypatch)
    tenir_verrou = importlib.import_module("tenir_verrou")
    assert tenir_verrou.main([str(tmp_path)]) == 4
    assert vus == [(".occupe.tmp", "occupe", "tenu par le pid 42", False)]
    assert sorted(p.name for p in tmp_path.iterdir()) == ["occupe"]


def test_a1_erreur_est_ecrite_a_cote_puis_renommee(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def verrou():
        raise OSError("disque plein")

    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", verrou)
    vus = _renommages(monkeypatch)
    tenir_verrou = importlib.import_module("tenir_verrou")
    assert tenir_verrou.main([str(tmp_path)]) == 2
    assert vus == [(".erreur.tmp", "erreur", "OSError : disque plein", False)]
    assert sorted(p.name for p in tmp_path.iterdir()) == ["erreur"]


def test_t1_8_une_lecture_d_entree_qui_leve_rend_quand_meme_le_verrou(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    @contextlib.contextmanager
    def verrou():
        yield

    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", verrou)
    vrai_read = os.read

    def lecture(fd: int, n: int) -> bytes:  # N2-8 : seule l'entrée standard casse, le reste du processus lit comme avant
        if fd == 0:
            raise OSError("entrée cassée")
        return vrai_read(fd, n)

    monkeypatch.setattr(os, "read", lecture)
    levees: list[BaseException] = []  # l'exception du fil lecteur est attendue : elle est relevée ici, pas laissée à pytest
    monkeypatch.setattr(threading, "excepthook", lambda a: levees.append(a.exc_value))
    tenir_verrou = importlib.import_module("tenir_verrou")
    sortie: list[int] = []
    avant = set(threading.enumerate())
    fil = threading.Thread(target=lambda: sortie.append(tenir_verrou.main([str(tmp_path)])), daemon=True)
    fil.start()
    fil.join(10)
    for ne in set(threading.enumerate()) - avant:  # A-8 (F15) : le fil lecteur aussi, sinon `levees` est lu avant son crochet
        ne.join(10)
    assert sortie == [0] and (tmp_path / "rendu").exists() and [str(e) for e in levees] == ["entrée cassée"]  # sans `finally`, l'appelant « tué » laisse le fils tenir le verrou
