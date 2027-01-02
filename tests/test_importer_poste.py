"""PR07c-D7 (24/11/2026, F1) : chaque champ que le poste peut corriger est réellement écrit par le vrai importeur.

Les deux plans sont écrits par le TypeScript, depuis un vrai fichier de correction (`tests/poste/correctionImporteur.test.ts`).
Le second part de l'état où le premier a mené. `linkOverrides` n'y est plus
(tranche 5d, 24/11/2026) : le poste le refuse, la vue y réunissant les surcharges des cartes. Les attendus sont écrits à la main (F6). Rejouer un plan ne doit rien
changer : c'est la preuve que la valeur écrite se relit comme la valeur publiée.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import importer_publication as ip
from importer_publication_donnees import Arret, ligne_citation, ligne_episode, ligne_oeuvre
from repository.serialization.item_codec import item_from_dict
from repository.serialization.mention_codec import mention_from_dict
from test_importer_publication import SRC, construire_corpus, imp, lire, octets, plan

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "publieur"
OEUVRE = {
    "title": "Œuvre a corrigée", "types": ["film", "livre"], "creator": "Une autrice", "year": 1999,
    "externalIds": {"tmdb": 123, "tmdbType": "movie", "imdb": "tt1", "isbn": "9782070000000", "musicbrainz": "mb1", "youtube": "yt1",
                    "youtubeChannelId": "UC1", "instagram": "ig1", "tiktok": "tk1", "website": "https://exemple.fr/site",
                    "watchPage": "https://exemple.fr/voir", "deezer": "https://exemple.fr/deezer", "spotify": "sp1", "openlibrary": "OL1"},
}
CITATION = {"kind": "citation", "timestamp": "00:12:34", "transcriptSource": "youtube", "quote": "Une phrase.",
            "recommendedBy": "Une invitée", "guestWork": True, "note": "Une note."}
EPISODE = {"number": 7, "season": 2, "title": "Épisode corrigé", "youtubeTitle": "Titre YouTube", "date": "2022-03-01T10:00:00.000Z",
           "youtubeUrl": "https://exemple.fr/video", "imageUrl": "https://exemple.fr/image.jpg", "youtubeDuration": 3600,
           "description": "Une description.", "guests": ["Une invitée"]}


@pytest.fixture
def corpus(tmp_path, monkeypatch, role_pipeline):
    return construire_corpus(tmp_path, monkeypatch)


def publie(c: Path) -> tuple[dict, dict, dict]:
    """Les trois lignes corrigées, relues sur le disque par les projections de l'importeur."""
    return (ligne_oeuvre(lire(c / "items" / SRC / "a.json")),
            ligne_citation(lire(c / "mentions" / SRC / "c1.json"), lire(c / "recos" / SRC / "c1.json")),
            ligne_episode(lire(c / "episodes" / SRC / "e1.json")))


def attendus(oeuvre: tuple[str, ...], citation: tuple[str, ...], episode: tuple[str, ...]) -> list[str]:
    return sorted([*(f"oeuvres a {x}" for x in oeuvre), *(f"citations c1 {x}" for x in citation), *(f"episodes e1 {x}" for x in episode)])


def test_d7_chaque_champ_pose_par_le_poste_est_ecrit_et_se_relit(corpus):
    p = ip.lire_plan(FIXTURES / "plan-poste-poses.json")
    r = ip.appliquer(p, contenu=corpus, source=SRC)
    assert sorted(r["ecrits"]) == attendus(tuple(OEUVRE), tuple(CITATION), tuple(EPISODE))
    oeuvre, citation, episode = publie(corpus)
    assert {k: oeuvre.get(k) for k in OEUVRE} == OEUVRE
    assert {k: citation.get(k) for k in CITATION} == CITATION
    assert {k: episode.get(k) for k in EPISODE} == EPISODE
    avant = octets(corpus)
    assert ip.appliquer(p, contenu=corpus, source=SRC)["ecrits"] == []
    assert octets(corpus) == avant


