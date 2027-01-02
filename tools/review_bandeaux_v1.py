"""review_bandeaux_v1.py — la relecture des bandeaux de l'écran, jugée par la règle de `cartes_bandeaux`.

Décisions d'Étienne du 1/12/2026 (14 h 38, 14 h 47) : le bandeau complète l'audio, en parallèle ; il se compare par
sa plage à la plage de la phrase de la carte. La copie `review_bandeaux.py` (jugement par `bandeaux.apparier`) reste
intacte : ce module l'appelle, il ne la modifie pas.

- `render_panel` : tous les états autres que « lu avec bandeaux » (absent, `sans`, `a-reprendre`, liste vide) sont
  ceux de la copie ; pour un fichier lu, la liste montre les bandeaux libres et le bruit (avec la ligne de la copie et son
  bouton), et dessous une ligne « Rappels à l'écran », sans bouton : titre, minutage, accès et carte de rattachement ;
- `champs_carte` : la copie contrôle le rang et le fichier (liste de cartes vide : elle ne juge pas la couverture), puis
  la règle de la V1 refuse un bandeau déjà fondu dans une carte ou rappel d'une carte ; le bruit et le libre passent.

Le texte d'un bandeau et le titre d'une carte viennent de l'extérieur : tout ce qui s'affiche est échappé.
"""
from __future__ import annotations

import html

import cartes_bandeaux
import common
import lire_bandeaux
import review_bandeaux
from cartes_bandeaux import Classement
from common import format_timestamp, log
from review_render_common import _yt_timecode_link


def classement(source_id: str, guid: str, lus: list[dict], recs: list[dict]) -> Classement:
    """Le sort de chaque bandeau lu face à toutes les cartes de l'épisode (écartées comprises). Sans transcription
    lisible, la plage d'une carte se réduit à l'instant de son minutage : le journal le dit."""
    lignes = cartes_bandeaux.lire_lignes(common.transcript_path_for(source_id, guid))
    if not lignes:
        log.info("Bandeaux de %s : transcription absente, plages réduites à l'instant du minutage", guid)
    return cartes_bandeaux.classer(lus, recs, lignes)


def _rappel(rang: int, carte: int, lus: list[dict], recs: list[dict], ep: dict) -> str:
    b = lus[rang]
    minutage = _yt_timecode_link({"timestamp": format_timestamp(b["debut"]), "transcriptSource": "youtube"}, ep)
    return (f'<li>{minutage} <b>{html.escape(b["titre"])}</b> <span class="hint">{html.escape(b["acces"])}</span> '
            f'→ « {html.escape(recs[carte].get("title") or "")} »</li>')


def render_panel(source_id: str, guid: str, ep: dict, recs: list[dict]) -> str:
    donnees = lire_bandeaux.fichier_bandeaux(source_id, guid)
    if not donnees or donnees["etat"] != "lu" or not donnees["bandeaux"]:
        return review_bandeaux.render_panel(source_id, guid, ep, recs)  # accès inconnus compris
    lus = donnees["bandeaux"]
    c = classement(source_id, guid, lus, recs)
    libres = [review_bandeaux._ligne(i, lus[i], guid, ep) for i in c.libres()]
    rappels = [_rappel(i, j, lus, recs, ep) for i, j in c.rappels().items()]
    liste = (f'<section class="bandeaux-ecran"><h3>Bandeaux lus à l\'écran, sans carte ({len(libres)})</h3>'
             f'<ul>{"".join(libres)}</ul></section>') if libres else ""
    suite = (f'<section class="bandeaux-rappels"><h3>Rappels à l\'écran ({len(rappels)})</h3>'
             f'<ul>{"".join(rappels)}</ul></section>') if rappels else ""
    return liste + suite + review_bandeaux.bloc_inconnus(donnees, ep)


def champs_carte(source_id: str, guid: str, recs: list[dict], rang_brut: str, debut_brut: str) -> tuple[dict | None, str]:
    """(les champs de la carte, « ») ou (None, le refus à montrer). Un bandeau fondu dans une carte ou rappel d'une
    carte est refusé : sa carte existe (page périmée, second clic) ou son œuvre a déjà la sienne."""
    champs, refus = review_bandeaux.champs_carte(source_id, guid, [], rang_brut, debut_brut)
    if champs is None:
        return None, refus
    lus = lire_bandeaux.bandeaux_lus(source_id, guid)
    sorts = classement(source_id, guid, lus, recs).sorts
    rang = int(rang_brut)
    if rang >= len(sorts):  # le fichier a changé entre les deux lectures
        return None, "Ce bandeau n'existe pas dans le fichier."
    s = sorts[rang]
    if s.sort == "fondu":
        return None, "Ce bandeau a déjà une carte."
    if s.sort == "rappel":
        return None, f"Ce bandeau est un rappel de « {recs[s.carte].get('title') or ''} »."
    return champs, ""
