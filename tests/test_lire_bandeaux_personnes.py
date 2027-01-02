"""Tests de `tools/lire_bandeaux.py` pour « BANDEAUX A » (28/12/2026) : les personnes de l'épisode, dont le compte
« @ » n'est pas un bandeau, et les accès inconnus écrits dans le fichier pour la relecture.

Repris de la V1 (PR #297, commit `b75e7fcc`), à part de `test_lire_bandeaux.py` (500 lignes au plus). Les noms
de personne sont inventés.
"""
# ruff: noqa: F811 (la fixture `contenu`, importée de `test_lire_bandeaux`, est demandée par son nom)
from __future__ import annotations

import json
from pathlib import Path

import pytest

import common
import lire_bandeaux as lb
from test_lire_bandeaux import (  # noqa: F401
    SOURCE,
    TEXTE,
    _episode,
    _fichier,
    _lire,
    contenu,
)

ARSLA = "ARSLA\n@ARSLA_"
INVITEE = "LUCIANE VERNOIS\n@LUCIANEVERNOIS"


def _source(racine: Path, monkeypatch, **champs) -> None:
    monkeypatch.setattr(common, "SOURCES_DIR", racine / "sources")
    (racine / "sources").mkdir(exist_ok=True)
    (racine / "sources" / f"{SOURCE}.json").write_text(json.dumps({"id": SOURCE, **champs}), encoding="utf-8")


def _comptes(racine) -> list[str]:
    _lire(racine, parts=[30, 0, 0, 0, 0, 0, 30], textes={0: ARSLA, 6: INVITEE})
    return [b["titre"] for b in _fichier("yt-a")["bandeaux"]]


def test_le_compte_d_une_association_est_garde_celui_de_l_invitee_du_titre_non(contenu, monkeypatch):
    _source(contenu, monkeypatch, hosts=["Gaston Leblanchet"])
    _episode(contenu, "yt-a", title="Un bon moment avec LUCIANE VERNOIS")
    assert _comptes(contenu) == ["ARSLA"]


def test_le_compte_d_un_animateur_reste_ecarte(contenu, monkeypatch):
    _source(contenu, monkeypatch, hosts=["Luciane Vernois"])
    _episode(contenu, "yt-a", title="Un bon moment")
    assert _comptes(contenu) == ["ARSLA"]


def test_les_invites_declares_de_l_episode_comptent_sans_etre_au_titre(contenu, monkeypatch):
    _source(contenu, monkeypatch, hosts=["Gaston Leblanchet"])
    _episode(contenu, "yt-a", title="Un bon moment", guests=["Luciane Vernois"])
    assert _comptes(contenu) == ["ARSLA"]


@pytest.mark.parametrize("champs", [None, {}, {"hosts": []}])
def test_sans_animateurs_connus_aucun_compte_n_est_garde_et_le_journal_le_dit(contenu, monkeypatch, caplog, champs):
    """F22 : une source absente ou sans animateurs, c'est « inconnu », pas « personne » ; on garde la règle d'avant."""
    if champs is not None:
        _source(contenu, monkeypatch, **champs)
    else:
        monkeypatch.setattr(common, "SOURCES_DIR", contenu / "absent")
    _episode(contenu, "yt-a", title="Un bon moment avec LUCIANE VERNOIS")
    with caplog.at_level("WARNING"):
        assert _comptes(contenu) == []
    assert "yt-a" in caplog.text and "animateurs indéterminés" in caplog.text


def test_les_acces_inconnus_vont_dans_le_fichier_pour_la_relecture(contenu):
    _episode(contenu, "yt-a")
    _lire(contenu, parts=[30, 0, 0, 0, 0, 0, 0, 0, 30], textes={0: "MON TITRE\nTARIF SPECIAL", 8: TEXTE})
    fichier = _fichier("yt-a")
    assert fichier["inconnus"] == [{"debut": 0, "titre": "MON TITRE", "texte": "TARIF SPECIAL"}]
    assert fichier["inconnus_total"] == 1
    assert [b["titre"] for b in fichier["bandeaux"]] == ["TASK"]


def test_une_adresse_ecartee_pour_un_invite_va_dans_le_fichier_pour_la_relecture(contenu, monkeypatch):
    """Les personnes de l'épisode servent aussi aux lignes à revoir : sans elles, « Karma » disparaîtrait sans trace."""
    _source(contenu, monkeypatch, hosts=["Gaston Leblanchet"])
    _episode(contenu, "yt-a", title="Un bon moment", guests=["Karim Dupont"])
    _lire(contenu, parts=[30], textes={0: "KARMA\nWWW.KARMA-LEFILM.FR"})
    fichier = _fichier("yt-a")
    assert fichier["bandeaux"] == []
    assert fichier["inconnus"] == [{"debut": 0, "titre": "KARMA", "texte": "WWW.KARMA-LEFILM.FR", "personne": True}]


def test_sans_acces_inconnu_le_fichier_n_en_dit_rien(contenu):
    _episode(contenu, "yt-a")
    _lire(contenu)
    assert "inconnus" not in _fichier("yt-a") and "inconnus_total" not in _fichier("yt-a")


def test_l_ecriture_refuse_un_journal_des_acces_inconnus_hors_forme(contenu):
    """La lecture laisse de côté un journal abîmé ; l'écriture, elle, le refuse : c'est une erreur de programme."""
    with pytest.raises(ValueError, match="hors forme"):
        lb._ecrire(SOURCE, "yt-a", {"v": 1, "etat": "lu", "bandeaux": [], "inconnus": [{"debut": -1, "texte": "X"}],
                                    "inconnus_total": 1})
    assert _fichier("yt-a") is None
