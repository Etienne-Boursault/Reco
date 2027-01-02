"""
liens_regles.py — les règles des adresses et des libellés des liens, en Python.

CE QUE LE MODULE PORTE (O2-6, plan 2c, C11)
--------------------------------------------
Portage de `src/lib/catalog/liens.ts` et `plateforme.ts`, sans changement :
- la plateforme d'un lien et la liste fermée de ses alias (`02` § 4.3) ;
- le lien de recherche, `estRecherche` (§ 4.3, L8-2 A) ;
- les équivalences d'adresses, `canoniserUrl` et `cleAdresse` (§ 4.5) ;
- la forme fixe, `formeFixe` (R-L5) ;
- les libellés : la table validée, la nature déduite de l'adresse et la règle
  d'écriture (R-L6, L-01 B) ;
- la seule `@poignée` YouTube de listes de liens, `poigneeDesLiens`.
La fusion des liens sur l'œuvre est dans `liens_fusion.py`.

UNE SEULE SOURCE
----------------
Les constantes (alias, préfixes `www.` et `m.`, segments et paramètres de
recherche, paramètres retirés, natures d'adresse, `kind` et `ethics` permis,
valeurs par défaut) sont lues dans `src/lib/catalog/regles-liens.json`, que lit
aussi le TS ; la table des libellés, dans `libelles-valides.json`. Les règles
d'équivalence par plateforme restent du code, ici comme en TS. Leur accord est
gardé par le fichier de cas commun (`tests/fixtures/liens/cas.json`, joué par
vitest et par pytest) et par la fidélité mesurée sur toutes les adresses du
corpus (`tests/fixtures/liens/fidelite.json`).

LES ADRESSES LISIBLES (C11)
---------------------------
Python lit une adresse sans navigateur. `adresse_lisible` applique la même
grammaire fermée que `adresseLisible` (`liens.ts`) : `http` ou `https` en ASCII
imprimable, sans blanc, identifiant, port, barre oblique inverse, ni
`"<>`{}^|` ; un hôte d'étiquettes ASCII qui ne soit ni en punycode ni un
nombre ; aucun segment `.` ou `..`, même encodé. Une adresse que les deux
langages ne liraient pas de la même façon est donc illisible des deux côtés.
Sur cette grammaire, la lecture du navigateur se réduit à : l'hôte en
minuscules, le chemin tel quel (`/` s'il est vide), la requête telle quelle
sauf l'apostrophe, que le navigateur encode (`%27`). Le pourcent-encodage est
gardé.

Les motifs sont compilés avec `re.ASCII`, et `\\Z` ou `fullmatch` remplacent `$`
(qui, en Python, accepte un saut de ligne final). Les blancs sont ceux de
`trim()` et de `\\s` du navigateur, pas ceux de `str.strip()`.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from pathlib import Path
from types import MappingProxyType
from typing import Any, NamedTuple
from urllib.parse import unquote

_CATALOGUE = Path(__file__).resolve().parent.parent / "src" / "lib" / "catalog"


def _gele(v: Any) -> Any:
    """Une valeur lue du JSON, en lecture seule et en profondeur : les règles sont les mêmes pour tous
    les appelants, aucun ne peut les changer (C3, ménage de 2c-1, 15/11)."""
    if isinstance(v, dict):
        return MappingProxyType({k: _gele(x) for k, x in v.items()})
    if isinstance(v, list):
        return tuple(_gele(x) for x in v)
    return v


#: `regles-liens.json`, la seule source des constantes des liens (C11).
REGLES: Mapping[str, Any] = _gele(json.loads((_CATALOGUE / "regles-liens.json").read_text(encoding="utf-8")))
#: La liste validée des libellés (R-L6, « Liste OK », 5/11), par plateforme.
LIBELLES_VALIDES: Mapping[str, Mapping[str, str]] = _gele(json.loads(
    (_CATALOGUE / "libelles-valides.json").read_text(encoding="utf-8")))

_ALIAS: Mapping[str, str] = REGLES["aliasPlateformes"]
_PREFIXES: tuple[str, ...] = tuple(REGLES["prefixesHote"])
_SEGMENTS_RECHERCHE = frozenset(s.lower() for s in REGLES["segmentsRecherche"])
_PARAMETRES_RECHERCHE: tuple[str, ...] = tuple(REGLES["parametresRecherche"])
_RETIRES_NOMS = frozenset(REGLES["parametresRetires"]["noms"])
_RETIRES_PREFIXES: tuple[str, ...] = tuple(REGLES["parametresRetires"]["prefixes"])


class _Nature(NamedTuple):
    plateforme: str
    nom: str
    chemin: re.Pattern[str]
    nature: str


#: Les natures d'adresse (L-01 B). Certains motifs ne sont pas ancrés aux deux
#: bouts (AlloCiné, Qobuz, Apple Music, TMDB « personne ») : comme `test()` en
#: JavaScript, ils se cherchent par `search`.
NATURES_ADRESSE: tuple[_Nature, ...] = tuple(
    _Nature(r["plateforme"], r["nom"], re.compile(r["chemin"], re.ASCII), r["nature"])
    for r in REGLES["naturesAdresse"])

# --- Les adresses lisibles (C11) ------------------------------------------------------

_HORS_GRAMMAIRE = re.compile(r'[^\x21-\x7e]|[\\"<>`{}^|]')
_DEBUT = re.compile(r"https?://([a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?)(?=[/?#]|\Z)", re.IGNORECASE | re.ASCII)
_NOMBRE = re.compile(r"\d+|0x[0-9a-f]*", re.ASCII)
_SEGMENT_POINT = re.compile(r"(?:\.|%2e){1,2}", re.IGNORECASE | re.ASCII)


class Adresse(NamedTuple):
    """Une adresse lisible, comme le navigateur la lit : `hostname`, `pathname`, `search`."""

    hote: str
    chemin: str
    requete: str

    def noms_parametres(self) -> set[str]:
        """Les noms des paramètres de la requête, décodés (`URLSearchParams`)."""
        noms = set()
        for morceau in self.requete[1:].split("&"):
            if morceau:
                noms.add(unquote(morceau.split("=", 1)[0].replace("+", " "), errors="replace"))
        return noms


def adresse_lisible(url: object) -> Adresse | None:
    """L'adresse lue, ou `None` si elle est hors de la grammaire commune (C11)."""
    if not isinstance(url, str) or _HORS_GRAMMAIRE.search(url):
        return None
    m = _DEBUT.match(url)
    if m is None:
        return None
    hote = m[1].lower()
    etiquettes = hote.removesuffix(".").split(".")
    if any(e.startswith("xn--") for e in etiquettes) or _NOMBRE.fullmatch(etiquettes[-1]):
        return None
    reste = url[m.end():]
    coupe = re.search(r"[?#]", reste)
    chemin = reste if coupe is None else reste[:coupe.start()]
    if any(_SEGMENT_POINT.fullmatch(s) for s in chemin.split("/")):
        return None
    requete = ""
    if coupe is not None and coupe[0] == "?":
        q = reste[coupe.end():].split("#", 1)[0]
        requete = f"?{q.replace(chr(39), '%27')}" if q else ""
    return Adresse(hote, chemin or "/", requete)


