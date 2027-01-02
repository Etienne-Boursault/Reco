"""bord_clics.py — la table d'états d'un clic du `/bord`, côté chaîne : ce qu'on en décide (BV-4b-1, T2).

Plan de BV-4b, version 2 du 9/12/2026, § 2 ; constats 1, 2, 5, 7, 8, 12 et 14 de la relecture du plan (9/12/2026). Le site
remet à la chaîne les clics d'Étienne dans la réponse de son envoi (`remises.json`, la dernière liste remise, écrasée) ; deux
types : `youtube-fait` (cible : un guid) et `retirer-lien` (cible : une adresse). Ce module ne fait que DÉCIDER : une
fonction pure par décision, qui prend l'état lu et rend une issue. Il n'écrit ni case, ni carte, ni `remises.json`, et ne poste
rien : T3 (envoi), T4 (étape `bord-clics` du tour) et T5 (bloc `reseaux`) l'appellent.

L'ISSUE
-------
`Issue(etat, raison, appliquer)` : `etat` est ce que le rapport dit au site (`appliquee`, `refusee`, `en-attente-publication`,
les états de `ETAT_APRES_RENDU` de `src/lib/bord/actions.mjs`) ; `None` veut dire ATTENDRE : aucun rapport, le clic reste à
faire. `appliquer` nomme l'écriture que l'appelant doit faire (`CASE_YOUTUBE` au bord, `ECARTER_LIEN` au tour) ; l'appelant
relit l'état juste avant (F17). Deux acteurs : `BORD` (le service `bord`, toutes les 30 min, ou `bord-v2.sh` à la main) et
`TOUR` (l'étape `bord-clics`, ou `atelier` à la main) : une carte ne s'écrit ni depuis le service `bord` (garde G5) ni derrière
le cache de la relecture (Q-B4b-1, option A), donc `retirer-lien` s'écrit au tour seul.

« ENCORE PUBLIÉE » A UNE SOURCE : LE DERNIER RAPPORT DE LIENS (constat 2)
------------------------------------------------------------------------
Aucun fichier du publieur ne porte les liens. `Etat.morts` est le dernier rapport (`{adresse: ids des recos}`) ; `None` dit
« aucun rapport lisible » : l'issue est alors ATTENDRE, ni `appliquee` ni état dérivé (F4 : jamais un défaut muet).
`etats_derives` : un clic `faite` que le rapport liste encore doit rester « en attente de publication » (sinon son bouton
revient, `lecture-clics.ts`).

L'IDENTIFIANT D'UN CLIC (constat 8, F1)
---------------------------------------
`empreinte` rend `sha256(type + NUL + cible)[:16]`, comme `empreinte` d'`actions.mjs` ; `cible_valide` rend le verdict de
`cibleValide`. Les deux sont comparées au vrai code du site par `tests/fixtures/bord/empreintes-clics.json`
(`tests/bord/empreinteClic.test.ts`). Une entrée de `remises.json` dont l'id n'est pas l'empreinte de son type et de sa cible
est écartée avec une ligne au journal : elle ne reçoit aucun rapport.

LA RÈGLE « RETIRABLE » (F2)
---------------------------
`raison_non_retirable` / `retirable` (avec `portees`, revue de BV-4b-1, tour 1, constat 11) : la seule règle pour le bouton (T6 la branche dans `bord_contenu` à la place de
`RETIRABLE`) et pour l'application. raccourci : l'adresse se juge comme `new URL` du site pour les formes courantes (schéma
`http` ou `https` et hôte) ; `https:example.org` (sans barres), que le site accepte, est refusé ici, du côté sûr : le clic
serait refusé, jamais appliqué à tort.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, NamedTuple
from urllib.parse import urlsplit

from bord_propre import propre

log = logging.getLogger("reco.bord_clics")

VARIABLE = "RECO_BORD_CLICS"  # l'interrupteur (BV-4b-1, T3) : coupé par défaut, allumé par la valeur exacte « 1 »
YOUTUBE = "youtube-fait"
RETIRER = "retirer-lien"
TYPES = (YOUTUBE, RETIRER)
BORD = "bord"
TOUR = "tour"
APPLIQUEE = "appliquee"
REFUSEE = "refusee"
EN_ATTENTE = "en-attente-publication"
CASE_YOUTUBE = "cocher-youtube"
ECARTER_LIEN = "ecarter-lien"
RAISON_MAX = 120  # `raison` d'une entrée de `actions` du résumé
RAISON_REPLI = "raison non affichable"
_CIBLE_MAX = 500
_GUID_MAX = 120
_CONTROLE = re.compile(r"[\x00-\x1f\x7f]")


class Clic(NamedTuple):
    """Une entrée de `remises.json` : l'identifiant (empreinte du type et de la cible), le type, la cible."""

    id: str
    type: str
    cible: str


