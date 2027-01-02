"""La fiche ou la tournée Ticketac d'un spectacle, vue valide : un lien sûr, ou une raison nommée.

T1 de la PR 5 des liens (plan `pr-liens-spectacles.md`, § 1, § 4 et § 5). Le module prend un titre et un créateur, et
rend une `ResolutionBillet` (le lien, ou la raison du refus). Il ne lit aucune reco, n'écrit rien et ne connaît ni
l'environnement ni la source Ticketmaster : le choix du site, les précédents et l'écriture sont le travail de
`sources_liens` (T3). L'état d'un passage (« Ticketac arrêté », plans du site déjà lus) vit dans l'objet `Ticketac`, créé
une fois par passage.

Décisions d'Étienne :
- « BILLET A » (13/12/2026) : Ticketmaster d'abord, puis Ticketac ; ce module ne juge que Ticketac.
- « ROBOTS C » (14/12/2026) : rien n'est contourné, un site qui refuse reste refusé. Le `robots.txt` de Ticketac (relu le
  16/12/2026) interdit entre autres `*?filter*`, donc **la recherche du site (`/recherche?filter[query]=…`) n'est
  jamais appelée** ; `INTERDITS_ROBOTS` les recopie en dur (`urllib.robotparser` ignore les `*` au milieu d'un motif) et
  `_get` refuse toute adresse qu'ils couvrent, ou qui porte un paramètre `_=`, avant de l'envoyer. Un 403, un 429 ou un
  défi anti-robots arrête Ticketac pour tout le passage (E12) : plus aucune requête, la carte rend `http-error` avec
  `arret=True`. User-Agent générique, aucun nom ni adresse de contact.
- « PLANS C » (16/12/2026) : l'autocomplétion (`/recherche/autocomplete?term=…`, non interdite, non documentée) sur le
  créateur puis sur le titre ; **repli** sur les plans du site (`sitemap_spectacles.xml`, `sitemap_tournees.xml`, la voie
  que le site offre aux robots) quand elle ne répond plus : statut autre que 200, coupure ou fragment illisible. Les plans
  sont téléchargés au plus une fois par passage, même en cas d'échec. Une autocomplétion à 200 sans candidat est une
  réponse, pas un repli ; un 403 ou un défi n'en est pas un non plus. Le terme est envoyé sans accent (`normalize_text`) :
  « Une bonne soirée » rend un 500 (relevé du 16/12), « une bonne soiree » un 200.
- « LIEN A » : la page de tournée quand elle existe, cite le titre et que l'une de ses fiches passe ; sinon la fiche
  unique ; plusieurs fiches sans tournée : refus `plusieurs-salles` (même spectacle) ou `plusieurs-spectacles`. Une
  fiche dont seule la description citerait le titre (hors ouverture) ne fait poser aucun lien, mais compte comme une autre
  salle du spectacle d'une fiche juste (mesure du 16/12/2026 : la fiche de Quimper de « Message personnel », de Jessé).
- « SANS-CREATEUR A » : sans créateur, refus. « PASSE A » : un spectacle fini ne reçoit rien (`aucune-date`), jamais la
  page d'artiste ni la tournée d'un autre spectacle.
- « POEMES B » : aucun import de Reco, hors des comparateurs communs.

Règles (plan § 4, refuser plutôt que prendre un premier résultat) :
- l'interprète : `performer` de la fiche (liste de `Person` du JSON-LD), « Distribution » de la tournée, comparé par
  `youtube_videos.est_l_auteur` (nom entier, ou nom de deux mots au moins) ; `performer` vide : la fiche ne passe pas ;
- le titre, en mots entiers après `normalize_text`, dans une zone bornée jamais dans tout le texte : fiche = titre de la
  page et `name` du JSON-LD, plus la `description` si elle s'ouvre sur le titre (mesure du 16/12/2026 : la description
  cite aussi les spectacles précédents de l'artiste, « Après le succès de VIOLET… », et a fait poser la fiche de « Blanc »
  sur la carte « Violet » ; la vraie fiche de Lille s'ouvre sur « La vie de ta mère, de quoi ça parle ? ») ; tournée = titre de la page et sous-titre `<h2 class="tour__subtitle">`
  (relevé du 16/12 : le `<h1>` d'une tournée est « ARTISTE en tournée », le titre du spectacle n'y est pas) ;
- la date : `endDate` au jour de la recherche ou après, `startDate` à défaut ; vide, ou `EventCancelled` ou
  `EventPostponed` : `aucune-date`. L'horloge est injectée (F15) ;
- deux fiches d'un même spectacle ont le même nom, la ville ôtée (« BLANDINE LEHOUT À LILLE », « … À MURET » : relevé du
  16/12, le nom de la fiche porte la ville) ; deux noms différents : deux spectacles ;
- au plus 6 pages lues par carte, la tournée comprise ; pause injectée entre deux requêtes (0 en test).

Relevé du 16/12/2026 qui s'écarte du plan du 15/12 : une fiche disparue rend maintenant un vrai 404 (et non un 200) ; la
page 404 au statut 200 reste reconnue (`<title>Ticketac</title>` et `<h1>404`).
raccourci : un candidat n'est jugé que par le JSON-LD de sa page ; si Ticketac change cette forme, la fiche est
`unreadable` et le repli ne s'y substitue pas (il ne remplace que la recherche des candidats).
"""
from __future__ import annotations

