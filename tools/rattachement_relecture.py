"""
rattachement_relecture.py — le rattachement d'une carte à son œuvre, vu et choisi
à la relecture (PR-MC-outils-2, 2b, O2-3 et O2-4).

LE DÉFAUT
---------
Une carte nouvelle était rattachée à une fiche existante à la finalisation (même
titre et même créateur normalisés, un type commun) sans que l'éditeur le voie ni
puisse le refuser ; une graphie différente créait une seconde fiche, un cas
ambigu bloquait l'épisode.

CE QUI CHANGE (`02` § 8)
------------------------
- La relecture lance la vraie finalisation de l'épisode sans écrire
  (`publier_episode.preparer`, `ABlanc` ; REV2B A, 12/11), une fois par requête,
  une carte en brouillon comptant comme validée, et lit son plan carte par carte
  (`Carte`) : l'œuvre, la fiche neuve partagée, ce que l'alignement écrira et les
  refus. Aucune règle de la finalisation n'est recopiée ici : ce qu'elle montre
  est ce que la finalisation fera. Chaque carte montre la fiche proposée (le
  registre, R-ID-8) et ses épisodes publiés, « nouvelle œuvre » (signalée si une
  fiche retirée portait la clé ; « la même que la carte X » quand une carte de
  même clé l'a émise avant), ou les fiches d'un cas ambigu, et les autres
  fiches de même titre replié.
- L'éditeur garde la proposition, la refuse (« nouvelle »), ou choisit une autre
  fiche ; son choix s'écrit sur la carte (`rattachement`), avec la clé pour
  laquelle il l'a fait : une carte qui change d'œuvre le perd. Les cartes
  validées passent avant les écartées, qui désignent souvent une autre œuvre
  (lot 4, 8/11). Une carte qui rejoint l'œuvre neuve d'une carte de même clé en
  prend le titre et le créateur, et la fiche neuve l'union des types.
- Un écart de titre ou de créateur entre la carte et la fiche retenue (`ecarts`)
  se montre, la valeur de la carte par défaut (DV-03 B) ; une carte sans
  créateur, ou dont le titre est un autre nom de la fiche, prend sans question
  la valeur de la fiche.
- La finalisation écrit sur la fiche et ses cartes non écartées, par
  `ecrire_oeuvre` (miroir = propriétaire), les seuls champs qu'une carte validée
  de l'épisode fait changer : titre et créateur retenus, union des types. Tout
  est simulé avant la première écriture ; un titre, un créateur ou des types
  qui feraient de la fiche le double d'une autre, fiches neuves et fiches
  alignées dans le même épisode comprises, sont refusés ; une fiche neuve que
  l'union des types de ses cartes ferait doubler aussi.
- Avant d'écrire, elle note sur chaque carte à aligner les valeurs à écrire
  (`noter_reprise`), effacées une fois l'alignement fait. Un alignement qui
  échoue refuse l'épisode, et le passage suivant réécrit ces valeurs, sauf
  celles que la relecture a corrigées depuis (la règle de « ↩ Annuler ») ; un
  alignement qui ne se fait plus s'abandonne à la relecture (`PROPOSITION`).

LA VARIABLE
-----------
`RECO_RATTACHEMENT=1`, lue à chaque appel ; elle exige `RECO_REGISTRE_IDS=1`.
Absente, la relecture et la finalisation font exactement ce qu'elles faisaient.
"""

from __future__ import annotations

import json
import os
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import common
import reprise_v1
from depot_oeuvres import DepotJson
from domain import registre_oeuvres
from domain.registre_oeuvres import NOUVELLE, NOUVELLE_SEULE, Registre, cle
from ecrire_oeuvre import Liste, copies
from rattachement_choix import (
    CHAMP,
    NOMS,
    PROPOSITION,
    VALEURS,
    champs_de_fiche,
    choix_de,
    cle_de,
    ecarts,
    motif_de_conflit,
    net,
    retenus,
    sans_reprise,
)
from rattachement_etat import clone_courant, etat_registre, memo_requete, une_requete
from requalifier_mention import ABSENT, lire_mention

