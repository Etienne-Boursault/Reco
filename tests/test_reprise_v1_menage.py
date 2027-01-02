"""Le clone de la V1, constats C-1 à C-3 du ménage de PR-IMPORT (plan PR-MENAGE-IMPORT § 2.3 et table du § 3.2, 25/11/2026).

- C-1 : `index_du_clone` donne le remède de la relecture ; « hors format » se dit une fois par dossier et par nombre.
- C-2 : sans `RECO_REGISTRE_IDS=1`, la finalisation ne lit ni le clone ni `pris-par-la-v1.json`, et refuse un choix `v1:`
  par le message de `resoudre_avant` (F2).
- C-3, MENAGE-D2 : une source dont le clone lisible n'a ni `items/<source>` ni `sources/<source>.json` donne un ensemble
  vide, dit une fois ; tout autre manque arrête comme avant.
Le clone est un dossier temporaire ; les attendus sont en dur (F6). La ligne « variable absente » de la table est jouée par
`test_reprise_v1.py::test_t18_sans_la_variable_la_chaine_emet_comme_avant_et_le_dit_une_fois_par_tour`.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest

import common
import registre_chaine
import reprise_v1
from domain.registre_oeuvres import Registre
from domain.services.identity import canonical_key

SOURCE = "demo-source"
ILLISIBLE = "le clone de la V1 (RECO_V1_CONTENU) est illisible : "
FINALISATION = " ; corriger, puis relancer la finalisation ; rien n'est émis"


@pytest.fixture(autouse=True)
def _tour_neuf(monkeypatch, tmp_path):
    """Un tour neuf : rien n'a encore été dit, aucun registre actif, sortie et contenu de la V2 temporaires et vides."""
    monkeypatch.setattr(reprise_v1, "_absence_dite", False)
    monkeypatch.setattr(reprise_v1, "_dits", set())
    monkeypatch.delenv(reprise_v1.VARIABLE, raising=False)
    monkeypatch.delenv("RECO_REGISTRE_IDS", raising=False)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    monkeypatch.setattr(common, "CONTENT_DIR", tmp_path / "v2" / "src" / "content")


@pytest.fixture
def clone(tmp_path, monkeypatch) -> Path:
    """Le `src/content` d'un clone de la V1 dont les dossiers `items` et `sources` sont lisibles et vides, désigné par la variable."""
    contenu = tmp_path / "v1" / "src" / "content"
    (contenu / "items").mkdir(parents=True)
    (contenu / "sources").mkdir()
    monkeypatch.setenv(reprise_v1.VARIABLE, str(contenu))
    return contenu


def _avertissements(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]


# ===== C-1 ============================================================================================================

def test_c1_l_index_du_clone_illisible_donne_le_remede_de_la_relecture(clone):
    (clone / "items").rmdir()
    with pytest.raises(RuntimeError) as exc:
        reprise_v1.index_du_clone(SOURCE)
    assert str(exc.value).startswith(ILLISIBLE) and str(exc.value).endswith(" ; corriger, puis relancer la relecture")


def test_c1_hors_format_se_dit_une_fois_par_dossier_et_par_nombre(clone, caplog):
    dossier = clone / "items" / SOURCE
    dossier.mkdir()
    (dossier / "v1aa0001.json").write_text("{}", encoding="utf-8")
    (dossier / "Pas Un Id.json").write_text("{}", encoding="utf-8")
    caplog.set_level(logging.WARNING)
    assert reprise_v1.fiches_du_clone(SOURCE) == frozenset({"v1aa0001"})
    assert reprise_v1.fiches_du_clone(SOURCE) == frozenset({"v1aa0001"})  # une finalisation à blanc de plus
    assert _avertissements(caplog) == [f"clone de la V1 : 1 fichier(s) hors format ignoré(s) dans {dossier}"]
    (dossier / "Autre Pas Un Id.json").write_text("{}", encoding="utf-8")  # un autre nombre : dit à nouveau
    reprise_v1.fiches_du_clone(SOURCE)
    assert _avertissements(caplog)[1:] == [f"clone de la V1 : 2 fichier(s) hors format ignoré(s) dans {dossier}"]


# ===== C-3, MENAGE-D2 : la table du § 3.2, registre actif =============================================================

