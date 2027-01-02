"""
registre_operations.py — fusionner, supprimer, scinder des fiches d'œuvre, puis le registre fichier qui les note (plan PR-IMPORT, partie B).

- B2b-1 (24/11/2026), PRIMP-D15 : les fiches font foi. Chaque opération contrôle tout son lot avant la première
  écriture (F17), opère sur les fiches par les fonctions de `registre_oeuvres` (R-ID-5 à R-ID-7), puis appelle
  `registre_chaine.consolider` avec ses annonces, sous le verrou que tient l'appelant, si le registre fichier existe.
  Une coupure se rattrape en relançant la même opération. Table des états (RP, FU, SU, SC) : journal du plan, « ## B2b-1 ».
- Le repointage des citations d'une fusion n'a qu'une copie, `repointer` (F2), que les outils de doublons importent.
- B1b bis : rien ne s'écrit tant que `RECUPERATION-EN-ATTENTE` est posé (les annonces seraient perdues).
- PRIMP-D22 : le module ne passe jamais par `item_repo`.
- B2b-2 (24/11/2026) : les trois outils de fusion passent par ici, un seul `fusionner` par lancement (un seul `consolider`) ;
  `ecrire_doc` est leur écriture (F2). Avant d'écrire, `fusionner` journalise la commande qui la reprend : un outil de
  doublons relancé ne voit plus les perdantes effacées, et ne saurait plus les annoncer (journal du plan, « ## B2b-2 »).
- La scission écrit la fiche avant `revivre`, contre la note de `revivre` : dans l'autre ordre, une coupure laisserait
  un identifiant ni vivant ni redirigé, que la relance ne saurait plus reconnaître comme fusionné.
- B-3 (PR-MENAGE-IMPORT, 25/11/2026) : avant d'écrire, la scission juge les seules clés nouvelles de sa fiche, comme DI-2
  (`cles_nouvelles`), sur le registre lu sans `comparer` : celui-ci lèverait DI-10 sur la relance d'une scission coupée.
"""

from __future__ import annotations

import json
import logging
import shlex
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import common
import registre_chaine
from redirections_oeuvres import fichier_pour, fusion_dans_table, lire, source_de

from . import journal_identifiants
from .registre_fichier import (
    ATTENTE,
    NOM,
    Arret,
    Illisible,
    _exiger_cles_libres,
    cles_nouvelles,
    en_attente,
    lire_document,
)
from .registre_fichier import lire as lire_registre
from .registre_oeuvres import (
    _refuser_si_citee,
    cles_de_fiche,
    fusionner_fiche,
    revivre,
    supprimer_fiche,
    verifier_fusion,
)

log = logging.getLogger(__name__)


def ecrire_doc(chemin: Path, doc: dict[str, Any]) -> None:
    """Écriture atomique (PR-01b) : une panne laisse l'ancien fichier entier ; celle des outils de fusion
    (`tests/test_fusion_sure.py`), en LF même sous Windows (B-1, F13)."""
    common.atomic_write_text(chemin, json.dumps(doc, ensure_ascii=False, indent=2) + "\n", newline="\n")


def _exiger_hors_recuperation() -> None:
    if en_attente(journal_identifiants.chemin_par_defaut()):
        raise RuntimeError(f"{ATTENTE} est posé : finir la récupération de la publication importée avant toute fusion, "
                           "suppression ou scission (ses annonces seraient perdues) ; rien n'est écrit")


def _une_source(chemins: list[Path]) -> str:
    """La source commune du lot : le registre fichier n'en tient qu'une."""
    sources = {source_de(c) for c in chemins}
    if None in sources:
        raise ValueError(f"{next(c for c in chemins if source_de(c) is None)} : hors de `items/<source>/`, "
                         "le registre ne saurait pas quelle source noter")
    if len(sources) != 1:
        raise ValueError(f"un lot porte sur une seule source, reçu : {sorted(sources)}")  # type: ignore[type-var]
    return sources.pop()  # type: ignore[return-value]


def _exiger_source_tenue(source: str) -> None:
    """L1 bis, L2 bis : `consolider` arrêterait sur une source que le registre fichier ne tient pas, après l'écriture des fiches."""
    if registre_chaine.en_fichier():
        try:
            lire_document(common.CONTENT_DIR / NOM, source)
        except Illisible as exc:
            raise ValueError(f"{exc} ; rien n'est écrit") from exc


def _redirection(chemin: Path, source: str) -> str | None:
    """L'identifiant vers lequel redirige la fiche `chemin`, ou `None`."""
    cible = lire(fichier_pour(chemin.parent.parent)).get(f"/{source}/oeuvre/{chemin.stem}")
    return cible.removeprefix(f"/{source}/oeuvre/") if cible else None