VARIABLE = "RECO_RATTACHEMENT"


def depot() -> DepotJson:
    """Le corpus de la finalisation : fiches, mentions et cartes (`RECOS_DIR`), résolus à l'appel ;
    ses index ne se lisent qu'une fois par requête de la relecture."""
    return DepotJson(common.CONTENT_DIR / "items", common.CONTENT_DIR / "mentions", common.RECOS_DIR, memo=memo_requete)


def _mention(source_id: str, reco_id: str) -> dict[str, Any] | None:
    return lire_mention(source_id, reco_id, common.CONTENT_DIR / "mentions")


def _mentions(source_id: str) -> list[dict[str, Any]]:
    return memo_requete(("mentions", source_id), lambda: depot().mentions(source_id))  # type: ignore[no-any-return]


def _cartes_par_episode(source_id: str) -> dict[str, list[dict[str, Any]]]:
    return memo_requete(("episodes", source_id), lambda: depot().cartes_par_episode(source_id))  # type: ignore[no-any-return]


def cartes_episode(source_id: str, guid: str) -> list[dict[str, Any]]:
    """Les cartes de l'épisode, lues une fois par requête, à lire sans les modifier."""
    return _cartes_par_episode(source_id).get(guid, [])


def _publiee(source_id: str, reco_id: str) -> bool:
    """La carte a sa mention, d'après l'index des mentions, lu une fois par requête
    (un identifiant invalide n'en a pas : sa propre conversion le dira)."""
    return reco_id in memo_requete(("publiees", source_id), lambda: {m["id"] for m in _mentions(source_id)})


def actif(environ: Mapping[str, str] | None = None) -> bool:
    """Le rattachement se voit et se choisit si `RECO_RATTACHEMENT` vaut `1`."""
    return (os.environ if environ is None else environ).get(VARIABLE) == "1"


def exiger_registre() -> None:
    if not registre_oeuvres.actif():
        raise ValueError(f"{VARIABLE}=1 exige {registre_oeuvres.VARIABLE}=1 : le rattachement vient du registre")


# --- Proposer ------------------------------------------------------------------------

@dataclass(frozen=True)
class Fiche:
    id: str
    titre: str
    createur: str | None
    #: Les épisodes où l'œuvre a une citation publiée (ni brouillon, ni écartée).
    episodes: int
    doc: dict[str, Any]


@dataclass(frozen=True)
class Proposition:
    #: Le rattachement du registre (`rattacher`, `rattacher-fusionnee`, `ambigu`, `emettre`, `emettre-signale`),
    #: ou `nouvelle-voisine` : l'identifiant neuf qu'une carte de même clé (`depuis`) a émis avant celle-ci.
    action: str
    #: La fiche que propose le registre.
    fiche: Fiche | None
    #: Les autres fiches possibles : celles d'un cas ambigu, de même titre replié, puis du clone de la V1 (`v1:<id>`).
    candidats: tuple[Fiche, ...]
    depuis: str | None
    #: La fiche que la finalisation retiendra (le choix, sinon la proposition) et l'écart avec elle (O2-3).
    retenue: Fiche | None
    ecarts: dict[str, tuple[Any, Any]]
    #: Ce qui empêcherait la finalisation, à la relecture de le lever (fiche choisie disparue, double…).
    refus: str | None = None
    #: Le titre ou le créateur que la finalisation lui donnera, retenu sur une autre carte (O2-3).
    prendra: dict[str, Any] = field(default_factory=dict)


