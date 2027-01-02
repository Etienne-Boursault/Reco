"""
liens_brouillon.py — les règles des liens sur le brouillon, pour `chercher-liens` et la purge.

CE QUE LE MODULE PORTE (O2-5 A, 11/11 ; plan 2c-2, § 7.1 et § 7.2, 13/11 ; `02` § 8)
-------------------------------------------------------------------------------------
Avec `RECO_LIENS_REGLES=1`, `chercher-liens` n'applique les règles qu'aux liens
trouvés par les passes, carte par carte (`fusionner_selon_regles`) :
- R-L6 : le libellé de la liste validée, puis la nature lue dans l'adresse
  brute (P17) ; un libellé hors de la liste est gardé et signalé ;
- R-L5 : la forme fixe, si elle garde plateforme et clé (P1,
  `liens_fusion.forme_fixe_gardee`) ; l'adresse réécrite est notée
  `non-verifie` dans le journal des adresses ;
- § 4.5 et § 4.7 : un lien trouvé n'entre pas si une adresse équivalente, de
  même région, est sur la carte, y était au début de l'étape, ou a été rejetée
  (C2, P2, sous sa forme brute comme sous sa forme écrite) ;
- R-L1 : deux directs non équivalents d'une plateforme entrent tous les deux ;
- R-L2 : une recherche trouvée n'entre pas devant un direct (P5) ; un direct
  qui entre fait sortir chaque recherche de sa plateforme qui était sur la
  carte au début de l'étape, même à côté d'un autre direct (P6), et le retrait
  est journalisé ; une recherche ajoutée pendant l'étape, ou au libellé
  illisible, reste et se signale.
Un lien déjà sur la carte garde la version du réel ; l'ordre suit la copie des
passes, puis viennent les ajouts du réel (étape 10). `linksRejected` n'est
jamais écrit. Les identifiants absents et la liste « où regarder » sont
complétés comme sans la variable ; une trace `enrichedAt` seule n'écrit rien (D9).

Le contexte d'une carte (`contexte_de_carte`, étape 4) ne vient jamais d'un
lien rejeté (P3) : la poignée se lit sur les seuls liens `youtube.com/@…`, ce
qui neutralise l'écart de D6 (une poignée lue dans une requête par
`poignee_des_liens`, partagée avec le TS).

LA RÈGLE C
----------
`lire_carte` est la seule définition d'une carte illisible ; `champs_illisibles`
celle d'un champ de liens mal formé ; `lire_entrees` la seule lecture d'une
liste de liens. Ce qui ne se lit pas n'est jamais écrit à la place de la
carte : il est gardé tel quel ou écarté, et toujours signalé (`Bilan`).

Les relectures du réel passent par `liens_brouillon._relire`, appelé par le
module, pour que les tests de D2 le doublent. Le module n'appelle ni la forme
canonique de `liens_regles` (écarts 13 à 15 de 2c-1) ni la réunion
`fusionnerLiens` (2c-3).
"""
from __future__ import annotations

import copy
import json
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, fields
from pathlib import Path
from typing import Any, NamedTuple

import liens_fusion as lf
import liens_regles as lr
from common import log, write_json_if_changed
from ids_suivent_liens import ids_sans_lien, ids_sans_lien_retire
from meme_oeuvre import ids_de_la_copie

REJETES = "linksRejected"
# `types` : lu par la relance des sorties annoncées (`type_servi`), qui itère dessus (R4b, revue, dernier tour)
_CHAMPS = (("links", list), ("externalIds", dict), ("enrichedAt", dict), ("types", list))
_PLAFOND = 5


# --- La lecture (règle C) --------------------------------------------------------------------

class Lecture(NamedTuple):
    """`absente`, `illisible` (avec son motif) ou `lue` (le texte et le document)."""

    etat: str
    motif: str = ""
    texte: str = ""
    doc: dict[str, Any] | None = None


