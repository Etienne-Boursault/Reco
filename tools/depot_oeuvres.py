"""
depot_oeuvres.py — où l'écriture de l'œuvre lit et écrit (O2-1, PR-MC-outils-2).

`ecrire_oeuvre` passe par un `Depot` : fiches, mentions et cartes. `DepotJson`
est le corpus JSON de `reco-v2` ; PR-IMPORT branchera les données de travail
de venus sans reprendre la commande.

L'index des mentions et des cartes ne relit un fichier que s'il a changé (date,
taille, numéro de fichier). Un fichier modifié depuis moins de deux secondes
est toujours relu : une réécriture de même taille dans le même battement
d'horloge passerait sinon inaperçue. Un fichier illisible arrête tout, puisqu'il
pourrait être l'une des copies de l'œuvre.

D26 (plan 2c-3, § 5.3, 14/11) : la panne de lecture (une `OSError`, à la
lecture d'un fichier, à `os.scandir`, à `stat` ou au test d'existence) lève
`LectureEnPanne`, une `ValueError` : les appelants qui n'attrapent que
`ValueError` ne changent pas, et la réunion de la finalisation (2c-3b) la
distingue d'une donnée illisible, pour reprendre l'épisode au lieu de
différer la fiche. I10 : `mentions()` ne lit `sourceRef` que s'il est un
objet, comme `lecture.objet` en TS, et rend aussi `sourceId`.

B6 (ménage M1 de PR-MC-outils-2, 15/11) : `a_mention` dit si la mention d'une
carte existe, dans le dossier des mentions du dépôt ; « Corriger » une carte
écartée le testait sous `common.MENTIONS_DIR`, hors du `Depot`.
"""

from __future__ import annotations

import copy
import os
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

import common
from repository._base import validate_id, validate_source_id, write_json_idempotent

#: En deçà, la date d'un fichier ne prouve pas qu'il n'a pas changé depuis la lecture.
RECENT_NS = 2_000_000_000


def signature_fichier(e: os.DirEntry[str]) -> tuple[int, int, int]:
    """Ce qui dit qu'un fichier n'a pas changé depuis sa lecture : date, taille et
    numéro de fichier (un fichier remplacé à l'identique change de numéro), sauf
    s'il date de moins de `RECENT_NS`. Le numéro vient de `inode()` : sous
    Windows, le `stat()` d'une entrée de `scandir` le laisse à 0."""
    st = e.stat()
    return (st.st_mtime_ns, st.st_size, e.inode())


class LectureEnPanne(ValueError):
    """D26 : la lecture a échoué (une `OSError`), pas la donnée ; la cause est dans `__cause__`."""


class Depot(Protocol):
    """Où vivent fiches, mentions et cartes (O2-1)."""

    def lire_fiche(self, source_id: str, item_id: str) -> dict[str, Any] | None: ...
    def ecrire_fiche(self, source_id: str, item_id: str, doc: dict[str, Any]) -> bool: ...
    def mentions(self, source_id: str) -> list[dict[str, Any]]: ...
    def mentions_de(self, source_id: str, item_id: str) -> list[dict[str, Any]]: ...
    def a_mention(self, source_id: str, reco_id: str) -> bool: ...
    def cartes(self, source_id: str, ids: Iterable[str]) -> dict[str, tuple[Path, dict[str, Any]]]: ...
    def ecrire_carte(self, chemin: Path, doc: dict[str, Any]) -> bool: ...


_INDEX: dict[tuple[Path, str], dict[str, tuple[tuple[int, int, int], Any]]] = {}


def _indexer(dossier: Path, quoi: str, extraire: Callable[[dict[str, Any]], Any]) -> dict[str, Any]:
    """`extraire` sur chaque fichier JSON du dossier, par nom (voir l'en-tête)."""
    vus = _INDEX.setdefault((dossier, quoi), {})
    lus: dict[str, Any] = {}
    maintenant = time.time_ns()
    try:
        entrees = sorted(os.scandir(dossier), key=lambda x: x.name) if dossier.is_dir() else []
    except OSError as exc:
        raise LectureEnPanne(f"{quoi} : dossier {dossier.name} illisible : {exc}") from exc
    for e in entrees:
        if not e.name.endswith(".json"):
            continue
        try:
            signature = signature_fichier(e)
        except OSError as exc:
            raise LectureEnPanne(f"{quoi} illisible {e.name} : {exc}") from exc
        if vus.get(e.name, (None,))[0] != signature or maintenant - signature[0] < RECENT_NS:
            try:
                doc = common.read_json(Path(e.path))
            except OSError as exc:
                raise LectureEnPanne(f"{quoi} illisible {e.name} : {exc}") from exc
            except ValueError as exc:
                raise ValueError(f"{quoi} illisible {e.name} : {exc}") from exc
            vus[e.name] = (signature, extraire(doc) if isinstance(doc, dict) else None)
        lus[e.name] = vus[e.name][1]
    for nom in set(vus) - set(lus):
        del vus[nom]
    return lus


