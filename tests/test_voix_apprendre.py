"""Tests de `tools/voix_apprendre.py` : centres robustes, apprentissage d'une saison, fichier des références (PR-VOIX, tranche B, 15/12/2026).

Plan § 3 (« Le modèle et les références ») et § 5. Sans torch : un encodeur factice qui range un son plat dans deux familles.
Attendus écrits en dur. Test voisin cherché avant d'en écrire un : `test_voix.py` (le fichier des cartes) ; il ne pouvait pas
l'étendre : ici ni carte ni calcul d'épisode, des références par saison.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

import common
import voix_apprendre as va


@pytest.fixture
def monde(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    for nom, dossier in (("OUTPUT_DIR", "output"), ("AUDIO_DIR", "output/audio"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    return tmp_path


REFERENCES = "output/audio/voix-references/src"  # le son des références ; « output/audio/src » est celui de l'étape `voix`


def _episode(monde: Path, guid: str, saison: int = 6, *, son: bool = True, dossier: str = REFERENCES) -> Path:
    (monde / "episodes/src").mkdir(parents=True, exist_ok=True)
    (monde / "episodes/src" / f"{guid}.json").write_text(json.dumps({"guid": guid, "season": saison}), encoding="utf-8")
    (monde / dossier).mkdir(parents=True, exist_ok=True)
    fichier = monde / dossier / f"{common.slugify(guid)}.mp3"
    if son:
        fichier.write_bytes(b"x")
    return fichier


def _recos(monde: Path, guid: str, par: str | None, t: str, n: int, depart: int = 0, status: str = "validated") -> None:
    (monde / "recos/src").mkdir(parents=True, exist_ok=True)
    for i in range(depart, depart + n):
        doc = {"id": f"{guid}-{par}-{i}", "episodeGuid": guid, "timestamp": t, "status": status,
               **({"recommendedBy": par} if par else {})}
        (monde / "recos/src" / f"{guid}-{status}-{i}-{common.slugify(par or 'x')}.json").write_text(json.dumps(doc), encoding="utf-8")


def _lire_son(_chemin: Path) -> np.ndarray:
    """60 s : valeur 1 avant 35 s, valeur 2 ensuite."""
    return np.where(np.arange(16000 * 60) < 16000 * 35, 1.0, 2.0).astype(np.float32)


def _encoder(lot: np.ndarray) -> np.ndarray:
    return np.where((lot.mean(axis=1) < 1.5)[:, None], [[1.0, 0.0]], [[0.0, 1.0]])


def test_centre_robuste_ecarte_les_empreintes_eloignees() -> None:
    e = np.array([[1.0, 0.0]] * 6 + [[0.0, 1.0]] * 4)  # la moyenne normalisée (0,83 ; 0,55) n'est la voix de personne
    np.testing.assert_allclose(va.centre_robuste(e), [1.0, 0.0], atol=1e-9)


def test_centre_robuste_rend_une_norme_1() -> None:
    c30 = [np.cos(np.pi / 6), np.sin(np.pi / 6)]
    e = np.array([c30, [c30[0], -c30[1]]] * 3)  # deux voix à ±30° : leur moyenne est (0,866 ; 0)
    np.testing.assert_allclose(va.centre_robuste(e), [1.0, 0.0], atol=1e-9)


def test_apprendre_une_saison_garde_les_deux_animateurs_et_ignore_le_reste(monde: Path) -> None:
    son = _episode(monde, "g1")
    _episode(monde, "g2", saison=5)  # une autre saison : son son n'est pas lu
    _recos(monde, "g1", "Kyan Khojandi", "0:00:20", 12)
    _recos(monde, "g1", "Navo", "0:00:40", 11)
    _recos(monde, "g1", "Kyan Khojandi & Navo", "0:00:40", 5)  # deux recommandeurs : pas une voix connue
    _recos(monde, "g1", "Albert Dupontel", "0:00:40", 5)
    _recos(monde, "g1", None, "0:00:20", 5)  # sans recommandeur : rien à apprendre
    _recos(monde, "g2", "Navo", "0:00:40", 5)
    entree, sons = va.apprendre("src", 6, lire_son=_lire_son, encoder=_encoder)
    assert entree["centres"] == {"Kyan": [1.0, 0.0], "Navo": [0.0, 1.0]}
    assert entree["fenetres"] == {"Kyan": 12, "Navo": 11}
    assert entree["episodes"] == ["g1"] and sons == [son]
    assert entree["similarite_kyan_navo"] == 0.0


def test_le_refus_compte_les_fenetres_pas_les_episodes(monde: Path) -> None:
    for g, n in (("g1", 5), ("g2", 4), ("g3", 20)):
        _episode(monde, g)
        _recos(monde, g, "Kyan Khojandi", "0:00:20", n)
    _recos(monde, "g3", "Navo", "0:00:40", 10)  # pile le minimum : accepté
    with pytest.raises(va.ReferencesInsuffisantes) as e:
        va.apprendre("src", 6, lire_son=_lire_son, encoder=_encoder, minimum=30)
    assert "Kyan 29" in str(e.value) and "Navo 10" in str(e.value) and "sur 3 épisodes" in str(e.value)
    entree, _ = va.apprendre("src", 6, lire_son=_lire_son, encoder=_encoder)
    assert entree["fenetres"] == {"Kyan": 29, "Navo": 10}
    (monde / "recos/src/g3-validated-9-navo.json").unlink()  # 9 fenêtres : un de moins que le minimum
    with pytest.raises(va.ReferencesInsuffisantes, match="Navo 9"):
        va.apprendre("src", 6, lire_son=_lire_son, encoder=_encoder)


def test_deux_sons_pour_un_episode_sont_refuses(monde: Path) -> None:
    _episode(monde, "g1")
    (monde / REFERENCES / "g1-yt.m4a").write_bytes(b"x")
    with pytest.raises(va.ReferencesInsuffisantes, match="plusieurs sons"):
        va.apprendre("src", 6, lire_son=_lire_son, encoder=_encoder)


def test_seules_les_recos_validees_comptent_pas_les_brouillons_ni_les_cartes_ecartees(monde: Path) -> None:
    _episode(monde, "g1")
    _recos(monde, "g1", "Kyan Khojandi", "0:00:20", 10)
    _recos(monde, "g1", "Navo", "0:00:40", 10)
    _recos(monde, "g1", "Navo", "0:00:20", 7, status="draft")  # un recommandeur proposé par l'IA, que personne n'a confirmé
    _recos(monde, "g1", "Navo", "0:00:20", 7, status="discarded")  # un faux positif écarté
    (monde / "recos/src/g1-sans-statut.json").write_text(  # sans statut : brouillon (défaut du schéma)
        json.dumps({"id": "x", "episodeGuid": "g1", "timestamp": "0:00:20", "recommendedBy": "Kyan Khojandi"}), encoding="utf-8")
    entree, _ = va.apprendre("src", 6, lire_son=_lire_son, encoder=_encoder)
    assert entree["fenetres"] == {"Kyan": 10, "Navo": 10}


def test_l_apprentissage_ne_lit_que_le_dossier_des_references_et_n_efface_que_ce_qu_il_a_pris(monde: Path) -> None:
    """Un épisode dont le son attend l'étape `voix` (dossier ordinaire) n'est ni lu ni effacé (revue de PR-VOIX, constat 4)."""
    pris = _episode(monde, "g1")
    attente = _episode(monde, "g2", dossier="output/audio/src")  # son de l'étape, sans copie dans les références
    doublon = _episode(monde, "g1", dossier="output/audio/src")  # même épisode : son de l'étape ET son de référence
    for g in ("g1", "g2"):
        _recos(monde, g, "Kyan Khojandi", "0:00:20", 12)
        _recos(monde, g, "Navo", "0:00:40", 11)
    lus: list[Path] = []
    entree, sons = va.apprendre("src", 6, lire_son=lambda p: lus.append(p) or _lire_son(p), encoder=_encoder)
    assert lus == [pris] and sons == [pris] and entree["episodes"] == ["g1"]
    assert entree["fenetres"] == {"Kyan": 12, "Navo": 11}
    va.enregistrer("src", 6, entree, sons)
    assert not pris.exists() and attente.exists() and doublon.exists()


def test_enregistrer_refuse_un_son_hors_du_dossier_des_references_avant_d_ecrire(monde: Path) -> None:
    attente = _episode(monde, "g1", dossier="output/audio/src")
    with pytest.raises(va.ReferencesInsuffisantes, match="hors de"):
        va.enregistrer("src", 6, {"centres": {"Kyan": [1.0, 0.0]}}, [attente])
    assert attente.exists() and not (monde / "output/voix/references/src.json").exists()


def test_enregistrer_ecrit_en_lf_relit_puis_efface_le_son(monde: Path) -> None:
    son = _episode(monde, "g1")
    entree = {"centres": {"Kyan": [1.0, 0.0]}, "episodes": ["g1"], "fenetres": {"Kyan": 12}, "similarite_kyan_navo": 0.0}
    va.enregistrer("src", 6, entree, [son])
    octets = (monde / "output/voix/references/src.json").read_bytes()
    assert b"\r" not in octets and json.loads(octets)["saisons"]["6"] == entree
    assert not son.exists()


def test_un_fichier_relu_autrement_qu_ecrit_garde_le_son(monde: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    son = _episode(monde, "g1")
    vrai = common.atomic_write_text
    monkeypatch.setattr(common, "atomic_write_text", lambda p, texte, **kw: vrai(p, texte.replace("1.0", "9.0"), **kw))
    with pytest.raises(va.ReferencesInsuffisantes, match="son gardé"):
        va.enregistrer("src", 6, {"centres": {"Kyan": [1.0]}}, [son])
    assert son.exists()


def test_charger_references_prend_la_saison_la_plus_proche_en_dessous(monde: Path) -> None:
    va.enregistrer("src", 3, {"centres": {"Kyan": [3.0, 0.0]}}, [])
    va.enregistrer("src", 6, {"centres": {"Kyan": [6.0, 0.0]}}, [])
    assert va.charger_references("src", 6)[1] == 6
    assert va.charger_references("src", 5)[1] == 3
    centres, saison = va.charger_references("src", 7)
    assert saison == 6 and centres["Kyan"].tolist() == [6.0, 0.0]
    with pytest.raises(va.ReferencesInsuffisantes, match="saison 2"):
        va.charger_references("src", 2)
