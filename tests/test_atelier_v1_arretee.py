"""« V1-ARRETEE » côté `horaire.py` : la crontab de la V1 retirée, `RECO_V1_ARRETEE=1` (plan `pr-v1-arretee` du 1/1/2027,
règle et table d'états). Les scripts `sh` de l'hôte : tests/test_atelier_v1_arretee_hote.py. Attendus en dur (F6).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from test_atelier_horaire import CHEMIN, V1

VENDREDI_12H05 = "2026-11-27T12:05:00+01:00"  # fenêtre du vendredi de la V1
DIMANCHE_10H = "2026-11-29T10:00:00+01:00"  # fenêtre du dimanche
MIDI = "2026-11-25T12:45:00+01:00"  # un mercredi


def lancer(*args: str, arretee: str | None = "1", maintenant: str = MIDI, entree: str = "") -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if k != "RECO_V1_ARRETEE"}
    env.update({"PYTHONIOENCODING": "utf-8", "RECO_HORAIRE_MAINTENANT": maintenant})
    if arretee is not None:
        env["RECO_V1_ARRETEE"] = arretee
    return subprocess.run([sys.executable, str(CHEMIN), *args], input=entree, capture_output=True, text=True,
                          encoding="utf-8", env=env, timeout=60, check=False)


def test_v1a_une_crontab_sans_ligne_de_la_v1_est_conforme() -> None:
    r = lancer("crontab-v1", entree="45 */2 * * * /srv/essai/docker/reco-v2/hote/courant/tour-v2.sh\n")
    assert (r.returncode, r.stdout) == (0, "")


@pytest.mark.parametrize("horaire", ["5 */2 * * *", "*/10 11-16 * * 5", "1-9 12 * * 5"], ids=["deux-heures", "fenetre", "facultative"])
def test_v1a_une_ligne_de_la_v1_revenue_est_citee_meme_la_facultative(horaire: str) -> None:
    r = lancer("crontab-v1", entree=f"{horaire} {V1}\n")
    assert (r.returncode, r.stdout) == (1, f"ligne inattendue : {horaire} {V1}\n")


@pytest.mark.parametrize("heure", [VENDREDI_12H05, DIMANCHE_10H], ids=["vendredi", "dimanche"])
def test_v1a_il_n_y_a_plus_de_fenetre(heure: str) -> None:
    r = lancer("hors-fenetre", maintenant=heure)
    assert (r.returncode, r.stdout) == (0, "")


@pytest.mark.parametrize("heure", [MIDI, "2026-11-27T12:00:30+01:00"], ids=["mercredi", "vendredi-avant-les-tours"])
def test_v1a_la_borne_est_2_h_moins_5_min_quelle_que_soit_l_heure(heure: str) -> None:
    r = lancer("borne", maintenant=heure)
    assert (r.returncode, r.stdout) == (0, "6900\n")


def test_v1a_une_etape_tient_si_sa_marge_reste_sous_2_h_l_egalite_refuse(tmp_path: Path) -> None:
    durees = tmp_path / "durees.json"
    durees.write_text(json.dumps({"consolider": [6599], "extraire": [6600]}), encoding="utf-8")
    r = lancer("tient", "consolider", str(durees))
    assert (r.returncode, r.stdout) == (0, "")
    r = lancer("tient", "extraire", str(durees))
    assert (r.returncode, r.stdout) == (1, "ne tient pas avant l'échéance de 2 h : extraire (marge 120 min, échéance à 14:45)\n")


def test_v1a_une_etape_ne_tient_plus_dans_le_tour_a_partir_de_2_h_de_marge(tmp_path: Path) -> None:
    durees = tmp_path / "durees.json"
    durees.write_text(json.dumps({"consolider": [6599], "extraire": [6900]}), encoding="utf-8")
    assert lancer("tient-dans-le-tour", "consolider", str(durees)).returncode == 0
    r = lancer("tient-dans-le-tour", "extraire", str(durees))
    assert (r.returncode, r.stdout) == (1, "extraire ne tient plus avant l'échéance de 2 h : marge de 125 min, 120 ou plus\n")


@pytest.mark.parametrize("commande", [("hors-fenetre",), ("borne",), ("tient", "consolider", "absent.json")], ids=lambda c: c[0])
def test_v1a_une_heure_illisible_reste_un_code_2(commande: tuple[str, ...]) -> None:
    r = lancer(*commande, maintenant="pas une heure")
    assert r.returncode == 2 and "illisible" in r.stderr


@pytest.mark.parametrize("valeur", [None, "0", "", "oui"], ids=["absente", "zero", "vide", "inconnue"])
def test_v1a_sans_la_variable_a_1_le_regime_est_celui_d_aujourd_hui(valeur: str | None) -> None:
    r = lancer("hors-fenetre", arretee=valeur, maintenant=VENDREDI_12H05)
    assert r.returncode == 1
    r = lancer("crontab-v1", arretee=valeur, entree="")
    assert r.returncode == 1 and "ligne absente : 5 */2 * * *" in r.stdout
    assert lancer("borne", arretee=valeur).stdout == "4500\n"  # 12 h 45 : la V1 repasse à 14 h 05, moins 5 min
