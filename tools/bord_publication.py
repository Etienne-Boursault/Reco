"""bord_publication.py — ce que le `/bord` lit des registres du publieur : les épisodes publiés et leur heure (BV-4a, T5).

Lit `deja-publies.json`, `registre/publications.jsonl` et `exports/<n>.export.gz` du dossier d'une source, écrits par
le TypeScript de `src/publieur/` (`etatDeTravail.ts`, `registres.ts`, `exportComplet.ts`), et rend une `Publication` :
- `publies` : les guids déjà publiés, à passer à `bord_episode.lire_episode(publies=…)` ;
- `heures` : guid → instant de la publication, à passer à `lire_episode(heures_publication=…)` ;
- `non_confirmes` : les envois dont la dernière ligne n'est pas une confirmation (refusé, abandonné…) ET dont le numéro
  dépasse celui de la dernière publication confirmée, pour le bloc « publication en attente ou en échec » que T6 assemble.
  Un abandon ou un refus d'un numéro déjà dépassé par une confirmation ne reviendra pas : il reste au registre, qui ne
  s'efface pas, mais n'est plus « à faire » (revue de BV-4a, tour 1, constat 4 ; sans cela il alertait pour toujours).
La forme des registres n'est jamais recopiée ici à la main : `tests/fixtures/bord/registres-publieur.json` est écrit par le
vrai code du publieur (`tests/publieur/registresBord.test.ts`, F1) et porte ses conclusions, que les tests exigent d'ici.

LES RÈGLES DU PUBLIEUR REPRISES
-------------------------------
- Plusieurs lignes par `envoiId` : la dernière fait foi (PR07v-D45, `dernieresParEnvoi`). Un envoi refusé puis repris est
  confirmé ; l'heure d'une publication est celle de la ligne confirmante, pas du refus.
- Une confirmation est `applique` ou `deja-applique` (`estConfirmation`) : `refuse` et `abandonnee` n'en sont pas. Cette
  table est dite deux fois (TS et ici, F2) ; la fixture les joue toutes les deux.
- Une dernière ligne sans fin de ligne est en cours d'écriture : elle n'est pas lue (D13, D70).
- `deja-publies.json` est un cache : l'union des épisodes des exports confirmés jusqu'à `jusqua`. Il n'est complété qu'à
  une préparation (`dejaPublies`, D40) : une publication confirmée au-delà de `jusqua` n'y est pas. `publies` y ajoute donc
  les épisodes des exports des publications confirmées de numéro supérieur, comme le fait le TS.

ABSENT, ILLISIBLE (F4 : jamais un défaut muet)
----------------------------------------------
- Un registre absent est vide (rien publié, encore) : `publies` est un ensemble vide, sans rien au journal.
- Un registre illisible (JSON cassé, forme inattendue, export manquant, tronqué ou plus gros que la borne) donne `None`,
  avec la raison au journal : T4 dit alors « inconnu » et non « pas publié ». `publications.jsonl` illisible rend aussi
  `publies` inconnu (le cache pourrait être périmé) ; `deja-publies.json` illisible laisse `non_confirmes` lisible.
- Seules les clés utiles sont exigées des lignes de `publications.jsonl` ; le schéma complet reste celui du TS.

LES HEURES, À LA DEMANDE
------------------------
Une ligne de `publications.jsonl` n'a pas de guid : l'heure d'un épisode se lit dans les exports. `heures[guid]` cherche, des
publications confirmées la plus récente vers la plus ancienne, la première dont l'export contient l'épisode, puis remonte
tant que les exports le contiennent ; l'heure est celle de la plus ancienne de cette suite. Rien n'est lu avant la
première demande, et un export lu l'est une seule fois.
Raccourci : au plus `EXPORTS_LUS_MAX` exports par épisode ; au-delà, l'heure est inconnue (dit au journal), à relever si le
`/bord` doit un jour dater un épisode publié depuis plus de vingt publications.
"""
from __future__ import annotations

import json
import logging
import re
import zlib
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

log = logging.getLogger("reco.bord_publication")

CONFIRMATIONS = frozenset({"applique", "deja-applique"})
# Le plafond du TS (`ENVOI_DECOMPRESSE_MAX`, `src/lib/catalog/plafonds.ts`) : 32 Mio décompressés.
EXPORT_DECOMPRESSE_MAX = 32 * 1024 * 1024
EXPORTS_LUS_MAX = 20
_RESULTAT = re.compile(r"[a-z][a-z-]*", re.ASCII)