def _consolider(source: str, annonces: list[str], quoi: str) -> int | None:
    """FU-5 à FU-7 : rien sans registre fichier (`lire` lancerait `git ls-files`) ; sinon `consolider`, ses annonces jointes."""
    if not registre_chaine.en_fichier():
        return None
    try:
        return registre_chaine.consolider(source, annonces=annonces)
    except RuntimeError as exc:
        raise RuntimeError(f"{quoi} faite sur les fiches, mais le registre ne l'a pas notée : {exc} ; "
                           "relancer la même opération une fois l'arrêt réparé") from exc


def repointer(mentions: Iterable[tuple[Path, dict[str, Any]]], perdants: Iterable[str], gardee: str, *,
              ecrire: bool = True) -> int:
    """RP-0 à RP-3 : les mentions qui citent une perdante citent la gardée, changées en mémoire, écrites une à une si
    `ecrire` ; rend leur nombre. Une mention déjà repointée (relance) n'est ni comptée ni réécrite."""
    if ecrire:
        _exiger_hors_recuperation()
    perdus, n = set(perdants), 0
    for chemin, mention in mentions:
        if mention.get("itemId") in perdus:
            mention["itemId"] = gardee
            n += 1
            if ecrire:
                ecrire_doc(chemin, mention)
    return n


def fusionner_lots(paires: Iterable[tuple[Path, str]]) -> None:
    """T1-B7 : un `fusionner` (donc un `consolider`) par source, pour les outils qui lisent toutes les sources ; une paire
    hors de `items/<source>/` fait lot à part, et `fusionner` la refuse nommément avant toute de ses écritures. Seule la
    source se juge d'avance pour tous les lots (B-5) : les autres refus restent lot par lot, et la commande qui reprend un
    lot est au journal."""
    lots: dict[str | None, list[tuple[Path, str]]] = {}
    for p in paires:
        lots.setdefault(source_de(p[0]), []).append(p)
    for lot in lots.values():  # T2-N4 : la source de tous les lots jugée avant la première écriture (une paire hors `items/` : refusée ici)
        _exiger_source_tenue(_une_source([p for p, _g in lot]))
    for lot in lots.values():
        fusionner(lot)


def fusionner(paires: Iterable[tuple[Path, str]]) -> int | None:
    """FU-0 à FU-7 : chaque `(chemin de la perdante, gardée)` du lot, citations repointées avant (`repointer`) ; rend le
    nombre de lignes notées au journal, `None` sans registre fichier."""
    _exiger_hors_recuperation()
    paires = list(paires)
    source = _une_source([p for p, _g in paires])
    _exiger_source_tenue(source)
    a_faire, effacees, tables = [], set(), {}
    pre = f"/{source}/oeuvre/"
    for perdante, gardee in paires:  # F17 : tout le lot jugé, par simulation dans l'ordre, avant la première écriture
        if perdante.exists() and perdante.stem not in effacees:
            if gardee in effacees:  # T1-B6 b : la gardée aurait disparu avant cette fusion
                raise ValueError(f"{perdante.stem} → {gardee} : la fiche gardée est fusionnée plus tôt dans le lot, "
                                 "la placer avant dans le lot ; rien n'est écrit")
            verifier_fusion(perdante, gardee)
            _refuser_si_citee(perdante)
            a_faire.append((perdante, gardee))
            effacees.add(perdante.stem)
            fusion_dans_table(perdante, gardee, tables)
            continue
        if gardee == perdante.stem:
            raise ValueError(f"{gardee} ne peut pas être fusionnée dans elle-même")
        table = tables.setdefault(fichier_pour(perdante.parent.parent), lire(fichier_pour(perdante.parent.parent)))
        vers, bout = table.get(f"{pre}{perdante.stem}"), f"{pre}{gardee}"
        for _ in range(len(table)):  # FU-3 étendu (T1-B6 a) : le bout de la chaîne de la gardée, borné contre un cycle
            if (suite := table.get(bout)) is None:
                break
            bout = suite
        if vers not in (f"{pre}{gardee}", bout):  # FU-2
            raise ValueError(f"{perdante.stem} → {gardee} : la fiche perdante est introuvable, "
                             "et aucune fusion ne l'a redirigée vers la gardée")
    log.info("fusion en lot, à relancer telle quelle si elle est coupée ou arrêtée : %s", shlex.join(
        ["python", "tools/fusionner_fiche.py", *(str(p) for p, _g in paires), *(x for _p, g in paires for x in ("--vers", g))]))
    for perdante, gardee in a_faire:
        fusionner_fiche(perdante, gardee)
    return _consolider(source, [p.stem for p, _g in paires], "fusion")


