"""graphies_tour.py — le lanceur du rattrapage des graphies pour le tour de la V2 (R6, revue, tours 1 et 2, RV1-2 puis RV2-1 à RV2-3 du 7/12/2026 ; R6 A, 27/11/2026).

`graphies.py` est une copie identique de la V1, gardée par une empreinte : elle ne peut pas changer. Or son `main` rend 1 pour
« une lecture a raté » (le tour le note et continue), et Python rend aussi 1 sur une exception non captée, comme `EcritureRefusee`
(un `LockBusy`, que `main` ne capte pas), sur une erreur d'import, ou un `docker compose run` dont le conteneur ne démarre pas : un 1
ne dit donc pas ce qui s'est passé. Ce lanceur rend un code à lui pour chaque cas (table : journal du plan, « R6, revue, tour 2 ») :
0 pour un succès, 3 pour une lecture ratée (une note : le tour alerte « graphies : lecture ratée » et va jusqu'au ping), 2 pour toute
exception, `SystemExit` différent de 0 et erreur d'import compris, ou pour un code de `main` inattendu (une panne : alerte « graphies en
échec », fin du tour sans ping). Un 1 qui arrive au tour sans venir d'ici est donc une panne, comme pour toute autre étape.
"""
from __future__ import annotations

import logging
import sys


def _journal() -> logging.Logger:
    try:
        # le journal du projet ; une erreur d'import de `common` ne doit pas empêcher de rendre 2
        from common import log
        return log
    except Exception:  # noqa: BLE001 — repli journalisé par le logger standard, qui écrit sur stderr
        return logging.getLogger("graphies_tour")


def main() -> int:
    try:
        import common  # noqa: F401  (ici : une erreur d'import de `common` rend 2, comme celle de `graphies`)
        import graphies
        code = graphies.main()
    except SystemExit as exc:
        if exc.code in (0, None):
            return 0
        _journal().exception("Rattrapage des graphies : sortie demandée avec le code %r", exc.code)
        return 2
    except Exception:  # noqa: BLE001 — tout plantage est une panne, jamais une note (journalisé avec sa trace)
        _journal().exception("Rattrapage des graphies en panne (exception non captée)")
        return 2
    if code in (0, 1):
        return 3 if code else 0
    _journal().error("Rattrapage des graphies : code %r inattendu de main, jugé en panne", code)
    return 2


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
