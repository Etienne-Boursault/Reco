"""L'étape `graphies` du tour de la V2 (R6 A, 27/11/2026 ; § 5.2 ; revue, tour 1, RV1-2 ; revue, tour 2, RV2-1 et RV2-2 du 7/12/2026).
La table des codes (journal, « R6, revue, tour 2 ») : le lanceur `graphies_tour.py` rend 0 (fait), 3 (une lecture a raté : une note, alerte
« graphies : lecture ratée », le tour va jusqu'au ping), 2 (exception : panne), 75 (verrou pris) ; un 1 qui ne vient pas du lanceur (`docker
compose`, interpréteur) est une panne comme pour toute étape. Les deux alertes ont deux noms : sans cela, une note qui dure 30 jours (une
carte renumérotée) éteignait l'alerte d'une vraie panne. Le banc : `atelier_tour_banc.py`. Attendus en dur (F6).
"""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_tour_banc import (
    CONSOLIDER,
    EXTRAIRE,
    FINALISER,
    GRAPHIES,
    RAPPROCHER,
    VEILLER,
    Tour,
    nouveau_tour,
)

PING = {"RECO_V2_PING": "http://ping.test/x"}
NOTE = "graphies : lecture ratée (code 3)"
PANNE = "graphies en échec (code 2)"


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def test_graphies_un_3_est_une_note_une_alerte_une_fois_et_le_tour_va_jusqu_au_ping(tour: Tour) -> None:
    """`graphies.py` rend 1 dès une lecture ratée (G1, G2, G3, G6b, G6c, G9 ; `tick.sh` de la V1 le note et continue), le lanceur le rend en 3 :
    une carte renumérotée ne doit pas couper le ping à chaque tour pendant 30 jours. Les étapes d'avant ont tourné."""
    tour.regle(GRAPHIES, 3)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes()) == (0, [NOTE])
    assert "graphies T14 lecture ratée (code 3) : noté, le tour continue" in tour.decisions()
    assert len(tour.journal("curl")) == 2 and tour.decisions()[-1] == "tour T18 fin du tour"  # l'alerte, puis le ping
    assert [e for e in (CONSOLIDER, EXTRAIRE, FINALISER, VEILLER, RAPPROCHER, GRAPHIES) if e in tour.lancements()] == [
        CONSOLIDER, EXTRAIRE, FINALISER, VEILLER, RAPPROCHER, GRAPHIES]
    assert tour.lancements()[-1] == GRAPHIES and tour.appels()[-1] == GRAPHIES
    assert tour.lancer(**PING).returncode == 0 and tour.alertes() == [NOTE]  # le tour suivant se tait : une fois par motif


def test_graphies_un_1_brut_n_est_pas_une_note_c_est_une_panne(tour: Tour) -> None:
    """RV2-2 : un 1 qui ne vient pas du lanceur (le conteneur qui ne démarre pas sous `docker compose run`, un `SystemExit(1)`) n'est plus pris
    pour une note : alerte sous le nom de la panne, fin du tour, pas de ping."""
    tour.regle(GRAPHIES, 1)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == ["graphies en échec (code 1)"]
    assert "graphies T14 en échec (code 1) : fin du tour" in tour.decisions()
    assert len(tour.journal("curl")) == 1 and "tour T18 fin du tour" not in tour.decisions()


def test_graphies_un_2_est_une_panne_le_tour_finit_sans_ping(tour: Tour) -> None:
    """RV1-2 : `graphies_tour.py` rend 2 sur une exception non captée (`EcritureRefusee`, import) ; le code 2 n'est pas une note."""
    tour.regle(GRAPHIES, 2)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == [PANNE]
    assert "graphies T14 en échec (code 2) : fin du tour" in tour.decisions()
    assert len(tour.journal("curl")) == 1 and "tour T18 fin du tour" not in tour.decisions()  # l'alerte seule, pas de ping


def test_graphies_un_75_le_tour_finit_sans_alerte_ni_ping(tour: Tour) -> None:
    tour.regle(GRAPHIES, 75)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes(), tour.journal("curl")) == (0, [], [])
    assert "graphies T13 verrou pris (étape, code 75) : fin du tour" in tour.decisions()


def test_graphies_une_note_puis_une_panne_au_tour_suivant_la_panne_envoie_son_alerte(tour: Tour) -> None:
    """RV2-1 : la note et la panne n'ont pas le même nom d'alerte ; la panne alerte donc toujours, même pendant une note qui dure."""
    tour.regle(GRAPHIES, 3)
    assert tour.lancer(**PING).returncode == 0
    tour.regle(GRAPHIES, 2)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == [NOTE, PANNE]


def test_graphies_un_succes_leve_les_deux_alertes(tour: Tour) -> None:
    """Note, panne, succès, puis les deux de nouveau : chacune repart, aucune ne reste posée pour toujours (F10 : la levée vaut pour les deux noms)."""
    for code in (3, 2, 0):
        tour.regle(GRAPHIES, code)
        tour.lancer(**PING)
    assert tour.alertes() == [NOTE, PANNE]
    for code in (3, 2):
        tour.regle(GRAPHIES, code)
        tour.lancer(**PING)
    assert tour.alertes() == [NOTE, PANNE, NOTE, PANNE]
