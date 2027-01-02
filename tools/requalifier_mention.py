"""
requalifier_mention.py — requalifier une citation : la mention d'abord, la reco ensuite.

LE DÉFAUT
---------
`kind`, `guestWork`, `recommendedBy` et `status` vivent deux fois : sur la
mention, qui en est propriétaire, et sur la reco, son miroir, que lit la
relecture. La relecture et `apply_verdicts.py` n'écrivaient que la reco ;
`poser_leur_oeuvre.py` écrivait les deux, l'une après l'autre, sans verrou ni
écriture atomique ; `publier_episode.py` laissait une mention existante telle
quelle. Une citation requalifiée après sa publication gardait donc sa mention à
l'ancien statut. Le vérificateur du corpus (`src/lib/catalog/invariants.ts`)
compte ces écarts contre une référence datée qui ne doit que se réduire.

LA COMMANDE (`02` § 8 de la documentation de la V2)
---------------------------------------------------
  1. lire la mention (propriétaire) et la reco (miroir) ;
  2. appliquer la décision, avec les règles de `review_actions.py` ;
  3. écrire la mention, puis la reco, chacune atomiquement ;
  4. noter l'événement (télémétrie de relecture, ADR 0054, inchangée).

Une décision fixe ses champs à des valeurs qui ne dépendent pas de l'état
d'avant : la rejouer ne change rien de plus. Une panne entre les deux écritures
laisse la mention à jour et la reco en retard ; le vérificateur le voit, et
rejouer la même commande suffit.

Seuls les champs que la décision touche sont écrits, des deux côtés : écarter
garde `kind` et `guestWork` de chaque copie, comme `review_actions.py`.

LE VERROU
---------
La commande ne prend aucun verrou : elle EXIGE que ce processus en tienne un, et
refuse sinon (`VerrouAbsent`). Le verrou de la chaîne (`acquire_pipeline_lock`)
pour les scripts, celui de la relecture (`acquire_server_lock`), que le serveur
tient toute sa vie, pour la relecture. Les deux s'excluent : en tenir un suffit
pour être seul à écrire recos et mentions. En prendre un ici bloquerait la
relecture contre son propre verrou.

LA VARIABLE
-----------
`RECO_REQUALIF_SYNC=1` met la commande en service ; elle est lue à chaque
appel. Absente ou `0`, chaque appelant fait exactement ce qu'il faisait.
"""

from __future__ import annotations

import contextlib
import copy
import os
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import common
import review_lock
from repository._base import validate_id, validate_source_id
from review_actions import SAVE_ACTIONS, apply_review_action

VARIABLE = "RECO_REQUALIF_SYNC"
#: Les champs de la citation, recopiés de la mention vers la reco.
CHAMPS: tuple[str, ...] = ("kind", "guestWork", "recommendedBy", "status")
#: Qui décide → `actor_kind` de la télémétrie (`human | agent | system`).
ACTEURS: dict[str, str] = {"humain": "human", "agent": "agent", "lot": "system"}
_KINDS = frozenset({"reco", "citation"})
_STATUTS = frozenset({"draft", "validated", "discarded"})


class _Absent:
    """Valeur d'un champ à retirer : `guestWork` vaut vrai ou est absent (R-V3)."""

    def __repr__(self) -> str:
        return "ABSENT"


ABSENT: Any = _Absent()
_INCHANGE = object()


class VerrouAbsent(RuntimeError):
    """Ni le verrou de la chaîne ni celui de la relecture n'est tenu ici."""


def actif(environ: Mapping[str, str] | None = None) -> bool:
    """La commande est en service si `RECO_REQUALIF_SYNC` vaut `1`."""
    return (os.environ if environ is None else environ).get(VARIABLE) == "1"


def exiger_verrou(operation: str = "Requalification") -> str:
    """Le rôle tenu par ce processus (`server`, `pipeline`, `force`), sinon refus.
    `operation` nomme ce qui est refusé (l'écriture de l'œuvre s'en sert aussi)."""
    role = review_lock.role_tenu()
    if role is None:
        raise VerrouAbsent(
            f"{operation} refusée : ce processus ne tient ni le verrou de la "
            "chaîne (acquire_pipeline_lock) ni celui de la relecture "
            "(acquire_server_lock).")
    if role == "force":
        common.log.warning("%s sous --force : verrou de la chaîne non tenu", operation)
    return role


@contextlib.contextmanager
def _silence() -> Iterator[None]:
    """`apply_review_action` journalise sa décision : pas pour un calcul à blanc."""
    avant = common.log.disabled
    common.log.disabled = True
    try:
        yield
    finally:
        common.log.disabled = avant


