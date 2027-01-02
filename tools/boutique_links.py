"""Réseau et boucle de la passe « boutique » : Steam, pour les jeux seuls.

Les livres n'y sont plus (PR 4 des liens, T3b, 14/12/2026) : Google Books, Open
Library et Place des Libraires (dont la recherche répond 403) sont retirés, et la
source « Livres » de `sources_liens` les cherche seule. Un livre qui arrive ici
n'est ni vu ni compté (`type_servi` ne le reconnaît pas).

Les décisions sont dans `boutique_matching` (aucun réseau) ; ici on interroge,
on résout, on écrit. Même découpage que `wikidata_matching` / `wikidata_links`.

TOUT LE RÉSEAU PASSE PAR `_demander`
------------------------------------
Un seul point de sortie, pour qu'un test puisse le neutraliser d'un seul coup
(cf. `tests/enrich_boutique_links/conftest.py`). Le dépôt s'est déjà fait
prendre : la fixture qui mettait TMDB hors ligne ne couvrait qu'une des deux
passes, et des tests partaient chercher la vraie clé en se contentant d'un
avertissement.

« PAS PU DEMANDER » N'EST PAS « N'EXISTE PAS »
---------------------------------------------
`BoutiqueInjoignable` est typée pour cette raison. Un 429 de Steam ne dit rien
sur le jeu ; conclure « pas de fiche » un jour de limitation salirait le rapport
et ferait renoncer à la main. Les deux cas ont donc deux raisons distinctes, et
`run` rattrape l'exception reco par reco : la passe continue.

SOURCE
------
  - **Steam** — `storesearch` (sans clé) pour trouver, `appdetails` pour
    corroborer : c'est la seule des deux qui donne le TYPE réel et les studios.
    Ses pièges sont documentés dans `boutique_matching`.
"""
from __future__ import annotations

import time
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any

import requests

from boutique_matching import (
    RAISON_AMBIGUOUS,
    RAISON_DEJA_SERVIE,
    RAISON_HTTP_ERROR,
    RAISON_NO_CREATOR,
    RAISON_NO_MATCH,
    RAISON_NOT_VALIDATED,
    RAISON_OK,
    RAISON_PAS_UN_JEU,
    RAISON_STEAM_ID_MISMATCH,
    RAISON_STUDIO_MISMATCH,
    RAISON_UNREADABLE,
    SOURCE_STEAM,
    TYPE_STEAM_JEU,
    Lien,
    Resolution,
    candidats_au_bon_titre,
    deja_servie,
    fiche_demandee,
    hote,
    source_pour,
    studio_correspond,
    studios_de,
    type_servi,
    url_steam,
)
from boutique_report import Cas, RapportBoutique
from common import log, read_json, write_json_if_changed
from enrichment.field_refresher import EnrichedAtCorruptedError, partial_update
from enrichment.tracker import now_iso
from music_links_pipeline import iter_reco_paths

STEAM_RECHERCHE = "https://store.steampowered.com/api/storesearch/"
STEAM_FICHE = "https://store.steampowered.com/api/appdetails"

#: Agent explicite et joignable : ces APIs sont publiques et sans clé, c'est la
#: moindre des politesses, et Steam limite les clients anonymes trop rapides.
USER_AGENT = "reco-liens-boutique/1.0 (+https://github.com/Etienne-Boursault/Reco)"
HTTP_TIMEOUT = 25
HTTP_TOO_MANY_REQUESTS = 429
HTTP_NOT_FOUND = 404
#: Pause entre deux recos.
PAUSE = 0.5
#: Pause entre deux fiches Steam : `appdetails` est bien plus sévèrement limité
#: que la recherche (quelques centaines d'appels par tranche de cinq minutes).
PAUSE_STEAM = 1.5


class BoutiqueInjoignable(RuntimeError):
    """Une source ne répond pas (429, panne, réponse illisible).

    Typée parce que « rien trouvé » et « pas pu demander » n'ont pas le même
    sens (cf. l'en-tête du module).
    """


