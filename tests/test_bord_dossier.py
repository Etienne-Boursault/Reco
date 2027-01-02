"""Le dossier du bord a une seule source (revue de BV-4a, dernier tour, constat 6 ; F2) : `garde_ecriture.dossier_bord()`,
que la garde d'écriture (G1b) laisse écrire et que `bord_distant.dossier()` suit.

Table RECO_BORD_DIR x garde. Garde éteinte : la variable est suivie, telle quelle. Garde active : le dossier est celui que G1b
laisse écrire, `output/bord` ; la variable est suivie si, une fois résolue, elle y tient ; sinon repli sur `output/bord`, dit au
journal (F4), jamais un dossier que la garde refuserait. Avant : `bord_distant.dossier()` suivait la variable, G1b ne connaissait que
`output/bord` : sous `output/autre`, chaque écriture du service `bord` était refusée (G5), `envoi.json` et `resume-envoye.json`
compris, et le tour comptait un échec.
"""
from __future__ import annotations

import logging
from pathlib import Path

import pytest

import bord_distant
import common
import garde_ecriture as ge
import vignettes_episodes
from atelier_linux import exiger_linux

SUIVIES = ("output/bord", "output/bord/sous")
REFUSEES = ("output/autre", "output", "content/bord", "../ailleurs", "output/bord/../autre")


@pytest.fixture(autouse=True)
def isole(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """La garde éteinte, aucun rôle, les dossiers gardés sous `tmp_path`."""
    for nom in ("RECO_GARDE_ECRITURE", "RECO_TOUR_VERROU", "RECO_ENTREE_VERROUS", "RECO_BORD_DIR"):
        monkeypatch.delenv(nom, raising=False)
    for module, nom, sous in ((common, "CONTENT_DIR", "content"), (common, "OUTPUT_DIR", "output"),
                              (vignettes_episodes, "DOSSIER", "vignettes")):
        (tmp_path / sous).mkdir()
        monkeypatch.setattr(module, nom, tmp_path / sous)
    ge._tour_prouve.cache_clear()
    yield tmp_path
    ge._tour_prouve.cache_clear()


def voulu(monkeypatch: pytest.MonkeyPatch, valeur: Path | None) -> Path:
    if valeur is None:
        monkeypatch.delenv("RECO_BORD_DIR", raising=False)
    else:
        monkeypatch.setenv("RECO_BORD_DIR", str(valeur))
    return bord_distant.dossier()


@pytest.mark.parametrize("variable", [None, *SUIVIES, *REFUSEES])
def test_sous_la_garde_le_dossier_du_bord_est_toujours_un_dossier_ou_g1b_laisse_ecrire(isole, monkeypatch, caplog, variable):
    caplog.set_level(logging.ERROR)
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    dossier = voulu(monkeypatch, None if variable is None else isole / variable)
    common.atomic_write_text(dossier / "envoi.json", "{}")  # `EcritureRefusee` si la garde ne laisse pas écrire ce dossier
    attendu = isole / variable if variable in SUIVIES else isole / "output" / "bord"
    assert dossier.resolve() == attendu.resolve() and (attendu / "envoi.json").read_text(encoding="utf-8") == "{}"
    assert ("RECO_BORD_DIR" in caplog.text) == (variable in REFUSEES)


def test_un_lien_de_la_variable_qui_sort_de_output_bord_est_refuse_par_son_chemin_reel(isole, monkeypatch, caplog):
    exiger_linux()
    caplog.set_level(logging.ERROR)
    (isole / "output" / "bord").mkdir()
    (isole / "output" / "bord" / "lien").symlink_to(isole / "content", target_is_directory=True)
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    assert voulu(monkeypatch, isole / "output" / "bord" / "lien") == isole / "output" / "bord"
    assert "RECO_BORD_DIR" in caplog.text


def test_garde_eteinte_la_variable_est_suivie_telle_quelle(isole, monkeypatch, caplog):
    caplog.set_level(logging.ERROR)
    assert voulu(monkeypatch, isole / "ailleurs") == isole / "ailleurs"
    assert voulu(monkeypatch, None) == isole / "output" / "bord"
    assert caplog.text == ""


@pytest.mark.parametrize("chemin", ["bord/a.json", "bord/sous/a.json"])
def test_g1b_laisse_ecrire_ce_que_donne_la_source_unique(isole, monkeypatch, chemin):
    """La garde et le dossier lisent la même fonction : ce qui est sous `dossier_bord()` s'écrit sans preuve du tour."""
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    assert ge.dossier_bord() == (isole / "output").resolve() / "bord"
    common.atomic_write_text(isole / "output" / chemin, "x")
