"""Tests de `tools/nouvelle_reco.py` : l'allocation d'une carte.

Décisions d'Étienne du 1/12/2026 (14 h 38 : l'audio et l'écran en parallèle ; 14 h 47 : comparés par leurs plages ;
15 h 48 : « pas d'oeuvre au bandeau sans l'audio ») : les cartes retrouvées à l'audio autour des bandeaux se créent par
`allouer`. Les attendus sont écrits en dur. La réécoute elle-même (fenêtres, choix, secours) est testée dans
`test_reecoute_bandeaux*.py`, et son étape de la chaîne dans `test_rapprochement_*.py`.

Mutations vues rouges (F6), sur le code de `nouvelle_reco.py` :
- `os.link` remplacé par `os.replace` : le fichier existant est remplacé, `test_un_fichier_pris_entre_temps_...` ;
- numéro calculé sur l'`id` seul, ou sur le nom seul : `test_un_fichier_illisible_...` et `test_un_nom_plus_grand_...`.
"""
from __future__ import annotations

import json
import os

import pytest

import common
import nouvelle_reco as nr

SOURCE = "demo-source"
GUID = "yt-a"


@pytest.fixture
def depot(tmp_path, monkeypatch):
    """Une carte de l'audio (`0001.json`) pour l'épisode `yt-a`."""
    monkeypatch.setattr(common, "RECOS_DIR", tmp_path / "recos")
    _carte("0001", "ds-0001", "Mortel", "00:10:30")
    return tmp_path


def _carte(nom: str, rid: str, titre: str, minutage: str, **champs):
    dossier = common.recos_dir_for(SOURCE)
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"{nom}.json"
    chemin.write_text(json.dumps({"id": rid, "sourceId": SOURCE, "episodeGuid": GUID, "title": titre,
                                  "timestamp": minutage, "status": "draft", **champs}), encoding="utf-8")
    return chemin


def _fiches() -> dict[str, dict]:
    return {p.name: json.loads(p.read_text(encoding="utf-8")) for p in sorted(common.recos_dir_for(SOURCE).glob("*.json"))}


# ===== l'allocation ==========================================================
def test_une_carte_neuve_prend_le_numero_suivant_avec_le_stub_de_add_reco(depot):
    new_id, chemin = nr.allouer(SOURCE, GUID)

    assert (new_id, chemin.name) == ("ds-0002", "0002.json")
    assert json.loads(chemin.read_text(encoding="utf-8")) == {
        "id": "ds-0002", "sourceId": SOURCE, "episodeGuid": GUID, "title": "Nouvelle reco",
        "types": ["autre"], "status": "draft", "extractors": ["manual"]}
    assert list(common.recos_dir_for(SOURCE).glob("*.tmp")) == []


def test_les_champs_priment_sur_le_stub(depot):
    _, chemin = nr.allouer(SOURCE, GUID, {"title": "Fiascorama", "extractors": ["bandeau"]})

    fiche = json.loads(chemin.read_text(encoding="utf-8"))
    assert (fiche["title"], fiche["extractors"], fiche["types"]) == ("Fiascorama", ["bandeau"], ["autre"])


def test_un_fichier_illisible_ne_fausse_pas_le_numero_et_reste_intact(depot):
    """3402.json est illisible, 3401 est lisible et plus grand que tout : la carte part en 3403, 3402 n'est pas touché."""
    _carte("3401", "ds-3401", "Autre", "00:00:01")
    illisible = common.recos_dir_for(SOURCE) / "3402.json"
    illisible.write_bytes(b"{pas du json \xff")
    avant = illisible.read_bytes()

    new_id, chemin = nr.allouer(SOURCE, GUID)

    assert (new_id, chemin.name) == ("ds-3403", "3403.json")
    assert illisible.read_bytes() == avant


def test_un_nom_plus_grand_que_l_id_compte(depot):
    """3405.json porte l'id 3401 : la carte part en 3406, pas en 3402."""
    _carte("3405", "ds-3401", "Décalée", "00:00:01")

    assert nr.allouer(SOURCE, GUID)[0] == "ds-3406"


def test_un_id_plus_grand_que_le_nom_compte(depot):
    _carte("0003", "ds-0009", "Décalée", "00:00:01")

    assert nr.allouer(SOURCE, GUID)[0] == "ds-0010"


@pytest.mark.parametrize("contenu", ['{"id": "ds-pasunnombre"}', '{"id": 7}', '["liste"]', '{"id": "xx-0050"}'],
                         ids=["id-non-numerique", "id-non-texte", "pas-un-objet", "autre-prefixe"])
def test_un_id_inutilisable_ne_compte_pas(depot, contenu):
    (common.recos_dir_for(SOURCE) / "zzz.json").write_text(contenu, encoding="utf-8")

    assert nr.allouer(SOURCE, GUID)[0] == "ds-0002"


def test_un_fichier_pris_entre_temps_n_est_jamais_remplace_et_le_journal_le_dit(depot, monkeypatch, caplog):
    """Un autre écrivain a pris 0002.json entre le calcul du numéro et la création : on prend 0003."""
    pris = _carte("0002", "ds-0002", "Prise", "00:00:01")
    avant = pris.read_bytes()
    numeros = iter([1, 2])  # le calcul est périmé : le plus grand numéro vu est 1, alors que 0002 existe déjà
    monkeypatch.setattr(nr, "_plus_grand_numero", lambda *_a: next(numeros))

    with caplog.at_level("WARNING"):
        new_id, chemin = nr.allouer(SOURCE, GUID)

    assert (new_id, chemin.name) == ("ds-0003", "0003.json")
    assert pris.read_bytes() == avant
    assert "0002.json existe déjà" in caplog.text


def test_une_ecriture_qui_echoue_ne_laisse_ni_fichier_ni_reste(depot, monkeypatch):
    avant = set(_fiches())

    def boom(_fd):
        raise OSError("disque plein")

    monkeypatch.setattr(os, "fsync", boom)
    with pytest.raises(OSError, match="disque plein"):
        nr.allouer(SOURCE, GUID)

    assert set(_fiches()) == avant
    assert list(common.recos_dir_for(SOURCE).glob("*.tmp")) == []
