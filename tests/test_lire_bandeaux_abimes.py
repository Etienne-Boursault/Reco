"""Tests du fichier de bandeaux abîmé (F-5, F-2) et de la cause d'une exception imprévue (F-d) sur `tools/lire_bandeaux.py`.

Copiés de la V2 (ménage de sa lecture des bandeaux, 1/12/2026) pour la tranche B3a de la lecture des bandeaux dans la V1.
Les aides (épisode, fichier, doublures) sont celles de `test_lire_bandeaux.py` ; `_en_attente` et la fixture `contenu`
(interrupteur mis), celles de `test_lire_bandeaux_commande.py`.
"""
# ruff: noqa: F811 (la fixture `contenu`, importée de `test_lire_bandeaux_commande`, est demandée par son nom)
from __future__ import annotations

import json

import pytest

import common
import lire_bandeaux as lb
import traiter_nouveaux_episodes as tne
from test_lire_bandeaux import COMMENCEE, SOURCE, URL, _echoue, _episode, _fichier, _lire, _poser
from test_lire_bandeaux_commande import _en_attente, contenu  # noqa: F401

# E-1 (revue de ménage) : un fichier réécrit à la main en Latin-1 (octet 0xE9) n'est pas de l'UTF-8.
LATIN1 = b'{"v": 1, "etat": "sans", "raison": "caf\xe9"}'
ABIMES = ["{pas du json", json.dumps({"v": 1, "etat": "lu"}), "[]", LATIN1]


def _poser_abime(guid: str, abime: str | bytes) -> None:
    if isinstance(abime, bytes):
        chemin = common.bandeaux_path_for(SOURCE, guid)
        chemin.parent.mkdir(parents=True, exist_ok=True)
        chemin.write_bytes(abime)
    else:
        _poser(guid, abime)


# ===== F-5 : un fichier abîmé est relu comme s'il était absent ===============
@pytest.mark.parametrize("abime", ABIMES)
def test_f5_un_fichier_illisible_ou_hors_forme_fait_attendre_l_extraction_et_le_dit(contenu, caplog, abime):
    """F-5 (revue de PR-BANDEAUX, tour 1) : il part pour toujours sans bandeaux s'il n'est jamais relu."""
    _episode(contenu, "yt-a")
    _poser_abime("yt-a", abime)

    with caplog.at_level("WARNING"):
        assert _en_attente()

    assert "yt-a" in caplog.text and "sera relu" in caplog.text


@pytest.mark.parametrize("abime", ABIMES)
def test_f5_un_fichier_abime_est_relu_comme_un_fichier_absent_et_remplace(contenu, abime):
    _episode(contenu, "yt-a")
    _poser_abime("yt-a", abime)

    _, appels = _lire(contenu, une=True)

    assert appels.urls == [URL] and _fichier("yt-a")["etat"] == "lu"
    assert not _en_attente()


@pytest.mark.parametrize("abime", ["{pas du json", LATIN1], ids=["json", "latin1"])
def test_f5_un_fichier_abime_ne_bloque_pas_l_extraction_plus_de_trois_tours(contenu, abime):
    """La propriété de la table : aucun épisode ne bloque l'extraction plus de trois tours, même abîmé au départ."""
    _episode(contenu, "yt-a")
    _poser_abime("yt-a", abime)

    for essais in (1, 2):
        with pytest.raises(ZeroDivisionError):
            _lire(contenu, telecharger=_echoue(ZeroDivisionError("bogue")))
        assert _fichier("yt-a")["essais"] == essais and _en_attente()
    with pytest.raises(ZeroDivisionError):
        _lire(contenu, telecharger=_echoue(ZeroDivisionError("bogue")))

    assert _fichier("yt-a")["etat"] == "sans" and not _en_attente()


def test_f5_une_erreur_d_acces_a_la_lecture_n_est_pas_relue_et_laisse_partir_l_extraction(contenu, caplog, monkeypatch):
    """Si on la relisait et que l'écriture échoue aussi, l'extraction attendrait sans fin : cas gardé comme avant."""
    _episode(contenu, "yt-a")
    _poser("yt-a", {"v": 1, "etat": "lu", "bandeaux": []})
    monkeypatch.setattr(common, "read_json", _echoue(PermissionError("refusé")))

    with caplog.at_level("WARNING"):
        assert not _en_attente()
        assert lb.a_lire(SOURCE, tne._transcrits(SOURCE), tne.load_state(SOURCE)) == []

    assert "yt-a" in caplog.text and "extrait sans bandeaux" in caplog.text and "refusé" in caplog.text


