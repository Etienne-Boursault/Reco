"""bord_url.py — l'adresse où la chaîne envoie le résumé du `/bord`, lue et contrôlée (BV-4a, T1).

Le résumé et la clé d'audience partent vers cette adresse : un défaut muet enverrait la clé au mauvais endroit.
Une variable absente ou mal formée lève donc `AdresseBordRefusee` avec une raison claire (F4), jamais une valeur
par défaut. Le message ne cite jamais la valeur lue (elle peut porter un identifiant).

LES RÈGLES (plan BV-4a, § 3 contrôle C2, § 5 ; décision Q5 A du 7/12/2026 et constat R-18)
------------------------------------------------------------------------------------------
- `RECO_BORD_URL` : `https://hôte[:port]`, sans identifiant, sans chemin, sans paramètre ;
- `http://` n'est permis que si `RECO_BORD_ESSAI_HTTP` vaut exactement `1` (ni `true`, ni ` 1`) **et** que
  l'hôte est la boucle locale (`localhost`, `127.0.0.0/8`, `::1`) : le site d'essai est en `http://`, et la clé
  ne doit jamais partir en clair vers une autre machine. La variable est retirée au jour J (plan § 8) : alors
  `http://` est refusé de nouveau ;
- `https://` s'accepte sans la variable, vers n'importe quel hôte.

`RECO_BORD_URL` remplace `SITE_URL` de la V1 : dans la V2, `SITE_URL` est l'argument de construction du site.
Les appelants (T7 `bord_distant`, T9 `bord_envoi`) ajoutent eux-mêmes `/api/bord` ou `/api/bord/resume`.

raccourci : l'hôte de boucle locale se juge sur le nom lu par `urlsplit` ; pas de résolution DNS, donc un nom
qui pointerait vers la boucle locale sans être `localhost` est refusé, à lever si l'essai en a besoin.
"""
from __future__ import annotations

import ipaddress
import os
import re
from collections.abc import Mapping
from urllib.parse import urlsplit

VARIABLE_URL = "RECO_BORD_URL"
VARIABLE_ESSAI = "RECO_BORD_ESSAI_HTTP"


class AdresseBordRefusee(ValueError):
    """L'adresse d'envoi manque ou est refusée ; le message dit pourquoi, sans citer la valeur."""


#: Les codes HTTP par lesquels le site dit « clé refusée » : avant la bascule il répond 404 à une clé fausse (pour ne pas révéler
#: la route), après elle 401 ou 403. Une règle, deux lecteurs (revue de BV-4a, tour 1, constat 9, F2) : l'envoi (`bord_envoi._juger`)
#: et l'audience (`bord_distant._appeler`).
CODES_CLE_REFUSEE = frozenset({401, 403, 404})


def cle_refusee(code_http: int) -> bool:
    """Vrai si ce code HTTP veut dire que le site refuse la clé d'audience (ou l'adresse, qui revient au même pour la chaîne)."""
    return code_http in CODES_CLE_REFUSEE


def boucle_locale(hote: str) -> bool:
    """`hote` désigne cette machine ; règle sœur : `boucleLocale` (`src/publieur/configuration.ts`), même table de cas."""
    if hote == "localhost":
        return True
    try:
        return ipaddress.ip_address(hote).is_loopback
    except ValueError:
        return False


def adresse_envoi(environ: Mapping[str, str] | None = None) -> str:
    """`scheme://hôte[:port]` de `RECO_BORD_URL`, ou `AdresseBordRefusee`."""
    env = os.environ if environ is None else environ
    brute = env.get(VARIABLE_URL)
    if brute is None or not brute.strip():
        raise AdresseBordRefusee(f"{VARIABLE_URL} est absente ou vide")
    brute = brute.strip()
    if re.search(r"[\s\x00-\x1f\x7f]", brute):
        raise AdresseBordRefusee(f"{VARIABLE_URL} contient un espace ou un caractère de contrôle")
    try:
        morceaux = urlsplit(brute)
        port = morceaux.port
    except ValueError:
        raise AdresseBordRefusee(f"{VARIABLE_URL} n'est pas une adresse lisible") from None
    if morceaux.scheme not in ("http", "https") or not morceaux.hostname:
        raise AdresseBordRefusee(f"{VARIABLE_URL} doit être de la forme https://hôte[:port]")
    if morceaux.username is not None or morceaux.password is not None:
        raise AdresseBordRefusee(f"{VARIABLE_URL} ne doit porter ni identifiant ni mot de passe")
    if morceaux.path not in ("", "/") or morceaux.query or morceaux.fragment:
        raise AdresseBordRefusee(f"{VARIABLE_URL} ne doit porter ni chemin, ni paramètre, ni ancre")
    hote = morceaux.hostname
    if morceaux.scheme == "http":
        if env.get(VARIABLE_ESSAI) != "1":
            raise AdresseBordRefusee(f"{VARIABLE_URL} : http:// n'est permis que sous {VARIABLE_ESSAI}=1")
        if not boucle_locale(hote):
            raise AdresseBordRefusee(f"{VARIABLE_URL} : http:// n'est permis que vers la boucle locale")
    crochets = f"[{hote}]" if ":" in hote else hote
    return f"{morceaux.scheme}://{crochets}" + (f":{port}" if port is not None else "")
