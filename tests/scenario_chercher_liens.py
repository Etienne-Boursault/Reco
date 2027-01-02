"""Le scénario figé de `chercher-liens`, pour la non-régression de 2c-2 (O2-7).

Plan `plans/2c-2-chercher-liens.md`, § 6.1 et § 6.4 B, remarque 2 de la passe 3 :
sans `RECO_LIENS_REGLES`, la sortie de l'étape doit rester celle de `main` à
cc9959f1, octet pour octet. `jouer` monte un petit corpus sous `racine`, lance
`liens_avant_relecture.chercher` avec des doublures de passes, et rend ce que
l'étape a produit :
- le texte de chaque fichier sous `racine`, désigné par son nom relatif (un
  journal des liens écrit par erreur s'y verrait) ;
- les messages, l'état (`liensCherches`) et le code rendu.

Le scénario fait jouer chaque règle qui jouerait si elle était active : un slug
TMDB et « Où regarder » (R-L5, R-L6), une recherche Deezer devant un direct
trouvé (R-L2), une passe qui remplace la recherche par le direct, un rejet sous
une autre forme (C2), un libellé changé par l'humain pendant les passes, une
forme équivalente réécrite par une passe (§ 4.5), une passe qui réordonne, une
trace `enrichedAt` seule (D9), une chaîne YouTube et sa poignée, Steam
`?l=french`, la même œuvre du corpus validé, et deux épisodes.

Indépendance des chemins : aucune valeur rendue ne contient `racine`. Les
journaux de log, qui citent le dossier temporaire `liens-*`, ne sont pas
comparés. Le texte des fichiers est lu en mode texte, qui ramène les fins de
ligne de Windows à `\\n` : la fixture vaut pour les deux systèmes.

Le module n'a pas le préfixe `test_` : pytest ne le prend pas pour un test.
Il sert au test de non-régression et au générateur de la fixture
(`tests/fixtures/liens/engendrer_chercher_liens_main.py`).
"""
from __future__ import annotations

import json
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

import common
import liens_avant_relecture as lar

