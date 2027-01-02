"""review_avis_publier.py — l'avis à lecture unique de l'écran « Publier », et la redirection qui le porte (PR-07b-R1, tranche
R1.7a, 23/11 ; plan PR-07b-R § 3.6, T-ACTION ; décision PR07bR-D6, constat C-4).

Une action répondait 200 à son POST : recharger la page renvoyait le formulaire, mot de passe compris. Toute issue après le bon
mot de passe redirige donc (303), et ce qu'elle a à dire attend ici la page d'arrivée :

- en mémoire, jamais dans l'adresse ; la clé est le SHA-256 du jeton de session, une entrée par session, 64 sessions au plus ;
- un texte de 2 000 caractères au plus, `BLOQUANTS_MAX` détails de 500 au plus, puis « et N de plus » ;
- il expire en 2 minutes (horloge injectée, F15), et la lecture l'efface, expiré ou non ;
- un redémarrage le perd, et un second onglet peut consommer celui du premier : l'état affiché reste exact.

`conclure` ne construit sa cible que depuis une vue à sa forme stricte, sans quoi la page sans vue (pas de redirection ouverte).
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable, Iterable

from client_publieur import Reponse
from common import log
from review_render_publier import NOM_PREPARATION
from review_session import _cle

DUREE_AVIS = 120
MAX_SESSIONS = 64
MAX_TEXTE = 2000
MAX_DETAIL = 500
BLOQUANTS_MAX = 20  # T2-4 : les bloquants que l'écran liste, puis « et N de plus »


class BoiteAvis:
    """Les avis en attente de leur page d'arrivée ; la relecture est à fil unique (PR07b-D24), d'où l'absence de verrou."""

    def __init__(self, horloge: Callable[[], float]) -> None:
        self._horloge = horloge
        self._avis: OrderedDict[str, tuple[float, Reponse, tuple[str, ...]]] = OrderedDict()

    def deposer(self, jeton: str, avis: Reponse, details: Iterable[str] = ()) -> None:
        """Remplace l'avis de la session ; au-delà de `MAX_SESSIONS`, le plus ancien sort. Le corps de la réponse n'est pas gardé."""
        tous = list(details)
        gardes = [d[:MAX_DETAIL] for d in tous[:BLOQUANTS_MAX]]
        if len(tous) > BLOQUANTS_MAX:
            gardes.append(f"et {len(tous) - BLOQUANTS_MAX} de plus")
        cle = _cle(jeton)
        self._avis.pop(cle, None)
        self._avis[cle] = (self._horloge(), Reponse(avis.conduite, avis.texte[:MAX_TEXTE]), tuple(gardes))
        while len(self._avis) > MAX_SESSIONS:
            self._avis.popitem(last=False)

    def lire(self, jeton: str) -> dict:
        """Les options `avis` et `details` de `rendre_ecran`, ou rien ; une horloge qui recule compte comme expirée."""
        entree = self._avis.pop(_cle(jeton), None)
        if entree is None or not 0 <= self._horloge() - entree[0] < DUREE_AVIS:
            return {}
        return {"avis": entree[1], "details": entree[2]}


def conclure(handler, boite: BoiteAvis, jeton: str, avis: Reponse, vue: str | None = None, details: Iterable[str] = ()) -> None:
    """T-ACTION H1 à H3 : l'avis déposé, puis 303 vers `?vue=<vue>` si elle est portée, sinon vers `?actualise=1`."""
    boite.deposer(jeton, avis, details)
    if vue is not None and NOM_PREPARATION.fullmatch(vue) is None:
        log.error("Écran « Publier » : une action demande une vue hors de sa forme ; la page sans vue")
        vue = None
    handler._send(303, headers={"Location": f"/publier?vue={vue}" if vue else "/publier?actualise=1"})