def _resume(m: dict[str, Any]) -> dict[str, Any]:
    """Ce que `mentions()` garde d'une mention ; `sourceRef` n'est lu que s'il est un objet (I10)."""
    ref = m.get("sourceRef")
    ref = ref if isinstance(ref, dict) else {}
    return {"id": m.get("id"), "itemId": m.get("itemId"), "status": m.get("status"),
            "episodeGuid": ref.get("episodeGuid"), "sourceId": ref.get("sourceId")}


@dataclass(frozen=True)
class DepotJson:
    """Le corpus JSON : `items/`, `mentions/`, `recos/` ; par défaut ceux de `common`, résolus à l'appel.
    `memo` : où garder les index des mentions et des cartes (la requête de la
    relecture, `rattachement_etat.memo_requete`) ; sans lui, chaque appel les relit."""
    items: Path | None = None
    mentions_dir: Path | None = None
    recos: Path | None = None
    memo: Callable[[Any, Callable[[], Any]], Any] | None = None

    def _index(self, dossier: Path, quoi: str, extraire: Callable[[dict[str, Any]], Any]) -> dict[str, Any]:
        lire = lambda: _indexer(dossier, quoi, extraire)
        return lire() if self.memo is None else self.memo(("index", dossier, quoi), lire)  # type: ignore[no-any-return]

    def _fiche(self, source_id: str, item_id: str) -> Path:
        validate_source_id(source_id)
        validate_id("item_id", item_id)
        return (self.items or common.ITEMS_DIR) / source_id / f"{item_id}.json"

    def lire_fiche(self, source_id: str, item_id: str) -> dict[str, Any] | None:
        p = self._fiche(source_id, item_id)
        try:
            if not p.exists():
                return None
            doc = common.read_json(p)
        except OSError as exc:
            raise LectureEnPanne(f"fiche {item_id} illisible : {exc}") from exc
        except ValueError as exc:
            raise ValueError(f"fiche {item_id} illisible : {exc}") from exc
        if not isinstance(doc, dict) or doc.get("id") != item_id:
            raise ValueError(f"fiche {item_id} : le fichier porte un autre identifiant")
        return doc

    def ecrire_fiche(self, source_id: str, item_id: str, doc: dict[str, Any]) -> bool:
        return write_json_idempotent(self._fiche(source_id, item_id), doc)

    def mentions(self, source_id: str) -> list[dict[str, Any]]:
        """Toutes les mentions de la source : identifiant, œuvre, statut, épisode et source (I10)."""
        index = self._index((self.mentions_dir or common.MENTIONS_DIR) / source_id, "mention", _resume)
        return [m for m in index.values() if m and isinstance(m["id"], str)]

    def mentions_de(self, source_id: str, item_id: str) -> list[dict[str, Any]]:
        """Les mentions de l'œuvre ; ses copies sont celles de leurs cartes qui ne sont
        pas écartées (`ecrire_oeuvre.copies`) : le statut de la carte fait foi."""
        return [m for m in self.mentions(source_id) if m["itemId"] == item_id]

    def a_mention(self, source_id: str, reco_id: str) -> bool:
        """La mention de la carte existe (B6) ; le même chemin et le même test qu'avant."""
        try:
            return ((self.mentions_dir or common.MENTIONS_DIR) / source_id / f"{reco_id}.json").exists()
        except OSError as exc:
            raise LectureEnPanne(f"mention {reco_id} : existence illisible : {exc}") from exc

    def cartes(self, source_id: str, ids: Iterable[str]) -> dict[str, tuple[Path, dict[str, Any]]]:
        """Les cartes de ces citations, par identifiant, telles que l'index les a
        lues (une copie : l'appelant peut la modifier). Un identifiant en double
        garde son premier fichier par nom, comme `indexer` du TS (point 7 du § 14
        du plan 2c-3, 2c-3b)."""
        dossier = (self.recos or common.RECOS_DIR) / source_id
        voulus = set(ids)
        out: dict[str, tuple[Path, dict[str, Any]]] = {}
        for nom, doc in self._index(dossier, "carte", lambda r: r).items():
            if doc is not None and doc.get("id") in voulus and doc["id"] not in out:
                out[doc["id"]] = (dossier / nom, copy.deepcopy(doc))
        return out

    def cartes_par_episode(self, source_id: str) -> dict[str, list[dict[str, Any]]]:
        """Les cartes de chaque épisode, dans l'ordre des fichiers, par le même index
        que `cartes`, à lire sans les modifier."""
        par_episode: dict[str, list[dict[str, Any]]] = {}
        for doc in self._index((self.recos or common.RECOS_DIR) / source_id, "carte", lambda r: r).values():
            if doc is not None and doc.get("episodeGuid"):
                par_episode.setdefault(str(doc["episodeGuid"]), []).append(doc)
        return par_episode

    def ecrire_carte(self, chemin: Path, doc: dict[str, Any]) -> bool:
        return common.write_json_if_changed(chemin, doc)


__all__ = ["RECENT_NS", "Depot", "DepotJson", "LectureEnPanne", "signature_fichier"]
