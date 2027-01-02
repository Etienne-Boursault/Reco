"""Choix d'une fiche TMDB parmi les résultats d'une recherche libre (« TEST-LIENS A », 13/12/2026).

Extrait de `enrich_tmdb.py` (plafond de 500 lignes). Les lectures réseau passent par la
fonction `lire` que reçoit l'appelant (`enrich_tmdb._tmdb_get`), pour qu'un test la remplace.

Une recherche libre n'a aucune ancre : le titre doit être STRICTEMENT égal (comme
`video_links_pipeline._resolve_from_search`, via `exact_title_candidates`), l'année tient à ±1
et une fiche sans date est refusée quand la reco a une année. Entre homonymes, le créateur
tranche, sinon aucune fiche : jamais un tirage.
"""
from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

import requests

from common import normalize_text
from enrich_creators import (
    creators_from_tv,
    director_from_movie,
    exact_title_candidates,
    remote_year,
    year_matches,
)
from music_links_matching import creator_names

#: Fiches dont on lit les crédits pour départager des homonymes : borne les appels de plus.
CREDITS_VERIFIES_MAX = 3


#: « et », « and » et « & » séparent deux créateurs (« Jonathan Nolan et Lisa Joy »), en mots entiers.
_RE_ET = re.compile(r"\s+(?:et|and|&)\s+", re.IGNORECASE)

#: Particules : jamais un nom à elles seules (« Van » ne fait pas Gus Van Sant = Dries Van Noten).
_PARTICULES = frozenset({"van", "de", "von", "der", "del", "le", "la", "di", "da", "mac", "mc"})


def _paires_de_noms(noms: str | None) -> list[tuple[str, str]]:
    """(premier mot, dernier mot) de chaque nom, pliés ; une particule seule est remplacée par ''.

    Découpe sur la virgule, « feat », « et », « and » et « & » (« TEST-LIENS A », 13/12/2026 :
    « Jonathan Nolan et Lisa Joy » contre « Jonathan Nolan »).
    """
    paires = []
    for brut in creator_names(noms):
        for nom in _RE_ET.split(brut):
            mots = normalize_text(nom).split()
            if mots:
                premier, dernier = (m if m not in _PARTICULES else "" for m in (mots[0], mots[-1]))
                paires.append((premier, dernier))
    return paires


def _accord_de_noms(creator: str | None, noms: str | None) -> bool:
    """Vrai si un nom de la reco et un nom du crédit ont le même nom de famille.

    Le dernier mot de l'un doit égaler le dernier OU le premier de l'autre (« Joon-ho Bong »
    contre « Bong Joon-ho ») ; deux prénoms égaux ne suffisent pas (« Gus Van Sant » ne
    s'accorde pas avec « Gus Dupont »).
    """
    for p1, d1 in _paires_de_noms(creator):
        for p2, d2 in _paires_de_noms(noms):
            if (d1 and d1 in (d2, p2)) or (d2 and d2 == p1):
                return True
    return False


def _createur_accorde(lire: Callable[..., Any], session: requests.Session, kind: str,
                      tmdb_id: str, creator: str, *, api_key: str | None, strict: bool) -> bool | None:
    """Vrai si le créateur de la reco est celui de la fiche ; None si les crédits n'ont pas pu être lus.

    None (panne passagère en mode non strict) n'est ni un accord ni un refus : l'appelant ne le
    garde pas en cache, la fiche pourra être relue à la requête suivante.
    """
    if kind == "movie":
        data = lire(session, f"/movie/{tmdb_id}/credits", api_key=api_key, strict=strict)
        noms = director_from_movie(data or {})
    else:
        data = lire(session, f"/tv/{tmdb_id}", api_key=api_key, strict=strict)
        noms = creators_from_tv(data or {})
    if data is None:
        return None
    return _accord_de_noms(creator, noms)


def candidat_sur(lire: Callable[..., Any], session: requests.Session, kind: str,
                 results: list[dict], title: str, year: int | None, creator: str | None,
                 *, api_key: str | None, strict: bool, credits_lus: dict[str, bool]) -> str | None:
    """Fiche qui tient titre strict, année et, entre homonymes, créateur ; None sinon, jamais un tirage.

    Crédits lus pour les `CREDITS_VERIFIES_MAX` premiers homonymes au plus. Plusieurs
    homonymes sans créateur pour les départager : None.
    """
    tenus = [r for r in exact_title_candidates(title, results)
             if year_matches(year, remote_year(r)) and not (year and remote_year(r) is None)]
    if not tenus:
        return None
    if len(tenus) == 1:
        return str(tenus[0]["id"])
    if not creator:
        return None
    for r in tenus[:CREDITS_VERIFIES_MAX]:
        cle = f"{kind}/{r['id']}"
        if cle not in credits_lus:
            accord = _createur_accorde(lire, session, kind, str(r["id"]), creator,
                                       api_key=api_key, strict=strict)
            if accord is None:  # lecture ratée : ni accord ni refus mémorisé
                continue
            credits_lus[cle] = accord
        if credits_lus[cle]:
            return str(r["id"])
    return None
