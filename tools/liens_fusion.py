"""
liens_fusion.py — la fusion des liens d'une œuvre, en Python, et les rejets par clé.

CE QUE LE MODULE PORTE (O2-6, plan 2c, C11 ; plan 2c-2, § 4)
------------------------------------------------------------
Le portage de `src/lib/catalog/liensOeuvre.ts`, plus des fonctions sans
jumelle en TS, écrites pour `chercher-liens` (2c-2b) et la réunion (2c-3).

Le portage, sans changement :
- `lireLien` : un lien bien formé, ou rien (règle C), à l'identique, libellé
  vide compris ; le contrôle de la fiche obtenue vient à part
  (`liens_oeuvre.controler_liens_de_fiche`, C11 révisé par D21, 2c-3a) ;
- `ouRegarderDabord` : la page TMDB « où regarder » passe devant la fiche TMDB
  du même objet (L5-TMDB A, `02` § 4.4) ;
- `fusionnerLiens` : la réunion des listes d'une œuvre, dans leur ordre, selon
  § 4.5 (adresses équivalentes), R-L1 (deux directs restent), R-L2 (la
  recherche part devant un direct, retrait rendu), R-L4 (deux adresses sous un
  même libellé, de sources distinctes, signalées), R-L5 (forme fixe, en option)
  et R-L6 (libellés). Aucun attribut n'est perdu ; deux valeurs d'un même
  attribut restent à trancher.

Les décisions d'attributs du lot 5 (`decisionsAttributs`) ne sont pas portées
(C5) : une œuvre qui en aurait besoin est différée par l'appelant.

Ce que 2c-3a y ajoute, des deux côtés (plan `plans/2c-3-reunion.md`, 14/11) :
- C3 : la source de la fiche (`SOURCE_OEUVRE`) ne compte pas dans le test de
  disjonction de R-L4 ; deux adresses que la fiche porte toutes deux restent
  signalées ;
- les rejets de l'œuvre (C2, D18, D19) : chaque liste peut porter ses rejets
  (`rejets`, le `linksRejected` de la carte) ; `rejets_des_listes` les lit par
  `cle_sure`, sauf contre la carte qui garde elle-même une forme équivalente à
  son rejet, et garde toute adresse exactement rejetée ; un lien rejeté est
  rendu dans `rejetes` et n'entre pas ;
- B1 (D18, option (a) du coordinateur) : une forme fixe qui retomberait sur une
  adresse exactement rejetée n'est pas écrite (`formes_fixes_ecartees`) ;
- la région d'un retrait R-L2 et d'une forme réécrite, quand le lien en a une.

Les fonctions sans jumelle en TS (plan 2c-2, § 4, décisions du 13/11) :
- la garde de R-L5 (P1) : `forme_fixe_gardee` n'écrit la forme fixe que si
  elle garde la plateforme et la clé (`garde_joue`), ce qui couvre les écarts
  6 à 10 de 2c-1 (une règle de plateforme appliquée à tout sous-domaine) et
  une « /@poignée » lue dans la requête (revue 1 de 2c-2a) ; une adresse
  illisible n'a pas de forme fixe (sans quoi l'écart 16 reviendrait) ;
- la clé sûre (C2, D5, règle C) : `cle_sure` ne prend qu'un texte non vide,
  préfixe d'un `\\x00` une adresse illisible, qui ne vaut alors qu'elle-même
  (P9, écart 12 neutralisé), et prend l'adresse sans les paramètres retirés
  quand la forme fixe changerait de plateforme (D5), pas quand elle ne
  changerait que la clé, où `cle_adresse` reste juste ;
- les rejets : `rejets_de` est le seul endroit qui lit des rejets bruts, et
  `est_rejetee` compare par clé, si bien que retirer une forme retire toutes
  ses formes équivalentes (P2), la région ne comptant pas.
La garde diverge de `formeFixe` du TS : la fidélité C11 ne la mesure pas, et
PR-IMPORT, par `normaliser()`, réécrirait ces adresses (aucune dans le corpus,
mesuré le 13/11, ni dans le contexte de l'œuvre le 14/11). D20 (plan 2c-3) :
la réunion fait la fusion du TS et diffère la fiche quand la garde jouerait ;
l'alignement reste à faire avant PR-IMPORT.

Les règles d'adresse et de libellé sont celles de `liens_regles.py`, et les
listes fermées (`kind`, `ethics`, valeurs par défaut) viennent de
`regles-liens.json`, comme en TS. L'accord est gardé par le fichier de cas
commun (`tests/fixtures/liens/cas.json`), joué par vitest et par pytest.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, NamedTuple

import liens_regles as lr

KINDS: tuple[str, ...] = tuple(lr.REGLES["kinds"])
ETHIQUES: tuple[str, ...] = tuple(lr.REGLES["ethiques"])
#: Un `kind` ou un `ethics` absent vaut la valeur par défaut du schéma, que la carte affiche (gelée, C3).
DEFAUTS_LIEN: Mapping[str, str] = lr.REGLES["defautsLien"]
_ATTRIBUTS = ("kind", "ethics", "logoUrl", "region")
#: La source des liens que porte déjà la fiche, en tête de la fusion (`SOURCE_OEUVRE` du TS).
SOURCE_OEUVRE = "oeuvre"


def _texte_non_vide(v: object) -> bool:
    return isinstance(v, str) and v != ""


class LectureLien(NamedTuple):
    lien: dict[str, Any] | None
    attributs_illisibles: int


def lire_lien(v: object) -> LectureLien:
    """Un lien bien formé, ou `None` ; un attribut hors de sa liste ou qui n'est pas du texte est retiré et compté."""
    if not isinstance(v, dict) or not _texte_non_vide(v.get("url")) or not isinstance(v.get("label"), str):
        return LectureLien(None, 0)
    lien: dict[str, Any] = {"url": v["url"], "label": v["label"]}
    illisibles = 0
    for a in _ATTRIBUTS:
        x = v.get(a)
        if x is None:
            continue
        if a == "kind":
            valide = isinstance(x, str) and x in KINDS
        elif a == "ethics":
            valide = isinstance(x, str) and x in ETHIQUES
        else:
            valide = _texte_non_vide(x)
        if valide:
            lien[a] = x
        else:
            illisibles += 1
    return LectureLien(lien, illisibles)


