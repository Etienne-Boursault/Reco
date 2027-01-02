"""review_voix.py — la ligne « Voix : … » d'une carte de relecture (PR-VOIX, tranche D).

Demande d'Étienne du 14/12/2026 (VOIX-V2). Plan : `_shared/docs/reco-v2/plans/pr-voix.md`, § 3, « Table d'affichage ».
Une simple suggestion, sous « Qui recommande ? » :
- jamais cochée : la case de l'animateur nommé est seulement soulignée (`voix-suggeree`) ; « Valider » ne lit rien du fichier ;
- l'interrupteur `RECO_VOIX` coupé : aucun octet de plus dans la carte, et le fichier n'est même pas lu ;
- un fichier illisible ne casse jamais la page : la carte le dit, l'erreur est journalisée (F4).

Le fichier se lit une fois par épisode (`charger`, par la page) ; la carte rendue seule par une route le lit elle-même.
La règle d'affichage reste dans `voix.proposition` (F2) ; ici, seulement le HTML.
"""
from __future__ import annotations

import html
import logging
import os
from dataclasses import dataclass

import voix

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class VoixEpisode:
    actif: bool
    fichier: dict | None = None
    illisible: bool = False


def charger(source_id: str, ep: dict) -> VoixEpisode:
    """Interrupteur coupé : rien n'est lu. Fichier illisible : journalisé, la carte le dira."""
    if not voix.actif(os.environ):
        return VoixEpisode(False)
    try:
        return VoixEpisode(True, voix.lire(source_id, ep.get("guid", "")))
    except voix.FichierVoixIllisible as e:
        log.warning("Voix : fichier de l'épisode %s/%s illisible, la carte n'a pas de suggestion : %s",
                    source_id, ep.get("guid", ""), e)
        return VoixEpisode(True, None, True)


def carte(etat: VoixEpisode, r: dict, ep: dict, cases: str) -> tuple[str, str]:
    """`(ligne HTML, cases)` : la ligne à placer sous les cases, et les cases dont celle de l'animateur nommé est soulignée."""
    if not etat.actif:
        return "", cases
    if etat.illisible:
        texte, nom = "Voix : fichier illisible, pas de suggestion", None
    else:
        texte, nom = voix.proposition(etat.fichier, r, ep.get("guests") or [])
    if not texte:
        return "", cases
    if nom:
        nom = voix.NOMS_COMPLETS.get(nom, nom)  # la case porte le nom des `hosts` (« Kyan Khojandi »), non la clé du centre (« Kyan »)
        cible = f'<label class="who-name"><input type="checkbox" name="who" value="{html.escape(nom)}"'  # cf. _reco_checkboxes
        cases = cases.replace(cible, cible.replace("who-name", "who-name voix-suggeree", 1))
    return f'<p class="voix hint">{html.escape(texte)}</p>', cases