# --- Les paramètres retirés ----------------------------------------------------------------

def _parametre_retire(nom: str) -> bool:
    return nom in _RETIRES_NOMS or nom.startswith(_RETIRES_PREFIXES)


def _decoder_composant(s: str) -> str | None:
    """`decodeURIComponent` : `None` là où il lèverait (`%` mal formé, UTF-8 invalide)."""
    morceaux = re.split(r"((?:%[0-9A-Fa-f]{2})+)", s)
    out = []
    for i, m in enumerate(morceaux):
        if i % 2 == 0:
            if "%" in m:
                return None
            out.append(m)
            continue
        try:
            out.append(bytes.fromhex(m.replace("%", "")).decode("utf-8"))
        except UnicodeDecodeError:
            return None
    return "".join(out)


def _requete_nettoyee(requete: str) -> str:
    """`?a=1&hl=fr` → `?a=1` ; une requête vide ou entièrement retirée → chaîne vide."""
    gardes = []
    for p in requete.removeprefix("?").split("&"):
        if p == "":
            continue
        nom = p.split("=", 1)[0]
        decode = _decoder_composant(nom)
        if not _parametre_retire(nom if decode is None else decode):
            gardes.append(p)
    return f"?{'&'.join(gardes)}" if gardes else ""


def sans_parametres_retires(url: str) -> str:
    """Retire `hl`, `si` et `utm_*` de la chaîne de requête, sans rien toucher d'autre."""
    diese = url.find("#")
    fragment = url[diese:] if diese >= 0 else ""
    avant = url[:diese] if diese >= 0 else url
    q = avant.find("?")
    if q < 0:
        return url
    return avant[:q] + _requete_nettoyee(avant[q:]) + fragment