def champs_de_decision(action: str, recommended: str) -> dict[str, Any]:
    """Les champs qu'une décision de relecture écrit, et leur valeur.

    Les règles ne sont pas recopiées : la décision est appliquée à blanc sur un
    témoin, et seuls les champs qu'elle a touchés sont rendus.
    """
    if action not in SAVE_ACTIONS:
        raise ValueError(f"décision inconnue : {action!r}")
    temoin: dict[str, Any] = dict.fromkeys(CHAMPS, _INCHANGE)
    with _silence():
        apply_review_action(temoin, action, recommended, "")
    return {c: temoin.get(c, ABSENT) for c in CHAMPS if temoin.get(c, ABSENT) is not _INCHANGE}


def _citation(doc: Mapping[str, Any]) -> dict[str, Any]:
    """Les quatre champs d'une copie, au sens du vérificateur (absent = défaut)."""
    par = doc.get("recommendedBy")
    return {"kind": doc.get("kind") or "reco", "status": doc.get("status") or "draft",
            "guestWork": True if doc.get("guestWork") is True else ABSENT,
            "recommendedBy": par if isinstance(par, str) and par.strip() else ABSENT}


def ecarts_de_citation(mention: Mapping[str, Any], reco: Mapping[str, Any]) -> dict[str, Any]:
    """Les champs où la reco diffère de sa mention, avec la valeur de la reco.

    Sert à `publier_episode.py` : après la relecture, c'est la reco qui porte la
    décision. Un `kind` absent vaut `reco`, un `guestWork` absent vaut faux.
    """
    voulu, actuel = _citation(reco), _citation(mention)
    return {c: voulu[c] for c in CHAMPS if voulu[c] != actuel[c]}


def normaliser(champs: Mapping[str, Any]) -> dict[str, Any]:
    """Les champs contrôlés, `False`, `None` et chaîne vide devenus `ABSENT` ;
    `ValueError` pour tout le reste. Sert aussi aux appelants qui valident tout
    leur lot avant d'écrire (`publier_episode.py`)."""
    inconnus = set(champs) - set(CHAMPS)
    if inconnus:
        raise ValueError(f"champs hors de la citation : {sorted(inconnus)}")
    out: dict[str, Any] = {}
    for champ, valeur in champs.items():
        if champ == "guestWork":
            if valeur not in (True, False, None, ABSENT):
                raise ValueError(f"guestWork vaut vrai ou est absent : {valeur!r}")
            out[champ] = True if valeur is True else ABSENT
        elif champ == "recommendedBy":
            if valeur is not ABSENT and valeur is not None and not isinstance(valeur, str):
                raise ValueError(f"recommendedBy invalide : {valeur!r}")
            out[champ] = valeur if isinstance(valeur, str) and valeur.strip() else ABSENT
        else:
            # R-V5 : `kind` et `status` sont toujours écrits, jamais retirés.
            permis = _KINDS if champ == "kind" else _STATUTS
            if valeur not in permis:
                raise ValueError(f"{champ} invalide : {valeur!r}")
            out[champ] = valeur
    return out


def _appliquer(doc: dict[str, Any], champs: Mapping[str, Any]) -> None:
    for champ, valeur in champs.items():
        if valeur is ABSENT:
            doc.pop(champ, None)
        else:
            doc[champ] = valeur


def _lire(chemin: Path) -> dict[str, Any] | None:
    return common.read_json(chemin) if chemin.exists() else None


def lire_mention(source_id: str, mention_id: str,
                 dossier: Path | None = None) -> dict[str, Any] | None:
    """La mention sur disque, None si elle n'existe pas encore.

    `ValueError` si elle est illisible ou porte un autre identifiant : les
    appelants le vérifient AVANT d'écrire quoi que ce soit (relecture, lots).
    """
    chemin = chemin_mention(source_id, mention_id, dossier)
    try:
        mention = _lire(chemin)
    except (OSError, ValueError) as exc:
        raise ValueError(f"mention {mention_id} illisible : {exc}") from exc
    if mention is not None and (not isinstance(mention, dict) or mention.get("id") != mention_id):
        raise ValueError(f"mention {mention_id} : le fichier porte un autre identifiant")
    return mention


def _ecrire(chemin: Path, doc: dict[str, Any]) -> bool:
    """Écriture atomique, sautée si le contenu est déjà celui-là."""
    return common.write_json_if_changed(chemin, doc)