# ===== F-2 : la relecture le dit une fois par état du fichier ================
def test_f2_un_fichier_abime_relu_par_la_relecture_le_dit_une_fois_par_etat_et_sans_dire_extrait(contenu, caplog):
    """F-2 (revue de PR-BANDEAUX, tour 1) : la relecture appelait `bandeaux_lus` pour chaque carte, et « extrait sans
    bandeaux » ne veut rien dire pour elle."""
    _poser("yt-a", "{pas du json")
    _poser("yt-b", "{pas du json")
    with caplog.at_level("WARNING"):
        for _ in range(3):
            assert lb.bandeaux_lus(SOURCE, "yt-a") == [] and lb.fichier_bandeaux(SOURCE, "yt-a") is None
        assert lb.bandeaux_lus(SOURCE, "yt-b") == []
        _poser("yt-a", "[]")  # un autre état du même fichier : on le redit
        assert lb.bandeaux_lus(SOURCE, "yt-a") == []
        assert lb.bandeaux_lus(SOURCE, "yt-a") == []

    lignes = [r.getMessage() for r in caplog.records]
    assert [("yt-a" in m, "yt-b" in m) for m in lignes] == [(True, False), (False, True), (True, False)]
    assert all("lu comme sans bandeaux" in m and "extrait" not in m for m in lignes), lignes
    assert "illisible" in lignes[0] and "hors forme" in lignes[2]


def test_f2_la_raison_fait_partie_de_l_etat_signale_un_fichier_rendu_lisible_sans_changer_de_taille_ni_de_date(
        contenu, caplog, monkeypatch):
    """Revue du ménage, F-5 : un fichier inaccessible rendu lisible par `chmod` garde sa taille et sa date."""
    _poser("yt-a", "[]")
    with caplog.at_level("WARNING"), monkeypatch.context() as m:
        m.setattr(common, "read_json", _echoue(PermissionError("refusé")))
        assert lb.fichier_bandeaux(SOURCE, "yt-a") is None
    with caplog.at_level("WARNING"):
        assert lb.fichier_bandeaux(SOURCE, "yt-a") is None

    lignes = [r.getMessage() for r in caplog.records]
    assert len(lignes) == 2 and "inaccessible" in lignes[0] and "hors forme" in lignes[1], lignes


# ===== F-d : la cause d'une exception imprévue ===============================
def test_f_d_la_cause_d_une_exception_imprevue_reste_dans_la_raison_bornee(contenu):
    """F-d (revue de PR-BANDEAUX, tour 1) : trois tours plus tard, l'épisode était `sans` sans qu'on sache pourquoi."""
    _episode(contenu, "yt-a")

    with pytest.raises(ValueError, match=r"x{50}"):
        _lire(contenu, telecharger=_echoue(ValueError("x" * 1000)))

    fichier = _fichier("yt-a")
    assert fichier["etat"] == "a-reprendre" and fichier["essais"] == 1
    assert fichier["raison"].startswith("lecture interrompue par ValueError : xxx")
    assert len(fichier["raison"]) <= lb.MAX_RAISON


def test_f_d_une_ecriture_qui_echoue_apres_l_exception_laisse_remonter_l_exception_d_origine(contenu, monkeypatch, caplog):
    _episode(contenu, "yt-a")
    ecrire, appels = lb._ecrire, []

    def ecrire_une_fois(source_id, guid, contenu_):
        appels.append(contenu_)
        if len(appels) > 1:
            raise OSError("disque plein")
        ecrire(source_id, guid, contenu_)

    monkeypatch.setattr(lb, "_ecrire", ecrire_une_fois)

    with caplog.at_level("ERROR"), pytest.raises(ZeroDivisionError, match="bogue"):
        _lire(contenu, telecharger=_echoue(ZeroDivisionError("bogue")))

    assert len(appels) == 2  # le début, puis la tentative qui a échoué
    assert _fichier("yt-a")["raison"] == COMMENCEE
    assert "yt-a" in caplog.text and "n'a pas pu être écrite" in caplog.text  # F4 : le repli le dit
