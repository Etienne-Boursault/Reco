"""Qobuz par MusicBrainz — la seule voie qui reste pour trouver une adresse Qobuz.

POURQUOI (plan `pr-liens-qobuz`, v4, T0 du 16/12/2026)
------------------------------------------------------
Qobuz répond 403 « Access Denied » (Akamai) à toute requête honnête faite par
`requests`. Ce module ne lit donc JAMAIS qobuz.com. MusicBrainz, base ouverte,
range les adresses Qobuz dans les relations d'URL de ses albums (`release`) et de
ses artistes ; on y prend l'adresse TELLE QU'ELLE EST, région comprise : rien
n'est fabriqué tant qu'aucune page Qobuz n'est lue. Étienne a répondu le
17/12/2026 « NAVIGATEUR B » (lire les pages Qobuz par un navigateur au nom
honnête) et « LOCALE A » (vérifier la page française avant d'écrire) : c'est
l'objet de la PR suivante, pas de ce module.

Mesuré le 16/12/2026 sur les cartes qui ont déjà Qobuz : albums 17 justes sur
55 réponses, artistes 7 sur 25, aucun faux ; mais 33 à 37 % des cartes par
passage tombent sur un 503, d'où les reprises, l'arrêt et le budget ci-dessous.

CE QUI REND UNE ADRESSE SÛRE
----------------------------
1. `verdict` juge le GROUPE (`release-group`) comme pour Deezer, avec
   `departager=False` : deux groupes retenus de mbid différents sont
   `ambiguous` (les deux albums éponymes de Weezer). Le score de MusicBrainz
   n'entre jamais.
2. Seule une édition au TITRE EXACT (`titles_match_strict`) compte (« EDITION A ») :
   « Mesdames » dont seule l'édition deluxe a Qobuz ne reçoit rien.
3. Seules les adresses que `chemin_qobuz` accepte comptent.
4. Une adresse du groupe déjà refusée par l'éditeur (`linksRejected`, R-10)
   interdit toute pose : une autre édition ne vaut pas mieux. Si la lecture des
   éditions est coupée à `PAGES_MAX` (revue de la PR 6, 17/12/2026), le rejet a pu
   viser une édition non lue : un lien Qobuz refusé sur la carte interdit alors la
   pose aussi ; sans aucun rejet Qobuz, rien n'est à bloquer et la pose reste permise.

DÉBIT, REPRISES, ARRÊT, BUDGET (F4, F15 : l'horloge et l'attente sont injectées)
---------------------------------------------------------------------------
- 1,1 s au moins entre le début de deux requêtes, pour tout le processus.
- 503 : deux reprises, après 2 s puis 5 s (`Retry-After` borné à 10 s). Ensuite
  la carte est « en panne » : elle ATTEND (`qobuz-non-lu`), elle n'est jamais
  refusée. Raccourci : seul le 503 est réessayé, les autres 5xx et les coupures
  ne le sont pas ; à revoir si la mesure de T4 montre des pannes brèves.
- Un 403 de MusicBrainz, ou 5 cartes en panne de suite (3 couperait 23 % des
  passages de 10 cartes à 35 % de pannes), arrête C pour le passage : le client.
- Le budget (3 min) et la cadence sont ceux du PROCESSUS, donc de l'étape du
  tour, partagés entre ses épisodes : `PROCESSUS`. L'arrêt est celui du client.

Agent : `reco-liens-musique/1.0 (+https://unebonnere.co)`, le nom et l'adresse
publique du site (« UA B », 17/12/2026). Jamais `livres_isbn.USER_AGENT`, qui
porte une adresse au nom d'Étienne.
"""
from __future__ import annotations

import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import requests

from common import log
from music_links_matching import (
    HTTP_TIMEOUT,
    REASON_AMBIGUOUS,
    REASON_LINKED,
    REASON_NO_CREATOR,
    REASON_NO_MATCH,
    REASON_QOBUZ_MORCEAU,
    REASON_QOBUZ_NON_LU,
    REASON_QOBUZ_REJETE,
    Candidate,
    creator_names,
    titles_match_strict,
    verdict,
)
from music_links_qobuz import (
    CheminQobuz,
    adresse_rejetee,
    chemin_qobuz,
    interrupteur_actif,
    rejet_qobuz_sur_la_carte,
)

