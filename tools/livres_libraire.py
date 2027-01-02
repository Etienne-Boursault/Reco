"""La fiche Leslibraires.fr d'un livre, trouvée par son ISBN et vue valide : un lien sûr, ou une raison nommée.

T2 de la PR 4 des liens (plan `pr-liens-livres.md`, § 4 règles 3 à 5 et § 5). Le module prend un titre, un créateur,
une session HTTP et la recherche d'ISBN (`livres_isbn.RechercheIsbn`) ; il rend une `Resolution` (le lien, ou la raison
du refus). L'ISBN de la première fiche juste est porté par `qid`, comme l'identifiant de chaîne l'est pour YouTube ; la
liste de tous les ISBN dont la fiche passe, par `ResolutionLivre.isbn`. Il ne lit aucune reco et n'écrit rien : l'écriture, l'ISBN de la carte et les précédents sont le travail de `sources_liens` (T3a).

Décisions d'Étienne, 14/12/2026 :
- « LIBRAIRE A » : le lien posé est la fiche Leslibraires.fr trouvée par l'ISBN et vue valide ; libellé
  « Leslibraires.fr », `kind: buy`, éthique `indie`, adresse **canonique** de la fiche (celle que le site déclare, ou à
  défaut celle qu'il a résolue), jamais l'adresse demandée.
- « EDITIONS A » : quand plusieurs éditions imprimées passent, le lien posé est celui de la première dans l'ordre des
  candidats (Google, puis BnF).
- « ISBN-MULTI A » (14/12/2026, 15 h 08) : plusieurs ISBN par carte. Tous les candidats (au plus 6) sont donc jugés, avec
  la pause entre deux fiches, et `ResolutionLivre.isbn` rend, dans l'ordre et sans doublon, les ISBN-13 dont la fiche
  passe. Une panne de fiche **après** une première fiche juste garde le lien et les ISBN déjà vus : la raison reste
  `ok`, et `ResolutionLivre.panne` porte le texte de la panne (l'appelant ne doit pas croire la liste complète) ; de
  même une source d'ISBN muette (`pannes_sources`, revue, tour 1, R1) : `incomplete` les réunit. Avant
  toute fiche juste, c'est une panne (`http-error`). Le champ de liste de la carte et la règle de réunion sont une PR
  suivante : ce module n'écrit rien.
- « ROBOTS C » : tout est permis, rien n'est contourné. Un 403, un 429, un 5xx, un défi anti-robots ou une coupure est
  une panne, jamais un refus ni une piste à contourner. Un 503 (vu le 14/12) a une seule reprise, après `ATTENTE_503_S`.

Revue de la mesure F12 sur venus, 14/12/2026 (journal « Mesure F12 sur venus » et suivante) :
- R1 : sur un 200, le défi anti-robots se lit dans la balise `<title>` (« Just a moment », « Attention Required »), pas
  dans le corps : la description d'un livre peut contenir ces mots. Les marques techniques de Cloudflare (script
  `challenge-platform`, `cf-chl`) restent cherchées dans tout le corps (0 des 159 vraies pages).
- R3 : les deux sources d'ISBN muettes pour ce livre le mettent en attente (`partiel`), sans arrêter la source ; une
  panne de Leslibraires.fr elle-même (`http-error`) l'arrête. Revue, tour 2 : quand les deux sont muettes depuis
  plusieurs livres de suite (`Candidats.arreter`), la source s'arrête aussi (`http-error`), pour que la panne se voie.
- M1 : l'auteur est le texte de tout élément qui porte `itemprop="author"` (6 fiches sur 101 : `<h2 itemprop="author">`
  sans lien) ; « De » de la forme habituelle est hors de l'élément. Revue, tour 2 : un lecteur HTML suit les éléments
  imbriqués (`<span itemprop="author"><span>Prénom</span> <span>Nom</span></span>`).
- M2 : le titre est le texte du `<h1>` hors des liens (3 fiches sur 101 : lien de série qui double le titre). Revue,
  tour 2 : le titre peut être lui-même un lien ; le texte entier, puis celui de chaque lien, sont aussi essayés.
- M3 : 28 cartes sur 107 en 503 en rafale au premier passage : l'unique reprise attend 5 s, pas la pause entre fiches.
- « POEMES B » : le module ne connaît ni Reco ni sa configuration ; il n'importe que les comparateurs communs.

La recherche `/recherche/?q=<ISBN>` redirige vers `/article/<ISBN>`, puis vers `/livre/<n>-…` (relevé du 14/12 : 302,
301, 200). Une fiche passe seulement si, ensemble : l'adresse résolue et la canonique sont sous `/livre/` de
`leslibraires.fr` (l'édition numérique, `/ebook/`, et une page de résultats ne passent pas : `page-de-resultats`) ;
`gtin13` est le même ISBN ; `itemprop="name"` s'accorde strictement au titre ; `itemprop="author"` s'accorde au
créateur ; le format est imprimé (liste fermée : Broché, Poche, Relié, Cartonné ; toute autre valeur, ou son absence :
`format-exclu`, ce qui écarte le livre audio et le coffret) ; le fil de catégories ne dit ni bande dessinée ni manga
(la BD adaptée d'un roman : `format-exclu`). Seul « Broché » est vu ; les autres valeurs se relèvent à la mesure.

Quand rien ne passe : `isbn-page-absent` (aucune fiche : 404), `page-de-resultats`, `page-mismatch` ou `format-exclu`
(la fiche a été lue) ; `no-isbn-found` si les deux sources ont répondu sans candidat ; `partiel` (attendre, ni
précédent ni « cherchée ») si une source d'ISBN, ou les deux, sont en panne pour ce livre et qu'aucune fiche ne passe ;
`http-error` si Leslibraires est en panne, ou si les deux sources d'ISBN sont muettes depuis plusieurs livres de suite. Une carte qui a déjà un ISBN passe directement à la fiche (règle 5) : il n'est
jamais remplacé, et sans fiche qui passe le refus est `isbn-page-absent`.
"""
from __future__ import annotations