@dataclass
class Carte:
    """Ce que la finalisation fait d'une carte (`publier_episode.Plan.cartes`), que
    la relecture lit tel quel (REV2B A, 12/11)."""
    #: L'œuvre de la carte ; None quand elle est refusée avant (`cause`).
    fiche: str | None = None
    #: Une fiche que cette finalisation crée ; la carte qui l'a émise avant celle-ci.
    neuve: bool = False
    depuis: str | None = None
    #: Le titre et le créateur que l'alignement de sa fiche écrira (O2-3) ; vide : rien ne change.
    valeurs: dict[str, Any] = field(default_factory=dict)
    #: Pourquoi la carte n'a pas d'œuvre : `carte` (invalide), `fiches` ou `neuves` (ambiguë), `choix`.
    cause: str | None = None
    refus: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ABlanc:
    """La finalisation à blanc de la relecture : rien ne s'écrit, une carte en
    brouillon compte comme validée, et la relecture fournit les cartes de
    l'épisode et l'état du registre qu'elle a déjà calculés (une copie)."""
    cartes: list[dict[str, Any]]
    existant: Mapping[str, Any]
    courant: tuple[Registre, dict[str, Any]]
    #: Les fiches du disque que l'index n'a pas pu lire.
    illisibles: int = 0


def _episodes_par_fiche(source_id: str) -> dict[str, set[str]]:
    """Les épisodes publiés de chaque fiche, comptés une fois par requête, sur le
    statut de la carte (que la relecture décide), celui de la mention à défaut."""
    def compter() -> dict[str, set[str]]:
        statuts = {c.get("id"): c.get("status") for cartes in _cartes_par_episode(source_id).values() for c in cartes}
        out: dict[str, set[str]] = {}
        for m in _mentions(source_id):
            if m["episodeGuid"] and statuts.get(m["id"], m.get("status")) not in ("draft", "discarded"):
                out.setdefault(m["itemId"], set()).add(m["episodeGuid"])
        return out
    return memo_requete(("episodes_par_fiche", source_id), compter)  # type: ignore[no-any-return]


def _fiches(source_id: str, ids: list[str]) -> dict[str, Fiche]:
    """Les fiches existantes parmi `ids`, avec leurs épisodes publiés ; chacune lue une
    fois par requête, un échec compris (B7, ménage M1 de PR-MC-outils-2)."""
    corpus = depot()
    docs = {i: d for i in dict.fromkeys(ids)
            if (d := memo_requete(("fiche", source_id, i), lambda i=i: corpus.lire_fiche(source_id, i))) is not None}
    episodes = _episodes_par_fiche(source_id) if docs else {}
    return {i: Fiche(i, str(d.get("title") or ""), d.get("creator"), len(episodes.get(i, ())), d)
            for i, d in docs.items()}


def _plan(source_id: str, reco: Mapping[str, Any], etat: tuple[Any, ...] | None = None) -> Any:
    """Le plan de la finalisation de l'épisode de la carte, lancée sans écrire, une
    fois par requête ; la carte telle qu'affichée remplace celle du disque (un
    plan à part, si elle en diffère). `etat` : celui que l'appelant a déjà lu."""
    import publier_episode  # à l'appel : `publier_episode` importe ce module

    guid, rid = str(reco.get("episodeGuid") or ""), str(reco.get("id") or "")
    cartes = cartes_episode(source_id, guid)
    disque = next((c for c in cartes if c.get("id") == rid), None)
    cartes = [dict(reco) if c is disque else c for c in cartes] + ([] if disque is not None else [dict(reco)])

    def finaliser() -> Any:
        registre, types, _par_titre, existant, illisibles = etat or etat_registre(source_id)
        # Une copie de l'index suffit : la finalisation ajoute ses fiches neuves, sans modifier les autres.
        copie = Registre(registre.source, dict(registre.ids), list(registre.sources_vivantes))
        return publier_episode.preparer(source_id, guid, a_blanc=ABlanc(
            cartes, existant, (copie, dict(types)), illisibles))

    cle_memo = ("plan", source_id, guid) + (() if disque == reco else (json.dumps(reco, sort_keys=True, default=str),))
    return memo_requete(cle_memo, finaliser)


def _carte(source_id: str, reco: Mapping[str, Any], etat: tuple[Any, ...] | None = None) -> Carte | None:
    """Ce que la finalisation fera de la carte ; `ValueError` si elle refuse tout
    l'épisode avant ses cartes (registre incalculable, fiche illisible)."""
    plan = _plan(source_id, reco, etat)
    if plan.errors and not plan.cartes:
        raise ValueError(" ; ".join(plan.errors))
    return plan.cartes.get(str(reco.get("id") or ""))  # type: ignore[no-any-return]


