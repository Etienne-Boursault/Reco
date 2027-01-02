"""BV-4a, revue du dernier tour, constat 3 : les notes locales de l'envoi (`envoi.json`, `resume-envoye.json`) et le passage.

Un site qui a gardé le résumé (200) puis une note locale qui ne s'écrit pas : l'envoi n'est PAS un échec (le site a le résumé). Il rend
5, que `bord-v2.sh` ne compte pas comme un échec et signale à part (`bord-note`). Un verdict qui n'est pas « gardé » garde son propre code.
Table d'états (F10), jouée ligne par ligne ci-dessous (attendus en dur, F6) :

  verdict du site       envoi.json   resume-envoye.json   code
  gardé (200)           écrit        écrit                0
  gardé (200)           non          écrit                5
  gardé (200)           écrit        non                  5
  gardé (200)           non          non                  5
  409                   non          (jamais écrit)       1   le code du verdict, jamais 5
  400                   non          (jamais écrit)       2
  503 de maintenance    non          (jamais écrit)       4

Le « passage » (constat 8) : l'identifiant que le shell donne par `RECO_BORD_PASSAGE` est recopié dans `envoi.json` ; absent ou vide,
la clé n'y est pas. Le site n'est pas joué ici : `_poster` rend la réponse choisie (le site d'essai est dans `test_bord_envoi.py`).
"""
from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

import bord_envoi
import common

MAINTENANT = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
GARDE = (200, b'{"ok":true,"actions":[]}', {})


@pytest.fixture
def repondre(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Callable[[int, bytes], None]:
    for nom, dossier in (("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"), ("ITEMS_DIR", "items"), ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    monkeypatch.setenv("RECO_AUDIENCE_KEY", "cle-d-essai-0042")
    monkeypatch.setenv("RECO_BORD_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("RECO_BORD_ESSAI_HTTP", "1")
    monkeypatch.setenv("RECO_METRICS_DB", str(tmp_path / "absente.sqlite"))
    monkeypatch.delenv("RECO_BORD_DIR", raising=False)
    monkeypatch.delenv("RECO_BORD_PASSAGE", raising=False)
    monkeypatch.setattr("review_render.load_groups", lambda _s: ({}, {}, {}))  # pas le vrai corpus
    monkeypatch.setattr("bord_distant.rafraichir", lambda **_k: None)  # pas d'audience : le résumé part sans titres

    def regler(code: int, corps: bytes) -> None:
        monkeypatch.setattr(bord_envoi, "_poster", lambda *_a: (code, corps, {}))
    regler(*GARDE[:2])
    return regler


def ecritures_qui_echouent(monkeypatch: pytest.MonkeyPatch, *noms: str) -> None:
    reel = common.atomic_write_text

    def disque_plein(chemin: Any, *args: Any, **kw: Any) -> Any:
        if Path(chemin).name in noms:
            raise OSError("plein")
        return reel(chemin, *args, **kw)
    monkeypatch.setattr(common, "atomic_write_text", disque_plein)


def lancer() -> int:
    return bord_envoi.envoyer(maintenant=MAINTENANT)


def dossier(tmp_path: Path) -> Path:
    return tmp_path / "output" / "bord"


@pytest.mark.parametrize("ratees", [("envoi.json",), ("resume-envoye.json",), ("envoi.json", "resume-envoye.json")],
                         ids=["envoi-json", "resume-envoye-json", "les-deux"])
def test_un_resume_garde_dont_une_note_locale_ne_s_ecrit_pas_rend_5_et_non_1(
        repondre: Callable[[int, bytes], None], tmp_path: Path, monkeypatch: pytest.MonkeyPatch, ratees: tuple[str, ...]) -> None:
    ecritures_qui_echouent(monkeypatch, *ratees)
    assert lancer() == 5
    for nom in ("envoi.json", "resume-envoye.json"):  # ce qui peut s'écrire s'écrit : une note qui échoue n'en emporte pas une autre
        assert (dossier(tmp_path) / nom).exists() == (nom not in ratees), nom


def test_un_resume_garde_et_note_rend_toujours_0(repondre: Callable[[int, bytes], None], tmp_path: Path) -> None:
    assert lancer() == 0
    assert (dossier(tmp_path) / "envoi.json").exists() and (dossier(tmp_path) / "resume-envoye.json").exists()


@pytest.mark.parametrize(("code_http", "attendu"), [(409, 1), (400, 2), (503, 4)], ids=["409", "400", "503-maintenance"])
def test_un_verdict_qui_n_est_pas_garde_garde_son_code_meme_si_envoi_json_ne_s_ecrit_pas(
        repondre: Callable[[int, bytes], None], tmp_path: Path, monkeypatch: pytest.MonkeyPatch, code_http: int, attendu: int) -> None:
    repondre(code_http, b"")
    ecritures_qui_echouent(monkeypatch, "envoi.json")
    assert lancer() == attendu
    assert not (dossier(tmp_path) / "resume-envoye.json").exists()


def test_le_passage_donne_par_le_shell_est_recopie_dans_envoi_json(
        repondre: Callable[[int, bytes], None], tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RECO_BORD_PASSAGE", "bord-4242-1796731500")
    assert lancer() == 0
    note = json.loads((dossier(tmp_path) / "envoi.json").read_text(encoding="utf-8"))
    assert note == {"etat": "ok", "quand": "2026-12-08T12:00:00+00:00", "raison": None, "passage": "bord-4242-1796731500"}


@pytest.mark.parametrize("valeur", [None, ""], ids=["absent", "vide"])
def test_sans_passage_envoi_json_n_a_pas_la_cle(
        repondre: Callable[[int, bytes], None], tmp_path: Path, monkeypatch: pytest.MonkeyPatch, valeur: str | None) -> None:
    if valeur is not None:
        monkeypatch.setenv("RECO_BORD_PASSAGE", valeur)
    assert lancer() == 0
    assert "passage" not in json.loads((dossier(tmp_path) / "envoi.json").read_text(encoding="utf-8"))
