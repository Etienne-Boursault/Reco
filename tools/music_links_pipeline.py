"""Résolution d'une reco et déroulé d'une passe complète.

C'est la couche qui ORCHESTRE : elle appelle les clients, soumet leurs réponses
aux garde-fous d'appariement, écrit les liens retenus et alimente le rapport.
Elle ne décide d'aucun appariement elle-même — cette responsabilité appartient
à `music_links_matching`, et les mélanger rendrait l'une comme l'autre
impossibles à éprouver isolément.

Extraite de `enrich_music_links.py` (cf. `music_links_matching`).
"""
from __future__ import annotations

import time
from collections.abc import Callable, Iterable, Sequence
from pathlib import Path
from typing import Any

import requests

from common import (
    log,
    parse_ids_option,
    read_json,
    write_json_if_changed,
)
from enrichment.field_refresher import EnrichedAtCorruptedError, partial_update
from enrichment.tracker import now_iso
from music_links_clients import (
    ITUNES_ENTITY,
    deezer_by_id,
    deezer_candidate,
    deezer_search,
    itunes_candidate,
    itunes_search,
    search_query,
    spotify_candidate,
    spotify_credentials,
    spotify_search,
)
from music_links_matching import (
    PLATFORM_APPLE,
    PLATFORM_DEEZER,
    PLATFORM_QOBUZ,
    PLATFORM_SPOTIFY,
    PLATFORMS,
    RATE_LIMIT_SLEEP,
    REASON_ALREADY_COMPLETE,
    REASON_BAD_DEEZER_URL,
    REASON_EXCLUDED,
    REASON_HTTP_ERROR,
    REASON_LINKED,
    REASON_NO_CREATOR,
    REASON_NO_CREDENTIALS,
    REASON_NO_MATCH,
    REASON_NOT_VALIDATED,
    REASON_QOBUZ_CONTROLE,
    REASON_QOBUZ_DISABLED,
    REASON_QOBUZ_MORCEAU,
    REASON_QOBUZ_NON_LU,
    REASON_STORED_KIND_MISMATCH,
    REASON_UNREADABLE,
    STRATEGY_PROMOTE_DEEZER_ID,
    SUPPORTED_TYPES,
    Candidate,
    MusicLink,
    RecoOutcome,
    Resolution,
    creator_names,
    has_any_listening_link,
    link_host,
    missing_platforms,
    parse_deezer_url,
    plan,
    verdict,
)
from music_links_qobuz import ENV_SWITCH as QOBUZ_ENV_SWITCH
from music_links_qobuz import controle_qobuz, interrupteur_actif
from music_links_qobuz import enabled as qobuz_enabled
from music_links_report import Report
from qobuz_musicbrainz import BUDGET as BUDGET_MUSICBRAINZ
from qobuz_musicbrainz import ENV_SWITCH as MUSICBRAINZ_ENV_SWITCH
from qobuz_musicbrainz import ClientMusicBrainz, Lecture, chercher
from qobuz_musicbrainz import enabled as musicbrainz_enabled
from qobuz_obscura import BUDGET_ETAPE as BUDGET_PAGES
from qobuz_obscura import ENV_SWITCH as PAGES_ENV_SWITCH
from qobuz_pages import Contexte, lecteur_du_processus, pages_sans_lever, sortie_de_c


def _candidats_deezer(reco: dict[str, Any], session: requests.Session,
                      kind: str, query: str) -> list[Candidate]:
    raw = deezer_search(session, kind, query)
    return [c for c in (deezer_candidate(p, kind) for p in raw) if c]


def _candidats_apple(reco: dict[str, Any], session: requests.Session,
                     kind: str, query: str) -> list[Candidate]:
    raw = itunes_search(session, ITUNES_ENTITY[kind], query)
    return [c for c in (itunes_candidate(p, kind) for p in raw) if c]


def _candidats_spotify(reco: dict[str, Any], session: requests.Session,
                       kind: str, query: str) -> list[Candidate]:
    raw = spotify_search(session, kind, query)
    return [c for c in (spotify_candidate(p, kind) for p in raw) if c]


