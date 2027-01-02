"""Qobuz — de l'adresse de MusicBrainz à la page lue : tables B et L du plan `pr-liens-qobuz-pages` (v4, tranche T2).

CE QUE FAIT CE MODULE (NAVIGATEUR B, NAVIGATEUR-2 A, LOCALE A, LOCALE-2 B, BUDGET A, 17 et 18/12/2026)
-----------------------------------------------------------------------------------------------------
`pages_sans_lever` reçoit la sortie de C (`Lecture`, MusicBrainz) et rend la résolution finale de la carte :
- une adresse `fr-fr` de C reste posée comme en PR 6 (B4) ;
- une adresse étrangère de C ouvre la page `fr-fr` de même identifiant (table L) ; si cette page ne se vérifie pas,
  l'adresse étrangère est posée, la raison écrite dans `MusicLink.source` (préfixe `PREFIXE_LOCALE`, L2, L3b, L4, L5) ;
  une page qui prouve l'album faux (autre identifiant, L3a) ne pose rien : la recherche prend le relais ;
- une carte que C n'a pas pu lire ou n'a pas trouvée (B6, B7) passe par la recherche Qobuz, puis par la page du
  candidat. Un morceau n'arrive jamais ici (MORCEAU A) ; une carte dont l'éditeur a refusé un lien Qobuz n'ouvre
  aucune page, quelle que soit la branche, et rend la sortie de C telle quelle (B8, R-10 ; tour 1 de la revue, 26/12/2026).
Le lecteur (`EtatPages` ou une doublure : `fermeture`, `lire`, `compter`, `arreter`) vient de `qobuz_obscura` ;
sa table O (ouverture) y est jugée avant CHAQUE page (`_lire`).

Écart au plan (T2, 18/12/2026) : B6 et B7 avec B coupée par `RECO_QOBUZ_PAGES=0` (O1) rendent la sortie de C telle
quelle, et non `qobuz-non-lu` : § 9 et § 11 du plan veulent que l'interrupteur « revienne à la PR 6 seule » ;
O2 à O4 rendent `qobuz-non-lu` avec la cause (B9).
Raccourci : pour un artiste, la recherche ne donne pas de nom lisible ; au plus `PAGES_ARTISTES` pages de candidats
sont ouvertes et confirmées par leur titre, ce qui coûte jusqu'à cinq pages par carte d'artiste.
"""
from __future__ import annotations

import html as htmllib
import json
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote, urlsplit

from common import log
from music_links_clients import search_query
from music_links_matching import (
    PLATFORM_QOBUZ,
    PLATFORMS,
    REASON_AMBIGUOUS,
    REASON_ARTIST_MISMATCH,
    REASON_LINKED,
    REASON_NO_MATCH,
    REASON_QOBUZ_NON_LU,
    REASON_TITLE_MISMATCH,
    Candidate,
    MusicLink,
    Resolution,
    titles_match_strict,
    verdict,
)
from music_links_qobuz import chemin_qobuz, rejet_qobuz_sur_la_carte
from qobuz_musicbrainz import Lecture
from qobuz_obscura import (
    _RE_JSON_LD,
    ALBUM,
    ARTISTE,
    CAUSE_COUPEE,
    CAUSE_ILLISIBLE,
    CAUSE_REFUS,
    INCONNUE,
    INTROUVABLE,
    PAGES,
    RECHERCHE,
    REFUS,
    EtatPages,
    Page,
)

#: Préfixe de `MusicLink.source` pour une adresse étrangère posée : ce qui suit est la raison (§ 6 du plan).
PREFIXE_LOCALE = "qobuz-locale:"
RECHERCHE_URL = "https://www.qobuz.com/fr-fr/search?q="
PAGES_ARTISTES = 5
_REGION = re.compile(r"^/[a-z]{2}-[a-z]{2}(?=/)", re.IGNORECASE)
_RE_BALISE_A = re.compile(r"<a\b[^>]*>", re.IGNORECASE)
_RE_HREF_ALBUM = re.compile(r'href="(/[a-z]{2}-[a-z]{2}/album/[^"]+)"', re.IGNORECASE)
_RE_HREF_ARTISTE = re.compile(r'href="(/[a-z]{2}-[a-z]{2}/interpreter/[^"]+)"', re.IGNORECASE)
# Le titre et l'artiste ne traversent jamais un guillemet : sur la vraie page, `title` est suivi d'un `aria-label` de même
# texte, et un `(.+)` allait jusqu'au « par » du second (défaut du 26/12/2026). Le titre reste gourmand : il peut contenir « par ».
_RE_DETAIL = re.compile(r'title="Plus de détails sur ([^"]+) par ([^"]+?)\."', re.IGNORECASE)
_RE_NOM_ARTISTE = re.compile(r"<title>\s*Discographie de (.+?) - ", re.IGNORECASE)


