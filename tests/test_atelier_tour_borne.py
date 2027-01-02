"""TOUR-27 : une étape coupée par sa borne note la durée écoulée, et ne s'en trouve jamais bloquée pour toujours (PR-ATELIER, revue 1 de
la partie C, T1-3, puis revue 2, T2-1 et T2-4 ; ATELIER-D6, R-1, R-2, N-4). Avant T1-3, seule une étape réussie notait sa durée : l'étape trop
longue restait à la marge du plancher, T8 la laissait repartir à chaque tour, elle était coupée de nouveau, et les étapes qui la suivent ne
tournaient plus jamais. Avant T2-1, la durée notée (environ la borne, 75 min) donnait une marge que rien ne faisait redescendre : T8
refusait l'étape à chaque tour, sans alerte. Avant T2-4, un 137 (le client tué après le délai de grâce) n'était pas une coupure.
Le banc : `atelier_tour_banc.py` ; une fausse horloge (`date +%s` avance de FAUX_PAS secondes à chaque appel, 5 000 par défaut) donne
à l'étape coupée une vraie durée sans attendre. Attendus en dur (F6).
"""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_tour_banc import (
    A_BORD_CLICS,
    CONSOLIDER,
    DETECTER,
    GRAPHIES,
    SONDE_V1,
    Tour,
    nouveau_tour,
)

FAUSSE_DATE = """#!/bin/sh
if [ "$*" = "+%s" ]; then
  n=$(cat "$FAUX_HORLOGE" 2>/dev/null || echo 0)
  echo $((n + ${FAUX_PAS:-5000})) > "$FAUX_HORLOGE"
  echo $((1800000000 + n))
else
  exec /usr/bin/date "$@"
fi
"""
COUPEE = "consolider coupée par sa borne (code 124) : sa durée compte dans sa marge, elle repart quand sa marge tient avant la V1"
BLOQUEE = ("consolider ne tient plus avant la V1 : marge de 177 min, 70 ou plus : passée ce tour-ci, "
           "sa plus longue durée est oubliée")


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    t = nouveau_tour(tmp_path)
    (tmp_path / "bin/date").write_text(FAUSSE_DATE, encoding="utf-8", newline="\n")
    (tmp_path / "bin/date").chmod(0o755)
    t.base["FAUX_HORLOGE"] = str(tmp_path / "horloge")
    return t


def couper(tour: Tour) -> int:
    """Un tour où `consolider` (la première étape) reste suspendue au-delà de sa borne d'une seconde : trois appels à l'horloge (le
    début de l'étape, celui de `lancer_etape`, la fin), soit 10 000 s notées."""
    tour.regle(CONSOLIDER, 0, dort=30)
    rc = tour.lancer(FAUX_BORNE="1").returncode
    tour.regles.pop(CONSOLIDER)
    return rc


def test_tour27_une_coupure_isolee_refuse_l_etape_un_tour_puis_elle_repart_et_ses_alertes_sont_levees(tour: Tour) -> None:
    assert couper(tour) == 5
    assert tour.etat("durees.json") == {"consolider": [10000]}
    assert tour.alertes() == [COUPEE]
    assert tour.lancer(FAUX_PAS="0").returncode == 0  # marge de 177 min (10 000 s + 10 min) contre 80 min avant la V1 : T8 refuse
    assert "consolider T8 trop près de la V1 : consolider (marge 177 min, prochain tour de la V1 à 14:05)" in tour.decisions()
    assert tour.lancements()[:3] == [A_BORD_CLICS, SONDE_V1, DETECTER]  # l'étape suivante de la liste tourne ; avant elle, la sonde de `bord-clics` (rend 1, constat 2)
    assert tour.alertes() == [COUPEE, BLOQUEE]
    assert tour.etat("durees.json")["consolider"] == []  # la durée de la coupure n'a compté que pour ce tour
    for _ in range(3):  # trois tours sans panne : l'étape repart à chacun, sans nouvelle alerte
        assert tour.lancer(FAUX_PAS="0").returncode == 0
        assert tour.lancements()[:2] == [SONDE_V1, CONSOLIDER]
    assert tour.alertes() == [COUPEE, BLOQUEE]
    assert couper(tour) == 5  # les deux alertes ont été levées par le succès : une seconde panne les fait repartir
    tour.lancer(FAUX_PAS="0")
    assert tour.alertes() == [COUPEE, BLOQUEE, COUPEE, BLOQUEE]


def test_tour27_une_etape_qui_ne_tient_vraiment_plus_alterne_coupure_et_refus_et_n_alerte_qu_une_fois_par_motif(tour: Tour) -> None:
    codes = []
    for _ in range(3):
        codes.append(couper(tour))
        codes.append(tour.lancer(FAUX_PAS="0").returncode)  # les étapes qui la suivent tournent un tour sur deux
        assert DETECTER in tour.lancements() and CONSOLIDER not in tour.lancements()
    assert codes == [5, 0, 5, 0, 5, 0]
    assert tour.alertes() == [COUPEE, BLOQUEE]


