"""bord_systeme.py — le bloc `systeme` du résumé du `/bord` : GitHub, coûts, modèles (BV-4a, T8).

Rend le bloc dans la forme de `validerResume` (`src/lib/bord/resume-recu.mjs`). Aucun appelant avant T9, qui entoure
l'appel d'un `try` (plan § 3, C3). La V1 (`tools/bord_systeme.py`, `bord_resume.py`) donne le sens ; l'image du
conteneur n'est pas reprise : le site la refuserait (aucune infrastructure).

CHAQUE CHAMP SE LIT SEUL (F4, F22)
----------------------------------
Une base absente, verrouillée ou illisible, ou un coût que le site refuserait, rendent `None` pour ce champ : « inconnu »,
jamais 0 $ ni « aucun appel ». Les autres champs restent lus, une ligne au journal dit pourquoi. Une semaine sans
aucun appel est en revanche une mesure : `appels: 0`.

GITHUB (plan § 2, R-15)
-----------------------
La V2 n'ouvre plus de PR de contenu : le bloc est la constante `GITHUB_INCONNU`, que le site accepte.

LES COÛTS (R-10)
----------------
Deux fenêtres glissantes de 7 jours à partir de `maintenant` (`semaine`, puis `precedente`), sur `llm_calls.recorded_at`,
pour la source donnée. `telemetry.reports.couts` additionne en `Decimal` ; le montant sort en TEXTE
(`\\d{1,9}(\\.\\d{1,6})?`), jamais en `float` : 0.1 + 0.2 y ferait 0.30000000000000004, que le site refuserait avec tout le
résumé. Une devise ou un montant d'une autre forme, ou plus de 5 devises, rendent la fenêtre `None` : on ne tronque ni
n'arrondit rien. Un appel sans coût, ou sans devise, est compté dans `inconnus`.

LES MODÈLES (R-5)
-----------------
`extraction` : le modèle de la dernière extraction réussie (`stage_attempts.model`), source `mesure` ; à défaut celui de
l'environnement (`RECO_MODELE_EXTRACTION`), source `env`. `secours` : `RECO_MODELE_SECOURS`, `nom: None` pour
« secours coupé ». Les noms passent par `propre(…, 100)` : un nom qui ressemble à de l'infrastructure vaut `None`.
"""
from __future__ import annotations

import logging
import os
import re
import sqlite3
from collections import defaultdict
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import modeles_llm
from bord_episode import instant, ouvrir_en_lecture
from bord_propre import propre
from telemetry.recorder import default_db_path
from telemetry.reports import couts

log = logging.getLogger("reco.bord_systeme")

GITHUB_INCONNU: dict[str, Any] = {"etat": "inconnu", "lu": None, "ci": None, "deploiement": None}
SEMAINE = timedelta(days=7)
DEVISES_MAX = 5
_DEVISE = re.compile(r"[A-Z]{3}")
_MONTANT = re.compile(r"\d{1,9}(\.\d{1,6})?")
#: Ce qu'une lecture rend quand elle échoue : on l'attrape, on la journalise, le champ est inconnu.
_ERREURS = (sqlite3.Error, ArithmeticError, ValueError, TypeError)


def _ouvrir(db_path: Path) -> sqlite3.Connection:
    """La base en lecture seule ; `sqlite3.OperationalError` si elle n'existe pas (jamais créée par cette lecture). Celle de
    `bord_episode.ouvrir_en_lecture` : le même délai pour tout le `/bord` (revue de BV-4a, tour 1, constat 11)."""
    return ouvrir_en_lecture(db_path)


def _en_base(date: datetime) -> str:
    """Même forme que `recorded_at` : UTC, millisecondes, `+00:00` (la comparaison est textuelle)."""
    return date.astimezone(UTC).isoformat(timespec="milliseconds")