BASE = "https://musicbrainz.org/ws/2"
USER_AGENT = "reco-liens-musique/1.0 (+https://unebonnere.co)"
PLATFORM_MUSICBRAINZ = "musicbrainz"
#: Interrupteur de la voie MusicBrainz (lu une fois par passage, cf. `enabled`).
ENV_SWITCH = "RECO_MUSICBRAINZ"
INTERVALLE = 1.1
REPRISES = (2.0, 5.0)
RETRY_AFTER_MAX = 10.0
PANNES_DE_SUITE = 5
BUDGET = 180.0
PAGES_MAX = 3
_TYPES_RETENUS = ("Album", "EP")
#: Cause d'une carte « non lue » -> détail du rapport (cf. table d'états E4 à E6).
_DETAIL_NON_LU = {"arrêté": "MusicBrainz arrêté", "budget": "budget",
                  "en panne": "MusicBrainz en panne"}
_RE_LUCENE = re.compile(r'(&&|\|\||[+\-!(){}\[\]^"~*?:\\/])')


@dataclass
class EtatProcessus:
    """Ce que partagent tous les `run` d'un processus : la cadence et le budget dépensé."""

    dernier_debut: float | None = None
    depense: float = 0.0


PROCESSUS = EtatProcessus()


class Indisponible(Exception):
    """MusicBrainz n'a pas répondu : `cause` vaut `arrêté`, `budget` ou `en panne`."""

    def __init__(self, cause: str) -> None:
        super().__init__(cause)
        self.cause = cause


@dataclass(frozen=True)
class Lecture:
    """Sortie de C pour une carte : l'adresse choisie, ou une raison (et son détail)."""

    url: str | None
    reason: str
    detail: str = ""


