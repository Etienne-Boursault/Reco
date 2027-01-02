"""Le scénario figé de la finalisation, pour la non-régression de 2c-3 (O2-7, test B).

Plan `plans/2c-3-reunion.md`, § 7.0 et point 4 du § 14 : sans
`RECO_LIENS_REGLES`, la finalisation (la chaîne, puis la ligne de commande
`publier_episode --apply --json`) doit rester celle de `main` à 705e7730,
octet pour octet. `jouer` monte un petit corpus sous `racine`, lance
`traiter_nouveaux_episodes.finaliser` sous le vrai verrou de la chaîne (son
dossier sous `racine`), avec des doublures fixes des passes et le vrai
`publier_episode.preparer`, puis `publier_episode.main`, et rend :
- le texte de chaque fichier sous `racine`, désigné par son nom relatif
  (fiches, mentions, cartes, état ; un journal des liens écrit par erreur s'y
  verrait) ;
- les messages de la chaîne, son état, son code ;
- la sortie `--json` de la ligne de commande et son code.

Le corpus : un épisode `yt-1` ; deux cartes validées d'une œuvre neuve, une
carte validée d'une fiche existante (que cite déjà une mention d'un autre
épisode), une carte écartée ; un `linksRejected` exact sur une carte. Les
passes y écrivent des liens connus : une forme équivalente au rejet, l'adresse
exacte du rejet, une recherche, et une passe tombe en panne.

Le scénario neutralise lui-même ce que `conftest.py` neutralise pour les tests
(`RECO_LIENS_REGLES` et les autres variables de la V2, `tools/.env`, la
télémétrie, le dossier du verrou) : le générateur de la fixture tourne hors de
pytest. Le texte des fichiers est lu en mode texte, qui ramène les fins de
ligne de Windows à `\\n` : la fixture vaut pour les deux systèmes. Aucune
valeur rendue ne contient `racine`.

Le module n'a pas le préfixe `test_` : pytest ne le prend pas pour un test.
Il sert au test B (`tests/test_finalisation_non_regression.py`) et au
générateur de la fixture (`tests/fixtures/liens/engendrer_finalisation_main.py`).
"""
from __future__ import annotations

import contextlib
import io
import json
import os
from collections.abc import Callable, Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import common

SOURCE = "demo"
GUID = "yt-1"
#: Les variables de la V2 que le scénario retire de l'environnement, comme `conftest.py`.
VARIABLES = ("RECO_LIENS_REGLES", "RECO_REQUALIF_SYNC", "RECO_REGISTRE_IDS", "RECO_OEUVRE_RELECTURE",
             "RECO_RATTACHEMENT", "RECO_METRICS_DB", "RECO_METRICS_STRICT", "RECO_PIPELINE_PROFILE",
             "RECO_RUN_INTENT")
