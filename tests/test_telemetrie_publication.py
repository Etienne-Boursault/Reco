"""La télémétrie du publieur versée dans la base (plan PR-07v § 7.6, TELEM-1 ; PR07v-D25, D166 ; `04` § 4).

F1 : la fixture `tests/fixtures/publieur/telemetrie.jsonl`, écrite à la main, est celle dont le TypeScript écrit
les octets (`tests/publieur/telemetrie.test.ts`) ; Python la verse ici, aux trois étapes. Une ligne hors schéma
est refusée et journalisée, les autres versées ; le versement rejoué n'écrit rien deux fois.
"""
from __future__ import annotations

import json
import logging
import shutil
import sqlite3
from pathlib import Path

import pytest

import metrics_report
from telemetry.publication import _jugee, verser
from telemetry.store import Store

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "publieur" / "telemetrie.jsonl"
# La table de cas que lit aussi tests/publieur/telemetrie.test.ts (R-3, F1, F2) : lignes acceptées et refusées.
CAS = json.loads((Path(__file__).resolve().parent / "fixtures" / "publieur" / "telemetrie-cas.json").read_text(encoding="utf-8"))
REFUSEES = [c["ligne"] for c in CAS if not c["acceptee"]]
LIGNE = {"debut": "2026-11-19T12:00:00.000Z", "dureeMs": 1500, "etape": "build_publication",
         "fin": "2026-11-19T12:00:01.500Z", "issue": "fait", "numero": None, "source": "un", "v": 1}


def _lignes(base: Path, sql: str) -> list[dict]:
    conn = sqlite3.connect(base)
    conn.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in conn.execute(sql).fetchall()]
    finally:
        conn.close()


def _verser(chemin: Path, base: Path) -> dict[str, int]:
    store = Store(base)
    try:
        return verser(chemin, store)
    finally:
        store.close()