def test_d7_chaque_champ_facultatif_retire_par_le_poste_disparait(corpus):
    ip.appliquer(ip.lire_plan(FIXTURES / "plan-poste-poses.json"), contenu=corpus, source=SRC)
    p = ip.lire_plan(FIXTURES / "plan-poste-retires.json")
    o, c, e = ("creator", "year", "externalIds"), ("timestamp", "transcriptSource", "quote", "recommendedBy", "guestWork", "note"), \
        ("number", "season", "youtubeTitle", "date", "youtubeUrl", "imageUrl", "youtubeDuration", "description", "guests")
    r = ip.appliquer(p, contenu=corpus, source=SRC)
    assert sorted(r["ecrits"]) == attendus(o, c, e)
    oeuvre, citation, episode = publie(corpus)
    assert not set(o) & set(oeuvre) and not set(c) & set(citation) and not set(e) & set(episode)
    assert (oeuvre["title"], citation["kind"], episode["title"]) == (OEUVRE["title"], CITATION["kind"], EPISODE["title"])
    avant = octets(corpus)
    assert ip.appliquer(p, contenu=corpus, source=SRC)["ecrits"] == []
    assert octets(corpus) == avant


@pytest.mark.parametrize(("table", "cle", "champ", "avant"), [
    ("citations", "c1", "itemId", "a"), ("citations", "c1", "sourceId", SRC), ("citations", "c1", "episodeGuid", "e1"),
    ("episodes", "e1", "sourceId", SRC), ("episodes", "e1", "guid", "e1"), ("oeuvres", "a", "id", "a"),
])
def test_d7_un_champ_refuse_par_le_poste_n_a_pas_d_ecrivain(corpus, table, cle, champ, avant):
    avant_octets = octets(corpus)
    with pytest.raises(Arret, match="sans écrivain"):
        ip.appliquer(plan(imp(table, cle, {"champ": champ, "avant": avant, "apres": "autre"})), contenu=corpus, source=SRC)
    assert octets(corpus) == avant_octets


def _champ(champ: str, avant, apres) -> dict:
    return {"champ": champ, **({} if avant is None else {"avant": avant}), **({} if apres is None else {"apres": apres})}


def _relue(c: Path, table: str) -> dict:
    return publie(c)[("oeuvres", "citations", "episodes").index(table)]


def _importable(c: Path, cas: dict) -> bool:
    """Vrai si l'importeur écrit la valeur exacte, si les codecs de l'atelier la relisent, et si rejouer ne change rien."""
    p = plan(imp(cas["table"], cas["cle"], _champ(cas["champ"], cas["avant"], cas["apres"])))
    try:
        ip.appliquer(p, contenu=c, source=SRC)
        item_from_dict(lire(c / "items" / SRC / "a.json"))
        mention_from_dict(lire(c / "mentions" / SRC / "c1.json"))
    except (Arret, ValueError, KeyError, TypeError):
        return False
    if _relue(c, cas["table"]).get(cas["champ"]) != cas["apres"]:
        return False
    avant = octets(c)
    return ip.appliquer(p, contenu=c, source=SRC)["ecrits"] == [] and octets(c) == avant


@pytest.mark.parametrize("cas", json.loads((FIXTURES / "valeurs-poste.json").read_text(encoding="utf-8")),
                         ids=lambda x: f"{x['table']}.{x['champ']}={x['apres']!r}")
def test_d7_le_poste_admet_exactement_ce_que_l_importeur_sait_ecrire(corpus, cas):
    actuel = _relue(corpus, cas["table"]).get(cas["champ"])
    if actuel != cas["avant"]:  # l'état de départ du cas, par le même importeur
        ip.appliquer(plan(imp(cas["table"], cas["cle"], _champ(cas["champ"], actuel, cas["avant"]))), contenu=corpus, source=SRC)
    assert _importable(corpus, cas) is (cas["poste"] == "oui")
