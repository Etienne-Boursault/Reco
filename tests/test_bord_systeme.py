"""Le bloc `systeme` du résumé du `/bord` : `tools/bord_systeme.py` (BV-4a, T8, plan § 2, R-5, R-10, R-15).

La base de télémétrie a son vrai schéma (`telemetry.store.Store`) ; l'environnement est un dictionnaire passé à la
fonction ; l'horloge est injectée (F15). La forme du bloc est comparée aux clés de `tests/fixtures/bord/resume-exemple.json`
(écrit par le site) et les montants au motif du site ; T9 passera le bloc à `validerResume`.
"""
from __future__ import annotations

import json
import logging
import re
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from bord_systeme import GITHUB_INCONNU, lire_systeme
from telemetry.store import Store

SOURCE = "un-bon-moment"
RACINE = Path(__file__).resolve().parent
EXEMPLE = json.loads((RACINE / "fixtures" / "bord" / "resume-exemple.json").read_text(encoding="utf-8"))["systeme"]
MAINTENANT = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
JOUR = timedelta(days=1)
MONTANT = re.compile(r"\d{1,9}(\.\d{1,6})?")  # `fenetreCouts.connu[].montant` du site


def base(tmp: Path, appels: list[tuple[str | None, str | None, timedelta, str]] = (), extractions: list[tuple[str, str, str]] = (),
         source: str = SOURCE) -> Path:
    """La vraie base : `appels` = (coût, devise, il y a, modèle) ; `extractions` = (statut, modèle, fin)."""
    chemin = tmp / "telemetry.sqlite"
    Store(chemin).close()
    conn = sqlite3.connect(chemin)
    conn.execute("INSERT INTO stage_attempts (id, workflow_run_id, source_id, stage, intent, status, started_at) "
                 "VALUES ('t0', 'r', ?, 'extract', 'normal', 'succeeded', '2026-12-01T00:00:00.000+00:00')", (source,))
    for i, (cout, devise, il_y_a, modele) in enumerate(appels):
        conn.execute("INSERT INTO llm_calls (id, stage_attempt_id, provider, model, transport, status, usage_source, cost_decimal,"
                     " cost_currency, recorded_at) VALUES (?, 't0', 'p', ?, 'sync', 'succeeded', 'provider', ?, ?, ?)",
                     (f"c{i}", modele, cout, devise, (MAINTENANT - il_y_a).isoformat(timespec="milliseconds")))
    for i, (statut, modele, fin) in enumerate(extractions):
        conn.execute("INSERT INTO stage_attempts (id, workflow_run_id, source_id, stage, intent, status, started_at, ended_at, model)"
                     " VALUES (?, 'r', ?, 'extract', 'normal', ?, '2026-12-01T00:00:00.000+00:00', ?, ?)",
                     (f"e{i}", source, statut, fin, modele))
    conn.commit()
    conn.close()
    return chemin


def lire(db: Path | None, env: dict[str, str] | None = None) -> dict[str, Any]:
    return lire_systeme(SOURCE, maintenant=MAINTENANT, db_path=db, env=env or {})


# --- La forme -------------------------------------------------------------------------------------------------------

def test_la_forme_du_bloc_est_celle_du_temoin_du_site(tmp_path: Path) -> None:
    bloc = lire(base(tmp_path, [("1", "USD", JOUR, "m")], [("succeeded", "mod", "2026-12-03T06:40:00+00:00")]))
    assert set(bloc) == set(EXEMPLE)
    assert set(bloc["github"]) == set(EXEMPLE["github"])
    assert set(bloc["couts"]) == set(EXEMPLE["couts"])
    assert set(bloc["couts"]["semaine"]) == set(EXEMPLE["couts"]["semaine"])
    assert set(bloc["couts"]["semaine"]["connu"][0]) == set(EXEMPLE["couts"]["semaine"]["connu"][0])
    assert set(bloc["modeles"]) == set(EXEMPLE["modeles"])
    assert set(bloc["modeles"]["extraction"]) == set(EXEMPLE["modeles"]["extraction"])
    assert set(bloc["modeles"]["secours"]) == set(EXEMPLE["modeles"]["secours"])


def test_github_est_la_constante_inconnue_du_plan(tmp_path: Path) -> None:
    attendu = {"etat": "inconnu", "lu": None, "ci": None, "deploiement": None}
    db = base(tmp_path)
    assert lire(db)["github"] == attendu == GITHUB_INCONNU
    lire(db)["github"]["etat"] = "ok"  # un appelant qui modifie sa copie ne change pas la suivante
    assert lire(db)["github"] == attendu