def _canonique(ligne: dict) -> str:
    return json.dumps(ligne, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def test_telem_1_f1_la_fixture_du_typescript_est_versee_aux_trois_etapes(tmp_path: Path) -> None:
    base = tmp_path / "metrics.sqlite"
    assert _verser(FIXTURE, base) == {"versees": 3, "deja": 0, "refusees": 0}
    tentatives = _lignes(base, "SELECT stage, source_id, status, error_code, started_at, ended_at, elapsed_ms, "
                               "measurements_json, workflow_run_id = id AS du_run FROM stage_attempts ORDER BY started_at")
    assert tentatives == [
        {"stage": "build_publication", "source_id": "un", "status": "succeeded", "error_code": None,
         "started_at": "2026-11-19T12:00:00.000+00:00", "ended_at": "2026-11-19T12:00:01.500+00:00",
         "elapsed_ms": 1500, "measurements_json": "{}", "du_run": 1},
        {"stage": "envoi_publication", "source_id": "un", "status": "failed", "error_code": "refus",
         "started_at": "2026-11-19T12:10:00.000+00:00", "ended_at": "2026-11-19T12:10:02.000+00:00",
         "elapsed_ms": 2000, "measurements_json": '{"numero": {"value": 41}}', "du_run": 1},
        {"stage": "verification_publication", "source_id": "un", "status": "failed", "error_code": "erreur",
         "started_at": "2026-11-19T12:20:00.000+00:00", "ended_at": "2026-11-19T12:20:00.250+00:00",
         "elapsed_ms": 250, "measurements_json": '{"numero": {"value": 41}}', "du_run": 1},
    ]
    runs = _lignes(base, "SELECT command, trigger, status, elapsed_ms FROM workflow_runs ORDER BY started_at")
    assert runs == [{"command": "publieur:build_publication", "trigger": "cli", "status": "succeeded", "elapsed_ms": 1500},
                    {"command": "publieur:envoi_publication", "trigger": "cli", "status": "failed", "elapsed_ms": 2000},
                    {"command": "publieur:verification_publication", "trigger": "cli", "status": "failed",
                     "elapsed_ms": 250}]


def test_telem_1_le_versement_rejoue_n_ecrit_rien_deux_fois_et_verse_les_lignes_nouvelles(tmp_path: Path) -> None:
    chemin, base = tmp_path / "telemetrie.jsonl", tmp_path / "metrics.sqlite"
    shutil.copyfile(FIXTURE, chemin)
    _verser(chemin, base)
    assert _verser(chemin, base) == {"versees": 0, "deja": 3, "refusees": 0}
    with chemin.open("a", encoding="utf-8", newline="\n") as f:
        f.write(_canonique({**LIGNE, "debut": "2026-11-19T13:00:00.000Z", "fin": "2026-11-19T13:00:01.500Z"}) + "\n")
    assert _verser(chemin, base) == {"versees": 1, "deja": 3, "refusees": 0}
    assert [len(_lignes(base, sql)) for sql in ("SELECT id FROM workflow_runs", "SELECT id FROM stage_attempts")] == [4, 4]


def test_telem_1_r_3_la_table_de_cas_commune_est_jugee_comme_le_schema_typescript() -> None:
    assert len(CAS) > 25
    for cas in CAS:
        try:
            _jugee(cas["ligne"])
            acceptee = True
        except ValueError:
            acceptee = False
        assert (cas["cas"], acceptee) == (cas["cas"], cas["acceptee"])


def test_telem_1_un_run_verse_sans_sa_tentative_la_recoit_au_versement_suivant(tmp_path: Path) -> None:
    chemin, base = tmp_path / "telemetrie.jsonl", tmp_path / "metrics.sqlite"
    chemin.write_text(_canonique(LIGNE) + "\n", encoding="utf-8", newline="\n")
    _verser(chemin, base)
    conn = sqlite3.connect(base)
    conn.execute("DELETE FROM stage_attempts")
    conn.commit()
    conn.close()
    assert _verser(chemin, base) == {"versees": 1, "deja": 0, "refusees": 0}
    assert len(_lignes(base, "SELECT id FROM stage_attempts")) == 1


@pytest.mark.parametrize("ligne", REFUSEES, ids=[c["cas"] for c in CAS if not c["acceptee"]])
def test_telem_1_une_ligne_hors_schema_est_refusee_et_journalisee_les_autres_versees(
        tmp_path: Path, caplog: pytest.LogCaptureFixture, ligne: object) -> None:
    chemin, base = tmp_path / "telemetrie.jsonl", tmp_path / "metrics.sqlite"
    autre = {**LIGNE, "debut": "2026-11-19T13:00:00.000Z", "fin": "2026-11-19T13:00:01.500Z"}
    chemin.write_text(f"{_canonique(ligne)}\n{_canonique(autre)}\n", encoding="utf-8", newline="\n")
    with caplog.at_level(logging.ERROR, logger="reco.telemetry"):
        assert _verser(chemin, base) == {"versees": 1, "deja": 0, "refusees": 1}
    assert caplog.messages == [("Télémétrie du publieur : telemetrie.jsonl, ligne 1 illisible ou hors de son schéma, "
                                "refusée.")]
    assert [r["started_at"] for r in _lignes(base, "SELECT started_at FROM stage_attempts")] == [
        "2026-11-19T13:00:00.000+00:00"]


def test_telem_1_ni_json_ni_utf8_refusees_une_derniere_ligne_sans_lf_pas_lue_un_fichier_absent_rien(
        tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    chemin, base = tmp_path / "telemetrie.jsonl", tmp_path / "metrics.sqlite"
    chemin.write_bytes(b"{pas du json\n\xff\xfe\n" + _canonique(LIGNE).encode())
    with caplog.at_level(logging.ERROR, logger="reco.telemetry"):
        assert _verser(chemin, base) == {"versees": 0, "deja": 0, "refusees": 2}
    assert [m.split(", ligne ")[1].split(" ")[0] for m in caplog.messages] == ["1", "2"]
    assert _verser(tmp_path / "absent.jsonl", base) == {"versees": 0, "deja": 0, "refusees": 0}


def test_telem_1_metrics_report_verser_publication(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    dossier, base = tmp_path / "publication", tmp_path / "metrics.sqlite"
    dossier.mkdir()
    shutil.copyfile(FIXTURE, dossier / "telemetrie.jsonl")
    assert metrics_report.main(["verser-publication", "--publication", str(dossier), "--db", str(base)]) == 0
    assert json.loads(capsys.readouterr().out) == {"versees": 3, "deja": 0, "refusees": 0}
    with pytest.raises(SystemExit):
        metrics_report.main(["verser-publication", "--db", str(base)])


def test_telem_1_r_12_un_dossier_absent_est_une_faute_d_usage_un_fichier_absent_rien_a_verser(
        tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    base = tmp_path / "metrics.sqlite"
    with pytest.raises(SystemExit) as sortie:
        metrics_report.main(["verser-publication", "--publication", str(tmp_path / "publicaton"), "--db", str(base)])
    assert sortie.value.code == 2
    assert "dossier introuvable" in capsys.readouterr().err
    (tmp_path / "publication").mkdir()
    assert metrics_report.main(["verser-publication", "--publication", str(tmp_path / "publication"), "--db", str(base)]) == 0
    assert json.loads(capsys.readouterr().out) == {"versees": 0, "deja": 0, "refusees": 0}