def attente(source_id: str, reco: Mapping[str, Any]) -> tuple[dict[str, Any], str | None] | None:
    """L'alignement qu'attend une carte publiée : les valeurs que la reprise écrira
    et ce qui la ferait refuser, d'après le plan ; None sans note de reprise, ou
    quand la finalisation ne la reprend pas (carte écartée, fiche changée)."""
    if "valeurs" not in (choix_de(reco) or {}) or (carte := _carte(source_id, reco)) is None:
        return None
    if not carte.valeurs and not carte.refus:  # plus rien à écrire : la finalisation efface la note
        return None
    return dict(carte.valeurs), " ; ".join(carte.refus) or None


def proposer(source_id: str, reco: Mapping[str, Any]) -> Proposition | None:
    """Le rattachement que la finalisation fera de cette carte ; None si elle est
    déjà publiée (sa mention existe : elle a déjà sa fiche)."""
    if _publiee(source_id, str(reco.get("id") or "")):
        return None
    exiger_registre()
    etat = etat_registre(source_id)
    carte = _carte(source_id, reco, etat) or Carte()
    reco = sans_reprise(reco)
    refus = " ; ".join(carte.refus) or None
    if carte.cause == "carte":  # la carte elle-même est invalide : le bloc le dit, sans choix
        raise ValueError(refus)
    registre, types, par_titre, _existant, _illisibles = etat
    titre = str(reco.get("title") or "")
    r = registre.rattacher(titre, reco.get("creator"), reco.get("types") or (), types)
    possibles = [i for i in [r.id, *r.candidats, *sorted(par_titre.get(cle(titre, None)[0], []))] if i]
    fiches = _fiches(source_id, [*possibles, *([carte.fiche] if carte.fiche else [])])
    retenue = fiches.get(carte.fiche) if carte.fiche and not carte.neuve else None
    fiche = fiches.get(r.id) if r.id else None
    action = r.action
    if choix_de(reco) is None and carte.cause is None and carte.depuis is None:
        # Sans choix, la fiche proposée est celle du plan ; le registre ne liste que les autres.
        fiche = retenue
        action = (r.action if retenue is not None and retenue.id == r.id else "rattacher" if retenue is not None
                  else r.action if r.action.startswith("emettre") else "emettre")
    candidats = tuple(fiches[i] for i in dict.fromkeys(possibles) if i in fiches and i != (fiche.id if fiche else None))
    # PRIMP-D12 (C1b-2) : puis les fiches du clone de la V1, `v1:<id>`, sans épisode publié dans la V2.
    v1 = reprise_v1.proposer(cle(titre, reco.get("creator")), clone_courant(source_id), registre)
    candidats += tuple(Fiche(i, t, c, 0, {}) for i, t, c in v1)
    if carte.cause in ("fiches", "neuves"):  # la relecture tranche ; un cas ambigu simple n'est pas un refus
        return Proposition("ambigu" if carte.cause == "fiches" else "ambigu-neuves", fiche, candidats, r.depuis,
                           None, {}, None if carte.cause == "fiches" else refus)
    if carte.depuis is not None:  # la fiche neuve d'une carte traitée avant : elle en prendra le titre et le créateur
        return Proposition("nouvelle-voisine", fiche, candidats, carte.depuis, None,
                           {c: (reco.get(c), v) for c, v in carte.valeurs.items() if (reco.get(c) or None) != v}, refus)
    prendra = {} if refus else {c: v for c, v in carte.valeurs.items() if (reco.get(c) or None) != v}
    if retenue is None:  # une fiche neuve, ou un choix que la finalisation refuse
        return Proposition(action, fiche, candidats, r.depuis, None, {}, refus, prendra)
    # Une carte écartée n'aligne rien : pas d'écart à départager.
    return Proposition(action, fiche, candidats, r.depuis, retenue,
                       {} if reco.get("status") == "discarded" else ecarts(reco, retenue.doc), refus, prendra)