def _demander(session: requests.Session, url: str,
              params: dict[str, Any] | None = None) -> requests.Response:
    """Un appel HTTP. Lève `BoutiqueInjoignable` si la source se dérobe.

    Un 404 n'est PAS une dérobade : c'est une réponse, et elle veut dire que la
    fiche n'existe pas. Il revient donc à l'appelant.
    """
    try:
        reponse = session.get(url, params=params or {},
                              headers={"User-Agent": USER_AGENT,
                                       "Accept-Language": "fr"},
                              timeout=HTTP_TIMEOUT)
    except requests.RequestException as exc:
        raise BoutiqueInjoignable(f"injoignable ({exc})") from exc
    if reponse.status_code == HTTP_TOO_MANY_REQUESTS:
        raise BoutiqueInjoignable("limite d'appels atteinte (429)")
    if reponse.status_code not in (200, HTTP_NOT_FOUND):
        raise BoutiqueInjoignable(f"HTTP {reponse.status_code}")
    return reponse


def _json(reponse: requests.Response) -> dict[str, Any]:
    """Corps JSON d'une réponse, ou `BoutiqueInjoignable` si elle est illisible."""
    try:
        charge = reponse.json()
    except ValueError as exc:
        raise BoutiqueInjoignable("réponse illisible") from exc
    return charge if isinstance(charge, dict) else {}


# ===========================================================================
# Clients
# ===========================================================================
def steam_candidats(session: requests.Session, titre: str) -> list[dict[str, Any]]:
    """Résultats bruts de la recherche Steam (`items`)."""
    reponse = _demander(session, STEAM_RECHERCHE,
                        {"cc": "fr", "l": "fr", "term": titre})
    items = _json(reponse).get("items")
    return [it for it in items if isinstance(it, dict)] if isinstance(items, list) else []


def steam_fiche(session: requests.Session, appid: int) -> dict[str, Any] | None:
    """Fiche `appdetails` de CE jeu, ou None si Steam ne la sert pas.

    Le tri par `steam_appid` est fait par `fiche_demandee` : Steam répond parfois
    sous la clé d'un autre identifiant (cf. `boutique_matching`).
    """
    reponse = _demander(session, STEAM_FICHE,
                        {"appids": appid, "cc": "fr", "l": "fr"})
    return fiche_demandee(_json(reponse), appid)


# ===========================================================================
# Résolution
# ===========================================================================
def resoudre_jeu(reco: dict[str, Any], *, session: requests.Session,
                 permettre_sans_studio: bool = False,
                 pause: float = PAUSE_STEAM) -> Resolution:
    """Cherche la page Steam d'un jeu, et ne la retient que corroborée."""
    titre = str(reco.get("title") or "")
    creator = str(reco.get("creator") or "").strip()
    if not creator and not permettre_sans_studio:
        return Resolution(raison=RAISON_NO_CREATOR)

    candidats = candidats_au_bon_titre(steam_candidats(session, titre), titre)
    if not candidats:
        return Resolution(raison=RAISON_NO_MATCH)

    retenus: list[tuple[int, str]] = []
    refus = RAISON_NO_MATCH
    for index, (appid, nom) in enumerate(candidats):
        if index and pause:
            time.sleep(pause)
        fiche = steam_fiche(session, appid)
        if fiche is None:
            # Steam a répondu, mais pas sur ce jeu : on ne devine pas.
            refus = RAISON_STEAM_ID_MISMATCH
            continue
        if fiche.get("type") != TYPE_STEAM_JEU:
            refus = RAISON_PAS_UN_JEU
            continue
        studios = studios_de(fiche)
        if creator and not studio_correspond(studios, creator):
            refus = RAISON_STUDIO_MISMATCH
            continue
        retenus.append((appid, ", ".join(studios) or nom))

    if not retenus:
        return Resolution(raison=refus)
    if len(retenus) > 1:
        return Resolution(raison=RAISON_AMBIGUOUS,
                          detail=" / ".join(str(a) for a, _ in retenus))
    appid, preuve = retenus[0]
    lien = Lien(SOURCE_STEAM.nom, SOURCE_STEAM.kind, SOURCE_STEAM.ethics,
                SOURCE_STEAM.label, url_steam(appid))
    return Resolution(liens=(lien,), raison=RAISON_OK, preuve=preuve)


def resoudre(reco: dict[str, Any], *, session: requests.Session,
             permettre_sans_studio: bool = False) -> Resolution:
    """Résout un jeu. Ne touche jamais une source déjà posée, ni un autre type."""
    source = source_pour(reco)
    if source is None:
        return Resolution(raison=RAISON_NO_MATCH)
    if deja_servie(reco, source):
        return Resolution(raison=RAISON_DEJA_SERVIE)
    return resoudre_jeu(reco, session=session,
                        permettre_sans_studio=permettre_sans_studio)


