"""La relecture montre une graphie déjà corrigée dans un épisode précédent (R6 A, 2026-11-27 ; reprise R6, T3).

« Hilleret » → « Hillairet » : une carte qui contient la forme fausse porte dans « À vérifier » une ligne
« Graphie déjà corrigée », sans rien remplacer. Les deux premiers tests sont ceux de la V1 (`test_graphies.py`), que T1
avait laissés pour T3 ; le reste est propre à la V2 : le registre est lu une fois par page, un registre illisible
n'empêche pas l'affichage, et l'affichage n'écrit rien.

Mutations vues rouges (F6) : `propositions` qui rend toujours `[]` ; `registre=` retiré de `review_render_focus`
(accueil et liste focus) ; `registre=` retiré de `_reco_card` ; `charger` appelé par carte au lieu d'une fois par page.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest

import graphies
import review_render_focus as rf
import review_render_page as rp
import review_signals as rsig
from _html_helpers import parse
from test_review_server import (  # noqa: F401 — fixtures réutilisées
    _clear_review_server_caches,
    fake_source,
)


@pytest.fixture
def depot(request):
    """`fake_source` (tests/test_review_server.py) : un dépôt de deux épisodes dans un dossier temporaire."""
    return request.getfixturevalue("fake_source")


REGISTRE = [{"fausse": "Hilleret", "juste": "Hillairet", "champs": ["creator"], "episodes": ["yt-abc"], "vu": 2}]
MESSAGE = "Graphie déjà corrigée : « Hilleret » → « Hillairet » (vue 2 fois)."


def _reco(**champs):
    base = {"id": "ubm-0001", "episodeGuid": "yt-abc", "status": "validated", "title": "Le Titre", "types": ["film"]}
    base.update(champs)
    return base


def _ecrire_registre(contenu: str | None = None) -> None:
    """Le registre du test (`conftest` détourne `graphies._dossier` vers un dossier temporaire)."""
    chemin = graphies._registre()
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(contenu if contenu is not None else json.dumps({"entrees": REGISTRE}), encoding="utf-8")


def _compter_charger(monkeypatch) -> list[int]:
    appels: list[int] = []
    vrai = graphies.charger
    monkeypatch.setattr(graphies, "charger", lambda: appels.append(1) or vrai())
    return appels


# ===== Le signal (tests de la V1) ============================================
def test_la_relecture_affiche_la_graphie_deja_corrigee():
    reco = _reco(status="draft", creator="Hilleret")
    signaux = rsig.reco_signals(reco, {"title": "Épisode"}, [], [], registre=REGISTRE)
    [graphie] = [s for s in signaux if s.kind == "graphie"]
    assert graphie.message == MESSAGE
    assert rsig.reco_signals(reco, {"title": "Épisode"}, [], []) == [s for s in signaux if s.kind != "graphie"]


def test_une_reco_validee_n_affiche_plus_de_graphie():
    reco = _reco(status="validated", creator="Hilleret")
    signaux = rsig.reco_signals(reco, {"title": "Épisode"}, [], [], registre=REGISTRE)
    assert [s for s in signaux if s.kind == "graphie"] == []


@pytest.mark.parametrize("registre", [None, []])
def test_sans_registre_aucun_signal_de_graphie(registre):
    reco = _reco(status="draft", creator="Hilleret")
    assert "graphie" not in [s.kind for s in rsig.reco_signals(reco, {}, [], [], registre=registre)]


# ===== La page ===============================================================
def _ecrire_carte_fautive(depot) -> Path:
    import common
    chemin = common.RECOS_DIR / depot / "ubm-001.json"
    carte = json.loads(chemin.read_text(encoding="utf-8"))
    carte["creator"] = "Pierre Hilleret"
    chemin.write_text(json.dumps(carte), encoding="utf-8")
    return chemin


def test_la_page_signale_la_graphie_et_lit_le_registre_une_fois(depot, monkeypatch):
    _ecrire_carte_fautive(depot)
    _ecrire_registre()
    appels = _compter_charger(monkeypatch)
    soupe = parse(rp.render_episode(depot, "ep-001"))
    assert [li.get_text(" ", strip=True) for li in soupe.select("li.verif-graphie")] == [MESSAGE]
    assert len(appels) == 1  # trois cartes (brouillon, validée, écartée), un seul appel


def test_l_affichage_ne_change_ni_la_carte_ni_le_registre(depot):
    carte = _ecrire_carte_fautive(depot)
    _ecrire_registre()
    avant = (carte.read_bytes(), graphies._registre().read_bytes())
    assert "Hilleret" in rp.render_episode(depot, "ep-001")
    assert (carte.read_bytes(), graphies._registre().read_bytes()) == avant


def test_la_liste_focus_compte_le_signal_de_graphie(depot):
    _ecrire_carte_fautive(depot)
    ep = {"guid": "ep-001", "sourceId": depot, "title": "T"}
    carte = {"id": "ubm-001", "creator": "Pierre Hilleret", "status": "draft", "timestamp": "00:10:30", "quote": "q"}
    sans = rf.reco_entry(carte, ep, [], [])["signals"]
    _ecrire_registre()
    assert rf.reco_entry(carte, ep, [], [])["signals"] == sans + 1
    assert rf.reco_entry(carte, ep, [], [], registre=[])["signals"] == sans


def test_l_accueil_compte_la_graphie_et_lit_le_registre_une_fois(monkeypatch):
    def recos(n):
        return [{"id": f"{n}-{i}", "title": f"Titre {n}{i}", "status": "draft", "timestamp": "00:01:05", "quote": "q",
                 "recommendedBy": "Alice", "creator": "Pierre Hilleret" if i == 0 else ""} for i in range(2)]
    episodes = {"g1": {"guid": "g1", "title": "Un"}, "g2": {"guid": "g2", "title": "Deux"}}
    groups = {"g1": recos("a"), "g2": recos("b")}
    assert "à vérifier" not in rf.render_todo(["g1", "g2"], episodes, groups, ["Alice"])
    _ecrire_registre()
    appels = _compter_charger(monkeypatch)
    page = rf.render_todo(["g1", "g2"], episodes, groups, ["Alice"])
    assert page.count("1 à vérifier") == 2 and len(appels) == 1


def test_un_registre_illisible_n_empeche_pas_la_page(depot, caplog):
    _ecrire_carte_fautive(depot)
    _ecrire_registre("{pas du json")
    with caplog.at_level(logging.WARNING):
        soupe = parse(rp.render_episode(depot, "ep-001"))
    assert soupe.select("li.verif-graphie") == [] and soupe.select("li.row")
    assert "Registre des graphies ignoré" in caplog.text  # `charger` rend [] et le dit (F4)