# --- Le choix de l'éditeur -------------------------------------------------------------

def poser_choix(source_id: str, reco: dict[str, Any], choix: str, titre: str = "carte",
                createur: str = "carte") -> dict[str, Any]:
    """Écrit sur une carte pas encore publiée le choix de l'éditeur : une fiche
    existante, ou « nouvelle », pour la clé que la carte porte ; et, pour un
    écart, la valeur retenue (`carte` ou `fiche`). `PROPOSITION` retire le
    choix, ou l'alignement en attente d'une carte publiée. `ValueError` pour une
    carte publiée, une fiche absente ou une valeur inconnue."""
    if choix == PROPOSITION:
        reco.pop(CHAMP, None)
        return reco
    if _mention(source_id, str(reco.get("id") or "")) is not None:
        raise ValueError("la carte est déjà publiée : son œuvre ne se choisit plus ici")
    if not choix:
        raise ValueError("choisis une fiche, ou « Nouvelle œuvre »")
    if choix.startswith(reprise_v1.PREFIXE):  # PRIMP-D12 (C1b-1) : une fiche de la V1, qui ne naîtra qu'à la finalisation
        reprise_v1.juger_a_la_relecture(source_id, choix, lambda: etat_registre(source_id)[:2], tuple(cle_de(reco)))
    elif choix not in (NOUVELLE, NOUVELLE_SEULE) and depot().lire_fiche(source_id, choix) is None:
        raise ValueError(f"la fiche {choix} n'existe pas")
    if titre not in VALEURS or createur not in VALEURS:
        raise ValueError("le titre et le créateur retenus valent « carte » ou « fiche »")
    reco[CHAMP] = {"oeuvre": choix, "titre": titre, "createur": createur, "pour": cle_de(reco)}
    return reco


# --- La finalisation -------------------------------------------------------------------

def resolveur_de(reco: Mapping[str, Any], resolver: Callable[..., str]) -> Callable[..., str]:
    """Le résolveur d'une carte : le registre, avec le choix de l'éditeur (R-ID-8) ;
    une carte écartée rejoint une fiche neuve sans lui apporter ses types."""
    choix = choix_de(reco)
    kw = {**({} if choix is None else {"choix": choix["oeuvre"]}),
          **({"ecartee": True} if reco.get("status") == "discarded" else {})}
    return resolver if not kw else lambda canonical, createur, types: resolver(canonical, createur, types, **kw)


