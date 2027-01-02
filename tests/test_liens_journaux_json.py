"""IMP-T3, côté Python : `tools/liens_journaux_json.py` (PRIMP-D21, plan PR-IMPORT, 24/11/2026).

Une dernière ligne coupée est sautée, toute autre ligne invalide refuse ; seules
les lignes de `--source` sont rendues. La sortie de `SCENARIO` est la fixture
`tests/fixtures/amorcage/journaux.json`, que lit `tests/catalog/etatDesLiens.test.ts`
(F1) : elle se compare en octets (F13) et se réécrit par `RECO_FIXTURES_ECRIRE=1`
(le test échoue toujours dans ce mode).
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

import liens_journaux_json as ljj

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "amorcage" / "journaux.json"
UC = "UCabcdefghijklmnopqrstuv"
CH = f"https://www.youtube.com/channel/{UC}"
AR = "https://www.youtube.com/@Chaine"
TMDB = "https://www.themoviedb.org/movie/1/watch"


def _le(s: int) -> str:
    return f"2026-11-20T10:00:0{s}.000Z"


def _l(porteur: str, qui: str, cle: str, url: str, etat: str, s: int, **plus: str) -> dict[str, str]:
    etape = "reunion" if porteur == "oeuvre" else "chercher-liens"
    return {"etape": etape, "sourceId": "s", porteur: qui, "cle": cle, "url": url, "etat": etat, "le": _le(s), **plus}


#: Les lignes que joue le test TS, dans l'ordre du journal ; la dernière, d'une autre source, est écartée.
SCENARIO = [
    _l("oeuvre", "i2", TMDB, TMDB, "ok", 1, region="FR"),
    _l("oeuvre", "i2", TMDB, TMDB, "non-verifie", 2, region="FR"),
    _l("carte", "ubm-2", TMDB, TMDB, "mort", 3, region="BE"),
    _l("oeuvre", "i1", f"youtube:channel:{UC}", CH, "ok", 4),
    _l("carte", "ubm-1", "youtube:@chaine", AR, "douteux", 5),
    _l("oeuvre", "i1", "https://disparu.example/x", "https://disparu.example/x", "ok", 6),
    {**_l("oeuvre", "i2", TMDB, TMDB, "mort", 7, region="FR"), "sourceId": "autre"},
]


def _journal(tmp_path: Path, corps: bytes) -> Path:
    (tmp_path / "adresses.jsonl").write_bytes(corps)
    return tmp_path


def _octets(lignes: list[dict[str, str]]) -> bytes:
    return b"".join(json.dumps(l, ensure_ascii=False).encode("utf-8") + b"\n" for l in lignes)


def _sortie(capfd: pytest.CaptureFixture[bytes], dossier: Path, source: str = "s") -> tuple[int, bytes, bytes]:
    code = ljj.main(["--dossier", str(dossier), "--source", source])
    out, err = capfd.readouterr()
    return code, out, err


def test_le_scenario_est_la_fixture_lue_par_le_ts(tmp_path: Path, capfdbinary: pytest.CaptureFixture[bytes]) -> None:
    coupee = b'{"etape":"reunion","sourceId":"s","oeu'  # une écriture coupée, sans saut de ligne
    code, out, _ = _sortie(capfdbinary, _journal(tmp_path, _octets(SCENARIO) + coupee))
    assert code == 0
    donnees = json.loads(out)
    assert donnees["sautees"] == 1
    assert donnees["lignes"] == SCENARIO[:-1]  # l'autre source écartée, l'ordre gardé
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE.parent.mkdir(exist_ok=True)
        FIXTURE.write_bytes(out)
        pytest.fail("fixture réécrite : relancer sans la variable")
    assert FIXTURE.read_bytes() == out


def test_une_derniere_ligne_complete_compte_avec_ou_sans_saut(tmp_path: Path, capfdbinary: pytest.CaptureFixture[bytes]) -> None:
    for corps in (_octets(SCENARIO[:2]), _octets(SCENARIO[:2])[:-1]):
        code, out, _ = _sortie(capfdbinary, _journal(tmp_path, corps))
        assert (code, json.loads(out)) == (0, {"lignes": SCENARIO[:2], "sautees": 0})


def test_une_ligne_invalide_au_milieu_refuse_sans_montrer_son_contenu(
        tmp_path: Path, capfdbinary: pytest.CaptureFixture[bytes]) -> None:
    fausse = {**SCENARIO[0], "etat": "secret-bon"}
    code, out, err = _sortie(capfdbinary, _journal(tmp_path, _octets([SCENARIO[0], fausse, SCENARIO[1]])))
    assert (code, out) == (1, b"")
    assert err == "adresses.jsonl, ligne 2 : hors du schéma\n".encode()


def test_une_ligne_invalide_d_une_autre_source_refuse_aussi(
        tmp_path: Path, capfdbinary: pytest.CaptureFixture[bytes]) -> None:
    fausse = {**SCENARIO[-1], "le": "hier"}
    code, _, err = _sortie(capfdbinary, _journal(tmp_path, _octets([fausse, SCENARIO[0]])))
    assert code == 1
    assert b"ligne 1" in err


def test_journal_absent_rien_a_lire_dossier_absent_usage(
        tmp_path: Path, capfdbinary: pytest.CaptureFixture[bytes]) -> None:
    code, out, _ = _sortie(capfdbinary, tmp_path)
    assert (code, json.loads(out)) == (0, {"lignes": [], "sautees": 0})
    code, out, err = _sortie(capfdbinary, tmp_path / "absent")
    assert (code, out) == (2, b"")
    assert err.startswith(b"dossier des journaux absent")