SOURCE = "demo"
VARIABLE = "RECO_LIENS_REGLES"
_CHEMINS = (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
            ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts"))


def L(label: str, url: str, kind: str = "streaming", ethics: str = "neutral") -> dict[str, str]:
    return {"ethics": ethics, "kind": kind, "label": label, "url": url}


def _ecrire(path: Path, doc: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")


def _lire(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _reco(racine: Path, fichier: str, rid: str, guid: str, title: str, links: list[dict[str, Any]],
          status: str = "draft", **champs: Any) -> None:
    doc = {"id": rid, "episodeGuid": guid, "sourceId": SOURCE, "title": title, "creator": "Artiste",
           "types": champs.pop("types", ["musique"]), "status": status, "links": links, **champs}
    _ecrire(racine / "recos" / SOURCE / fichier, doc)


def _monter(racine: Path) -> None:
    """Le corpus : deux épisodes extraits, leurs brouillons, et une reco validée d'un autre épisode."""
    for guid in ("yt-0", "yt-1", "yt-2"):
        _ecrire(racine / "episodes" / SOURCE / f"{common.slugify(guid)}.json",
                {"sourceId": SOURCE, "guid": guid, "title": f"Épisode {guid}"})
    # La même œuvre, déjà relue : ses liens passent au brouillon avant les passes.
    _reco(racine, "0000.json", "ubm-0", "yt-0", "Fleabag", [L("Prime Video", "https://www.primevideo.com/fleabag",
                                                              ethics="avoid")],
          status="validated", types=["serie"])
    # Épisode 1.
    _reco(racine, "0001.json", "ubm-1", "yt-1", "Film Un", [], types=["film"])
    _reco(racine, "0002.json", "ubm-2", "yt-1", "Album Deux",
          [L("Deezer", "https://www.deezer.com/search/album%20deux")])
    _reco(racine, "0003.json", "ubm-3", "yt-1", "Album Trois",
          [L("Deezer", "https://www.deezer.com/search/trois"), L("Apple Music", "https://music.apple.com/fr/album/x/3")])
    _reco(racine, "0004.json", "ubm-4", "yt-1", "Album Quatre", [],
          linksRejected=["https://www.deezer.com/fr/album/4", "https://music.apple.com/fr/album/y/4"])
    _reco(racine, "0005.json", "ubm-5", "yt-1", "Album Cinq", [L("Spotify", "https://open.spotify.com/album/five")])
    _reco(racine, "0006.json", "ubm-6", "yt-1", "Album Six",
          [L("Spotify", "https://open.spotify.com/intl-fr/album/six")])
    _reco(racine, "0007.json", "ubm-7", "yt-1", "Album Sept",
          [L("Deezer", "https://www.deezer.com/album/7"), L("Qobuz", "https://www.qobuz.com/fr-fr/album/sept/7")])
    _reco(racine, "0008.json", "ubm-8", "yt-1", "Album Huit",
          [L("Deezer", "https://www.deezer.com/album/8"), L("Qobuz", "https://www.qobuz.com/fr-fr/album/huit/8")])
    _reco(racine, "0009.json", "ubm-9", "yt-1", "Album Neuf", [L("Deezer", "https://www.deezer.com/album/9")],
          enrichedAt={"deezer": "2026-11-01"})
    _reco(racine, "0010.json", "ubm-10", "yt-1", "Album Dix", [L("Deezer", "https://www.deezer.com/album/10")],
          status="validated")
    # Épisode 2.
    _reco(racine, "0011.json", "ubm-11", "yt-2", "Bref", [], types=["serie"],
          linksRejected=["https://www.youtube.com/channel/UCbref"])
    _reco(racine, "0012.json", "ubm-12", "yt-2", "Portal", [], types=["jeu"],
          linksRejected=["https://store.steampowered.com/app/620/"])
    _reco(racine, "0013.json", "ubm-13", "yt-2", "Fleabag", [], types=["serie"])
    _reco(racine, "0014.json", "ubm-14", "yt-2", "Sans lien", [])


Modif = Callable[[dict[str, Any]], None]


def _passe(modifs: dict[str, Modif]) -> Callable[[str, set[str]], None]:
    """Une doublure de passe : applique `modifs[id]` à la copie de chaque reco visée."""
    def passe(source_id: str, ids: set[str]) -> None:
        for path in sorted(common.recos_dir_for(source_id).glob("*.json")):
            doc = _lire(path)
            if doc["id"] in ids and doc["id"] in modifs:
                assert doc["status"] == "validated"  # la copie est « validée »
                modifs[doc["id"]](doc)
                _ecrire(path, doc)
    return passe


def _ajoute(*liens: dict[str, Any]) -> Modif:
    return lambda doc: doc.__setitem__("links", [*doc.get("links", []), *liens])


def _tmdb(doc: dict[str, Any]) -> None:
    doc["links"] = [*doc["links"], L("TMDB", "https://www.themoviedb.org/movie/123-film-un", kind="info"),
                    L("Où regarder", "https://www.themoviedb.org/movie/123/watch?locale=FR")]
    doc["externalIds"] = {"tmdb": "123"}
    doc["watchProviders"] = ["Netflix"]
    doc["enrichedAt"] = {"tmdb": "2026-11-13"}


def _remplace_recherche(doc: dict[str, Any]) -> None:
    """À l'image d'`apply_links.py:160` : la liste remplacée, la recherche cède sa place au direct."""
    doc["links"] = [L("Deezer", "https://www.deezer.com/album/3") if "search" in link["url"] else link
                    for link in doc["links"]]


def _reecrit_forme(doc: dict[str, Any]) -> None:
    doc["links"] = [{**link, "url": "https://open.spotify.com/album/six"} for link in doc["links"]]


def _reordonne_et_ajoute(doc: dict[str, Any]) -> None:
    doc["links"] = [*reversed(doc["links"]), L("Apple Music", "https://music.apple.com/fr/album/sept/7")]


def _reordonne(doc: dict[str, Any]) -> None:
    doc["links"] = list(reversed(doc["links"]))


def _trace(doc: dict[str, Any]) -> None:
    doc["enrichedAt"] = {**doc.get("enrichedAt", {}), "spotify": "2026-11-13"}


def _chaine(doc: dict[str, Any]) -> None:
    doc["links"] = [*doc["links"], L("YouTube", "https://www.youtube.com/@Bref", kind="video")]
    doc["externalIds"] = {"youtubeChannelId": "UCbref"}


def _passes(racine: Path) -> list[tuple[str, Callable[[str, set[str]], None]]]:
    reelle = racine / "recos" / SOURCE / "0005.json"

    def humain(_source_id: str, ids: set[str]) -> None:
        """L'éditeur corrige un libellé dans le VRAI fichier pendant les passes du premier épisode."""
        if "ubm-5" not in ids:
            return
        doc = _lire(reelle)
        doc["links"] = [{**link, "label": "Spotify — album"} for link in doc["links"]]
        _ecrire(reelle, doc)

    def en_panne(_source_id: str, _ids: set[str]) -> None:
        raise RuntimeError("TMDB_API_KEY absent")

    return [
        ("humain", humain),
        ("panne", en_panne),
        ("TMDB", _passe({"ubm-1": _tmdb})),
        ("musique", _passe({
            "ubm-2": _ajoute(L("Deezer", "https://www.deezer.com/album/2")),
            "ubm-3": _remplace_recherche,
            "ubm-4": _ajoute(L("Deezer", "https://www.deezer.com/album/4"),
                             L("Apple Music", "https://music.apple.com/fr/album/y/4")),
            "ubm-5": _ajoute(L("Qobuz", "https://www.qobuz.com/fr-fr/album/cinq/5")),
            "ubm-6": _reecrit_forme,
            "ubm-7": _reordonne_et_ajoute,
            "ubm-8": _reordonne,
            "ubm-9": _trace,
        })),
        ("plateformes", _passe({
            "ubm-11": _chaine,
            "ubm-12": _ajoute(L("Steam", "https://store.steampowered.com/app/620/?l=french", kind="store")),
        })),
    ]


def _fichiers(racine: Path) -> dict[str, str]:
    return {p.relative_to(racine).as_posix(): p.read_text(encoding="utf-8")
            for p in sorted(racine.rglob("*")) if p.is_file()}


def jouer(racine: Path) -> dict[str, Any]:
    """Monte le corpus sous `racine`, lance `chercher` sans la variable, et rend sa sortie."""
    avant = {nom: getattr(common, nom) for nom, _ in _CHEMINS}
    env_outils = getattr(common, "ENV_OUTILS", None)
    variable = os.environ.pop(VARIABLE, None)
    try:
        for nom, sous in _CHEMINS:
            setattr(common, nom, racine / sous)
        # `tools/.env` du poste n'entre jamais dans la sortie (C9, 2c-2) : un fichier absent.
        common.ENV_OUTILS = racine / "absent.env"
        _monter(racine)
        state: dict[str, Any] = {"extracted": ["yt-1", "yt-2"]}
        messages: list[str] = []
        code = lar.chercher(SOURCE, messages.append, state, passes=_passes(racine))
        return {"fichiers": _fichiers(racine), "messages": messages,
                "liensCherches": state.get(lar.ETAT), "code": code}
    finally:
        for nom, valeur in avant.items():
            setattr(common, nom, valeur)
        if env_outils is None:
            del common.ENV_OUTILS
        else:
            common.ENV_OUTILS = env_outils
        if variable is not None:
            os.environ[VARIABLE] = variable
