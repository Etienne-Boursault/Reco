"""link_check.py — Vérifie qu'une URL de lien de reco est vivante.

Sépare le TRANSPORT (urllib, réseau) de la POLITIQUE (classification du
résultat). `classify()` est une fonction pure : toute la connaissance durement
acquise sur le comportement des plateformes y est testable sans réseau.

LIMITE STRUCTURELLE — à garder en tête à chaque usage : ce module établit
qu'une URL est VIVANTE, jamais qu'elle pointe vers la BONNE œuvre. Une
playlist proposée pour « Serge le Mytho » répondait 200 avec un titre
plausible ; c'était une vraie playlist, mais d'une autre émission. D'où
`ProbeResult.title`, affiché à l'appelant pour relecture humaine : c'est le
seul filet contre ce mode de défaillance.
"""
from __future__ import annotations

import html
import re
import ssl
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import NamedTuple
from urllib.parse import urlparse

__all__ = [
    "FetchOutcome",
    "ProbeResult",
    "classify",
    "fetch_via_urllib",
    "host_in",
    "page_title",
    "verify_url",
]

# Codes qui prouvent l'ABSENCE de la ressource. Eux seuls font rejeter.
DEAD_CODES = frozenset({404, 410})

# Codes qui ne prouvent RIEN : anti-bot, quota, panne passagère, géo-blocage.
# Les traiter comme des échecs rejetterait des liens parfaitement valides —
# constaté le 2026-07-20 sur Fnac Spectacles (403), Paramount+ (406),
# Qobuz (503) et chiensdenavarre.com (429, déclenché par nos propres threads
# lors d'un audit trop parallèle : sonder un host en série).
INCONCLUSIVE_CODES = frozenset({401, 403, 405, 406, 429, 500, 502, 503, 504})

# Hosts dont même le 404 ne prouve RIEN. Établi le 2026-07-20 en comparant un
# ID valide et un ID bidon sur chaque plateforme : Netflix et Deezer répondent
# 404 dans les DEUX cas, leur 404 ne porte donc aucune information.
# Disney+ en est volontairement ABSENT : il discrimine (vrai UUID → 200 avec
# titre, UUID bidon → 404), son 404 est exploitable — c'est ce qui a démasqué
# une URL Black Swan restée à l'ancien schéma `/movies/<slug>/<id>`.
# LIMITE ASSUMÉE : un lien fabriqué vers un host de cette liste passera le
# filtre. Seule une relecture humaine les couvre.
OPAQUE_404_HOSTS = frozenset({
    "netflix.com", "deezer.com",
    "hbomax.com", "paramountplus.com", "primevideo.com",
})

#: Hôtes qui servent une page VIDE à un client automatisé — mur anti-robot,
#: rendu entièrement côté JavaScript, ou les deux. L'absence de titre n'y
#: signifie donc pas que la ressource est absente : elle signifie qu'on n'a
#: pas le droit de la lire.
#:
#: Sans cette liste, le verdict « page sans titre » se retourne contre nous.
#: Une passe sur les 3241 URL du corpus, le 2026-08-18, a déclaré 282 liens
#: morts — dont 280 IMDb, tous parfaitement valides. Un rapport où 99 % des
#: morts sont faux ne se lit plus, et les deux vrais s'y perdent.
#:
#: Ces liens restent VÉRIFIABLES, mais autrement : l'identifiant IMDb se
#: contrôle via `external_ids.imdb_id` de TMDB, sans jamais toucher le site.
PAGE_VIDE_ATTENDUE = frozenset({
    "imdb.com",      # 202 + corps vide pour tout client non navigateur
    "pluto.tv",      # rendu client intégral
    # Vérifiés dans un navigateur le 2026-11-02 (première passe sur le site) :
    "max.com",       # 200 « Access Denied » pour un robot, même page dans Edge
    "pdc.tv",        # page vivante, titre posé par JavaScript
})

