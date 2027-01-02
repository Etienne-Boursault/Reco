"""La sonde `a-bord-clics` et l'étape `bord-clics` : les cas du tour 2 de la revue de BV-4b-1 (9/12/2026), table F10 du journal de BV-4b.

Constat 1 (toute exception) : la sonde ne rend jamais 2, elle journalise et rend les clics ; l'étape journalise et rend 0.
Constat 2 (un clic qui attend pour toujours) : la sonde le rend, pour que l'étape soit lancée et notée « lancée ».
Constat 2, relecture (le clic qui attend ne relance pas la sonde à chaque tour) : une fois un passage où l'étape a tourné noté après son `vu`,
la sonde ne le rend plus ; un clic à écrire est toujours rendu ; `vu` ou passages illisibles : on lance.
Constat 7 (remises illisibles) : un clic sentinelle pour la sonde, le code 3 pour l'étape ; un fichier absent n'est pas une panne.
Le monde d'essai est celui de `test_bord_clics_tour.py`.
"""
# ruff: noqa: F811 — `monde` et `fake_source` sont des fixtures importées : elles se redéclarent en paramètre
from __future__ import annotations

import json
import logging
from types import SimpleNamespace
from typing import Any

import pytest

import bord_clics
import bord_clics_tour as bt
from test_bord_clics_tour import (  # noqa: F401 — fixtures et aides réutilisées
    CLIC,
    ID_CLIC,
    URL,
    _clear_review_server_caches,
    _json,
    fake_source,
    monde,
    octets,
    passer,
    sonde,
)

AUTRE_CLIC = {"id": bord_clics.empreinte("retirer-lien", "https://mort.example.org/z"), "type": "retirer-lien", "cible": "https://mort.example.org/z"}


# --- Constat 7 : absent n'est pas illisible ---------------------------------------------------------------------------

@pytest.mark.parametrize("contenu", ["{pas du json", "", '{"id": "x"}', '"une chaîne"'])
def test_constat_7_remises_illisibles_ou_pas_une_liste_la_sonde_rend_la_sentinelle_et_l_etape_le_code_3(
        monde: SimpleNamespace, contenu: str, caplog: pytest.LogCaptureFixture) -> None:
    monde.remises.write_text(contenu, encoding="utf-8")
    avant = octets(monde)
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert sonde(monde) == [bt.ILLISIBLES]
        assert passer(monde) == 3
    assert octets(monde) == avant and [r for r in caplog.records if r.levelno >= logging.WARNING and "illisibles" in r.getMessage()]


def test_constat_7_remises_absentes_la_sonde_ne_trouve_rien_et_l_etape_rend_0(monde: SimpleNamespace) -> None:
    monde.remises.unlink()
    assert sonde(monde) == [] and passer(monde) == 0


def test_constat_7_interrupteur_coupe_des_remises_illisibles_ne_donnent_ni_sentinelle_ni_3(monde: SimpleNamespace) -> None:
    monde.remises.write_text("{pas du json", encoding="utf-8")
    assert sonde(monde, {}) == [] and passer(monde, {}) == 0


def test_constat_7_des_remises_lisibles_sans_retrait_ne_sont_pas_une_lecture_ratee(monde: SimpleNamespace) -> None:
    _json(monde.remises, [])
    assert sonde(monde) == [] and passer(monde) == 0


# --- Constat 2 : un clic qui attend est lancé -------------------------------------------------------------------------

def test_constat_2_sans_rapport_de_liens_le_clic_attend_et_la_sonde_le_rend(monde: SimpleNamespace) -> None:
    (monde.tmp / "output" / "liens" / "liens-2026-12-04.json").unlink()
    assert [c.id for c in sonde(monde)] == [ID_CLIC] and passer(monde) == 0


def test_constat_2_un_clic_a_ecrire_un_clic_qui_attend_et_un_clic_rapportable_la_sonde_ne_rend_que_les_deux_premiers(
        monde: SimpleNamespace) -> None:
    _json(monde.remises, [CLIC, AUTRE_CLIC])  # le second : adresse plus au rapport, donc rapportable (« refusée »)
    assert [c.id for c in sonde(monde)] == [ID_CLIC]
    assert passer(monde) == 0
    assert sonde(monde) == []  # le premier est écrit, donc écarté : rapportable ; le second l'était déjà


