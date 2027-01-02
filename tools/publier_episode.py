"""
publier_episode.py — convertit les recos d'UN épisode relu en œuvres et mentions,
sans jamais toucher à l'existant.

Les galeries, les pages d'œuvre, la recherche et les statistiques ne lisent pas
les recos : elles lisent des œuvres (`items`) et des mentions. Le seul outil qui
les produisait, `migrate_reco_to_item_mention.py`, relit TOUTES les recos de la
source et réécrit TOUTES les œuvres et mentions. Vérifié le 2026-09-17 : un
`--apply` effacerait l'enrichissement fait depuis juillet — l'œuvre de ubm-3146
y perdait ses `externalIds` et ses `watchProviders`.

Ce script reprend la MÊME conversion (`reco_dict_to_item_mention`, qui reproduit
à l'identique les mentions publiées) et le même rapprochement avec les œuvres
existantes (titre et créateur normalisés, un type en commun), mais :
  - il ne lit que les recos de l'épisode demandé ;
  - il refuse tant qu'une reco de l'épisode est en brouillon ;
  - une œuvre déjà présente est RÉUTILISÉE, jamais réécrite, sauf avec
    `RECO_RATTACHEMENT=1` (PR-MC-outils-2, 2b, « O2 A » du 11/11) : là, la
    carte suit le rattachement choisi à la relecture (`rattachement_relecture`),
    et la fiche rattachée reçoit le titre et le créateur retenus et l'union des
    types, sur elle et toutes ses cartes (O2-3, DV-03 B : la valeur de la carte
    par défaut, donc une fiche peut changer de titre) ; une fiche neuve que
    rejoignent d'autres cartes validées de même clé leur donne son titre et son
    créateur, et prend l'union de leurs types, par la même commande (`ecrire_oeuvre`),
    sauf si cette union en fait le double d'une autre fiche (refus) ; le plan dit
    ce qu'elle fait de chaque carte (`Plan.cartes`), et la relecture le lit en la
    lançant sans écrire (`a_blanc`, REV2B A du 12/11) : une seule copie des règles ;
  - une mention déjà présente est laissée telle quelle, sauf avec
    `RECO_REQUALIF_SYNC=1` : là, ses champs de citation (`kind`, `guestWork`,
    `recommendedBy`, `status`) qui diffèrent de la reco relue sont requalifiés
    par `requalifier_mention` (`02` § 8), la mention puis la reco, sous le
    verrou de la chaîne ;
  - un identifiant neuf qui tombe sur une fiche existante arrête tout ;
  - une fiche d'œuvre illisible arrête tout : le dépôt l'ignorerait sans bruit,
    et une reco de la même œuvre en créerait un doublon ;
  - `guestWork`, que la conversion ignore, est recopié depuis la reco ;
  - avec `RECO_REGISTRE_IDS=1`, le rattachement et l'émission passent par le
    registre des identifiants (`domain/registre_oeuvres.py`, R-ID-1 à R-ID-3) :
    un identifiant retiré n'est jamais redonné, une clé ambiguë arrête tout
    (sauf choix fait à la relecture, avec `RECO_RATTACHEMENT=1`), et un
    rattachement à une fiche fusionnée est signalé. Avec le registre fichier (B2a,
    `registre_chaine`), les fiches neuves vont au journal après leur écriture.

Les recos écartées reçoivent aussi œuvre et mention, comme dans le reste du
corpus : le site masque les mentions `discarded`.

Sans `--apply`, rien n'est écrit : le script dit ce qu'il ferait.

Usage :
    cd tools
    python publier_episode.py --source un-bon-moment --guid yt-XXXX [--apply] [--json]

Avec `RECO_LIENS_REGLES=1` et `--apply`, la commande fait aussi la réunion des
liens sur les fiches de l'épisode (`liens_reunion`, plan 2c-3, 2c-3b), avec les
ajouts des passes que l'état de la chaîne connaît (D25) ; `--json` y gagne la
clé `reunion`. Avec ou sans `--json`, chaque signalement de la réunion va au
journal en avertissement, et chaque panne en erreur avec sa fiche (G1, ménage
de 2c-3b, 15/11). Sans la variable, ou sans `--apply`, rien ne change.

Codes de sortie : 0 fait (ou simulé) · 2 refusé (brouillons, erreurs, verrou ;
réunion des liens en panne, qui lève, ou état de la chaîne illisible).
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Callable
from dataclasses import asdict, dataclass, field, replace
from pathlib import Path
from typing import Any

import common
import ecrire_oeuvre
import graphies
import publication
import rattachement_relecture as rr
import registre_chaine
import requalifier_mention
from common import log, read_json, recos_dir_for, write_json_if_changed
from domain import registre_oeuvres
from domain.registre_oeuvres import ClonePartiel
from rattachement_choix import avec_la_carte, date_non_portee, neuves_a_aligner
from repository._base import write_json_idempotent
from repository.item_repo import ItemRepoJson
from repository.mention_repo import MentionRepoJson
from repository.migration.reco_parser import reco_dict_to_item_mention
from repository.serialization import mention_to_dict


@dataclass
class Plan:
    guid: str
    drafts: list[str] = field(default_factory=list)
    items_created: list[str] = field(default_factory=list)
    items_reused: list[str] = field(default_factory=list)
    mentions_created: list[str] = field(default_factory=list)
    mentions_existing: list[str] = field(default_factory=list)
    #: Avec `RECO_REQUALIF_SYNC=1` : mentions existantes dont la reco a changé la citation.
    mentions_requalified: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    #: À dire à la relecture : rattachement à une fiche fusionnée, clé d'une fiche supprimée.
    signalements: list[str] = field(default_factory=list)
    #: Avec `RECO_RATTACHEMENT=1` : ce qu'elle fait de chaque carte, refus compris, pour la relecture.
    cartes: dict[str, rr.Carte] = field(default_factory=dict)

    @property
    def refused(self) -> bool:
        return bool(self.drafts or self.errors)


class _Refus(ValueError):
    """Une carte refusée, avec la cause que la relecture lit (`rr.Carte.cause`)."""

    def __init__(self, exc: Exception, cause: str) -> None:
        super().__init__(str(exc))
        self.cause = cause


def _convertir(reco: dict[str, Any], resoudre: Callable[..., str]) -> tuple[Any, Any]:
    """La conversion d'une carte avec le rattachement : la carte se valide entière
    d'abord, avec un identifiant provisoire ; le résolveur ne la voit qu'ensuite. Une
    carte refusée ne lui laisse donc aucune fiche neuve que d'autres rejoindraient,
    et son erreur passe avant celle du résolveur (clé ambiguë, fiche choisie disparue)."""
    try:
        reco_dict_to_item_mention(reco, item_id_resolver=lambda *_a: "0" * 8)
    except (ValueError, KeyError, TypeError) as exc:
        raise _Refus(exc, "carte") from exc
    try:
        return reco_dict_to_item_mention(reco, item_id_resolver=resoudre)
    except ValueError as exc:
        raise _Refus(exc, getattr(exc, "sorte", "choix")) from exc


def _episode_lues(source_id: str, guid: str) -> list[tuple[Path, dict[str, Any]]]:
    """Les recos de l'épisode et leurs fichiers (un nom de fichier n'est pas un identifiant)."""
    folder = recos_dir_for(source_id)
    if not folder.is_dir():
        return []
    lues = ((path, read_json(path)) for path in sorted(folder.glob("*.json")))
    return [(path, reco) for path, reco in lues if reco.get("episodeGuid") == guid]


def _episode_recos(source_id: str, guid: str) -> list[dict[str, Any]]:
    return [reco for _path, reco in _episode_lues(source_id, guid)]


def noter_graphies(source_id: str, guid: str) -> None:
    """R6 A (27/11/2026), RV1-3, RV1-4 (revue, tour 1) puis RV3-1 (tour 3, 7/12/2026) : les graphies d'un épisode s'apprennent quand la
    chaîne l'a inscrit finalisé (`traiter_nouveaux_episodes._finaliser_un`, après les liens et la réunion), sur les cartes relues APRÈS
    l'alignement, comme `graphies.rattraper`. Apprendre la graphie de la fiche choisie en relecture est voulu : une proposition de
    « À vérifier », jamais un remplacement. Le rattrapage saute les brouillons de plus de 30 jours : cet appel les garde appris.
    FA-2 : `noter_episode` ne capte que quatre exceptions ; une erreur du registre ne défait jamais la finalisation déjà inscrite."""
    try:
        graphies.noter_episode(source_id, guid, _episode_recos(source_id, guid))
    except Exception as exc:  # noqa: BLE001
        log.warning("Registre des graphies non mis à jour pour l'épisode %s (erreur inattendue) : %s", guid, exc)


def _chemins_recos(lues: list[tuple[Path, dict[str, Any]]], ids: set[str]) -> dict[str, Path]:
    """Le fichier de chaque reco visée de l'épisode."""
    return {str(reco["id"]): path for path, reco in lues if reco.get("id") in ids}