@dataclass(frozen=True)
class Contexte:
    """Ce que `run` donne à B : le lecteur de l'étape, `RECO_QOBUZ_PAGES` lue une fois (R-14), le budget de l'étape."""

    lecteur: EtatPages | Any
    actif: bool
    budget: float


def lecteur_du_processus() -> EtatPages:
    """Le lecteur partagé par tous les `run` du processus ; `serve` n'est lancé qu'à la première page."""
    return PAGES


class _NonLu(Exception):
    """La page n'a pas pu être lue : `cause` est celle que dit la table O ou le sort de la page (B9 à B11, L4, L5)."""

    def __init__(self, cause: str) -> None:
        super().__init__(cause)
        self.cause = cause


def _lire(ctx: Contexte, url: str) -> Page:
    """Une page, après le jugement de la table O ; `refus` et `inconnue` sont des `_NonLu` (B10, B11)."""
    cause = ctx.lecteur.fermeture(ctx.actif, ctx.budget)
    if cause:
        raise _NonLu(cause)
    page = ctx.lecteur.lire(url)
    if page.sort in (REFUS, INCONNUE):
        raise _NonLu(ctx.lecteur.fermeture(ctx.actif, ctx.budget)
                     or (CAUSE_REFUS if page.sort == REFUS else CAUSE_ILLISIBLE))
    return page


def _lien(url: str, kind: str, source: str = "") -> MusicLink:
    chemin = chemin_qobuz(url)
    return MusicLink(PLATFORM_QOBUZ, PLATFORMS[PLATFORM_QOBUZ]["label"], url,
                     source or f"qobuz:{kind}/{chemin.ident if chemin else '?'}")


def _etrangere(url: str, kind: str, detail: str) -> Resolution:
    """L2, L3b, L4, L5 : l'adresse étrangère de MusicBrainz, avec sa raison dans la source."""
    return Resolution(_lien(url, kind, PREFIXE_LOCALE + detail), REASON_LINKED, detail)


# ===== Ce que dit une page lue ================================================
def _objets_json_ld(html: str, type_: str) -> list[dict[str, Any]]:
    """Les objets JSON-LD de premier niveau de ce `@type` (un bloc illisible est ignoré)."""
    trouves: list[dict[str, Any]] = []
    for bloc in _RE_JSON_LD.findall(html):
        try:
            objet = json.loads(bloc)
        except ValueError:
            continue
        trouves += [o for o in (objet if isinstance(objet, list) else [objet])
                    if isinstance(o, dict) and type_ in ([o.get("@type")] if isinstance(o.get("@type"), str)
                                                         else o.get("@type") or [])]
    return trouves


def _candidat_de_page(page: Page) -> Candidate:
    """Le titre et l'artiste que la page affirme (album : JSON-LD `MusicAlbum` et `Product` ; artiste : son titre)."""
    if page.sort == ALBUM:
        albums, produits = _objets_json_ld(page.html, "MusicAlbum"), _objets_json_ld(page.html, "Product")
        marque = (produits[0].get("brand") or {}) if produits else {}
        return Candidate(PLATFORM_QOBUZ, "album", page.adresse,
                         str(marque.get("name") or "") if isinstance(marque, dict) else "",
                         str(albums[0].get("name") or "") if albums else "", ident=page.ident)
    m = _RE_NOM_ARTISTE.search(page.html)
    return Candidate(PLATFORM_QOBUZ, "artist", page.adresse, htmllib.unescape(m[1]).strip() if m else "",
                     ident=page.ident)


def page_confirme(reco: dict[str, Any], page: Page) -> str | None:
    """None si la page est celle de la carte ; sinon la raison du refus (B13, B14, L1, L3b).

    Un album : titre exact (EDITION A, `titles_match_strict`), puis `verdict` ; un artiste : `verdict` sur le nom.
    """
    if page.sort not in (ALBUM, ARTISTE):
        return REASON_NO_MATCH
    cand = _candidat_de_page(page)
    if page.sort == ALBUM and not titles_match_strict(reco.get("title"), cand.title):
        return REASON_TITLE_MISMATCH
    choisi, raison, _ = verdict(reco, [cand], want_artist_page=page.sort == ARTISTE, anchored=True, departager=False)
    return None if choisi else raison


