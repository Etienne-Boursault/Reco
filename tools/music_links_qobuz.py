"""Qobuz — ce qui reste de lui ici : l'interrupteur, la forme d'une adresse, le contrôle d'écriture.

POURQUOI LA RECHERCHE A DISPARU (plan `pr-liens-qobuz`, v4, T0 du 16/12/2026)
------------------------------------------------------------------------------
Qobuz n'a pas d'API publique, et sa recherche web répond 403 « Access Denied »
(Akamai) à toute requête faite par `requests`. La règle d'Étienne, « un site qui
refuse reste refusé », interdit d'insister : la recherche par `requests`
(`candidates`, la lecture des pages JSON-LD) est retirée, et elle ne renvoyait plus
rien depuis le 403 : la carte finissait en `no-match`, « rien trouvé » sans avoir
rien lu. La lecture des pages par un navigateur au nom honnête (« NAVIGATEUR B »,
17/12/2026) fera la PR suivante.

L'adresse Qobuz se lit chez MusicBrainz (cf. `qobuz_musicbrainz`), qui la donne
telle quelle, région comprise (rien n'est fabriqué). Ce module garde
les deux règles que cette voie et le contrôle d'écriture partagent (F2) : la forme
d'une adresse acceptée (`chemin_qobuz`) et le rejet de l'éditeur (`adresse_rejetee`).

L'INTERRUPTEUR
--------------
`RECO_QOBUZ=0` (ou `off`, `false`, `no`, `non`) coupe toute la partie Qobuz ; de
même `RECO_MUSICBRAINZ=0` coupe la voie MusicBrainz (cf. `interrupteur_actif`). Les
variables sont lues UNE FOIS PAR PASSAGE, au début de `run` (R-14) : la chaîne de
venus se met à jour par `git pull` et ne redéploie rien, si bien qu'un réglage figé
dans le code ne pourrait pas être changé sans commit. Coupé, Qobuz ne gêne personne :
Deezer, Apple Music et Spotify continuent, et le rapport le DIT (`qobuz-disabled`)
au lieu de laisser croire que Qobuz n'a rien trouvé. Cf. `deploy/venus/README.md`.
"""
from __future__ import annotations

import os
import re
from typing import Any, NamedTuple
from urllib.parse import urlsplit

from liens_fusion import est_rejetee, rejets_de
from music_links_matching import PLATFORM_QOBUZ, missing_platforms

#: Nom de l'interrupteur d'exploitation (cf. « L'INTERRUPTEUR » en en-tête).
ENV_SWITCH = "RECO_QOBUZ"
#: Valeurs qui coupent la passe. Tout le reste — y compris l'absence de la
#: variable — la laisse active : Qobuz est utile par défaut, l'interrupteur est
#: là pour les jours où sa fragilité gêne.
_OFF_VALUES = frozenset({"0", "off", "false", "no", "non"})


def interrupteur_actif(nom: str) -> bool:
    """False si la variable d'environnement `nom` coupe la passe (lue à chaque appel)."""
    return os.environ.get(nom, "").strip().lower() not in _OFF_VALUES


def enabled() -> bool:
    """False si `RECO_QOBUZ` coupe la passe Qobuz."""
    return interrupteur_actif(ENV_SWITCH)


class CheminQobuz(NamedTuple):
    """Ce que `chemin_qobuz` lit : `kind` (`album` ou `artist`), région (vide si absente), identifiant."""

    kind: str
    locale: str
    ident: str


#: Une adresse Qobuz posée telle que MusicBrainz la donne : toutes régions, ou sans.
_RE_CHEMIN_QOBUZ = re.compile(
    r"(?:/(?P<locale>[a-z]{2}-[a-z]{2}))?"
    r"/(?:(?P<album>album)/[a-z0-9-]+/(?P<ida>[a-z0-9]+)"
    r"|interpreter/[a-z0-9-]+/(?P<idi>\d+))", re.IGNORECASE)
_RE_CARACTERE_DE_CONTROLE = re.compile(r"[\x00-\x20\x7f]")


def chemin_qobuz(url: object) -> CheminQobuz | None:
    """L'adresse Qobuz acceptée, ou None : la seule règle de forme, toutes régions (F2, R-11).

    `https://www.qobuz.com`, puis `[/<ll>-<pp>]/album/<slug>/<id>` ou
    `[/<ll>-<pp>]/interpreter/<slug>/<id>`, rien d'autre : ni `http://`, ni
    `open.` ou `play.`, ni `?`, `#`, port, identifiants d'accès ou queue après
    l'identifiant. `urlsplit` retire les retours à la ligne de l'adresse : un
    caractère de contrôle ou un blanc la refuse donc avant.
    """
    if not isinstance(url, str) or _RE_CARACTERE_DE_CONTROLE.search(url):
        return None
    try:
        parts = urlsplit(url)
    except ValueError:  # `https://[x/…` : la bibliothèque ne sait pas la couper
        return None
    if (parts.scheme != "https" or parts.netloc.lower() != "www.qobuz.com"
            or parts.query or parts.fragment or url.endswith(("?", "#"))):
        return None
    m = _RE_CHEMIN_QOBUZ.fullmatch(parts.path)
    if not m:
        return None
    return CheminQobuz("album" if m["album"] else "artist",
                       (m["locale"] or "").lower(), m["ida"] or m["idi"])


def adresse_rejetee(reco: dict[str, Any], url: str) -> bool:
    """True si l'éditeur a déjà refusé cette adresse sur cette carte (R-10, `linksRejected`).

    Seule règle de rejet de la voie Qobuz : `chercher` (choix de l'adresse) et
    `controle_qobuz` (avant l'écriture) l'appellent toutes deux (F2).
    """
    ctx = reco.get("externalIds")
    return est_rejetee(url, rejets_de(reco.get("linksRejected"), ctx)[0], ctx)


def rejet_qobuz_sur_la_carte(reco: dict[str, Any]) -> bool:
    """True si la carte porte au moins un lien Qobuz refusé par l'éditeur (`linksRejected`).

    Même lecture que `adresse_rejetee` (`rejets_de`, clés sûres). Sert à une lecture
    d'éditions coupée : l'adresse refusée a pu rester dans les éditions non lues, donc
    le choix d'une autre édition n'est plus sûr (revue de la PR 6, 17/12/2026).
    """
    cles, _ = rejets_de(reco.get("linksRejected"), reco.get("externalIds"))
    return any("qobuz.com" in cle.lower() for cle in cles)


def controle_qobuz(reco: dict[str, Any], url: str) -> str | None:
    """Pourquoi l'adresse ne doit pas être écrite, ou None : dernière barrière avant l'écriture (F17, R-11).

    Elle rejoue les règles de l'étape suivante par les mêmes fonctions : la forme
    (`chemin_qobuz`), le rejet de l'éditeur (`adresse_rejetee`) et la place libre
    (`missing_platforms`). `verdict` a jugé le groupe avant. Raccourci : la carte
    n'est pas relue du disque entre la recherche et l'écriture, la chaîne tient le verrou.
    """
    if chemin_qobuz(url) is None:
        return "forme d'adresse refusée"
    if adresse_rejetee(reco, url):
        return "adresse déjà refusée par l'éditeur"
    if PLATFORM_QOBUZ not in missing_platforms(reco):
        return "lien Qobuz déjà présent"
    return None
