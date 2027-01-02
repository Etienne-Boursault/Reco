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
from collections import Counter, defaultdict
from dataclasses import dataclass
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
    """Les créateurs d'une reco, et son titre quand la reco est une personne.

    Un créateur ne se découpe que si chaque morceau est un nom complet (« Agnès Varda & Jacques
    Demy ») : un groupe (« Earth, Wind & Fire ») ou un duo de pseudonymes (« Bigflo & Oli ») reste
    entier (revue de la PR #295). Un champ d'un autre type lève TypeError : la reco est sautée.
    """
    createur, titre = reco.get("creator") or "", reco.get("title") or ""
    types = reco.get("types") or []
    if not (isinstance(createur, str) and isinstance(titre, str) and isinstance(types, list)):
        raise TypeError("creator, title ou types d'un type inattendu")
    morceaux = [n.strip() for n in _SEPARATEURS.split(createur) if n.strip()]
    noms = morceaux if all(" " in m for m in morceaux) else [createur.strip()]
    if "artiste" in types and titre.strip():
        noms.append(titre.strip())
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


@dataclass(frozen=True)
class Corpus:
    """Les dates des épisodes et les noms validés de chacun, lus une fois pour tout un lot."""
    dates: dict[str, str]
    noms_par_episode: dict[str, Counter[str]]


def charger_corpus(source_id: str) -> Corpus:
    """Lit les épisodes et les recos validées de la source. Une reco illisible ou mal formée
    est sautée et comptée dans le journal, jamais lue comme « aucun nom »."""
    par_episode: dict[str, Counter[str]] = defaultdict(Counter)
    illisibles = 0
    for chemin in sorted(recos_dir_for(source_id).glob("*.json")):
        try:
            reco = read_json(chemin)
            if reco.get("status") != "validated":
                continue
            guid, noms = reco.get("episodeGuid"), _noms(reco)
            if not isinstance(guid, str):
                raise TypeError("episodeGuid n'est pas un texte")
        except (OSError, ValueError, AttributeError, TypeError):
            illisibles += 1
            continue
        par_episode[guid].update(n for n in noms if n)
    if illisibles:
        log.warning("Liste des noms validés (%s) : %d fichier(s) de reco illisible(s), sautés.",
                    source_id, illisibles)
    return Corpus(_dates_des_episodes(source_id), dict(par_episode))


def noms_valides(source_id: str, episode: dict[str, Any], corpus: Corpus | None = None) -> str:
    """Le bloc « Noms : … » de la consigne, et la ligne des graphies déjà corrigées.

    Un épisode sans date, ou sans épisode plus ancien, reçoit `SANS_LISTE` : la consigne dit
    qu'il n'y a pas de liste, jamais qu'aucun nom n'a été validé.
    """
    corpus = corpus or charger_corpus(source_id)
    dates = corpus.dates
    date = _date(episode) or dates.get(episode.get("guid", ""), "")
    if not date:
        return SANS_LISTE
    anciens = [guid for _, guid in sorted(
        (d, g) for g, d in dates.items() if d and d < date)[-NOMBRE_EPISODES:]]
    compte = sum((corpus.noms_par_episode.get(g, Counter()) for g in anciens), Counter())
    noms = [nom for nom, _ in compte.most_common(PLAFOND_NOMS)]
    lignes = ["Noms : " + " ; ".join(noms) + "." if noms else SANS_LISTE]
    corrigees = [e for e in graphies.charger()
                 if any(dates.get(g, "") and dates[g] < date for g in e.get("episodes") or [])]
    if corrigees:
        lignes.append("Graphies fautives déjà corrigées par l'éditeur : " + " ; ".join(
            f"« {e['fausse']} » → « {e['juste']} »" for e in corrigees) + ".")
    return "\n".join(lignes)