# --- La plateforme et la recherche -------------------------------------------------------

def _plateforme_de(a: Adresse) -> str:
    prefixe = next((p for p in _PREFIXES if a.hote.startswith(p)), None)
    nu = a.hote if prefixe is None else a.hote[len(prefixe):]
    return _ALIAS.get(nu, nu)


def plateforme(url: object) -> str | None:
    """L'hôte en minuscules, sans un préfixe `www.` ou `m.`, ramené par les alias ; `None` si illisible."""
    a = adresse_lisible(url)
    return None if a is None else _plateforme_de(a)


def est_recherche(url: object) -> bool:
    """Un segment de chemin de recherche (casse ignorée), ou un paramètre qui porte la requête."""
    a = adresse_lisible(url)
    if a is None:
        return False
    if any(seg.lower() in _SEGMENTS_RECHERCHE for seg in a.chemin.split("/")):
        return True
    noms = a.noms_parametres()
    return any(cle in noms for cle in _PARAMETRES_RECHERCHE)


# --- Équivalences et forme fixe (`02` § 4.5, R-L5) -----------------------------------------

_STEAM = re.compile(r"/app/(\d+)(?:/[^/]*)?/?", re.ASCII)
_TMDB = re.compile(r"/(movie|tv)/(\d+)(?:-[^/]*)?(/.*)?", re.ASCII)
_DEEZER = re.compile(r"(?:/[a-z]{2}(?:-[a-z]{2})?)?/(artist|album|track|playlist)/(\d+)/?", re.ASCII)
_SPOTIFY = re.compile(r"(?:/intl-[a-z]{2})?/(artist|album|track|playlist|show|episode)/([A-Za-z0-9]+)/?",
                      re.ASCII)
_INSTAGRAM = re.compile(r"/([A-Za-z0-9._]+)/?", re.ASCII)
_YT_POIGNEE = re.compile(r"/@([^/]+)/?", re.ASCII)
_YT_CHAINE = re.compile(r"/channel/(UC[\w-]+)/?", re.ASCII)
_CHAINE = "youtube:channel:"
_POIGNEE = "youtube:@"


def canoniser_url(url: str) -> str:
    """La forme canonique (`canoniserUrl`) : une règle par plateforme, sinon les seuls paramètres retirés."""
    a = adresse_lisible(url)
    if a is None:
        return url
    hote, chemin = a.hote, a.chemin

    def fin_sur(domaine: str) -> bool:
        return hote == domaine or hote.endswith(f".{domaine}")

    if fin_sur("steampowered.com") and (m := _STEAM.fullmatch(chemin)):
        return f"https://store.steampowered.com/app/{m[1]}/"
    if fin_sur("themoviedb.org") and (m := _TMDB.fullmatch(chemin)):
        return f"https://www.themoviedb.org/{m[1]}/{m[2]}{m[3] or ''}{_requete_nettoyee(a.requete)}"
    if fin_sur("deezer.com") and (m := _DEEZER.fullmatch(chemin)):
        return f"https://www.deezer.com/{m[1]}/{m[2]}"
    if hote == "open.spotify.com" and (m := _SPOTIFY.fullmatch(chemin)):
        return f"https://open.spotify.com/{m[1]}/{m[2]}"
    if fin_sur("instagram.com") and (m := _INSTAGRAM.fullmatch(chemin)):
        return f"https://www.instagram.com/{m[1].lower()}/"
    # `music.youtube.com` est une plateforme à part (`02` § 4.3).
    if fin_sur("youtube.com") and hote != "music.youtube.com":
        if m := _YT_POIGNEE.fullmatch(chemin):
            return f"{_POIGNEE}{m[1].lower()}"
        if m := _YT_CHAINE.fullmatch(chemin):
            return f"{_CHAINE}{m[1]}"
    return sans_parametres_retires(url)