import html
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urlsplit

import requests

from boutique_matching import (
    auteur_correspond,
    eans_valides,
    hote,
    titre_de_defi,
    titres_correspondent,
    url_canonique,
)
from common import log, normalize_text
from google_api import DELAI_S, Echec
from livres_isbn import USER_AGENT, RechercheIsbn
from music_links_matching import REASON_NO_CREATOR, creator_names
from wikidata_matching import (
    RAISON_HTTP_ERROR,
    RAISON_ID_MISMATCH,
    RAISON_OK,
    RAISON_PARTIEL,
    Lien,
    Resolution,
)

HOTE = "leslibraires.fr"
RECHERCHE = f"https://www.{HOTE}/recherche/"
PAUSE_S = 1.0
ATTENTE_503_S = 5.0
RAISON_SANS_CREATEUR = REASON_NO_CREATOR
RAISON_SANS_ISBN = "no-isbn-found"
RAISON_PAGE_ABSENTE = "isbn-page-absent"
RAISON_RESULTATS = "page-de-resultats"
RAISON_PAGE_FAUSSE = "page-mismatch"
RAISON_FORMAT = "format-exclu"
FORMATS_IMPRIMES = frozenset({"broche", "poche", "relie", "cartonne"})
_RE_LIVRE = re.compile(r"^/livre/\d+-[\w-]+/?$")
_RE_BALISES = re.compile(r"<[^>]+>")
_RE_GTIN = re.compile(r'<meta[^>]*itemprop="gtin13"[^>]*content="([^"]*)"', re.IGNORECASE)
_RE_NOM = re.compile(r'<h1[^>]*itemprop="name"[^>]*>(.*?)</h1>', re.IGNORECASE | re.DOTALL)
_VIDES = frozenset({"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"})
_RE_FORMAT = re.compile(r'<th[^>]*>\s*Format\s*</th>\s*<td[^>]*>(.*?)</td>', re.IGNORECASE | re.DOTALL)
_RE_FIL = re.compile(r'<nav[^>]*aria-label="breadcrumb"[^>]*>(.*?)</nav>', re.IGNORECASE | re.DOTALL)
_RE_LIEN = re.compile(r"<a[^>]*>(.*?)</a>", re.IGNORECASE | re.DOTALL)
_RE_BD = re.compile(r"\b(?:bandes? dessinees?|bd|mangas?)\b")
_RE_DEFI = re.compile(r"challenge-platform|cf-chl", re.IGNORECASE)


