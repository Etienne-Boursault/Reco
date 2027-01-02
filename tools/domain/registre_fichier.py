"""
registre_fichier.py — le registre des identifiants d'œuvre de la V2, tenu dans un fichier (plan PR-IMPORT).

À l'amorçage, la V2 n'a plus d'historique Git à elle : le registre que `deriver`
tire de l'historique de la V1 devient `<contenu>/registre-oeuvres.json`
(PR07v-D228), que lisent l'écrivain de la récupération (`importer_publication`)
et le TypeScript (`lireRegistre`, K8 du contrôle final, `construire-publication
--registre`).

Choix qui peuvent surprendre :
- PRIMP-D10 (24/11/2026) : le fichier porte `jusqua`, le nombre de lignes de
  `<sortie>/publication/evenements-identifiants.jsonl` qu'il reflète ; l'amorçage
  écrit `jusqua: 0` (AM-2 a vérifié que la V2 n'a pas vécu). `SCHEMA_REGISTRE`
  l'admet, et la fixture écrite ici est lue par `lireRegistre` (F1) ;
- PRIMP-D7 : le commit est nommé en entier (40 hexadécimaux), jamais `HEAD` ;
- un registre déjà présent n'est jamais écrasé : ce serait perdre la vie de la
  V2 ; une redirection depuis une fiche vivante arrête (IMP-C9, remarque 20 de
  la relecture 1 : aucune depuis le lot 7), rien n'est écrit ;
- la forme est celle qu'écrit l'importeur (`en_json`, `indent=1`, LF, écriture
  atomique), pour qu'un fichier relu et réécrit ne change pas d'octet (F2, F13) ;
- B1a (24/11/2026) : le rejeu des événements (`rejouer`, `TRANSITIONS`, `Arret`)
  et la lecture du fichier (`lire_document`) viennent d'`importer_publication`,
  qui les importe : l'écrivain de la récupération et la lecture du registre en
  service (RF-5) rejouent par la même fonction (F2) ;
- B1a, la lecture `lire` (RF-0 à RF-7, plan § 4.2) n'écrit rien. Sans registre, un
  `<contenu>` suivi par le Git du dépôt (`git ls-files`) garde l'historique Git
  (RF-1) ; un montage arrête (RF-2). En service, `jusqua` est exigé, bien que le
  TS l'admette facultatif ; toute ligne du journal est jugée comme `noter` l'écrit
  (`_juger`, l'instant d'`instantIso`), et la dernière sans LF arrête, à la
  différence des journaux de liens (PRIMP-D21) : un événement perdu ne partirait
  jamais au site ;
- B1b (24/11/2026), PRIMP-D15 : `comparer` (DI-0 à DI-13) rapproche le registre lu
  des fiches et des redirections, en mémoire ; `consolider` (CO-0 à CO-4) note une
  ligne par différence, puis réécrit le registre. Les lignes vont retraits d'abord,
  puis scissions, puis émissions, et non dans l'ordre des seuls identifiants : une
  fiche recréée sous un identifiant plus petit serait émise avant que l'ancienne,
  de même clé, soit supprimée, et le journal ne se rejouerait plus (T1-1). Des
  lignes rejouées suffisent à réécrire le registre (CO-3) : le TS lit le fichier
  sans rejouer le journal. Tables complètes : journal du plan, « ## B1b ».
- B-3 (25/11/2026, PR-MENAGE-IMPORT) : `cles_nouvelles` est commune à DI-2 et à la scission : changer cette règle change les deux.

    cd tools && python -m domain.registre_fichier --ecrire --depot <clone de la V1> \\
        --source <source> --commit <40 hex> --contenu <dossier>

Sortie : les comptes du registre en JSON. Codes : 0 écrit ; 1 refus nommé (clone
superficiel, registre présent, source vivante) ; 2 usage ou erreur de Git.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any, NamedTuple

import common
from redirections_oeuvres import NOM_FICHIER as REDIRECTIONS
from reprise_v1 import chemin_pris

from .journal_identifiants import _instant_valide, _juger, noter
from .registre_oeuvres import (
    FUSIONNE,
    SUPPRIME,
    VARIABLE,
    VIVANT,
    ClonePartiel,
    Entree,
    Registre,
    _git,
    actif,
    cles_de_fiche,
    deriver,
)

log = logging.getLogger(__name__)
NOM = "registre-oeuvres.json"
AMORCAGE = "AMORCAGE.json"  # `AMORCAGE` de `scripts/amorcer.ts`
_REMEDE = "restaurer registre et journal du même instantané, ou réparer la ligne nommée"
_COMMIT = re.compile(r"[0-9a-f]{40}", re.ASCII)
#: `TRANSITIONS` d'`evenements.ts` au registre (R-7), où un identifiant absent est permis pour fusionner, scinder et supprimer :
#: les états où l'événement a un effet, et l'état ensuite ; `emettre` ne vaut que sur un identifiant absent (ou déjà émis : ID1).
#: La table de cas commune : `src/lib/catalog/vecteurs-transitions.json`.
TRANSITIONS = {"emettre": ((), VIVANT), "fusionner": ((VIVANT,), FUSIONNE), "scinder": ((FUSIONNE,), VIVANT), "supprimer": ((VIVANT,), SUPPRIME)}
#: Les états d'une entrée du registre (`02` § 7.2).
ETATS = (VIVANT, FUSIONNE, SUPPRIME)


class Refus(RuntimeError):
    """Le registre ne s'écrit pas : la raison est nommée, rien n'est écrit."""


class Arret(Exception):
    """Un verdict ne s'applique pas sur l'état trouvé : rien n'est écrit (code 1 de l'importeur). Venu
    d'`importer_publication_donnees` avec le rejeu (B1a), pour que l'importeur et la lecture lèvent la même classe.

    `transitoire` (T1-B14) : l'état vu (DI-1, DI-3, DI-10, DI-13) est celui d'une opération à mi-chemin, que la lecture
    sans verrou ne peut pas distinguer d'un défaut."""

    def __init__(self, *args: object, transitoire: bool = False, cle_prise: tuple[str, str] | None = None) -> None:
        super().__init__(*args)
        self.transitoire = transitoire
        self.cle_prise = cle_prise  # M-2 : `(i, autre)`, quand `emettre i` se heurte à la clé de l'identifiant vivant `autre`