def lire_carte(path: Path) -> Lecture:
    """Lit une carte : la seule définition d'« illisible » (plan 2c-2, § 7.1)."""
    try:
        texte = path.read_bytes().decode("utf-8")
    except FileNotFoundError:
        return Lecture("absente")
    except OSError as exc:
        return Lecture("illisible", f"lecture impossible : {exc}")
    except UnicodeDecodeError:
        return Lecture("illisible", "UTF-8 invalide")
    try:
        doc = json.loads(texte)
    except ValueError:
        return Lecture("illisible", "JSON invalide")
    if not isinstance(doc, dict):
        return Lecture("illisible", "pas un objet")
    if not isinstance(doc.get("id"), str) or doc["id"] == "":
        return Lecture("illisible", "id absent ou qui n'est pas un texte")
    return Lecture("lue", "", texte, doc)


#: Les relectures du réel (D2), appelées par le module pour que les tests les doublent.
_relire = lire_carte


def champs_illisibles(doc: dict[str, Any]) -> list[str]:
    """Les champs de liens présents, non nuls et mal formés (règle C)."""
    return [nom for nom, forme in _CHAMPS if doc.get(nom) is not None and not isinstance(doc[nom], forme)]


def motif_champs(champs: list[str]) -> str:
    return ", ".join(f"`{c}`" for c in champs)


def sans_entrees_sans_cle(doc: dict[str, Any]) -> tuple[dict[str, Any], int]:
    """Le document sans ses entrées de liens sans clé (règle C, revue 4 de 2c-2b), et leur nombre."""
    entrees = lire_entrees(doc.get("links"), {})
    return {**doc, "links": [e.brut for e in entrees if e.cle is not None]}, sum(e.cle is None for e in entrees)


class Entree(NamedTuple):
    """Une entrée brute d'une liste de liens, son lien lisible (`lire_lien`) et sa clé (adresse, région)."""

    brut: Any
    lien: dict[str, Any] | None
    cle: tuple[str, str] | None


def lire_entrees(valeur: object, ctx: dict[str, Any]) -> list[Entree]:
    """La seule lecture d'une liste de liens ; une valeur qui n'est pas une liste n'en a aucune."""
    if not isinstance(valeur, list):
        return []
    out = []
    for brut in valeur:
        cle = None
        if isinstance(brut, dict) and isinstance(brut.get("url"), str) and brut["url"] != "":
            region = brut.get("region")
            cle = (lf.cle_sure(brut["url"], ctx), region if isinstance(region, str) else "")
        out.append(Entree(brut, lf.lire_lien(brut).lien, cle))
    return out


# --- Le contexte (étape 4) -------------------------------------------------------------------

class Contexte(NamedTuple):
    ctx: dict[str, Any]
    rejets: frozenset[str]
    ignores: int


def _identifiant(reel: dict[str, Any], copie: dict[str, Any]) -> str | None:
    """Celui du réel s'il y est, sans repli s'il n'est pas du texte ; sinon celui posé par une passe."""
    ext = reel.get("externalIds")
    if isinstance(ext, dict) and "youtubeChannelId" in ext:
        v = ext["youtubeChannelId"]
    else:
        ext = copie.get("externalIds")
        v = ext.get("youtubeChannelId") if isinstance(ext, dict) else None
    return v if isinstance(v, str) else None


def _lien_arobase(url: str) -> bool:
    """Un lien de `youtube.com` dont le chemin commence par `/@` (D6)."""
    a = lr.adresse_lisible(url)
    return a is not None and lr.plateforme(url) == "youtube.com" and a.chemin.startswith("/@")


def contexte_de_carte(reel: dict[str, Any], copie: dict[str, Any], instantane: dict[str, Any]) -> Contexte:
    """Le contexte d'une carte : son `youtubeChannelId` et la seule `@poignée` de ses liens non rejetés (P3)."""
    ctx0: dict[str, Any] = {"youtubeChannelId": _identifiant(reel, copie)}
    rejets0, ignores = lf.rejets_de(reel.get(REJETES), ctx0)
    depart = {e.cle for e in lire_entrees(instantane.get("links"), ctx0)}

    def arobases(entrees: list[Entree], hors_depart: bool) -> list[dict[str, Any]]:
        return [e.brut for e in entrees if e.cle is not None and _lien_arobase(e.brut["url"])
                and e.cle[0] not in rejets0 and not (hors_depart and e.cle in depart)]

    trouves = arobases(lire_entrees(reel.get("links"), ctx0), False) + arobases(
        lire_entrees(copie.get("links"), ctx0), True)
    ctx = {"poignee": lr.poignee_des_liens([trouves]), **ctx0}
    return Contexte(ctx, lf.rejets_de(reel.get(REJETES), ctx)[0], ignores)


