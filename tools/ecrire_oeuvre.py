"""
ecrire_oeuvre.py — écrire l'œuvre : la fiche d'abord, ses cartes ensuite.

LE DÉFAUT
---------
Le titre, le créateur, les types, l'année, les identifiants et les liens posés
à la main d'une œuvre vivent deux fois : sur sa fiche (`items/`), qui en est
propriétaire, et sur chacune de ses cartes (`recos/`), ses miroirs, que lit la
relecture. La relecture n'écrivait que la carte, et la finalisation ne réécrit
jamais une fiche existante : une correction faite sur une carte déjà publiée
n'atteignait pas la fiche, ni les autres cartes de l'œuvre.

LA COMMANDE (`02` § 8, O2 A, PR-MC-outils-2)
---------------------------------------------
Elle applique des CHANGEMENTS, pas des valeurs : la fiche réunit ce que toutes
ses cartes lui ont apporté (les types par union, `02` § 2.1 ; les diffuseurs),
et une carte corrigée n'en connaît qu'une part. Un titre, un créateur, une
année, un identifiant ou une surcharge se remplacent ; pour les types et les
listes de liens, ce qui entre et ce qui sort, l'adresse servant de clé aux
liens. L'ordre seul n'est pas un changement.
Exception, `links` de la fiche (C6, plan 2c, 12/11 ; 2c-3b, 14/11) : un champ
de la fiche seule, écrit en valeur par la réunion des liens de la finalisation,
calculée sous le verrou ; jamais recopié sur les cartes, jamais photographié
par « ↩ Annuler » (`ecrire_oeuvre_annuler.py`), contrôlé par le schéma (D21).
Chaque lien gardé y garde l'`etat` et le `verifieLe` de la fiche, reportés dans le
contexte de l'œuvre (`liens_avec_l_etat`) ; un lien neuf n'en a pas, sauf une
adresse réécrite en forme fixe, `non-verifie` (N2-1) (E7, PRIMP-D6, plan PR-IMPORT,
A5b, 24/11/2026).

  1. lire la fiche et les cartes de l'œuvre (celles de ses mentions) ;
  2. appliquer les changements dans la forme de chaque copie : `tmdb` est un
     nombre sur la fiche et du texte sur la carte, un diffuseur a un `name`
     sur la fiche et un `label` sur la carte ;
  3. écrire la fiche, puis les cartes, chacune atomiquement.

Tout est lu et contrôlé avant la première écriture ; une écriture qui échoue
après une autre lève `CorrectionPartielle`, et rejouer la correction suffit.
Un titre remplacé, sur la fiche ou sur une carte, devient un autre nom de
l'œuvre (R-ID-4). Le verrou est exigé, comme pour `requalifier_mention`.

LE DÉPÔT (O2-1)
---------------
La commande lit et écrit par un `Depot` (`depot_oeuvres.py`) : le corpus JSON
de `reco-v2`, puis les données de travail de venus avec PR-IMPORT.

LA VARIABLE
-----------
`RECO_OEUVRE_RELECTURE=1` met la relecture sur la commande ; elle est lue à
chaque appel. Absente ou `0`, la relecture fait exactement ce qu'elle faisait.
"""

from __future__ import annotations

import copy
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import common
from date_sortie import DateSortieInvalide, analyser_date_sortie
from depot_oeuvres import Depot, DepotJson
from domain.item import ItemType
from isbn_accord import controler_isbns, suivre_isbn
from repository.serialization.item_codec import item_from_dict
from requalifier_mention import ABSENT, exiger_verrou, lire_mention

VARIABLE = "RECO_OEUVRE_RELECTURE"
#: Les champs d'œuvre que la relecture corrige, communs à la fiche et à la carte.
#: `releaseDate` : la date de sortie annoncée, par le chemin de l'année (R4 B, 27/11 ; « Q1 A », 7/12 :
#: même sur une carte déjà en ligne, la date passe par l'œuvre).
CHAMPS: tuple[str, ...] = ("title", "creator", "types", "year", "releaseDate", "externalIds",
                           "customLinks", "watchProviders", "linkOverrides")