def supprimer(chemins: Iterable[Path]) -> int | None:
    """SU-0 à SU-7 (R-ID-7) : une fiche absente est une relance après une coupure, annoncée quand même."""
    _exiger_hors_recuperation()
    chemins = list(chemins)
    source = _une_source(chemins)
    _exiger_source_tenue(source)
    for chemin in chemins:  # F17
        if chemin.exists():
            _refuser_si_citee(chemin)
    for chemin in chemins:
        supprimer_fiche(chemin)
    return _consolider(source, [c.stem for c in chemins], "suppression")


def scinder(chemin: Path, fiche: dict[str, Any]) -> int | None:
    """SC-0 à SC-7 (R-ID-6) : l'identifiant fusionné revit avec `fiche` ; sans annonce (une scission ne compte pas dans DI-13).

    Limite connue (25/11/2026, PR-MENAGE-IMPORT, revue tour 1, T1-F7) : le contrôle d'avant l'écriture ne voit que les
    clés du registre, alors que DI-2 juge aussi les fiches du disque ; une clé pas encore au registre passe, et
    `consolider` s'arrêterait après l'écriture.
    """
    _exiger_hors_recuperation()
    source = _une_source([chemin])
    _exiger_source_tenue(source)
    if fiche.get("id") != chemin.stem:
        raise ValueError(f"{chemin.name} : la fiche porte l'identifiant {fiche.get('id')!r}")
    existante = json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else None
    if existante is not None and existante != fiche:
        raise ValueError(f"{chemin.stem} : une fiche différente est sur le disque, une scission ne l'écrase jamais")
    if existante is None and _redirection(chemin, source) is None:
        raise ValueError(f"{chemin.stem} n'est pas fusionnée (aucune redirection) : rien à scinder")
    if registre_chaine.en_fichier():  # B-3 (F17) : DI-2 jugé avant l'écriture, sans `comparer`, qui lèverait DI-10 sur une relance
        try:
            reg = lire_registre(common.CONTENT_DIR, journal_identifiants.chemin_par_defaut(), source,
                                depot=registre_chaine._depot()).registre  # en fichier : `lire` rend une lecture ou arrête
            _exiger_cles_libres(reg, chemin.stem, cles_nouvelles(reg, chemin.stem, cles_de_fiche(fiche)))
        except Arret as exc:
            raise ValueError(f"{exc} ; rien n'est écrit") from exc
    ecrire_doc(chemin, fiche)
    revivre(chemin.parent.parent, source, chemin.stem)
    return _consolider(source, [], "scission")


def effacer_retirees(contenu: Path, source: str, retraits: Iterable[tuple[str, str | None]]) -> list[str]:
    """T1-B5 : la fusion ou la suppression qu'une publication importée rejoue (`(identifiant, gardée ou None)`, dans l'ordre
    du plan) efface la fiche de la V2, par les fonctions de `registre_oeuvres` : la redirection est celle que l'étape des champs
    a importée, rien ne va au journal (PRIMP-D26), et le `consolider` suivant ne voit ni écart ni arrêt. Tout se juge avant la
    première écriture (F17) : une fiche encore citée, ou dont la gardée manque, refuse. Une fiche déjà absente est une reprise.
    Rend les fiches effacées. Pas de verrou ni de `consolider` : l'appelant tient le verrou et écrit le registre ensuite."""
    dossier = contenu / "items" / source
    restantes = {p.stem for p in dossier.glob("*.json")}
    a_faire: list[tuple[Path, str | None]] = []
    for iid, vers in retraits:  # F17 : par simulation, une fiche effacée plus tôt dans le plan n'est plus une gardée possible
        if iid not in restantes:
            continue
        chemin = dossier / f"{iid}.json"
        _refuser_si_citee(chemin)
        if vers is not None:
            verifier_fusion(chemin, vers) if vers in restantes else _gardee_absente(iid, vers)
        a_faire.append((chemin, vers))
        restantes.discard(iid)
    for chemin, vers in a_faire:
        fusionner_fiche(chemin, vers) if vers is not None else supprimer_fiche(chemin)
    return [c.stem for c, _v in a_faire]


def _gardee_absente(iid: str, vers: str) -> None:
    raise ValueError(f"{iid} → {vers} : la fiche gardée est introuvable dans les données (ou fusionnée plus tôt dans le plan) : "
                     "la fusion importée n'efface pas la fiche ; rien n'est écrit")