class _Illisible(Exception):
    """Un registre qui ne se lit pas ; le message dit pourquoi, sans rien du contenu."""


def _entier(valeur: object, minimum: int) -> bool:
    return type(valeur) is int and valeur >= minimum


def _lire_cache(dossier: Path) -> tuple[int, frozenset[str]]:
    """`(jusqua, guids)` de `deja-publies.json` ; absent : `(0, ∅)`."""
    try:
        donnees = json.loads((dossier / "deja-publies.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return 0, frozenset()
    except (OSError, ValueError) as e:  # ValueError : JSON cassé ou octets qui ne sont pas de l'UTF-8
        raise _Illisible(f"{type(e).__name__}") from e
    if (not isinstance(donnees, dict) or set(donnees) != {"v", "source", "jusqua", "guids"} or donnees["v"] != 1
            or type(donnees["v"]) is not int or not isinstance(donnees["source"], str) or not _entier(donnees["jusqua"], 0)
            or not isinstance(donnees["guids"], list) or not all(isinstance(g, str) for g in donnees["guids"])):
        raise _Illisible("forme inattendue")
    return donnees["jusqua"], frozenset(donnees["guids"])


def _lire_publications(dossier: Path) -> dict[str, dict[str, Any]]:
    """La dernière ligne de chaque `envoiId` (PR07v-D45), dans l'ordre de première apparition ; absent : rien."""
    try:
        octets = (dossier / "registre" / "publications.jsonl").read_bytes()
    except FileNotFoundError:
        return {}
    except OSError as e:
        raise _Illisible(f"{type(e).__name__}") from e
    dernieres: dict[str, dict[str, Any]] = {}
    # Ce qui suit le dernier LF est une ligne en cours d'écriture (D13, D70) : elle n'est pas lue.
    for rang, brut in enumerate(octets[: octets.rfind(b"\n") + 1].split(b"\n")[:-1], start=1):
        if not brut.strip():
            continue
        try:
            ligne = json.loads(brut.decode("utf-8"))
        except ValueError as e:
            raise _Illisible(f"ligne {rang} : pas du JSON") from e
        if (not isinstance(ligne, dict) or not isinstance(ligne.get("envoiId"), str) or not ligne["envoiId"]
                or not isinstance(ligne.get("resultat"), str) or not _RESULTAT.fullmatch(ligne["resultat"])
                or not _entier(ligne.get("numero"), 1) or not isinstance(ligne.get("le"), str) or not ligne["le"]):
            raise _Illisible(f"ligne {rang} : forme inattendue")
        dernieres[ligne["envoiId"]] = {k: ligne[k] for k in ("envoiId", "numero", "resultat", "le")}
    return dernieres


def _guids_de_l_export(dossier: Path, numero: int) -> frozenset[str]:
    """Les guids de la table `episodes` de `exports/<numero>.export.gz` (gzip de lignes `table<TAB>json`)."""
    try:
        gz = (dossier / "exports" / f"{numero}.export.gz").read_bytes()
    except OSError as e:
        raise _Illisible(f"export {numero} : {type(e).__name__}") from e
    flux = zlib.decompressobj(wbits=31)
    try:
        texte = flux.decompress(gz, EXPORT_DECOMPRESSE_MAX + 1)
    except zlib.error as e:
        raise _Illisible(f"export {numero} : pas du gzip") from e
    if len(texte) > EXPORT_DECOMPRESSE_MAX:
        raise _Illisible(f"export {numero} : dépasse la borne de {EXPORT_DECOMPRESSE_MAX} octets décompressés")
    if not flux.eof:
        raise _Illisible(f"export {numero} : tronqué")
    guids: set[str] = set()
    try:
        for ligne in texte.decode("utf-8").split("\n"):
            if ligne.startswith("episodes\t"):
                guid = json.loads(ligne[len("episodes\t"):]).get("guid")
                if not isinstance(guid, str):
                    raise _Illisible(f"export {numero} : un épisode sans guid")
                guids.add(guid)
    except (ValueError, AttributeError) as e:  # JSON cassé, octets invalides, ou une ligne qui n'est pas un objet
        raise _Illisible(f"export {numero} : ligne d'épisode illisible") from e
    return frozenset(guids)


class _Heures(Mapping[str, str]):
    """guid → instant de la publication ; un export n'est lu qu'à la première demande qui en a besoin."""

    def __init__(self, dossier: Path, publies: frozenset[str], confirmees: list[tuple[int, str]]) -> None:
        self._dossier, self._publies, self._confirmees = dossier, publies, confirmees
        self._exports: dict[int, frozenset[str] | None] = {}
        self._connues: dict[str, str | None] = {}

    def _export(self, numero: int) -> frozenset[str] | None:
        if numero not in self._exports:
            try:
                self._exports[numero] = _guids_de_l_export(self._dossier, numero)
            except _Illisible as e:
                log.warning("publication : %s ; heures des épisodes qu'il contient inconnues", e)
                self._exports[numero] = None
        return self._exports[numero]

    def _chercher(self, guid: str) -> str | None:
        trouve: str | None = None
        for lus, (numero, le) in enumerate(reversed(self._confirmees)):
            if lus >= EXPORTS_LUS_MAX:  # raccourci : voir l'en-tête
                log.warning("publication : plafond de %d exports lus atteint, heure d'un épisode publié inconnue", EXPORTS_LUS_MAX)
                return None
            guids = self._export(numero)
            if guids is None:
                return None
            if guid in guids:
                trouve = le
            elif trouve is not None:
                return trouve
        if trouve is None:
            log.warning("publication : un épisode publié n'est dans aucun export lu, heure inconnue")
        return trouve

    def __getitem__(self, guid: str) -> str:
        if guid not in self._publies:
            raise KeyError(guid)
        if guid not in self._connues:
            self._connues[guid] = self._chercher(guid)
        heure = self._connues[guid]
        if heure is None:
            raise KeyError(guid)
        return heure

    def __iter__(self) -> Iterator[str]:
        return iter(self._publies)

    def __len__(self) -> int:
        return len(self._publies)


@dataclass(frozen=True)
class Publication:
    """Ce que le `/bord` tire des registres ; `None` : le registre ne s'est pas lu (inconnu, pas « rien »)."""
    publies: frozenset[str] | None
    heures: Mapping[str, str]
    non_confirmes: tuple[dict[str, Any], ...] | None


def _a_faire(envois: Mapping[str, dict[str, Any]]) -> tuple[dict[str, Any], ...]:
    """Les envois non confirmés d'un numéro supérieur à la dernière confirmation (0 s'il n'y en a aucune : tous restent)."""
    derniere = max((e["numero"] for e in envois.values() if e["resultat"] in CONFIRMATIONS), default=0)
    return tuple(e for e in envois.values() if e["resultat"] not in CONFIRMATIONS and e["numero"] > derniere)


def lire_publication(dossier: Path) -> Publication:
    """Lit les registres du publieur sous `dossier` (celui d'une source) ; un registre absent est vide, illisible est `None`."""
    try:
        envois: dict[str, dict[str, Any]] | None = _lire_publications(dossier)
    except _Illisible as e:
        log.warning("publication : publications.jsonl illisible (%s) ; publiés, heures et envois non confirmés inconnus", e)
        envois = None
    try:
        cache: tuple[int, frozenset[str]] | None = _lire_cache(dossier)
    except _Illisible as e:
        log.warning("publication : deja-publies.json illisible (%s) ; épisodes publiés inconnus", e)
        cache = None
    non_confirmes = None if envois is None else _a_faire(envois)
    if envois is None or cache is None:
        return Publication(None, _Heures(dossier, frozenset(), []), non_confirmes)
    jusqua, publies = cache[0], set(cache[1])
    # Une confirmation par numéro (la dernière du registre) : son heure est celle de la publication.
    par_numero = {e["numero"]: e["le"] for e in envois.values() if e["resultat"] in CONFIRMATIONS}
    confirmees = sorted(par_numero.items())
    try:
        for numero, _ in confirmees:
            if numero > jusqua:  # le cache est périmé pour elles (D40)
                publies |= _guids_de_l_export(dossier, numero)
    except _Illisible as e:
        log.warning("publication : %s ; épisodes publiés inconnus", e)
        return Publication(None, _Heures(dossier, frozenset(), []), non_confirmes)
    fige = frozenset(publies)
    return Publication(fige, _Heures(dossier, fige, confirmees), non_confirmes)