#: C6 : les champs de la fiche seule, écrits en valeur, jamais sur les cartes.
CHAMPS_FICHE_SEULE: tuple[str, ...] = ("links",)
_PAR_CLE = ("externalIds", "linkOverrides")
_LISTES = ("customLinks", "watchProviders")
_TYPES = frozenset(t.value for t in ItemType)
_TMDB = re.compile(r"[1-9][0-9]*")
_OPERATION = "Écriture de l’œuvre"


def actif(environ: Mapping[str, str] | None = None) -> bool:
    """La relecture écrit l'œuvre si `RECO_OEUVRE_RELECTURE` vaut `1`."""
    return (os.environ if environ is None else environ).get(VARIABLE) == "1"


class CorrectionPartielle(OSError):
    """Une écriture a échoué après une autre : rejouer la correction suffit."""


@dataclass(frozen=True)
class Liste:
    """Un changement de types ou de liens : ce qui entre (ou change, pour un lien
    d'adresse connue), ce qui sort (des types, ou des adresses), et les attributs
    qu'un lien d'adresse connue a perdus (un logo vidé), par adresse."""
    ajouts: tuple[Any, ...] = ()
    retraits: tuple[str, ...] = ()
    effaces: tuple[tuple[str, tuple[str, ...]], ...] = field(default=())


# --- Les changements d'une carte corrigée ------------------------------------------

def _vide(v: Any) -> bool:
    return v is None or v is ABSENT or v in ("", [], {})


def _par_adresse(liste: Any) -> dict[str, dict[str, Any]]:
    """Les liens par adresse, dans l'ordre de la liste ; la première occurrence l'emporte."""
    out: dict[str, dict[str, Any]] = {}
    for x in liste or []:
        if isinstance(x, dict) and isinstance(x.get("url"), str):
            out.setdefault(x["url"], x)
    return out


def champs_corriges(disque: Mapping[str, Any], form: Mapping[str, Any]) -> dict[str, Any]:
    """Les changements d'œuvre entre la carte sur disque et la carte corrigée.

    Un identifiant ou une surcharge compte à part (`externalIds.<clé>`,
    `linkOverrides.<libellé>`) ; les types et les listes de liens donnent une
    `Liste`, l'ordre seul n'étant pas un changement."""
    out: dict[str, Any] = {}
    for champ in CHAMPS:
        avant, apres = disque.get(champ), form.get(champ)
        if champ in _PAR_CLE:
            avant, apres = avant or {}, apres or {}
            for cle in sorted(set(avant) | set(apres)):
                if avant.get(cle) != apres.get(cle):
                    out[f"{champ}.{cle}"] = ABSENT if _vide(apres.get(cle)) else apres[cle]
        elif champ == "types":
            avant, apres = list(avant or []), list(apres or [])
            liste = Liste(tuple(t for t in apres if t not in avant), tuple(t for t in avant if t not in apres))
            if liste.ajouts or liste.retraits:
                out[champ] = liste
        elif champ in _LISTES:
            a, b = _par_adresse(avant), _par_adresse(apres)
            effaces = tuple((u, tuple(sorted(set(a[u]) - set(b[u])))) for u in b if u in a and set(a[u]) - set(b[u]))
            liste = Liste(tuple(b[u] for u in b if a.get(u) != b[u]), tuple(u for u in a if u not in b), effaces)
            if liste.ajouts or liste.retraits:
                out[champ] = liste
        elif avant != apres:
            out[champ] = ABSENT if _vide(apres) else apres
    return out


def annee_qui_suit_la_date(annee: int | None, ancienne: Any, nouvelle: str) -> int | None:
    """L'année de la `nouvelle` date de sortie, si `annee` manque ou venait de l'`ancienne` ; None sinon :
    une autre année ne se touche jamais (R4 B, 27/11 ; tour 1 de revue, PR #227 de la V1)."""
    avant = int(ancienne[:4]) if isinstance(ancienne, str) and ancienne[:4].isdigit() else None
    return int(nouvelle[:4]) if annee in (None, avant) else None