#: Collecteur de candidats par plateforme. Toutes rendent des `Candidate`
#: portant ce que la SOURCE affirme : les garde-fous sont les mêmes pour tous.
#: Qobuz n'y est plus : `requests` ne lit pas sa page (403, 16/12/2026), il se
#: lit chez MusicBrainz, cf. `_resolve_qobuz`.
_COLLECTEURS: dict[str, Callable[..., list[Candidate]]] = {
    PLATFORM_DEEZER: _candidats_deezer,
    PLATFORM_APPLE: _candidats_apple,
    PLATFORM_SPOTIFY: _candidats_spotify,
}


def _client_musicbrainz(session: requests.Session | None = None,
                        budget: float = BUDGET_MUSICBRAINZ) -> ClientMusicBrainz:
    """Le client MusicBrainz d'un passage : l'arrêt est le sien, la cadence et le budget ceux du processus."""
    return ClientMusicBrainz(session, budget=budget)


def qobuz_sans_lever(client: ClientMusicBrainz, reco: dict[str, Any], kind: str) -> Lecture:
    """`chercher`, sans jamais laisser une exception de MusicBrainz arrêter le passage (E13, F4).

    Une carte qui fait lever autre chose qu'une panne annoncée est « non lue »
    (détail « erreur »), journalisée avec sa classe, et compte comme une panne :
    les autres plateformes de la carte et les cartes suivantes continuent.
    """
    try:
        return chercher(client, reco, kind)
    except Exception as exc:  # noqa: BLE001 — garde E13 : rien ne doit arrêter le passage
        log.error("  %s · Qobuz par MusicBrainz : %s non prévue, carte non lue",
                  reco.get("id", "?"), type(exc).__name__)
        client.carte_en_panne()
        return Lecture(None, REASON_QOBUZ_NON_LU, "erreur")


def _resolve_qobuz(reco: dict[str, Any], client: ClientMusicBrainz | None,
                   *, kind: str, pages: Contexte | None = None) -> Resolution:
    """Qobuz par MusicBrainz, puis par ses pages (`pages`, PR 6b) : un morceau n'est jamais « non lu » (E2 avant E3), un client absent l'est (E3)."""
    if kind == "track":
        return Resolution(None, REASON_QOBUZ_MORCEAU)
    lecture = (qobuz_sans_lever(client, reco, kind) if client is not None
               else Lecture(None, REASON_QOBUZ_NON_LU, "MusicBrainz coupé"))
    if pages is not None:  # hors de `qobuz_sans_lever` : sa garde est celle de MusicBrainz
        return pages_sans_lever(pages, reco, kind, lecture)
    return sortie_de_c(kind, lecture)


def _resolve_search(reco: dict[str, Any], session: requests.Session,
                    *, platform: str, kind: str) -> Resolution:
    """Recherche sur une plateforme, puis garde-fous."""
    want_artist_page = kind == "artist"
    query = search_query(reco, want_artist_page=want_artist_page)

    if platform == PLATFORM_SPOTIFY and spotify_credentials() is None:
        return Resolution(None, REASON_NO_CREDENTIALS,
                          "SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET absents, "
                          "ou API coupée par RECO_SPOTIFY=0")
    candidates = _COLLECTEURS[platform](reco, session, kind, query)

    chosen, reason, detail = verdict(reco, candidates,
                                     want_artist_page=want_artist_page)
    if chosen is None:
        return Resolution(None, reason, detail)
    return Resolution(
        MusicLink(platform, PLATFORMS[platform]["label"], chosen.url,
                  f"{platform}:{kind}/{chosen.ident or '?'}"),
        REASON_LINKED)


