"""review_bandeaux.py — les bandeaux lus à l'écran, dans la relecture d'un épisode.

Demande d'Étienne du 30/11/2026 : « les bandeaux est un excellent détecteur des oeuvres qui complète très bien
l'extraction audio et que moi, ensuite, peux valider comme reco ou citation ». Copie de la V2 : code identique,
gardé par `tests/test_copies_v2.py` (seuls les commentaires et les docstrings peuvent différer).

Deux services :
- `render_panel` : en tête de la page d'un épisode, la liste des bandeaux qu'aucune carte ne couvre (l'appariement
  de `bandeaux.apparier` sur TOUTES les cartes, écartées comprises : créer puis écarter fait disparaître la ligne),
  chacune avec un bouton « Créer la carte » ; ou la raison d'un fichier `sans` ou `a-reprendre`.
- `champs_carte` : les champs de la carte brouillon d'un bandeau, relus dans le fichier à partir de son seul rang
  (jamais un titre ni un minutage venus du formulaire : la route `/add-bandeau` est un formulaire public du poste).

Le texte d'un bandeau vient de l'écran, lu par une machine : tout ce qui s'affiche est échappé, attribut compris.
"""
from __future__ import annotations

import html
import re

import bandeaux
import lire_bandeaux
from common import format_timestamp
from review_render_common import _safe_int, _yt_timecode_link

_RANG = re.compile(r"[0-9]{1,6}")  # ASCII seulement : `str.isdigit` accepte « ² »
SANS_FICHIER = "Pas de bandeaux lus pour cet épisode."


def _ligne(rang: int, bandeau: dict, guid: str, ep: dict) -> str:
    minutage = _yt_timecode_link({"timestamp": format_timestamp(bandeau["debut"]), "transcriptSource": "youtube"}, ep)
    return (f'<li class="bandeau-ligne">{minutage} <b>{html.escape(bandeau["titre"])}</b> '
            f'<span class="hint">{html.escape(bandeau["acces"])}</span>'
            f'<form method="post" action="/add-bandeau" class="bandeau-form">'
            f'<input type="hidden" name="guid" value="{html.escape(guid)}">'
            f'<input type="hidden" name="rang" value="{rang}">'
            f'<input type="hidden" name="debut" value="{bandeau["debut"]}">'  # contrôle seul (F-1) : la carte vient du fichier
            f'<button type="submit" title="Crée une carte brouillon avec ce titre et ce minutage">'
            f'Créer la carte</button></form></li>')


def render_panel(source_id: str, guid: str, ep: dict, recs: list[dict]) -> str:
    """Le bloc d'en-tête de l'épisode, ou `""` (fichier absent, illisible ou hors forme : `fichier_bandeaux` l'a
    journalisé ; tous les bandeaux couverts ; aucun bandeau sur un épisode de moins d'une heure)."""
    donnees = lire_bandeaux.fichier_bandeaux(source_id, guid)
    if not donnees:
        return ""
    if donnees["etat"] != "lu":
        quoi = "aucun pour cet épisode" if donnees["etat"] == "sans" else "lecture à reprendre"
        return (f'<p class="bandeaux-etat hint">Bandeaux lus à l\'écran : {quoi} '
                f'({html.escape(donnees["raison"])}).</p>')
    lus = donnees["bandeaux"]
    if not lus:
        # D3 : sur un épisode court, aucun bandeau est normal ; durée inconnue (absente, vide, illisible) : le message
        # reste (F-4, tour 1 ; E2-1, tour 2 : le JSON la donne aussi vide ou en texte).
        seuil = lire_bandeaux.SECONDES_SANS_BANDEAU
        if _safe_int(ep.get("youtubeDuration"), seuil) < seuil:
            return ""
        return '<p class="bandeaux-etat hint">Aucun bandeau lu sur cet épisode.</p>'
    couverts = bandeaux.apparier(lus, recs)
    libres = [_ligne(i, b, guid, ep) for i, b in enumerate(lus) if i not in couverts]
    if not libres:
        return ""
    return (f'<section class="bandeaux-ecran"><h3>Bandeaux lus à l\'écran, sans carte ({len(libres)})</h3>'
            f'<ul>{"".join(libres)}</ul></section>')


def champs_carte(source_id: str, guid: str, recs: list[dict], rang_brut: str,
                 debut_brut: str) -> tuple[dict | None, str]:
    """(les champs de la carte du bandeau de ce rang, « ») ou (None, le refus à montrer). Le fichier est relu ici ;
    un bandeau que une carte couvre déjà (page périmée, second clic) est refusé : sans cela, il se doublerait.
    `debut_brut` est le début que la page montrait : si le fichier a été relu depuis et que le rang désigne un autre
    bandeau, le clic est refusé (F-1, tour 1) ; le titre et le minutage viennent toujours du fichier."""
    rang, debut = rang_brut.strip(), debut_brut.strip()
    if not _RANG.fullmatch(rang):
        return None, "Rang de bandeau absent ou invalide."
    if not _RANG.fullmatch(debut):
        return None, "Début de bandeau absent ou invalide."
    donnees = lire_bandeaux.fichier_bandeaux(source_id, guid)
    if not donnees or donnees["etat"] != "lu":
        return None, SANS_FICHIER
    lus = donnees["bandeaux"]
    if int(rang) >= len(lus):
        return None, "Ce bandeau n'existe pas dans le fichier."
    if lus[int(rang)]["debut"] != int(debut):
        return None, "Le bandeau de ce rang n'est plus celui de la page (la lecture a changé) : recharge l'épisode."
    if int(rang) in bandeaux.apparier(lus, recs):
        return None, "Ce bandeau a déjà une carte."
    bandeau = lus[int(rang)]
    # `transcriptSource: "youtube"` : sans lui le site ignore le minutage (`src/components/EpisodeChapitres.astro`).
    return {"title": bandeau["titre"], "timestamp": format_timestamp(bandeau["debut"]),
            "transcriptSource": "youtube", "extractors": ["bandeau"]}, ""