# ===== La recherche (B6, B7, B12 à B14) =======================================
def _candidats_albums(html: str) -> list[Candidate]:
    """Les albums d'une page de résultats, une fois chacun : titre et artiste de « Plus de détails sur T par A. »."""
    vus: dict[str, Candidate] = {}
    for balise in _RE_BALISE_A.findall(html):
        href, detail = _RE_HREF_ALBUM.search(balise), _RE_DETAIL.search(balise)
        if not (href and detail):
            continue
        url = "https://www.qobuz.com" + htmllib.unescape(href[1])
        chemin = chemin_qobuz(url)
        if chemin and chemin.ident not in vus:
            vus[chemin.ident] = Candidate(PLATFORM_QOBUZ, "album", url, htmllib.unescape(detail[2]),
                                          htmllib.unescape(detail[1]), ident=chemin.ident)
    return list(vus.values())


def _urls_artistes(html: str) -> list[str]:
    """Les pages d'artiste d'une page de résultats, une par identifiant, dans l'ordre, `PAGES_ARTISTES` au plus."""
    vus: dict[str, str] = {}
    for href in _RE_HREF_ARTISTE.findall(html):
        url = "https://www.qobuz.com" + htmllib.unescape(href)
        chemin = chemin_qobuz(url)
        if chemin and chemin.ident not in vus:
            vus[chemin.ident] = url
    return list(vus.values())[:PAGES_ARTISTES]


def _redirigee(page: Page) -> str | None:
    """La région de l'adresse FINALE si elle n'est pas `fr-fr`, sinon None (tour 1, constat 5, 26/12/2026).

    Obscura suit seul les redirections : `/fr-fr/album/x/ABC` peut finir en `/gb-en/album/x/ABC`. Une telle page ne
    confirme rien en français, et l'adresse qu'on poserait serait étrangère sans qu'aucun compte ne le dise.
    """
    chemin = chemin_qobuz(page.adresse)
    return None if chemin is None or chemin.locale == "fr-fr" else chemin.locale or "sans région"


def _confirmer(ctx: Contexte, reco: dict[str, Any], kind: str, url: str) -> Resolution:
    """Ouvre la page du candidat : B13 (refus de `page_confirme`) ou B14 (le lien `fr-fr`, jugé ensuite par `controle_qobuz`)."""
    page = _lire(ctx, url)
    raison = page_confirme(reco, page) if page.sort == (ALBUM if kind == "album" else ARTISTE) else REASON_NO_MATCH
    if raison:
        return Resolution(None, raison, "page du candidat")
    if region := _redirigee(page):  # constat 5 : la page n'est plus française
        return Resolution(None, REASON_NO_MATCH, f"page redirigée vers {region}")
    return Resolution(_lien(page.adresse, kind), REASON_LINKED, "par la page")


def _recherche(ctx: Contexte, reco: dict[str, Any], kind: str) -> Resolution:
    page = _lire(ctx, RECHERCHE_URL + quote(search_query(reco, want_artist_page=kind == "artist")))
    if page.sort != RECHERCHE:
        return Resolution(None, REASON_QOBUZ_NON_LU, CAUSE_ILLISIBLE)
    if kind == "album":
        candidats = _candidats_albums(page.html)
        exactes = [c for c in candidats if titles_match_strict(reco.get("title"), c.title)]  # EDITION A, avant `verdict`
        if not exactes:
            return Resolution(None, REASON_TITLE_MISMATCH if candidats else REASON_NO_MATCH,
                              "autre édition seule" if candidats else "aucun résultat")
        choisi, raison, detail = verdict(reco, exactes, want_artist_page=False, departager=False)
        return Resolution(None, raison, detail) if choisi is None else _confirmer(ctx, reco, kind, choisi.url)
    confirmees: list[Page] = []
    for url in _urls_artistes(page.html):
        candidate = _lire(ctx, url)
        if candidate.sort == ARTISTE and page_confirme(reco, candidate) is None and not _redirigee(candidate):
            confirmees.append(candidate)
            if len(confirmees) > 1:
                return Resolution(None, REASON_AMBIGUOUS, "plusieurs artistes de ce nom chez Qobuz")
    if not confirmees:
        return Resolution(None, REASON_NO_MATCH, "aucun artiste confirmé par sa page")
    return Resolution(_lien(confirmees[0].adresse, kind), REASON_LINKED, "par la page")


def _chercher(ctx: Contexte, reco: dict[str, Any], kind: str, lecture: Lecture) -> Resolution:
    """B6 et B7 : la recherche. O1 rend la sortie de C (écart), le reste attend (B9 à B11) ; B8 est jugée avant, dans `_pages`."""
    try:
        return _recherche(ctx, reco, kind)
    except _NonLu as exc:
        if exc.cause == CAUSE_COUPEE:
            return Resolution(None, lecture.reason, lecture.detail)
        return Resolution(None, REASON_QOBUZ_NON_LU, exc.cause)


