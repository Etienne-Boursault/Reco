"""rapprochement_bandeaux.py — la marque du rapprochement des bandeaux de l'écran, et la règle de ce qui est dû.

Décision d'Étienne du 1/12/2026, « R1 A » (19 h 47) : l'audio et l'écran vont en parallèle. L'extraction de l'audio
n'attend plus la lecture des bandeaux ; le rapprochement (la réécoute autour des bandeaux sans carte) devient une étape
à part, lancée à chaque passage dès qu'un épisode est extrait et que ses bandeaux sont lus.

La marque retient, pour chaque **bandeau** déjà vu (et non pour chaque groupe : `cartes_bandeaux.classer` refait les
groupes à chaque passage, face aux cartes du moment, donc un geste d'Étienne sur une carte changerait l'empreinte d'un
groupe et relancerait un appel payé), son état, ses essais, l'heure du dernier essai, la cause, la carte créée et la
reco retenue tant que sa carte reste à créer. Un bandeau vu n'est jamais redemandé, même libéré ensuite par un geste
d'Étienne. Seuls rouvrent la question un bandeau neuf (fichier relu) et une transcription changée.

Le fichier de l'épisode est `tools/output/rapprochement/<source>/<slugify(guid)>.json`, écrit en entier et
atomiquement (`common.write_json_if_changed`), seulement sous le verrou de la chaîne : jamais dans l'état de la chaîne
(que chaque étape réécrit), ni dans le fichier de bandeaux (qui a le format de la copie de la V2).

États d'un bandeau vu :
- en cours de vie : `en-cours` (écrit avant l'appel payant), `echec`, `a-creer` (la reco est retenue, sa carte reste à
  créer : le passage dû suivant refait la seule création, sans appel) ;
- définitifs : `couvert` (une carte le couvre déjà, écrit sans appel), `promo`, `sans_transcription`, `vide`,
  `refusees`, `couverte`, `creee`, `abandon`.

`dus` est la seule règle de ce qui reste à faire : l'étape et la sonde s'en servent toutes deux, avec leur horloge.
Un essai se rouvre au bout d'une heure ; au troisième, le bandeau est abandonné. Une heure illisible, sans fuseau ou
dans le futur compte comme échue : le compte des essais borne tout.

Ce module n'importe ni l'extraction ni la page : ils chargent ce que la page de relecture ne doit pas charger.
"""
from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import common
from common import log

VERSION = 1
ESSAIS_MAX = 3
DELAI = timedelta(hours=1)  # entre deux essais d'un même bandeau
EN_COURS_DE_VIE = ("en-cours", "echec", "a-creer")
DEFINITIFS = ("couvert", "promo", "sans_transcription", "vide", "refusees", "couverte", "creee", "abandon")
ETATS = (*EN_COURS_DE_VIE, *DEFINITIFS)


class MarqueAbimee(Exception):
    """La marque est illisible alors qu'une marque abîmée a déjà été mise de côté : jamais remise à zéro une seconde
    fois (un appel payé de plus par passage). L'épisode est sauté et la panne dite."""


@dataclass
class Marque:
    """La marque d'un épisode, telle que lue : `empreinte` est celle de la transcription d'aujourd'hui, `entrees` ce qui
    est retenu (clé de bandeau -> état), `ecarter` vrai quand le fichier est illisible et doit être mis de côté
    (`ecarter()`), ce que la lecture ne fait pas : la sonde lit sans rien écrire."""
    empreinte: str
    entrees: dict[str, dict[str, Any]] = field(default_factory=dict)
    ecarter: bool = False


# ===== le fichier ==============================================================
def chemin(source_id: str, guid: str) -> Path:
    return common.OUTPUT_DIR / "rapprochement" / source_id / f"{common.slugify(guid)}.json"


def _abimee(source_id: str, guid: str) -> Path:
    c = chemin(source_id, guid)
    return c.with_name(c.name + ".abimee")


def cle(bandeau: dict[str, Any]) -> str:
    """Un bandeau du fichier de bandeaux : son début, sa fin, son titre et son accès."""
    return json.dumps([bandeau["debut"], bandeau["fin"], bandeau["titre"], bandeau["acces"]], ensure_ascii=False)


def empreinte_transcription(source_id: str, guid: str) -> str:
    """Lève `OSError` si la transcription ne se lit pas : sans elle, aucune marque ne se juge."""
    return hashlib.sha256(common.transcript_path_for(source_id, guid).read_bytes()).hexdigest()


def _valide(donnees: Any) -> bool:
    return (isinstance(donnees, dict) and donnees.get("v") == VERSION and isinstance(donnees.get("transcription"), str)
            and isinstance(donnees.get("bandeaux"), dict)
            and all(isinstance(e, dict) and e.get("etat") in ETATS and type(e.get("essais")) is int and e["essais"] >= 0
                    for e in donnees["bandeaux"].values()))


def inscrit(source_id: str, guid: str) -> bool:
    """L'épisode a une marque (lisible ou non : une marque abîmée se met de côté, elle ne désinscrit pas)."""
    return chemin(source_id, guid).is_file()