# --- La page « où regarder » d'abord (L5-TMDB A) ------------------------------------------

def _objet_tmdb(url: object, page: str) -> str | None:
    """`movie/<n>` ou `tv/<n>` d'une fiche TMDB (`fiche`) ou de sa page « où regarder » (`ouRegarder`)."""
    a = lr.adresse_lisible(url)
    if a is None or lr.plateforme(url) != "themoviedb.org":
        return None
    suite = r"/?" if page == "fiche" else r"/watch/?"
    m = re.fullmatch(r"/(movie|tv)/(\d+)(?:-[^/]*)?" + suite, a.chemin, re.ASCII)
    return None if m is None else f"{m[1]}/{m[2]}"


def ou_regarder_dabord(liens: Iterable[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """Les liens, chaque page « où regarder » passée devant la fiche TMDB du même objet ; et le nombre déplacé.

    Les liens se suivent par identité, comme en TS (`indexOf`) : deux liens égaux restent deux liens."""
    entree = list(liens)
    out = list(entree)
    avances = 0
    for l in entree:
        objet = _objet_tmdb(l["url"], "ouRegarder")
        if objet is None:
            continue
        i = next(k for k, x in enumerate(out) if x is l)
        fiche = next((k for k, x in enumerate(out) if _objet_tmdb(x["url"], "fiche") == objet), -1)
        if fiche == -1 or fiche > i:
            continue
        out.pop(i)
        out.insert(fiche, l)
        avances += 1
    return out, avances


# --- La fusion des liens sur l'œuvre -------------------------------------------------------

@dataclass
class Fusion:
    """Le résultat de `fusionner_liens`, champ pour champ celui de `FusionLiens` (TS)."""

    liens: list[dict[str, Any]] = field(default_factory=list)
    formes_equivalentes: int = 0
    formes_reecrites: list[dict[str, str]] = field(default_factory=list)
    libelles_reecrits: int = 0
    doublons: int = 0
    illisibles: int = 0
    attributs_illisibles: int = 0
    retraits: list[dict[str, Any]] = field(default_factory=list)
    contradictions: list[dict[str, Any]] = field(default_factory=list)
    attributs_divergents: list[dict[str, Any]] = field(default_factory=list)
    libelles_divergents: list[dict[str, Any]] = field(default_factory=list)
    ou_regarder_avances: int = 0
    #: C2, D18 (2c-3a) : `{source, url, par}`, un lien qu'une carte rejette (`par`, triées).
    rejetes: list[dict[str, Any]] = field(default_factory=list)
    rejets_illisibles: int = 0
    #: B1 (D18) : `{url, fixe, par}`, une forme fixe non écrite, qui retomberait sur une adresse exactement rejetée.
    formes_fixes_ecartees: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class _Entree:
    lien: dict[str, Any]
    cle: str
    formes: dict[str, None]
    sources: dict[Any, None]
    libelles: dict[str, None]


def _defaut(a: str) -> str | None:
    return DEFAUTS_LIEN.get(a)


def _region(lien: Mapping[str, Any]) -> dict[str, str]:
    """La région d'un lien retiré ou réécrit, seulement quand il en a une (2c-3a)."""
    return {"region": lien["region"]} if "region" in lien else {}


def _fusionner_attributs(deja: _Entree, lien: dict[str, Any], res: Fusion) -> None:
    """Un attribut absent du premier est pris au suivant ; deux valeurs restent à trancher."""
    for a in _ATTRIBUTS:
        ancien = deja.lien.get(a, _defaut(a))
        nouveau = lien.get(a, _defaut(a))
        if nouveau is None or lien.get(a) == deja.lien.get(a):
            continue
        if ancien is None or (a not in deja.lien and nouveau == ancien):
            deja.lien[a] = lien[a]
        elif ancien != nouveau:
            res.attributs_divergents.append(
                {"url": deja.lien["url"], "attribut": a, "valeurs": [deja.lien.get(a), lien.get(a)]})


def _reunir(listes: Iterable[Mapping[str, Any]], contexte: Mapping[str, Any] | None,
            libelles: Mapping[str, Mapping[str, str]] | None, rejets: RejetsOeuvre, res: Fusion) -> list[_Entree]:
    """Les entrées par clé d'adresse et région, dans l'ordre des listes (§ 4.5, § 4.7, R-L6) ; un lien rejeté n'entre pas (D18)."""
    par_cle: dict[str, _Entree] = {}
    for liste in listes:
        source, liens = liste.get("source"), liste.get("liens")
        if liens is None:
            continue
        if not isinstance(liens, list):
            res.illisibles += 1
            continue
        vus_ici: set[str] = set()
        for brut in liens:
            lien, illisibles = lire_lien(brut)
            res.attributs_illisibles += illisibles
            if lien is None:
                res.illisibles += 1
                continue
            par = rejetee_par(lien["url"], rejets, contexte)
            if par:
                res.rejetes.append({"source": source, "url": lien["url"], "par": par})
                continue
            ici = f"{lien['url']}\x00{lien.get('region', '')}"
            if ici in vus_ici:
                res.doublons += 1
                continue
            vus_ici.add(ici)
            label = lr.libelle_regle(lien["label"], lien["url"], libelles)
            if label != lien["label"]:
                res.libelles_reecrits += 1
            adresse = lr.cle_adresse(lien["url"], contexte)
            cle = f"{adresse}\x00{lien.get('region', '')}"
            deja = par_cle.get(cle)
            if deja is None:
                par_cle[cle] = _Entree({**lien, "label": label}, adresse, {lien["url"]: None},
                                       {source: None}, {label: None})
                continue
            deja.formes[lien["url"]] = None
            deja.sources[source] = None
            deja.libelles[label] = None
            _fusionner_attributs(deja, lien, res)
    return list(par_cle.values())


def fusionner_liens(oeuvre: str, listes: Iterable[Mapping[str, Any]], *,
                    contexte: Mapping[str, Any] | None = None, forme_fixe: bool = False,
                    libelles: Mapping[str, Mapping[str, str]] | None = None) -> Fusion:
    """Réunit sur l'œuvre les liens de ses listes (`fusionnerLiens`, sans décisions d'attributs)."""
    res = Fusion()
    listes = list(listes)
    # C2, D18 : les rejets des cartes, dans le contexte de l'œuvre, avant toute lecture.
    rejets = rejets_des_listes(listes, contexte)
    res.rejets_illisibles = rejets.illisibles
    entrees = _reunir(listes, contexte, libelles, rejets, res)
    for e in entrees:
        if len(e.formes) > 1:
            res.formes_equivalentes += len(e.formes) - 1
        if len(e.libelles) > 1:
            res.libelles_divergents.append({"url": e.lien["url"], "valeurs": list(e.libelles)})
        if forme_fixe:
            fixe = lr.forme_fixe(e.lien["url"], contexte)
            ecartee = rejets.par_adresse.get(fixe)
            if fixe != e.lien["url"] and ecartee is not None:
                # B1 (D18, option (a) du 14/11) : jamais la forme fixe sur une adresse que l'éditeur a retirée.
                res.formes_fixes_ecartees.append({"url": e.lien["url"], "fixe": fixe, "par": sorted(ecartee)})
            elif fixe != e.lien["url"]:
                res.formes_reecrites.append({"avant": e.lien["url"], "apres": fixe, **_region(e.lien)})
                e.lien["url"] = fixe
    # R-L2 : le premier lien direct de chaque plateforme.
    directs: dict[str, str] = {}
    for e in entrees:
        p = lr.plateforme(e.lien["url"])
        if p is not None and not lr.est_recherche(e.lien["url"]):
            directs.setdefault(p, e.lien["url"])
    gardees = []
    for e in entrees:
        p = lr.plateforme(e.lien["url"])
        direct = None if p is None else directs.get(p)
        if direct is None or not lr.est_recherche(e.lien["url"]):
            gardees.append(e)
            continue
        res.retraits.append({"regle": "R-L2", "oeuvre": oeuvre, "plateforme": p, "url": e.lien["url"],
                             "label": e.lien["label"], "direct": direct, **_region(e.lien)})
    _contradictions(oeuvre, gardees, res)
    res.liens, res.ou_regarder_avances = ou_regarder_dabord([e.lien for e in gardees])
    return res


def _contradictions(oeuvre: str, gardees: list[_Entree], res: Fusion) -> None:
    """R-L4 : deux adresses non équivalentes d'une plateforme, sous un même libellé, de sources disjointes."""
    groupes: dict[tuple[str, str], list[_Entree]] = {}
    for e in gardees:
        p = lr.plateforme(e.lien["url"])
        if p is None or lr.est_recherche(e.lien["url"]):
            continue
        # C7 : `str.lower()` ici, `toLocaleLowerCase('fr')` en TS ; ils diffèrent sur 27 points de code, tous
        # ajoutés par Unicode 16 que Python 3.12 ignore (mesuré le 14/11) ; le test croisé de D29 n'en trouve
        # aucun dans le corpus, d'où un groupement laissé tel quel (ménage de 2c-1, 15/11).
        groupes.setdefault((p, e.lien["label"].lower()), []).append(e)
    for (p, _), groupe in groupes.items():
        # C3 (plan 2c, corrigé en 2c-3a, 14/11) : la fiche ne compte pas, sans quoi, une fois les
        # deux adresses réunies sur elle, le signalement s'éteindrait pour toujours.
        disjointes = any(
            a.cle != b.cle and not any(s in b.sources for s in a.sources if s != SOURCE_OEUVRE)
            for i, a in enumerate(groupe) for b in groupe[i + 1:])
        if disjointes:
            res.contradictions.append({
                "regle": "R-L4", "oeuvre": oeuvre, "plateforme": p, "label": groupe[0].lien["label"],
                "urls": list(dict.fromkeys(e.lien["url"] for e in groupe))})


# --- La garde de R-L5 et les rejets par clé (plan 2c-2, § 4 ; sans jumelle en TS) ------------

def _change_de_plateforme(url: str, contexte: Mapping[str, Any] | None) -> bool:
    """Une adresse lisible dont la forme fixe changerait de plateforme (illisible comprise)."""
    return lr.plateforme(lr.forme_fixe(url, contexte)) != lr.plateforme(url)


def garde_joue(url: str, contexte: Mapping[str, Any] | None) -> bool:
    """P1 : vrai si l'adresse est lisible et que sa forme fixe changerait de plateforme ou de clé.

    La clé : `forme_fixe` prend une « /@poignée » n'importe où dans l'adresse,
    requête et fragment compris, et réécrirait `…/channel/UCbref?r=/@autre` en
    `…/@autre` (revue 1 de 2c-2a, 13/11) ; une forme qui ne garde pas la clé
    n'est pas écrite, et la forme gardée garde donc toujours la clé."""
    if lr.adresse_lisible(url) is None:
        return False
    return (_change_de_plateforme(url, contexte)
            or lr.cle_adresse(lr.forme_fixe(url, contexte), contexte) != lr.cle_adresse(url, contexte))


def forme_fixe_gardee(url: str, contexte: Mapping[str, Any] | None) -> tuple[str, bool]:
    """R-L5 avec sa garde : `(adresse à écrire, la garde a joué)`.

    Une adresse illisible revient telle quelle, sans forme fixe ; une forme fixe
    qui changerait de plateforme ou de clé n'est pas écrite (P1, `garde_joue`)."""
    if lr.adresse_lisible(url) is None:
        return url, False
    if garde_joue(url, contexte):
        return url, True
    return lr.forme_fixe(url, contexte), False


def cle_sure(url: object, contexte: Mapping[str, Any] | None) -> str | None:
    """La clé d'équivalence d'une adresse, sans confiance dans sa forme (règle C, C2, D5).

    `None` pour ce qui n'est pas un texte non vide ; `\\x00` suivi de l'adresse si
    elle est illisible (P9) ; l'adresse sans les paramètres retirés si la forme
    fixe changerait de plateforme (D5, et seulement alors : quand elle ne
    changerait que la clé, `cle_adresse` de l'adresse est juste, dernier tour de
    revue de 2c-2a) ; sinon `cle_adresse`."""
    if not isinstance(url, str) or url == "":
        return None
    if lr.adresse_lisible(url) is None:
        return "\x00" + url
    if _change_de_plateforme(url, contexte):
        return lr.sans_parametres_retires(url)
    return lr.cle_adresse(url, contexte)


def rejets_de(valeurs: object, contexte: Mapping[str, Any] | None) -> tuple[frozenset[str], int]:
    """Les clés des rejets bruts (`linksRejected`), et le nombre d'entrées ignorées (règle C).

    Une valeur qui n'est pas une liste compte comme une entrée ignorée, sauf
    `None` (ou l'absence) ; une entrée qui n'est pas un texte non vide aussi.
    Seul endroit qui lit des rejets bruts (C2)."""
    if valeurs is None:
        return frozenset(), 0
    if not isinstance(valeurs, list):
        return frozenset(), 1
    cles = [cle_sure(v, contexte) for v in valeurs]
    return frozenset(c for c in cles if c is not None), sum(c is None for c in cles)


@dataclass
class RejetsOeuvre:
    """Les rejets d'une œuvre (`RejetsOeuvre` du TS) : par clé, puis par adresse exacte, les sources qui les portent."""

    par_cle: dict[str, set[Any]] = field(default_factory=dict)
    par_adresse: dict[str, set[Any]] = field(default_factory=dict)
    illisibles: int = 0


def rejets_des_listes(listes: Iterable[Mapping[str, Any]], contexte: Mapping[str, Any] | None) -> RejetsOeuvre:
    """D18 (2c-3a, jumelle de `rejetsDesListes`) : pour chaque liste qui porte des rejets, leurs clés,
    moins celles de ses propres liens lisibles dont l'adresse n'est pas exactement rejetée par elle ; et
    chaque adresse exactement rejetée, qui sort toujours, d'où qu'elle vienne (D15 a)."""
    res = RejetsOeuvre()
    for liste in listes:
        source, liens, rejets = liste.get("source"), liste.get("liens"), liste.get("rejets")
        if rejets is None:
            continue
        cles, ignores = rejets_de(rejets, contexte)
        res.illisibles += ignores
        exactes = {v for v in rejets if _texte_non_vide(v)} if isinstance(rejets, list) else set()
        propres = set()
        for brut in liens if isinstance(liens, list) else []:
            lien = lire_lien(brut).lien
            if lien is not None and lien["url"] not in exactes:
                propres.add(cle_sure(lien["url"], contexte))
        for k in cles - propres:
            res.par_cle.setdefault(k, set()).add(source)
        for a in exactes:
            res.par_adresse.setdefault(a, set()).add(source)
    return res


def rejetee_par(url: str, rejets: RejetsOeuvre, contexte: Mapping[str, Any] | None) -> list[Any]:
    """Les sources qui rejettent cette adresse lue, exactement ou par sa clé sûre, triées ; vide si aucune."""
    if not rejets.par_cle and not rejets.par_adresse:
        return []  # F3 : sans aucun rejet, la clé sûre n'est pas calculée
    return sorted(rejets.par_adresse.get(url, set()) | rejets.par_cle.get(cle_sure(url, contexte) or "", set()))


def est_rejetee(url: object, rejets: frozenset[str], contexte: Mapping[str, Any] | None) -> bool:
    """C2 : l'adresse a la clé d'un rejet ; la région ne compte pas, et toute forme équivalente l'est aussi."""
    return cle_sure(url, contexte) in rejets
