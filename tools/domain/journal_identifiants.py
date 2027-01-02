"""Le journal des événements d'identifiant de venus (plan PR-07v § 4.3.2 ; `02` § 7.3, R-ID-9 ;
PR07v-D13, D32 ; PR-07v-3a, 19/11).

`noter(evenement)` ajoute une ligne à `<sortie de la chaîne>/publication/evenements-identifiants.jsonl` :
`emettre`, `fusionner`, `scinder` ou `supprimer` d'une œuvre, et l'heure `le`. Le publieur (TS)
la lit et la porte dans le lot suivant (`src/publieur/retraits.ts`, `lireIdentifiants`).

Choix qui peuvent surprendre :
- PR07v-D13 : **aucun appelant** dans PR-07v. Les opérations du registre (`Registre.emettre`,
  `fusionner_fiche`…) ne sont pas encore durables (le registre se recalcule de Git) : PR-IMPORT
  branchera les appels quand il écrira le registre de la V2. D'ici là, les lots de venus n'ont
  aucun événement d'identifiant, ce que le site accepte (Q-02) ;
- PR07v-D32 : ce module ne lit pas l'interrupteur de la publication (`04` § 6) : un événement d'identifiant est une donnée
  de travail, que couper la publication ne doit pas perdre ; il s'écrit sous le verrou de la
  chaîne, que tient son appelant ;
- la ligne est le JSON canonique du publieur (clés triées, aucun espace, UTF-8 sans échappement)
  suivi d'un LF, écrite en binaire (F13) puis forcée (`fsync`) ; les clés sont en ASCII, si bien que
  le tri de Python est celui de JavaScript (RFC 8785) ;
- PR07v-D70, recopiée : un ajout après une dernière ligne pas finie (sans LF) est refusé, comme
  `ajouterLigne` du publieur : il la collerait à la ligne neuve ;
- un événement hors de sa forme lève `ValueError` avant toute écriture : le schéma est celui que
  lit le TypeScript (`LIGNE_IDENTIFIANT`), et le format d'un identifiant celui de `FORMATS.oeuvre` ;
- PR07v-D100 (revue 1 de 07v-3a, R-2, 19/11) : `le` se juge comme `instantIso` du TypeScript, par un
  aller-retour (l'instant construit, puis écrit au même format, doit redonner le texte : ni
  30 février, ni 24 h, ni seconde 60), une année d'au moins 1000, et des chiffres ASCII seuls
  (`re.ASCII` : la classe des chiffres d'un motif Python admet sinon ceux de toutes les
  écritures). La table `tests/fixtures/publieur/identifiants-cas.json` est jouée par pytest et
  par vitest (F1).
"""
from __future__ import annotations

import json
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import common

#: Les clés de chaque type, `type` et `le` compris (le schéma strict du lecteur TS).
CLES = {
    "emettre": {"type", "id", "cles"},
    "fusionner": {"type", "id", "vers"},
    "scinder": {"type", "id", "depuis"},
    "supprimer": {"type", "id"},
}
#: `FORMATS.oeuvre` de `src/lib/catalog/formes.ts`.
_OEUVRE = re.compile(r"[a-z0-9-]{1,64}", re.ASCII)
_INSTANT = re.compile(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z", re.ASCII)


def _ecrire_instant(instant: datetime) -> str:
    """Un instant UTC au format du publieur, `AAAA-MM-JJTHH:MM:SS.sssZ`."""
    return instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _instant_valide(le: object) -> bool:
    """D100 : la règle d'`instantIso` (TS) : la forme, une année d'au moins 1000, et l'aller-retour."""
    m = _INSTANT.fullmatch(le) if isinstance(le, str) else None
    if m is None or int(m[1]) < 1000:
        return False
    an, mois, jour, h, mi, s, ms = (int(x) for x in m.groups())
    try:
        instant = datetime(an, mois, jour, h, mi, s, ms * 1000, tzinfo=UTC)
    except ValueError:
        return False
    return _ecrire_instant(instant) == le


def chemin_par_defaut() -> Path:
    """Le journal, sous la sortie de la chaîne (résolu à l'appel : les tests redirigent `OUTPUT_DIR`)."""
    return common.OUTPUT_DIR / "publication" / "evenements-identifiants.jsonl"


def _juger(evenement: dict[str, Any]) -> None:
    attendues = CLES.get(evenement.get("type"))  # type: ignore[arg-type]
    if attendues is None:
        raise ValueError(f"type d'événement inconnu : {evenement.get('type')!r}")
    if set(evenement) != attendues:
        raise ValueError(f"{evenement['type']} : clés attendues {sorted(attendues)}, reçues {sorted(evenement)}")
    for cle in ("id", "vers", "depuis"):
        if cle in evenement and not (isinstance(evenement[cle], str) and _OEUVRE.fullmatch(evenement[cle])):
            raise ValueError(f"{evenement['type']} : {cle} hors du format d'un identifiant d'œuvre")
    if "cles" in evenement:
        cles = evenement["cles"]
        if not (isinstance(cles, list) and cles and all(
                isinstance(c, list) and len(c) == 2 and all(isinstance(x, str) for x in c) for c in cles)):
            raise ValueError("emettre : cles doit être une liste non vide de paires de textes")


def noter(evenement: dict[str, Any], *, le: str | None = None, chemin: Path | None = None) -> None:
    """Ajoute l'événement au journal, avec son heure `le` (maintenant, en UTC, par défaut)."""
    _juger(evenement)
    instant = le if le is not None else _ecrire_instant(datetime.now(UTC))
    if not _instant_valide(instant):
        raise ValueError("le : attendu un instant AAAA-MM-JJTHH:MM:SS.sssZ qui existe")
    cible = chemin if chemin is not None else chemin_par_defaut()
    cible.parent.mkdir(parents=True, exist_ok=True)
    if cible.exists():
        octets = cible.read_bytes()
        if octets and not octets.endswith(b"\n"):
            raise ValueError(f"{cible.name} : la dernière ligne n'est pas finie (un arrêt pendant son écriture) : à réparer avant tout ajout")
    ligne = json.dumps({**evenement, "le": instant}, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
    with open(cible, "ab") as f:
        f.write(ligne.encode("utf-8"))
        f.flush()
        os.fsync(f.fileno())