import html
import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from urllib.parse import quote, urlsplit

import requests

from boutique_matching import hote, titre_de_defi, url_canonique
from common import log, normalize_text
from google_api import DELAI_S, Echec
from music_links_matching import REASON_NO_CREATOR, creator_names
from wikidata_matching import (
    RAISON_HTTP_ERROR,
    RAISON_NO_ENTITY,
    RAISON_OK,
    RAISON_UNREADABLE,
    Lien,
    Resolution,
)
from youtube_videos import est_l_auteur, noms_de_l_auteur

HOTE = "ticketac.com"
BASE = f"https://www.{HOTE}"
AUTOCOMPLETION = f"{BASE}/recherche/autocomplete"
PLANS = (f"{BASE}/sitemap_spectacles.xml", f"{BASE}/sitemap_tournees.xml")
USER_AGENT = "Mozilla/5.0 (compatible; lecteur-web)"
PAUSE_S = 1.5
MAX_PAGES = 6
ARRET_STATUTS = frozenset({403, 429})
RAISON_SANS_CREATEUR = REASON_NO_CREATOR
RAISON_PAGE_FAUSSE = "page-mismatch"
RAISON_SANS_DATE = "aucune-date"
RAISON_PLUSIEURS_SALLES = "plusieurs-salles"
RAISON_PLUSIEURS_SPECTACLES = "plusieurs-spectacles"
STATUTS_REFUSES = frozenset({"EventCancelled", "EventPostponed"})

#: Les `Disallow` du robots.txt de Ticketac, relevés le 16/12/2026 (les `Allow` ne concernent que des fichiers statiques).
INTERDITS_ROBOTS = (
    "*?filter*", "*?search-inner=*", "/panier*", "/artiste/applaudir*", "/alerte*", "/mon-compte*", "*/lieu/*",
    "/*archives?page=", "/*recherche-personnalisee*", "/*my_region*", "/*_=1", "/*motsclef=", "/*motscf=",
    "/*id_type_spectacle=", "/*choix-sur-plan*", "/*/alert", "/mot-de-passe*", "/*ajout?productShow*", "/spectacles/avis/*",
)
_INTERDITS = tuple(re.compile("".join(".*" if c == "*" else re.escape(c) for c in m)) for m in INTERDITS_ROBOTS)
_RE_ANTICACHE = re.compile(r"[?&]_=")
_RE_FICHE = re.compile(r"^/(?:spectacles|tournees)/(?!avis$)[\w.-]+$")
_RE_HREF = re.compile(r'data-href="(/(?:spectacles|tournees)/[^"?#]+)"')
_RE_GENRE = re.compile(r'data-search-suggestion-type="(\w+)"')
_RE_JSON_LD = re.compile(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)
_RE_TITRE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_RE_BALISES = re.compile(r"<[^>]+>")
_RE_SOUS_TITRE = re.compile(r'<h2[^>]*class="[^"]*tour__subtitle[^"]*"[^>]*>(.*?)</h2>', re.IGNORECASE | re.DOTALL)
_RE_DISTRIBUTION = re.compile(r'<section[^>]*class="casting[^"]*"[^>]*>(.*?)</section>', re.IGNORECASE | re.DOTALL)
_RE_ARTISTE = re.compile(r'<a[^>]*href="/artistes/[^"]*"[^>]*title="([^"]*)"', re.IGNORECASE)
_RE_EVENEMENT_TOURNEE = re.compile(r'card-body-title[^>]*>\s*<a[^>]*href="(/spectacles/[^"?#]+)"', re.IGNORECASE)
_RE_LOC = re.compile(r"<loc>([^<]+)</loc>\s*(?:<lastmod>([^<]+)</lastmod>)?")
_RE_404 = re.compile(r"<h1>\s*404\s*</h1>", re.IGNORECASE)


