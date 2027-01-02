"""Tests de la fusion des candidates (`tools/fusion_candidates.py`, PR-EXTRACTION, T1b).

Demandé par Étienne le 2026-11-27 sur S6-E11 : l'album « Karma » de Bigflo & Oli et le film « Karma »
de Guillaume Canet, cités à quelques secondes d'écart, fusionnaient en une seule carte avant l'écriture.
Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import json
import logging

import pytest

import extract_recos
from fusion_candidates import choisir_carte, fusionner_candidates, types_fusionnes

ALBUM = {"title": "Karma", "types": ["album"], "creator": "Bigflo & Oli", "timestamp": "00:00:26"}
FILM = {"title": "Karma", "types": ["film"], "creator": "Guillaume Canet", "timestamp": "00:00:37"}
SANS_CREATEUR = {"title": "Karma", "types": ["film"], "timestamp": "00:00:50"}


def _copie(*recos: dict) -> list[dict]:
    return [{**r, "types": list(r["types"])} for r in recos]


def _lignes(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records]


# ===== Entre candidates ====================================================
def test_karma_album_et_film_donnent_deux_cartes():
    out = fusionner_candidates(_copie(ALBUM, FILM))
    assert [(r["types"], r["creator"]) for r in out] == [
        (["album"], "Bigflo & Oli"), (["film"], "Guillaume Canet")]


def test_jupiter_trois_mentions_donnent_une_carte_au_premier_minutage(caplog):
    recos = [{"title": "Jupiter", "types": ["film"], "timestamp": ts}
             for ts in ("00:14:21", "01:08:13", "01:23:39")]
    with caplog.at_level(logging.INFO):
        out = fusionner_candidates(recos)
    assert len(out) == 1
    assert out[0]["timestamp"] == "00:14:21"
    fusions = [ligne for ligne in _lignes(caplog) if "Fusion" in ligne]
    assert len(fusions) == 2  # une ligne par fusion, pas une par carte écrite
    assert "01:08:13" in fusions[0] and "01:23:39" in fusions[1]
    assert all("Jupiter" in ligne and "film" in ligne for ligne in fusions)


@pytest.mark.parametrize(("premier", "second", "attendu"), [
    ("citation", "reco", "reco"), ("reco", "citation", "reco"), ("citation", "citation", "citation"),
    (None, "citation", "citation"), ("citation", None, "citation"), (None, None, None)])
def test_une_reco_l_emporte_sur_la_citation_de_la_meme_oeuvre(premier, second, attendu):
    # Consigne v6 (PR V1 #295) : un morceau qui cite l'œuvre en passant n'efface pas la reco d'un autre.
    recos = [{**r, **({"kind": k} if k else {})} for r, k in zip(_copie(FILM, FILM), (premier, second), strict=True)]
    (sortie,) = fusionner_candidates(recos)
    assert sortie.get("kind") == attendu


def test_candidate_sans_createur_face_aux_deux_karma_reste_a_part(caplog):
    with caplog.at_level(logging.INFO):
        out = fusionner_candidates(_copie(ALBUM, FILM, SANS_CREATEUR))
    assert [r.get("creator") for r in out] == ["Bigflo & Oli", "Guillaume Canet", None]
    assert out[2]["timestamp"] == "00:00:50"
    a_part = [ligne for ligne in _lignes(caplog) if "à part" in ligne]
    assert a_part == [(
        "Candidate « Karma » mise à part (minutage 00:00:50) : elle peut rejoindre "
        "album de Bigflo & Oli (00:00:26) et film de Guillaume Canet (00:00:37), distincts entre eux.")]
    assert not [ligne for ligne in _lignes(caplog) if "Fusion" in ligne]


def test_une_candidate_ambigue_ne_fusionne_avec_aucune_oeuvre_du_passage():
    # Un second « Karma » sans créateur ne rejoint ni l'album ni le film : il reste à part, mais identique à
    # la première ambiguë il ne fait qu'une sortie avec elle (ménage de PR-EXTRACTION, 30/11/2026), au
    # premier minutage ; sinon, au rejeu, la règle M1 les renverrait toutes deux vers la première.
    tard = {**SANS_CREATEUR, "timestamp": "00:09:00"}
    out = fusionner_candidates(_copie(ALBUM, FILM, SANS_CREATEUR, tard))
    assert [r["timestamp"] for r in out] == ["00:00:26", "00:00:37", "00:00:50"]


def test_la_seconde_ambigue_identique_n_ecrit_pas_mise_a_part_mais_seulement_fondue(caplog):
    # Revue du ménage, F-2 : le journal écrivait deux « mise à part » puis « fondu » pour la même candidate.
    tard = {**SANS_CREATEUR, "timestamp": "00:09:00"}
    with caplog.at_level(logging.INFO):
        fusionner_candidates(_copie(ALBUM, FILM, SANS_CREATEUR, tard))
    assert [ligne for ligne in _lignes(caplog) if "à part" in ligne] == [(
        "Candidate « Karma » mise à part (minutage 00:00:50) : elle peut rejoindre "
        "album de Bigflo & Oli (00:00:26) et film de Guillaume Canet (00:00:37), distincts entre eux.")]
    assert [ligne for ligne in _lignes(caplog) if "Fusion" in ligne] == [
        "Fusion de deux candidates « Karma » (types film ; minutages 00:00:50 gardé, 00:09:00 fondu).",
    ]


def test_autre_ne_distingue_pas_deux_ambigues_identiques():
    # Revue du ménage, F-3 : « autre » n'est jamais une preuve (`types_fusionnes`, `oeuvres_distinctes`).
    avec_autre = {**SANS_CREATEUR, "types": ["film", "autre"], "timestamp": "00:09:00"}
    out = fusionner_candidates(_copie(ALBUM, FILM, SANS_CREATEUR, avec_autre))
    assert [r["timestamp"] for r in out] == ["00:00:26", "00:00:37", "00:00:50"]


def test_deux_ambigues_differentes_restent_deux_sorties():
    # Même titre, types différents : ce ne sont pas deux fois la même œuvre sans créateur.
    livre = {"title": "Karma", "types": ["livre"], "timestamp": "00:09:00"}
    out = fusionner_candidates(_copie(ALBUM, FILM, SANS_CREATEUR, livre))
    assert [r["timestamp"] for r in out] == ["00:00:26", "00:00:37", "00:00:50", "00:09:00"]


def test_une_candidate_qui_ne_rejoint_que_l_ambigue_reste_a_part():
    # « Karma » livre de Dupont n'est compatible qu'avec l'ambiguë (film sans créateur) : si l'ambiguë
    # était un groupe, elle s'y fondrait. Elle ouvre sa propre carte.
    dupont = {"title": "Karma", "types": ["livre"], "creator": "Dupont", "timestamp": "00:01:30"}
    out = fusionner_candidates(_copie(ALBUM, FILM, SANS_CREATEUR, dupont))
    assert [r["timestamp"] for r in out] == ["00:00:26", "00:00:37", "00:00:50", "00:01:30"]


def test_groupes_une_candidate_est_jugee_contre_chaque_membre_pas_contre_l_union():
    # Le groupe (livre sans créateur + film de Canet) a pour union de types {livre, film} : « Dupont »
    # en livre y paraîtrait compatible. Contre le film de Canet, il est distinct (type et créateur).
    out = fusionner_candidates([
        {"title": "Karma", "types": ["livre"]},
        {"title": "Karma", "types": ["film"], "creator": "Guillaume Canet"},
        {"title": "Karma", "types": ["livre"], "creator": "Dupont"},
    ])
    assert len(out) == 2
    assert out[0]["types"] == ["livre", "film"]
    assert out[1]["creator"] == "Dupont"


def test_karma_sans_createur_ne_donne_pas_ses_types_a_l_album_qu_elle_rejoint():
    # Scénario 1 de la revue (T1-E1) : le film sans créateur rejoint l'album, il ne lui ajoute pas le type
    # « film » : sinon le film de Canet s'y recollerait à l'écriture (types « proches »).
    sans = {"title": "Karma", "types": ["film"], "timestamp": "00:00:30"}
    out = fusionner_candidates(_copie(ALBUM, sans, FILM))
    assert [(r["types"], r["creator"]) for r in out] == [
        (["album"], "Bigflo & Oli"), (["film"], "Guillaume Canet")]


def test_types_fusionnes_n_ajoute_pas_autre_quand_la_base_a_un_createur_et_pas_l_autre():
    # Voulu, jamais joué (ménage de PR-EXTRACTION) : sans créateur, « autre » n'est pas une preuve de plus.
    base = {"title": "Karma", "types": ["album"], "creator": "Bigflo & Oli"}
    assert types_fusionnes(base, {"title": "Karma", "types": ["autre"]}) == ["album"]
    # Avec un créateur de part et d'autre, « autre » s'ajoute comme tout type.
    assert types_fusionnes(base, {"title": "Karma", "types": ["autre"], "creator": "Bigflo & Oli"}) == [
        "album", "autre"]


def test_fusion_complete_les_champs_et_unit_les_types():
    out = fusionner_candidates([
        {"title": "Dune", "types": ["livre"], "timestamp": "00:01:00"},
        {"title": "DUNE", "types": ["film"], "creator": "Villeneuve", "timestamp": "00:02:00"},
    ])
    assert out == [{"title": "Dune", "types": ["livre", "film"], "creator": "Villeneuve",
                    "timestamp": "00:01:00"}]


# ===== Contre les cartes déjà écrites ======================================
def _carte(nom: str, reco: dict):
    from pathlib import Path
    return Path(nom), {"episodeGuid": "EP001", **reco}


def test_candidate_film_complete_la_carte_film(tmp_path):
    album, film = _carte("0001.json", ALBUM), _carte("0002.json", FILM)
    assert choisir_carte({"title": "Karma", "types": ["film"], "creator": "Canet"}, [album, film]) == film[0]


def test_candidate_sans_createur_face_aux_deux_cartes_reste_a_part(caplog):
    album, film = _carte("0001.json", ALBUM), _carte("0002.json", FILM)
    with caplog.at_level(logging.INFO):
        assert choisir_carte({"title": "Karma", "types": ["film"], "timestamp": "00:00:50"},
                             [album, film]) is None
    a_part = [ligne for ligne in _lignes(caplog) if "à part" in ligne]
    assert a_part == [(
        "Candidate « Karma » mise à part (minutage 00:00:50) : elle peut rejoindre "
        "0001.json (album de Bigflo & Oli (00:00:26)) et 0002.json (film de Guillaume Canet (00:00:37)), "
        "distincts entre eux.")]


def test_une_ambigue_avec_autre_retrouve_la_carte_ambigue_sans_autre():
    # Revue du ménage, F-3, côté M1 : au rejeu, {film, autre} sans créateur est la carte {film} déjà écrite.
    album, film, sans = (_carte("0001.json", ALBUM), _carte("0002.json", FILM),
                         _carte("0003.json", SANS_CREATEUR))
    candidate = {"title": "Karma", "types": ["film", "autre"], "timestamp": "00:09:00"}
    assert choisir_carte(candidate, [album, film, sans]) == sans[0]


def test_deux_cartes_non_distinctes_la_candidate_rejoint_la_premiere():
    a, b = _carte("0001.json", FILM), _carte("0002.json", {**FILM, "creator": "Canet"})
    assert choisir_carte({"title": "Karma", "types": ["film"]}, [a, b]) == a[0]


def test_candidate_distincte_de_toutes_les_cartes_en_ouvre_une_nouvelle():
    assert choisir_carte({"title": "Karma", "types": ["livre"], "creator": "Dupont"},
                         [_carte("0001.json", ALBUM), _carte("0002.json", FILM)]) is None


# ===== Par _persist_recos ==================================================
def _ecrire(tmp_source, nom: str, reco: dict, numero: int) -> None:
    carte = {"id": f"ubm-{numero:04d}", "sourceId": tmp_source.source_id, "episodeGuid": tmp_source.guid,
             "links": [], "status": "draft", "extractionHistory": [], **reco}
    (tmp_source.recos_dir / nom).write_text(json.dumps(carte), encoding="utf-8")


def _persister(tmp_source, bruts: list[dict]) -> int:
    return extract_recos._persist_recos(tmp_source.source_id, tmp_source.guid, bruts, "anthropic")


def _cartes(tmp_source) -> list[dict]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(tmp_source.recos_dir.glob("*.json"))]


@pytest.fixture
def deux_karma(tmp_source):
    _ecrire(tmp_source, "0001.json", {"title": "Karma", "types": ["album"], "creator": "Bigflo & Oli"}, 1)
    _ecrire(tmp_source, "0002.json", {"title": "Karma", "types": ["film"], "creator": "Guillaume Canet"}, 2)
    return tmp_source


def test_l_index_garde_toutes_les_cartes_d_un_meme_episode_et_titre(deux_karma):
    idx = extract_recos._build_existing_index(deux_karma.source_id)
    assert [p.name for p in idx[(deux_karma.guid, "karma")]] == ["0001.json", "0002.json"]


def test_une_candidate_film_complete_la_carte_film_sans_en_creer(deux_karma):
    n = _persister(deux_karma, [{"title": "Karma", "type": "film", "creator": "Guillaume Canet",
                                 "year": 2024}])
    cartes = _cartes(deux_karma)
    assert n == 1 and len(cartes) == 2
    assert "year" not in cartes[0] and cartes[1]["year"] == 2024


def test_une_candidate_ambigue_devient_une_troisieme_carte(deux_karma, caplog):
    with caplog.at_level(logging.INFO):
        n = _persister(deux_karma, [{"title": "Karma", "type": "film", "timestamp": "00:00:50"}])
    cartes = _cartes(deux_karma)
    assert n == 1 and len(cartes) == 3
    assert cartes[2]["id"] == "ubm-0003" and "creator" not in cartes[2]
    assert len([ligne for ligne in _lignes(caplog) if "à part" in ligne]) == 1


def test_karma_album_et_film_ecrits_ensemble_donnent_deux_cartes(tmp_source):
    n = _persister(tmp_source, [
        {"title": "Karma", "type": "album", "creator": "Bigflo & Oli", "timestamp": "00:00:26"},
        {"title": "Karma", "type": "film", "creator": "Guillaume Canet", "timestamp": "00:00:37"},
    ])
    assert n == 2
    assert [(c["types"], c["timestamp"]) for c in _cartes(tmp_source)] == [
        (["album"], "00:00:26"), (["film"], "00:00:37")]


# ===== E1 de la revue : deux œuvres prouvées distinctes, une seule carte ====
@pytest.mark.parametrize("bruts,attendu", [
    # Scénario 1 : l'album, « Karma » film sans créateur, puis le film de Canet.
    ([{"title": "Karma", "type": "album", "creator": "Bigflo & Oli", "timestamp": "00:00:26"},
      {"title": "Karma", "type": "film", "timestamp": "00:00:30"},
      {"title": "Karma", "type": "film", "creator": "Guillaume Canet", "timestamp": "00:00:37"}],
     [(["album"], "Bigflo & Oli"), (["film"], "Guillaume Canet")]),
    # Scénario 2 : le film de Canet, « Karma » album sans créateur, puis l'album de Bigflo & Oli.
    ([{"title": "Karma", "type": "film", "creator": "Guillaume Canet", "timestamp": "00:00:10"},
      {"title": "Karma", "type": "album", "timestamp": "00:00:20"},
      {"title": "Karma", "type": "album", "creator": "Bigflo & Oli", "timestamp": "00:00:30"}],
     [(["film"], "Guillaume Canet"), (["album"], "Bigflo & Oli")]),
])
def test_une_candidate_sans_createur_ne_recolle_pas_deux_oeuvres_distinctes(tmp_source, bruts, attendu):
    assert _persister(tmp_source, bruts) == 2
    assert [(c["types"], c["creator"]) for c in _cartes(tmp_source)] == attendu


def test_deux_groupes_d_un_meme_passage_ne_se_recollent_pas_a_l_ecriture(tmp_source):
    # Revue T1, cas résiduel : la candidate sans créateur arrive avant l'album et le film. L'album la
    # rejoint ; le film, distinct de l'album, ouvre son groupe. La fusion a tranché : à l'écriture, le
    # film ne se juge pas contre la carte que ce même passage vient d'écrire.
    n = _persister(tmp_source, [
        {"title": "Karma", "type": "film", "timestamp": "00:00:20"},
        {"title": "Karma", "type": "album", "creator": "Bigflo & Oli", "timestamp": "00:00:26"},
        {"title": "Karma", "type": "film", "creator": "Guillaume Canet", "timestamp": "00:00:37"},
    ])
    assert n == 2
    assert [(c.get("creator"), c["timestamp"]) for c in _cartes(tmp_source)] == [
        ("Bigflo & Oli", "00:00:20"), ("Guillaume Canet", "00:00:37")]


def test_le_meme_passage_rejoue_complete_chaque_carte_une_fois(tmp_source):
    # Revue T2, MOY-1 : au rejeu (autre extracteur, `--guid`), le film de Canet complétait la carte de
    # l'album, que le même passage venait de mettre à jour, et en écrasait le minutage.
    bruts = [{"title": "Karma", "type": "film", "timestamp": "00:00:20"},
             {"title": "Karma", "type": "album", "creator": "Bigflo & Oli", "timestamp": "00:00:26"},
             {"title": "Karma", "type": "film", "creator": "Guillaume Canet", "timestamp": "00:00:37"}]
    _persister(tmp_source, [dict(b) for b in bruts])
    _persister(tmp_source, [dict(b) for b in bruts])
    assert [(c.get("creator"), c["timestamp"]) for c in _cartes(tmp_source)] == [
        ("Bigflo & Oli", "00:00:20"), ("Guillaume Canet", "00:00:37")]


def test_une_ambigue_reste_a_part_quand_l_autre_carte_nait_du_meme_passage(tmp_source):
    # Revue T2, MOY-2 : l'album déjà écrit, le film de Canet créé par ce passage ; l'ambiguë complétait
    # l'album, seule carte encore candidate, et en écrasait le minutage.
    _ecrire(tmp_source, "0001.json", {"title": "Karma", "types": ["album"], "creator": "Bigflo & Oli",
                                      "timestamp": "00:00:26"}, 1)
    _persister(tmp_source, [
        {"title": "Karma", "type": "album", "creator": "Bigflo & Oli", "timestamp": "00:00:26"},
        {"title": "Karma", "type": "film", "creator": "Guillaume Canet", "timestamp": "00:00:37"},
        {"title": "Karma", "type": "film", "timestamp": "00:00:50"}])
    assert [(c.get("creator"), c["timestamp"]) for c in _cartes(tmp_source)] == [
        ("Bigflo & Oli", "00:00:26"), ("Guillaume Canet", "00:00:37"), (None, "00:00:50")]


def test_une_candidate_sans_createur_ne_change_pas_le_type_d_une_carte_deja_ecrite(tmp_source):
    # Même défaut par l'écriture : le film sans créateur complète la carte de l'album (seule compatible),
    # sans lui ajouter « film » ; le film de Canet ouvre alors sa carte.
    _ecrire(tmp_source, "0001.json", {"title": "Karma", "types": ["album"], "creator": "Bigflo & Oli"}, 1)
    _persister(tmp_source, [{"title": "Karma", "type": "film", "timestamp": "00:00:30"}])
    _persister(tmp_source, [{"title": "Karma", "type": "film", "creator": "Guillaume Canet"}])
    assert [(c["types"], c.get("creator")) for c in _cartes(tmp_source)] == [
        (["album"], "Bigflo & Oli"), (["film"], "Guillaume Canet")]


# ===== M1 et M2 de la revue ================================================
def test_la_meme_ambigue_repassee_ne_cree_pas_une_carte_de_plus(deux_karma):
    ambigue = {"title": "Karma", "type": "film", "timestamp": "00:00:50"}
    _persister(deux_karma, [ambigue])
    _persister(deux_karma, [ambigue])  # autre extracteur, ou `--guid` relancé
    assert [(c["types"], c.get("creator")) for c in _cartes(deux_karma)] == [
        (["album"], "Bigflo & Oli"), (["film"], "Guillaume Canet"), (["film"], None)]


def test_deux_ambigues_identiques_d_un_meme_passage_ne_font_qu_une_carte(tmp_source):
    # Ménage de PR-EXTRACTION : deux cartes identiques s'écrivaient, et au rejeu M1 les renvoyait vers
    # la première, la seconde n'étant plus jamais mise à jour.
    bruts = [{"title": "Karma", "type": "album", "creator": "Bigflo & Oli", "timestamp": "00:00:26"},
             {"title": "Karma", "type": "film", "creator": "Guillaume Canet", "timestamp": "00:00:37"},
             {"title": "Karma", "type": "film", "timestamp": "00:00:50"},
             {"title": "Karma", "type": "film", "timestamp": "00:09:00"}]
    _persister(tmp_source, [dict(b) for b in bruts])
    assert [(c.get("creator"), c["timestamp"]) for c in _cartes(tmp_source)] == [
        ("Bigflo & Oli", "00:00:26"), ("Guillaume Canet", "00:00:37"), (None, "00:00:50")]
    _persister(tmp_source, [dict(b) for b in bruts])
    assert len(_cartes(tmp_source)) == 3


def test_l_index_est_trie_par_nom_quel_que_soit_l_ordre_du_systeme_de_fichiers(deux_karma, monkeypatch):
    import pathlib
    glob = pathlib.Path.glob
    # Linux rend les fichiers dans un ordre qui n'est pas celui des noms : on force l'ordre inverse.
    monkeypatch.setattr(pathlib.Path, "glob",
                        lambda self, motif: iter(sorted(glob(self, motif), reverse=True)))
    idx = extract_recos._build_existing_index(deux_karma.source_id)
    assert [p.name for p in idx[(deux_karma.guid, "karma")]] == ["0001.json", "0002.json"]