def _suivre_tmdb(doc: dict[str, Any], champs: Mapping[str, Any]) -> None:
    """Un `tmdb` changé ou retiré sur cette copie emporte son `tmdbType` et sa page
    TMDB de l'ancien numéro : ils désigneraient une autre œuvre. Chaque copie selon
    ce qu'elle porte (une fiche peut avoir un `tmdb` que sa carte n'a pas)."""
    if "externalIds.tmdb" not in champs:
        return
    ids = doc.get("externalIds") or {}
    ancien, nouveau = ids.get("tmdb"), champs["externalIds.tmdb"]
    if ancien is None or (nouveau is not ABSENT and str(ancien) == str(nouveau)):
        return
    if "externalIds.tmdbType" not in champs:
        _appliquer(doc, "externalIds.tmdbType", ABSENT, fiche=False)
    page = ids.get("watchPage") or ""
    if "externalIds.watchPage" not in champs and re.search(rf"themoviedb\.org/(?:movie|tv)/{re.escape(str(ancien))}(?:\D|$)", page):
        _appliquer(doc, "externalIds.watchPage", ABSENT, fiche=False)


def _suivre_isbn(doc: dict[str, Any], champs: Mapping[str, Any]) -> None:
    """Un `isbn` changé ou retiré emporte son `isbns` (`isbn_accord.suivre_isbn`), sauf si ce changement l'écrit (« ISBN-MULTI A », 14/12/2026)."""
    ids = doc.get("externalIds") or {}
    nouveau = champs.get("externalIds.isbn", ids.get("isbn"))
    nouveau = None if nouveau is ABSENT else nouveau
    if ids.get("isbns") and "externalIds.isbns" not in champs and nouveau != ids.get("isbn"):
        suivi = suivre_isbn(ids["isbns"], nouveau)
        _appliquer(doc, "externalIds.isbns", ABSENT if suivi is None else suivi, fiche=False)


# --- Contrôler, puis appliquer ------------------------------------------------------

def _lien(champ: str, x: Any) -> dict[str, Any]:
    if not isinstance(x, Mapping) or not all(isinstance(x.get(k), str) and x.get(k) for k in ("label", "url")):
        quoi = "diffuseur" if champ == "watchProviders" else "lien personnel"
        raise ValueError(f"{quoi} sans libellé ou sans adresse : {x!r}")
    return dict(x)


def _controler(champ: str, v: Any) -> Any:
    """Un changement contrôlé, dans la forme de la carte ; `ValueError` sinon."""
    if champ in ("types", *_LISTES):
        if not isinstance(v, Liste):
            raise ValueError(f"{champ} : un changement de liste est attendu")
        if champ == "types":
            inconnus = [t for t in v.ajouts if t not in _TYPES]
            if inconnus:
                raise ValueError(f"type inconnu : {', '.join(map(str, inconnus))}")
            return v
        return Liste(tuple(_lien(champ, x) for x in v.ajouts), tuple(v.retraits), tuple(v.effaces))
    if champ in CHAMPS_FICHE_SEULE and v is not ABSENT:
        # Les règles des liens ne se chargent que pour ce champ (O2-7).
        from liens_oeuvre import controler_liens_de_fiche
        return controler_liens_de_fiche(v)
    if v is ABSENT:
        if champ == "title":
            raise ValueError("title : ce champ ne se retire pas")
        return v
    if champ == "title":
        if not isinstance(v, str) or not v.strip():
            raise ValueError("titre vide")
    elif champ == "creator":
        if not isinstance(v, str):
            raise ValueError(f"créateur invalide : {v!r}")
    elif champ == "year":
        if isinstance(v, bool) or not isinstance(v, int) or not 1800 <= v <= 2100:
            raise ValueError(f"année hors bornes : {v!r}")
    elif champ == "releaseDate":  # format et jour réel ; l'horizon de 3 ans est celui de la saisie (review_edit_sortie)
        try:
            analyser_date_sortie(v)
        except DateSortieInvalide as exc:
            raise ValueError(f"date de sortie refusée : {exc}") from exc
    elif champ.startswith(("externalIds.", "linkOverrides.")):
        cle = champ.split(".", 1)[1]
        if not isinstance(v, str) or (champ == "externalIds.tmdb" and not _TMDB.fullmatch(v)):
            quoi = "surcharge" if champ.startswith("linkOverrides.") else cle
            raise ValueError(f"{quoi} invalide : {v!r}")
        if champ == "externalIds.isbns":
            controler_isbns(v)  # F17, avant la première écriture (« ISBN-MULTI A »)
    else:
        raise ValueError(f"champ hors de l’œuvre : {champ}")
    return v