#: Une page de RECHERCHE n'a pas d'identifiant à inventer : sans titre, elle est
#: rendue par le navigateur, pas absente. Sur la passe du 2026-11-02, les 38
#: recherches YouTube « mortes » s'ouvraient toutes dans Edge, titre compris.
#: Une recherche qui répond 404 reste morte (Molotov, TF1, Sooner, Disney+).
#: Défi JavaScript d'un pare-feu anti-robot, servi À LA PLACE de la page : il
#: n'a pas de titre, mais il ne dit rien de la ressource. Constaté le
#: 2026-12-07 : Gallimard sert au serveur du contrôle le défi de F5 (scripts sous `/TSPD/`),
#: et la vraie page au poste ; le contrôle du jour a compté 5 faux morts
#: (« MAX A »). On reconnaît l'appel aux scripts du défi, pas le nom de l'hôte,
#: que l'adresse du script soit relative ou complète (`https://hôte/TSPD/…`).
#: Revers accepté : derrière ce défi, une page vraiment morte reste
#: « invérifiable » ; seul un navigateur peut trancher.
_DEFI_ANTI_ROBOT_RE = re.compile(r"""["'(](?:https?://[^"'/\s]+)?/TSPD/\?type=""")

_RECHERCHE_RE = re.compile(r"/(results|search|recherche)([/?#]|$)|[?&](search_query|term)=",
                           re.IGNORECASE)

# YouTube place son <title> à ~700 Ko, derrière son bundle JS. Un plafond plus
# bas ferait passer une page valide pour une coquille vide.
MAX_BODY_BYTES = 2_500_000
_CHUNK_BYTES = 65_536

BROWSER_HEADERS = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
    # SOCS=CAI saute le mur de consentement européen. Sans lui on ne reçoit que
    # l'interstitiel — sur YouTube ET sur Canal+, qui passe alors de 403 à 200.
    "Cookie": "SOCS=CAI",
}

_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.DOTALL | re.IGNORECASE)
_BRAND_SUFFIX_RE = re.compile(
    r"\s*[-|–]\s*(YouTube|AlloCiné|Canal\+|Netflix|Disney\+)\s*$", re.IGNORECASE)


def _make_ssl_context() -> ssl.SSLContext:
    """Contexte TLS adossé à certifi quand il est disponible.

    Le magasin de certificats système de certains postes est périmé : il
    faisait échouer fr.wikipedia.org en « certificate has expired », un faux
    négatif qui aurait fait rejeter un lien parfaitement valide.
    """
    try:
        import certifi
    except ImportError:  # pragma: no cover - certifi est une dépendance présente
        return ssl.create_default_context()
    return ssl.create_default_context(cafile=certifi.where())


def host_in(url: str, domains: frozenset[str]) -> bool:
    """True si le host de `url` est dans `domains` (exact ou sous-domaine)."""
    try:
        host = (urlparse(url).hostname or "").lower().lstrip(".")
    except ValueError:
        return False
    return any(host == d or host.endswith("." + d) for d in domains)


def page_title(body: str) -> str:
    """Titre de la page, vidé de son suffixe de marque. "" si absent."""
    match = _TITLE_RE.search(body)
    if not match:
        return ""
    title = html.unescape(re.sub(r"\s+", " ", match.group(1))).strip()
    return _BRAND_SUFFIX_RE.sub("", title).strip()


class FetchOutcome(NamedTuple):
    """Résultat brut du transport, avant toute interprétation.

    `status` vaut None quand aucune réponse HTTP n'a été obtenue (DNS, TLS,
    timeout) — cas où `error` est renseigné.
    """
    status: int | None
    body: str = ""
    error: str = ""


class ProbeResult(NamedTuple):
    """Verdict interprété.

    `accepted` est délibérément True pour "unknown" : on laisse passer plutôt
    que de rejeter un lien valide qu'on n'a pas su vérifier. L'incertitude
    remonte par `verdict`, à l'appelant d'en tenir le compte.
    """
    verdict: str          # "alive" | "dead" | "unknown"
    detail: str
    title: str = ""

    @property
    def accepted(self) -> bool:
        return self.verdict != "dead"


Fetcher = Callable[[str, float], FetchOutcome]


#: Seuls schémas ouverts. `urllib` gère aussi `file:`, `ftp:` et `data:`.
_SCHEMES_AUTORISES = frozenset({"http", "https"})


