"""voix_tour.py — l'étape `voix` du tour : la sonde `a-voix`, le calcul d'un épisode par passage, le son des références (PR-VOIX, tranche C1).

Demande d'Étienne du 14/12/2026 (« il faut vérifier et si c'est bon, tu l'implémentes », VOIX-V2) ; plan
`_shared/docs/reco-v2/plans/pr-voix.md`, § 3 (table d'états de l'étape) et journal du plan, remarques 7 à 9, 13, 16 et 17.

- `sonde` : la liste que `sonde_chaine` compte (0 travail, 1 rien, 2 panne). Elle tourne dans le service `etape`, qui n'a pas torch
  (remarque 17) : ce module n'importe `voix_modele` et `voix_apprendre` que dans les fonctions de l'étape, jamais en tête.
  Interrupteur `RECO_VOIX` coupé : rien, sans rien lire.
- `etape` (service `voix`, relecture ouverte : elle n'écrit que sous `output/voix/`) : un épisode par passage, du plus ancien au plus
  récent. Codes : 0 fait ou rien à faire ; 4 une note (un épisode sauté : fichier illisible, références ou modèle absents, plusieurs
  sons ; rien d'irréversible, le tour continue et alerte une fois) ; 75 la garde d'écriture ou le verrou refuse (T13 : le tour
  suivant reprend) ; tout autre échec est une panne (l'essai est déjà compté : trois essais mettent l'épisode en `sans`).
- `son-references --saison N` (service `etape`, avec réseau) : télécharge le son des épisodes de la saison dont on connaît le plus
  de recommandeurs validés (Kyan ou Navo seuls), dans `AUDIO_DIR/voix-references/<source>/` (revue du 15/12/2026 : hors du motif
  que lit `juger`, qui effacerait le son d'un épisode finalisé), pour `voix_apprendre.py` qui l'efface ensuite.

F17 : la seule étape irréversible, l'effacement du son, vient après la relecture du fichier écrit. Le son et ses noms sont ceux
de `transcribe` (`fichiers_audio`, `effacer_audio`, `retirer_audio`) : une seule règle (F2).
"""
from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any, NamedTuple

import common
import transcribe
import voix
from common import log

CODE_NOTE = 4
ESSAIS_MAX = 3
NB_EPISODES_REFERENCES = 6
RIEN, EFFACER, SANS_SON, SANS_ESSAIS, CALCULER, ILLISIBLE = "rien", "effacer", "sans-son", "sans-essais", "calculer", "illisible"


class EpisodeSaute(Exception):
    """Un épisode que l'étape laisse de côté, sans rien écrire ni effacer d'irréversible (code 4)."""


class RessourcesAbsentes(EpisodeSaute):
    """Références ou modèle absents ou illisibles : rien n'est écrit, le son reste."""


class Jugement(NamedTuple):
    action: str
    essais: int = 0
    raison: str = ""


class Ressources(NamedTuple):
    centres: Mapping[str, Any]
    reference: int
    encoder: Callable[..., Any]
    lire_son: Callable[[Path], Any]
    kmeans: Callable[..., Any]


def ressources_reelles(source_id: str, saison: Any) -> Ressources:
    """Références de la saison (ou de la plus proche en dessous), modèle du cache, décodeur et k-moyennes : tout ce qui touche à torch."""
    import voix_apprendre
    import voix_modele
    try:
        if not isinstance(saison, int):
            raise voix_apprendre.ReferencesInsuffisantes("voix : épisode sans saison")
        centres, reference = voix_apprendre.charger_references(source_id, saison)
        return Ressources(centres, reference, voix_modele.encodeur(voix_modele.charger()), voix_modele.lire_son, voix_modele.kmeans)
    except (voix_apprendre.ReferencesInsuffisantes, voix_modele.ModeleAbsent, ValueError, KeyError, OSError) as exc:
        raise RessourcesAbsentes(f"{type(exc).__name__}: {exc}") from exc


def _rang(episode: Mapping[str, Any]) -> tuple[int, int, str]:
    return episode.get("season") or 0, episode.get("number") or 0, episode["guid"]