def _forme(champ: str, v: Any, fiche: bool) -> Any:
    """Une valeur de carte dans la forme de la copie visée."""
    if fiche and champ == "externalIds.tmdb" and v is not ABSENT:
        return int(v)
    if fiche and champ == "watchProviders":
        return {("name" if k == "label" else k): x for k, x in v.items()}
    return copy.deepcopy(v)


def _appliquer(doc: dict[str, Any], champ: str, v: Any, fiche: bool) -> None:
    """Applique un changement contrôlé à une copie (`fiche` : la forme de la fiche)."""
    if isinstance(v, Liste):
        cle = None if champ == "types" else "url"
        actuel = [x for x in doc.get(champ) or [] if (x if cle is None else x.get(cle)) not in v.retraits]
        for ajout in v.ajouts:
            entree = ajout if cle is None else _forme(champ, ajout, fiche)
            place = next((i for i, x in enumerate(actuel)
                          if (x == entree if cle is None else x.get(cle) == entree[cle])), None)
            if place is None:
                actuel.append(entree)
            elif cle is not None:
                # L'entrée de la copie garde ses attributs propres (l'éthique d'un
                # diffuseur), sauf ceux que la carte corrigée a perdus.
                perdus = dict(v.effaces).get(entree["url"], ())
                actuel[place] = {k: x for k, x in {**actuel[place], **entree}.items() if k not in perdus}
        if actuel:
            doc[champ] = actuel
        else:
            doc.pop(champ, None)
    elif "." in champ:
        racine, cle = champ.split(".", 1)
        sous = dict(doc.get(racine) or {})
        if v is ABSENT:
            sous.pop(cle, None)
        else:
            sous[cle] = _forme(champ, v, fiche)
        if sous:
            doc[racine] = sous
        else:
            doc.pop(racine, None)
    elif v is ABSENT:
        doc.pop(champ, None)
    else:
        doc[champ] = copy.deepcopy(v)


# --- La commande ----------------------------------------------------------------------

@dataclass(frozen=True)
class Ecriture:
    item_id: str
    champs: tuple[str, ...]
    fiche_ecrite: bool
    #: Les chemins des cartes réécrites.
    cartes_ecrites: tuple[str, ...]
    #: L'instantané d'après (`instantane_de_carte`), calculé en mémoire, pour « ↩ Annuler ».
    apres: dict[str, Any] | None = None


