"""review_edit_sortie.py — saisie de la date de sortie annoncée dans « Corriger ».

Décision « R4 B », 27/11/2026 : l'éditeur seul note `releaseDate` sur une reco.
La validation est celle de `date_sortie` ; ce module n'y ajoute que la garde propre à la
saisie : le type doit être servi (album, musique, livre, jeu).

Adaptation de la V1 (R4a-T1, 7/12/2026 ; « R4 B » du plan des reprises R4 à R6) :
- plus de git : la V2 ne le touche jamais. La V1 n'offrait le champ que pour un fichier non
  suivi (avant publication ; après, une PR de contenu). « Q1 A » (7/12/2026) : le champ est
  toujours offert, même sur une carte déjà en ligne ; la date passe alors par l'œuvre, comme
  l'année (R4a-T3 et T4) ;
- trois interrupteurs (O2-7) : `RECO_LIENS_REGLES`, `RECO_OEUVRE_RELECTURE` et
  `RECO_RATTACHEMENT` à `1` exact, lus par les `actif()` de leurs modules (F2). L'un d'eux
  coupé : le champ est masqué et une valeur postée est refusée, avec un message, sans rien
  changer (la date n'atteindrait pas l'œuvre) ;
- retrait automatique de la V1 gardé, après le contrôle des interrupteurs (tour 2 de revue de R4a,
  7/12/2026, qui revient sur le tour 1) : les types sont ceux de l'œuvre, un changement de types
  de « Corriger » se propage par `champs_corriges` à la fiche et à toutes ses cartes. Une carte
  passée à un type non servi y entraîne donc l'œuvre entière : la date est retirée de la fiche et
  des cartes sœurs, avec le message « date de sortie retirée : type non servi ». Sans ce retrait,
  le champ pré-rempli, posté à chaque enregistrement, faisait dire « date ignorée » et une date
  devenue invisible ne pouvait plus se retirer. Interrupteurs coupés : la date n'est pas touchée.
  Dernier tour de revue (« D1 », 7/12/2026) : le retrait ne joue que si CETTE édition fait perdre
  à la carte son dernier type servi (types d'avant servis, types d'après non servis). Une coquille
  corrigée sur la carte « film » d'une œuvre [album, film] ne retire donc plus la date de toute
  l'œuvre. Pour un brouillon ou une carte écartée, `ecrire_carte` n'écrit pas l'œuvre : la date
  n'est retirée que de la carte ; à la finalisation, un brouillon rattaché à une fiche datée
  reprend la date de la fiche (`champs_de_fiche` : sans date sur ses cartes, celle de la fiche
  s'écrit sur elles).
  raccourci : une carte dont les types diffèrent de ceux de sa fiche (corpus repris de la V1)
  peut retirer la date d'une œuvre restée servie ; y revenir si un tel écart apparaît.

Une date refusée n'empêche jamais d'enregistrer le reste de la reco : on rend un message
« date ignorée : … » que la route affiche. Le branchement dans `apply_edit` et le formulaire
est celui de R4a-T4.
"""
from __future__ import annotations

import html
from collections.abc import Mapping
from datetime import UTC, datetime

import ecrire_oeuvre
import liens_avant_relecture
import rattachement_relecture
from common import log
from date_sortie import (
    TYPES_V1,
    DateSortieInvalide,
    jour_a_paris,
    type_servi,
    valider_date_sortie,
)

_TYPES_SERVIS = ", ".join(TYPES_V1)


def _interrupteurs_coupes(environ: Mapping[str, str] | None = None) -> list[str]:
    """Les variables d'O2-7 qui ne valent pas `1` exact (leur `actif()` en juge).

    `environ` : l'environnement à lire ; sans lui, chaque `actif()` lit le sien (processus, `tools/.env`).
    La relance des sorties annoncées passe le sien, pour que sa sonde et son étape jugent sur la même
    source (R4b, revue, dernier tour)."""
    return [m.VARIABLE for m in (liens_avant_relecture, ecrire_oeuvre, rattachement_relecture)
            if not m.actif(environ)]


def _retirer_la_date(reco: dict) -> None:
    """Retire `releaseDate` sans toucher à `year` : l'année a pu être posée avant la date
    (éditeur, enrichissement), rien ne dit qu'elle en venait (tour 2 de revue, PR #227)."""
    reco.pop("releaseDate", None)


def appliquer_sortie(reco: dict, data: dict, maintenant: datetime | None = None,
                     types_avant: list | None = None) -> str | None:
    """Pose, retire ou refuse `releaseDate` sur `reco` ; rend le message de refus ou None.

    `maintenant` est l'horloge injectée (aware) ; sans elle, l'instant présent. Le jour
    retenu est celui de Paris. `year` suit la date quand il manque ou qu'il venait de
    l'ancienne date (tour 1 de revue, PR #227) ; une autre année n'est jamais touchée, et
    `year` n'est jamais retiré avec la date. `types_avant` : les types de la carte avant cette
    édition (`apply_edit` les lit sur le disque, avant d'écraser `reco["types"]`) ; seule l'édition
    qui fait perdre à la carte son dernier type servi retire la date, même si le champ n'est plus
    au formulaire (voir la tête du module), avant tout refus de sa pose. Sans `types_avant`, rien
    ne se retire.
    """
    if (reco.get("releaseDate") and types_avant is not None and type_servi(types_avant)
            and not type_servi(reco.get("types") or []) and not _interrupteurs_coupes()):
        _retirer_la_date(reco)
        return "date de sortie retirée : type non servi"
    if "releaseDate" not in data:
        return None
    if coupes := _interrupteurs_coupes():
        message = f"date ignorée : réglage coupé ({', '.join(coupes)} doit valoir 1)"
        log.warning("%s (carte %s)", message, reco.get("id"))
        return message
    valeur = (data["releaseDate"] or [""])[0].strip()
    if not valeur:
        _retirer_la_date(reco)
        return None
    if not type_servi(reco.get("types") or []):
        return f"date ignorée : seuls {_TYPES_SERVIS} sont servis"
    aujourdhui = jour_a_paris(maintenant or datetime.now(UTC))
    try:
        nouvelle = valider_date_sortie(valeur, aujourdhui)
    except DateSortieInvalide as exc:
        return f"date ignorée : {exc}"
    annee = ecrire_oeuvre.annee_qui_suit_la_date(reco.get("year"), reco.get("releaseDate"), nouvelle)  # F2 : la règle du rattachement
    reco["releaseDate"] = nouvelle
    if annee is not None:
        reco["year"] = annee
    return None


def champ_sortie(r: dict) -> str:
    """Bloc du formulaire : le champ de saisie, ou rien (type hors de la V1, interrupteur coupé)."""
    if not type_servi(r.get("types") or []) or _interrupteurs_coupes():
        return ""
    valeur = html.escape(r.get("releaseDate", "") or "")
    return (
        '<label class="ext"><span>Sortie annoncée le '
        f'<em>(albums, musique, livres et jeux seulement)</em></span>'
        f'<input type="text" name="releaseDate" value="{valeur}" '
        'placeholder="AAAA-MM-JJ" inputmode="numeric"></label>'
    )