@dataclass(frozen=True)
class ResolutionLivre(Resolution):
    """La résolution d'un livre : `qid` est l'ISBN de la première fiche juste, `isbn` tous ceux dont la fiche passe
    (ordre des candidats, sans doublon), `panne` la panne de fiche survenue après la première fiche juste (vide sinon),
    `pannes_sources` les pannes des sources d'ISBN (Google Books, BnF) pour ce livre. « ISBN-MULTI A », revue, tour 1, R1 :
    l'une ou l'autre rend la liste `isbn` incomplète (`incomplete`) alors que la raison reste `ok` ; un appelant qui
    écrit la liste pour toujours (`sources_liens._ecrire_isbn`, `isbn_reprise`) doit le lire ici, pas dans `detail`."""

    isbn: tuple[str, ...] = ()
    panne: str = ""
    pannes_sources: tuple[str, ...] = ()

    @property
    def incomplete(self) -> bool:
        """Vrai si la liste d'ISBN a pu être tronquée : une source d'ISBN muette, ou une fiche en panne."""
        return bool(self.panne or self.pannes_sources)


def _refus(raison: str, detail: str = "") -> ResolutionLivre:
    return ResolutionLivre((), raison, detail=detail)


def _texte(fragment: str) -> str:
    return " ".join(html.unescape(_RE_BALISES.sub(" ", fragment)).split())


def _titres_du_livre(fragment: str) -> list[str]:
    """Les lectures du `<h1>`, la première pour le détail d'un refus : le texte hors des liens (un lien de série double
    le titre, M2), le texte entier, puis celui de chaque lien (le titre peut être un lien, revue, tour 2)."""
    lectures = [_texte(_RE_LIEN.sub(" ", fragment)), _texte(fragment), *map(_texte, _RE_LIEN.findall(fragment))]
    return [t for t in dict.fromkeys(lectures) if t]


class _Auteurs(HTMLParser):
    """Le texte de chaque élément qui porte `itemprop="author"`, éléments imbriqués compris (revue, tour 2)."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.auteurs: list[str] = []
        self._ouverts: list[str] = []  # les balises ouvertes depuis celle de l'auteur, elle comprise
        self._morceaux: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _VIDES:
            return
        if self._ouverts:
            self._ouverts.append(tag)
        elif "author" in (dict(attrs).get("itemprop") or "").split():
            self._ouverts, self._morceaux = [tag], []

    def handle_endtag(self, tag: str) -> None:
        if tag not in self._ouverts:
            return
        while self._ouverts.pop() != tag:  # une balise restée ouverte se ferme avec son parent
            pass
        if not self._ouverts and (texte := " ".join(" ".join(self._morceaux).split())):
            self.auteurs.append(texte)

    def handle_data(self, data: str) -> None:
        if self._ouverts:
            self._morceaux.append(data)


def _auteurs(page: str) -> list[str]:
    lecteur = _Auteurs()
    lecteur.feed(page)
    lecteur.close()
    return lecteur.auteurs


def _page(session: requests.Session, isbn: str, attente: float, dormir: Callable[[float], None]) -> Any | None:
    """La réponse de la recherche par ISBN, redirections suivies ; None si le site n'a pas de page (404).

    Un 503 a une seule reprise après `attente` ; tout autre refus ou coupure lève `Echec` : aucun contournement."""
    for essai in (1, 2):
        try:
            reponse = session.get(RECHERCHE, params={"q": isbn}, headers={"User-Agent": USER_AGENT}, timeout=DELAI_S)
        except requests.RequestException as exc:  # F4 : le journal dit pourquoi, sans l'adresse de la requête
            log.warning("  Leslibraires.fr : coupure (%s)", type(exc).__name__)
            raise Echec(RAISON_HTTP_ERROR, "Leslibraires.fr : coupure réseau") from None
        if reponse.status_code == 503 and essai == 1:
            dormir(attente)
            continue
        break
    if reponse.status_code == 404:
        return None
    if reponse.status_code != 200:
        raise Echec(RAISON_HTTP_ERROR, f"Leslibraires.fr : réponse {reponse.status_code}")
    if _RE_DEFI.search(reponse.text) or titre_de_defi(reponse.text):
        raise Echec(RAISON_HTTP_ERROR, "Leslibraires.fr : défi anti-robots")
    return reponse


def sur_fiche(adresse: str) -> bool:
    """Hôte `leslibraires.fr` et chemin `/livre/<n>-…` : ni l'édition numérique, ni une page de résultats."""
    return hote(adresse) == HOTE and bool(_RE_LIVRE.match(urlsplit(adresse).path))


