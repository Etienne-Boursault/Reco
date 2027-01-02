"""La purge de fin de finalisation avec `RECO_LIENS_REGLES` : ce que les passes ont reposé (D16, D17).

Plan 2c-2, § 7.2 « La purge », et `decisions.md`, ligne OUTILS2 : D16 note,
d'une tentative à l'autre, les adresses que les passes de la finalisation ont
ajoutées ; D17 (revue 4 de 2c-2b, 14/11) n'en note qu'une adresse
**reposée**, équivalente à un rejet de la carte au moment où la passe l'a
ajoutée. Les tests de D14 à D16 sont dans `test_liens_chaine_regles.py`.
"""
from __future__ import annotations

import contextlib
import json
from types import SimpleNamespace

import pytest

import common
import liens_avant_relecture as lar
import traiter_nouveaux_episodes as tne

SOURCE = "demo"
GUID = "yt-1"
ALBUM_9 = "https://www.deezer.com/album/9"
FR_9 = "https://www.deezer.com/fr/album/9"
OK = SimpleNamespace(refused=False, errors=[], drafts=[])
REFUS = SimpleNamespace(refused=True, errors=["fiche non alignée"], drafts=[])
_COMPLEMENTS = ("fiches", "video", "wikidata", "boutique", "plateformes", "jeux", "youtube_music")


@pytest.fixture
def carte(tmp_path, monkeypatch, contenu, role_pipeline):  # I4 (2c-3b) : la réunion lit le corpus et exige le rôle
    for name, sub in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, name, tmp_path / sub)
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE / f"{GUID}.json").write_text(
        json.dumps({"sourceId": SOURCE, "guid": GUID, "title": "Un"}), encoding="utf-8")
    monkeypatch.setenv(lar.VARIABLE, "1")
    monkeypatch.setattr(tne, "_message_finalisation", lambda *_a, **_k: "fini")
    return tmp_path / "recos" / SOURCE / "r-1.json"


def _ecrire(path, **champs):
    doc = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {
        "id": "r-1", "episodeGuid": GUID, "sourceId": SOURCE, "title": "Titre", "status": "validated", "links": []}
    path.write_text(json.dumps({**doc, **champs}), encoding="utf-8")


def _urls(path):
    return [l["url"] for l in json.loads(path.read_text(encoding="utf-8"))["links"]]


def _ajoute(path, url):
    """Une passe qui ajoute `url` à la carte si elle n'y est pas."""
    def passe(_source_id, _ids):
        if url not in _urls(path):
            _ecrire(path, links=[*json.loads(path.read_text(encoding="utf-8"))["links"],
                                 {"label": "Deezer", "url": url}])
        return SimpleNamespace(servies=[])
    return passe


def _rien(*_a):
    return SimpleNamespace(servies=[])


def _finaliser(state, publier, inbox=None, **passes):
    reglees = {nom: passes.get(nom, _rien) for nom in ("oeuvre", *_COMPLEMENTS)}
    return tne.finaliser(SOURCE, (inbox if inbox is not None else []).append, state, liens=passes.get("liens", _rien),
                         publier=lambda *_a, **_k: publier, lock=contextlib.nullcontext, **reglees)


def test_d17_un_ajout_d_une_passe_que_l_editeur_garde_ensuite_reste(carte):
    """Revue 4 de 2c-2b : « Même œuvre » ajoute `album/9`, l'éditeur retire ensuite `fr/album/9` et garde `album/9`."""
    _ecrire(carte, links=[{"label": "Deezer", "url": FR_9}])
    state = tne.load_state(SOURCE)
    _finaliser(state, REFUS, oeuvre=_ajoute(carte, ALBUM_9))
    assert _urls(carte) == [FR_9, ALBUM_9]
    assert tne.AJOUTS_DES_PASSES not in state  # équivalent à aucun rejet quand la passe l'a ajouté
    _ecrire(carte, links=[{"label": "Deezer", "url": ALBUM_9}], linksRejected=[FR_9])  # l'éditeur, d'un ✕
    _finaliser(state, OK, oeuvre=_ajoute(carte, ALBUM_9))
    assert _urls(carte) == [ALBUM_9] and state["finalized"] == [GUID]