# --- Les coûts ---------------------------------------------------------------------------------------------------------

def test_les_couts_se_separent_en_semaine_en_cours_et_semaine_precedente(tmp_path: Path) -> None:
    db = base(tmp_path, [("1.5", "USD", 2 * JOUR, "m"), ("0.25", "USD", 6 * JOUR, "m"), ("4", "USD", 8 * JOUR, "m"),
                         ("9", "USD", 15 * JOUR, "m")])
    couts = lire(db)["couts"]
    assert couts["semaine"] == {"appels": 2, "connu": [{"devise": "USD", "montant": "1.750000"}], "inconnus": 0}
    assert couts["precedente"] == {"appels": 1, "connu": [{"devise": "USD", "montant": "4.000000"}], "inconnus": 0}


def test_les_fenetres_se_coupent_a_sept_et_quatorze_jours_pile(tmp_path: Path) -> None:
    db = base(tmp_path, [("1", "USD", 7 * JOUR, "m"), ("2", "USD", 14 * JOUR, "m"), ("4", "USD", 14 * JOUR + timedelta(seconds=1), "m")])
    couts = lire(db)["couts"]
    assert [c["montant"] for c in couts["semaine"]["connu"]] == ["1.000000"]
    assert [c["montant"] for c in couts["precedente"]["connu"]] == ["2.000000"]  # au-delà de 14 jours : plus lu


def test_un_montant_est_un_texte_decimal_jamais_un_flottant(tmp_path: Path) -> None:
    # 0.1 + 0.2 en flottant vaut 0.30000000000000004 : le site (`\d{1,9}(\.\d{1,6})?`) refuserait tout le résumé.
    db = base(tmp_path, [("0.1", "USD", JOUR, "m"), ("0.2", "USD", JOUR, "m")])
    montant = lire(db)["couts"]["semaine"]["connu"][0]["montant"]
    assert montant == "0.300000" and MONTANT.fullmatch(montant)


def test_une_semaine_sans_appel_est_mesuree_a_zero_appel_sans_cout_invente(tmp_path: Path) -> None:
    assert lire(base(tmp_path))["couts"]["semaine"] == {"appels": 0, "connu": None, "inconnus": 0}


def test_des_appels_sans_cout_ou_sans_devise_ne_font_jamais_zero_dollar(tmp_path: Path) -> None:
    db = base(tmp_path, [(None, None, JOUR, "m"), ("3", None, JOUR, "m"), ("1", "USD", JOUR, "m")])
    assert lire(db)["couts"]["semaine"] == {"appels": 3, "connu": [{"devise": "USD", "montant": "1.000000"}], "inconnus": 2}


def test_les_devises_se_rangent_par_ordre_alphabetique(tmp_path: Path) -> None:
    db = base(tmp_path, [("1", "USD", JOUR, "m"), ("2", "EUR", JOUR, "m")])
    assert [c["devise"] for c in lire(db)["couts"]["semaine"]["connu"]] == ["EUR", "USD"]


def test_les_couts_d_une_autre_source_ne_comptent_pas(tmp_path: Path) -> None:
    assert lire(base(tmp_path, [("5", "USD", JOUR, "m")], source="autre"))["couts"]["semaine"]["appels"] == 0