def _resolve_promote_deezer(reco: dict[str, Any], session: requests.Session,
                            *, expected_kind: str) -> Resolution:
    """Re-vérifie un `externalIds.deezer` existant avant de le promouvoir.

    L'identifiant a été posé par l'ancien `enrich_music.py`, qui retenait le
    premier résultat sans rien corroborer. Il repasse donc par les garde-fous
    au même titre qu'un candidat de recherche.

    `expected_kind` verrouille la NATURE de la cible : une reco d'album doit
    mener à une page d'album, pas à la page de l'artiste. Un identifiant
    stocké qui ne s'accorde pas au type de la reco est refusé plutôt que
    promu — c'est le signe que l'ancienne passe a rabattu sa recherche sur un
    autre type de contenu, et l'arbitrage revient à l'humain.
    """
    parsed = parse_deezer_url((reco.get("externalIds") or {}).get("deezer"))
    if not parsed:
        return Resolution(None, REASON_BAD_DEEZER_URL)
    kind, deezer_id = parsed
    if kind != expected_kind:
        return Resolution(None, REASON_STORED_KIND_MISMATCH,
                          f"identifiant stocké de type « {kind} » pour une "
                          f"reco qui appelle « {expected_kind} »")
    payload = deezer_by_id(session, kind, deezer_id)
    if payload is None:
        return Resolution(None, REASON_HTTP_ERROR)
    candidate = deezer_candidate(payload, kind)
    if candidate is None:
        return Resolution(None, REASON_NO_MATCH)
    chosen, reason, detail = verdict(reco, [candidate], anchored=True,
                                     want_artist_page=kind == "artist")
    if chosen is None:
        return Resolution(None, reason, detail)
    return Resolution(
        MusicLink(PLATFORM_DEEZER, PLATFORMS[PLATFORM_DEEZER]["label"],
                  chosen.url, f"deezer:{kind}/{deezer_id}"),
        REASON_LINKED)


def resolve_reco(reco: dict[str, Any], *, session: requests.Session,
                 allow_artists: bool = False, qobuz_actif: bool | None = None,
                 musicbrainz: ClientMusicBrainz | None = None,
                 pages: Contexte | None = None) -> RecoOutcome:
    """Cherche les liens manquants d'UNE reco. Ne modifie RIEN.

    Chaque plateforme absente est traitée indépendamment : trouver Deezer
    n'empêche pas de chercher Apple Music, c'est même tout l'objet de
    l'homogénéisation.

    `qobuz_actif` est l'état de `RECO_QOBUZ` lu UNE FOIS par `run` (R-14) ; None,
    pour un appelant direct, le lit ici. `musicbrainz` est le client du passage :
    None, Qobuz est « non lu » (MusicBrainz coupé, E3). `pages` est la voie B (lecture des
    pages Qobuz par Obscura) : None, Qobuz ne se lit que chez MusicBrainz.
    """
    chosen = plan(reco, allow_artists=allow_artists)
    if chosen.strategy is None:
        return RecoOutcome((), (), chosen.reason)

    targets = missing_platforms(reco)
    if not targets:
        return RecoOutcome((), (), REASON_ALREADY_COMPLETE)

    # Qobuz coupé : on ne l'interroge pas, et on le DIT plutôt que de laisser un
    # « aucun lien » qui ressemblerait à une absence chez Qobuz.
    if not (qobuz_enabled() if qobuz_actif is None else qobuz_actif):
        targets = [p for p in targets if p != PLATFORM_QOBUZ]
        if not targets:
            return RecoOutcome((), (), REASON_QOBUZ_DISABLED)

    # Le titre seul ne prouve rien en musique : sans `creator`, aucune
    # corroboration n'est possible pour un morceau ou un album. Une page
    # ARTISTE fait exception — le titre de la reco EST le nom recherché.
    if chosen.kind != "artist" and not creator_names(reco.get("creator")):
        return RecoOutcome((), (), REASON_NO_CREATOR)

    links: list[MusicLink] = []
    refusals: list[tuple[str, str, str]] = []

    if chosen.strategy == STRATEGY_PROMOTE_DEEZER_ID:
        _collect(PLATFORM_DEEZER,
                 _resolve_promote_deezer(reco, session,
                                         expected_kind=chosen.kind),
                 links, refusals)
        targets = [p for p in targets if p != PLATFORM_DEEZER]

    for platform in targets:
        if platform == PLATFORM_QOBUZ:
            resolution = _resolve_qobuz(reco, musicbrainz, kind=chosen.kind, pages=pages)
        else:
            resolution = _resolve_search(reco, session, platform=platform,
                                         kind=chosen.kind)
        _collect(platform, resolution, links, refusals)

    reason = REASON_LINKED if links else refusals[0][1]
    return RecoOutcome(tuple(links), tuple(refusals), reason)