def ordre(recos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Les cartes non écartées d'abord, et parmi elles les « nouvelle » : elles
    emportent les autres cartes de même clé ; une carte écartée, qui désigne
    souvent une autre œuvre, n'entraîne aucune carte validée. Une fiche de la V1 choisie (`v1:<id>`, C1b-1) emporte
    comme une « nouvelle »."""
    return sorted(recos, key=lambda r: (r.get("status") == "discarded", (o := str((choix_de(r) or {}).get("oeuvre")))
                                        != NOUVELLE and not o.startswith(reprise_v1.PREFIXE)))


def noter_reprise(reco: dict[str, Any], item_id: str, champs: Mapping[str, Any]) -> dict[str, Any]:
    """Note sur la carte, avant d'écrire, les valeurs que l'alignement de sa fiche
    va écrire, et celles qu'elle porte encore : si l'alignement échoue, le
    passage suivant réécrit les premières, sauf sur une carte corrigée depuis.
    `choisi` : faux quand l'éditeur n'a rien choisi (la relecture ne le lui prête pas) ;
    `champs` : ceux de l'écriture, les seuls qu'une reprise réécrit."""
    choix = choix_de(reco)
    pour = {"pour": reco[CHAMP]["pour"]} if choix is not None and "pour" in reco[CHAMP] else {}
    valeurs = {c: (None if v is ABSENT else v) for c, v in champs.items() if c in NOMS}
    reco[CHAMP] = {"oeuvre": item_id, **pour, "titre": (choix or {}).get("titre", "carte"),
                   "createur": (choix or {}).get("createur", "carte"), "valeurs": valeurs,
                   "avant": {c: net(reco.get(c)) for c in valeurs}, "champs": sorted(champs),
                   **({} if choix is not None and choix.get("choisi", True) else {"choisi": False})}
    return reco


def _types_finaux(champs: Mapping[str, Any], fiche: Mapping[str, Any]) -> Any:
    """Les types qu'aura la fiche : l'union des types (`champs_de_fiche`), sinon les siens."""
    return champs["types"].ajouts if "types" in champs else fiche.get("types") or ()


def _double(courant: tuple[Any, Mapping[str, Any]], item_id: str, champs: Mapping[str, Any],
            fiche: Mapping[str, Any], alignees: Sequence[tuple[str, Any, set[Any]]] = ()) -> str | None:
    """Une autre fiche vivante, fiches neuves de l'épisode comprises (`courant` :
    le registre et les types de la finalisation), ou une fiche déjà alignée dans
    l'épisode (`alignees` : identifiant, clé et types qu'elle aura), dont
    l'alignement ferait de celle-ci le double : même clé et un type commun, par le
    titre, le créateur ou les types qu'elle recevrait. Un double déjà là ne bloque rien."""
    registre, types = courant

    def autres(titre: Any, createur: Any, ses_types: Any) -> list[str]:
        r = registre.rattacher(str(titre or ""), None if createur is ABSENT else createur, ses_types or (), types)
        return [i for i in (r.id, *r.candidats) if i and i != item_id]

    avant = autres(fiche.get("title"), fiche.get("creator"), fiche.get("types"))
    titre, createur = champs.get("title", fiche.get("title")), champs.get("creator", fiche.get("creator"))
    ses_types = set(_types_finaux(champs, fiche))
    k = cle(titre, None if createur is ABSENT else createur)
    # Une fiche alignée plus tôt sur une autre clé garde l'ancienne comme autre nom (R-ID-4) : elle compte encore.
    apres = autres(titre, createur, ses_types) + [i for i, c, t in alignees if c == k and t & ses_types]
    nouveaux = [i for i in apres if i not in avant]
    return nouveaux[0] if nouveaux else None


def _motif_double(champs: Mapping[str, Any], autre: str, item_id: str, neuves: Mapping[str, str],
                  alignees: Sequence[tuple[str, Any, set[Any]]]) -> str:
    """Le refus d'un double, avec ce que la relecture peut y faire : une fiche neuve
    n'existe pas encore, elle ne se choisit pas (on rattache sa carte)."""
    valeur = "title" in champs or "creator" in champs
    if autre in neuves:
        de, conseil = f"de la fiche neuve {autre}, que crée la carte {neuves[autre]}", f"rattache-la à la fiche {item_id}"
    elif any(i == autre for i, _c, _t in alignees):
        de, conseil = f"de la fiche {autre}, alignée dans le même épisode", "choisis la même fiche pour ces cartes"
    else:
        de, conseil = f"de la fiche {autre}", "choisis-la à la relecture"
    if valeur:
        return f"le titre et le créateur retenus sont ceux {de} : {conseil}, ou retiens la valeur de la fiche"
    return f"les types ajoutés en feraient le double {de} : {conseil}"


def refus_de_neuve(courant: tuple[Any, Mapping[str, Any]], item_id: str, premiere: Mapping[str, Any],
                   types: tuple[Any, ...], neuves: Mapping[str, str]) -> str | None:
    """Une fiche neuve que rejoignent d'autres cartes de même clé prend l'union de
    leurs types : refusée si ces types en font le double d'une autre fiche
    (`premiere` : la fiche telle que la crée sa première carte)."""
    ajoute = any(ty not in (premiere.get("types") or ()) for ty in types)
    autre = _double(courant, item_id, {"types": Liste(types)}, premiere) if ajoute else None
    if autre is None:
        return None
    de = f"de la fiche neuve {autre}, que crée la carte {neuves[autre]}" if autre in neuves else f"de la fiche {autre}"
    return (f"la fiche neuve {item_id} réunit les types de ses cartes : les types ajoutés en feraient le double {de} : "
            "sépare les cartes qui n’en sont pas (« Nouvelle œuvre, distincte »)"
            + ("" if autre in neuves else ", ou choisis-la pour celles qui en sont"))