def juger(source_id: str, episode: Mapping[str, Any], state: Mapping[str, Any]) -> Jugement:
    """Une ligne de la table d'états du plan (§ 3), interrupteur mis : la même règle pour la sonde et l'étape (F2)."""
    guid = episode["guid"]
    if guid not in state["extracted"]:
        return Jugement(RIEN)
    son = bool(transcribe.fichiers_audio(source_id, guid))
    if guid in state["finalized"]:
        return Jugement(EFFACER if son else RIEN)
    try:
        fichier = voix.lire(source_id, guid)
    except voix.FichierVoixIllisible as exc:
        return Jugement(ILLISIBLE, raison=str(exc))
    if fichier and fichier["etat"] != "a-reprendre":
        return Jugement(EFFACER if son else RIEN)
    essais = fichier["essais"] if fichier else 0
    if essais >= ESSAIS_MAX:
        return Jugement(SANS_ESSAIS, essais)
    return Jugement(CALCULER if son else SANS_SON, essais)


def sonde(source_id: str, state: Mapping[str, Any], episodes: list[tuple[Path, dict[str, Any]]], *,
          env: Mapping[str, str] = os.environ) -> list[tuple[Path, dict[str, Any]]]:
    """La liste des épisodes qui ont un travail ; interrupteur coupé : rien, sans lire un seul fichier."""
    if not voix.actif(env):
        return []
    return [(p, e) for p, e in sorted(episodes, key=lambda pe: _rang(pe[1])) if juger(source_id, e, state).action != RIEN]


def _ecrire_et_relire(source_id: str, guid: str, doc: dict[str, Any]) -> None:
    """Écrit, puis relit : un fichier relu autrement qu'écrit saute l'épisode, son gardé (F17 : avant l'effacement)."""
    voix.ecrire(source_id, guid, doc)
    if voix.lire(source_id, guid) != doc:
        raise voix.FichierVoixIllisible(f"{voix.chemin(source_id, guid)} : relu autrement qu'écrit")


def _effacer(source_id: str, guid: str) -> None:
    reste = transcribe.retirer_audio(source_id, guid)
    if reste:
        log.warning("voix : %d fichier(s) de son non effacé(s) pour %s : %s", len(reste), guid, [p.name for p in reste])


def _calculer(source_id: str, episode: Mapping[str, Any], essais: int, ressources: Callable[[str, Any], Ressources]) -> None:
    import voix_modele
    from brouillons_episode import brouillons
    guid = episode["guid"]
    sons = transcribe.fichiers_audio(source_id, guid)
    if len(sons) > 1:
        raise EpisodeSaute(f"plusieurs sons pour {guid} : {[p.name for p in sons]}")
    res = ressources(source_id, episode.get("season"))  # avant l'essai : références ou modèle absents n'écrivent rien
    base = {"v": voix.VERSION, "etat": "a-reprendre", "essais": essais + 1, "raison": None, "references": None, "cartes": {}}
    voix.ecrire(source_id, guid, base)  # l'essai est compté avant le calcul : un calcul qui lève ne se rejoue pas sans fin
    signal = res.lire_son(sons[0])
    cartes = [reco for _, reco in brouillons(source_id, guid, toutes=True).values()]
    calcul = voix.calculer(cartes, len(signal) / voix_modele.HZ, voix_modele.plongeur(signal, res.encoder), res.centres,
                           len(episode.get("guests") or []), res.kmeans)
    saison = episode.get("season")
    _ecrire_et_relire(source_id, guid, {**base, "etat": "fait", "cartes": calcul,
                                        "references": None if res.reference == saison else f"saison {res.reference}"})
    _effacer(source_id, guid)


def _traiter(source_id: str, episode: Mapping[str, Any], j: Jugement, ressources: Callable[[str, Any], Ressources]) -> None:
    guid = episode["guid"]
    if j.action == EFFACER:
        _effacer(source_id, guid)
    elif j.action == CALCULER:
        _calculer(source_id, episode, j.essais, ressources)
    else:
        raison = "son absent" if j.action == SANS_SON else "trois essais"
        _ecrire_et_relire(source_id, guid, {"v": voix.VERSION, "etat": "sans", "essais": j.essais, "raison": raison,
                                            "references": None, "cartes": {}})
        _effacer(source_id, guid)  # sans effet quand le son est absent


