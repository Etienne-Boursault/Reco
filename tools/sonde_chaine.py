"""
sonde_chaine.py — l'exécution d'une sonde `a-…` de la chaîne, avec son code de sortie (PR-ATELIER, tranche B2, 25/11/2026).

Sorti de `traiter_nouveaux_episodes.main`, au plafond de ses lignes (`tests/test_longueur_fichiers.py`), comme le plan le
prévoit (§ 5, tableau de B2). Le tour de l'atelier lit le code (T5 à T11) :

- 0 : il y a du travail ; 1 : rien à faire ;
- 2 : la sonde a levé (SON-1, T7), ou, avec `exiger_episodes`, la source n'a aucun épisode (SON-5, T11 : la V1 que
  `sonde-v1` interroge n'a ni la source ni ses épisodes, ce qui n'est pas « rien à transcrire », R-3).
  Une exception non rattrapée rendrait 1, le code de « rien à faire » : la panne passerait pour un tour sans travail.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sized
from typing import Any

from common import list_episode_files, log


def a_tenter(episodes: list[Any], state: dict[str, Any], une: bool) -> list[Any]:
    """L'ordre de tentative de `transcrire` : jamais en échec d'abord (T1-4), puis les échecs, le moins récemment tenté d'abord.

    Avec `--une` (N-2), seul le premier est rendu, et son rang de tentative (`state["tentees"]`, guid -> rang croissant) est noté
    même si l'erreur est inchangée (T2-1) : sinon un épisode qui échoue sans fin garde la tête et les autres ne repassent jamais.
    """
    tentees = state.get("tentees", {})
    ordre = sorted(episodes, key=lambda c: (f"transcription:{c[1]['guid']}" in state["lastErrors"], tentees.get(c[1]["guid"], 0)))
    if une and ordre:
        state.setdefault("tentees", {})[ordre[0][1]["guid"]] = max(tentees.values(), default=0) + 1
        return ordre[:1]
    return ordre


def executer(etape: str, source_id: str, sondes: Mapping[str, tuple[str, Callable[[str, Any], Sized]] | tuple[str, Callable[[str, Any], Sized], str]],
             charger_etat: Callable[[str], Any], *, exiger_episodes: bool = False) -> int:
    """Joue la sonde `etape` de `sondes` (libellé, fonction `(source, état) -> liste`, unité facultative) ; l'état se lit, jamais ne se sauve.

    L'unité du compte est « épisode(s) » par défaut, que `nombre_a_transcrire` du tour relit (« N épisode(s) à transcrire ») ; une sonde qui ne
    compte pas des épisodes donne la sienne en troisième élément (BV-4b-1, revue, tour 2, constat 8 : « clic(s) du bord à appliquer »).
    """
    libelle, sonde, *unite = sondes[etape]
    try:
        if exiger_episodes and not list_episode_files(source_id):
            log.error("Aucun épisode pour la source %s : dossier absent ou vide.", source_id)
            return 2
        pending = sonde(source_id, charger_etat(source_id))
    except Exception as exc:  # noqa: BLE001 — F4 : la raison est au journal, et le code dit « en panne »
        log.error("Sonde %s en panne pour %s : %s: %s", etape, source_id, type(exc).__name__, exc)
        return 2
    log.info("%d %s %s.", len(pending), unite[0] if unite else "épisode(s)", libelle)
    return 0 if pending else 1