def _juger(reponse: Any, isbn: str, titre: str, createur: str) -> tuple[Lien | None, str, str]:
    """(le lien, ou None) et, à défaut, la raison et le détail du refus de cette fiche."""
    page, adresse = reponse.text, url_canonique(reponse.text, reponse.url)
    if not (sur_fiche(reponse.url) and sur_fiche(adresse)):
        return None, RAISON_RESULTATS, urlsplit(reponse.url).path
    gtin, nom = _RE_GTIN.search(page), _RE_NOM.search(page)
    auteurs = _auteurs(page)
    lus = _titres_du_livre(nom.group(1)) if nom else []
    if not (gtin and gtin.group(1) == isbn and any(titres_correspondent(t, titre) for t in lus)
            and auteurs and auteur_correspond(auteurs, createur)):
        return None, RAISON_PAGE_FAUSSE, f"fiche de « {lus[0] if lus else '?'} »"
    forme = _RE_FORMAT.search(page)
    format_ = normalize_text(_texte(forme.group(1))) if forme else ""
    fil = normalize_text(" ".join(_texte(a) for n in _RE_FIL.findall(page) for a in _RE_LIEN.findall(n)))
    if format_ not in FORMATS_IMPRIMES or _RE_BD.search(fil):
        return None, RAISON_FORMAT, f"format « {format_ or 'absent'} »" if format_ not in FORMATS_IMPRIMES else "bande dessinée"
    return Lien("leslibraires", "buy", "indie", "Leslibraires.fr", adresse), RAISON_OK, ""


def chercher(session: requests.Session, recherche: RechercheIsbn, titre: str, createur: str | None, *,
             isbn: str | None = None, pause: float = PAUSE_S, attente: float = ATTENTE_503_S,
             dormir: Callable[[float], None] = time.sleep) -> ResolutionLivre:
    """Le lien de la fiche Leslibraires de ce livre, ou la raison du refus.

    `isbn` est celui de la carte (règle 5) : il passe directement à la fiche, sans interroger Google ni la BnF.
    `pause` sépare deux fiches, `attente` précède l'unique reprise d'un 503 (F15 : `dormir` est injecté en test). Toutes les fiches sont jugées (ISBN-MULTI A) ; le lien est celui de
    la première qui passe, `qid` son ISBN, `isbn` la liste de celles qui passent.
    """
    if not creator_names(createur) or not titre.strip():
        return _refus(RAISON_SANS_CREATEUR, titre)
    if isbn:
        valides = eans_valides([isbn])
        if not valides:
            return _refus(RAISON_ID_MISMATCH, "ISBN de la carte illisible")
        candidats, pannes = valides, ()
    else:
        trouves = recherche.chercher(titre, createur)
        if trouves.arreter:  # les deux sources muettes depuis plusieurs livres : la panne doit se voir (revue, tour 2)
            return _refus(RAISON_HTTP_ERROR, "sources d'ISBN muettes sur plusieurs livres de suite : "
                          + " ; ".join(trouves.pannes))
        candidats, pannes = list(dict.fromkeys(trouves.isbn)), trouves.pannes
    refus: list[tuple[str, str]] = []
    bons: list[tuple[str, Lien]] = []
    panne = ""
    for rang, candidat in enumerate(candidats):
        if rang:
            dormir(pause)
        try:
            reponse = _page(session, candidat, attente, dormir)
        except Echec as echec:
            if not bons:
                return _refus(echec.raison, echec.texte)
            panne = echec.texte  # ISBN-MULTI A : le lien et les ISBN déjà vus sont gardés, la panne est dite
            break
        if reponse is None:
            refus.append((RAISON_PAGE_ABSENTE, f"{candidat} : pas de fiche"))
            continue
        lien, raison, detail = _juger(reponse, candidat, titre, createur)
        if lien:
            bons.append((candidat, lien))
        else:
            refus.append((raison, f"{candidat} : {detail}"))
    if bons:  # EDITIONS A : le lien de la première qui passe
        return ResolutionLivre((bons[0][1],), RAISON_OK, preuve="isbn+fiche", qid=bons[0][0],
                               detail=" ; ".join(pannes), isbn=tuple(i for i, _ in bons), panne=panne,
                               pannes_sources=tuple(pannes))
    detail = " ; ".join([*pannes, *(d for _, d in refus)])
    if pannes:  # une source d'ISBN muette, ou les deux : ce livre attend le passage suivant, la source continue (R3)
        return _refus(RAISON_PARTIEL, detail)
    if not candidats:
        return _refus(RAISON_SANS_ISBN, titre)
    if isbn:
        return _refus(RAISON_PAGE_ABSENTE, detail)
    raisons = {r for r, _ in refus}
    return _refus(next(r for r in (RAISON_FORMAT, RAISON_PAGE_FAUSSE, RAISON_RESULTATS, RAISON_PAGE_ABSENTE)
                       if r in raisons), detail)
