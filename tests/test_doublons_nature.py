"""Deux brouillons de nature différente (« reco » et « citation ») restent des doublons possibles.

Depuis la consigne v6 (PR #295 de la V1), le modèle écrit `kind` lui-même : la nature d'un brouillon n'est
qu'une proposition. Une candidate ambiguë classée « citation » n'était plus montrée en doublon à la relecture,
ce que `fusion_candidates.py` promet (revue du 31/12/2026, M-1). Seules deux natures validées séparent.
"""
from __future__ import annotations

import json

import pytest

from common import read_json, recos_dir_for
from fusion_candidates import fusionner_candidates
from reco_dedup import Cluster, cluster_recos
from reco_dedup_merge import merge_cluster
from test_reco_dedup import _r
from test_review_server import _FakeHandler, fake_source, rs  # noqa: F401


def _ids(clusters) -> list[set[str]]:
    return [{m["id"] for m in c.members} for c in clusters]


def test_l_ambigue_classee_citation_est_montree_en_doublon():
    candidates = fusionner_candidates([
        {"title": "Karma", "types": ["album"], "creator": "Bigflo & Oli", "timestamp": "00:00:26", "kind": "reco"},
        {"title": "Karma", "types": ["film"], "creator": "Guillaume Canet", "timestamp": "00:00:37", "kind": "reco"},
        {"title": "Karma", "types": ["autre"], "timestamp": "00:00:50", "kind": "citation"},
    ])
    assert len(candidates) == 3
    cartes = [{**c, "id": f"ubm-{n}", "episodeGuid": "ep-1", "status": "draft"}
              for n, c in enumerate(candidates, 1)]
    assert _ids(cluster_recos(cartes)) == [{"ubm-1", "ubm-3"}]


@pytest.mark.parametrize("statut_reco, statut_citation, groupes", [
    ("draft", "draft", [{"ubm-1", "ubm-2"}]),
    ("validated", "draft", [{"ubm-1", "ubm-2"}]),
    ("draft", "validated", [{"ubm-1", "ubm-2"}]),
    ("validated", "validated", []),  # l'éditeur a tranché : une reco et une citation
])
def test_seules_deux_natures_validees_separent(statut_reco, statut_citation, groupes):
    assert _ids(cluster_recos([
        _r("ubm-1", "Kaamelott", kind="reco", status=statut_reco),
        _r("ubm-2", "Kaamelot", kind="citation", status=statut_citation),
    ])) == groupes


def test_un_brouillon_ne_recolle_pas_deux_natures_validees():
    assert _ids(cluster_recos([
        _r("ubm-1", "Mortel", kind="reco", status="validated"),
        _r("ubm-2", "Mortel", kind="citation", status="validated"),
        _r("ubm-3", "Mortel"),
    ])) == [{"ubm-1", "ubm-3"}]


def _cartes(source: str, *cartes: tuple[str, str, str, str]) -> None:
    for rid, statut, nature, extrait in cartes:
        (recos_dir_for(source) / f"{rid}.json").write_text(json.dumps({
            "id": rid, "episodeGuid": "ep-001", "title": "Kaamelott", "types": ["serie"],
            "status": statut, "kind": nature, "quote": extrait, "extractors": ["claude"],
        }), encoding="utf-8")
    rs._invalidate_reco_path_cache(source)


def _poster(source: str, action: str, garde: str, *ids: str) -> _FakeHandler:
    corps = f"guid=ep-001&action={action}&keep_id={garde}&cluster_ids={','.join(ids)}"
    h = _FakeHandler(source, "/merge-recos", corps.encode())
    h.do_POST()
    return h


@pytest.fixture
def sauvegardes(tmp_path, monkeypatch):
    import reco_dedup_merge
    monkeypatch.setattr(reco_dedup_merge, "BACKUP_DIR", tmp_path / "sauvegardes")


