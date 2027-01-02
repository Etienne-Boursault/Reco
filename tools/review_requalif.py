"""
review_requalif.py — la relecture et la commande de requalification (PR-MC-sync).

Le serveur de relecture écrit des recos à plusieurs endroits (enregistrer,
consolider, corriger, renommer un invité, annuler). Avec `RECO_REQUALIF_SYNC=1`,
chacun passe par `requalifier_mention` : la mention d'abord, puis la reco. Ce
module rassemble ces branches pour que `review_routes.py` ne grossisse pas, et
pour qu'une variable absente laisse chaque écriture exactement comme avant.

Le verrou exigé par la commande est celui que le serveur tient toute sa vie
(`acquire_server_lock`). Le journal reste `_journal_revue` : rien n'est noté ici.

Avec `RECO_OEUVRE_RELECTURE=1`, « Corriger » écrit aussi l'œuvre d'une carte
publiée, par `ecrire_oeuvre` : sa fiche, puis ses autres cartes, avant la carte
elle-même (PR-MC-outils-2, O2-2).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import ecrire_oeuvre as eo
import requalifier_mention as rq
from common import log, read_json, write_json_if_changed


def ecrire_decision(source_id: str, path: Path, reco: dict[str, Any],
                    action: str | None, *, etait_ecartee: bool) -> bool:
    """Écrit une reco à laquelle la relecture vient d'appliquer `action`.

    Sans variable, ou sans décision (marqueur `reviewedByHuman` seul) : la reco
    seule, comme avant. Sinon, la mention puis la reco. `recommendedBy` se lit
    sur la reco : la décision vient de le poser, ou de le garder (écarter).
    `etait_ecartee` : le statut d'avant la décision, que l'appelant vient de lire
    sur le disque (ménage M1 de PR-MC-outils-2, B4 : il n'est plus relu ici).
    """
    revalider(source_id, reco, etait_ecartee)
    if action is None or not rq.actif():
        return write_json_if_changed(path, reco)
    return rq.ecrire_decision(path, reco, action, str(reco.get("recommendedBy") or ""),
                              source_id=source_id, auteur="humain")


def revalider(source_id: str, reco: dict[str, Any], etait_ecartee: bool) -> None:
    """Le seul point de passage d'une carte publiée qui quitte « écartée » (« Valider »,
    « Corriger » avec une décision, « Consolider », « ↩ Annuler » d'un « Pas une reco ») :
    avec `RECO_OEUVRE_RELECTURE=1`, elle redevient une copie de sa fiche
    (`ecrire_oeuvre.aligner_sur_fiche`). Une fiche illisible, ou de forme inattendue,
    n'empêche pas la décision : l'échec se journalise."""
    if not (etait_ecartee and reco.get("status") != "discarded" and eo.actif()):
        return
    try:
        eo.aligner_sur_fiche(source_id, reco)
    except (OSError, ValueError, LookupError, TypeError, AttributeError) as exc:
        log.warning("Carte %s revalidée sans reprendre sa fiche : %s", reco.get("id"), exc)


class CorrectionRefusee(Exception):
    """L'écriture de l'œuvre a refusé la correction : rien n'a été écrit."""


#: La dernière écriture d'œuvre de « Corriger », par chemin de carte : son
#: instantané d'après sert à « ↩ Annuler » sans relire le corpus. Le serveur
#: de relecture ne traite qu'une requête à la fois.
_DERNIERE: dict[str, eo.Ecriture] = {}


def instantane_apres(source_id: str, reco_id: str, path: Path, avant: dict[str, Any] | None,
                     partielle: bool = False) -> dict[str, Any] | None:
    """L'œuvre après « Corriger », pour « ↩ Annuler » : celle de l'écriture qui
    vient d'avoir lieu ; relue sinon (écriture partielle, ou correction qui n'a
    touché que la carte, écartée par la décision envoyée avec elle) ; None si
    elle ne se lit pas (l'annulation ne touchera alors pas l'œuvre)."""
    ecriture = _DERNIERE.pop(str(path), None)
    if avant is None:
        return None
    if ecriture is not None:
        return ecriture.apres
    try:  # rien à relire si la carte porte encore ses champs d'œuvre d'avant, sauf après une écriture partielle
        courante = read_json(path)
        if not partielle and avant.get("cartes", {}).get(reco_id) == {c: courante[c] for c in eo.CHAMPS if c in courante}:
            return avant
    except (OSError, ValueError):
        pass
    try:
        return eo.instantane_de_carte(source_id, reco_id)
    except (OSError, ValueError):
        return None


def ecrire_oeuvre_de(source_id: str, path: Path, reco: dict[str, Any],
                     ecartee: bool | None = None) -> eo.Ecriture | None:
    """Avec `RECO_OEUVRE_RELECTURE=1`, les changements d'œuvre d'une carte publiée
    sur sa fiche et ses autres cartes, avant la carte elle-même ; None sinon.
    `ecartee` : la décision que l'envoi applique ensuite (`ecrire_oeuvre.ecrire_carte`).
    Un refus lève `CorrectionRefusee` ; une écriture partielle, `CorrectionPartielle`."""
    _DERNIERE.pop(str(path), None)  # un « après » plus ancien ne sert plus (revue 24 de 2b)
    if not eo.actif():
        return None
    try:
        ecriture = eo.ecrire_carte(path, reco, source_id=source_id, ecartee=ecartee)
        if ecriture is not None:
            _DERNIERE[str(path)] = ecriture
        return ecriture
    except eo.CorrectionPartielle:
        raise
    except (OSError, ValueError, LookupError, RuntimeError) as exc:
        raise CorrectionRefusee(str(exc)) from exc


def ecrire_correction(source_id: str, path: Path, reco: dict[str, Any], ecartee: bool | None = None) -> bool:
    """« Corriger » ou renommer un invité : la reco, et sa mention si un champ de
    citation (en pratique `recommendedBy`) change avec la variable active.

    Avec `RECO_OEUVRE_RELECTURE=1`, une carte publiée écrit d'abord sa fiche et
    ses autres cartes. Si la carte échoue ensuite, `CorrectionPartielle` le dit."""
    _DERNIERE.clear()
    ecriture = ecrire_oeuvre_de(source_id, path, reco, ecartee)
    try:
        if not rq.actif():
            return write_json_if_changed(path, reco)
        return rq.ecrire_reco(path, reco, source_id=source_id, auteur="humain")
    except (OSError, ValueError, LookupError, RuntimeError) as exc:
        if ecriture is not None and (ecriture.fiche_ecrite or ecriture.cartes_ecrites):
            raise eo.CorrectionPartielle(f"la fiche et les autres cartes sont écrites, pas cette carte : {exc}") from exc
        raise


def refus(source_id: str, reco_ids: list[str]) -> str | None:
    """Avant toute écriture : le message d'erreur si une mention visée est
    illisible ou porte un autre identifiant ; None sinon, ou sans la variable."""
    if not rq.actif():
        return None
    for reco_id in reco_ids:
        try:
            rq.chemin_mention(source_id, reco_id)
        except ValueError:
            continue  # un identifiant hors format n'a pas de mention : la route le refuse
        try:
            rq.lire_mention(source_id, reco_id)
        except ValueError as exc:
            return f"Rien n'a été enregistré : {exc}."
    return None


def instantane(source_id: str, reco_id: str) -> dict[str, Any] | None:
    """La citation de la mention avant une correction, pour « ↩ Annuler »."""
    return rq.instantane_mention(source_id, reco_id) if rq.actif() else None


def instantane_oeuvre(source_id: str, reco_id: str) -> dict[str, Any] | None:
    """L'œuvre d'une carte publiée, avant puis après une correction, pour
    « ↩ Annuler », avec `RECO_OEUVRE_RELECTURE=1` ; None sinon, ou pour un brouillon."""
    return eo.instantane_de_carte(source_id, reco_id) if eo.actif() else None


def decider(source_id: str, path: Path, reco: dict[str, Any], action: str | None,
            *, etait_ecartee: bool) -> str | None:
    """`ecrire_decision` pour « Corriger » : avec la variable active, une panne
    de la commande revient en message d'erreur, pour que la page n'annonce pas
    un succès ; la correction elle-même est déjà écrite. Sans elle, comme avant."""
    if action is None or not rq.actif():
        revalider(source_id, reco, etait_ecartee)  # sinon `ecrire_decision` le fait
        write_json_if_changed(path, reco)
        return None
    try:
        ecrire_decision(source_id, path, reco, action, etait_ecartee=etait_ecartee)
    except (OSError, ValueError, LookupError, rq.VerrouAbsent) as exc:
        return f"Correction enregistrée, mais pas la décision : {exc}."
    return None