def interdit_par_robots(adresse: str) -> bool:
    """Vrai si `robots.txt` interdit l'adresse (chemin et paramètres), ou si elle porte un paramètre `_=` (jamais envoyé)."""
    coupe = urlsplit(adresse)
    chemin = coupe.path + (f"?{coupe.query}" if coupe.query else "")
    return any(m.match(chemin) for m in _INTERDITS) or bool(_RE_ANTICACHE.search(adresse))


def adresse_de_fiche(adresse: str) -> bool:
    """Contrôle d'avant l'écriture (I2) : `https://ticketac.com/spectacles/<fiche>` ou `/tournees/<page>`, sans
    paramètre ni ancre, hors `/spectacles/avis/` et de tout interdit du robots.txt. Ni page d'artiste, ni recherche.
    Une adresse que `urlsplit` ne sait pas couper (`https://[x/…`, canonique d'une page) est refusée, sans lever :
    sinon l'erreur sortait de `chercher` et le passage perdait ses refus retenus (revue de la PR 5, tour 2, 16/12)."""
    try:
        coupe = urlsplit(adresse)
        hote_lu = hote(adresse)
    except ValueError:
        return False
    return (coupe.scheme == "https" and hote_lu == HOTE and not coupe.query and not coupe.fragment == "https" and hote(adresse) == HOTE and not coupe.query and not coupe.fragment
            and bool(_RE_FICHE.match(coupe.path)) and not interdit_par_robots(adresse))


@dataclass(frozen=True)
class ResolutionBillet(Resolution):
    """`arret` : Ticketac a répondu 403, 429 ou un défi, et ne sera plus appelé de tout le passage (E12) ; `lues` : les
    pages de fiche, de tournée ou de plan lues pour cette carte (le relevé de la mesure, § 7)."""

    arret: bool = False
    lues: int = 0


class _Arret(Echec):
    """403, 429 ou défi anti-robots : Ticketac s'arrête pour le passage."""


def _texte(fragment: str) -> str:
    return " ".join(html.unescape(_RE_BALISES.sub(" ", fragment)).split())


def _mots(texte: str, titre: str) -> bool:
    """Le titre figure en mots entiers dans le texte, après `normalize_text` (« Graine » n'est pas dans « Graineterie »)."""
    return f" {normalize_text(titre)} " in f" {normalize_text(texte)} "


@dataclass(frozen=True)
class _Fiche:
    adresse: str
    zone: tuple[str, ...]  # titre de la page, `name` ; la `description` à part : elle ne compte que si elle s'ouvre sur le titre
    description: str
    interpretes: tuple[str, ...]
    spectacle: str  # le nom, la ville ôtée : deux fiches d'un même spectacle l'ont égal
    fin: date | None
    statut: str