def rejet_de_carte(doc: dict[str, Any]) -> Callable[[object], bool]:
    """Le filtre des rejets d'une carte, dans le contexte de la carte seule (C2)."""
    c = contexte_de_carte(doc, doc, doc)
    return lambda url: lf.est_rejetee(url, c.rejets, c.ctx)


# --- Le bilan et le message (§ 7.3) ------------------------------------------------------------

def _liste(entrees: list[str]) -> str:
    vues = list(dict.fromkeys(entrees))
    return ", ".join(vues[:_PLAFOND]) + (", …" if len(vues) > _PLAFOND else "")


@dataclass
class Bilan:
    """Ce qu'un épisode a fait et ce qu'il signale ; `lignes()` donne les lignes du message."""

    ajoutes: int = 0
    sans_lien: int = 0
    reecrites: list[tuple[str, str, str]] = field(default_factory=list)
    gardes: list[tuple[str, str]] = field(default_factory=list)
    retraits: list[str] = field(default_factory=list)
    libelles: list[tuple[str, str]] = field(default_factory=list)
    ajoutees_relecture: list[str] = field(default_factory=list)
    trouves_illisibles: int = 0
    adresses_illisibles: int = 0
    carte_illisibles: list[str] = field(default_factory=list)
    rejets_illisibles: list[str] = field(default_factory=list)
    non_traitees: list[tuple[str, str]] = field(default_factory=list)
    non_enrichies: list[str] = field(default_factory=list)
    fichiers: list[str] = field(default_factory=list)

    def ajouter(self, autre: Bilan) -> None:
        for f in fields(self):
            setattr(self, f.name, getattr(self, f.name) + getattr(autre, f.name))

    def lignes(self) -> list[str]:
        out = []
        if self.reecrites:
            out.append(f"R-L5 : {len(self.reecrites)} adresse(s) réécrite(s) en forme fixe, à vérifier dans un "
                       f"navigateur : " + _liste([f"{c} `{a}` → `{b}`" for c, a, b in self.reecrites]))
        if self.gardes:
            out.append("R-L5 : forme fixe non écrite, elle changerait de plateforme ou de clé : "
                       + _liste([f"{c} `{u}`" for c, u in self.gardes]))
        if self.retraits:
            out.append(f"R-L2 : {len(self.retraits)} recherche(s) retirée(s) devant un lien direct : "
                       + _liste(self.retraits))
        if self.libelles:
            out.append("R-L6 : libellé(s) hors de la liste validée, gardés, nature ajoutée s'il y a lieu : "
                       + _liste([f"« {l} » ({c})" for l, c in self.libelles]))
        if self.ajoutees_relecture:
            out.append("R-L2 : recherche(s) ajoutée(s) pendant la relecture, gardée(s) à côté d'un lien direct : "
                       + _liste(self.ajoutees_relecture))
        if self.trouves_illisibles:
            out.append(f"{self.trouves_illisibles} lien(s) trouvé(s) illisible(s), écarté(s).")
        if self.adresses_illisibles:
            out.append(f"{self.adresses_illisibles} lien(s) à l'adresse illisible, gardé(s) tel(s) quel(s).")
        if self.carte_illisibles:
            out.append("Lien(s) de la carte illisibles, gardés tels quels : " + _liste(self.carte_illisibles))
        if self.rejets_illisibles:
            out.append(f"{len(self.rejets_illisibles)} rejet(s) illisible(s) ignoré(s) : "
                       + _liste(self.rejets_illisibles))
        if self.non_traitees:
            out.append("Carte(s) non traitée(s), illisible ou champ illisible, à compléter pendant la relecture : "
                       + _liste([f"{c} ({m})" for c, m in self.non_traitees]))
        if self.non_enrichies:
            out.append("Carte(s) non enrichie(s), copie illisible : " + _liste(self.non_enrichies))
        if self.fichiers:
            out.append(f"{len(self.fichiers)} fichier(s) de recos illisible(s) dans la source, sauté(s) ; un "
                       f"brouillon de cet épisode n'y sera plus cherché : " + _liste([f"`{f}`" for f in self.fichiers]))
        return out