class Issue(NamedTuple):
    """`etat` : ce que le rapport dit (`None` : attendre, aucun rapport) ; `appliquer` : l'écriture à faire, ou `None`."""

    etat: str | None
    raison: str | None = None
    appliquer: str | None = None


ATTENDRE = Issue(None)


@dataclass(frozen=True)
class Etat:
    """L'état lu, tel que l'appelant le donne. Chaque champ dit « inconnu » par `None` ou par son état, jamais par une liste vide."""

    reseaux: Mapping[str, Any] | None = None  # le bloc `reseaux` du résumé ; `None` : nul ou illisible
    fichier_reseaux: str = "ok"  # `reseaux.json` : « ok », « illisible » (jamais écrasé) ou « verrou » (pris)
    morts: Mapping[str, Sequence[str]] | None = None  # dernier rapport de liens : adresse -> ids des recos ; `None` : aucun lisible
    ecartees: Collection[str] = field(default_factory=frozenset)  # adresses dans `linksRejected` d'une carte prise
    portees: Collection[str] = field(default_factory=frozenset)  # adresses portées par une carte prise de l'œuvre


def actif(env: Mapping[str, str] | None = None) -> bool:
    """L'interrupteur des clics du `/bord` : une seule lecture, pour le résumé, la garde C6, l'envoi et (T4, T6) le tour et le bouton."""
    return (os.environ if env is None else env).get(VARIABLE) == "1"


def _unites(texte: str) -> int:
    """Longueur en unités UTF-16 : celle que compte `cible.length` du site."""
    return len(texte.encode("utf-16-le", "surrogatepass")) // 2


def _adresse_http(cible: str) -> bool:
    try:
        morceaux = urlsplit(cible)
    except ValueError:
        return False
    return morceaux.scheme in ("http", "https") and bool(morceaux.netloc)


def empreinte(type_: str, cible: str) -> str:
    """L'identifiant d'un clic : `empreinte` d'`actions.mjs` (constat 8, F1)."""
    return hashlib.sha256(f"{type_}\0{cible}".encode()).hexdigest()[:16]


def cible_valide(type_: str, cible: Any) -> bool:
    """`cibleValide` d'`actions.mjs` : la forme de la cible, par type."""
    if type_ not in TYPES or not isinstance(cible, str) or not 1 <= _unites(cible) <= _CIBLE_MAX or _CONTROLE.search(cible):
        return False
    return _unites(cible) <= _GUID_MAX if type_ == YOUTUBE else _adresse_http(cible)


def raison_non_retirable(url: str, recos: Sequence[str], portees: Collection[str]) -> str | None:
    """Pourquoi ce lien n'a pas de bouton « retirer » ; `None` s'il est retirable. Une seule règle (F2, constats 12 et 11 de la table).

    `portees` : les adresses qu'une carte prise (ou la fiche) d'une œuvre citante porte (revue de BV-4b-1, tour 1, constat 11) : le
    bouton ne se montre pas pour un clic que le tour ne pourrait pas appliquer.
    """
    if not cible_valide(RETIRER, url):
        return "adresse que le clic refuse"
    if not recos:
        return "aucune reco ne cite ce lien"
    if url not in portees:  # une adresse du rapport vient d'une carte : « aucune » est un état qu'il faut dire, jamais un bouton muet
        return "adresse portée par aucune carte prise de l'œuvre"
    return None