def fetch_via_urllib(url: str, timeout: float) -> FetchOutcome:
    """Transport réel. GET et non HEAD : le corps est nécessaire au titre.

    Refuse tout schéma autre que http(s) AVANT d'ouvrir quoi que ce soit.
    `url` vient des DONNÉES du site (`customLinks`, `watchProviders`), pas
    d'une constante : sans ce filtre, un `file:///etc/passwd` glissé dans une
    reco serait lu par `urlopen` et son contenu remonterait dans le rapport.

    Ce n'est pas qu'une garde de sécurité, c'est une mise en COHÉRENCE : la
    carte du site n'affiche déjà que des liens http(s) (`isSafeUrl`, cf.
    `src/data/merchants.ts`). Un vérificateur qui ouvre ce que la page refuse
    d'afficher vérifie autre chose que ce qui est publié.

    Le refus est signalé comme une VÉRIFICATION IMPOSSIBLE (`status=None`) et
    non comme un lien mort : le schéma est fautif, ça ne prouve pas que la
    ressource n'existe pas. L'interprétation retombe donc sur « unknown ».
    """
    scheme = urlparse(url).scheme.lower()
    if scheme not in _SCHEMES_AUTORISES:
        return FetchOutcome(None, error=f"schéma non autorisé : {scheme or '(aucun)'}")

    req = urllib.request.Request(url, method="GET",  # noqa: S310 — schéma filtré ci-dessus
                                 headers=dict(BROWSER_HEADERS))
    try:
        with urllib.request.urlopen(req, timeout=timeout,  # noqa: S310
                                    context=_make_ssl_context()) as resp:
            charset = resp.headers.get_content_charset() or "utf-8"
            # Lecture incrémentale : on s'arrête dès </title> pour ne pas
            # rapatrier le mégaoctet de JS que servent YouTube ou Netflix.
            chunks: list[bytes] = []
            size = 0
            while size < MAX_BODY_BYTES:
                chunk = resp.read(_CHUNK_BYTES)
                if not chunk:
                    break
                chunks.append(chunk)
                size += len(chunk)
                # Deux chunks : le marqueur peut chevaucher une frontière.
                if b"</title>" in b"".join(chunks[-2:]):
                    break
            return FetchOutcome(resp.status, b"".join(chunks).decode(charset, "replace"))
    except urllib.error.HTTPError as exc:
        return FetchOutcome(exc.code)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        # Réseau, DNS, TLS : jamais une preuve d'absence de la ressource.
        return FetchOutcome(None, error=str(exc)[:70])


def classify(url: str, outcome: FetchOutcome) -> ProbeResult:
    """Interprète un FetchOutcome. Fonction pure — tout le savoir est ici."""
    if outcome.status is None:
        return ProbeResult("unknown", f"injoignable ({outcome.error})")
    if outcome.status in DEAD_CODES:
        if host_in(url, OPAQUE_404_HOSTS):
            return ProbeResult("unknown", f"HTTP {outcome.status} (host au 404 opaque)")
        return ProbeResult("dead", f"HTTP {outcome.status}")
    if outcome.status in INCONCLUSIVE_CODES:
        return ProbeResult("unknown", f"HTTP {outcome.status} (non concluant)")
    if outcome.status >= 400:
        return ProbeResult("unknown", f"HTTP {outcome.status}")
    title = page_title(outcome.body)
    if not title:
        if host_in(url, PAGE_VIDE_ATTENDUE):
            return ProbeResult("unknown",
                               f"HTTP {outcome.status} (host qui sert une page vide)")
        if _DEFI_ANTI_ROBOT_RE.search(outcome.body):
            return ProbeResult("unknown",
                               f"HTTP {outcome.status} (défi anti-robot à la place de la page)")
        if _RECHERCHE_RE.search(url):
            return ProbeResult("unknown",
                               f"HTTP {outcome.status} (page de recherche rendue par le navigateur)")
        if 300 <= outcome.status < 400:
            # Redirection non suivie (pare-feu, boucle) : rien n'est prouvé.
            return ProbeResult("unknown", f"HTTP {outcome.status} (redirection non suivie)")
        # Page servie mais sans titre : coquille vide (playlist supprimée,
        # fiche inexistante). C'est LA signature des identifiants inventés —
        # YouTube répond 200 à n'importe quel ID de playlist bien formé, y
        # compris du garbage pur, et seul le titre absent les distingue.
        return ProbeResult("dead", f"HTTP {outcome.status} mais page sans titre")
    return ProbeResult("alive", f"HTTP {outcome.status}", title)


def verify_url(url: str, timeout: float = 15.0,
               cache: dict[str, ProbeResult] | None = None,
               fetcher: Fetcher = fetch_via_urllib) -> ProbeResult:
    """Sonde `url` et classe le résultat. `cache` évite les doublons."""
    if cache is not None and url in cache:
        return cache[url]
    result = classify(url, fetcher(url, timeout))
    if cache is not None:
        cache[url] = result
    return result