def cle_adresse(url: str, contexte: Mapping[str, Any] | None = None) -> str:
    """La clé d'équivalence (`cleAdresse`) ; la chaîne YouTube vaut la poignée dans le contexte de l'œuvre."""
    if plateforme(url) == "music.youtube.com":
        return sans_parametres_retires(url)
    c = canoniser_url(url)
    ctx = contexte or {}
    poignee = ctx.get("poignee")
    if c.startswith(_CHAINE) and poignee is not None and ctx.get("youtubeChannelId") == c[len(_CHAINE):]:
        return f"{_POIGNEE}{poignee.lower()}"
    return c


def forme_fixe(url: str, contexte: Mapping[str, Any] | None = None) -> str:
    """R-L5 (`formeFixe`) : la forme fixe proposée ; une adresse illisible revient telle quelle."""
    c = cle_adresse(url, contexte)
    if c.startswith(_POIGNEE):
        m = re.search(r"/@([^/?#]+)", url)
        poignee = (contexte or {}).get("poignee")
        ecrite = m[1] if m else (poignee if poignee is not None else c[len(_POIGNEE):])
        return f"https://www.youtube.com/@{ecrite}"
    if c.startswith(_CHAINE):
        return f"https://www.youtube.com/channel/{c[len(_CHAINE):]}"
    return c


# --- Les libellés (R-L6, L-01 B) -----------------------------------------------------------

#: Les blancs de `trim()` et de `\s` en JavaScript (et non ceux de `str.isspace`).
_BLANCS = ("\t\n\v\f\r            "
           "      　﻿")
_PARTIE = f"[^{_BLANCS}—](?:[^—]*[^{_BLANCS}—])?"
_REGLE_LIBELLE = re.compile(f"{_PARTIE}(?: — {_PARTIE})?")


def respecte_regle_libelle(libelle: object) -> bool:
    """R-L6 : « Plateforme », ou « Plateforme — précision », sans blanc au bord."""
    return isinstance(libelle, str) and _REGLE_LIBELLE.fullmatch(libelle) is not None


def libelle_valide(libelle: str, url: object,
                   table: Mapping[str, Mapping[str, str]] | None = None) -> str | None:
    """Le libellé validé de la table, ou `None` si elle ne le connaît pas."""
    t = LIBELLES_VALIDES if table is None else table
    p = plateforme(url)
    if p is None or p not in t:
        return None
    return t[p].get(libelle.strip(_BLANCS))


def nature_de_adresse(url: object, nom: str) -> str | None:
    """La nature de la page d'une adresse, pour le nom de plateforme donné (L-01 B)."""
    a = adresse_lisible(url)
    if a is None:
        return None
    p = _plateforme_de(a)
    return next((r.nature for r in NATURES_ADRESSE
                 if r.plateforme == p and r.nom == nom and r.chemin.search(a.chemin)), None)


def libelle_regle(libelle: str, url: object,
                  table: Mapping[str, Mapping[str, str]] | None = None) -> str:
    """R-L6 entière : le libellé validé (ou tel quel), puis la nature s'il n'est que le nom de la plateforme."""
    valide = libelle_valide(libelle, url, table)
    l = libelle if valide is None else valide
    nature = nature_de_adresse(url, l)
    return l if nature is None else f"{l} — {nature}"


_MOTIF_POIGNEE = re.compile(r"youtube\.com/@([^/?#]+)", re.IGNORECASE | re.ASCII)


def poignee_des_liens(listes: Iterable[object]) -> str | None:
    """La seule `@poignée` YouTube que portent des listes de liens, avec sa graphie ; `None` sinon."""
    par_minuscules: dict[str, str] = {}
    for liste in listes:
        for l in liste if isinstance(liste, list) else []:
            url = l.get("url") if isinstance(l, dict) else None
            m = _MOTIF_POIGNEE.search(url) if isinstance(url, str) else None
            if m:
                par_minuscules.setdefault(m[1].lower(), m[1])
    return next(iter(par_minuscules.values())) if len(par_minuscules) == 1 else None