def _json_ld_evenement(page: str) -> dict | None:
    for bloc in _RE_JSON_LD.findall(page):
        try:
            donnees = json.loads(bloc, strict=False)
        except ValueError:
            continue
        for d in donnees if isinstance(donnees, list) else [donnees]:
            if isinstance(d, dict) and str(d.get("@type", "")).endswith("Event"):
                return d
    return None


def _premier_objet(valeur: object) -> dict:
    """schema.org admet un objet seul ou une liste : le premier objet, `{}` si la valeur n'en porte pas (une chaîne,
    `null`, un nombre). R2 (tour 1, 16/12/2026) : le JSON-LD est lu sans jamais lever, une forme imprévue ne donne qu'une
    information de moins."""
    return next((v for v in (valeur if isinstance(valeur, list) else [valeur]) if isinstance(v, dict)), {})


def _interpretes(performer: object) -> tuple[str, ...]:
    """Les noms de `performer` : une liste de `Person`, un `Person` seul, une chaîne ou une liste de chaînes."""
    return tuple(str(p.get("name") or "") if isinstance(p, dict) else p if isinstance(p, str) else ""
                 for p in (performer if isinstance(performer, list) else [performer]))


def _lire_fiche(page: str, adresse: str) -> _Fiche | None:
    evenement = _json_ld_evenement(page)
    if evenement is None:
        return None
    titre = _RE_TITRE.search(page)
    nom = str(evenement.get("name") or "")
    # Sans ville lisible (`location` ou `address` en chaîne, ou absents), le nom reste entier : deux fiches d'un même
    # spectacle à deux endroits comptent alors pour deux spectacles (`plusieurs-spectacles`, un refus de plus) et jamais
    # pour un lien posé à tort ; une seule fiche reste jugée normalement.
    ville = normalize_text(str(_premier_objet(_premier_objet(evenement.get("location")).get("address")).get("addressLocality") or ""))
    spectacle = normalize_text(nom)
    if ville and spectacle.endswith(f" a {ville}"):
        spectacle = spectacle.removesuffix(f" a {ville}")
    try:
        fin = date.fromisoformat(str(evenement.get("endDate") or evenement.get("startDate") or "")[:10])
    except ValueError:
        fin = None
    interpretes = _interpretes(evenement.get("performer"))
    zone = (_texte(titre.group(1)) if titre else "", nom)
    return _Fiche(adresse, zone, str(evenement.get("description") or ""), interpretes, spectacle, fin, str(evenement.get("eventStatus") or "").rsplit("/", 1)[-1])


def _verdict(zone: tuple[str, ...], interpretes: tuple[str, ...], titre: str, auteurs: frozenset[str]) -> str:
    """`ok`, ou `page-mismatch` : l'interprète (liste vide : refus), puis le titre dans la zone bornée."""
    if not any(est_l_auteur(i, auteurs) for i in interpretes) or not any(_mots(z, titre) for z in zone):
        return RAISON_PAGE_FAUSSE
    return RAISON_OK


def _juger(fiche: _Fiche, titre: str, auteurs: frozenset[str], aujourdhui: date, *, description_entiere: bool = False) -> str:
    """`ok`, `page-mismatch` ou `aucune-date` (le bon spectacle, mais fini, vide, annulé ou reporté : règles 2 à 4).
    `description_entiere` : la description compte n'importe où (l'ancienne règle), pour repérer les fiches voisines."""
    description = normalize_text(fiche.description)
    ouverte = description == normalize_text(titre) or description.startswith(f"{normalize_text(titre)} ")
    verdict = _verdict(fiche.zone + ((fiche.description,) if ouverte or description_entiere else ()), fiche.interpretes, titre, auteurs)
    if verdict != RAISON_OK:
        return verdict
    return RAISON_OK if fiche.fin and fiche.fin >= aujourdhui and fiche.statut not in STATUTS_REFUSES else RAISON_SANS_DATE


def _canonique(page: str, adresse: str) -> str:
    """L'adresse que le site déclare, si elle passe `adresse_de_fiche` ; sinon celle qu'on a demandée (écrite au journal)."""
    declaree = url_canonique(page, adresse)
    if declaree == adresse or adresse_de_fiche(declaree):
        return declaree
    log.warning("  Ticketac : adresse canonique refusée (%s), celle de la demande est gardée", declaree[:120])
    return adresse