@pytest.mark.parametrize("garde, statut, nature", [
    ("ubm-901", "draft", "reco"),
    ("ubm-902", "validated", "citation"),
])
def test_la_fusion_garde_la_nature_de_la_carte_choisie(fake_source, sauvegardes, garde, statut, nature):  # noqa: F811
    _cartes(fake_source, ("ubm-901", "draft", "reco", "court"), ("ubm-902", "validated", "citation", "un peu plus long"))
    h = _poster(fake_source, "merge", garde, "ubm-901", "ubm-902")
    assert h._status == 303
    assert f"kind%3D{nature}%29" in h._sent_headers["Location"]  # « (kind=citation) » du message d'annulation
    restantes = [p.stem for p in recos_dir_for(fake_source).glob("ubm-90*.json")]
    assert restantes == [garde]
    carte = read_json(recos_dir_for(fake_source) / f"{garde}.json")
    assert (carte["status"], carte["kind"], carte["quote"]) == (statut, nature, "un peu plus long")


@pytest.mark.parametrize("garde, admis, refuse", [
    ("ubm-901", "ubm-902", "ubm-903"),  # carte gardée : brouillon ; la première nature validée fait foi
    ("ubm-903", "ubm-901", "ubm-902"),  # carte gardée : citation validée
])
def test_la_fusion_refuse_deux_natures_validees(fake_source, sauvegardes, garde, admis, refuse):  # noqa: F811
    _cartes(fake_source, ("ubm-901", "draft", "citation", ""), ("ubm-902", "validated", "reco", ""),
            ("ubm-903", "validated", "citation", ""))
    _poster(fake_source, "merge", garde, "ubm-901", "ubm-902", "ubm-903")
    assert {p.stem for p in recos_dir_for(fake_source).glob("ubm-90*.json")} == {garde, refuse}
    assert admis != refuse


def test_la_nature_validee_d_un_autre_episode_n_ecarte_rien(fake_source, sauvegardes):  # noqa: F811
    _cartes(fake_source, ("ubm-901", "draft", "reco", ""), ("ubm-902", "validated", "reco", ""),
            ("ubm-903", "validated", "citation", ""))
    ailleurs = recos_dir_for(fake_source) / "ubm-903.json"
    ailleurs.write_text(json.dumps({**read_json(ailleurs), "episodeGuid": "ep-002"}), encoding="utf-8")
    _poster(fake_source, "merge", "ubm-901", "ubm-903", "ubm-901", "ubm-902")
    assert {p.stem for p in recos_dir_for(fake_source).glob("ubm-90*.json")} == {"ubm-901", "ubm-903"}


def test_la_fusion_relit_la_citation_validee_sous_un_brouillon_de_reco(fake_source, sauvegardes):  # noqa: F811
    """L'extrait corrigé depuis l'affichage des doublons est celui du disque, pas celui gardé en mémoire."""
    _cartes(fake_source, ("ubm-901", "draft", "reco", "court"), ("ubm-902", "validated", "citation", "avant"))
    membres = [read_json(recos_dir_for(fake_source) / f"{rid}.json") for rid in ("ubm-901", "ubm-902")]
    _cartes(fake_source, ("ubm-902", "validated", "citation", "corrigé depuis l'affichage"))
    merge_cluster(Cluster(canonical_id="ubm-901", members=membres), keep_id="ubm-901", source_id=fake_source)
    assert read_json(recos_dir_for(fake_source) / "ubm-901.json")["quote"] == "corrigé depuis l'affichage"


def test_le_choix_de_la_carte_montre_sa_nature(fake_source):  # noqa: F811
    _cartes(fake_source, ("ubm-901", "draft", "reco", ""), ("ubm-902", "draft", "citation", ""))
    page = _poster(fake_source, "pick", "", "ubm-901", "ubm-902").wfile.getvalue().decode("utf-8")
    assert page.count("nature=reco") == 1
    assert page.count("nature=citation") == 1
