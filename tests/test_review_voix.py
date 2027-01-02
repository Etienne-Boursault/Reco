"""Tests de `tools/review_voix.py` et de la ligne « Voix : … » de la carte de relecture (PR-VOIX, tranche D, 15/12/2026).

Plan § 3 (« Table d'affichage », « La case suggérée est soulignée, jamais cochée ; « Valider » ne lit rien du fichier voix »)
et § 5. La règle d'affichage elle-même est jouée par `test_voix.py` ; ici, ce qui arrive sur la carte. Attendus écrits en dur,
sauf le HTML interrupteur coupé, comparé à l'octet à `fixtures/voix/carte-validee.html` (écrit avant la tranche D).
Tests voisins cherchés : `test_voix.py` (la table, étendue ici par la carte) et `test_review_server.py` (`_FakeHandler`, `fake_source`).
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest

import common
import review_render as rr
import voix
import voix_calcul as vc
from _html_helpers import parse
from test_review_server import _clear_review_server_caches, _FakeHandler, fake_source  # noqa: F401
from test_voix import _doc, _entree

SOURCE = "demo-source"
# Les noms complets, comme les `hosts` de la source : un `["Kyan", "Navo"]` cachait que les cases portent « Kyan Khojandi » et que
# Kyan n'était jamais souligné (revue de PR-VOIX, constat 1). L'accord avec la vraie source : `tests/donnees-reelles/test_sources.py`.
HOTES = ["Kyan Khojandi", "Navo"]
EP = {"guid": "ep-001", "title": "Un épisode avec Charlie Tartempion", "guests": ["Charlie Tartempion"], "audioDuration": 3600}
CARTE = {"id": "ubm-002", "episodeGuid": "ep-001", "types": ["livre"], "title": "Solo", "timestamp": "01:02:03",
         "quote": "Un livre formidable.", "status": "validated", "recommendedBy": "Kyan Khojandi", "extractors": ["claude"]}
DORE = Path(__file__).parent / "fixtures" / "voix" / "carte-validee.html"


@pytest.fixture(autouse=True)
def _sortie(fake_source, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.setenv("RECO_VOIX", "1")


def _ecrire(**cartes) -> None:
    voix.ecrire(SOURCE, "ep-001", _doc(**cartes))


def _rendre(carte=CARTE, ep=EP, hotes=HOTES, **kw) -> str:
    return rr._reco_card(carte, ep, hotes, SOURCE, siblings=[carte], **kw)


# Le HTML de référence a été écrit avant la tranche D avec ces deux noms courts : on le rejoue tel quel, octet pour octet.
DORE_HOTES, DORE_CARTE = ["Kyan", "Navo"], {**CARTE, "recommendedBy": "Kyan"}


def _rendre_dore() -> bytes:
    return _rendre(DORE_CARTE, hotes=DORE_HOTES).encode("utf-8")


def _ligne(html: str) -> str | None:
    p = parse(html).select_one("p.voix")
    return p.get_text() if p else None


def _entree_65(gagnant, **kw) -> dict:
    return _entree(gagnant, secondes=3723, **kw)  # « 01:02:03 » de CARTE


def test_interrupteur_coupe_la_carte_est_identique_a_l_octet_et_le_fichier_n_est_pas_lu(monkeypatch) -> None:
    lectures = []
    monkeypatch.setattr(voix, "lire", lambda *a: lectures.append(a))
    attendu = DORE.read_bytes()
    monkeypatch.delenv("RECO_VOIX")
    assert _rendre_dore() == attendu
    for valeur in ("0", "true"):  # autre que « 1 » : coupé
        monkeypatch.setenv("RECO_VOIX", valeur)
        assert _rendre_dore() == attendu
    assert lectures == []


@pytest.mark.parametrize(("fichier", "carte", "attendu"), [
    (None, {}, "Voix : pas encore calculée"),
    ({"etat": "a-reprendre"}, {}, "Voix : pas encore calculée"),
    ({"etat": "sans", "raison": "son absent"}, {}, "Voix : pas de suggestion (son absent)"),
    ({}, {"id": "ubm-neuve"}, "Voix : carte créée après le calcul"),
    ({}, {"timestamp": "01:02:04"}, "Voix : horodatage changé, pas de suggestion"),
    ({}, {"timestamp": "1:02:03"}, "Voix : Kyan (17 tranches sur 23)"),  # « 1:02:03 » contre « 01:02:03 » : même carte
    ({}, {"quote": "Tu connais ?"}, "Voix : ne sait pas (la citation est une question)"),
    ({"gagnant": vc.INVITE}, {"quote": "Charlie le dit."}, "Voix : ne sait pas (l'invité est nommé dans la citation)"),
    ({"gagnant": None, "marge": 0.0}, {}, "Voix : ne sait pas"),
    ({}, {}, "Voix : Kyan (17 tranches sur 23)"),  # les tranches, pas les 25 votes pondérés (F8)
    ({"gagnant": "Navo", "marge": 0.66, "votes": {"Navo": 12, "Kyan": 4}}, {}, "Voix : Navo (12 tranches sur 23)"),
    ({"gagnant": "Navo", "marge": 0.65}, {}, "Voix : un animateur"),
    ({"gagnant": vc.INVITE}, {}, "Voix : un invité"),
])
def test_une_ligne_de_la_table_d_affichage_par_cas_sur_la_carte(fichier, carte, attendu) -> None:
    if fichier is None:
        pass
    elif "etat" in fichier:
        voix.ecrire(SOURCE, "ep-001", {**_doc(), **fichier})
    else:
        _ecrire(**{"ubm-002": _entree_65(fichier.pop("gagnant", "Kyan"), **fichier)})
    assert _ligne(_rendre({**CARTE, **carte})) == attendu


def test_un_invite_n_est_jamais_nomme_et_le_texte_est_echappe() -> None:
    _ecrire(**{"ubm-002": _entree_65(vc.INVITE)})
    html = _rendre({**CARTE, "quote": "<b>x</b>"}, {**EP, "guests": ["Charlie <i>"]})
    assert _ligne(html) == "Voix : un invité" and "Charlie" not in parse(html).select_one("p.voix").decode()
    voix.MARGE_POUR_NOMMER["<b>Navo</b>"] = None  # un nom d'animateur sorti du fichier est échappé comme le reste
    try:
        _ecrire(**{"ubm-002": _entree_65("<b>Navo</b>", votes={"<b>Navo</b>": 20})})
        assert "<b>Navo</b>" not in _rendre() and "&lt;b&gt;Navo&lt;/b&gt; (20 tranches" in _rendre()
    finally:
        del voix.MARGE_POUR_NOMMER["<b>Navo</b>"]


@pytest.mark.parametrize("carte", [
    CARTE,  # validée
    {**CARTE, "id": "ubm-bnd", "status": "draft", "extractors": ["bandeau"], "recommendedBy": ""},  # carte des bandeaux
])
def test_cartes_validee_et_des_bandeaux_ont_leur_ligne(carte) -> None:
    _ecrire(**{carte["id"]: _entree_65("Kyan")})
    assert _ligne(_rendre(carte)) == "Voix : Kyan (17 tranches sur 23)"


def test_la_case_suggeree_est_soulignee_jamais_cochee() -> None:
    _ecrire(**{"ubm-002": _entree_65("Kyan")})
    soup = parse(_rendre({**CARTE, "recommendedBy": ""}))
    assert set(voix.ANIMATEURS) <= set(HOTES)
    assert [c["value"] for c in soup.select("label.voix-suggeree input")] == ["Kyan Khojandi"]
    assert soup.select("input[checked]") == []  # aucune case cochée


def test_une_case_deja_cochee_le_reste_et_la_suggestion_ne_coche_rien_d_autre() -> None:
    _ecrire(**{"ubm-002": _entree_65("Navo", marge=0.9)})
    soup = parse(_rendre({**CARTE, "recommendedBy": "Kyan Khojandi"}))
    assert [c["value"] for c in soup.select("input[name=who][checked]")] == ["Kyan Khojandi"]
    assert [c["value"] for c in soup.select("label.voix-suggeree input")] == ["Navo"]


def test_sans_nom_nomme_aucune_case_n_est_soulignee() -> None:
    _ecrire(**{"ubm-002": _entree_65("Navo", marge=0.3)})  # « un animateur »
    assert "voix-suggeree" not in _rendre()


def test_un_fichier_illisible_ne_casse_pas_la_carte_et_est_journalise(caplog) -> None:
    p = voix.chemin(SOURCE, "ep-001")
    p.parent.mkdir(parents=True)
    p.write_bytes(b"{pas du json")
    with caplog.at_level(logging.WARNING, logger="review_voix"):
        html = _rendre()
    assert _ligne(html) == "Voix : fichier illisible, pas de suggestion"
    assert "ep-001.json" in caplog.text and "demo-source" in caplog.text
    assert parse(html).select_one(".decide") is not None  # le reste de la carte est là


@pytest.mark.parametrize("abime", [
    lambda e: e.pop("votes"),  # une clé manque : `proposition` lirait `entree["votes"]`
    lambda e: e.update(gagnant="Zoé"),  # le gagnant n'est pas dans les votes : `votes[gagnant]` lèverait KeyError
    lambda e: e.update(marge="0.9"),  # la marge se compare à un seuil
])
def test_une_entree_de_carte_mal_formee_rend_le_fichier_illisible_et_ne_casse_pas_la_page(abime, caplog) -> None:
    entree = _entree_65("Kyan")
    abime(entree)
    p = voix.chemin(SOURCE, "ep-001")
    p.parent.mkdir(parents=True)
    p.write_text(json.dumps(_doc(**{"ubm-002": entree})), encoding="utf-8")  # écrit à la main : `voix.ecrire` la refuserait
    with caplog.at_level(logging.WARNING, logger="review_voix"):
        html = _rendre()
    assert _ligne(html) == "Voix : fichier illisible, pas de suggestion"
    assert "ep-001.json" in caplog.text and parse(html).select_one(".decide") is not None


def test_la_page_lit_le_fichier_une_fois_par_episode_pour_trois_cartes(monkeypatch) -> None:
    _ecrire(**{"ubm-001": _entree("Kyan", secondes=630), "ubm-002": _entree("Kyan", secondes=3723)})
    lectures, lire = [], voix.lire
    monkeypatch.setattr(voix, "lire", lambda *a: lectures.append(a) or lire(*a))
    soup = parse(rr._render_episode(SOURCE, "ep-001"))
    assert len(soup.select("li.row")) == 3 and len(soup.select("p.voix")) == 3  # trois cartes, deux lectures de moins
    assert len(lectures) == 1


def test_la_carte_servie_seule_par_la_route_a_aussi_sa_ligne() -> None:
    _ecrire(**{"ubm-001": _entree("Kyan", secondes=630)})
    h = _FakeHandler(SOURCE, "/card?id=ubm-001")
    h.do_GET()
    assert _ligne(h.wfile.getvalue().decode("utf-8")) == "Voix : Kyan (17 tranches sur 23)"


def test_valider_sans_rien_cocher_ne_lit_pas_la_suggestion_du_fichier_voix() -> None:
    _ecrire(**{"ubm-001": _entree("Kyan", secondes=630)})
    _FakeHandler(SOURCE, "/save", b"id=ubm-001&action=validate").do_POST()
    reco = common.read_json(common.recos_dir_for(SOURCE) / "ubm-001.json")
    assert reco["status"] == "validated" and "recommendedBy" not in reco