def _refus(raison: str, detail: str = "", lues: int = 0) -> ResolutionBillet:
    return ResolutionBillet((), raison, detail=detail, lues=lues)


def _plan_du_site(entrees: list[tuple[str, str]], noms: set[str]) -> list[str]:
    """Les adresses du plan dont le nom (`nom-de-l-artiste-2`) contient, en mots entiers, un des noms ; les tournées
    d'abord, puis les plus récemment modifiées d'abord (le plafond de pages écarte les plus anciennes)."""
    gardes = [(a, m) for a, m in entrees if any(f" {n} " in f" {normalize_text(a.rsplit('/', 1)[-1])} " for n in noms)]
    gardes.sort(key=lambda e: e[1], reverse=True)
    gardes.sort(key=lambda e: "/tournees/" not in e[0])
    return [a for a, _ in gardes]


class Ticketac:
    """Le client d'un passage : une session, l'horloge et la pause injectées, l'arrêt et les plans retenus."""

    def __init__(self, session: requests.Session, *, aujourdhui: Callable[[], date] = date.today,
                 pause: float = PAUSE_S, dormir: Callable[[float], None] = time.sleep) -> None:
        self.session, self._aujourdhui, self._pause, self._dormir = session, aujourdhui, pause, dormir
        self.arrete = False
        self.requetes = 0
        self._lues = 0
        self._plans: list[tuple[str, str]] | Echec | None = None
        self._fiches: dict[str, _Fiche | None] = {}

    def _get(self, adresse: str) -> requests.Response:
        if self.arrete:
            raise _Arret(RAISON_HTTP_ERROR, "Ticketac arrêté pour ce passage")
        if interdit_par_robots(adresse):  # le code ne doit jamais en demander une : une erreur de programme, pas une panne
            raise ValueError(f"adresse interdite par le robots.txt de Ticketac : {urlsplit(adresse).path}")
        if self.requetes:
            self._dormir(self._pause)
        self.requetes += 1
        try:
            reponse = self.session.get(adresse, headers={"User-Agent": USER_AGENT}, timeout=DELAI_S)
        except requests.RequestException as exc:  # F4 : le journal dit pourquoi
            log.warning("  Ticketac : coupure (%s)", type(exc).__name__)
            raise Echec(RAISON_HTTP_ERROR, "Ticketac : coupure réseau") from None
        if reponse.status_code in ARRET_STATUTS or titre_de_defi(reponse.text):
            self.arrete = True
            texte = f"Ticketac : réponse {reponse.status_code}" if reponse.status_code in ARRET_STATUTS else "Ticketac : défi anti-robots"
            log.warning("  %s, arrêté pour le passage", texte)
            raise _Arret(RAISON_HTTP_ERROR, texte)
        return reponse

    def _page(self, adresse: str) -> requests.Response | None:
        """La page, ou None quand le site n'en a pas (404, ou la page 404 rendue au statut 200)."""
        reponse = self._get(adresse)
        if reponse.status_code == 404 or (reponse.status_code == 200 and "<title>Ticketac</title>" in reponse.text
                                          and _RE_404.search(reponse.text)):
            return None
        if reponse.status_code != 200:
            raise Echec(RAISON_HTTP_ERROR, f"Ticketac : réponse {reponse.status_code}")
        return reponse

    def _autocompletion(self, terme: str) -> list[str] | None:
        """Les adresses suggérées (fiches et tournées) ; None quand elle ne répond plus : le repli (PLANS C)."""
        try:
            reponse = self._get(f"{AUTOCOMPLETION}?term={quote(normalize_text(terme))}")
        except _Arret:
            raise
        except Echec:
            return None
        if reponse.status_code != 200 or not _RE_GENRE.search(reponse.text):
            log.warning("  Ticketac : autocomplétion muette (réponse %s), repli sur les plans du site", reponse.status_code)
            return None
        morceaux = _RE_GENRE.split(reponse.text)
        adresses = [BASE + h for genre, bloc in zip(morceaux[1::2], morceaux[2::2], strict=True)
                    if genre in ("spectacle", "tournee") for h in _RE_HREF.findall(bloc)]
        return [a for a in dict.fromkeys(adresses) if adresse_de_fiche(a)]

    def _entrees_des_plans(self) -> list[tuple[str, str]]:
        """Les adresses des deux plans, téléchargés une seule fois par passage (le premier échec est gardé aussi)."""
        if self._plans is None:
            try:
                entrees: list[tuple[str, str]] = []
                for plan in PLANS:
                    reponse = self._get(plan)
                    if reponse.status_code != 200:
                        raise Echec(RAISON_HTTP_ERROR, f"Ticketac : plan du site, réponse {reponse.status_code}")
                    entrees += [(a, m or "") for a, m in _RE_LOC.findall(reponse.text) if adresse_de_fiche(a)]
                self._plans = entrees
            except _Arret:
                raise
            except Echec as echec:
                self._plans = echec
        if isinstance(self._plans, Echec):
            raise self._plans
        return self._plans

    def _candidats(self, titre: str, createur: str) -> list[str]:
        """Les adresses à lire : tournées d'abord, sans doublon, l'autocomplétion du créateur puis du titre ; les plans
        du site si l'une des deux n'a pas répondu."""
        premier = creator_names(createur)[0]
        termes = [premier, *([titre] if normalize_text(titre) != normalize_text(premier) else [])]
        trouvees: list[str] = []
        repli = False
        for terme in termes:
            suggerees = self._autocompletion(terme)
            repli = repli or suggerees is None
            trouvees += suggerees or []
        if repli:
            trouvees += _plan_du_site(self._entrees_des_plans(), {*noms_de_l_auteur(createur), normalize_text(titre)})
        trouvees = list(dict.fromkeys(trouvees))
        return sorted(trouvees, key=lambda a: "/tournees/" not in a)

    def _fiche(self, adresse: str) -> _Fiche | None:
        """La fiche lue (None : page absente) ; une page n'est lue qu'une fois par carte. Une page sans événement
        JSON-LD est `unreadable` pour la carte : le site a changé de forme, ce n'est pas un spectacle absent."""
        if adresse not in self._fiches:
            self._lues += 1
            page = self._page(adresse)
            fiche = _lire_fiche(page.text, _canonique(page.text, adresse)) if page else None
            if page and fiche is None:
                raise Echec(RAISON_UNREADABLE, f"Ticketac : pas d'événement JSON-LD dans {urlsplit(adresse).path}")
            self._fiches[adresse] = fiche
        return self._fiches[adresse]

    def _tournee(self, adresse: str, titre: str, auteurs: frozenset[str], aujourdhui: date) -> ResolutionBillet | str:
        """La tournée posée, ou la raison de son refus : le titre dans sa zone, un interprète de sa « Distribution », et une
        de ses fiches (règles 2 à 4) ; un refus n'écarte pas les fiches seules."""
        self._lues += 1
        page = self._page(adresse)
        if page is None:
            return RAISON_NO_ENTITY
        sous_titre = _RE_SOUS_TITRE.search(page.text)
        titre_page = _RE_TITRE.search(page.text)
        zone = tuple(_texte(m.group(1)) for m in (titre_page, sous_titre) if m)
        distribution = _RE_DISTRIBUTION.search(page.text)
        interpretes = tuple(html.unescape(i) for i in _RE_ARTISTE.findall(distribution.group(1))) if distribution else ()
        if _verdict(zone, interpretes, titre, auteurs) != RAISON_OK:
            return RAISON_PAGE_FAUSSE
        verdicts = []
        # R1 (tour 1) : un lien lu sur la page n'est demandé que s'il passe `adresse_de_fiche` (jamais un interdit du robots.txt)
        liens = (h for h in _RE_EVENEMENT_TOURNEE.findall(page.text) if adresse_de_fiche(BASE + h))
        for href in dict.fromkeys(liens):
            if self._lues >= MAX_PAGES:
                break
            fiche = self._fiche(BASE + href)
            verdicts.append(_juger(fiche, titre, auteurs, aujourdhui) if fiche else RAISON_NO_ENTITY)
            if verdicts[-1] == RAISON_OK:
                lien = Lien("ticketac", "buy", "neutral", "Ticketac", _canonique(page.text, adresse))
                return ResolutionBillet((lien,), RAISON_OK, preuve="tournee+fiche", lues=self._lues)
        return next((r for r in (RAISON_SANS_DATE, RAISON_PAGE_FAUSSE) if r in verdicts), RAISON_NO_ENTITY)

    def chercher(self, titre: str, createur: str | None) -> ResolutionBillet:
        """Le lien Ticketac de ce spectacle, ou la raison du refus. Une panne pour cette carte rend `http-error` ; après un
        403, un 429 ou un défi, `arret` est vrai et plus aucune requête n'est faite."""
        if not creator_names(createur) or not titre.strip():
            return _refus(RAISON_SANS_CREATEUR, titre)
        self._lues, self._fiches = 0, {}
        try:
            return self._chercher(titre, createur or "")
        except _Arret as arret:
            return ResolutionBillet((), arret.raison, detail=arret.texte, arret=True, lues=self._lues)
        except Echec as echec:
            return _refus(echec.raison, echec.texte, self._lues)

    def _chercher(self, titre: str, createur: str) -> ResolutionBillet:
        aujourdhui, auteurs = self._aujourdhui(), noms_de_l_auteur(createur)
        adresses = self._candidats(titre, createur)
        if not adresses:
            return _refus(RAISON_NO_ENTITY, titre, self._lues)
        raisons: list[str] = []
        for adresse in (a for a in adresses if "/tournees/" in a and self._lues < MAX_PAGES):
            resultat = self._tournee(adresse, titre, auteurs, aujourdhui)
            if isinstance(resultat, ResolutionBillet):
                return resultat
            raisons.append(resultat)
        # Une fiche « voisine » ne passe pas la règle du titre mais passerait avec la description jugée n'importe où : elle ne
        # fait jamais poser de lien, mais compte comme une autre salle du même spectacle que les fiches justes (mesure du
        # 16/12/2026 : la fiche de Quimper de « Message personnel » (Jessé) ne cite le titre qu'au milieu de sa description ;
        # sans elle, le lien de Toulouse seul aurait été posé). Les voisines d'un autre spectacle sont ignorées.
        justes: list[_Fiche] = []
        voisines: list[_Fiche] = []
        for adresse in (a for a in adresses if "/tournees/" not in a):
            if self._lues >= MAX_PAGES and adresse not in self._fiches:
                break
            fiche = self._fiche(adresse)
            raison = _juger(fiche, titre, auteurs, aujourdhui) if fiche else RAISON_NO_ENTITY
            raisons.append(raison)
            if raison == RAISON_OK:
                justes.append(fiche)
            elif fiche and _juger(fiche, titre, auteurs, aujourdhui, description_entiere=True) == RAISON_OK:
                voisines.append(fiche)
        if len({f.spectacle for f in justes}) > 1:
            return _refus(RAISON_PLUSIEURS_SPECTACLES, " ; ".join(f.adresse for f in justes), self._lues)
        salles = [*justes, *(v for v in voisines if justes and v.spectacle == justes[0].spectacle)]
        if len(salles) > 1:
            return _refus(RAISON_PLUSIEURS_SALLES, " ; ".join(f.adresse for f in salles), self._lues)
        if justes:
            lien = Lien("ticketac", "buy", "neutral", "Ticketac", justes[0].adresse)
            return ResolutionBillet((lien,), RAISON_OK, preuve="fiche", lues=self._lues)
        raison = next((r for r in (RAISON_SANS_DATE, RAISON_PAGE_FAUSSE) if r in raisons), RAISON_NO_ENTITY)
        return _refus(raison, titre, self._lues)