class Illisible(ValueError):
    """Le fichier du registre ne se lit pas, ou est d'une autre source : rien n'est rejoué."""


def lire_document(chemin: Path, source: str) -> tuple[Registre, dict[str, Any]]:
    """Le registre du fichier et ses clés de tête autres que `schemaVersion`, `source`, `ids`, à garder à la réécriture (F-7).
    `FileNotFoundError` passe tel quel : chaque appelant nomme l'absence à sa façon."""
    try:
        doc = json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise
    except (OSError, ValueError) as exc:
        raise Illisible(f"registre illisible ({chemin.name}) : {exc}") from exc
    try:
        if doc["schemaVersion"] != 1:
            raise ValueError("schemaVersion")
        ids = {i: Entree(e["etat"], [(c[0], c[1]) for c in e["cles"]], e.get("vers"), e.get("le")) for i, e in doc["ids"].items()}
        for i, e in ids.items():
            if e.etat not in ETATS:
                raise ValueError(f"état {e.etat!r} de {i} hors de {ETATS}")
    except (KeyError, TypeError, ValueError, IndexError, AttributeError) as exc:
        raise Illisible(f"registre illisible ({chemin.name}) : {exc!r}") from exc
    if doc.get("source") != source:
        raise Illisible(f"registre d’une autre source ({doc.get('source')!r}, attendue {source!r})")
    return Registre(source, ids), {k: v for k, v in doc.items() if k not in ("schemaVersion", "source", "ids")}


def _dit(x: Entree) -> str:
    return f"fusionné vers {x.vers}" if x.etat == FUSIONNE else "supprimé" if x.etat == SUPPRIME else "vivant"