# --- La fusion d'une carte (étapes 4 à 12) ------------------------------------------------------

@dataclass
class Resultat:
    """Le document à écrire (`None` si rien ne change), les lignes des journaux, le bilan de la carte."""

    doc: dict[str, Any] | None
    retraits: list[dict[str, str]]
    adresses: list[dict[str, str]]
    bilan: Bilan
    ajoutes: int


class _Candidat(NamedTuple):
    i: int
    lien: dict[str, Any]
    cle: tuple[str, str]
    brute: str
    lisible: bool
    garde: bool
    hors_liste: str | None  # le libellé d'origine, s'il est hors de la liste validée


def _direct(url: str) -> str | None:
    """La plateforme d'un lien direct (lisible, et pas une recherche), sinon `None`."""
    return None if lr.est_recherche(url) else lr.plateforme(url)


def _candidats(e_copie: list[Entree], e_inst: list[Entree], ctx: dict[str, Any], bilan: Bilan) -> list[_Candidat]:
    """Étape 6 : les entrées de la copie à clé absente du départ, réécrites selon R-L6 et R-L5."""
    depart = {e.cle for e in e_inst if e.cle is not None}
    out = []
    for i, e in enumerate(e_copie):
        if e.cle is None:
            bilan.trouves_illisibles += not any(e.brut == x.brut for x in e_inst)
            continue
        if e.cle in depart:
            continue
        if e.lien is None:
            bilan.trouves_illisibles += 1
            continue
        brute, lien = e.lien["url"], dict(e.lien)
        lisible, garde, hors_liste = lr.adresse_lisible(brute) is not None, False, None
        if lisible:
            hors_liste = lien["label"] if lr.libelle_valide(lien["label"], brute) is None else None
            lien["label"] = lr.libelle_regle(lien["label"], brute)
            lien["url"], garde = lf.forme_fixe_gardee(brute, ctx)
        out.append(_Candidat(i, lien, (lf.cle_sure(lien["url"], ctx), e.cle[1]), brute, lisible, garde, hors_liste))
    return out


def _entrants(candidats: list[_Candidat], sur_carte: set[tuple[str, str] | None], directs_reel: set[str | None],
              rejets: frozenset[str], ctx: dict[str, Any]) -> tuple[dict[int, _Candidat], dict[str, str]]:
    """Étapes 7 et 8 : les directs d'abord, puis les recherches qu'aucun direct ne précède."""
    entres: dict[int, _Candidat] = {}
    cles: set[tuple[str, str]] = set()
    directs: dict[str, str] = {}
    for recherches in (False, True):
        for c in candidats:
            p = lr.plateforme(c.lien["url"])
            if lr.est_recherche(c.lien["url"]) is not recherches:
                continue
            if (c.cle in sur_carte or c.cle in cles or lf.est_rejetee(c.brute, rejets, ctx)
                    or lf.est_rejetee(c.lien["url"], rejets, ctx)):
                continue
            if recherches and (p in directs_reel or p in directs):
                continue
            entres[c.i] = c
            cles.add(c.cle)
            if not recherches and p is not None:
                directs.setdefault(p, c.lien["url"])
    return entres, directs


