"""Tests cross-stack Python ↔ Zod (Astro) sur les configs sources.

Stratégie pragmatique (issue #2) : on ne génère pas un JSON Schema unique
(overkill pour 1-2 sources). On vérifie à la place que **chaque** fichier
de source est chargeable côté Python sans warning ni erreur — preuve qu'il
n'y a pas de drift Astro→Python. Ici, les sources du corpus d'exemple ; les
vraies, dans `tests/donnees-reelles/test_sources.py` (PR-SANS-DONNEES).

La vérification Zod côté Node est laissée à `npm run build` (CI), qui
échoue déjà si une config sort du schéma.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest
from tools.config.schema import SourceConfig

_SOURCES_DIR = Path(__file__).resolve().parent / "fixtures" / "corpus-exemple" / "sources"


def fichiers_des_sources(dossier: Path) -> list[Path]:
    return sorted(p for p in dossier.glob("*.json") if not p.name.startswith("_"))


def verifier_source(path: Path, caplog) -> None:
    """Charge un fichier de source via `SourceConfig.from_dict`.

    Échoue si :
      - le JSON est cassé / le schéma Python refuse la valeur ;
      - un champ du JSON est inconnu de Python (= drift Astro→Python).
    """
    payload = json.loads(path.read_text(encoding="utf-8"))
    with caplog.at_level(logging.WARNING, logger="reco.config"):
        cfg = SourceConfig.from_dict(payload, expected_id=path.stem)
    assert isinstance(cfg, SourceConfig)
    # Aucun warning "Champ inconnu" — sinon c'est un signal de drift.
    unknown = [
        r for r in caplog.records
        if "inconnu" in r.message.lower()
    ]
    assert not unknown, (
        f"Drift détecté dans {path.name} : "
        f"{[r.message for r in unknown]}"
    )


@pytest.mark.parametrize("path", fichiers_des_sources(_SOURCES_DIR), ids=lambda p: p.stem)
def test_each_source_json_loads_without_unknown_field_warning(path: Path, caplog):
    verifier_source(path, caplog)


def test_les_sources_d_exemple_sont_bien_la():
    """Sinon le test paramétré ci-dessus passerait sur zéro fichier."""
    assert [p.stem for p in fichiers_des_sources(_SOURCES_DIR)] == ["veillees-du-phare"]