def retirable(url: str, recos: Sequence[str], portees: Collection[str]) -> bool:
    return raison_non_retirable(url, recos, portees) is None


# --- `remises.json` -------------------------------------------------------------------------------------------------

def valider_remises(brut: Any) -> list[Clic]:
    """Les clics de la liste remise ; une entrée de forme fausse ou dont l'id n'est pas l'empreinte est écartée (journal)."""
    if not isinstance(brut, list):
        log.warning("remises : le fichier n'est pas une liste, aucun clic lu")
        return []
    clics: dict[str, Clic] = {}
    for entree in brut:
        ok = (isinstance(entree, dict) and all(isinstance(entree.get(k), str) for k in ("id", "type", "cible"))
              and cible_valide(entree["type"], entree["cible"]) and entree["id"] == empreinte(entree["type"], entree["cible"]))
        if not ok:
            log.warning("remises : une entrée de forme fausse ou d'identifiant faux est écartée")
            continue
        clics.setdefault(entree["id"], Clic(entree["id"], entree["type"], entree["cible"]))
    return list(clics.values())


def lire_remises(chemin: Path, *, strict: bool = False) -> list[Clic]:
    """`remises.json` ; absent : liste vide (journal, `info`) ; illisible ou qui n'est pas une liste : liste vide et `warning`.

    `strict` (BV-4b-1, revue, tour 2, constat 7) : un fichier illisible ou qui n'est pas une liste LÈVE (`OSError` ou `ValueError`) au lieu
    de se confondre avec « aucun clic » ; seul le fichier absent reste une liste vide. L'étape `bord-clics` en tire son code 3.
    """
    try:
        brut = json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:
        log.info("remises : %s absent, aucun clic à juger", chemin.name)
        return []
    except (OSError, ValueError) as exc:
        if strict:
            raise
        log.warning("remises : %s illisible (%s), aucun clic à juger", chemin.name, type(exc).__name__)
        return []
    if strict and not isinstance(brut, list):
        raise ValueError(f"{chemin.name} n'est pas une liste")
    return valider_remises(brut)


def instant(texte: object) -> datetime | None:
    """L'instant ISO avec fuseau que dit `texte` ; `None` s'il manque, est illisible ou n'a pas de fuseau."""
    try:
        valeur = datetime.fromisoformat(texte) if isinstance(texte, str) else None
    except ValueError:
        return None
    return valeur if valeur is not None and valeur.tzinfo is not None else None


def vus(brut: Any) -> dict[str, str]:
    """`{id: vu}` d'un `remises.json` déjà lu (liste d'entrées) ; vide si ce n'est pas une liste. `vu` : l'instant de première réception."""
    entrees = brut if isinstance(brut, list) else []
    return {e["id"]: e["vu"] for e in entrees if isinstance(e, dict) and isinstance(e.get("id"), str) and instant(e.get("vu"))}