def ecrire_oeuvre(item_id: str, champs: Mapping[str, Any], *, source_id: str, sauf: Path | None = None,
                  depot: Depot | None = None, simuler: bool = False) -> Ecriture:
    """Applique `champs` (des changements de carte, voir `champs_corriges`) à la
    fiche `item_id`, puis aux cartes de l'œuvre, sauf celle de chemin `sauf`, que
    l'appelant écrit lui-même (la relecture, avec ses autres corrections).
    `simuler` : tout lire et tout contrôler, sans verrou ni écriture (un appelant
    qui doit tout vérifier avant sa première écriture, comme la finalisation)."""
    depot = depot or DepotJson()
    controles = {c: _controler(c, v) for c, v in champs.items()}
    if not simuler:
        exiger_verrou(_OPERATION)

    # 1. Lire la fiche et les cartes.
    fiche_avant = depot.lire_fiche(source_id, item_id)
    if fiche_avant is None:
        raise LookupError(f"fiche {item_id} absente : rien n'a été écrit")
    cartes = copies(depot, source_id, item_id)
    if controles.get("links", ABSENT) is not ABSENT:  # E7 : `etat` et `verifieLe` de la fiche se gardent
        from liens_oeuvre import liens_avec_l_etat
        controles["links"] = liens_avec_l_etat(item_id, fiche_avant, controles["links"], depot.mentions(source_id),
                                               {rid: doc for rid, (_p, doc) in cartes.items()})

    # 2. Appliquer, et contrôler la fiche obtenue avant toute écriture.
    fiche = copy.deepcopy(fiche_avant)
    _suivre_tmdb(fiche, controles)
    _suivre_isbn(fiche, controles)
    for champ, v in controles.items():
        _appliquer(fiche, champ, v, fiche=True)
    if not fiche.get("types"):
        raise ValueError("au moins un type est attendu")
    titre = controles.get("title")
    if isinstance(titre, str):
        # R-ID-4 : chaque titre remplacé, de la fiche ou d'une carte, reste un autre nom.
        remplaces = [fiche_avant.get("title"), *(r.get("title") for _, r in cartes.values())]
        noms = [n for n in fiche.get("aliases") or [] if n != titre]
        noms += [t for t in dict.fromkeys(remplaces) if isinstance(t, str) and t and t != titre and t not in noms]
        if noms:
            fiche["aliases"] = noms
    try:
        item_from_dict(fiche)
    except (ValueError, TypeError, KeyError) as exc:
        raise ValueError(f"fiche {item_id} refusée : {exc}") from exc
    a_ecrire: list[tuple[Path, dict[str, Any]]] = []
    instantane = {"source": source_id, "id": item_id,
                  "fiche": {c: fiche[c] for c in _CHAMPS_FICHE if c in fiche}, "cartes": {}}
    for rid, (p, avant) in cartes.items():
        apres = copy.deepcopy(avant)
        _suivre_tmdb(apres, controles)
        _suivre_isbn(apres, controles)
        for champ, v in controles.items():
            if champ not in CHAMPS_FICHE_SEULE:
                _appliquer(apres, champ, v, fiche=False)
        if avant.get("types") and not apres.get("types"):
            raise ValueError(f"la carte {rid} n'aurait plus aucun type : rien n'a été écrit")
        instantane["cartes"][rid] = {c: apres[c] for c in CHAMPS if c in apres}
        if apres != avant and not (sauf is not None and p.resolve() == sauf.resolve()):
            a_ecrire.append((p, apres))

    if simuler:
        return Ecriture(item_id, tuple(sorted(controles)), fiche != fiche_avant,
                        tuple(str(p) for p, _ in a_ecrire), instantane)
    # 3. La fiche, puis les cartes : une panne entre deux écritures se rejoue.
    fiche_ecrite = fiche != fiche_avant and depot.ecrire_fiche(source_id, item_id, fiche)
    ecrites: list[str] = []
    for p, doc in a_ecrire:  # chacune a changé : son écriture compte
        try:
            depot.ecrire_carte(p, doc)
            ecrites.append(str(p))
        except OSError as exc:
            if fiche_ecrite or ecrites:
                raise CorrectionPartielle(f"carte {p.name} non écrite : {exc}") from exc
            raise
    return Ecriture(item_id, tuple(sorted(controles)), bool(fiche_ecrite), tuple(ecrites), instantane)


def copies(depot: Depot, source_id: str, item_id: str, mentions: list[dict[str, Any]] | None = None) -> dict[str, tuple[Path, dict[str, Any]]]:
    """Les cartes qui recopient l'œuvre : celles de ses mentions, sauf les écartées
    (d'après la carte, que la relecture décide), qui désignent souvent une autre
    œuvre et ne s'alignent pas (lot 4, 8/11)."""
    cartes = depot.cartes(source_id, [m["id"] for m in (depot.mentions_de(source_id, item_id) if mentions is None else mentions)])
    return {rid: (p, doc) for rid, (p, doc) in cartes.items() if doc.get("status") != "discarded"}


