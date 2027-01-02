"""L'étape `sorties` du tour de la V2, la relance des sorties annoncées (R4b-T4 ; décision « R4 B », 27/11/2026 ; « Q4 A », 7/12/2026 ;
§ 5.1 du plan des reprises R4 à R6 ; relecture du plan, CR-3 et EL-1). La place : après `rapprocher` et avant `graphies` ; relecture arrêtée
(l'étape prend le verrou de la chaîne) mais seulement un jour où la sonde `a-sorties` annonce du travail. Les codes de
`sorties_annoncees.py` : 0 (fait, ou rien), 1 (état illisible, S3 : panne, alerte, fin du tour), 75 (verrou de la chaîne tenu, S9 : fin du
tour sans alerte). `preparer` et `rapprocher` ont tourné dans tous les cas (EL-1). Le banc : `atelier_tour_banc.py`, où `a-sorties` rend 1
par défaut ; ces tests la font rendre 0. Attendus en dur (F6).
"""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_tour_banc import (
    A_RAPPROCHER,
    A_SORTIES,
    A_VOIX,
    GRAPHIES,
    PREPARER,
    RAPPROCHER,
    SONDE_V1,
    SORTIES,
    START,
    STOP,
    Tour,
    nouveau_tour,
)

PING = {"RECO_V2_PING": "http://ping.test/x"}


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def test_sorties_un_jour_a_chercher_tourne_apres_rapprocher_et_avant_graphies_relecture_arretee_pour_elle_seule(tour: Tour) -> None:
    tour.regle(A_SORTIES, 0)
    assert tour.lancer(**PING).returncode == 0
    assert tour.appels()[-13:] == [A_RAPPROCHER, SONDE_V1, STOP, RAPPROCHER, START, A_SORTIES, SONDE_V1, STOP, SORTIES, START, A_VOIX, SONDE_V1, GRAPHIES]
    assert tour.lancements().index(PREPARER) < tour.lancements().index(SORTIES)  # CR-3 : après `preparer`, jamais avant
    assert "sorties T17 fait" in tour.decisions() and len(tour.journal("curl")) == 1  # le ping part : le tour est allé jusqu'au bout


def test_sorties_un_1_alerte_et_finit_le_tour_apres_preparer_et_rapprocher_sans_graphies_ni_ping(tour: Tour) -> None:
    """EL-1, S3 : un état illisible rend 1 à chaque tour ; une panne de cette fonction annexe ne retarde ni la publication ni les bandeaux."""
    tour.regle(A_SORTIES, 0)
    tour.regle(SORTIES, 1)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == ["sorties en échec (code 1)"]
    assert "sorties T14 en échec (code 1) : fin du tour" in tour.decisions()
    lancements = tour.lancements()
    assert lancements.index(PREPARER) < lancements.index(RAPPROCHER) < lancements.index(SORTIES) and GRAPHIES not in lancements
    assert tour.appels()[-2:] == [SORTIES, START] and len(tour.journal("curl")) == 1  # la relecture est relancée ; l'alerte seule, pas de ping


def test_sorties_un_75_le_verrou_est_tenu_le_tour_finit_sans_alerte_ni_ping(tour: Tour) -> None:
    """CR-3, S9 : une commande à la main tient le verrou de la chaîne ; rien n'est lu ni noté, le tour suivant reprend (T13)."""
    tour.regle(A_SORTIES, 0)
    tour.regle(SORTIES, 75)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes(), tour.journal("curl")) == (0, [], [])
    assert "sorties T13 verrou pris (étape, code 75) : fin du tour" in tour.decisions()
    assert tour.appels()[-2:] == [SORTIES, START] and GRAPHIES not in tour.lancements()


def test_sorties_la_sonde_qui_repond_rien_passe_l_etape_sans_arreter_la_relecture(tour: Tour) -> None:
    """Q4 A : variable absente, avant 6 h, jour déjà traité ou rien à faire : la relecture ne s'arrête pas pour rien.
    Un interrupteur d'O2-7 coupé n'est pas « rien » tant que son alerte n'est pas partie (revue de R4b, dernier tour)."""
    r = tour.lancer(**PING)
    assert r.returncode == 0 and tour.alertes() == []
    assert "sorties T5 rien à faire" in tour.decisions() and SORTIES not in tour.lancements()
    assert tour.appels()[-6:] == [RAPPROCHER, START, A_SORTIES, A_VOIX, SONDE_V1, GRAPHIES]  # ni arrêt ni relance pour `sorties`
    assert len(tour.journal("curl")) == 1


def test_sorties_une_sonde_en_panne_arrete_le_tour_avant_l_etape_et_alerte(tour: Tour) -> None:
    tour.regle(A_SORTIES, 2)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == ["sonde en panne : sorties (code 2)"]
    assert SORTIES not in tour.lancements() and tour.appels()[-1] == A_SORTIES
