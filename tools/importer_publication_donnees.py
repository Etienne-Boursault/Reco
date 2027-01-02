"""
importer_publication_donnees.py — lire les données de travail sous la forme publique, et juger chaque champ d'un plan
d'import (plan PR-07v § 4.6.4, étape 3 ; la table IP1 à IP19 au journal du plan, § 25.1.0 ; PR-07v-6, 20/11).

`importer_publication.py` (la commande) appelle `Jugement` : chaque verdict du plan est jugé sur l'état trouvé, et ce
qui est à écrire s'accumule dans `Jugement.travail`, sans rien écrire. La commande n'écrit qu'ensuite, tout jugé.

Choix qui peuvent surprendre :
- PR07v-D207 (07v-6, 20/11) : la valeur actuelle d'un champ est celle de son propriétaire (`02` § 2 : la fiche pour une
  œuvre et ses liens, la mention pour une citation, sauf `note` et `guestWork` que la carte porte), ramenée à la forme
  publique (`liens_oeuvre.nettoyer`, F2 ; la date d'un épisode en instant ; les 14 clés publiées d'`externalIds`),
  jamais la projection du TypeScript, qu'on ne recopie pas (F2) : un propriétaire qui diffère de la projection (une
  carte en désaccord avec sa mention) arrête, il n'écrase jamais ;
- PR07v-D208 : un champ sans écrivain (H7 : le thème et les soutiens d'une source, l'œuvre, l'épisode ou la source
  d'une citation, la source d'un épisode, une source neuve, le rang d'un lien `perso` ou `diffuseur` qui ne suit pas
  d'un retrait ou d'un ajout) arrête en le nommant ; `vignettes` d'un épisode, que le constructeur désigne d'après les
  fichiers, n'est jamais écrit (`derives`) ;
- H14 : un lien se retrouve par sa clé (`cle_lien`, la règle de `cleLien` du TS rejouée sur ses vecteurs K01 et K02,
  F2) ; deux liens des données sous la même clé arrêtent ;
- les types d'une œuvre se comparent sans leur ordre, comme `ecrire_oeuvre` (« l'ordre seul n'est pas un changement ») ;
- PR07v-D213 (revue 1, 20/11) : `juger` passe avant l'écrivain : un champ déjà à l'après n'arrête jamais, même sans écrivain ;
- PR07v-D214 : les noms des cartes et des épisodes créés sont ceux de la chaîne (`noms_fichiers.py`) ;
- PR07v-D215 : le rang d'un lien est le rang publié (`publiees` : illisibles écartés, doublons sautés, comme `liensDe`), et H14
  vaut pour toute opération sur la liste ;
- PR07v-D216 : un `tmdb` changé passe aussi `tmdbType` et `watchPage` à leur valeur d'après (`vers_ecrire_oeuvre`) ;
- PR07v-D218 : les index du `Depot` se mémorisent par phase (`Donnees.oublier` entre deux phases qui écrivent) ;
- PR07v-D222 (tour 2) : un identifiant de citation n'a qu'une forme, `reco_id(préfixe, index)` (`un-0124`, jamais `un-124`).
"""
from __future__ import annotations

import copy
import hashlib
import json
import re
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import common
import liens_fusion
import noms_fichiers
from depot_oeuvres import DepotJson
from domain.registre_fichier import Arret
from liens_oeuvre import nettoyer
from redirections_oeuvres import lire as lire_redirections
from requalifier_mention import ABSENT, lire_mention

#: `CLES_EXTERNES_OEUVRE` de `schemaPublication.ts` (les 13 de `CLES_EXTERNES_RECO`, et `openlibrary`), gardée par `tests/publieur/ecrivainCles.test.ts` (R-9).
CLES_EXTERNES = ("tmdb", "tmdbType", "imdb", "isbn", "musicbrainz", "youtube", "youtubeChannelId", "instagram", "tiktok",
                 "website", "watchPage", "deezer", "spotify", "openlibrary")