_CHEMINS = (("CONTENT_DIR", "content"), ("SOURCES_DIR", "content/sources"), ("EPISODES_DIR", "content/episodes"),
            ("RECOS_DIR", "content/recos"), ("ITEMS_DIR", "content/items"), ("MENTIONS_DIR", "content/mentions"),
            ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts"))
_VERROU = ("_LOCK_DIR", "_SERVER_LOCK_PATH", "_PIPELINE_LOCK_PATH", "_SERVER_PID_PATH", "_PIPELINE_PID_PATH")
REJET = "https://www.deezer.com/fr/album/9"


def L(label: str, url: str, kind: str = "streaming", ethics: str = "neutral") -> dict[str, str]:
    return {"ethics": ethics, "kind": kind, "label": label, "url": url}


def _ecrire(path: Path, doc: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")


def _lire(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _reco(racine: Path, rid: str, guid: str, title: str, creator: str, types: list[str],
          links: list[dict[str, Any]], status: str = "validated", **champs: Any) -> None:
    doc = {"id": rid, "episodeGuid": guid, "sourceId": SOURCE, "title": title, "creator": creator,
           "types": types, "status": status, "links": links, **champs}
    _ecrire(racine / "content" / "recos" / SOURCE / f"{rid}.json", doc)


def _monter(racine: Path) -> None:
    contenu = racine / "content"
    _ecrire(contenu / "episodes" / SOURCE / f"{common.slugify(GUID)}.json",
            {"sourceId": SOURCE, "guid": GUID, "title": "Épisode un"})
    # La fiche existante, que cite déjà la mention d'un autre épisode.
    _ecrire(contenu / "items" / SOURCE / "aaaa0001.json",
            {"creator": "Villeneuve", "id": "aaaa0001", "schemaVersion": 1, "title": "Dune", "types": ["film"]})
    _ecrire(contenu / "mentions" / SOURCE / "ubm-0.json",
            {"id": "ubm-0", "itemId": "aaaa0001", "kind": "reco", "schemaVersion": 1,
             "sourceRef": {"episodeGuid": "yt-0", "sourceId": SOURCE}, "status": "validated"})
    _reco(racine, "ubm-0", "yt-0", "Dune", "Villeneuve", ["film"], [])
    # L'épisode : deux cartes d'une œuvre neuve, une de la fiche existante, une écartée.
    _reco(racine, "ubm-1", GUID, "Album Neuf", "Artiste", ["musique"],
          [L("Deezer", "https://www.deezer.com/search/album%20neuf")], linksRejected=[REJET])
    _reco(racine, "ubm-2", GUID, "Album Neuf", "Artiste", ["musique"],
          [L("Qobuz", "https://www.qobuz.com/fr-fr/album/neuf/9")])
    _reco(racine, "ubm-3", GUID, "Dune", "Villeneuve", ["film"], [])
    _reco(racine, "ubm-4", GUID, "Pas une œuvre", "Personne", ["livre"], [], status="discarded")


Modif = Callable[[dict[str, Any]], None]


def _passe(modifs: dict[str, Modif], servies: tuple[str, ...] = ()) -> Callable[[str, set[str]], Any]:
    """Une doublure de passe : applique `modifs[id]` à chaque carte visée, et rend un rapport fixe."""
    def passe(source_id: str, ids: set[str]) -> Any:
        for path in sorted(common.recos_dir_for(source_id).glob("*.json")):
            doc = _lire(path)
            if doc["id"] in ids and doc["id"] in modifs:
                modifs[doc["id"]](doc)
                _ecrire(path, doc)
        return SimpleNamespace(servies=list(servies))
    return passe


def _ajoute(*liens: dict[str, Any]) -> Modif:
    return lambda doc: doc.__setitem__("links", [*doc.get("links", []), *liens])


def _tmdb(doc: dict[str, Any]) -> None:
    doc["links"] = [*doc["links"], L("TMDB", "https://www.themoviedb.org/movie/438631-dune", kind="info")]
    doc["externalIds"] = {"tmdb": "438631"}
    doc["enrichedAt"] = {"tmdb": "2026-11-14"}


def _liens_musicaux(source_id: str, ids: set[str]) -> Any:
    """La passe des liens : la forme équivalente au rejet sur ubm-1, Spotify sur ubm-2."""
    _passe({"ubm-1": _ajoute(L("Deezer", "https://www.deezer.com/album/9")),
            "ubm-2": _ajoute(L("Spotify", "https://open.spotify.com/album/neuf"))})(source_id, ids)
    lien = SimpleNamespace(reco_id="ubm-1", links=["https://www.deezer.com/album/9"], reason="")
    return SimpleNamespace(linked=["ubm-1", "ubm-2"], outcomes=[lien])


def _en_panne(_source_id: str, _ids: set[str]) -> Any:
    raise RuntimeError("TMDB_API_KEY absent")


def _passes() -> dict[str, Callable[[str, set[str]], Any]]:
    rien = _passe({})
    return {
        "oeuvre": _passe({"ubm-3": _ajoute(L("Prime Video", "https://www.primevideo.com/dune", ethics="avoid"))},
                         ("ubm-3",)),
        "liens": _liens_musicaux,
        "fiches": _passe({"ubm-3": _tmdb}, ("ubm-3",)),
        "video": _en_panne,
        # L'adresse exacte du rejet, reposée par une passe complémentaire : la purge la retire.
        "wikidata": _passe({"ubm-1": _ajoute(L("Deezer", REJET))}, ("ubm-1",)),
        "boutique": rien,
        "plateformes": _passe({"ubm-2": _ajoute(L("Qobuz", "https://www.qobuz.com/fr-fr/search?q=album%20neuf"))}),
        "jeux": rien,
        "youtube_music": _passe({"ubm-2": _ajoute(L("YouTube Music", "https://music.youtube.com/browse/MPREb_neuf"))},
                                ("ubm-2",)),
    }


def _fichiers(racine: Path) -> dict[str, str]:
    return {p.relative_to(racine).as_posix(): p.read_text(encoding="utf-8")
            for p in sorted(racine.rglob("*")) if p.is_file() and not p.name.startswith(".review_")}


@contextlib.contextmanager
def _isole(racine: Path) -> Iterator[None]:
    """Les chemins de `common` et du verrou sous `racine`, sans variable de la V2 ni `tools/.env`."""
    import review_lock
    import telemetry
    avant = {nom: getattr(common, nom) for nom, _ in _CHEMINS}
    verrou = {nom: getattr(review_lock, nom) for nom in _VERROU}
    env_outils = getattr(common, "ENV_OUTILS", None)
    environ = {v: os.environ.pop(v) for v in (*VARIABLES, "RECO_METRICS_ENABLED") if v in os.environ}
    try:
        for nom, sous in _CHEMINS:
            setattr(common, nom, racine / sous)
        review_lock._LOCK_DIR = racine / "output"
        for nom in _VERROU[1:]:
            setattr(review_lock, nom, racine / "output" / getattr(review_lock, nom).name)
        common.ENV_OUTILS = racine / "absent.env"
        os.environ["RECO_METRICS_ENABLED"] = "0"
        telemetry.reset_cache()
        yield
    finally:
        for nom, valeur in avant.items():
            setattr(common, nom, valeur)
        for nom, valeur in verrou.items():
            setattr(review_lock, nom, valeur)
        if env_outils is None:
            del common.ENV_OUTILS
        else:
            common.ENV_OUTILS = env_outils
        os.environ.pop("RECO_METRICS_ENABLED", None)
        os.environ.update(environ)
        telemetry.reset_cache()


def jouer(racine: Path) -> dict[str, Any]:
    """Monte le corpus sous `racine`, finalise sans la variable, relance la ligne de commande, et rend la sortie."""
    import publier_episode
    import traiter_nouveaux_episodes as tne
    with _isole(racine):
        _monter(racine)
        state = tne.load_state(SOURCE)
        messages: list[str] = []
        code = tne.finaliser(SOURCE, messages.append, state, **_passes())
        tne.save_state(SOURCE, state)
        sortie = io.StringIO()
        with contextlib.redirect_stdout(sortie):
            code_cli = publier_episode.main(["--source", SOURCE, "--guid", GUID, "--apply", "--json"])
        return {"fichiers": _fichiers(racine), "messages": messages, "etat": state, "code": code,
                "json": sortie.getvalue(), "codeCli": code_cli}