def chemin_mention(source_id: str, mention_id: str, dossier: Path | None = None) -> Path:
    """`<dossier>/<source>/<id>.json` ; par défaut `common.MENTIONS_DIR`, résolu à l'appel."""
    validate_source_id(source_id)
    validate_id("mention_id", mention_id)
    return (dossier if dossier is not None else common.MENTIONS_DIR) / source_id / f"{mention_id}.json"


@dataclass(frozen=True)
class Requalification:
    id: str
    champs: tuple[str, ...]
    mention_ecrite: bool
    reco_ecrite: bool
    #: Pas encore de mention (épisode pas encore publié) : la reco seule change.
    mention_absente: bool
    reco_absente: bool


def _verifier_id(doc: Mapping[str, Any] | None, attendu: str, quoi: str) -> None:
    if doc is not None and doc.get("id") != attendu:
        raise ValueError(f"{quoi} {doc.get('id')!r} lue à la place de {attendu!r}")


def _vue(doc: Mapping[str, Any]) -> dict[str, Any]:
    """Ce que voit la télémétrie : les champs de la citation, et l'épisode."""
    vue = {c: doc[c] for c in CHAMPS if c in doc}
    guid = doc.get("episodeGuid") or (doc.get("sourceRef") or {}).get("episodeGuid")
    if guid:
        vue["episodeGuid"] = guid
    return vue


def requalifier_mention(mention_id: str, champs: Mapping[str, Any], *, source_id: str,
                        auteur: str, chemin_reco: Path | None,
                        reco: dict[str, Any] | None = None, journaliser: bool = True,
                        action: str | None = None,
                        metadata: Mapping[str, Any] | None = None,
                        dossier_mentions: Path | None = None) -> Requalification:
    """Écrit `champs` sur la mention `mention_id`, puis sur sa reco.

    `reco` : la reco déjà préparée par l'appelant (la relecture y a posé
    `reviewedByHuman`, un titre corrigé…) ; sinon celle du disque.
    `journaliser=False` quand l'appelant tient déjà son journal (la relecture
    par `_journal_revue`, `apply_verdicts.py`) : une décision ne compte qu'une fois.
    `dossier_mentions` : la racine des mentions de l'appelant, s'il ne suit pas
    `common.MENTIONS_DIR` (`publier_episode.py` part de `CONTENT_DIR`).
    """
    if auteur not in ACTEURS:
        raise ValueError(f"auteur inconnu : {auteur!r} (attendu : {', '.join(ACTEURS)})")
    if reco is not None and chemin_reco is None:
        raise ValueError("une reco préparée demande son chemin")
    champs = normaliser(champs)
    p_mention = chemin_mention(source_id, mention_id, dossier_mentions)
    exiger_verrou()

    # 1. Lire le propriétaire et le miroir.
    mention_avant = lire_mention(source_id, mention_id, dossier_mentions)
    reco_avant = _lire(chemin_reco) if chemin_reco is not None else None
    _verifier_id(reco_avant, mention_id, "reco")
    _verifier_id(reco, mention_id, "reco")
    base_reco = reco if reco is not None else reco_avant
    if mention_avant is None and base_reco is None:
        raise LookupError(f"{mention_id} : ni mention ni reco")

    # 2. Appliquer la décision aux deux copies.
    mention_apres = reco_apres = None
    if mention_avant is not None:
        mention_apres = copy.deepcopy(mention_avant)
        _appliquer(mention_apres, champs)
    if base_reco is not None:
        reco_apres = copy.deepcopy(base_reco)
        _appliquer(reco_apres, champs)

    # 3. La mention, puis la reco : une panne entre les deux se rejoue.
    # Une copie déjà dans cet état n'est pas réécrite, même dans une autre mise en
    # forme : la commande ne reformate pas un fichier qu'elle ne change pas.
    mention_ecrite = (mention_apres is not None and mention_apres != mention_avant
                      and _ecrire(p_mention, mention_apres))
    # Une reco (lue ou préparée) a toujours son chemin : contrôlé plus haut.
    reco_ecrite = (reco_apres is not None and reco_apres != reco_avant
                   and _ecrire(chemin_reco, reco_apres))  # type: ignore[arg-type]

    # 4. L'événement, sur la copie propriétaire si elle a changé, sinon sur la reco.
    if journaliser and (mention_ecrite or reco_ecrite):
        from review_telemetrie import enregistrer_evenement
        avant, apres = ((mention_avant, mention_apres) if mention_ecrite
                        else (reco_avant, reco_apres))
        enregistrer_evenement(source_id, mention_id, action or "requalify",
                              _vue(avant or {}), _vue(apres or {}),
                              actor_kind=ACTEURS[auteur],
                              metadata={"requalification": True,
                                        "mentionEcrite": mention_ecrite,
                                        "recoEcrite": reco_ecrite, **(metadata or {})})
    return Requalification(mention_id, tuple(champs), bool(mention_ecrite), bool(reco_ecrite),
                           mention_avant is None, base_reco is None)