def test_tour27_un_succes_dont_la_marge_ne_tient_pas_ne_leve_pas_l_alerte_ne_tient_plus_avant_la_v1(tour: Tour) -> None:
    assert couper(tour) == 5
    tour.lancer(FAUX_PAS="0")  # le refus : « ne tient plus avant la V1 », sa durée oubliée
    assert tour.alertes() == [COUPEE, BLOQUEE]
    assert tour.lancer().returncode == 0  # l'étape repart et réussit, mais en au moins 5 000 s (83 min), donc avec une marge de 93 min ou plus
    (duree,) = tour.etat("durees.json")["consolider"]
    assert duree >= 5000
    tour.lancer(FAUX_PAS="0")  # refusée de nouveau : l'alerte n'a pas été levée par ce succès, elle ne repart pas
    # (les étapes suivantes, réussies en autant de temps, ont aussi leur alerte : seule celle de `consolider` compte ici)
    assert [a for a in tour.alertes() if a.startswith("consolider")] == [COUPEE, BLOQUEE]


def test_tour27_une_etape_en_echec_ne_note_toujours_pas_de_duree(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 1)
    tour.lancer()
    assert not (tour.racine / "output/tour/durees.json").exists()


def test_t24_un_137_une_fois_la_borne_ecoulee_est_une_coupure(tour: Tour) -> None:
    """`timeout --kill-after` rend 137 quand il a dû tuer le client après le délai de grâce : la même coupure que le 124."""
    tour.regle(CONSOLIDER, 137)
    assert tour.lancer(FAUX_BORNE="1").returncode == 5
    assert tour.alertes() == [COUPEE.replace("code 124", "code 137")]
    assert tour.etat("durees.json") == {"consolider": [15000]}  # un appel de plus à l'horloge : la fin vue par `lancer_etape`
    assert "consolider T14 coupée par sa borne (code 137) : fin du tour" in tour.decisions()


def test_t24_un_137_avant_la_fin_de_la_borne_reste_une_panne(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 137)
    assert tour.lancer(FAUX_BORNE="5001").returncode == 5  # 5 000 s écoulées : une seconde de moins que la borne
    assert tour.alertes() == ["consolider en échec (code 137)"]
    assert not (tour.racine / "output/tour/durees.json").exists()


def test_t24_un_137_a_la_seconde_de_la_borne_est_une_coupure(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 137)
    tour.lancer(FAUX_BORNE="5000")
    assert tour.alertes() == [COUPEE.replace("code 124", "code 137")]


def test_rv3_2_une_note_de_graphies_apres_une_coupure_leve_les_alertes_de_borne_et_de_tenue_et_note_la_duree(tour: Tour) -> None:
    """RV3-2 (R6, revue, tour 3) : un 3 de `graphies` (lecture ratée) est une étape allée au bout, comme un succès : sa durée compte, et la
    coupure ou le refus qui la précédaient ne restent pas posés pendant les 30 jours que dure une note. Sans cela, l'alerte « coupée par sa
    borne » ne repartait jamais et la durée n'était jamais apprise."""
    def graphies() -> list[str]:
        return [a for a in tour.alertes() if a.startswith("graphies")]

    coupee = "graphies coupée par sa borne (code 124) : sa durée compte dans sa marge, elle repart quand sa marge tient avant la V1"
    bloquee = "graphies ne tient plus avant la V1"
    tour.regle(GRAPHIES, 124, dort=30)
    assert tour.lancer(FAUX_BORNE="1").returncode == 5 and graphies() == [coupee]
    assert tour.lancer(FAUX_PAS="0").returncode == 0  # T8 refuse l'étape : sa durée de coupure est oubliée, une alerte de tenue
    assert graphies()[1].startswith(bloquee) and tour.etat("durees.json")["graphies"] == []
    tour.regle(GRAPHIES, 3)
    assert tour.lancer(FAUX_PAS="0").returncode == 0  # la lecture ratée : une note
    assert graphies()[2] == "graphies : lecture ratée (code 3)" and tour.etat("durees.json")["graphies"] == [0]  # la durée est apprise
    tour.regle(GRAPHIES, 124, dort=30)  # une nouvelle coupure : l'alerte de borne repart, donc la note l'avait levée
    assert tour.lancer(FAUX_BORNE="1").returncode == 5 and graphies()[3:] == [coupee]
    assert tour.lancer(FAUX_PAS="0").returncode == 0  # le refus de nouveau : l'alerte de tenue repart aussi
    assert graphies()[4].startswith(bloquee)
