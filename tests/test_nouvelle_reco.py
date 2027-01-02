"""Tests de `tools/nouvelle_reco.py` : l'allocation d'une carte.

Décisions d'Étienne du 1/12/2026 (14 h 38 : l'audio et l'écran en parallèle ; 14 h 47 : comparés par leurs plages ;
15 h 48 : « pas d'oeuvre au bandeau sans l'audio ») : les cartes retrouvées à l'audio autour des bandeaux se créent par
`allouer`. Les attendus sont écrits en dur. La réécoute elle-même (fenêtres, choix, secours) est testée dans
`test_reecoute_bandeaux*.py`, et son étape de la chaîne dans `test_rapprochement_*.py`.

Copie de `tests/test_nouvelle_reco.py` de la V1 (adaptée : voir la fin du fichier pour ce que la V2 ajoute).

Mutations vues rouges (F6), sur le code de `nouvelle_reco.py` :
- `os.link` remplacé par `os.replace` : le fichier existant est remplacé, `test_un_fichier_pris_entre_temps_...` ;
- numéro calculé sur l'`id` seul, ou sur le nom seul : `test_un_fichier_illisible_...` et `test_un_nom_plus_grand_...`.
"""
from __future__ import annotations

import json
import os

import pytest

import common
import extract_recos
import garde_ecriture
import nouvelle_reco as nr
import traiter_nouveaux_episodes as tne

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


# ===== JUMELLE-A, A3b : la numérotation de la V2, la garde M-05, `relu`, l'index ===================================
# Décisions du 1/12/2026 (plan de la jumelle, R-3 et R-7). Attendus écrits en dur.
#
# Mutations vues rouges (F6) :
# - `garde_ecriture.exiger` retirée d'`allouer` : `test_m05_...` ;
# - `_next_reco_index` qui ne lit plus que le nom (l'ancienne règle) : `test_la_meme_numerotation_...` (cas `id-plus-grand`) ;
# - `_plus_grand_numero` qui ne lit plus que le nom : le même test ;
# - `_plus_grand_numero` qui ne lit plus que l'`id` : `test_un_nom_plus_grand_que_l_id_compte` (de la V1) ;
# - `relu` qui accepte une liste vide : `test_relu_...` ;
# - l'index qui garde les cartes `extractors == ["bandeau"]` : `test_l_index_des_cartes_...` ;
# - `a_finaliser` qui juge sur « aucun brouillon » sans exiger de recos : `test_a_finaliser_suit_relu`.
@pytest.mark.parametrize("fichiers, attendu", [
    ({}, 1),
    ({"0001": "ds-0001", "0002": "ds-0002", "0003": "ds-0003"}, 4),
    ({"0001": "ds-0001", "0005": "ds-0005"}, 6),
    ({"note-42": None, "manual": None, "take-99": None, "0005": "ds-0005"}, 6),  # un nom qui ne commence pas par un nombre
    ({"0003": "ds-0009"}, 10),  # le nom (3) et l'`id` (9) se contredisent : les deux prennent le plus grand, 10
], ids=["vide", "suite", "trou", "noms-etrangers", "id-plus-grand"])
def test_la_meme_numerotation_par_allouer_et_par_l_extraction(depot, fichiers, attendu):
    """Une seule règle (F2, revue de JUMELLE-A, tour 1) : `allouer` et `_next_reco_index` lisent le nom ET l'`id`, et donnent
    le même prochain numéro, même quand ils se contredisent (sinon une carte `0003.json` d'`id` `ds-0009` donnerait deux `ds-0009`)."""
    (common.recos_dir_for(SOURCE) / "0001.json").unlink()
    for nom, rid in fichiers.items():
        _carte(nom, rid or f"ds-{nom}", "x", "00:00:01")
    extraction = extract_recos._next_reco_index(SOURCE)

    new_id, chemin = nr.allouer(SOURCE, GUID)

    assert (extraction, new_id, chemin.name) == (attendu, f"ds-{attendu:04d}", f"{attendu:04d}.json")


def test_m05_la_garde_d_ecriture_refuse_avant_tout_effet(depot, monkeypatch):
    """Sous la garde, hors relecture et hors tour de la chaîne (G5), `allouer` refuse : ni dossier créé, ni fiche, ni reste."""
    monkeypatch.setattr(common, "CONTENT_DIR", depot)  # les recos sont sous le dossier gardé
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    monkeypatch.delenv("RECO_TOUR_VERROU", raising=False)
    monkeypatch.setattr(garde_ecriture, "role_tenu", lambda: None)
    avant = _fiches()

    with pytest.raises(garde_ecriture.EcritureRefusee):
        nr.allouer(SOURCE, GUID)
    with pytest.raises(garde_ecriture.EcritureRefusee):
        nr.allouer("autre-source", GUID)  # sa source n'existe pas : aucun dossier ne doit naître avant la garde

    assert _fiches() == avant
    assert not (depot / "recos" / "autre-source").exists()
    assert list(common.recos_dir_for(SOURCE).glob("*.tmp")) == []


def test_m05_le_serveur_de_relecture_ecrit(depot, monkeypatch):
    """G2 : la relecture (rôle `server`) passe : le bouton `/add-reco` n'est pas bloqué par la garde."""
    monkeypatch.setattr(common, "CONTENT_DIR", depot)
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    monkeypatch.setattr(garde_ecriture, "role_tenu", lambda: "server")

    assert nr.allouer(SOURCE, GUID)[1].name == "0002.json"


@pytest.mark.parametrize("recos, attendu", [
    ([], False),
    ([{"status": "auto"}, {"status": "discarded"}], True),
    ([{"status": "validated"}], True),
    ([{"status": "auto"}, {"status": "draft"}], False),
    ([{"status": "auto"}, {}], False),  # sans statut : brouillon
])
def test_relu_une_reco_en_brouillon_ou_sans_statut_empeche(recos, attendu):
    assert nr.relu(recos) is attendu


@pytest.mark.parametrize("statuts, attendu", [([], False), (["auto"], True), (["draft"], False), (["auto", "draft"], False),
                                              (["validated", "discarded"], True)])
def test_a_finaliser_suit_relu(monkeypatch, statuts, attendu):
    """`a_finaliser` attend l'épisode exactement quand `relu` est faux : une seule règle (F2)."""
    recos = [{"status": s} for s in statuts]
    monkeypatch.setattr(tne, "_youtube_episodes", lambda _s: [("chemin", {"guid": GUID})])
    monkeypatch.setattr(tne, "_recos_de", lambda _s, _g: recos)

    assert bool(tne.a_finaliser(SOURCE, {"finalized": []})) is attendu  # attendu en dur, pas calculé par `relu`
    assert tne.a_finaliser(SOURCE, {"finalized": [GUID]}) == []


def test_l_index_des_cartes_de_l_extraction_ignore_les_cartes_de_bandeau(depot):
    """Une reco de l'audio ré-extraite ne se verse pas dans la carte de bandeau de même titre."""
    audio = common.recos_dir_for(SOURCE) / "0001.json"  # « Mortel », sans `extractors`
    _carte("0002", "ds-0002", "Mortel", "00:10:31", extractors=["bandeau"])
    _carte("0003", "ds-0003", "Fiascorama", "00:20:00", extractors=["bandeau"])
    _carte("0004", "ds-0004", "Fiascorama", "00:20:00", extractors=["bandeau", "autre"])

    index = extract_recos._build_existing_index(SOURCE)

    assert index == {(GUID, "mortel"): [audio], (GUID, "fiascorama"): [common.recos_dir_for(SOURCE) / "0004.json"]}
