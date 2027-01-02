"""sonde_relecture.py — la relecture répond-elle en HTTPS, et son certificat tient-il encore un mois ?
(PR-07b-1, 22/11 ; PUBLIER-LAN A.)

Un GET de `/sante` sur la boucle locale, le certificat vérifié par l'autorité de
`RECO_RELECTURE_AUTORITE`. Sort en 0 sur un 200 dont le certificat vaut encore `SEUIL_JOURS` jours
ou plus, et dit combien ; en 1 sinon : le renouvellement ne se perd pas, la sonde rougit un mois
avant la fin. La fin se compare à `maintenant`, l'heure réelle par défaut, que les tests fixent
(F15).

La sonde attend jusqu'à `DELAI_SONDE` : un client muet tient le fil unique 10 s (D6).

Usage : ``RECO_RELECTURE_AUTORITE=<autorité.pem> python tools/sonde_relecture.py [--port 8000]``
"""

from __future__ import annotations

import argparse
import http.client
import os
import ssl
import sys
import time

VAR_AUTORITE = "RECO_RELECTURE_AUTORITE"
SEUIL_JOURS = 30
#: Plus de deux fois la borne de silence du serveur (`review_tls.DELAI_SECONDES`, 10 s), plus une marge :
#: la sonde qui passe derrière une connexion muette attend son tour sans rougir (T1-3).
DELAI_SONDE = 25


def sonder(port: int, autorite: str, maintenant: float | None = None) -> tuple[int, str]:
    """Rend le code de sortie et le message ; `maintenant` en secondes depuis l'époque."""
    try:
        contexte = ssl.create_default_context(cafile=autorite)
    except OSError as exc:  # fichier absent ou illisible ; `SSLError` (pas un PEM) en est un
        return 1, f"{VAR_AUTORITE} illisible : le fichier d'autorité ne se charge pas ({type(exc).__name__})"
    try:
        connexion = http.client.HTTPSConnection("127.0.0.1", port, context=contexte,
                                                timeout=DELAI_SONDE)
        try:
            connexion.connect()
            fin = ssl.cert_time_to_seconds(connexion.sock.getpeercert()["notAfter"])
            connexion.request("GET", "/sante")
            statut = connexion.getresponse().status
        finally:
            connexion.close()
    except (OSError, http.client.HTTPException) as exc:  # `SSLError` est un `OSError`
        return 1, f"la relecture ne répond pas en HTTPS vérifié ({type(exc).__name__})"
    if statut != 200:
        return 1, f"/sante a répondu {statut}"
    jours = int((fin - (time.time() if maintenant is None else maintenant)) // 86_400)
    if jours < SEUIL_JOURS:
        return 1, f"le certificat de la relecture finit dans {jours} jours : à renouveler"
    return 0, f"ok, certificat valable encore {jours} jours"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Sonde HTTPS de la relecture.")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args(argv)
    autorite = os.environ.get(VAR_AUTORITE)
    if not autorite:
        print(f"{VAR_AUTORITE} manque : l'autorité qui vérifie le certificat", file=sys.stderr)
        return 1
    code, message = sonder(args.port, autorite)
    print(message, file=sys.stdout if code == 0 else sys.stderr)
    return code


if __name__ == "__main__":
    sys.exit(main())
