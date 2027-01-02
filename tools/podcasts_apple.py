"""Cherche un podcast sur Apple Podcasts (iTunes Search) : un lien sûr, ou une raison nommée.

T1 de la PR « liens à la source » (plan `pr-liens-sources.md`, § 4). Le module prend un
titre, un créateur et un type ; il rend une `Resolution` (le lien, ou la raison du refus).
Il ne lit aucune reco et n'écrit rien : le branchement dans la finalisation est la tranche T2.

Décisions d'Étienne, 14/12/2026 :
- « ROBOTS C » : tout est permis ; l'API iTunes Search, que le `robots.txt` d'Apple
  restreint pourtant, reste appelée, sans contourner aucune protection.
- « POEMES B » : « Le but est que ce projet puisse servir à d'autres projets ». Le module
  n'importe donc rien de Reco, hors des comparateurs communs (`music_links_clients.get_json`,
  `music_links_matching`, `common.normalize_text`, `youtube_music_links.sans_parenthese`,
  `wikidata_matching` pour `Resolution`, `Lien` et les raisons).

Règles (R1, R3, R17 du plan : pas de lien plutôt qu'un faux) :
- le titre est strict (`titles_match_strict`), sinon lâche (sans parenthèse, ou la partie avant
  « - », « : » ou « , ») ; **et** l'auteur Apple s'accorde au créateur. L'accord par « & » ne joue
  qu'une fois le titre vérifié. Mesure du 14/12 (M1) : « Émotions (au travail) » et « Émotions, un
  podcast pour… » (Louie Media) s'accordent toutes deux au titre « Émotions » ; la forme lâche
  coupée avant la virgule les met à égalité, d'où le refus ambigu, et non plus la seule fiche à
  parenthèse. Une forme stricte ne prime pas sur une forme lâche (décision T1) ;
- plusieurs fiches distinctes d'accord : refus ; une adresse d'épisode (`?i=`) : refus ;
- sans créateur : seul un titre strict, unique, d'au moins trois mots hors articles ;
- une panne (403, 5xx, coupure : `get_json` rend `None`) n'est pas une absence
  (`resultCount: 0`) : elle rend `RAISON_HTTP_ERROR`, et l'appelant arrête la source.
"""
from __future__ import annotations

import re
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import parse_qs, urlsplit

import requests

from common import log, normalize_text
from music_links_clients import get_json
from music_links_matching import (
    ITUNES_BASE,
    REASON_NO_CREATOR,
    artist_matches_collaborator,
    artist_matches_creator,
    titles_match_strict,
)
from wikidata_matching import (
    RAISON_AMBIGUOUS,
    RAISON_HTTP_ERROR,
    RAISON_NO_ENTITY,
    RAISON_OK,
    RAISON_TYPE_UNSUPPORTED,
    RAISON_UNREADABLE,
    Lien,
    Resolution,
)
from youtube_music_links import sans_parenthese

TYPE_PODCAST = "podcast"
RAISON_AUTEUR = "author-mismatch"
RAISON_EPISODE = "episode"
RAISON_SANS_CREATEUR = REASON_NO_CREATOR
PREUVE_TITRE_AUTEUR = "titre+auteur"
PREUVE_TITRE_SEUL = "titre"
#: Pause après chaque appel : iTunes répond 403 au-delà de quelques appels par minute.
PAUSE_S = 3.0
LIMITE = 10
MOTS_MIN_SANS_CREATEUR = 3
ARTICLES = frozenset({"le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "the", "a", "an"})

_RE_FICHE = re.compile(r"^/(?:[a-z]{2}/)?podcast/(?:[^/]+/)?id\d+$")


def _fiche(resultat: Any) -> tuple[str, str, str, bool] | None:
    """(adresse nettoyée, nom, auteur, est un épisode), ou None si la fiche est inutilisable."""
    if not isinstance(resultat, dict):
        return None
    brute = urlsplit(str(resultat.get("collectionViewUrl") or ""))
    if brute.scheme != "https" or brute.netloc != "podcasts.apple.com" or not _RE_FICHE.match(brute.path):
        log.warning("  Apple Podcasts : fiche sans adresse exploitable (%s)", resultat.get("collectionName"))
        return None
    adresse = f"https://podcasts.apple.com{brute.path}"
    return (adresse, str(resultat.get("collectionName") or ""),
            str(resultat.get("artistName") or ""), "i" in parse_qs(brute.query))


def _titre_lache(titre: str, nom: str) -> bool:
    """Le nom d'Apple, sans parenthèse ou coupé avant « - », « : » ou « , », égale le titre."""
    formes = (sans_parenthese(nom), nom.split(" - ")[0], nom.split(":")[0], nom.split(",")[0])
    return any(titles_match_strict(titre, forme) for forme in formes)


def _mots(titre: str) -> int:
    return sum(1 for mot in normalize_text(titre).split() if mot not in ARTICLES)


def _refus(raison: str, detail: str = "") -> Resolution:
    return Resolution((), raison, detail=detail)


def chercher(session: requests.Session, titre: str, createur: str | None, type_: str,
             *, pause: Callable[[float], None] = time.sleep) -> Resolution:
    """Le lien Apple Podcasts de ce titre et de ce créateur, ou la raison du refus."""
    if type_ != TYPE_PODCAST:
        return _refus(RAISON_TYPE_UNSUPPORTED, type_)
    donnees = get_json(session, f"{ITUNES_BASE}/search",
                       {"term": titre, "entity": "podcast", "country": "FR", "limit": LIMITE})
    pause(PAUSE_S)
    if donnees is None:
        return _refus(RAISON_HTTP_ERROR, "iTunes Search n'a pas répondu")
    resultats = donnees.get("results")
    if not isinstance(resultats, list):
        return _refus(RAISON_UNREADABLE, "iTunes Search : pas de liste de résultats")
    # Une fiche vue deux fois compte une fois ; l'épisode reste distinct de l'émission.
    fiches = {(f[0], f[3]): f for f in map(_fiche, resultats) if f}.values()
    if createur:
        titrees = [f for f in fiches if titles_match_strict(titre, f[1]) or _titre_lache(titre, f[1])]
        if not titrees:
            return _refus(RAISON_NO_ENTITY)
        d_accord = [f for f in titrees
                    if artist_matches_creator(f[2], createur) or artist_matches_collaborator(f[2], createur)]
        if not d_accord:
            return _refus(RAISON_AUTEUR, "auteurs Apple : " + " ; ".join(sorted({f[2] for f in titrees})))
        preuve = PREUVE_TITRE_AUTEUR
    else:
        d_accord = [f for f in fiches if titles_match_strict(titre, f[1])]
        if not d_accord:
            return _refus(RAISON_NO_ENTITY)
        preuve = PREUVE_TITRE_SEUL
    if any(f[3] for f in d_accord):
        return _refus(RAISON_EPISODE, d_accord[0][0])
    if len(d_accord) > 1:
        return _refus(RAISON_AMBIGUOUS, f"{len(d_accord)} fiches d'accord")
    if not createur and _mots(titre) < MOTS_MIN_SANS_CREATEUR:
        return _refus(RAISON_SANS_CREATEUR, titre)
    adresse, nom, _, _ = d_accord[0]
    return Resolution((Lien("apple-podcasts", "streaming", "neutral", "Apple Podcasts", adresse),),
                      RAISON_OK, preuve=preuve, detail=nom)