# --- Constat 1 : toute exception est journalisée, la sonde n'arrête jamais la boucle ---------------------------------------

def _casser(monkeypatch: pytest.MonkeyPatch, nom: str) -> None:
    def leve(*_a: Any, **_k: Any) -> Any:
        raise RuntimeError("défaut d'essai")
    monkeypatch.setattr(bt, nom, leve)


@pytest.mark.parametrize("nom", ["_etat"])
def test_constat_1_une_exception_de_la_sonde_est_journalisee_et_rend_les_clics_pas_une_panne(
        monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, nom: str) -> None:
    _casser(monkeypatch, nom)
    with caplog.at_level(logging.ERROR, logger="reco"):
        assert [c.id for c in sonde(monde)] == [ID_CLIC]  # l'étape les jugera ; un code 2 arrêterait la chaîne
    assert [r for r in caplog.records if r.levelno >= logging.ERROR and r.exc_info and "défaut d'essai" in str(r.exc_info[1])]


def test_constat_1_une_exception_de_la_lecture_des_remises_rend_la_sentinelle(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch,
                                                                              caplog: pytest.LogCaptureFixture) -> None:
    _casser(monkeypatch, "_clics_remis")
    with caplog.at_level(logging.ERROR, logger="reco"):
        assert sonde(monde) == [bt.ILLISIBLES]
    assert [r for r in caplog.records if r.exc_info]