# ===========================================================================
# Écriture, rapport, boucle
# ===========================================================================
def appliquer(reco: dict[str, Any], resolution: Resolution,
              *, timestamp: str | None = None) -> dict[str, Any]:
    """AJOUTE les liens à la reco + l'audit trail, IN-PLACE.

    Un hôte déjà présent n'est jamais ajouté : garde-fou de dernier recours, la
    sélection l'ayant déjà écarté. (L'ISBN d'un livre n'est plus écrit ici mais
    par `sources_liens._ecrire_isbn`.)
    """
    horodatage = timestamp or now_iso()
    existants = list(reco.get("links") or [])
    hotes = {hote(str(e.get("url") or "")) for e in existants}
    ajouts = [lien.as_link() for lien in resolution.liens
              if hote(lien.url) not in hotes]
    if ajouts:
        partial_update(reco, "links", existants + ajouts, timestamp=horodatage)
    return reco


def run(*, root: Path, session: requests.Session | None = None,
        source: str | None = None, types: Sequence[str] | None = None,
        ids: Iterable[str] = (), limit: int | None = None,
        apply: bool = False, permettre_sans_studio: bool = False,
        sleep: float = PAUSE) -> RapportBoutique:
    """Passe complète : sélectionne, résout, journalise, écrit si `apply`.

    `ids` restreint aux seules recos citées — ce dont la chaîne a besoin pour ne
    traiter qu'un épisode fraîchement relu, sans rouvrir les 3 000 autres.
    """
    session = session or requests.Session()
    voulus = set(ids)
    filtre_types = set(types) if types else None
    rapport = RapportBoutique()
    resolues = 0

    for chemin in iter_reco_paths(root, source):
        try:
            reco = read_json(chemin)
        except (ValueError, OSError) as exc:
            log.warning("  %s illisible (%s) — ignoré", chemin.name, exc)
            rapport.cas.append(Cas(chemin.stem, "", "", RAISON_UNREADABLE))
            continue
        reco_id = str(reco.get("id", chemin.stem))
        type_ = type_servi(reco)
        if voulus and reco_id not in voulus:
            continue
        if type_ is None:
            continue
        if filtre_types and not (set(reco.get("types") or []) & filtre_types):
            continue
        rapport.vues += 1
        titre = str(reco.get("title") or "")

        if reco.get("status") != "validated":
            rapport.cas.append(Cas(reco_id, titre, type_, RAISON_NOT_VALIDATED))
            continue
        if limit is not None and resolues >= limit:
            continue

        try:
            resolution = resoudre(reco, session=session,
                                  permettre_sans_studio=permettre_sans_studio)
        except BoutiqueInjoignable as exc:
            log.info("  %s · %s → source injoignable : %s", reco_id, titre[:40], exc)
            rapport.cas.append(Cas(reco_id, titre, type_, RAISON_HTTP_ERROR,
                                   detail=str(exc)))
            continue
        resolues += 1
        rapport.cas.append(Cas(reco_id, titre, type_, resolution.raison,
                               resolution.preuve, len(resolution.liens),
                               resolution.detail))
        _journaliser(reco_id, titre, resolution)

        if resolution.liens and apply:
            try:
                appliquer(reco, resolution)
            except EnrichedAtCorruptedError as exc:
                log.error("  %s · audit trail corrompu (%s) — non écrit",
                          reco_id, exc)
                continue
            if write_json_if_changed(chemin, reco):
                rapport.ecrites += 1
        if sleep:
            time.sleep(sleep)

    return rapport


def _journaliser(reco_id: str, titre: str, resolution: Resolution) -> None:
    """Une ligne par reco : le lien trouvé, ou la raison du refus."""
    if resolution.liens:
        for lien in resolution.liens:
            log.info("  %s · %s → %s (%s)", reco_id, titre[:40], lien.url,
                     resolution.preuve or lien.source)
    else:
        detail = f" — {resolution.detail}" if resolution.detail else ""
        log.info("  %s · %s → aucun lien : %s%s", reco_id, titre[:40],
                 resolution.raison, detail)
