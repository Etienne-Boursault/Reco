"""
contexte_extraction.py — ce que la consigne d'extraction apprend de l'épisode et du corpus.

`intervenants` : les animateurs et les invités de l'épisode (déplacée d'`extract_recos.py`, à son
plafond de lignes, le 26/12/2026 ; l'ancien nom `extract_recos._intervenants` reste un alias).

`noms_valides` : les noms que l'éditeur a déjà validés dans les épisodes précédents, et les
graphies fautives qu'il y a corrigées (décision « PISTES A », 26/12/2026). La transcription
automatique écorche les noms propres : « Hilleret » pour Pierre Hillairet sur S6-E09 et S6-E11,
Nardwuar manqué sur S6-E10. Mesuré sur S6-E08 à S6-E13 avec les appels à agir : 85 recos validées
retrouvées sur 116 au lieu de 82, et 9 propositions en trop au lieu de 16.

Seuls comptent les épisodes PLUS ANCIENS que celui qu'on extrait : la chaîne n'en connaît pas
d'autres, et le banc (`banc_modeles`) mesure ainsi la même consigne, sans fuite des réponses.
"""

from __future__ import annotations

import logging
import re
from collections import Counter
from typing import Any

import graphies
from common import list_episode_files, read_json, recos_dir_for
from consigne_extraction import SANS_LISTE

log = logging.getLogger("contexte_extraction")

# Les 20 derniers épisodes donnent 181 à 205 noms sur S6 (mesure du 26/12/2026).
NOMBRE_EPISODES = 20
PLAFOND_NOMS = 300

_SEPARATEURS = re.compile(r"\s*(?:&|,| et )\s*")


def intervenants(source: dict[str, Any], episode: dict[str, Any]) -> str:
    """Animateurs et invités de l'épisode, pour la consigne du modèle.

    Avec les seuls animateurs, le modèle attribuait les recos des invités à leur
    prénom (« Carla », « Félix » sur S6-E04, 2026-10-09). Les invités viennent de
    l'épisode, sinon de son titre, où ils figurent toujours.
    """
    from invites_titre import invites_du_titre
    hotes = list(source.get("hosts", []))
    invites = list(episode.get("guests") or []) or invites_du_titre(episode.get("title"), hotes)
    texte = ", ".join(hotes) or "inconnus"
    if invites:
        texte += f" ; invités de l'épisode : {', '.join(invites)}"
    return texte


def _date(episode: dict[str, Any]) -> str:
    return str(episode.get("date") or episode.get("pubDate") or "")


def _noms(reco: dict[str, Any]) -> list[str]:
    """Les créateurs d'une reco, découpés, et son titre quand la reco est une personne."""
    noms = [n.strip() for n in _SEPARATEURS.split(reco.get("creator") or "") if n.strip()]
    if "artiste" in (reco.get("types") or []) and (reco.get("title") or "").strip():
        noms.append(reco["title"].strip())
    return noms


def _dates_des_episodes(source_id: str) -> dict[str, str]:
    dates: dict[str, str] = {}
    for chemin in list_episode_files(source_id):
        try:
            episode = read_json(chemin)
        except (OSError, ValueError) as exc:
            log.warning("Épisode illisible pour la liste des noms (%s, %s) : %s",
                        source_id, chemin.name, exc)
            continue
        if episode.get("guid"):
            dates[episode["guid"]] = _date(episode)
    return dates


def _lexique(source_id: str, anciens: set[str]) -> list[str]:
    compte: Counter[str] = Counter()
    illisibles = 0
    for chemin in sorted(recos_dir_for(source_id).glob("*.json")):
        try:
            reco = read_json(chemin)
        except (OSError, ValueError):
            illisibles += 1
            continue
        if reco.get("episodeGuid") in anciens and reco.get("status") == "validated":
            compte.update(_noms(reco))
    if illisibles:
        log.warning("Liste des noms validés (%s) : %d fichier(s) de reco illisible(s), sautés.",
                    source_id, illisibles)
    return [nom for nom, _ in compte.most_common(PLAFOND_NOMS)]


def noms_valides(source_id: str, episode: dict[str, Any]) -> str:
    """Le bloc « Noms : … » de la consigne, et la ligne des graphies déjà corrigées.

    Un épisode sans date, ou sans épisode plus ancien, reçoit `SANS_LISTE` : la consigne dit
    qu'il n'y a pas de liste, jamais qu'aucun nom n'a été validé.
    """
    dates = _dates_des_episodes(source_id)
    date = _date(episode) or dates.get(episode.get("guid", ""), "")
    if not date:
        return SANS_LISTE
    anciens = {guid for _, guid in sorted(
        (d, g) for g, d in dates.items() if d and d < date)[-NOMBRE_EPISODES:]}
    noms = _lexique(source_id, anciens) if anciens else []
    lignes = ["Noms : " + " ; ".join(noms) + "." if noms else SANS_LISTE]
    corrigees = [e for e in graphies.charger()
                 if any(dates.get(g, "") and dates[g] < date for g in e.get("episodes") or [])]
    if corrigees:
        lignes.append("Graphies fautives déjà corrigées par l'éditeur : " + " ; ".join(
            f"« {e['fausse']} » → « {e['juste']} »" for e in corrigees) + ".")
    return "\n".join(lignes)