def test_c3_source_absente_du_clone_lisible_et_inconnue_de_la_v1_rend_un_ensemble_vide_dit_une_fois(clone, caplog):
    caplog.set_level(logging.WARNING)
    assert reprise_v1.fiches_du_clone(SOURCE) == frozenset()
    assert reprise_v1.fiches_du_clone(SOURCE) == frozenset()
    assert _avertissements(caplog) == ["la V1 n'a aucune fiche de demo-source"]


@pytest.mark.parametrize("casser", [
    pytest.param(lambda c: (c / "items").rmdir(), id="items-absent"),
    pytest.param(lambda c: ((c / "items").rmdir(), (c / "items").write_text("", encoding="utf-8")), id="items-pas-un-dossier"),
    pytest.param(lambda c: (c / "sources" / f"{SOURCE}.json").write_text("{}", encoding="utf-8"),
                 id="source-connue-de-la-v1-dossier-absent"),
    pytest.param(lambda c: (c / "sources").rmdir(), id="sources-absent"),  # T1-F2 : clone partiel, pas un ensemble vide
    pytest.param(lambda c: (c / "items" / SOURCE).write_text("", encoding="utf-8"), id="items-source-pas-un-dossier"),
])
def test_c3_tout_autre_manque_du_clone_arrete_comme_avant(clone, casser, caplog):
    casser(clone)
    caplog.set_level(logging.WARNING)
    with pytest.raises(RuntimeError) as exc:
        reprise_v1.fiches_du_clone(SOURCE)
    assert str(exc.value).startswith(ILLISIBLE) and str(exc.value).endswith(FINALISATION)
    assert _avertissements(caplog) == []


def test_n7_l_index_d_une_source_absente_du_clone_est_vide(clone):
    assert reprise_v1.index_du_clone(SOURCE) == {}


def test_n7_un_choix_v1_d_une_source_absente_du_clone_est_refuse_a_la_finalisation(clone):
    with pytest.raises(ValueError) as exc:
        reprise_v1.juger_choix("v1aa0001", reprise_v1.fiches_du_clone(SOURCE), (Registre(SOURCE), {}), ("alpha", "beta"),
                               SOURCE)
    assert str(exc.value) == ("la fiche de la V1 choisie à la relecture, v1aa0001, n'est pas (ou plus) une fiche du clone "
                              "de la V1 : refaire le choix à la relecture")


# ===== C-2 : registre inactif ==========================================================================================

def test_c2_sans_registre_actif_la_finalisation_ne_lit_ni_le_clone_ni_pris_et_emet_comme_avant(caplog, tmp_path):
    pris = common.OUTPUT_DIR / "reconciliation" / "pris-par-la-v1.json"
    pris.parent.mkdir(parents=True)
    pris.write_text('{"v": 1, "sour', encoding="utf-8")  # illisible : il lèverait s'il était lu
    caplog.set_level(logging.WARNING)
    resoudre, reused = registre_chaine.resolveur_finalisation({}, SOURCE, lambda _m: None)
    assert resoudre(canonical_key("alpha", "beta"), "beta", ("film",)) == "41638343" and reused == set()
    assert _avertissements(caplog) == []  # ni « RECO_V1_CONTENU absente », variable absente


@pytest.mark.parametrize("courant", [
    pytest.param(None, id="sans-registre-fichier"),
    # La ligne « `en_fichier()` vrai » : `publier_episode` y passe le registre lu ; il est passé ici à la main (N-7).
    pytest.param((Registre(SOURCE), {}), id="registre-fichier-courant-passe-a-la-main"),
])
def test_c2_sans_registre_actif_un_choix_v1_est_refuse_par_le_message_de_resoudre_avant(clone, courant, tmp_path):
    (clone / "items" / SOURCE).mkdir()
    (clone / "items" / SOURCE / "v1aa0001.json").write_text(json.dumps({"title": "alpha", "creator": "beta"}),
                                                            encoding="utf-8")
    avant = sorted(p for p in tmp_path.rglob("*"))
    resoudre, _reused = registre_chaine.resolveur_finalisation({}, SOURCE, lambda _m: None, courant)
    with pytest.raises(ValueError) as exc:
        resoudre(canonical_key("alpha", "beta"), "beta", ("film",), choix="v1:v1aa0001")
    assert str(exc.value) == "un choix de rattachement exige RECO_REGISTRE_IDS=1"
    assert sorted(p for p in tmp_path.rglob("*")) == avant