LISTES = {"lien": "links", "perso": "customLinks", "diffuseur": "watchProviders"}
ATTRIBUTS = {"lien": ("url", "label", "kind", "ethics", "logoUrl", "region"), "diffuseur": ("name", "url", "region", "ethics")}
ATTRIBUTS["perso"] = ATTRIBUTS["lien"]
#: Les champs que chaque table sait écrire (H7) ; un autre champ arrête.
ECRITS = {
    "oeuvres": ("title", "creator", "year", "releaseDate", "types", "externalIds", "linkOverrides"),
    "citations": ("kind", "guestWork", "recommendedBy", "status", "quote", "extractors", "note", "timestamp", "transcriptSource"),
    "episodes": ("title", "description", "youtubeDuration", "number", "season", "youtubeTitle", "date", "youtubeUrl",
                 "imageUrl", "guests"),
    "sources": ("title", "tagline", "hosts", "description", "website", "youtubeChannel", "rssUrl", "enabled"),
    "redirections": ("vers",),
}
#: SIG-D8 : les champs que le constructeur calcule (le ⚠️ d'une œuvre, depuis la liste des créateurs signalés) : notés,
#: jamais écrits. La copie de `CHAMPS_DERIVES` de `conflit.ts`, gardée par `tests/publieur/ecrivainCles.test.ts`.
DERIVES = {"oeuvres": ("creatorFlag",)}
REQUALIFIES = ("kind", "guestWork", "recommendedBy", "status")
_SOUS_SOURCE = ("sourceId", "episodeGuid", "timestamp", "transcriptSource")
_DE_LA_CARTE = ("note", "guestWork")
_EPISODE = re.compile(r"[A-Za-z0-9._~-]{1,300}")
_JOUR = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_SECONDE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")
_INSTANT = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z")
#: Un champ absent d'un côté (D185 : une propriété absente), distinct de toute valeur JSON.
RIEN: Any = object()
_RIEN = RIEN