def _collect(platform: str, resolution: Resolution, links: list[MusicLink],
             refusals: list[tuple[str, str, str]]) -> None:
    """Range une résolution du bon côté."""
    if resolution.link is not None:
        links.append(resolution.link)
    else:
        refusals.append((platform, resolution.reason, resolution.detail))


# ===========================================================================
# Écriture
# ===========================================================================
def apply_links_to_reco(reco: dict[str, Any], links: Sequence[MusicLink],
                        *, timestamp: str | None = None) -> dict[str, Any]:
    """AJOUTE les liens à `reco["links"]` + l'audit trail, IN-PLACE.

    Les liens existants sont conservés dans leur ordre ; un lien dont l'hôte
    est déjà présent n'est jamais ajouté (garde-fou de dernier recours, la
    sélection ayant déjà écarté ces plateformes).
    """
    existing = list(reco.get("links") or [])
    hosts = {link_host(str(entry.get("url") or "")) for entry in existing}
    added = [link.as_link() for link in links
             if link_host(link.url) not in hosts]
    if not added:
        return reco
    return partial_update(reco, "links", existing + added,
                          timestamp=timestamp or now_iso())



def iter_reco_paths(root: Path, source: str | None = None) -> list[Path]:
    """Fichiers JSON de recos, triés (toutes sources ou une seule)."""
    base = root / source if source else root
    if not base.is_dir():
        return []
    return sorted(base.glob("*.json") if source else base.glob("*/*.json"))


def parse_exclude_ids(raw: str | None) -> set[str]:
    """Liste d'ids (`--ids`, `--exclude-ids`) : CSV, ou `@fichier` (un id par
    ligne, `#` = commentaire).

    Nom conservé pour les appelants existants ; le format est celui de
    `common.parse_ids_option`, partagé avec les autres enrichisseurs.
    """
    return parse_ids_option(raw)


def _controler_qobuz(reco_id: str, reco: dict[str, Any],
                     outcome: RecoOutcome) -> RecoOutcome:
    """Dernière barrière avant l'écriture (F17, E11) : un lien Qobuz refusé par `controle_qobuz` n'est pas posé.

    Il devient un refus `qobuz-controle` (détail : la cause), journalisé ; les
    autres liens de la carte restent.
    """
    lien = next((x for x in outcome.links if x.platform == PLATFORM_QOBUZ), None)
    cause = controle_qobuz(reco, lien.url) if lien else None
    if lien is None or cause is None:
        return outcome
    log.error("  %s · lien Qobuz refusé avant l'écriture : %s (%s)", reco_id, cause, lien.url)
    links = tuple(x for x in outcome.links if x is not lien)
    refusals = (*outcome.refusals, (PLATFORM_QOBUZ, REASON_QOBUZ_CONTROLE, cause))
    return RecoOutcome(links, refusals, REASON_LINKED if links else refusals[0][1])


#: « Pas de réglage » de `run(client=…)` : il crée le client lui-même ; `None` veut dire « sans MusicBrainz ».
_CLIENT_PAR_DEFAUT: Any = object()