def preparer_ecarts(source_id: str, a_aligner: list[tuple[str, dict[str, Any]]],
                    simuler: Callable[[str, Mapping[str, Any]], Any], courant: tuple[Any, Mapping[str, Any]],
                    neuves: Mapping[str, str] | None = None,
                    ) -> tuple[list[tuple[str, list[str], dict[str, Any]]], list[tuple[str, list[str], str, dict[str, Any]]]]:
    """Avant toute écriture, fiche par fiche : les champs à écrire
    (`champs_de_fiche`, vides quand rien ne change : le choix s'efface quand
    même), avec les cartes qui les apportent, et l'écriture simulée en entier
    (`simuler`) ; et les refus, avec leur fiche, leurs cartes et les champs refusés (une valeur ou une fiche
    refusée, une fiche absente, un double, fiches déjà alignées de l'épisode
    comprises ; deux cartes qui retiennent deux titres ou deux créateurs
    différents). `neuves` : les fiches neuves de l'épisode et la carte qui crée
    chacune."""
    corpus = depot()
    neuves = neuves or {}
    par_fiche: dict[str, list[dict[str, Any]]] = {}
    for item_id, reco in a_aligner:
        par_fiche.setdefault(item_id, []).append(reco)
    prets: list[tuple[str, list[str], dict[str, Any]]] = []
    refus: list[tuple[str, list[str], str, dict[str, Any]]] = []
    alignees: list[tuple[str, Any, set[Any]]] = []  # les fiches déjà prêtes : clé et types qu'elles auront
    for item_id, cartes in sorted(par_fiche.items()):
        ids = [str(r["id"]) for r in cartes]
        fiche = corpus.lire_fiche(source_id, item_id) or {}
        # ISBN-MULTI A, revue, tour 1, R3 : les copies déjà rattachées reçoivent aussi l'écriture, leurs ISBN comptent.
        mentions = [m for m in _mentions(source_id) if m["itemId"] == item_id]  # la lecture de la requête, pas une deuxième
        existantes = [doc for rid, (_p, doc) in copies(corpus, source_id, item_id, mentions).items() if rid not in ids] if fiche else []
        champs, conflits = champs_de_fiche(fiche, cartes, existantes)
        refus.extend((item_id, ids, motif_de_conflit(item_id, c), {}) for c in conflits)
        if conflits:
            continue
        if fiche and not champs:
            prets.append((item_id, ids, {}))
            continue
        try:
            simuler(item_id, champs)
            if (autre := _double(courant, item_id, champs, fiche, alignees)) is not None:
                raise ValueError(_motif_double(champs, autre, item_id, neuves, alignees))
        except (ValueError, LookupError) as exc:
            reprise = any("valeurs" in (choix_de(r) or {}) for r in cartes)
            refus.append((item_id, ids, f"l'alignement de la fiche {item_id} est refusé : {exc}" + (
                " ; alignement repris d'une finalisation interrompue : la relecture permet de l'abandonner"
                if reprise else ""), champs))
            continue
        prets.append((item_id, ids, champs))
        createur = champs.get("creator", fiche.get("creator"))
        alignees.append((item_id, cle(champs.get("title", fiche.get("title")), None if createur is ABSENT else createur),
                         set(_types_finaux(champs, fiche))))
    return prets, refus


__all__ = [
    "CHAMP",
    "NOUVELLE",
    "NOUVELLE_SEULE",
    "PROPOSITION",
    "VARIABLE",
    "ABlanc",
    "Carte",
    "Fiche",
    "Proposition",
    "actif",
    "attente",
    "champs_de_fiche",
    "choix_de",
    "depot",
    "ecarts",
    "exiger_registre",
    "noter_reprise",
    "ordre",
    "poser_choix",
    "preparer_ecarts",
    "proposer",
    "refus_de_neuve",
    "resolveur_de",
    "retenus",
    "sans_reprise",
    "une_requete",
]