def vus_du_fichier(chemin: Path) -> dict[str, str]:
    """`vus` du fichier `chemin` ; vide s'il manque ou ne se lit pas (l'appelant traite alors chaque `vu` comme inconnu)."""
    try:
        return vus(json.loads(chemin.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return {}


ETAPE_TOUR = "bord-clics"  # l'étape du tour qui applique les clics (T4) : son passage borne l'attente d'un `retirer-lien`


def debuts_des_passages_lances(passages: Any) -> list[datetime]:
    """Les débuts des passages du tour où l'étape `bord-clics` a tourné ; vide si le bloc `passages` du résumé est inconnu."""
    liste = passages.get("liste") if isinstance(passages, dict) else None
    debuts = (instant(p.get("debut")) for p in liste or () if isinstance(p, dict) and ETAPE_TOUR in (p.get("lancees") or ()))
    return [d for d in debuts if d is not None]


def passage_apres(vu: datetime, debuts: Sequence[datetime]) -> bool:
    """Un passage où l'étape a tourné a commencé à `vu` ou après : le clic `retirer-lien` qui attend a eu son tour.

    La seule règle de « sans suite », partagée par l'envoi (l'alerte) et la sonde du tour (ne plus arrêter la relecture ; revue de
    BV-4b-1, tour 2, constat 2, relecture, F2).
    """
    return any(debut >= vu for debut in debuts)


# --- La table d'états -----------------------------------------------------------------------------------------------

def _youtube(guid: str, etat: Etat) -> Issue:
    episodes = etat.reseaux.get("episodes") if isinstance(etat.reseaux, Mapping) else None
    if not isinstance(episodes, list):  # nul ou illisible : « inconnu » n'est pas « absent » (F4)
        return ATTENDRE
    episode = next((e for e in episodes if isinstance(e, Mapping) and e.get("guid") == guid), None)
    if episode is None:
        return Issue(REFUSEE, "épisode plus à l'affiche")
    youtube = episode.get("youtube")
    case = youtube.get("etat") if isinstance(youtube, Mapping) else None
    if case == "fait":  # déjà cochée, ou commentaire vu publié : date inchangée, rien à écrire
        return Issue(APPLIQUEE)
    if case != "a-faire":  # `cibleProposee` du site : le bouton n'existe que pour « à faire »
        return Issue(REFUSEE, "commentaire non proposé par le résumé")
    if etat.fichier_reseaux != "ok":  # illisible : jamais écrasé ; verrou pris : au passage suivant
        return ATTENDRE
    return Issue(APPLIQUEE, None, CASE_YOUTUBE)


def _retrait(url: str, etat: Etat) -> Issue:
    """L'issue du bord ; `appliquer` posé seulement pour le tour (la ligne « à écarter »)."""
    if etat.morts is None:
        return ATTENDRE
    ecartee = url in etat.ecartees
    if url not in etat.morts:
        return Issue(APPLIQUEE) if ecartee else Issue(REFUSEE, "plus morte au dernier contrôle")
    if ecartee:
        return Issue(EN_ATTENTE)
    raison = raison_non_retirable(url, etat.morts[url], etat.portees)
    if raison is not None:
        return Issue(REFUSEE, raison)
    return Issue(None, None, ECARTER_LIEN)


def juger(clic: Clic, acteur: str, etat: Etat) -> Issue:
    """L'issue d'un clic pour cet acteur (`BORD` ou `TOUR`) sur l'état lu. Pure : l'appelant applique, rapporte, relit avant d'écrire."""
    if acteur not in (BORD, TOUR):
        raise ValueError(f"acteur inconnu : {acteur}")
    if clic.type not in TYPES:
        return Issue(REFUSEE, "type de clic inconnu") if acteur == BORD else ATTENDRE
    if clic.type == YOUTUBE:
        return _youtube(clic.cible, etat) if acteur == BORD else ATTENDRE
    issue = _retrait(clic.cible, etat)
    if acteur == TOUR:
        return issue if issue.appliquer else ATTENDRE
    return issue._replace(appliquer=None)  # une carte ne s'écrit pas depuis le service `bord`


def _entree(id_: str, etat: str, raison: str | None) -> dict[str, Any]:
    return {"id": id_, "etat": etat, "raison": None if raison is None else propre(raison, RAISON_MAX, RAISON_REPLI), "pr": None}


def rapports(remises: Sequence[Clic], issues: Mapping[str, Issue]) -> list[dict[str, Any]]:
    """Un rapport par clic de `remises` dont l'issue n'est pas « attendre » ; jamais pour un id que `remises` ne porte pas."""
    return [_entree(c.id, i.etat, i.raison) for c in remises if (i := issues.get(c.id)) is not None and i.etat is not None]


def etats_derives(morts: Mapping[str, Sequence[str]] | None, ecartees: Collection[str], deja: Collection[str]) -> list[dict[str, Any]]:
    """Un état « en attente de publication » par adresse du dernier rapport déjà écartée par une carte prise, sauf les clics déjà rapportés.

    Sans rapport lisible : rien. Sur un clic `faite`, il n'acquitte rien (`acquitter` ne change qu'un `demandee` remis) ;
    il empêche seulement le bouton de revenir.
    """
    if morts is None:
        return []
    ids = ((empreinte(RETIRER, url), url) for url in morts if url in ecartees and cible_valide(RETIRER, url))
    return [_entree(id_, EN_ATTENTE, None) for id_, _ in ids if id_ not in deja]