def test_constat_1_une_exception_de_l_etape_est_journalisee_et_rend_0_les_cartes_ne_sont_pas_touchees(
        monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    _casser(monkeypatch, "_plan_du_clic")
    avant = octets(monde)
    with caplog.at_level(logging.ERROR, logger="reco"):
        assert passer(monde) == 0
    assert octets(monde) == avant and [r for r in caplog.records if r.exc_info]


def test_constat_1_une_exception_dans_la_boucle_de_jugement_de_la_sonde_est_prise_aussi(monde: SimpleNamespace,
                                                                                         monkeypatch: pytest.MonkeyPatch) -> None:
    def leve(*_a: Any, **_k: Any) -> Any:
        raise TypeError("juger en défaut")
    monkeypatch.setattr(bord_clics, "juger", leve)
    assert [c.id for c in sonde(monde)] == [ID_CLIC]


def test_constat_2_un_plan_vide_attend_pour_toujours_et_la_sonde_le_rend_quand_meme(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    """L'adresse est morte au rapport et portée, mais le plan ne trouve aucune carte à écrire : rien ne s'écrit, le clic attend sans fin.
    La sonde doit le rendre : sinon l'étape n'est jamais « lancée » et l'alerte « sans suite » ne part jamais."""
    monkeypatch.setattr(bt, "_planifier", lambda _source, clic, _morts, _depot: bt.Plan(clic, []))
    avant = octets(monde)
    assert [c.id for c in sonde(monde)] == [ID_CLIC]
    assert passer(monde) == 0 and octets(monde) == avant
    assert [c.id for c in sonde(monde)] == [ID_CLIC]  # il attend toujours : la sonde le rend encore


# --- Constat 2, relecture : un clic qui attend n'arrête pas la relecture à chaque tour --------------------------------------

VU = "2026-12-09T08:00:00+00:00"
AVANT, APRES = "2026-12-09T07:00:00+00:00", "2026-12-09T09:00:00+00:00"


def _remis_vu(monde: SimpleNamespace, vu: Any) -> None:
    entree = dict(CLIC) if vu is None else {**CLIC, "vu": vu}
    _json(monde.remises, [entree])


def _passage(monde: SimpleNamespace, debut: str, lancees: list[str]) -> None:
    ligne = {"debut": debut, "fin": debut, "lancees": lancees, "echecs": []}
    dossier = monde.tmp / "output" / "tour"
    dossier.mkdir(parents=True, exist_ok=True)
    (dossier / "passages.jsonl").write_text(json.dumps(ligne) + chr(10), encoding="utf-8")


def _sans_rapport_de_liens(monde: SimpleNamespace) -> None:
    (monde.tmp / "output" / "liens" / "liens-2026-12-04.json").unlink()  # le clic attend : pas de rapport lisible


def test_constat_2_relecture_un_clic_qui_attend_sans_passage_depuis_son_vu_est_rendu(monde: SimpleNamespace) -> None:
    _sans_rapport_de_liens(monde)
    _remis_vu(monde, VU)
    _passage(monde, AVANT, ["bord-clics"])  # un passage lancé, mais AVANT la remise du clic : il n'a pas eu son tour
    assert [c.id for c in sonde(monde)] == [ID_CLIC]


def test_constat_2_relecture_un_passage_sans_l_etape_ne_compte_pas(monde: SimpleNamespace) -> None:
    _sans_rapport_de_liens(monde)
    _remis_vu(monde, VU)
    _passage(monde, APRES, ["extraire", "veille"])  # un passage après le `vu`, mais où l'étape n'a pas tourné
    assert [c.id for c in sonde(monde)] == [ID_CLIC]


def test_constat_2_relecture_un_clic_qui_attend_apres_un_passage_lance_depuis_son_vu_n_est_plus_rendu(monde: SimpleNamespace) -> None:
    _sans_rapport_de_liens(monde)
    _remis_vu(monde, VU)
    _passage(monde, APRES, ["bord-clics"])  # l'alerte « sans suite » part à l'envoi : la relecture n'est plus arrêtée pour lui
    assert sonde(monde) == []


def test_constat_2_relecture_un_clic_a_ecrire_est_rendu_meme_apres_un_passage_lance(monde: SimpleNamespace) -> None:
    _remis_vu(monde, VU)  # le rapport est lisible : l'adresse est morte, portée, retirable : l'étape l'écrirait
    _passage(monde, APRES, ["bord-clics"])
    assert [c.id for c in sonde(monde)] == [ID_CLIC]


def test_un_plan_vide_n_est_pas_un_clic_a_ecrire_la_sonde_ne_le_rend_plus_apres_un_passage_lance(
        monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    """BV-4b-1, mutation P102 : un plan sans carte à écrire fait attendre le clic (une ligne au journal) ; il ne compte donc pas comme « à écrire »."""
    monkeypatch.setattr(bt, "_planifier", lambda _source, clic, _morts, _depot: bt.Plan(clic, []))
    _remis_vu(monde, VU)
    _passage(monde, APRES, ["bord-clics"])  # un passage lancé depuis la remise : l'alerte « sans suite » part, la relecture n'est plus arrêtée
    with caplog.at_level(logging.INFO, logger="reco"):
        assert sonde(monde) == []
        assert passer(monde) == 0
    assert [r.getMessage() for r in caplog.records if "ne change aucune carte" in r.getMessage()] == \
        [f"bord-clics : le clic {ID_CLIC} ne change aucune carte : il attend"] * 2
    assert not [r for r in caplog.records if "lien retiré" in r.getMessage()]


@pytest.mark.parametrize("vu", [None, "pas une date", "2026-12-09T08:00:00", 12])
def test_constat_2_relecture_un_vu_absent_ou_illisible_le_clic_est_rendu_et_le_journal_le_dit(
        monde: SimpleNamespace, vu: Any, caplog: pytest.LogCaptureFixture) -> None:
    _sans_rapport_de_liens(monde)
    _remis_vu(monde, vu)
    _passage(monde, APRES, ["bord-clics"])  # même avec un passage lancé : sans `vu`, on ne sait pas
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert [c.id for c in sonde(monde)] == [ID_CLIC]
    assert [r for r in caplog.records if "on ne sait pas" in r.getMessage() and "instant de remise" in r.getMessage()]


def test_constat_2_relecture_des_passages_illisibles_le_clic_est_rendu_et_le_journal_le_dit(
        monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    _sans_rapport_de_liens(monde)
    _remis_vu(monde, VU)  # ni passages.jsonl ni tour en cours : le bloc est « inconnu »
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert [c.id for c in sonde(monde)] == [ID_CLIC]
    assert [r for r in caplog.records if "on ne sait pas" in r.getMessage() and "passages du tour illisibles" in r.getMessage()]
