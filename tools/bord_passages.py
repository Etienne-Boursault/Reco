"""bord_passages.py — le bloc `passages` du résumé du `/bord`, lu dans ce que le tour de la V2 écrit (BV-4a, T3).

Lit `output/tour/passages.jsonl` et `output/tour/en-cours`, écrits par `deploy/venus-v2/passages-v2.sh` (T2), et rend
`{liste, dernierSansErreur, enCours}` dans la forme de `passages` de `validerResume` (`src/lib/bord/resume-recu.mjs`).
Aucun appelant avant T9, qui assemble le résumé.

CE QUI EST RENDU (plan § 2)
---------------------------
- `liste` : les 5 derniers passages, le plus récent d'abord (le site lit `liste[0]` comme le dernier) ; le fichier est
  dans l'ordre inverse (la plus récente ligne en dernier) ;
- `dernierSansErreur` : le dernier passage aux `echecs` vides, cherché dans tout le fichier (200 lignes), pas seulement
  dans les 5 derniers ; un tour mort (`interrompu`) a un échec : il n'y entre jamais ;
- `enCours` : le début lu dans `en-cours`, à moins qu'il ait plus de `EN_COURS_MAX`.

`EN_COURS_MAX` = 6 h (constat R-17 de la relecture du 8/12/2026) : un tour qui dure plus longtemps est mort
(coupure, mémoire, `kill -9`) et son `en-cours` n'a pas été effacé. Le tour suivant le note `interrompu` ; d'ici là,
mieux vaut dire « rien en cours » que « en cours depuis hier ». « Plus de 6 h » : à 6 h pile le tour est encore en cours.

ABSENCES ET LIGNES ILLISIBLES (F4 : jamais un défaut muet)
-----------------------------------------------------------
- ni `passages.jsonl` ni `en-cours` : `None` (« inconnu »), dit au journal ; `en-cours` seul (tout premier tour) : un bloc à
  liste vide ;
- `passages.jsonl` illisible (droits, dossier à sa place) : l'exception monte, l'appelant met le bloc à `None` et le dit
  (plan § 3, C3) ;
- une ligne qui n'est pas du JSON, ou dont la forme n'est pas celle du site (instant sans fuseau, nom hors de
  `^[a-z0-9-]{1,40}$`, plus de 40 noms) est sautée, et le journal en donne le compte. Un nom hors motif fait sauter la
  ligne, il n'est pas ôté : ôter un nom de `echecs` ferait passer un passage en échec pour un passage propre ;
- `en-cours` vide ou illisible : `enCours` à `None`, dit au journal.

Les noms d'étape (`[a-z0-9-]`) ne peuvent pas ressembler à de l'infrastructure : ils ne passent pas par `bord_propre`.
Les instants se comparent en instants avec fuseau, jamais en chaînes (le fuseau est celui de l'hôte, `date -Iseconds`) ;
`maintenant` est donné par l'appelant (F15), avec son fuseau.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

log = logging.getLogger("reco.bord_passages")

EN_COURS_MAX = timedelta(hours=6)
NOMBRE_PASSAGES = 5
# Les formes du site : `instant` (avec fuseau, `MOTIF_INSTANT`) et `etape` (`^[a-z0-9-]+$`, 1 à 40), `liste(etape, 40)`.
_INSTANT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})", re.ASCII)
_ETAPE = re.compile(r"[a-z0-9-]{1,40}", re.ASCII)
_NOMS_MAX = 40


def _instant(valeur: object) -> datetime | None:
    """L'instant avec fuseau que dit `valeur`, ou `None` s'il n'est pas dans la forme du site."""
    if not isinstance(valeur, str) or not _INSTANT.fullmatch(valeur):
        return None
    try:
        return datetime.fromisoformat(valeur)
    except ValueError:
        return None


def _noms(valeur: object) -> list[str] | None:
    if not isinstance(valeur, list) or len(valeur) > _NOMS_MAX:
        return None
    if not all(isinstance(n, str) and _ETAPE.fullmatch(n) for n in valeur):
        return None
    return list(valeur)


def _passage(ligne: str) -> dict[str, Any] | None:
    """Un passage de `passages.jsonl` dans la forme du site, ou `None` si la ligne n'est pas lisible."""
    try:
        brut = json.loads(ligne)
    except ValueError:
        return None
    if not isinstance(brut, dict) or _instant(brut.get("debut")) is None or _instant(brut.get("fin")) is None:
        return None
    lancees, echecs = _noms(brut.get("lancees")), _noms(brut.get("echecs"))
    if lancees is None or echecs is None:
        return None
    return {"debut": brut["debut"], "fin": brut["fin"], "lancees": lancees, "echecs": echecs}


def _lire_passages(fichier: Path) -> list[dict[str, Any]] | None:
    """Les passages lisibles, du plus ancien au plus récent ; `None` si le fichier n'existe pas."""
    try:
        octets = fichier.read_bytes()
    except FileNotFoundError:
        return None
    passages, sautees = [], 0
    for brute in octets.split(b"\n"):
        ligne = brute.decode("utf-8", errors="replace").strip()  # un octet invalide ne fait perdre que sa ligne
        if not ligne:
            continue
        lu = _passage(ligne)
        if lu is None:
            sautees += 1
        else:
            passages.append(lu)
    if sautees:
        log.warning("passages : %d ligne(s) de %s sautée(s), illisible(s) ou hors de la forme du site", sautees, fichier.name)
    return passages


def _en_cours(fichier: Path, maintenant: datetime) -> str | None:
    """Le début du tour en cours, `None` s'il n'y en a pas, s'il est illisible ou s'il a plus de `EN_COURS_MAX`."""
    try:
        contenu = fichier.read_bytes().decode("utf-8", errors="replace").strip()
    except FileNotFoundError:
        return None
    except OSError as exc:
        log.warning("passages : en-cours illisible (%s) : aucun tour en cours dans le résumé", type(exc).__name__)
        return None
    debut = _instant(contenu)
    if debut is None:
        log.warning("passages : en-cours vide ou hors de la forme d'un instant avec fuseau : aucun tour en cours dans le résumé")
        return None
    return contenu if maintenant - debut <= EN_COURS_MAX else None


def lire_passages(dossier: Path, maintenant: datetime) -> dict[str, Any] | None:
    """Le bloc `passages` du résumé, lu sous `dossier` (`output/tour`) ; `maintenant` porte son fuseau."""
    if maintenant.tzinfo is None:
        raise ValueError("maintenant doit porter un fuseau : les instants du tour en portent un")
    passages = _lire_passages(dossier / "passages.jsonl")
    en_cours = _en_cours(dossier / "en-cours", maintenant)
    if passages is None:
        if en_cours is None:
            log.warning("passages : ni passages.jsonl ni tour en cours : bloc inconnu")
            return None
        passages = []
    sans_erreur = next(({"debut": p["debut"], "fin": p["fin"]} for p in reversed(passages) if not p["echecs"]), None)
    return {"liste": passages[-NOMBRE_PASSAGES:][::-1], "dernierSansErreur": sans_erreur, "enCours": en_cours}
