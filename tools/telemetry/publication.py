"""
publication.py — la télémétrie du publieur de venus, versée dans la base (plan PR-07v § 7.6, TELEM-1 ;
PR07v-D25, D166 ; `04` § 4).

Le publieur (TypeScript, `src/publieur/telemetrie.ts`) écrit `publication/telemetrie.jsonl`, une ligne par
commande des étapes `build_publication`, `envoi_publication` et `verification_publication`, au schéma fermé ;
`verser` en fait, pour chaque ligne, un run et une tentative d'étape à elle (ADR 0054). Appelé par
`metrics_report.py verser-publication --publication <dossier>`.

Choix qui peuvent surprendre (PR-07v-4c, 19/11, PR07v-D166) :
  - la clé d'une ligne est l'empreinte SHA-256 de ses octets, l'`id` de son run et de sa tentative : le
    versement rejoué n'écrit rien deux fois, et Python ne réécrit ni ne vide jamais le fichier (le publieur
    en est le seul écrivain) ; une ligne est « déjà versée » quand sa tentative l'est, écrite après son run ;
  - une ligne hors du schéma est refusée et journalisée (le fichier et le numéro de ligne, jamais son
    contenu), à chaque versement tant qu'elle reste ; les autres sont versées ; une dernière ligne sans LF
    est en cours d'écriture : elle n'est pas lue (PR07v-D13) ;
  - `fait` donne `succeeded`, `refus` et `erreur` donnent `failed` avec l'issue pour `error_code` ; le
    numéro de la publication va dans `measurements_json` (aucune colonne ne le porte).
  - R-3, F1, F2 (revue 1 de 07v-4c, PR07v-D171) : `_jugee` recopie les règles de `SCHEMA_TELEMETRIE` (TypeScript) ; la table
    de cas `tests/fixtures/publieur/telemetrie-cas.json`, lue par les deux tests, les garde d'accord.
raccourci : le fichier se relit en entier à chaque versement (≈ 150 lignes par jour) ; le paginer par une marque si un versement dépasse la seconde.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from telemetry.context import fingerprint
from telemetry.store import Store

log = logging.getLogger("reco.telemetry")

ETAPES = frozenset({"build_publication", "envoi_publication", "verification_publication"})
STATUTS = {"fait": "succeeded", "refus": "failed", "erreur": "failed"}
CLES = frozenset({"v", "etape", "source", "debut", "fin", "dureeMs", "issue", "numero"})
VERSION = "publieur-v1"
_INSTANT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z")
_SOURCE = re.compile(r"(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*")  # FORMATS.source de `src/lib/catalog/formes.ts`


def _entier(valeur: Any) -> bool:
    return type(valeur) is int and valeur >= 0


def _jugee(ligne: Any) -> dict[str, Any]:
    """La ligne, ses instants en ISO `+00:00` comme le reste de la base ; hors schéma, `ValueError`."""
    if not isinstance(ligne, dict) or set(ligne) != CLES \
            or not all(isinstance(ligne[c], str) for c in ("etape", "source", "debut", "fin", "issue")):
        raise ValueError("hors schéma")
    if not (type(ligne["v"]) is int and ligne["v"] == 1 and ligne["etape"] in ETAPES
            and ligne["issue"] in STATUTS and _SOURCE.fullmatch(ligne["source"])
            and _entier(ligne["dureeMs"]) and (ligne["numero"] is None or _entier(ligne["numero"]))
            and all(_INSTANT.fullmatch(ligne[c]) for c in ("debut", "fin"))):
        raise ValueError("hors schéma")
    instants = {c: datetime.fromisoformat(ligne[c]).isoformat(timespec="milliseconds") for c in ("debut", "fin")}
    return {**ligne, **instants}


def verser(chemin: Path, store: Store) -> dict[str, int]:
    """Verse chaque ligne nouvelle de `chemin` ; rend les comptes des versées, déjà versées et refusées."""
    comptes = {"versees": 0, "deja": 0, "refusees": 0}
    if not chemin.exists():
        return comptes
    connues = {r["id"] for r in store.query("SELECT id FROM stage_attempts WHERE id LIKE 'publieur-%'")}
    morceaux = chemin.read_bytes().split(b"\n")
    morceaux.pop()  # vide après le dernier LF, ou la ligne en cours d'écriture (D13)
    for rang, octets in enumerate(morceaux, 1):
        ident = "publieur-" + hashlib.sha256(octets).hexdigest()
        if ident in connues:
            comptes["deja"] += 1
            continue
        try:
            ligne = _jugee(json.loads(octets.decode("utf-8")))
        except ValueError:  # JSON et UTF-8 illisibles compris (sous-classes de ValueError)
            log.error("Télémétrie du publieur : %s, ligne %d illisible ou hors de son schéma, refusée.",
                      chemin.name, rang)
            comptes["refusees"] += 1
            continue
        commun = {"id": ident, "source_id": ligne["source"], "intent": "unknown",
                  "status": STATUTS[ligne["issue"]], "started_at": ligne["debut"],
                  "ended_at": ligne["fin"], "elapsed_ms": ligne["dureeMs"]}
        store.insert("workflow_runs", {**commun, "trigger": "cli", "command": f"publieur:{ligne['etape']}",
                                       "workflow_version": VERSION, "config_fingerprint": fingerprint({})},
                     ignore=True)
        mesures = {} if ligne["numero"] is None else {"numero": {"value": ligne["numero"]}}
        store.insert("stage_attempts", {**commun, "workflow_run_id": ident, "stage": ligne["etape"],
                                        "error_code": None if ligne["issue"] == "fait" else ligne["issue"],
                                        "measurements_json": mesures, "telemetry_complete": 1})
        comptes["versees"] += 1
    return comptes