def run(*, root: Path, session: requests.Session | None,
        source: str | None = None, types: Sequence[str] | None = None,
        limit: int | None = None, apply: bool = False,
        exclude_ids: Iterable[str] = (),
        ids: Iterable[str] = (),
        allow_artists: bool = False,
        only_missing: bool = False,
        sleep: float = RATE_LIMIT_SLEEP,
        client: ClientMusicBrainz | None = _CLIENT_PAR_DEFAUT,
        budget_musicbrainz: float = BUDGET_MUSICBRAINZ,
        lecteur: Any = _CLIENT_PAR_DEFAUT,
        budget_pages: float = BUDGET_PAGES) -> Report:
    """Passe complète : sélectionne, résout, journalise, écrit si `apply`.

    `RECO_QOBUZ` et `RECO_MUSICBRAINZ` sont lues UNE FOIS, ici (R-14) : un
    changement en cours de passage n'a d'effet qu'au suivant. Sans `client`, le
    passage crée le sien (`_client_musicbrainz`, budget `budget_musicbrainz`) ;
    `client=None` interdit toute lecture chez MusicBrainz (Qobuz « non lu »).

    `RECO_QOBUZ_PAGES` (absente = allumée) est lue ici aussi, une fois : la voie B lit les pages
    Qobuz par `lecteur` (celui du processus par défaut ; `lecteur=None` la supprime).

    `only_missing` restreint aux recos DÉPOURVUES de tout lien d'écoute — le
    gisement où le gain est réel, à traiter avant l'homogénéisation.

    `ids` fait l'inverse d'`exclude_ids` : SEULES ces recos sont examinées, et
    les autres ne comptent même pas comme vues. C'est ce dont la chaîne de venus
    a besoin pour n'enrichir qu'un épisode fraîchement relu, sans rouvrir le
    reste du corpus (`exclude_ids` obligeait à lister les 3 000 autres).
    """
    excluded = set(exclude_ids)
    wanted_ids = set(ids)
    wanted = set(types) if types else None
    qobuz_actif = qobuz_enabled()
    report = Report(qobuz_disabled=not qobuz_actif)
    pages = None if lecteur is None or not qobuz_actif else Contexte(
        lecteur_du_processus() if lecteur is _CLIENT_PAR_DEFAUT else lecteur,
        interrupteur_actif(PAGES_ENV_SWITCH), budget_pages)
    resolved = 0
    if report.qobuz_disabled:
        log.info("  Qobuz coupé par %s : plateforme non interrogée",
                 QOBUZ_ENV_SWITCH)
    elif not musicbrainz_enabled():
        log.info("  MusicBrainz coupé par %s : Qobuz non lu", MUSICBRAINZ_ENV_SWITCH)
        client = None
    elif client is _CLIENT_PAR_DEFAUT:
        client = _client_musicbrainz(session, budget_musicbrainz)
    if client is _CLIENT_PAR_DEFAUT:  # Qobuz coupé : aucun client à créer
        client = None

    for path in iter_reco_paths(root, source):
        try:
            reco = read_json(path)
        except (ValueError, OSError) as exc:
            log.warning("  %s illisible (%s) — ignoré", path.name, exc)
            report.reasons[REASON_UNREADABLE] += 1
            continue

        reco_id = str(reco.get("id", path.stem))
        if wanted_ids and reco_id not in wanted_ids:
            continue
        if not any(t in SUPPORTED_TYPES for t in (reco.get("types") or [])):
            continue
        if wanted and not (set(reco.get("types") or []) & wanted):
            continue
        report.seen += 1

        if reco.get("status") != "validated":
            report.record(reco, RecoOutcome((), (), REASON_NOT_VALIDATED))
            continue
        if reco_id in excluded:
            report.record(reco, RecoOutcome((), (), REASON_EXCLUDED))
            continue
        if only_missing and has_any_listening_link(reco):
            report.record(reco, RecoOutcome((), (), REASON_ALREADY_COMPLETE))
            continue
        if limit is not None and resolved >= limit:
            continue

        outcome = _controler_qobuz(reco_id, reco, resolve_reco(
            reco, session=session, allow_artists=allow_artists,
            qobuz_actif=qobuz_actif, musicbrainz=client, pages=pages))
        resolved += 1
        _log_outcome(reco_id, reco, outcome)
        report.record(reco, outcome)

        if outcome.links and apply:
            try:
                apply_links_to_reco(reco, outcome.links)
            except EnrichedAtCorruptedError as exc:
                log.error("  %s · audit trail corrompu (%s) — non écrit",
                          reco_id, exc)
                continue
            if write_json_if_changed(path, reco):
                report.written += 1
        if sleep:
            time.sleep(sleep)

    return report


def _log_outcome(reco_id: str, reco: dict[str, Any],
                 outcome: RecoOutcome) -> None:
    """Une ligne par reco : liens posés, ou raison du refus."""
    title = (reco.get("title") or "")[:40]
    creator = (reco.get("creator") or "")[:28]
    if outcome.links:
        for link in outcome.links:
            log.info("  %s · %s — %s → %s (%s)", reco_id, title, creator,
                     link.url, link.source)
    else:
        log.info("  %s · %s — %s → aucun lien : %s", reco_id, title, creator,
                 outcome.reason)