def aligner_sur_fiche(source_id: str, reco: dict[str, Any], depot: Depot | None = None) -> None:
    """Une carte publiée revalidée redevient une copie de sa fiche (`02` § 8) : titre, créateur, types et
    année exactement, identifiants de la fiche avec la règle de `tmdb` ; « ↩ Annuler » lui rend les siens."""
    item_id = oeuvre_de(source_id, str(reco.get("id") or ""))
    fiche = (depot or DepotJson()).lire_fiche(source_id, item_id) if item_id else None
    if fiche is None:
        return
    for c in ("title", "creator", "types", "year", "releaseDate"):
        reco.update({c: copy.deepcopy(fiche[c])}) if c in fiche else reco.pop(c, None)
    ids_f = fiche["externalIds"] if isinstance(fiche.get("externalIds"), dict) else {}
    if "tmdb" in ids_f:  # un autre numéro : ni le type ni la page TMDB de l'ancien
        _suivre_tmdb(reco, {"externalIds.tmdb": str(ids_f["tmdb"])})
    _suivre_isbn(reco, {"externalIds.isbn": str(ids_f["isbn"])} if "isbn" in ids_f else {})  # `isbns` suit ; celui de la fiche l'emporte plus bas
    ids = dict(reco["externalIds"]) if isinstance(reco.get("externalIds"), dict) else {}
    ids.update({k: str(v) if k == "tmdb" else v for k, v in ids_f.items()})
    if ids:
        reco["externalIds"] = ids


def _et_la_carte(depot: Depot, source_id: str, item_id: str, reco_id: str) -> dict[str, tuple[Path, dict[str, Any]]]:
    """Les copies de l'œuvre, et la carte `reco_id`, quel que soit son statut, en une lecture."""
    ids = [m["id"] for m in depot.mentions_de(source_id, item_id)]
    return {rid: (p, doc) for rid, (p, doc) in depot.cartes(source_id, [*ids, reco_id]).items()
            if rid == reco_id or doc.get("status") != "discarded"}


def oeuvre_de(source_id: str, reco_id: str) -> str | None:
    """L'œuvre d'une carte publiée ; None pour un brouillon (pas de mention)."""
    mention = lire_mention(source_id, reco_id)
    if mention is None:
        return None
    item_id = mention.get("itemId")
    if not isinstance(item_id, str) or not item_id:
        raise ValueError(f"mention {reco_id} sans œuvre : rien n'a été écrit")
    return item_id


def ecrire_carte(chemin_reco: Path, reco: dict[str, Any], *, source_id: str,
                 depot: Depot | None = None, ecartee: bool | None = None) -> Ecriture | None:
    """Une carte corrigée à la relecture : si elle est publiée, ses changements
    d'œuvre vont sur sa fiche et sur ses autres cartes. La carte elle-même reste
    à l'appelant ; elle reçoit ici les retraits que la commande y ajoute
    (`tmdbType` et la page TMDB d'un `tmdb` changé). Un brouillon attend la
    finalisation : None ; une carte écartée aussi, qui n'est pas une copie de l'œuvre.
    `ecartee` : ce que décide l'envoi qui porte la correction (« Corriger » avec une
    décision, « Consolider »), appliquée après elle ; None : d'après la carte."""
    disque = common.read_json(chemin_reco) if chemin_reco.exists() else {}
    champs = champs_corriges(disque, reco)
    if not champs:
        return None
    ecartee = reco.get("status") == "discarded" if ecartee is None else ecartee
    # Une carte écartée n'écrit pas l'œuvre : sa mention n'a pas à se lire, il suffit
    # qu'elle existe (un brouillon garde ses valeurs jusqu'à la finalisation).
    item_id = None if ecartee else oeuvre_de(source_id, str(reco.get("id") or ""))
    if item_id is None and not (ecartee and (depot or DepotJson()).a_mention(source_id, str(reco.get("id")))):
        return None
    ecriture = None if item_id is None else ecrire_oeuvre(item_id, champs, source_id=source_id, sauf=chemin_reco,
                                                          depot=depot)
    # La carte corrigée suit la même règle de `tmdb`, d'après ce qu'elle portait sur disque, écartée comprise.
    suivie = copy.deepcopy(disque)
    _suivre_tmdb(suivie, champs)
    _suivre_isbn(suivie, champs)  # `isbns` suit aussi : retiré, ou l'`isbn` passé en tête (« ISBN-MULTI A », 14/12/2026)
    for cle in ("tmdbType", "watchPage", "isbns"):
        if (apres := (suivie.get("externalIds") or {}).get(cle)) != (disque.get("externalIds") or {}).get(cle):
            _appliquer(reco, f"externalIds.{cle}", ABSENT if apres is None else apres, fiche=False)
    if ecriture is not None:
        ecriture.apres["cartes"][str(reco.get("id"))] = {c: reco[c] for c in CHAMPS if c in reco}  # type: ignore[index]
    return ecriture