def test_d17_une_forme_equivalente_a_un_rejet_ajoutee_pendant_la_tentative_sort(carte):
    _ecrire(carte, linksRejected=[ALBUM_9])
    state = tne.load_state(SOURCE)
    _finaliser(state, OK, oeuvre=_ajoute(carte, FR_9), fiches=_ajoute(carte, "https://www.deezer.com/album/10"))
    assert _urls(carte) == ["https://www.deezer.com/album/10"]
    assert tne.AJOUTS_DES_PASSES not in state


def test_les_ajouts_des_passes_complementaires_sont_notes_avant_une_purge_en_panne(carte, monkeypatch):
    """Revue 4 de 2c-2b : la passe TMDB pose `fr/album/9`, la purge lève ; à la reprise, il sort."""
    _ecrire(carte, linksRejected=[ALBUM_9])
    vraie = lar.purger_rejetes
    appels = []

    def purge(*a, **k):
        appels.append(1)
        if len(appels) == 1:
            raise OSError("disque plein")
        return vraie(*a, **k)

    monkeypatch.setattr(lar, "purger_rejetes", purge)
    inbox = []
    assert _finaliser(tne.load_state(SOURCE), OK, inbox, fiches=_ajoute(carte, FR_9)) == 0
    assert inbox == ["⚠️ Finalisation impossible pour « Un » : disque plein"]
    relu = tne.load_state(SOURCE)  # l'état en mémoire est perdu
    assert relu["finalized"] == [] and relu[tne.AJOUTS_DES_PASSES] == {GUID: {"r-1": [FR_9]}}
    _finaliser(relu, OK, fiches=_ajoute(carte, FR_9))
    assert _urls(carte) == [] and relu["finalized"] == [GUID]


def test_une_carte_aux_links_mal_formes_n_arrete_pas_la_finalisation(carte):
    """Revue 5 de 2c-2b : `"links": 5` faisait lever `TypeError` hors de tout `try`."""
    _ecrire(carte, links=5)
    episodes = carte.parent.parent.parent / "episodes" / SOURCE
    (episodes / "yt-2.json").write_text(json.dumps({"sourceId": SOURCE, "guid": "yt-2", "title": "Deux"}),
                                        encoding="utf-8")
    (carte.parent / "r-2.json").write_text(json.dumps(
        {"id": "r-2", "episodeGuid": "yt-2", "status": "validated", "links": []}), encoding="utf-8")
    state, inbox = tne.load_state(SOURCE), []
    assert _finaliser(state, OK, inbox) == 0
    assert "yt-2" in state["finalized"] and json.loads(carte.read_text(encoding="utf-8"))["links"] == 5


def test_une_panne_du_releve_des_liens_n_arrete_que_son_episode(carte, monkeypatch):
    _ecrire(carte)
    episodes = carte.parent.parent.parent / "episodes" / SOURCE
    (episodes / "yt-2.json").write_text(json.dumps({"sourceId": SOURCE, "guid": "yt-2", "title": "Deux"}),
                                        encoding="utf-8")
    (carte.parent / "r-2.json").write_text(json.dumps(
        {"id": "r-2", "episodeGuid": "yt-2", "status": "validated", "links": []}), encoding="utf-8")
    vraie, appels = tne._liens_par_carte, []

    def releve(recos):
        appels.append(1)
        if len(appels) == 1:
            raise TypeError("liens illisibles")
        return vraie(recos)

    monkeypatch.setattr(tne, "_liens_par_carte", releve)
    state, inbox = tne.load_state(SOURCE), []
    assert _finaliser(state, OK, inbox) == 0
    assert inbox == ["⚠️ Finalisation impossible pour « Un » : liens illisibles", "fini"]
    assert state["finalized"] == ["yt-2"]