def preparer(source_id: str, guid: str, *, apply: bool = False, a_blanc: rr.ABlanc | None = None) -> Plan:
    """La finalisation de l'épisode ; `a_blanc` : celle de la relecture, qui
    n'écrit rien et compte chaque carte en brouillon comme validée."""
    plan = Plan(guid)
    if a_blanc is None:
        lues = _episode_lues(source_id, guid)
    else:  # aucun fichier ne s'écrit : les chemins ne servent pas
        apply = False
        lues = [(Path(), {**c, "status": "validated"} if c.get("status", "draft") == "draft" else c)
                for c in a_blanc.cartes]
    recos = [reco for _path, reco in lues]
    if not recos:
        plan.errors.append(f"aucune reco pour l'épisode {guid}")
        return plan
    plan.drafts = sorted(r["id"] for r in recos if r.get("status", "draft") == "draft")
    if plan.drafts:
        return plan
    if apply:  # PUB27 A (11/11) : la chaîne comme la ligne de commande, avec le motif
        try:
            publication.exiger_perimetre()
        except publication.HorsPerimetre as exc:
            plan.errors.append(str(exc))
            return plan

    # Résolus à l'appel : les tests redirigent `common.CONTENT_DIR`.
    mentions_dir = common.CONTENT_DIR / "mentions"
    item_repo = ItemRepoJson(common.CONTENT_DIR / "items", source_id)
    mention_repo = MentionRepoJson(mentions_dir, source_id)
    # RECO_RATTACHEMENT=1 (2b) : le choix fait à la relecture, puis l'écart carte-fiche (O2-3, O2-4).
    rattachement = rr.actif()
    if rattachement:
        try:
            rr.exiger_registre()
        except ValueError as exc:
            plan.errors.append(str(exc))
            return plan
    courant = None
    existant, alias, unreadable = (item_repo.index_et_alias() if a_blanc is None
                                   else (a_blanc.existant, {}, a_blanc.illisibles))
    try:
        if rattachement and a_blanc is not None:  # le registre de la relecture (LE-4)
            courant = a_blanc.courant
        elif registre_oeuvres.actif() or registre_chaine.en_fichier():  # T1-B2 : le registre fichier se lit (RF-3 compris) avant tout calcul ; gardé : les doubles se cherchent aussi parmi les fiches neuves de l'épisode
            # Sans le rattachement, sans alias : le registre que `resolveur` se calculait avant B2a (LE-3).
            courant = registre_chaine.registre_en_service(existant, source_id, alias if rattachement else None)
        resolver, reused = registre_chaine.resolveur_finalisation(existant, source_id, plan.signalements.append, courant,
                                                                  par_type=rattachement)
    except (ClonePartiel, RuntimeError) as exc:
        plan.errors.append(f"registre des identifiants incalculable : {exc}")
        return plan
    # Les fichiers que la lecture de l'index n'a pas lus, comptés par elle (la relecture, une fois par requête).
    if unreadable:
        plan.errors.append(f"{unreadable} fiche(s) d'œuvre illisible(s) ou en double : rapprochement incomplet, "
                           "un doublon pourrait être créé")
        return plan

    def refuser(ids: list[str], motif: str, cause: str | None = None) -> None:
        plan.errors.append(f"{', '.join(ids)} : {motif}")
        for rid in ids:
            carte = plan.cartes.setdefault(rid, rr.Carte())
            carte.refus.append(motif)
            carte.cause = carte.cause or cause

    new_items: dict[str, Any] = {}
    emetteurs: dict[str, str] = {}  # la carte qui émet chaque fiche neuve (pour les refus de double)
    new_mentions: list[tuple[str, dict[str, Any]]] = []
    requalifs: dict[str, dict[str, Any]] = {}
    sync = requalifier_mention.actif()
    a_aligner: list[tuple[str, dict[str, Any]]] = []
    a_effacer: list[str] = []  # les cartes dont le choix est appliqué, ou périmé
    voisines: dict[str, list[dict[str, Any]]] = {}  # les cartes d'une même fiche neuve, la première en tête
    for brut in rr.ordre(recos) if rattachement else recos:
        reco = brut  # `brut` : la carte telle qu'écrite, dont le champ de rattachement s'efface
        try:
            publiee = rattachement and mention_repo.exists(str(reco.get("id") or ""))
            if publiee:
                # Une carte publiée a déjà sa fiche : ni registre, ni choix.
                fiche_publiee = str((requalifier_mention.lire_mention(
                    source_id, reco["id"], mentions_dir) or {}).get("itemId") or "")
                resoudre = lambda *_a, _fiche=fiche_publiee: _fiche
            else:  # pas encore publiée : aucun alignement n'a commencé, une note n'est que le choix
                reco = rr.sans_reprise(brut) if rattachement else brut
                resoudre = rr.resolveur_de(reco, resolver) if rattachement else resolver
            item, mention = (_convertir(reco, resoudre) if rattachement
                             else reco_dict_to_item_mention(reco, item_id_resolver=resoudre))
        except (ValueError, KeyError, TypeError) as exc:
            refuser([str(reco.get("id"))], str(exc), getattr(exc, "cause", "carte"))
            continue
        if (publiee if rattachement else mention_repo.exists(mention.id)):  # déjà testée avec le rattachement
            plan.mentions_existing.append(mention.id)
            if sync:
                # Tout se contrôle ici, avant la moindre écriture (« tout ou rien ») :
                # lecture, identifiant, valeurs que la commande acceptera.
                try:
                    existante = requalifier_mention.lire_mention(source_id, mention.id,
                                                                 mentions_dir)
                    ecarts = requalifier_mention.normaliser(
                        requalifier_mention.ecarts_de_citation(existante or {}, reco))
                except ValueError as exc:
                    refuser([mention.id], str(exc))
                    continue
                if ecarts:
                    requalifs[mention.id] = ecarts
            if publiee and rr.CHAMP in reco:
                # Un alignement resté en attente (noté avec la fiche) se reprend ;
                # tout autre choix, « nouvelle » compris, est périmé et s'efface.
                choix = rr.choix_de(reco)
                if (choix is not None and "valeurs" in choix and choix["oeuvre"] == fiche_publiee
                        and reco.get("status") == "validated"):
                    a_aligner.append((fiche_publiee, reco))
                    plan.cartes[mention.id] = rr.Carte(fiche_publiee)
                    continue
                if choix is not None and choix["oeuvre"] != fiche_publiee:
                    plan.signalements.append(f"{reco['id']} : le choix de rattachement {choix['oeuvre']} est "
                                             f"périmé, la carte est publiée sur {fiche_publiee}")
                a_effacer.append(reco["id"])
            continue
        if rattachement:
            neuve = item.id not in reused
            premiere = emetteurs.setdefault(item.id, mention.id) if neuve else mention.id
            plan.cartes[mention.id] = rr.Carte(item.id, neuve, premiere if premiere != mention.id else None)
        if item.id in reused:
            if item.id not in plan.items_reused:
                plan.items_reused.append(item.id)
            # Seule une carte validée aligne la fiche : une carte écartée désigne
            # souvent une autre œuvre (lot 4, 8/11) ; son choix, appliqué, s'efface.
            if rattachement and reco.get("status") == "validated":
                a_aligner.append((item.id, reco))
            elif rattachement and rr.CHAMP in brut:
                a_effacer.append(reco["id"])
        elif item_repo.exists(item.id):
            refuser([mention.id], f"l'identifiant neuf {item.id} désigne une fiche existante "
                    "qui n'est pas la même œuvre — rien n'est écrit")
            continue
        else:
            # Une carte validée qui rejoint l'œuvre neuve d'une carte de même clé : la
            # fiche prend l'union des types, la carte son titre et son créateur (O2-3) ;
            # une carte écartée, qui désigne souvent une autre œuvre, n'apporte rien.
            if rattachement and item.id in voisines and reco.get("status") == "validated":
                new_items[item.id] = avec_la_carte(new_items[item.id], item)
                voisines[item.id].append(reco)
            elif rattachement and item.id not in new_items and reco.get("status") == "validated":
                voisines[item.id] = [reco]
            new_items.setdefault(item.id, item)
            if rattachement and rr.CHAMP in brut:
                a_effacer.append(reco["id"])
        # Sans rattachement, la date d'une carte n'atteint pas sa fiche, neuve ou existante : l'écart se signale (F4, R4a, tour 2).
        if not rattachement and item.release_date and (motif := date_non_portee(item, reco, new_items.get(item.id) or item_repo.get(item.id))):
            plan.signalements.append(motif)
        if reco.get("guestWork") is True:
            mention = replace(mention, guest_work=True)
        new_mentions.append((mention.id, mention_to_dict(mention)))

    if courant is not None and registre_chaine.en_fichier():  # PRIMP-D27, avant toute écriture (F17)
        for item_id, motif in registre_chaine.cles_prises(courant[0], new_items):
            refuser([m for m, doc in new_mentions if doc["itemId"] == item_id], motif)
    plan.items_created = sorted(new_items)
    plan.mentions_created = sorted(mention_id for mention_id, _ in new_mentions)
    plan.mentions_requalified = sorted(requalifs)
    # Les écarts se contrôlent avant la moindre écriture, comme le reste (« tout ou rien »).
    corpus = rr.depot()
    voisines = {i: cartes for i, cartes in voisines.items() if len(cartes) > 1}
    # Le registre et les types que la finalisation donnera, fiches neuves comprises : pour les doubles.
    apres: Any = None if courant is None else (courant[0], {**courant[1], **{i: it.types for i, it in new_items.items()}})
    if a_aligner:
        prets, refus = rr.preparer_ecarts(source_id, a_aligner, lambda item_id, champs: ecrire_oeuvre.ecrire_oeuvre(
            item_id, champs, source_id=source_id, depot=corpus, simuler=True), apres, emetteurs)
    else:
        prets, refus = [], []
    for _item_id, ids, motif, _champs in refus:
        refuser(ids, motif)
    # Une fiche neuve rejointe par d'autres cartes : elles prennent son titre et son
    # créateur, et toutes l'union des types, par la commande et après la création
    # de la fiche (rien à simuler : ses valeurs sont celles d'une fiche valide),
    # sauf si cette union en fait le double d'une autre fiche.
    neuves = neuves_a_aligner(voisines, new_items, lambda item_id, premiere, types: rr.refus_de_neuve(
        apres, item_id, premiere, types, emetteurs), refuser)
    ecrits = [(item_id, ids, champs) for item_id, ids, _motif, champs in refus]
    for item_id, ids, champs in (*prets, *neuves, *ecrits):  # ce que l'alignement écrirait, pour la relecture
        for rid in ids:
            plan.cartes.setdefault(rid, rr.Carte(item_id)).valeurs = {
                c: None if v is requalifier_mention.ABSENT else v for c, v in champs.items() if c in ("title", "creator")}
    voulus = set(requalifs) | set(a_effacer) | {rid for _i, ids, _c in (*prets, *neuves) for rid in ids}
    chemins = _chemins_recos(lues, voulus) if voulus else {}
    for mention_id in sorted(set(requalifs) - set(chemins)):
        refuser([mention_id], "fichier de la reco introuvable")
    if plan.errors or not apply:
        return plan
    try:
        if requalifs:
            requalifier_mention.exiger_verrou()
        if rattachement or registre_chaine.en_fichier():  # fiches, mentions, alignement, choix, journal : sous le verrou
            requalifier_mention.exiger_verrou("Finalisation avec " + ("le rattachement" if rattachement else "le registre fichier"))  # T1-B15
    except requalifier_mention.VerrouAbsent as exc:
        plan.errors.append(str(exc))
        return plan
    # Chaque carte à aligner garde les valeurs à écrire, avant la publication de sa
    # mention : si l'alignement échoue ensuite, le passage suivant les réécrit
    # (`noter_reprise`). Sur une fiche existante, avant toute écriture ; sur une
    # fiche neuve, une fois la fiche écrite, que la note désigne.
    def noter(lots: list[tuple[str, list[str], dict[str, Any]]]) -> None:
        for item_id, ids, champs in lots:
            for reco_id in ids if champs else ():
                write_json_if_changed(chemins[reco_id], rr.noter_reprise(read_json(chemins[reco_id]), item_id, champs))

    noter(prets)
    # Les œuvres d'abord : une mention ne doit jamais pointer vers une fiche absente.
    for item in new_items.values():
        item_repo.upsert(item)
    if registre_chaine.en_fichier():  # EM-3 : les fiches neuves au journal, avant leurs mentions (jamais à blanc, EM-0)
        try:
            registre_chaine.consolider(source_id)
        except RuntimeError as exc:
            plan.errors.append(f"registre des identifiants : {exc} ; les fiches sont écrites : réparer cet arrêt, "
                               "puis relancer la finalisation, qui les notera")
            return plan
    noter(neuves)
    for mention_id, payload in new_mentions:
        write_json_idempotent(mentions_dir / source_id / f"{mention_id}.json", payload)
    for mention_id, ecarts in sorted(requalifs.items()):
        requalifier_mention.requalifier_mention(
            mention_id, ecarts, source_id=source_id, auteur="lot",
            chemin_reco=chemins[mention_id], dossier_mentions=mentions_dir,
            metadata={"outil": "publier_episode"})
    # Puis chaque fiche rattachée reçoit les valeurs retenues, et ses cartes avec
    # elle (O2-3). Une fiche qui n'a pas pu s'aligner garde sa note et l'épisode
    # est refusé : la chaîne ne le marque pas finalisé, et le passage suivant
    # réécrit ces valeurs. Les signalements partent avec le refus : le passage
    # suivant, qui ne publie plus rien, ne les redirait pas.
    echouees: set[str] = set()  # leurs notes restent, même sur une carte dont le choix est appliqué
    for item_id, ids, champs in (*prets, *neuves):
        if not champs:  # rien ne change : le choix, appliqué, s'efface
            a_effacer.extend(ids)
            continue
        try:
            ecriture = ecrire_oeuvre.ecrire_oeuvre(item_id, champs, source_id=source_id, depot=corpus)
        except (OSError, ValueError, LookupError, RuntimeError) as exc:
            plan.errors.append(f"{', '.join(ids)} : la fiche {item_id} n'est pas alignée ({exc}) ; les œuvres "
                               "et les mentions sont écrites, la prochaine finalisation la reprendra")
            echouees.update(ids)
            continue
        if ecriture.fiche_ecrite or ecriture.cartes_ecrites:
            plan.signalements.append(f"{', '.join(ids)} : la fiche {item_id} et {len(ecriture.cartes_ecrites)} "
                                     "carte(s) alignées (O2-3)")
        a_effacer.extend(ids)
    # Chaque carte visée est de l'épisode : son fichier est dans `chemins`.
    for reco_id in (r for r in a_effacer if r not in echouees):
        doc = read_json(chemins[reco_id])
        doc.pop(rr.CHAMP, None)
        write_json_if_changed(chemins[reco_id], doc)
    if plan.errors:
        plan.errors.extend(f"à relire aussi : {s}" for s in plan.signalements)
        return plan
    return plan  # les graphies ne s'apprennent pas ici : `noter_graphies`, appelée par la chaîne une fois l'épisode inscrit finalisé


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--source", required=True)
    parser.add_argument("--guid", required=True)
    parser.add_argument("--apply", action="store_true", help="Écrit ; sinon simulation.")
    parser.add_argument("--json", action="store_true", help="Plan en JSON sur stdout.")
    parser.add_argument("--force", action="store_true",
                        help="Ignore le verrou du review_server (écritures concurrentes).")
    args = parser.parse_args(argv)

    reunion = None
    if args.apply:
        import liens_avant_relecture
        from review_lock import LockBusy, acquire_pipeline_lock
        try:  # m14 (plan 2c-3) : `tools/.env` n'est lu qu'avec --apply
            regles = liens_avant_relecture.actif()
        except (OSError, ValueError) as exc:
            log.error("Réunion des liens : %s", exc)
            return 2
        try:
            with acquire_pipeline_lock(force=args.force):
                plan = preparer(args.source, args.guid, apply=True)
                if regles and not plan.refused:
                    # D25 : seule la réunion rend 2 sans trace (la commande est idempotente) ; une exception
                    # de `preparer` remonte, comme avant (revue 1 de 2c-3b).
                    try:
                        reunion = _reunir(args.source, args.guid)
                    except Exception as exc:  # noqa: BLE001
                        log.error("Réunion des liens : %s", exc)
                        return 2
        except LockBusy as exc:
            log.error("%s", exc)
            return 2
    else:
        plan = preparer(args.source, args.guid)

    if args.json:
        sortie = asdict(plan)
        if not requalifier_mention.actif():
            del sortie["mentions_requalified"]  # sortie d'avant PR-MC-sync, à l'identique
        if not rr.actif():
            del sortie["cartes"]  # sortie d'avant 2b, à l'identique
        if reunion is not None:  # avec RECO_LIENS_REGLES (2c-3b) ; sinon, la sortie d'avant
            sortie["reunion"] = {"ok": reunion.ok, "ecrites": reunion.ecrites, "differees": reunion.differees,
                                 "signalements": reunion.lignes(), "pannes": reunion.pannes}
        print(json.dumps({**sortie, "refused": plan.refused}, ensure_ascii=False))
    if plan.drafts:
        log.error("Refusé : %d reco(s) encore en brouillon : %s",
                  len(plan.drafts), ", ".join(plan.drafts))
    for error in plan.errors:
        log.error("Refusé : %s", error)
    for signalement in plan.signalements:
        log.warning("À relire : %s", signalement)
    if reunion is not None:  # G1 (ménage de 2c-3b, 15/11) : avec ou sans --json, la réunion se lit au journal
        for ligne in reunion.lignes():
            log.warning("%s", ligne)
        for fiche, erreur in reunion.pannes:
            log.error("Réunion des liens en panne pour %s : %s", fiche, erreur)
    log.info("%s — œuvres créées %d, réutilisées %d ; mentions créées %d, déjà là %d",
             "Écrit" if args.apply and not plan.refused else "Simulation",
             len(plan.items_created), len(plan.items_reused),
             len(plan.mentions_created), len(plan.mentions_existing))
    if plan.mentions_requalified:
        log.info("Mentions requalifiées depuis la reco : %s", ", ".join(plan.mentions_requalified))
    return 2 if plan.refused or (reunion is not None and not reunion.ok) else 0


def _reunir(source_id: str, guid: str) -> Any:
    """D25 (plan 2c-3) : la réunion des liens après la publication, avec les ajouts des passes que l'état de la
    chaîne connaît pour l'épisode, sinon `{}` : aucune passe n'a tourné, la purge ne retire que l'exact."""
    import liens_reunion
    import traiter_nouveaux_episodes as tne
    notes = (tne.load_state(source_id).get(tne.AJOUTS_DES_PASSES) or {}).get(guid) or {}
    ids = {str(r["id"]) for r in _episode_recos(source_id, guid) if r.get("id")}
    return liens_reunion.reunir(source_id, ids, regles=True, ajoutes={rid: set(u) for rid, u in notes.items()})


if __name__ == "__main__":
    sys.exit(main())