# ===== Une adresse étrangère de MusicBrainz (table L) =========================
def _locale(ctx: Contexte, reco: dict[str, Any], kind: str, lecture: Lecture) -> Resolution:
    url = lecture.url or ""
    chemin = chemin_qobuz(url)
    visee = "https://www.qobuz.com/fr-fr" + _REGION.sub("", urlsplit(url).path)  # L0 (adresse refusée) : jugée dans `_pages`
    try:
        page = _lire(ctx, visee)
    except _NonLu as exc:  # L4 (B fermée avant la page) et L5 (refus, page illisible)
        return _etrangere(url, kind, f"page française non lue : {exc.cause}")
    if page.sort == INTROUVABLE:  # L2
        return _etrangere(url, kind, "absente du catalogue français")
    if page.sort != (ALBUM if kind == "album" else ARTISTE):
        return _etrangere(url, kind, f"page française non lue : {CAUSE_ILLISIBLE}")
    if chemin and page.ident != chemin.ident:  # L3a : Qobuz envoie l'identifiant ailleurs, MusicBrainz est contredit
        log.warning("  Qobuz : MusicBrainz contredit, %s mène à %s (identifiant %s)", url, page.adresse, page.ident)
        return _chercher(ctx, reco, kind, Lecture(None, REASON_QOBUZ_NON_LU, "MusicBrainz contredit"))
    if region := _redirigee(page):  # constat 5 : Qobuz a redirigé la page française ailleurs
        return _etrangere(url, kind, f"redirigée vers {region}")
    if page_confirme(reco, page):  # L3b : même album, titre français différent
        return _etrangere(url, kind, "titre de la page française différent")
    return Resolution(_lien(page.adresse, kind), REASON_LINKED, "page française vérifiée")  # L1


# ===== L'entrée ===============================================================
#: Les refus de C qui ne disent rien de Qobuz (E7 à E9) : la recherche Qobuz peut encore trouver.
_MUETTES = frozenset({REASON_NO_MATCH, REASON_AMBIGUOUS, REASON_TITLE_MISMATCH, REASON_ARTIST_MISMATCH})


def sortie_de_c(kind: str, lecture: Lecture) -> Resolution:
    """La sortie de MusicBrainz telle quelle, comme en PR 6 : l'adresse posée avec sa source `qobuz:<genre>/<id>`, ou la raison."""
    if lecture.url is None:
        return Resolution(None, lecture.reason, lecture.detail)
    return Resolution(_lien(lecture.url, kind), REASON_LINKED)


def _pages(ctx: Contexte, reco: dict[str, Any], kind: str, lecture: Lecture) -> Resolution:
    """B8, R-10 : une carte dont l'éditeur a refusé un lien Qobuz n'ouvre aucune page, quelle que soit la branche (tour 1, 26/12/2026).

    Table d'états (refus sur la carte × sortie de C ; pages allumées ou coupées, même sortie) : adresse `fr-fr` posée,
    adresse étrangère posée, non lue (cause de C), introuvable (raison de C) rendent chacune la sortie de C, sans page.
    """
    if rejet_qobuz_sur_la_carte(reco):
        return sortie_de_c(kind, lecture)
    if lecture.url is not None:  # E12 : B4 ou B5
        chemin = chemin_qobuz(lecture.url)
        if chemin is None or chemin.locale == "fr-fr":
            return sortie_de_c(kind, lecture)
        return _locale(ctx, reco, kind, lecture)
    if lecture.reason == REASON_QOBUZ_NON_LU or lecture.reason in _MUETTES:  # B7, B6
        return _chercher(ctx, reco, kind, lecture)
    return sortie_de_c(kind, lecture)  # B1 à B3 : rien


def pages_sans_lever(ctx: Contexte, reco: dict[str, Any], kind: str, lecture: Lecture) -> Resolution:
    """La voie B d'une carte, sans jamais laisser une exception arrêter le passage (L7, F4).

    Une exception n'est pas une panne de MusicBrainz : `carte_en_panne` n'est pas appelée. Elle est journalisée avec
    sa classe, compte comme une page `inconnue` (vers les trois de suite) et remet le lecteur à neuf.
    """
    try:
        return _pages(ctx, reco, kind, lecture)
    except Exception as exc:  # noqa: BLE001 - L7 : rien ne doit arrêter le passage
        log.error("  %s · Qobuz par les pages : %s non prévue, carte non lue", reco.get("id", "?"), type(exc).__name__)
        ctx.lecteur.compter(INCONNUE)
        ctx.lecteur.arreter()
        return Resolution(None, REASON_QOBUZ_NON_LU, "erreur")
