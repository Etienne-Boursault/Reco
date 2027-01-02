"""L'appel d'une API Google à clé (YouTube Data v3, Google Books), partagé : la clé part en en-tête, jamais dans l'adresse.

Sorti de `youtube_videos` par la PR 4 des liens (plan `pr-liens-livres.md`, T1), pour que Google Books ne copie pas
l'appel (F2). Décisions d'Étienne, 14/12/2026 :
- « CLEYT A » : la clé part dans l'en-tête `X-Goog-Api-Key`, jamais dans l'adresse : une adresse se retrouve dans le
  texte d'une coupure réseau, donc au journal. L'exception d'une coupure est levée `from None`, et le journal ne
  nomme que son type.
- « POEMES B » : le module n'importe rien de Reco, hors `wikidata_matching` (raisons et résolutions communes) et
  `common.log`.

Une panne n'est jamais une absence : un quota épuisé, une clé refusée, un 5xx, une coupure ou une réponse illisible
lèvent `Echec`, avec la raison à rendre et un texte court, sans le texte brut de l'API.

Le 429 (revue de la mesure F12, 14/12/2026, R2) : Google Books rend un 429 sans raison nommée quand le quota est épuisé
(vu le 14/12), et `livres_isbn` coupe alors Google pour la passe ; cette règle ne vaut que pour lui (`google_books=True`).
YouTube garde ce qu'il rendait avant la PR : « quota épuisé » sur une raison de quota seule, « réponse 429 » sinon.
Côté Google Books, un 429 qui porte une raison de débit (`rateLimitExceeded`, `userRateLimitExceeded`) ou un
`Retry-After` d'au plus `RETRY_APRES_COURT_S` secondes est une limite de débit : panne de ce livre, Google n'est pas coupé.
"""
from __future__ import annotations

from typing import Any

import requests

from common import log
from wikidata_matching import RAISON_HTTP_ERROR, RAISON_UNREADABLE

EN_TETE_CLE = "X-Goog-Api-Key"
DELAI_S = 20
TEXTE_QUOTA = "quota épuisé"
TEXTE_CLE = "clé refusée"
TEXTE_DEBIT = "limite de débit"
RETRY_APRES_COURT_S = 60
_RAISONS_QUOTA = frozenset({"quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"})
_RAISONS_DEBIT = frozenset({"rateLimitExceeded", "userRateLimitExceeded"})
_RAISONS_CLE = frozenset({"API_KEY_INVALID", "keyInvalid", "accessNotConfigured", "ipRefererBlocked", "forbidden"})


class Echec(Exception):
    """Une panne ou une réponse illisible : la raison à rendre, et le texte de l'appelant (sans la clé)."""

    def __init__(self, raison: str, texte: str):
        super().__init__(texte)
        self.raison, self.texte = raison, texte


def _retry_apres_court(reponse: Any) -> bool:
    """Un `Retry-After` en secondes, d'au plus `RETRY_APRES_COURT_S` ; une date ou une valeur illisible n'est pas courte."""
    valeur = str(reponse.headers.get("Retry-After", "")).strip()
    return valeur.isdigit() and int(valeur) <= RETRY_APRES_COURT_S


def texte_de_panne(reponse: Any, *, google_books: bool = False) -> str:
    """Nomme la panne d'une réponse non 200 ; jamais le texte brut de l'API."""
    try:
        erreur = reponse.json().get("error") or {}
        raisons = {e.get("reason") for e in erreur.get("errors") or [] if isinstance(e, dict)}
        raisons |= {d.get("reason") for d in erreur.get("details") or [] if isinstance(d, dict)}
        message = str(erreur.get("message") or "")
    except (ValueError, AttributeError, TypeError):
        raisons, message = set(), ""
    if google_books:
        if raisons & _RAISONS_DEBIT or (reponse.status_code == 429 and not raisons & _RAISONS_QUOTA
                                        and _retry_apres_court(reponse)):
            return TEXTE_DEBIT
        if reponse.status_code == 429:  # Google Books : un 429 nu est le quota épuisé
            return TEXTE_QUOTA
    if raisons & _RAISONS_QUOTA:
        return TEXTE_QUOTA
    if raisons & _RAISONS_CLE or "API key" in message:
        return TEXTE_CLE
    return f"réponse {reponse.status_code}"


def appeler(session: requests.Session, cle: str, adresse: str, params: dict[str, Any], *, service: str,
            google_books: bool = False) -> list[Any]:
    """Un appel de l'API ; rend la liste `items` (absente quand il n'y a rien : `channels.list`, `volumes`)."""
    try:
        reponse = session.get(adresse, params=params, headers={EN_TETE_CLE: cle}, timeout=DELAI_S)
    except requests.RequestException as exc:  # F4 : le journal dit pourquoi ; l'exception cite l'adresse, jamais la clé
        log.warning("  %s : coupure (%s)", service, type(exc).__name__)
        raise Echec(RAISON_HTTP_ERROR, "coupure réseau") from None
    if reponse.status_code != 200:
        raise Echec(RAISON_HTTP_ERROR, texte_de_panne(reponse, google_books=google_books))
    try:
        items = reponse.json().get("items", [])
    except (ValueError, AttributeError):
        items = None
    if not isinstance(items, list):
        raise Echec(RAISON_UNREADABLE, "réponse illisible")
    return items
