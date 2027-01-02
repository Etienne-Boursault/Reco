"""Le lanceur du tour pour les graphies (`graphies_tour.main`, R6, revue, tour 1, RV1-2 ; tour 2, RV2-1 à RV2-3).

`graphies.main` rend 1 pour un échec compté, que le tour note et continue : le lanceur le rend en 3, un code à lui. Une exception non
captée ferait aussi 1 sous Python (et un `docker compose run` qui ne démarre pas aussi) : le lanceur la rend en 2, une panne, et le tour
ne prend plus jamais un 1 pour une note.
"""
from __future__ import annotations

import logging
import sys

import pytest

import graphies
import graphies_tour
from garde_ecriture import EcritureRefusee


def test_le_lanceur_rend_2_sur_une_ecriture_refusee_et_journalise_la_trace(monkeypatch, caplog) -> None:
    def refuse() -> tuple[int, int]:
        raise EcritureRefusee("garde d'écriture : refus (G5)")
    monkeypatch.setattr(graphies, "rattraper", refuse)
    with caplog.at_level(logging.ERROR):
        assert graphies_tour.main() == 2
    assert "EcritureRefusee" in caplog.text and "Traceback" in caplog.text


@pytest.mark.parametrize("module", ["graphies", "common"])
def test_le_lanceur_rend_2_sur_une_erreur_d_import(monkeypatch, module) -> None:
    monkeypatch.setitem(sys.modules, module, None)  # `import <module>` lève alors ImportError
    assert graphies_tour.main() == 2


def test_le_lanceur_rend_2_sur_un_system_exit_different_de_0(monkeypatch) -> None:
    """RV2-2 : `SystemExit(1)` n'est pas une `Exception` ; sans la capter, le 1 passerait pour une note."""
    def sort() -> tuple[int, int]:
        raise SystemExit(1)
    monkeypatch.setattr(graphies, "rattraper", sort)
    assert graphies_tour.main() == 2


@pytest.mark.parametrize(("resultat", "code"), [((3, 1), 3), ((0, 2), 3), ((0, 0), 0), ((4, 0), 0)])
def test_le_lanceur_rend_3_pour_un_main_qui_rend_1_et_0_pour_0(monkeypatch, resultat, code) -> None:
    monkeypatch.setattr(graphies, "rattraper", lambda: resultat)
    assert graphies_tour.main() == code


def test_le_lanceur_rend_2_pour_un_code_de_main_inattendu(monkeypatch) -> None:
    monkeypatch.setattr(graphies, "main", lambda: 7)
    assert graphies_tour.main() == 2
