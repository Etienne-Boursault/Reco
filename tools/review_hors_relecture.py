"""review_hors_relecture.py — les routes servies avant toute garde de la relecture (PR-07b-1, 22/11 ;
décision PR07b-D11).

`servir_hors_relecture(handler, methode)` est appelé en tête de `do_GET` et de `do_POST`
(`review_routes.Handler`), avant la garde d'origine et le journal `_journal_revue` : ces routes ne
lisent pas le corpus et ne passent jamais par la télémétrie.

- `GET /sante` : 200 `ok`, sans session ni lecture du corpus ; `tools/sonde_relecture.py` l'appelle.
- `/publier` et toute route sous `/publier/` : l'écran « Publier », gardé par
  `review_publier.servir` (PR-07b-2, tranche 2.2). Ses routes d'action s'inscrivent ici, au chargement :
  sans cela, elles répondraient 404 (T1-10, PR-07b-R2, 24/11).

Un chemin illisible (`urlsplit` lève : S-3, PR-07b-R1, 23/11) rend 400 ; le journal ne garde ni
l'adresse ni le chemin reçu.

S-10 (PR-ATELIER, tranche D3, 25/11 ; ATELIER-D17, AT-Q3 A : le nom de l'écran est une valeur de
l'installation, lue dans `RECO_ECRAN_HOTE`, jamais écrite dans le dépôt) : quand la variable est posée,
l'écran (`/publier…`) n'est servi que si `Host`, sans son port et sans la casse, vaut cet hôte, et sur cet
hôte rien d'autre n'est servi que `/sante`. Un `Host` absent ou illisible rend 404 sur tout le reste. Les
cookies de l'écran n'ont pas de `Domain` : ils ne vont qu'à leur hôte, ce qui sépare l'écran de la
relecture. Sans la variable, rien ne change. Une valeur qui ne peut égaler aucun `Host` (port, point final, crochets, espace) est
dite une fois au journal, sans la valeur, et l'écran reste fermé sous tous les noms (T1-6, revue 1 de la partie D).

`hote_demande` est la seule lecture du `Host` qui **choisit l'écran ou la relecture**. Trois autres lectures restent, et ne se
fondent pas avec elle (T1-5, revue 1 de la partie D, 25/11), car elles jugent la requête et non l'hôte de l'écran :
- `BaseHandler.parse_request` (`review_handler_base`) refuse d'abord, en 403, tout nom non admis, `user@hote` compris (garde de la
  V1 du 28/11, reprise le 31/12) ; elle tourne avant celle-ci, et admet l'hôte de `RECO_ECRAN_HOTE` ;
- `_is_same_origin` (même module) refuse un `Host` mal formé (`_autorite_bien_formee`, S-3) et, en LAN, compare l'origine au `Host`
  sans leurs ports (`_nom_hote`) ;
- `_origine_https` (`review_publier`) compare l'origine `https://` au `Host:port` entier.

Rend `True` si la requête est servie ici, `False` pour le reste.
"""

from __future__ import annotations

import ipaddress
import os
import re
import urllib.parse

import review_publier
import review_publier_actions
from common import log

review_publier_actions.inscrire()

VAR_ECRAN_HOTE = "RECO_ECRAN_HOTE"
# Un nom (étiquettes de lettres, chiffres et tirets, sans point final) : ni port, ni crochets, ni espace (T1-6, revue 1 de la partie D).
_NOM = re.compile(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*")
_signalees: set[str] = set()  # les valeurs déjà dites au journal : une ligne par valeur, pas une par requête


def _hote_bien_ecrit(valeur: str) -> bool:
    """`True` si la valeur peut égaler un `Host` nettoyé : un nom ou une adresse, tels que `hote_demande` les rend.
    Sinon, une ligne au journal (F4), sans la valeur : l'écran reste fermé sous tous les noms."""
    try:
        ip = bool(ipaddress.ip_address(valeur))
    except ValueError:
        ip = False
    if ip or _NOM.fullmatch(valeur):
        return True
    if valeur not in _signalees:
        _signalees.add(valeur)
        log.error("%s n’est ni un nom ni une adresse (ni port, ni point final, ni crochets) : l’écran « Publier » reste fermé", VAR_ECRAN_HOTE)
    return False


def hote_demande(handler) -> str | None:
    """Le `Host` sans son port et sans la casse ; `None` s'il est absent, vide ou illisible."""
    try:
        return urllib.parse.urlsplit("//" + (handler.headers.get("Host") or "")).hostname
    except ValueError:
        return None


def servir_hors_relecture(handler, methode: str) -> bool:
    # La méthode est passée par `do_GET` et `do_POST` : les doublures des tests n'ont pas `command`.
    try:
        chemin = urllib.parse.urlsplit(handler.path).path
    except ValueError:
        log.warning("Requête refusée : chemin mal formé")
        handler._send(400, "Bad request")
        return True
    if methode == "GET" and chemin == "/sante":
        handler._send(200, "ok")
        return True
    est_ecran = chemin == "/publier" or chemin.startswith("/publier/")
    hote_ecran = os.environ.get(VAR_ECRAN_HOTE, "").strip().lower()
    if hote_ecran:
        hote = hote_demande(handler)
        if hote is None or (_hote_bien_ecrit(hote_ecran) and hote == hote_ecran) != est_ecran:  # S-10 : l'écran sur son hôte, la relecture sur les autres
            handler._send_404()
            return True
    if est_ecran:
        review_publier.servir(handler, methode, chemin)
        return True
    return False
