"""Tests de creator_flags.py — signalements « situation de l'artiste ».

La table ``fixtures/creator-flags-cas.json`` est jouée aussi par le TS (``tests/catalog/creatorFlags.test.ts``) : mêmes
noms normalisés, mêmes refus, mêmes messages. Tous les noms sont inventés.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

import creator_flags as cf
import review_doubts
import review_render
from test_review_server import fake_source  # noqa: F401 — préparation réutilisée

TABLE = json.loads((Path(__file__).parent / "fixtures" / "creator-flags-cas.json").read_text(encoding="utf-8"))
EXEMPLE = TABLE["exemple"]


def _use(tmp_path, monkeypatch, contenu) -> Path:
    p = tmp_path / "creator-flags.json"
    p.write_text(json.dumps(contenu, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(cf, "_FLAGS_PATH", p)
    monkeypatch.setattr(cf, "_cache", {})
    return p


def test_le_fichier_est_lu_dans_tools_data():
    assert cf._FLAGS_PATH == Path(__file__).resolve().parents[1] / "tools" / "data" / "creator-flags.json"


@pytest.mark.parametrize("cas", TABLE["noms"], ids=lambda c: c["cas"])
def test_noms_normalises_comme_en_ts(cas):
    assert cf._norm(cas["nom"]) == cas["attendu"]


@pytest.mark.parametrize("cas", TABLE["recherches"], ids=lambda c: c["nom"])
def test_recherche_par_nom(tmp_path, monkeypatch, cas):
    _use(tmp_path, monkeypatch, EXEMPLE)
    rang = cas["entree"]
    assert cf.flag_for(cas["nom"]) == (None if rang is None else EXEMPLE["flags"][rang - 1])


def test_sans_createur_aucun_signalement(tmp_path, monkeypatch):
    _use(tmp_path, monkeypatch, EXEMPLE)
    assert cf.flag_for(None) is None
    assert cf.flag_for("") is None


@pytest.mark.parametrize("cas", TABLE["fautifs"], ids=lambda c: c["cas"])
def test_fichier_faux_refuse_en_entier(tmp_path, monkeypatch, cas):
    p = _use(tmp_path, monkeypatch, cas["contenu"])
    assert cf.lire_signalements(p) == ({}, cas["problemes"])


@pytest.mark.parametrize("cas", TABLE["illisibles"], ids=lambda c: c["cas"])
def test_fichier_illisible_refuse(tmp_path, cas):
    p = tmp_path / "creator-flags.json"
    p.write_text(cas["texte"], encoding="utf-8", newline="")
    assert cf.lire_signalements(p) == ({}, ["fichier absent ou illisible (JSONDecodeError)"])


def test_fichier_qui_n_est_pas_en_utf8_refuse(tmp_path):
    p = tmp_path / "creator-flags.json"
    p.write_bytes(json.dumps(EXEMPLE, ensure_ascii=False).encode("latin-1"))
    assert cf.lire_signalements(p) == ({}, ["fichier absent ou illisible (UnicodeDecodeError)"])


def test_fichier_absent_journal_d_erreur_et_bandeau(tmp_path, monkeypatch, caplog):
    """SIG-D4 : jamais « aucun signalement » en silence."""
    monkeypatch.setattr(cf, "_FLAGS_PATH", tmp_path / "jamais-cree.json")
    monkeypatch.setattr(cf, "_cache", {})

    with caplog.at_level("ERROR", logger="reco"):
        assert cf.flag_for("Rosalie Fictive") is None
        assert cf.flag_badge_html("Rosalie Fictive") == ""
        bandeau = cf.flag_error_banner_html()

    assert 'role="alert"' in bandeau
    assert "fichier absent ou illisible (FileNotFoundError)" in bandeau
    # Une ligne de journal par état du fichier, pas une par carte affichée.
    assert [(r.levelname, "fichier absent" in r.getMessage()) for r in caplog.records] == [("ERROR", True)]


def test_entree_fautive_nommee_par_son_rang_dans_le_bandeau(tmp_path, monkeypatch, caplog):
    _use(tmp_path, monkeypatch, {"flags": [
        {"names": ["Zoé <Factice>"], "situation": "S.", "source": "https://exemple.test/a"},
    ]})
    with caplog.at_level("ERROR", logger="reco"):
        bandeau = cf.flag_error_banner_html()
    assert "entrée 1 : `severity` doit valoir" in bandeau
    assert "Factice" not in bandeau + caplog.text


def test_bandeau_echappe_ce_qu_il_recopie(tmp_path, monkeypatch):
    _use(tmp_path, monkeypatch, {"flags": [{**EXEMPLE["flags"][1], "<b>": 1}]})
    assert "« &lt;b&gt; »" in cf.flag_error_banner_html()


def test_fichier_juste_aucun_bandeau(tmp_path, monkeypatch):
    _use(tmp_path, monkeypatch, EXEMPLE)
    assert cf.flag_error_banner_html() == ""


def test_badge_contient_situation_source_et_gravite(tmp_path, monkeypatch):
    _use(tmp_path, monkeypatch, EXEMPLE)
    html = cf.flag_badge_html("Rosalie Fictive")
    assert 'data-severity="condamnation"' in html
    assert "Créateur condamné" in html
    assert "Condamnée dans une affaire inventée pour les essais." in html
    assert 'href="https://exemple.test/condamnation"' in html
    assert 'target="_blank"' in html
    assert "Créateur mis en cause" in cf.flag_badge_html("LeFauxPseudo")
    assert cf.flag_badge_html("Anatole Personne") == ""


def test_relit_le_fichier_quand_il_change(tmp_path, monkeypatch):
    """Éditer le fichier est pris en compte sans redémarrage (cache sur mtime)."""
    p = _use(tmp_path, monkeypatch, {"flags": []})
    assert cf.flag_error_banner_html() != ""
    p.write_text(json.dumps(EXEMPLE), encoding="utf-8")
    os.utime(p, (1_000_000, 2_000_000))  # mtime distincte, quelle que soit la granularité du disque
    assert cf.flag_for("Rosalie Fictive")
    assert cf.flag_error_banner_html() == ""
    p.unlink()
    assert cf.flag_for("Rosalie Fictive") is None
    assert cf.flag_error_banner_html() != ""


# ---- Les pages de la relecture disent un fichier fautif (SIG-D4) --------------
_PAGES = {
    "/ep": lambda src: review_render.render_episode(src, "ep-001"),
    "/doutes": review_doubts.render_doubts,
    "/doutes?ep=": lambda src: review_doubts.render_doubts(src, ep="ep-001"),
}


@pytest.mark.parametrize("page", _PAGES)
@pytest.mark.parametrize("texte, cause", [
    (None, "FileNotFoundError"),
    ("{ ", "JSONDecodeError"),
    ('{"flags": []}', "forme inattendue"),
    (json.dumps(EXEMPLE), None),
], ids=["absent", "illisible", "refusé", "sain"])
def test_la_page_dit_un_fichier_fautif(tmp_path, monkeypatch, fake_source, page, texte, cause):  # noqa: F811
    p = tmp_path / "signalements.json"
    if texte is not None:
        p.write_text(texte, encoding="utf-8")
    monkeypatch.setattr(cf, "_FLAGS_PATH", p)
    monkeypatch.setattr(cf, "_cache", {})
    review_render._clear_groups_cache()

    rendu = _PAGES[page](fake_source)

    # Le nom de la classe seul figure aussi dans la feuille de style de la page.
    bandeau = 'class="cflag-erreur" role="alert"'
    if cause is None:
        assert bandeau not in rendu
        return
    assert rendu.count(bandeau) == 1
    assert cause in rendu
    assert rendu.index(bandeau) < rendu.index('class="back"')  # en haut, avant le contenu
    assert ".cflag-erreur{" in rendu  # et habillé