def etape(source_id: str, episodes: list[tuple[Path, dict[str, Any]]], state: Mapping[str, Any], *,
          env: Mapping[str, str] = os.environ, ressources: Callable[[str, Any], Ressources] = ressources_reelles) -> int:
    """Un épisode traité par passage, du plus ancien au plus récent ; un épisode sauté se note (code 4) et le suivant est traité."""
    if not voix.actif(env):
        log.info("étape inactive (%s absent)", voix.VARIABLE)
        return 0
    sautes = []
    for _, episode in sorted(episodes, key=lambda pe: _rang(pe[1])):
        j = juger(source_id, episode, state)
        if j.action == RIEN:
            continue
        try:
            if j.action == ILLISIBLE:
                raise voix.FichierVoixIllisible(j.raison)
            _traiter(source_id, episode, j, ressources)
        except (EpisodeSaute, voix.FichierVoixIllisible) as exc:
            log.error("voix : épisode %s sauté, rien d'irréversible fait : %s", episode["guid"], exc)
            sautes.append(episode["guid"])
            continue
        break
    if sautes:
        log.error("voix : %d épisode(s) sauté(s) : %s", len(sautes), sautes)
    return CODE_NOTE if sautes else 0


def _telecharger_son(source_id: str, episode: dict[str, Any]) -> Path:
    """Vers le dossier des références, pas vers `AUDIO_DIR/<source>/` : l'étape `voix` y effacerait le son d'un épisode finalisé."""
    import voix_apprendre
    return transcribe._resolve_audio(voix_apprendre.source_son(source_id), episode)[0]


def son_references(source_id: str, saison: int, *, telecharger: Callable[[str, dict[str, Any]], Path] = _telecharger_son,
                   nombre: int = NB_EPISODES_REFERENCES) -> list[str]:
    """Télécharge le son de `nombre` épisodes de la saison, ceux qui ont le plus de recos à recommandeur Kyan ou Navo seul (la
    règle de `voix_apprendre`) ; un son déjà là n'est pas retéléchargé. Rend les guids choisis."""
    import voix_apprendre
    candidats = []
    for fichier in common.list_episode_files(source_id):
        episode = common.read_json(fichier)
        n = len(voix_apprendre._recos_connues(source_id, episode["guid"])) if episode.get("season") == saison else 0
        if n:
            candidats.append((n, episode))
    choisis = sorted(candidats, key=lambda c: -c[0])[:nombre]  # tri stable : à égalité, l'ordre des fichiers
    pris = 0
    for _, episode in choisis:
        if not transcribe.fichiers_audio(voix_apprendre.source_son(source_id), episode["guid"]):
            telecharger(source_id, episode)
            pris += 1
    print(f"voix : saison {saison}, {len(choisis)} épisode(s) choisi(s) sur {len(candidats)} avec des recommandeurs connus, "
          f"{pris} son(s) téléchargé(s)")
    return [e["guid"] for _, e in choisis]


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="Étape voix du tour, et son des références.")
    ap.add_argument("commande", choices=("voix", "son-references"))
    ap.add_argument("--source", default="un-bon-moment")
    ap.add_argument("--saison", type=int)
    a = ap.parse_args(argv)
    if a.commande == "son-references":
        if a.saison is None:
            ap.error("--saison est exigé")
        son_references(a.source, a.saison)
        return 0
    from review_lock import LockBusy
    from traiter_nouveaux_episodes import _youtube_episodes, load_state
    try:
        return etape(a.source, _youtube_episodes(a.source), load_state(a.source))
    except LockBusy as exc:  # la garde d'écriture refuse (elle en hérite) ou le verrou est tenu : T13, le tour suivant reprend
        log.warning("voix : verrou ou garde d'écriture : %s", exc)
        return 75


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