def test_une_fenetre_aux_montants_que_le_site_refuserait_est_inconnue_et_l_autre_reste_lue(
        tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    db = base(tmp_path, [("1234567890", "USD", JOUR, "m"), ("2", "USD", 9 * JOUR, "m")])
    with caplog.at_level(logging.WARNING, logger="reco.bord_systeme"):
        couts = lire(db)["couts"]
    assert couts["semaine"] is None
    assert couts["precedente"]["connu"] == [{"devise": "USD", "montant": "2.000000"}]
    assert any("semaine" in r.getMessage() for r in caplog.records)


def test_plus_de_cinq_devises_la_fenetre_est_inconnue_et_non_tronquee(tmp_path: Path) -> None:
    db = base(tmp_path, [("1", d, JOUR, "m") for d in ("AAA", "BBB", "CCC", "DDD", "EEE", "FFF")])
    assert lire(db)["couts"]["semaine"] is None


def test_une_devise_de_forme_inattendue_rend_la_fenetre_inconnue(tmp_path: Path) -> None:
    assert lire(base(tmp_path, [("1", "usd", JOUR, "m")]))["couts"]["semaine"] is None


def test_un_cout_mal_forme_rend_sa_fenetre_inconnue_et_laisse_les_modeles(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    db = base(tmp_path, [("pas un nombre", "USD", JOUR, "m")], [("succeeded", "mod", "2026-12-03T06:40:00+00:00")])
    with caplog.at_level(logging.WARNING, logger="reco.bord_systeme"):
        bloc = lire(db)
    assert bloc["couts"]["semaine"] is None and bloc["couts"]["precedente"]["appels"] == 0
    assert bloc["modeles"]["extraction"]["nom"] == "mod"
    assert caplog.records


def test_sans_base_les_couts_sont_inconnus_et_les_modeles_se_lisent(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING, logger="reco.bord_systeme"):
        bloc = lire(tmp_path / "absente.sqlite", {"RECO_MODELE_EXTRACTION": "modele-env"})
    assert bloc["couts"] == {"semaine": None, "precedente": None}
    assert bloc["modeles"]["extraction"] == {"nom": "modele-env", "source": "env", "date": None}
    assert not (tmp_path / "absente.sqlite").exists()  # la lecture ne crée jamais la base
    assert any("absente" in r.getMessage() for r in caplog.records)


def test_une_base_illisible_est_inconnue_et_non_vide(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    (tmp_path / "base.sqlite").write_bytes(b"pas une base sqlite" * 100)
    with caplog.at_level(logging.WARNING, logger="reco.bord_systeme"):
        bloc = lire(tmp_path / "base.sqlite", {"RECO_MODELE_EXTRACTION": "modele-env"})
    assert bloc["couts"] == {"semaine": None, "precedente": None}
    assert bloc["modeles"]["extraction"]["source"] == "env"  # l'autre champ reste lu
    assert caplog.records


def test_une_base_sans_les_tables_est_inconnue(tmp_path: Path) -> None:
    sqlite3.connect(tmp_path / "vide.sqlite").close()
    assert lire(tmp_path / "vide.sqlite")["couts"] == {"semaine": None, "precedente": None}


# --- Les modèles -------------------------------------------------------------------------------------------------------

def test_le_modele_d_extraction_est_celui_de_la_derniere_extraction_reussie(tmp_path: Path) -> None:
    db = base(tmp_path, extractions=[("succeeded", "ancien", "2026-11-20T10:00:00+00:00"),
                                     ("succeeded", "recent", "2026-11-27T10:00:00+00:00"),
                                     ("failed", "echec", "2026-11-28T10:00:00+00:00")])
    assert lire(db)["modeles"]["extraction"] == {"nom": "recent", "source": "mesure", "date": "2026-11-27T10:00:00+00:00"}


def test_sans_extraction_mesuree_le_modele_vient_de_l_environnement(tmp_path: Path) -> None:
    db = base(tmp_path, extractions=[("succeeded", "", "2026-11-27T10:00:00+00:00")])
    assert lire(db, {"RECO_MODELE_EXTRACTION": "claude-test-1"})["modeles"]["extraction"] == {
        "nom": "claude-test-1", "source": "env", "date": None}


def test_le_modele_de_secours_vient_de_l_environnement_et_aucun_se_dit_sans_nom(tmp_path: Path) -> None:
    db = base(tmp_path)
    assert lire(db, {"RECO_MODELE_SECOURS": "claude-secours-2"})["modeles"]["secours"] == {"nom": "claude-secours-2"}
    assert lire(db, {"RECO_MODELE_SECOURS": "aucun"})["modeles"]["secours"] == {"nom": None}


def test_un_nom_de_modele_qui_ressemble_a_de_l_infrastructure_est_ecarte_et_un_long_est_coupe(tmp_path: Path) -> None:
    db = base(tmp_path)
    modeles = lire(db, {"RECO_MODELE_EXTRACTION": "m" * 300 + "x", "RECO_MODELE_SECOURS": "secours@10.0.0.1"})["modeles"]
    assert modeles["extraction"]["nom"] == "m" * 100
    assert modeles["secours"]["nom"] is None


def test_le_nom_mesure_est_filtre_aussi_et_une_date_sans_fuseau_est_nulle(tmp_path: Path) -> None:
    db = base(tmp_path, extractions=[("succeeded", "/home/x/modele", "2026-11-27T10:00:00")])
    assert lire(db)["modeles"]["extraction"] == {"nom": None, "source": "mesure", "date": None}