class ClientMusicBrainz:
    """Client à débit, reprises, arrêt et budget. Un client par passage (`run`)."""

    def __init__(self, session: requests.Session | None = None, *,
                 horloge: Callable[[], float] = time.monotonic,
                 attente: Callable[[float], None] = time.sleep,
                 budget: float = BUDGET, etat: EtatProcessus = PROCESSUS) -> None:
        self.session = session or requests.Session()
        self.horloge, self.attente = horloge, attente
        self.budget, self.etat = budget, etat
        self.pannes = 0
        self.arret = False

    def carte_lue(self) -> None:
        """Une carte a eu sa réponse : le compte des pannes de suite repart de 0."""
        self.pannes = 0

    def carte_en_panne(self) -> None:
        """Une carte de plus en panne ; à `PANNES_DE_SUITE`, C s'arrête pour le passage."""
        self.pannes += 1
        if self.pannes >= PANNES_DE_SUITE:
            log.error("  MusicBrainz : %d cartes en panne de suite, arrêt du passage", self.pannes)
            self.arret = True

    def get(self, chemin: str, params: dict[str, Any]) -> dict[str, Any]:
        """GET JSON, ou `Indisponible`. Aucune requête une fois arrêté ou le budget épuisé."""
        if self.arret:
            raise Indisponible("arrêté")
        if self.etat.depense >= self.budget:
            raise Indisponible("budget")
        debut = self.horloge()
        try:
            return self._lire(chemin, {**params, "fmt": "json"})
        finally:
            self.etat.depense += self.horloge() - debut

    def _cadence(self) -> None:
        if self.etat.dernier_debut is not None:
            reste = INTERVALLE - (self.horloge() - self.etat.dernier_debut)
            if reste > 0:
                self.attente(reste)
        self.etat.dernier_debut = self.horloge()

    def _lire(self, chemin: str, params: dict[str, Any]) -> dict[str, Any]:
        for reprise in (*REPRISES, None):
            self._cadence()
            try:
                rep = self.session.get(
                    BASE + chemin, params=params, timeout=HTTP_TIMEOUT,
                    headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
            except requests.RequestException as exc:
                log.error("  MusicBrainz %s : %s", chemin, exc)
                raise Indisponible("en panne") from exc
            if rep.status_code == 403:
                log.error("  MusicBrainz %s → HTTP 403, arrêt du passage", chemin)
                self.arret = True
                raise Indisponible("arrêté")
            if rep.status_code == 503 and reprise is not None:
                self.attente(max(reprise, min(_retry_after(rep), RETRY_AFTER_MAX)))
                continue
            if rep.status_code != 200:
                log.error("  MusicBrainz %s → HTTP %s", chemin, rep.status_code)
                raise Indisponible("en panne")
            try:
                # `json` de la bibliothèque standard, pas `rep.json()` : `requests` décode par
                # `simplejson` quand un autre paquet l'installe, et `simplejson` 4 refuse
                # `Infinity` là où `json` l'accepte ; la même réponse donnait « lu » sur le PC
                # de tests et « non lu » sur le poste (26/12/2026).
                data = json.loads(rep.content)
            except ValueError as exc:
                log.error("  MusicBrainz %s : JSON illisible", chemin)
                raise Indisponible("en panne") from exc
            if not isinstance(data, dict):
                raise Indisponible("en panne")
            return data
        raise AssertionError("inatteignable : la dernière reprise est None")  # pragma: no cover


def enabled() -> bool:
    """False si `RECO_MUSICBRAINZ` coupe la voie (même règle que `RECO_QOBUZ`, F2)."""
    return interrupteur_actif(ENV_SWITCH)


def _retry_after(rep: Any) -> float:
    try:
        return max(0.0, float(rep.headers.get("Retry-After", 0)))
    except (TypeError, ValueError):
        return 0.0


def _echapper(texte: str) -> str:
    """Neutralise guillemets et opérateurs Lucene : un titre ne doit pas changer la requête."""
    return _RE_LUCENE.sub(r"\\\1", texte)


def _objets(valeur: Any) -> list[dict[str, Any]]:
    return [v for v in valeur if isinstance(v, dict)] if isinstance(valeur, list) else []


def _credit(groupe: dict[str, Any]) -> str:
    """Le crédit joint d'un groupe : noms et `joinphrase` (« Ben Mazué feat. Yoa »)."""
    return "".join(str(c.get("name") or (c.get("artist") or {}).get("name") or "")
                   + str(c.get("joinphrase") or "")
                   for c in _objets(groupe.get("artist-credit"))).strip()


@dataclass(frozen=True)
class _Adresse:
    url: str
    chemin: CheminQobuz
    titre: str = ""
    statut: str = ""
    pays: str = ""
    date: str = ""


def _adresses(objet: dict[str, Any], kind: str, **champs: str) -> tuple[list[_Adresse], int]:
    """Adresses Qobuz acceptées d'un objet MusicBrainz, et le nombre d'adresses Qobuz ignorées."""
    acceptees, ignorees = [], 0
    for rel in _objets(objet.get("relations")):
        url = (rel.get("url") or {}).get("resource")
        if not isinstance(url, str) or "qobuz.com" not in url.lower():
            continue
        chemin = chemin_qobuz(url)
        if chemin is None or chemin.kind != kind:
            ignorees += 1
            continue
        acceptees.append(_Adresse(url, chemin, **champs))
    return acceptees, ignorees


def _cle_adresse(a: _Adresse) -> tuple:
    """Official, puis FR, puis XE ou XW, puis la plus ancienne (date absente en dernier, comme `_rank`),
    puis l'identifiant le plus petit (numérique si possible), `fr-fr` si l'identifiant se répète."""
    pays = 0 if a.pays == "FR" else 1 if a.pays in ("XE", "XW") else 2
    return (a.statut != "Official", pays, a.date or "9",
            (len(a.chemin.ident), a.chemin.ident), a.chemin.locale != "fr-fr", a.url)


def _total_annonce(valeur: Any) -> int:
    """Le nombre d'éditions que MusicBrainz annonce ; illisible : journalisé, et on s'arrête à la page lue (F4)."""
    try:
        return int(valeur or 0)
    except (TypeError, ValueError, OverflowError):
        log.error("  MusicBrainz : nombre d'éditions illisible (%r), une seule page lue", valeur)
        return 0


def _compter_ignorees(ignorees: int) -> None:
    if ignorees:
        log.info("  MusicBrainz : %d adresse(s) Qobuz de forme refusée", ignorees)


def _album(client: ClientMusicBrainz, reco: dict[str, Any], titre: str, nom: str) -> Lecture:
    data = client.get("/release-group", {
        "query": f'releasegroup:"{_echapper(titre)}" AND artist:"{_echapper(nom)}"', "limit": 10})
    groupes = [g for g in _objets(data.get("release-groups"))
               if g.get("id") and g.get("primary-type") in _TYPES_RETENUS]
    candidats = [Candidate(
        PLATFORM_MUSICBRAINZ, "album", f"https://musicbrainz.org/release-group/{g['id']}",
        _credit(g), str(g.get("title") or ""), ident=str(g["id"]),
        release=str(g.get("first-release-date") or ""),
        compilation="Compilation" in (g.get("secondary-types") or [])) for g in groupes]
    choisi, raison, detail = verdict(reco, candidats, want_artist_page=False, departager=False)
    if choisi is None:
        return Lecture(None, raison, detail)
    adresses, ignorees, decalage, total, coupee = [], 0, 0, 0, False
    for _ in range(PAGES_MAX):
        page = client.get("/release", {"release-group": choisi.ident, "inc": "url-rels",
                                       "limit": 100, "offset": decalage})
        releases = _objets(page.get("releases"))
        for r in releases:
            trouvees, ign = _adresses(r, "album", titre=str(r.get("title") or ""),
                                      statut=str(r.get("status") or ""),
                                      pays=str(r.get("country") or ""), date=str(r.get("date") or ""))
            adresses += trouvees
            ignorees += ign
        decalage += len(releases)
        if not releases:
            break
        total = _total_annonce(page.get("release-count"))
        if decalage >= total:
            break
    else:  # trois pages pleines et des éditions encore annoncées : la lecture est coupée (F4)
        coupee = True
        log.info("  MusicBrainz : lecture coupée, %d édition(s) lue(s) sur %d annoncée(s)", decalage, total)
    _compter_ignorees(ignorees)
    exactes = [a for a in adresses if titles_match_strict(titre, a.titre)]
    if not exactes:
        return Lecture(None, REASON_NO_MATCH, "autre édition seule" if adresses else "aucun lien Qobuz")
    if any(adresse_rejetee(reco, a.url) for a in adresses):
        return Lecture(None, REASON_QOBUZ_REJETE, "adresse Qobuz de cet album déjà refusée")
    if coupee and rejet_qobuz_sur_la_carte(reco):
        # le rejet a pu viser une édition non lue : une autre édition ne vaut pas mieux (R-10)
        return Lecture(None, REASON_QOBUZ_REJETE,
                       f"éditions lues en partie ({decalage} sur {total}), un lien Qobuz déjà refusé")
    return Lecture(min(exactes, key=_cle_adresse).url, REASON_LINKED)


def _artiste(client: ClientMusicBrainz, reco: dict[str, Any], titre: str) -> Lecture:
    data = client.get("/artist", {"query": f'artist:"{_echapper(titre)}"', "limit": 10})
    candidats = [Candidate(PLATFORM_MUSICBRAINZ, "artist", f"https://musicbrainz.org/artist/{a['id']}",
                           str(a.get("name") or ""), ident=str(a["id"]))
                 for a in _objets(data.get("artists")) if a.get("id")]
    choisi, raison, detail = verdict(reco, candidats, want_artist_page=True, departager=False)
    if choisi is None:
        return Lecture(None, raison, detail)
    adresses, ignorees = _adresses(client.get(f"/artist/{choisi.ident}", {"inc": "url-rels"}), "artist")
    _compter_ignorees(ignorees)
    if not adresses:
        return Lecture(None, REASON_NO_MATCH, "aucun lien Qobuz")
    if any(adresse_rejetee(reco, a.url) for a in adresses):
        return Lecture(None, REASON_QOBUZ_REJETE, "adresse Qobuz de cet artiste déjà refusée")
    idents = {a.chemin.ident for a in adresses}
    if len(idents) > 1:
        return Lecture(None, REASON_AMBIGUOUS, f"{len(idents)} identifiants Qobuz pour cet artiste")
    return Lecture(min(adresses, key=_cle_adresse).url, REASON_LINKED)


def chercher(client: ClientMusicBrainz, reco: dict[str, Any], kind: str) -> Lecture:
    """L'adresse Qobuz d'un album ou d'un artiste, d'après MusicBrainz, ou la raison de son absence.

    Ne lève jamais `Indisponible` : MusicBrainz muet rend `qobuz-non-lu`, la carte
    attend (E4 à E6). Un morceau n'est pas cherché (« MORCEAU A »). Sans titre ni
    nom de créateur, rien ne part et le compte des pannes ne bouge pas.
    """
    if kind == "track":
        return Lecture(None, REASON_QOBUZ_MORCEAU)
    titre = str(reco.get("title") or "").strip()
    noms = creator_names(reco.get("creator"))
    if not titre:
        return Lecture(None, REASON_NO_MATCH, "titre vide")
    if kind == "album" and not noms:
        return Lecture(None, REASON_NO_CREATOR)
    try:
        lecture = _album(client, reco, titre, noms[0]) if kind == "album" else _artiste(client, reco, titre)
    except Indisponible as exc:
        if exc.cause == "en panne":
            client.carte_en_panne()
        return Lecture(None, REASON_QOBUZ_NON_LU, _DETAIL_NON_LU[exc.cause])
    client.carte_lue()
    return lecture
