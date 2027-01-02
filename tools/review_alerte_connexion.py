"""review_alerte_connexion.py — l'alerte des connexions, hors de la requête qui ferme une adresse
(PR-07b-7, corrections du tour 1, 23/11 ; décision PR07b-7.T1-a, T1-1 ; plan PR-07b § 1.7 ; PR07b-D10).

Avant, la relecture appelait `/signaler` dans la requête du 5e mot de passe faux : fil unique figé jusqu'à 3 min sous le
verrou, alerte perdue sans reprise si le verrou était tenu (« verrou », 503), un message au salon par adresse fermée.
Maintenant :

- l'appel part sur **un fil à part** (`lanceur`, injecté : les tests le remplacent par un lanceur synchrone, sans fil réel ;
  `pause` et `horloge` le sont aussi, F15) ;
- tant que l'écoute dit qu'elle n'a rien lancé (occupée, verrou tenu, connexion refusée), l'alerte est retentée toutes les 60 s,
  15 min au plus ;
- **une seule alerte est en cours, et une au plus par 15 min quelle que soit l'adresse** : un appareil qui change d'adresse
  ne fait plus de bruit (D10 : « une alerte à chaque échec : du bruit ») ;
- un échec final (erreur, refus, 15 min sans réponse) se journalise (F4) et l'écran suivant le dit : `etat()`.

PR-07b-R1, tranche R1.8 (23/11 ; plan PR-07b-R § 3.7, table Z ; PR07bR-D8, D16) : l'alerte se retentait sur tout « attendre », jusqu'à
16 appels, y compris quand le message avait pu partir (`borne`, `fils`, réponse illisible, connexion coupée). Un tel résultat
n'est plus rejoué : `etat()` rend `incertaine`, l'intervalle de 15 min reste compté, et rien ne dit « n'est pas partie » (F8).
Hors de la table (F10) : `fait` avec un état relu illisible est une alerte partie ; une exception du fil est incertaine.

PR-07b-R2, tranche R2.3a (23/11 ; constats C-10, T2-5) : `constat()` joint à l'état le moment où il a été établi (`mur`, l'heure
murale : `horloge` est monotone et ne se lit pas), pour qu'une alerte perdue depuis des jours se reconnaisse à l'écran.

PR-07b-R2, tranche R2.3b (24/11 ; journal § 34, table S ; D-5) : un envoi en cours ne se dit plus « parti » (`EN_COURS`) ; un envoi au
salon qui a dépassé sa borne arrive ici en « attendre », non retentable : `incertaine`, dite « peut-être reçue » (F8).

Le seul état est un compteur de fermetures et l'heure : aucune adresse, aucun navigateur (D10).
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable

from client_publieur import Reponse
from common import log

ATTENTE = 60.0  # entre deux essais, tant que l'écoute dit « attendre »
DUREE = 15 * 60.0  # la durée d'une alerte, et l'intervalle entre deux alertes
PART = " Une alerte part vers le salon."
EN_COURS = " Une alerte est en cours d’envoi vers le salon."  # D-5 : `fermer()` pendant l'envoi : DEJA serait faux (F8)
DEJA = " Une alerte vient déjà de partir vers le salon (une au plus par 15 min)."
PERDUE = "La dernière alerte des connexions n’est pas partie : vérifie le salon des signalements et le journal de la relecture."
NON_PARTIE = " " + PERDUE  # T2-2 : le lanceur a levé, la page ne promet rien ; le texte le plus simple : celui de l'alerte perdue
NON_CONFIRMEE = "La dernière alerte des connexions n’est pas confirmée : elle a peut-être été reçue. Vérifie le salon des signalements et le journal de la relecture."
PEUT_ETRE = " Une alerte est peut-être déjà partie vers le salon (non confirmée)."  # `fermer()` après Z4 : DEJA serait faux (F8)
A_DIRE = {"perdue": PERDUE, "incertaine": NON_CONFIRMEE}  # ce que l'écran dit de `etat()` ; `aucune` ne dit rien


def _fil(tache: Callable[[], None]) -> None:
    threading.Thread(target=tache, name="alerte-connexion", daemon=True).start()


class Alerte:
    """L'alerte des connexions : `fermer()` à chaque fermeture d'adresse, `etat()` pour l'écran."""

    def __init__(self, appeler: Callable[[str, dict], Reponse], horloge: Callable[[], float],
                 pause: Callable[[float], None] = time.sleep, lanceur: Callable[[Callable[[], None]], None] = _fil,
                 mur: Callable[[], float] = time.time) -> None:
        self._appeler, self._horloge, self._pause, self._lanceur, self._mur = appeler, horloge, pause, lanceur, mur
        self._verrou = threading.Lock()
        self._en_cours = False
        self._debut: float | None = None
        self._etat = "aucune"
        self._quand: float | None = None

    def etat(self) -> str:
        """`aucune`, `perdue` ou `incertaine` : ce que l'on sait de la dernière alerte terminée (PR07bR-D16)."""
        return self.constat()[0]

    def constat(self) -> tuple[str, float | None]:
        """L'état et l'heure murale où il a été établi, lus ensemble (T2-5) ; l'heure ne vaut que hors d'`aucune`."""
        with self._verrou:
            return self._etat, self._quand

    def fermer(self) -> str:
        """Une adresse vient d'être fermée : lance l'alerte si aucune n'est en cours ni réellement partie depuis moins de 15 min ;
        son texte ne se dit plus sur aucune page (R2T1-2, 24/11) : il ne sert qu'aux tests de la table de cet état."""
        with self._verrou:
            maintenant = self._horloge()
            if self._en_cours:
                return EN_COURS
            if self._debut is not None and maintenant - self._debut < DUREE:
                return PEUT_ETRE if self._etat == "incertaine" else DEJA
            self._en_cours, self._debut = True, maintenant
        try:
            self._lanceur(lambda: self._envoyer(maintenant))
        except Exception as e:  # noqa: BLE001 (T2-2, F4 : `Thread.start()` en manque de mémoire ; l'état est relâché, la page ne promet rien)
            log.error("Écran « Publier » : l’alerte des connexions n’a pas pu démarrer (%s)", type(e).__name__)
            with self._verrou:
                self._en_cours, self._debut, self._etat, self._quand = False, None, "perdue", self._mur()
            return NON_PARTIE
        return PART

    def _envoyer(self, debut: float) -> None:
        try:
            etat = self._essayer(debut)
        except Exception as e:  # noqa: BLE001 (F4 : un fil ne meurt jamais sans trace ; F8 : il a pu lever après l'envoi)
            log.error("Écran « Publier » : l’alerte des connexions s’est interrompue, envoi non confirmé (%s)", type(e).__name__)
            etat = "incertaine"
        with self._verrou:
            self._en_cours, self._etat, self._quand = False, etat, self._mur()
            if etat == "perdue":
                self._debut = None  # T2-1 : une alerte qui n'est pas partie : la fermeture suivante en relance une

    def _essayer(self, debut: float) -> str:
        """L'état final, selon la table Z (plan PR-07b-R § 3.7)."""
        while True:
            r = self._appeler("/signaler", {"cause": "connexion"})
            if r.corps is not None and r.corps["issue"] == "fait":  # F10 : avec `apres.illisible` (« erreur »), elle est partie aussi
                return "aucune"
            if r.conduite == "attendre" and not r.retentable:  # Z4 : elle a pu partir, on ne la rejoue pas
                log.error("Écran « Publier » : alerte des connexions non confirmée (%s)", r.texte)
                return "incertaine"
            if not r.retentable or self._horloge() - debut >= DUREE:
                log.error("Écran « Publier » : alerte des connexions non envoyée (%s)", r.texte)
                return "perdue"
            self._pause(ATTENTE)