def fusionner_selon_regles(source_id: str, rid: str, copie: dict[str, Any], instantane: dict[str, Any],
                           reel: dict[str, Any]) -> Resultat:
    """La carte réelle enrichie selon les règles (étapes 4 à 12 du § 7.2) ; le réel n'a pas de champ illisible."""
    bilan = Bilan()
    ignores = champs_illisibles(copie)
    if ignores:
        bilan.non_traitees.append((rid, "copie : " + motif_champs(ignores)))
    copie = {k: v for k, v in copie.items() if k not in ignores}
    c = contexte_de_carte(reel, copie, instantane)
    ctx = c.ctx
    bilan.rejets_illisibles += [rid] * c.ignores
    e_inst, e_copie, e_reel = (lire_entrees(d.get("links"), ctx) for d in (instantane, copie, reel))
    recherches_depart = {e.cle for e in e_inst if e.cle is not None and e.lien is not None
                         and lr.est_recherche(e.lien["url"])}
    entres, directs = _entrants(_candidats(e_copie, e_inst, ctx, bilan), {e.cle for e in e_reel},
                                {_direct(e.brut["url"]) for e in e_reel if e.cle is not None}, c.rejets, ctx)
    # Étape 9 : R-L2 pour la carte.
    retires: set[int] = set()
    retraits = []
    for j, e in enumerate(e_reel):
        p = None if e.cle is None else lr.plateforme(e.brut["url"])
        if p not in directs or e.lien is None or not lr.est_recherche(e.brut["url"]):
            continue
        if e.cle not in recherches_depart:
            bilan.ajoutees_relecture.append(rid)
            continue
        retires.add(j)
        ligne = {"etape": "chercher-liens", "regle": "R-L2", "sourceId": source_id, "carte": rid, "plateforme": p,
                 "url": e.lien["url"], "cle": e.cle[0], "label": e.lien["label"], "direct": directs[p]}
        retraits.append({**ligne, "region": e.cle[1]} if e.cle[1] else ligne)
        bilan.retraits.append(rid)
    ext_copie, ext_reel = copie.get("externalIds") or {}, reel.get("externalIds") or {}
    poses = [e.brut for e in e_copie if e.brut not in [i.brut for i in e_inst]]
    ext_nouveaux = ids_sans_lien(ids_de_la_copie(ext_copie, ext_reel), poses,  # R1 et T4 : l'identifiant et l'ISBN suivent leur lien
                                         [c.lien for c in entres.values()]
                                         + [e.brut for j, e in enumerate(e_reel) if j not in retires])
    providers = "watchProviders" in copie and "watchProviders" not in reel
    if not entres and not retires and not ext_nouveaux and not providers:
        return Resultat(None, [], [], bilan, 0)  # étape 12 : rien ne change
    # Étape 10 : la liste écrite.
    restants = [j for j in range(len(e_reel)) if j not in retires]
    servis: set[int] = set()
    liste = []
    for i, e in enumerate(e_copie):
        if i in entres:
            liste.append(entres[i].lien)
            continue
        j = next((j for j in restants if j not in servis and (
            e_reel[j].cle == e.cle if e.cle is not None else e_reel[j].cle is None and e_reel[j].brut == e.brut)),
            None)
        if j is not None:
            servis.add(j)
            liste.append(e_reel[j].brut)
    liste += [e_reel[j].brut for j in restants if j not in servis]
    if any(e.cle is None or e.lien is None for e in e_reel):
        bilan.carte_illisibles.append(rid)
    adresses = []
    for cand in entres.values():
        bilan.adresses_illisibles += not cand.lisible
        if cand.garde:
            bilan.gardes.append((rid, cand.brute))
        if cand.hors_liste is not None:
            bilan.libelles.append((cand.hors_liste, rid))
        if cand.lien["url"] != cand.brute:
            bilan.reecrites.append((rid, cand.brute, cand.lien["url"]))
            ligne = {"etape": "chercher-liens", "sourceId": source_id, "carte": rid, "cle": cand.cle[0],
                     "url": cand.lien["url"], "etat": "non-verifie", "avant": cand.brute}
            adresses.append({**ligne, "region": cand.cle[1]} if cand.cle[1] else ligne)
    # Étape 11 : identifiants, « où regarder » et traces, comme sans la variable.
    sortie = copy.deepcopy(reel)
    sortie["links"] = copy.deepcopy(liste)
    if ext_nouveaux:
        sortie["externalIds"] = {**ext_reel, **ext_nouveaux}
    if providers:
        sortie["watchProviders"] = copie["watchProviders"]
    traces = {k: v for k, v in (copie.get("enrichedAt") or {}).items() if k not in (reel.get("enrichedAt") or {})}
    if traces:
        sortie["enrichedAt"] = {**(reel.get("enrichedAt") or {}), **traces}
    return Resultat(sortie, retraits, adresses, bilan, len(entres))