def cle_lien(oeuvre: str, liste: str, url: str, region: str | None = None) -> str:
    """`cleLien` de `empreinte.ts` : le SHA-256 du JSON canonique de `[oeuvreId, liste, url, région ou ""]`, 16 chiffres."""
    texte = json.dumps([oeuvre, liste, url, region or ""], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(texte.encode("utf-8")).hexdigest()[:16]


def egal(a: Any, b: Any) -> bool:
    """Deux valeurs JSON égales (un booléen n'égale pas un nombre, comme en JSON)."""
    if a is _RIEN or b is _RIEN:
        return a is b
    return json.dumps(a, sort_keys=True, ensure_ascii=False) == json.dumps(b, sort_keys=True, ensure_ascii=False)


def instant(date: Any) -> Any:
    """La date d'un épisode comme la publie le constructeur (`instantIso`, F-9) : un jour devient son minuit UTC, une heure
    sans millièmes reçoit `.000` ; une date qui n'existe pas (`2021-02-30`), une année avant 1000 ou une autre forme
    restent brutes, comme `instantIso(...) ?? e.date`."""
    if not isinstance(date, str):
        return date
    forme = f"{date}T00:00:00.000Z" if _JOUR.fullmatch(date) else f"{date[:-1]}.000Z" if _SECONDE.fullmatch(date) else date
    m = _INSTANT.fullmatch(forme)
    if m is None or int(m[1]) < 1000:
        return date
    try:
        datetime(*(int(x) for x in m.groups()[:6]), int(m[7]) * 1000)
    except ValueError:
        return date
    return forme


def date_stockee(valeur: str) -> str:
    """L'inverse d'`instant` pour l'écriture : un minuit s'écrit en jour, comme les dates du corpus."""
    return valeur[:10] if valeur.endswith("T00:00:00.000Z") else valeur


def projeter(doc: dict[str, Any] | None, champs: tuple[str, ...] | None = None) -> dict[str, Any]:
    propre = nettoyer(doc or {}) or {}
    return {k: v for k, v in propre.items() if champs is None or k in champs}


def ligne_oeuvre(fiche: dict[str, Any]) -> dict[str, Any]:
    """La ligne publique d'une fiche (une copie : rien n'est écrit)."""
    ligne = projeter(fiche, ("id", "title", "types", "creator", "year", "releaseDate", "linkOverrides"))
    ids = {k: v for k, v in (projeter(fiche).get("externalIds") or {}).items() if k in CLES_EXTERNES}
    tmdb = ids.get("tmdb")
    if isinstance(tmdb, str) and re.fullmatch(r"0|[1-9]\d{0,15}", tmdb):  # R-V7
        ids = {**ids, "tmdb": int(tmdb)}
    return {**ligne, **({"externalIds": ids} if ids else {})}


def ligne_citation(mention: dict[str, Any], carte: dict[str, Any] | None) -> dict[str, Any]:
    """La ligne publique d'une citation : la mention, sauf `note` et `guestWork`, que porte la carte (une copie)."""
    m = projeter(mention)
    c = projeter(carte) if carte is not None else m
    a_plat = {k: m[k] for k in ("id", "itemId", "status", "recommendedBy", "extractors", "quote") if k in m}
    sous = {k: v for k, v in (m.get("sourceRef") or {}).items() if k in _SOUS_SOURCE}
    return {**a_plat, **sous, **{k: c[k] for k in _DE_LA_CARTE if k in c}, "kind": m.get("kind", "reco")}


def ligne_episode(doc: dict[str, Any]) -> dict[str, Any]:
    ligne = projeter(doc)
    if "date" in ligne:
        ligne["date"] = instant(ligne["date"])
    return ligne


def ligne_lien(oeuvre: str, liste: str, rang: int, entree: Any) -> dict[str, Any]:
    attrs = projeter(entree if isinstance(entree, dict) else {}, ATTRIBUTS[liste])
    return {"id": cle_lien(oeuvre, liste, str(attrs.get("url")), attrs.get("region")), "oeuvreId": oeuvre, "liste": liste,
            "rang": rang, **attrs}


def lues(liste: str, brutes: Any) -> list[tuple[int, dict[str, Any]]]:
    """Les entrées lisibles d'une liste de liens avec leur place brute, comme `liensLus` et `diffuseursLus` de
    `normaliserOeuvre.ts` (R-3) : un lien sans adresse ou sans libellé, un diffuseur sans adresse ou sans nom sont écartés."""
    sortie: list[tuple[int, dict[str, Any]]] = []
    for i, brute in enumerate(brutes if isinstance(brutes, list) else []):
        e = nettoyer(brute)
        if liste != "diffuseur":
            if (lu := liens_fusion.lire_lien(e).lien) is not None:
                sortie.append((i, lu))
        elif isinstance(e, dict) and isinstance(e.get("url"), str) and isinstance(e.get("name"), str):
            d = {"name": e["name"], "url": e["url"]}
            if isinstance(e.get("region"), str):
                d["region"] = e["region"]
            if isinstance(e.get("ethics"), str) and e["ethics"] in liens_fusion.ETHIQUES:
                d["ethics"] = e["ethics"]
            sortie.append((i, d))
    return sortie


def publiees(oeuvre: str, liste: str, brutes: Any) -> list[tuple[int, dict[str, Any]]]:
    """Les lignes publiées d'une liste, avec leur place brute, comme `liensDe` après `sansDoublon` (R-3) : les doublons
    d'adresse et de région sont sautés (le premier est gardé), et le rang est la place dans ce qui reste."""
    vus: set[tuple[str, str]] = set()
    sortie: list[tuple[int, dict[str, Any]]] = []
    for i, e in lues(liste, brutes):
        if (e["url"], e.get("region", "")) not in vus:
            vus.add((e["url"], e.get("region", "")))
            sortie.append((i, ligne_lien(oeuvre, liste, len(sortie), e)))
    return sortie


def cles_doubles(oeuvre: str, liste: str, brutes: Any) -> set[str]:
    """H14 : les clés portées par deux liens lisibles de la liste (`publiees` cache le second ; un retrait du premier le montrerait)."""
    comptes = Counter(ligne_lien(oeuvre, liste, 0, e)["id"] for _, e in lues(liste, brutes))
    return {cle for cle, n in comptes.items() if n > 1}


@dataclass
class Travail:
    """Ce que le plan fera écrire, une fois tout jugé (l'ordre d'écriture est celui de la commande)."""
    oeuvres: dict[str, dict[str, Any]] = field(default_factory=dict)      # changements pour `ecrire_oeuvre`
    attendus: dict[str, dict[str, Any]] = field(default_factory=dict)     # la valeur publique visée, par œuvre et champ
    fiches_neuves: dict[str, dict[str, Any]] = field(default_factory=dict)
    documents: dict[Path, dict[str, Any]] = field(default_factory=dict)  # épisodes et sources, en valeur
    citations: dict[str, dict[str, Any]] = field(default_factory=dict)   # champs par mention
    citations_neuves: dict[str, tuple[dict[str, Any], dict[str, Any] | None]] = field(default_factory=dict)
    redirections: dict[str, str] | None = None
    marques: list[str] = field(default_factory=list)
    resume: dict[str, list[str]] = field(default_factory=lambda: {k: [] for k in ("ecrits", "dejaFaits", "crees", "retires", "marques", "derives")})


class Donnees:
    """Les données de travail d'une source, lues par le `Depot` (O2-1) et à côté de lui."""

    def __init__(self, contenu: Path, source: str) -> None:
        self.contenu, self.source = contenu, source
        self._index: dict[Any, Any] = {}
        self.depot = DepotJson(items=contenu / "items", mentions_dir=contenu / "mentions", recos=contenu / "recos", memo=self._memoiser)
        self._episodes: dict[str, Path] | None = None
        self._liens: dict[str, tuple[str, str]] | None = None
        self.table_redirections = lire_redirections(self.fichier_redirections)

    def _memoiser(self, cle: Any, lire: Callable[[], Any]) -> Any:
        """R-8 (F12) : les index des mentions et des cartes se lisent une fois par phase, pas à chaque citation et chaque œuvre."""
        if cle not in self._index:
            self._index[cle] = lire()
        return self._index[cle]

    def oublier(self) -> None:
        """À appeler quand l'écriture change des cartes ou des mentions que la phase suivante relit : l'index se relit."""
        self._index.clear()

    @property
    def fichier_redirections(self) -> Path:
        return self.contenu / "redirections-oeuvres.json"

    def adresse(self, oeuvre: str) -> str:
        return f"/{self.source}/oeuvre/{oeuvre}"

    def fiche(self, iid: str) -> dict[str, Any] | None:
        return self.depot.lire_fiche(self.source, iid)

    def mention(self, mid: str) -> dict[str, Any] | None:
        return lire_mention(self.source, mid, self.contenu / "mentions")

    def carte(self, mid: str) -> tuple[Path, dict[str, Any]] | None:
        return self.depot.cartes(self.source, [mid]).get(mid)

    def chemin_carte(self, mid: str) -> Path:
        """Le fichier de la carte d'une citation créée, nommé comme le corpus et comme `extract_recos` (R-2 : une seule règle,
        `noms_fichiers.reco_filename`) : `_plus_grand_numero` lit le nom ET l'`id`, mais une carte illisible sous un autre
        nom échapperait au compteur, qui réattribuerait l'index."""
        try:
            prefixe = common.reco_prefix(self.source)
        except FileNotFoundError as exc:
            raise Arret(f"citations {mid} : la source {self.source} n’a pas de préfixe de reco ({exc})") from exc
        index = noms_fichiers.reco_index_of_id(mid, prefixe)
        if index is None:
            raise Arret(f"citations {mid} : identifiant hors de la forme « {prefixe}-NNNN » du corpus")
        return self.contenu / "recos" / self.source / noms_fichiers.reco_filename(index)

    def chemin_episode(self, ligne: dict[str, Any]) -> Path:
        """Où écrire un épisode créé : comme `fetch_episodes` (R-5, `noms_fichiers.episode_path`)."""
        return noms_fichiers.episode_path(self.contenu / "episodes" / self.source, ligne)

    def episode(self, guid: str) -> tuple[Path, dict[str, Any] | None]:
        if not _EPISODE.fullmatch(guid):
            raise Arret(f"episodes {guid!r} : GUID hors de son format")
        if self._episodes is None:
            self._episodes = {}
            for p in sorted((self.contenu / "episodes" / self.source).rglob("*.json")):
                g = json.loads(p.read_text(encoding="utf-8")).get("guid")
                if isinstance(g, str):
                    self._episodes.setdefault(g, p)
        p = self._episodes.get(guid)
        return (p, json.loads(p.read_text(encoding="utf-8"))) if p else (self.contenu / "episodes" / self.source / f"{guid}.json", None)

    def source_doc(self, sid: str) -> tuple[Path, dict[str, Any] | None]:
        p = self.contenu / "sources" / f"{sid}.json"
        return p, (json.loads(p.read_text(encoding="utf-8")) if p.exists() else None)

    def lien(self, cle: str) -> tuple[str, str] | None:
        """L'œuvre et la liste du lien de clé `cle`, sur toutes les fiches de la source ; H14 (deux liens lisibles sous la même
        clé) est jugé par `Jugement._liste`, pour toute opération sur la liste."""
        if self._liens is None:
            self._liens = {}
            for p in sorted((self.contenu / "items" / self.source).glob("*.json")):
                f = self.fiche(p.stem) or {}
                for liste, nom in LISTES.items():
                    for _, e in lues(liste, f.get(nom)):
                        self._liens.setdefault(ligne_lien(p.stem, liste, 0, e)["id"], (p.stem, liste))
        return self._liens.get(cle)


def juger(table: str, cle: str, champ: str, actuel: Any, c: dict[str, Any]) -> bool:
    """IP1 à IP4 : vrai s'il faut écrire `apres`, faux s'il y est déjà ; arrêt sinon."""
    apres = c.get("apres", _RIEN)
    if egal(actuel, apres):
        return False
    if c.get("avantActuel") is True or egal(actuel, c.get("avant", _RIEN)):
        return True
    raise Arret(f"{table} {cle} {champ} : ni l’avant ni l’après : un conflit né depuis le plan, rien n’est écrit")


def vers_ecrire_oeuvre(champ: str, actuel: Any, apres: Any) -> dict[str, Any]:
    """Les changements d'`ecrire_oeuvre` (forme de la carte) qui mènent d'`actuel` à `apres` pour un champ public."""
    from ecrire_oeuvre import Liste
    if champ == "types":
        a, b = list(actuel or []) if actuel is not _RIEN else [], list(apres or []) if apres is not _RIEN else []
        return {"types": Liste(tuple(t for t in b if t not in a), tuple(t for t in a if t not in b))}
    if champ in ("externalIds", "linkOverrides"):
        a = actuel if isinstance(actuel, dict) else {}
        b = apres if isinstance(apres, dict) else {}
        ecrits = {f"{champ}.{k}": (str(b[k]) if k in b else ABSENT) for k in sorted(set(a) | set(b)) if not egal(a.get(k, _RIEN), b.get(k, _RIEN))}
        if "externalIds.tmdb" in ecrits:  # R-4 / IP20 : le type et la page de l'ancien numéro, à leur valeur d'après
            ecrits |= {f"externalIds.{k}": (str(b[k]) if k in b else ABSENT) for k in ("tmdbType", "watchPage")}
        # `isbns` n'est pas publié (hors de CLES_EXTERNES) : un `isbn` changé l'emporte par la règle de suite d'`ecrire_oeuvre`
        # (« ISBN-MULTI A », 14/12/2026), pas par ici (`test_isbn_un_isbn_change_par_l_import_emporte_sa_liste_isbns`).
        return ecrits
    return {champ: ABSENT if apres is _RIEN else copy.deepcopy(apres)}


__all__ = [
    "ATTRIBUTS",
    "CLES_EXTERNES",
    "DERIVES",
    "ECRITS",
    "LISTES",
    "REQUALIFIES",
    "RIEN",
    "Arret",
    "Donnees",
    "Travail",
    "cle_lien",
    "cles_doubles",
    "date_stockee",
    "egal",
    "instant",
    "juger",
    "ligne_citation",
    "ligne_episode",
    "ligne_lien",
    "ligne_oeuvre",
    "lues",
    "projeter",
    "publiees",
    "vers_ecrire_oeuvre",
]