def lire(source_id: str, guid: str) -> Marque:
    """La marque, vide si elle manque ou si la transcription a changé (la marque repart de zéro, en mémoire : le
    prochain `ecrire` la remplace). Illisible ou hors forme : `ecarter` est vrai, et rien n'est écrit. Lève `OSError`
    (fichier ou transcription inaccessibles : l'épisode est « inconnu », jamais remis à zéro) et `MarqueAbimee`."""
    empreinte = empreinte_transcription(source_id, guid)
    c = chemin(source_id, guid)
    if not c.exists():
        return Marque(empreinte)
    try:
        donnees = common.read_json(c)
    except ValueError:  # JSON ou UTF-8 illisible ; une erreur d'accès (`OSError`) remonte
        donnees = None
    if not _valide(donnees):
        if _abimee(source_id, guid).exists():
            raise MarqueAbimee(f"marque illisible ({c.name}), déjà mise de côté une fois ({c.name}.abimee)")
        return Marque(empreinte, ecarter=True)
    return Marque(empreinte, donnees["bandeaux"] if donnees["transcription"] == empreinte else {})


def ecrire(source_id: str, guid: str, marque: Marque) -> None:
    common.write_json_if_changed(chemin(source_id, guid), {
        "v": VERSION, "transcription": marque.empreinte, "bandeaux": marque.entrees})


def inscrire(source_id: str, guid: str) -> None:
    """Crée la marque vide si elle manque, et ne touche jamais à une marque qui existe. Lève `OSError` : l'épisode n'est
    alors pas extrait."""
    if not chemin(source_id, guid).exists():
        ecrire(source_id, guid, Marque(empreinte_transcription(source_id, guid)))


def ecarter(source_id: str, guid: str) -> None:
    """Met la marque illisible de côté (`.abimee`) et repart d'une marque vide, dite au journal. Si l'écriture de la
    nouvelle marque échoue, l'ancienne est remise en place (l'épisode ne se désinscrit pas) et l'erreur remonte."""
    c, abimee = chemin(source_id, guid), _abimee(source_id, guid)
    if abimee.exists():
        raise MarqueAbimee(f"marque illisible ({c.name}), déjà mise de côté une fois ({abimee.name})")
    vide = Marque(empreinte_transcription(source_id, guid))
    os.replace(c, abimee)
    try:
        ecrire(source_id, guid, vide)
    except OSError:
        os.replace(abimee, c)
        raise
    log.warning("Rapprochement de %s : marque illisible mise de côté (%s), l'épisode repart sans bandeau vu",
                guid, abimee.name)


def noter(marque: Marque, bandeau: dict[str, Any], etat: str, *, essais: int, maintenant: datetime, cause: str = "",
          carte: str | None = None, reco: dict[str, Any] | None = None) -> None:
    """Retient l'état d'un bandeau, en mémoire : `ecrire` l'écrit."""
    marque.entrees[cle(bandeau)] = {"etat": etat, "essais": essais, "dernier": maintenant.isoformat(), "cause": cause,
                                    "carte": carte, "reco": reco}


# ===== ce qui est dû ===========================================================
@dataclass
class Dus:
    """Les rangs (dans la liste `lus` du fichier de bandeaux), rangés par ce qu'il faut en faire :
    - `a_voir` : jamais vus, ou dont l'essai est dû. L'étape les range ensuite : couverts par une carte (`couvert`,
      écrit sans appel) ou libres (demandés) ; la sonde, qui ne classe pas, y voit toujours un appel ou une écriture ;
    - `a_creer` : la création seule d'une reco retenue, sans appel ;
    - `a_abandonner` : trois essais faits, `abandon` s'écrit sans appel ;
    - `attendre` : un essai trop récent, rien n'est écrit ;
    - `vus` : définitifs, jamais redemandés."""
    a_voir: list[int] = field(default_factory=list)
    a_creer: list[int] = field(default_factory=list)
    a_abandonner: list[int] = field(default_factory=list)
    attendre: list[int] = field(default_factory=list)
    vus: list[int] = field(default_factory=list)

    def travail(self) -> bool:
        """Un appel ou une écriture à faire (attendre et vus n'en sont pas)."""
        return bool(self.a_voir or self.a_creer or self.a_abandonner)


def _echu(dernier: Any, maintenant: datetime) -> bool:
    """Le dernier essai date d'au moins `DELAI`. Illisible, sans fuseau ou dans le futur : échu."""
    try:
        ecart = maintenant - datetime.fromisoformat(dernier)
    except (TypeError, ValueError):
        return True
    return not timedelta(0) <= ecart < DELAI


def dus(lus: list[dict[str, Any]], marque: Marque, maintenant: datetime) -> Dus:
    """Ce qui est dû pour les bandeaux `lus` d'un fichier `lu`, face à la marque, à l'instant `maintenant` (aware)."""
    rangs = Dus()
    for rang, bandeau in enumerate(lus):
        entree = marque.entrees.get(cle(bandeau))
        if entree is None:
            rangs.a_voir.append(rang)
        elif entree["etat"] in DEFINITIFS:
            rangs.vus.append(rang)
        elif entree["essais"] >= ESSAIS_MAX:
            rangs.a_abandonner.append(rang)
        elif not _echu(entree.get("dernier"), maintenant):
            rangs.attendre.append(rang)
        else:
            (rangs.a_creer if entree["etat"] == "a-creer" else rangs.a_voir).append(rang)
    return rangs