def _exiger_cles_libres(reg: Registre, i: str, cles: list[tuple[str, str]], *, a_mi_chemin: bool = False) -> None:
    """T2-7, T3-3 (D225), T1-1 (D234) : une clé d'un autre identifiant vivant est émise pour une autre entité ; le registre
    garde par conception les clés des entrées retirées, elles ne comptent pas. `a_mi_chemin` (T2-N3, DI-2) : les clés viennent
    d'une fiche, vue entre l'écriture des survivantes d'un outil de doublons et sa fusion : l'arrêt est transitoire."""
    for c in cles:
        if autre := next((j for j, y in reg.ids.items() if j != i and y.etat == VIVANT and c in y.cles), None):
            suite = (" : si un outil de doublons a été interrompu, relancer l'outil de fusion interrompu (il écrit les survivantes "
                     "avec les clés des perdantes avant de fusionner) ; sinon, les deux fiches se disputent cette clé : les "
                     "fusionner, ou corriger le titre ou l'alias") if a_mi_chemin else ""
            raise Arret(f"emettre {i} : la clé « {c[0]} » est déjà celle de {autre} (P-03), le registre n’est pas écrit{suite}",
                        transitoire=a_mi_chemin, cle_prise=(i, autre))


def cles_nouvelles(reg: Registre, i: str, cles: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Les clés de la fiche `i` que son entrée ne porte pas encore, toutes pour un `i` absent (DI-0) : DI-2 et la scission
    ne jugent qu'elles (B-3, F2) ; une clé que l'entrée garde, et que la gardée d'une fusion porte aussi, ne refuse pas."""
    x = reg.ids.get(i)
    return [c for c in cles if x is None or c not in x.cles]


def rejouer(reg: Registre, e: dict[str, Any]) -> bool:
    """ID1 à ID4 sur `reg` : vrai si l'événement a changé l'entrée ; arrêt (P-03) si l'état du registre le refuse, ou, pour
    fusionner et scinder, si sa cible est supprimée ou fusionnée (la « cible morte » d'EVT-3 : R-7)."""
    i, t = e["id"], e["type"]
    x = reg.ids.get(i)
    if t == "emettre":
        cles = [(c[0], c[1]) for c in e["cles"]]
        if x is None:
            _exiger_cles_libres(reg, i, cles)  # T1-1 (D234) : la même règle que pour une entrée qui reçoit des clés
            reg.ids[i] = Entree(VIVANT, cles)
            return True
        if any(c in x.cles for c in cles):  # R-6 : une clé commune reconnaît l'identifiant, les autres s'ajoutent
            neuves = [c for c in cles if c not in x.cles]
            if x.etat != VIVANT:  # T2-7 : l'entrée n'existe plus, elle ne reçoit pas de clés ; T1-1 (D234) : et K8 attend « vivant »
                raise Arret(f"emettre {i} : {_dit(x)} : "
                            + ("ses clés ne s’ajoutent pas" if neuves else "une entrée retirée n’est pas émise de nouveau")
                            + " (P-03), le registre n’est pas écrit")
            _exiger_cles_libres(reg, i, neuves)
            x.ajouter_cles(neuves)
            return bool(neuves)
        raise Arret(f"emettre {i} : émis pour une autre entité (P-03) : le registre n’est pas écrit")
    depuis, vise = TRANSITIONS[t]
    if x is not None and x.etat == vise and x.vers == e.get("vers"):
        return False
    if x is not None and x.etat not in depuis:
        raise Arret(f"{t} {i} : {_dit(x)} : conflit (P-03), le registre n’est pas écrit")
    cible = reg.ids.get(e.get("vers") or e.get("depuis") or "")
    if cible is not None and cible.etat in (FUSIONNE, SUPPRIME):
        raise Arret(f"{t} {i} : sa cible « {e.get('vers') or e.get('depuis')} » est {_dit(cible)} : conflit (P-03), le registre n’est pas écrit")
    x = reg.ids.setdefault(i, Entree(vise))
    x.etat, x.vers = vise, e.get("vers")
    return True


# --- La lecture du registre en service (plan § 4.2, RF-0 à RF-7 ; la table complète au journal du plan, « ## B1a ») ---

class Lecture(NamedTuple):
    """Le registre du fichier après le rejeu du journal ; `entete` porte `jusqua` = les lignes du journal qu'il reflète."""
    registre: Registre
    entete: dict[str, Any]
    rejouees: int


def _non_suivi(depot: Path, contenu: Path) -> str | None:
    """Pourquoi le Git de `depot` ne suit pas `contenu` (un montage) ; `None` s'il le suit."""
    try:
        return None if _git(depot, "ls-files", "--", str(contenu)).strip() else "aucun fichier suivi"
    except (RuntimeError, OSError) as exc:  # F4 : `contenu` hors du dépôt, ou pas de dépôt : la raison est citée
        return str(exc)


def _lignes(journal: Path) -> list[dict[str, Any]]:
    """RF-4 : toutes les lignes du journal, chacune jugée comme `noter` l'écrit ; sans `le`. Absent : aucune ligne."""
    try:
        morceaux = journal.read_bytes().split(b"\n")
    except FileNotFoundError:
        return []
    except OSError as exc:
        raise Arret(f"{journal.name} illisible ({exc}) : {_REMEDE}") from exc
    if morceaux[-1]:
        raise Arret(f"{journal.name}, ligne {len(morceaux)} coupée (sans fin de ligne) : {_REMEDE}")
    lignes = []
    for n, octets in enumerate(morceaux[:-1], 1):
        try:
            e = json.loads(octets.decode("utf-8"))
            if not _instant_valide(e.pop("le")):
                raise ValueError("le")
            _juger(e)
        except (ValueError, KeyError, TypeError, AttributeError) as exc:  # jamais le contenu de la ligne dans le message
            raise Arret(f"{journal.name}, ligne {n} hors du schéma : {_REMEDE}") from exc
        lignes.append(e)
    return lignes


def lire(contenu: Path, journal: Path, source: str, *, depot: Path, environ: Mapping[str, str] | None = None,
         emission: bool = True) -> Lecture | None:
    """RF-0 à RF-7 : le registre de `contenu`, les lignes du journal au-delà de `jusqua` rejouées en mémoire ; rien n'est écrit.
    `None` (RF-1) : pas de registre fichier, l'appelant garde l'historique Git (`registre_courant`). La comparaison au
    disque (DI) suit, chez l'appelant."""
    chemin = contenu / NOM
    if not chemin.exists():
        if (contenu / AMORCAGE).exists():
            raise Arret(f"{NOM} absent alors que {contenu.name} est amorcé ({AMORCAGE}) : restaurer registre et journal du même instantané")
        if (pourquoi := _non_suivi(depot, contenu)) is None:
            return None
        raise Arret(f"{NOM} absent et {contenu.name} n’est pas suivi par Git ({pourquoi}) : registre faux, amorcer d’abord")
    if emission and not actif(environ):  # T1-B10 : RF-3 garde l'émission seule ; la récupération n'émet rien
        raise Arret(f"{NOM} présent, mais {VARIABLE} ne vaut pas 1 : l’émission reprendrait sans registre")
    try:
        reg, entete = lire_document(chemin, source)
    except (OSError, Illisible) as exc:
        raise Arret(f"{exc} : {_REMEDE}") from exc
    j = entete.get("jusqua")
    if type(j) is not int or j < 0:
        raise Arret(f"{NOM} : jusqua absent ou hors forme : {_REMEDE}")
    lignes = _lignes(journal)
    if j > len(lignes):
        raise Arret(f"{NOM} : jusqua {j} au-delà du journal (lignes : {len(lignes)}) : {_REMEDE}")
    for n in range(j, len(lignes)):
        try:
            rejouer(reg, lignes[n])
        except Arret as exc:
            raise Arret(f"{journal.name}, ligne {n + 1} : {exc}") from exc
    return Lecture(reg, {**entete, "jusqua": len(lignes)}, len(lignes) - j)


# --- La comparaison au disque (DI-0 à DI-13) et `consolider` (CO-0 à CO-4) ; tables complètes au journal du plan, « ## B1b » ---

ATTENTE = "RECUPERATION-EN-ATTENTE"  # `blocagePresent` de `src/publieur/dossier.ts`
VAGUE = 5  # PRIMP-D15 : plus de 5 retraits qu'aucune opération n'a annoncés, c'est la signature d'un montage vide
_RANG = {"fusionner": 0, "supprimer": 0, "scinder": 1, "emettre": 2}


def dossier_publieur(journal: Path, environ: Mapping[str, str] | None = None) -> Path:
    """Le dossier du publieur, `RECO_PUBLICATION_DOSSIER` (T1-B9 ; `dossier` de `configuration.ts`, un chemin absolu) ;
    sans elle, aucun publieur ne tourne : à côté du journal. Ses blocages s'y lisent (CO-0, la réconciliation)."""
    dossier = (os.environ if environ is None else environ).get("RECO_PUBLICATION_DOSSIER", "")
    return Path(dossier) if os.path.isabs(dossier) else journal.parent


def en_attente(journal: Path, environ: Mapping[str, str] | None = None) -> bool:
    """`RECUPERATION-EN-ATTENTE` posé dans le dossier du publieur. CO-0, et le refus des opérations du registre (B1b bis)."""
    return os.path.lexists(dossier_publieur(journal, environ) / ATTENTE)


class Differences(NamedTuple):
    """Les événements à noter, dans l'ordre du journal, et si des clés de fiches se sont ajoutées sans événement (DI-2, DI-9)."""
    evenements: list[dict[str, Any]]
    cles_neuves: bool


def _json(chemin: Path, defaut: Any = None) -> Any:
    try:
        return json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:  # une fiche effacée depuis `glob` rend `None`, qui arrête comme « pas un objet »
        return defaut
    except (OSError, ValueError) as exc:
        raise Arret(f"{chemin.name} illisible ({exc}) : réparer ce fichier") from exc


def _disque(contenu: Path, source: str) -> tuple[dict[str, list[tuple[str, str]]], dict[str, str]]:
    """Les clés de chaque fiche de `source`, et ses redirections (identifiant → cible, le préfixe `/<source>/oeuvre/` ôté)."""
    p, fiches = f"/{source}/oeuvre/", {}
    for f in sorted((contenu / "items" / source).glob("*.json")):
        try:
            fiches[f.stem] = cles_de_fiche(_json(f))
        except AttributeError as exc:
            raise Arret(f"{f.name} illisible (pas un objet) : réparer ce fichier") from exc
    table = _json(contenu / REDIRECTIONS, {})
    try:
        return fiches, {k[len(p):]: v.removeprefix(p) for k, v in table.items() if k.startswith(p)}
    except AttributeError as exc:
        raise Arret(f"{REDIRECTIONS} illisible (pas une table de textes) : réparer ce fichier") from exc


def _bout(reg: Registre, lot: Mapping[str, str], i: str) -> str:
    """Où mène `i` quand on suit `vers` à travers les entrées fusionnées du registre et les fusions du lot (T1-B1)."""
    vus = {i}
    while True:
        x = reg.ids.get(i)
        vers = lot.get(i) or (x.vers if x is not None and x.etat == FUSIONNE else None)
        if vers is None or vers in vus:
            return i
        vus.add(vers)
        i = vers


def chemin_propositions() -> Path:
    """`propositions.json` de la réconciliation, à côté de `pris-par-la-v1.json` (`reconcilier_identifiants` le réécrit)."""
    return chemin_pris().parent / "propositions.json"


def _confirmation_coupee(exc: Arret, source: str) -> Arret:
    """M-2 (25/11/2026) : `emettre i` qui se heurte à la clé de `v`, quand la proposition R-A5 `(v, i)` est dans
    `propositions.json`, est une confirmation (`reconcilier_confirmer`) coupée après S1 : l'arrêt est transitoire et nomme
    la commande qui la finit. La lecture de `propositions.json` est ici, et non dans `registre_chaine` : `reconcilier_identifiants`
    importe `registre_chaine`, qui importe ce module. Illisible, l'arrêt reste tel quel, dit au journal (F4)."""
    if exc.cle_prise is None:
        return exc
    i, v = exc.cle_prise
    try:
        chemin = chemin_propositions()
        doc = json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else {}
        proposee = doc.get("source") == source and {"ligne": "R-A5", "id": i, "rediriger": v} in doc.get("propositions", [])
    except (OSError, ValueError, TypeError, AttributeError) as exc_lecture:
        log.warning("%s illisible (%s) : l'arrêt sur la clé de %s n'est pas rapproché d'une confirmation", chemin.name, exc_lecture, v)
        return exc
    if not proposee:
        return exc
    return Arret(f"{exc} ; une confirmation R-A5 interrompue ? python tools/reconcilier_confirmer.py --source {source} {v} {i}",
                 transitoire=True, cle_prise=exc.cle_prise)


def comparer(lecture: Lecture, contenu: Path, *, annonces: Iterable[str] = ()) -> Differences:
    """DI-0 à DI-13 : les différences entre le disque et `lecture.registre`, appliquées à ce registre en mémoire par
    `rejouer` (F2) ; rien n'est écrit. `annonces` : les identifiants qu'une opération vient de fusionner ou de supprimer."""
    reg = lecture.registre
    fiches, redir = _disque(contenu, reg.source)
    evenements: list[dict[str, Any]] = []
    a_juger: list[tuple[str, Entree, str | None]] = []
    for i in sorted(set(reg.ids) | set(fiches) | set(redir)):
        x, fiche, vers = reg.ids.get(i), i in fiches, redir.get(i)
        if x is None and vers is not None:  # DI-1
            raise Arret(f"{i} : redirection depuis un identifiant jamais émis : retirer la redirection, ou une décision", transitoire=True)
        if x is not None and x.etat == SUPPRIME and (fiche or vers is not None):  # DI-12
            raise Arret(f"{i} : supprimé, mais sa fiche ou sa redirection est là : retirer la fiche ou la redirection, ou une décision")
        if fiche and vers is not None:  # DI-3, DI-10 : deux causes, deux remèdes (B2b-1 bis) ; un seul effacerait une scission
            raise Arret(f"{i} : fiche et redirection toutes deux présentes : une fusion coupée avant l'effacement de la fiche "
                        "(relancer la même fusion), ou une scission coupée entre la fiche et `revivre` (relancer la même scission)", transitoire=True)
        if x is None:  # DI-0
            evenements.append({"type": "emettre", "id": i, "cles": [list(c) for c in fiches[i]]})
        elif x.etat == VIVANT and not fiche:  # DI-4, DI-5
            evenements.append({"type": "fusionner", "id": i, "vers": vers} if vers is not None else {"type": "supprimer", "id": i})
        elif x.etat == FUSIONNE and fiche:  # DI-9
            evenements.append({"type": "scinder", "id": i, "depuis": x.vers})
        elif x.etat == FUSIONNE and vers != x.vers:  # DI-7, DI-8 : jugés plus bas, une fois les fusions du lot connues
            a_juger.append((i, x, vers))
    lot = {e["id"]: e["vers"] for e in evenements if e["type"] == "fusionner"}
    for i, x, vers in a_juger:
        bout = _bout(reg, lot, x.vers)
        if vers != bout:  # T1-B1 : `redirections_oeuvres.ajouter` raccourcit X → P en X → G quand P est fusionnée dans G
            raise Arret(f"{i} : {_dit(x)}, mais sa redirection a été " + ("retirée" if vers is None else f"changée (vers {vers})")
                        + f" à la main : la remettre vers {bout}, ou une décision")
    for e in evenements:  # F17 : le schéma de `noter`, avant toute écriture
        try:
            _juger(e)
        except ValueError as exc:
            raise Arret(f"{e['type']} {e['id']} : {exc} : réparer la fiche ou la redirection") from exc
    annoncees = set(annonces)
    if (n := sum(e["type"] in ("fusionner", "supprimer") and e["id"] not in annoncees for e in evenements)) > VAGUE:  # DI-13
        raise Arret(f"{n} retraits qu’aucune opération n’a annoncés (plus de {VAGUE}) : garde de vague, un montage vide ? rien n’est noté", transitoire=True)
    evenements.sort(key=lambda e: _RANG[e["type"]])  # tri stable : dans chaque groupe, l'ordre des identifiants
    for e in evenements:
        try:
            rejouer(reg, e)
        except Arret as exc:
            raise _confirmation_coupee(exc, reg.source) from exc
    avant = sum(len(x.cles) for x in reg.ids.values())
    for i, cles in fiches.items():  # DI-2, DI-9 : les clés de la fiche, sans événement (R-ID-4)
        _exiger_cles_libres(reg, i, cles_nouvelles(reg, i, cles), a_mi_chemin=True)  # T1-B11, T2-N3 : la règle des émissions (F2)
        reg.ids[i].ajouter_cles(cles)
    reg._index = None  # des clés et des états ont changé : l'index se refera
    return Differences(evenements, sum(len(x.cles) for x in reg.ids.values()) > avant)


def consolider(contenu: Path, journal: Path, source: str, *, depot: Path, annonces: Iterable[str] = (),
               environ: Mapping[str, str] | None = None, le: str | None = None) -> int | None:
    """CO-0 à CO-4, sous le verrou de la chaîne que tient l'appelant : les lignes notées, puis le registre réécrit avec
    `jusqua`. Rend le nombre de lignes notées ; `None` si rien n'a été lu (CO-0 « attendre », ou RF-1)."""
    if en_attente(journal, environ):  # CO-0, avant toute lecture
        return None
    lecture = lire(contenu, journal, source, depot=depot, environ=environ)
    if lecture is None:
        return None
    d = comparer(lecture, contenu, annonces=annonces)
    if not (d.evenements or d.cles_neuves or lecture.rejouees):  # CO-2
        return 0
    entete = {**lecture.entete, "jusqua": lecture.entete["jusqua"] + len(d.evenements)}
    texte = json.dumps({**lecture.registre.en_json(), **entete}, ensure_ascii=False, indent=1) + "\n"
    for e in d.evenements:  # CO-4 ; un arrêt d'ici à l'écriture du registre se rattrape par RF-5
        noter(e, le=le, chemin=journal)
    common.atomic_write_text(contenu / NOM, texte, newline="\n")
    return len(d.evenements)


def ecrire_amorcage(depot: Path, source: str, commit: str, contenu: Path) -> Registre:
    """Écrit `contenu/registre-oeuvres.json` depuis `deriver(depot, source, commit)`, avec `jusqua: 0`."""
    chemin = contenu / NOM
    if chemin.exists():
        raise Refus(f"{NOM} existe déjà dans {contenu} : il n'est jamais écrasé")
    r = deriver(depot, source, commit)
    if r.sources_vivantes:
        raise Refus(f"redirections depuis une fiche vivante : {', '.join(r.sources_vivantes)} ; registre non écrit")
    texte = json.dumps({**r.en_json(), "jusqua": 0}, ensure_ascii=False, indent=1) + "\n"
    common.atomic_write_text(chemin, texte, newline="\n")
    return r


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Le registre des identifiants de la V2, écrit à l'amorçage (PRIMP-D10).")
    p.add_argument("--ecrire", action="store_true", required=True)
    p.add_argument("--depot", required=True, type=Path)
    p.add_argument("--source", required=True)
    p.add_argument("--commit", required=True)
    p.add_argument("--contenu", required=True, type=Path)
    a = p.parse_args(argv)
    if not _COMMIT.fullmatch(a.commit) or not a.contenu.is_dir():
        sys.stderr.write("--commit : 40 hexadécimaux ; --contenu : un dossier existant\n")
        return 2
    try:
        r = ecrire_amorcage(a.depot, a.source, a.commit, a.contenu)
    except (ClonePartiel, Refus) as exc:
        sys.stderr.write(f"{exc}\n")
        return 1
    except RuntimeError as exc:  # une erreur de Git (`_git`) : commit inconnu, dépôt absent
        sys.stderr.write(f"{exc}\n")
        return 2
    print(json.dumps(r.comptes()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