@dataclass(frozen=True)
class Impact:
    item_id: str
    cartes: int
    episodes: int


def impact(source_id: str, reco_id: str, depot: Depot | None = None) -> Impact | None:
    """Ce qu'une correction d'œuvre change, pour le formulaire : la fiche, ses
    cartes et leurs épisodes, la carte corrigée comprise (écartée, elle ne
    s'écrit que validée dans le même envoi). None pour un brouillon, qui n'a pas
    de fiche."""
    depot = depot or DepotJson()
    item_id = oeuvre_de(source_id, reco_id)
    if item_id is None:
        return None
    mentions = depot.mentions_de(source_id, item_id)
    cartes = _et_la_carte(depot, source_id, item_id, reco_id)
    episodes = {m["episodeGuid"] for m in mentions if m["id"] in cartes and m["episodeGuid"]}
    return Impact(item_id, len(cartes), len(episodes))


# --- « ↩ Annuler » ------------------------------------------------------------------

_CHAMPS_FICHE = (*CHAMPS, "aliases")


def instantane_de_carte(source_id: str, reco_id: str, depot: Depot | None = None) -> dict[str, Any] | None:
    """Les champs d'œuvre de la fiche d'une carte publiée et de ses cartes ; None
    pour un brouillon ou sans fiche. Seulement ces champs : le reste a pu
    changer entre la correction et l'annulation. La carte elle-même en est,
    écartée ou non : une décision envoyée avec la correction change son statut
    (douzième revue de 2b)."""
    depot = depot or DepotJson()
    item_id = oeuvre_de(source_id, reco_id)
    fiche = depot.lire_fiche(source_id, item_id) if item_id is not None else None
    if fiche is None:
        return None
    cartes = {rid: {c: r[c] for c in CHAMPS if c in r}
              for rid, (_, r) in _et_la_carte(depot, source_id, item_id, reco_id).items()}
    return {"source": source_id, "id": item_id,
            "fiche": {c: fiche[c] for c in _CHAMPS_FICHE if c in fiche}, "cartes": cartes}


__all__ = [
    "CHAMPS", "CHAMPS_FICHE_SEULE", "VARIABLE", "CorrectionPartielle", "Depot", "DepotJson", "Ecriture", "Impact", "Liste", "actif",
    "aligner_sur_fiche", "annee_qui_suit_la_date", "carte_a_retablir", "champs_corriges", "copies", "ecrire_carte", "ecrire_oeuvre",
    "impact", "instantane_de_carte", "oeuvre_de", "retablir_oeuvre",
]

# « ↩ Annuler » vit dans son module (I3, 2c-3b) ; réexporté pour ses appelants (`review_undo.py`, les tests).
from ecrire_oeuvre_annuler import carte_a_retablir, retablir_oeuvre