# --- La purge de fin de finalisation (F) --------------------------------------------------------

def purger(doc: dict[str, Any], ajoutes: Iterable[str] | None = None) -> tuple[dict[str, Any] | None, int, list[str]]:
    """Retire les liens rejetés qu'une passe a reposés, par clé dans le contexte de la carte ; `None` si rien ne change.

    D14, D16 et D17 (revues 1, 3 et 4 de 2c-2b, 14/11) : `ajoutes` est l'ensemble
    des adresses que les passes de la finalisation ont reposées sur la carte,
    c'est-à-dire ajoutées alors qu'elles étaient équivalentes à un rejet, notées
    après la passe des liens puis après les passes complémentaires, et cumulées
    d'une tentative à l'autre ; une forme équivalente à un rejet ne sort
    que si elle y est, si bien qu'une adresse que l'éditeur a vue, gardée ou
    ajoutée reste. Sans `ajoutes`, tout vient des passes. D15 a (revue 2) :
    une adresse exactement rejetée sort toujours, l'éditeur ne pouvant pas
    l'avoir gardée. La purge ne s'arrête que sur `links` mal formé ; un
    `externalIds` mal formé donne un contexte sans `youtubeChannelId`, et se
    signale (revue 2 de 2c-2b, 14/11)."""
    champs = champs_illisibles(doc)
    if "links" in champs:
        return None, 0, ["champ(s) illisible(s) : `links`"]
    c = contexte_de_carte(doc, doc, doc)
    signaux = [f"{c.ignores} rejet(s) illisible(s)"] if c.ignores else []
    if "externalIds" in champs:
        signaux.append("champ illisible : `externalIds`, contexte sans youtubeChannelId")
    entrees = lire_entrees(doc.get("links"), c.ctx)
    rejets = doc.get(REJETES)
    exacts = {v for v in rejets if isinstance(v, str)} if isinstance(rejets, list) else set()
    retirables = None if ajoutes is None else set(ajoutes) | exacts
    gardees = [e.brut for e in entrees if e.cle is None or e.cle[0] not in c.rejets
               or (retirables is not None and e.brut["url"] not in retirables)]
    if len(gardees) == len(entrees):
        return None, 0, signaux
    sortie = copy.deepcopy(doc)
    sortie["links"] = copy.deepcopy(gardees)
    if isinstance(sortie.get("externalIds"), dict):  # R1 et T4 : l'identifiant de chaîne et l'ISBN suivent leur lien
        sortie["externalIds"] = ids_sans_lien_retire(
            sortie["externalIds"], [e.brut for e in entrees if e.brut not in gardees], gardees, rejets)
    return sortie, len(entrees) - len(gardees), signaux


def purger_dossier(dossier: Path, ids: set[str], ajoutes: Mapping[str, Iterable[str]] | None) -> int:
    """La purge des cartes `ids` d'un dossier de recos (`purger_rejetes` avec la variable) ; rend le nombre retiré.

    Une carte illisible, ou aux `links` mal formés, n'est pas écrite et se note au journal."""
    retires = 0
    for path in sorted(dossier.glob("*.json")):
        lecture = lire_carte(path)
        if lecture.doc is None:
            log.warning("purge des liens rejetés : %s sauté (%s)", path.name, lecture.motif or lecture.etat)
            continue
        if lecture.doc["id"] not in ids:
            continue
        doc, n, signaux = purger(lecture.doc, None if ajoutes is None else ajoutes.get(lecture.doc["id"], ()))
        for signal in signaux:
            log.warning("purge des liens rejetés : %s : %s", lecture.doc["id"], signal)
        if doc is not None:
            retires += n
            write_json_if_changed(path, doc)
    return retires