def _fenetre(appels: list[dict[str, Any]]) -> dict[str, Any]:
    """Une semaine de coûts dans la forme du site ; `ValueError` si une devise ou un montant n'a pas la forme du site."""
    cout = couts(appels)
    connu = [{"devise": d, "montant": m} for d, m in sorted((cout["known"] or {}).items())]
    if len(connu) > DEVISES_MAX or not all(_DEVISE.fullmatch(c["devise"]) and _MONTANT.fullmatch(c["montant"]) for c in connu):
        raise ValueError("devise ou montant que le site refuserait")
    return {"appels": len(appels), "connu": connu or None, "inconnus": cout["unknownCostCalls"]}


def _lire_couts(db_path: Path, source_id: str, maintenant: datetime) -> dict[str, dict[str, Any] | None]:
    inconnus: dict[str, dict[str, Any] | None] = {"semaine": None, "precedente": None}
    try:
        conn = _ouvrir(db_path)
        try:
            lignes = conn.execute(
                "SELECT c.cost_decimal, c.cost_currency, c.recorded_at FROM llm_calls c "
                "JOIN stage_attempts s ON s.id = c.stage_attempt_id WHERE s.source_id = ? AND c.recorded_at >= ?",
                [source_id, _en_base(maintenant - 2 * SEMAINE)]).fetchall()
        finally:
            conn.close()
    except sqlite3.Error as exc:
        log.warning("systeme.couts : base de télémétrie absente ou illisible (%s) : %s", db_path, exc)
        return inconnus
    limite = _en_base(maintenant - SEMAINE)
    fenetres: dict[bool, list[dict[str, Any]]] = defaultdict(list)
    for cout, devise, quand in lignes:
        # Un coût sans devise ne vaut rien : `couts()` le rangerait sous la clé `None`.
        fenetres[quand >= limite].append({"cost_currency": devise, "cost_decimal": cout if devise else None})
    resultat = {}
    for nom, appels in (("semaine", fenetres[True]), ("precedente", fenetres[False])):
        try:
            resultat[nom] = _fenetre(appels)
        except _ERREURS as exc:
            log.warning("systeme.couts : fenêtre « %s » inconnue : %s", nom, exc)
            resultat[nom] = None
    return resultat


def _modele_mesure(db_path: Path, source_id: str) -> tuple[str, str | None] | None:
    """(modèle, fin) de la dernière extraction réussie qui a nommé son modèle, sinon `None`."""
    try:
        conn = _ouvrir(db_path)
        try:
            ligne = conn.execute(
                "SELECT model, ended_at FROM stage_attempts WHERE source_id = ? AND stage = 'extract' AND status = 'succeeded' "
                "AND ended_at IS NOT NULL AND model IS NOT NULL AND model != '' ORDER BY ended_at DESC LIMIT 1",
                [source_id]).fetchone()
        finally:
            conn.close()
    except sqlite3.Error as exc:
        log.warning("systeme.modeles : modèle mesuré illisible (%s) : %s", db_path, exc)
        return None
    return (ligne[0], ligne[1]) if ligne else None


def lire_systeme(source_id: str, *, maintenant: datetime, db_path: Path | None = None,
                 env: Mapping[str, str] | None = None) -> dict[str, Any]:
    """Le bloc `systeme` : ne lève pas, chaque champ illisible vaut `None`. `maintenant` porte un fuseau (F15)."""
    db_path = db_path or default_db_path()
    env = os.environ if env is None else env
    mesure = _modele_mesure(db_path, source_id)
    extraction = ({"nom": propre(mesure[0], 100), "source": "mesure", "date": instant(mesure[1])} if mesure else
                  {"nom": propre(modeles_llm.modele_extraction(env), 100), "source": "env", "date": None})
    return {"github": dict(GITHUB_INCONNU),
            "couts": _lire_couts(db_path, source_id, maintenant),
            "modeles": {"extraction": extraction, "secours": {"nom": propre(modeles_llm.modele_secours(env), 100)}}}
