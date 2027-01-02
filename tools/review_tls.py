"""review_tls.py — la relecture en HTTPS (PR-07b-1, 22/11 ; PUBLIER-LAN A, décisions PR07b-D5, D6).

- `contexte_tls(environ)` lit `RECO_RELECTURE_CERTIFICAT` (la chaîne en PEM : le certificat de la
  machine, puis l'autorité) et `RECO_RELECTURE_CLE_TLS` (sa clé). Aucune des deux : `None`, la
  relecture reste en HTTP comme avant. Une seule, un fichier illisible, une clé d'un autre
  certificat, une clé chiffrée par une phrase (la relecture ne peut pas la demander : sans le
  `password` refusé, OpenSSL ouvrirait la console et attendrait, T1-1) : `ConfigurationTLS`,
  qui nomme la variable et jamais le contenu (F4, D5) ; jamais de repli en HTTP.
  TLS 1.2 au moins : le défaut de `PROTOCOL_TLS_SERVER` depuis Python 3.10, que ce module
  ne recode pas (D6 : aucun test ne pourrait voir la différence).
- `ServeurTLS` fait la poignée dans `get_request`, bornée à `DELAI_SECONDES` de silence (chaque
  lecture, pas la durée totale : T1-7) : une connexion préparée d'avance par le navigateur, puis
  muette, ne bloque pas le fil unique (D6). La lecture de la requête est bornée par
  `Handler.timeout`, posé par `review_server.main`. Un échec ferme la connexion ;
  le journal ne garde pas l'adresse (ADR 0059).
- `erreur_sans_adresse` remplace `handle_error` du serveur, en HTTP comme en HTTPS (S-3, PR-07b-R1,
  23/11) : `socketserver` écrirait sinon l'adresse du client et la trace ; seul le type reste.
"""

from __future__ import annotations

import ssl
import sys
from collections.abc import Mapping
from http.server import HTTPServer

from common import log

VAR_CERTIFICAT = "RECO_RELECTURE_CERTIFICAT"
VAR_CLE = "RECO_RELECTURE_CLE_TLS"
#: La borne de silence de la poignée et de chaque lecture d'une requête (D6) ;
#: les tests la baissent.
DELAI_SECONDES: float = 10


class ConfigurationTLS(Exception):
    """Les variables du HTTPS sont incomplètes ou ne vont pas ensemble."""


def _sans_phrase() -> str:
    raise ConfigurationTLS(f"{VAR_CLE} : clé chiffrée, la relecture ne peut pas demander sa phrase")


def contexte_tls(environ: Mapping[str, str]) -> ssl.SSLContext | None:
    chemins = {nom: environ.get(nom, "") for nom in (VAR_CERTIFICAT, VAR_CLE)}
    if not any(chemins.values()):
        return None
    for nom, chemin in chemins.items():
        if not chemin:
            raise ConfigurationTLS(f"{nom} manque : le HTTPS demande {VAR_CERTIFICAT} et {VAR_CLE}")
        try:
            with open(chemin, "rb"):
                pass
        except OSError as exc:
            raise ConfigurationTLS(f"{nom} : fichier illisible ({type(exc).__name__})") from None
    contexte = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    try:
        contexte.load_cert_chain(chemins[VAR_CERTIFICAT], chemins[VAR_CLE], password=_sans_phrase)
    except ssl.SSLError as exc:
        raison = getattr(exc, "reason", None) or type(exc).__name__
        raise ConfigurationTLS(f"{VAR_CERTIFICAT} et {VAR_CLE} ne vont pas ensemble, ou l'un n'est "
                               f"pas un PEM ({raison})") from None
    except OSError as exc:  # droits, fichier retiré après l'essai d'ouverture (T2-4)
        raise ConfigurationTLS(f"{VAR_CERTIFICAT} ou {VAR_CLE} : fichier illisible au chargement "
                               f"({type(exc).__name__})") from None
    return contexte


def erreur_sans_adresse(_requete, _adresse) -> None:
    log.error("Requête abandonnée (%s)", type(sys.exc_info()[1]).__name__)


class ServeurTLS(HTTPServer):
    def __init__(self, adresse, handler, contexte: ssl.SSLContext):
        self.contexte = contexte
        super().__init__(adresse, handler)

    def get_request(self):
        connexion, adresse = super().get_request()
        connexion.settimeout(DELAI_SECONDES)
        try:
            return self.contexte.wrap_socket(connexion, server_side=True), adresse
        except OSError as exc:  # `SSLError` et `TimeoutError` en sont ; `serve_forever` l'ignore
            connexion.close()
            log.warning("Poignée TLS manquée (%s) : connexion fermée", type(exc).__name__)
            raise