def ecrire_decision(chemin_reco: Path, reco: dict[str, Any], action: str, recommended: str,
                    *, source_id: str, auteur: str) -> bool:
    """La décision de relecture que l'appelant a déjà appliquée à `reco`, écrite
    sur la mention puis sur la reco. Renvoie vrai si la reco a été écrite."""
    return requalifier_mention(str(reco.get("id") or ""), champs_de_decision(action, recommended),
                               source_id=source_id, auteur=auteur, chemin_reco=chemin_reco,
                               reco=reco, journaliser=False, action=action).reco_ecrite


def ecrire_reco(chemin_reco: Path, reco: dict[str, Any], *, source_id: str,
                auteur: str) -> bool:
    """Une reco modifiée par un formulaire (« Corriger », renommage d'un invité).

    Les champs de la citation qui changent par rapport au disque passent par la
    commande, la mention d'abord ; les autres suivent avec la reco. Rien ne
    change : écriture simple. Renvoie vrai si la reco a été écrite.
    """
    sur_disque = _lire(chemin_reco) or {}
    champs = {c: reco.get(c, ABSENT) for c in CHAMPS if sur_disque.get(c) != reco.get(c)}
    if not champs:
        return _ecrire(chemin_reco, reco)
    return requalifier_mention(str(reco.get("id") or ""), champs, source_id=source_id,
                               auteur=auteur, chemin_reco=chemin_reco, reco=reco,
                               journaliser=False).reco_ecrite


def instantane_mention(source_id: str, mention_id: str) -> dict[str, Any] | None:
    """Les champs de citation de la mention, pour « ↩ Annuler » ; None si absente.

    Seulement ces quatre champs : un instantané peut dater de plusieurs jours,
    et une fusion (R-ID-5) ou un recalage de la chaîne a pu changer le reste
    de la mention entre-temps. Le rétablir en entier remettrait un `itemId` de
    fiche supprimée.
    """
    mention = lire_mention(source_id, mention_id)
    if mention is None:
        return None
    return {"source": source_id, "id": mention_id,
            "citation": {c: mention[c] for c in CHAMPS if c in mention}}


def retablir_mention(instantane: Mapping[str, Any]) -> bool:
    """« ↩ Annuler » : la citation de la mention revient à son instantané, par la
    commande, avant la reco. Une mention disparue depuis n'est pas recréée."""
    citation = instantane.get("citation")
    if not isinstance(citation, dict):
        raise ValueError("instantané de mention illisible")
    source_id, mention_id = str(instantane.get("source") or ""), str(instantane.get("id") or "")
    if lire_mention(source_id, mention_id) is None:
        return False
    # `kind` et `status` ne se retirent jamais (R-V5) : absents de l'instantané,
    # ils restent tels quels ; les deux autres reviennent à leur absence.
    champs = {c: citation.get(c, ABSENT) for c in CHAMPS
              if c in citation or c in ("guestWork", "recommendedBy")}
    return requalifier_mention(mention_id, champs, source_id=source_id, auteur="humain",
                               chemin_reco=None, journaliser=False,
                               action="undo").mention_ecrite


def refuser_ecriture(outil: str) -> bool:
    """Pour un correctif daté qui écrit les champs de citation sans la commande :
    avec la variable active, son `--apply` est refusé, avec un message clair."""
    if not actif():
        return False
    common.log.error(
        "%s : écriture refusée avec %s=1. Ce correctif écrit kind, guestWork, "
        "recommendedBy ou status sans passer par requalifier_mention ; relance-le "
        "sans la variable, ou adapte-le à la commande.", outil, VARIABLE)
    return True


__all__ = [
    "ABSENT",
    "CHAMPS",
    "VARIABLE",
    "Requalification",
    "VerrouAbsent",
    "actif",
    "champs_de_decision",
    "chemin_mention",
    "ecarts_de_citation",
    "ecrire_decision",
    "ecrire_reco",
    "exiger_verrou",
    "instantane_mention",
    "lire_mention",
    "normaliser",
    "refuser_ecriture",
    "requalifier_mention",
    "retablir_mention",
]
