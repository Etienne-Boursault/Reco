"""« V1-ARRETEE » sur l'hôte : le fichier ordinaire `$RECO_V2_RACINE/V1-ARRETEE`, lu par `commun-v2.sh`, et ce qu'en font
`tour-v2.sh`, `outil-v2.sh`, `reconcilier-v2.sh` et `deployer-v2.sh` (plan `pr-v1-arretee` du 1/1/2027, table d'états).
`horaire.py` : tests/test_atelier_v1_arretee.py. Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import os
from pathlib import Path

import pytest

from atelier_deployer_banc import Depot, nouveau_depot
from atelier_linux import exiger_linux
from atelier_tour_banc import (
    A_BORD_CLICS,
    CONSOLIDER,
    DETECTER,
    EXTRAIRE,
    MIDI,
    RECONCILIER,
    SONDE_V1,
    START,
    STOP,
    Tour,
    nouveau_tour,
)
from test_atelier_commun import CRONTAB_V1, HOTE, Banc
from test_atelier_tour_borne import FAUSSE_DATE, couper

VENDREDI_12H05 = "2026-11-27T12:05:00+01:00"  # dans la fenêtre du vendredi de la V1


def arreter_v1(racine: Path) -> None:
    (racine / "V1-ARRETEE").write_text("", encoding="utf-8")


def crontab(banc: Banc, texte: str) -> None:
    (banc.d / "crontab").write_text(texte, encoding="utf-8", newline="\n")


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    t = nouveau_tour(tmp_path)
    crontab(t, "")  # la crontab de la V1 est retirée
    return t


# --- la lecture du marqueur (commun-v2.sh) ------------------------------------------------------------------------------

def test_v1a_sans_racine_la_variable_vaut_0_et_la_valeur_heritee_est_ecrasee(tmp_path: Path) -> None:
    exiger_linux("sh")
    r = Banc(tmp_path).jouer('set -u; sh -c \'echo "$RECO_V1_ARRETEE"\'', RECO_V1_ARRETEE="1")
    assert (r.returncode, r.stdout, r.stderr) == (0, "0\n", "")


def test_v1a_une_variable_heritee_sans_marqueur_ne_change_rien_au_tour(tour: Tour) -> None:
    r = tour.lancer(RECO_V1_ARRETEE="1")
    assert r.returncode == 3 and tour.appels() == []
    assert len(tour.alertes()) == 1 and "ligne absente : 5 */2 * * *" in tour.alertes()[0]


@pytest.mark.parametrize("genre", ["dossier", "lien", "lien-casse"])
def test_v1a_un_marqueur_qui_n_est_pas_un_fichier_ordinaire_est_lu_absent_et_dit(tour: Tour, genre: str) -> None:
    marqueur = tour.racine / "V1-ARRETEE"
    if genre == "dossier":
        marqueur.mkdir()
    else:
        cible = tour.d / "cible"
        if genre == "lien":
            cible.write_text("", encoding="utf-8")
        marqueur.symlink_to(cible)
    r = tour.lancer()
    assert r.returncode == 3 and tour.appels() == []
    assert f"V1-ARRETEE n'est pas un fichier ordinaire, lu comme absent : {marqueur}" in r.stderr


# --- le tour -------------------------------------------------------------------------------------------------------------

def test_v1a_le_vendredi_a_12h05_le_tour_lance_ses_etapes_sans_sonder_la_v1(tour: Tour) -> None:
    arreter_v1(tour.racine)
    tour.regle(SONDE_V1, 0)  # la sonde répondrait « un épisode » et finirait le tour
    r = tour.lancer(RECO_HORAIRE_MAINTENANT=VENDREDI_12H05)
    assert (r.returncode, tour.alertes()) == (0, [])
    assert tour.lancements()[:3] == [CONSOLIDER, A_BORD_CLICS, DETECTER]
    assert SONDE_V1 not in tour.appels()


def test_v1a_une_ligne_de_la_v1_revenue_arrete_le_tour_et_la_cite(tour: Tour) -> None:
    arreter_v1(tour.racine)
    crontab(tour, CRONTAB_V1.splitlines()[2] + "\n")
    r = tour.lancer()
    assert r.returncode == 3 and tour.appels() == []
    assert tour.alertes() == ["crontab de la V1 : ligne inattendue : 5 */2 * * * cd /x/docker/reco/ && /x/docker/reco/deploy/venus/tick.sh"]


def test_v1a_le_marqueur_retire_les_refus_reviennent(tour: Tour) -> None:
    arreter_v1(tour.racine)
    assert tour.lancer().returncode == 0
    (tour.racine / "V1-ARRETEE").unlink()
    r = tour.lancer()
    assert r.returncode == 3 and tour.appels() == []


def test_v1a_un_marqueur_pose_pendant_le_tour_ne_change_que_le_suivant(tour: Tour) -> None:
    crontab(tour, CRONTAB_V1)
    tour.regle(CONSOLIDER, 0, ecrit={"V1-ARRETEE": ""})
    assert tour.lancer().returncode == 0
    assert tour.lancements()[:5] == [SONDE_V1, CONSOLIDER, A_BORD_CLICS, SONDE_V1, DETECTER]
    assert tour.lancer().returncode == 3  # le tour suivant prend le marqueur : les lignes de la V1 sont de trop


def test_v1a_le_verrou_de_la_v1_absent_est_recree_et_le_tour_continue(tour: Tour) -> None:
    arreter_v1(tour.racine)
    (tour.d / "verrou-v1").unlink()
    r = tour.lancer()
    assert (r.returncode, tour.alertes()) == (0, [])
    assert (tour.d / "verrou-v1").is_file() and CONSOLIDER in tour.lancements()


@pytest.mark.parametrize("marqueur", [True, False])
def test_v1a_le_verrou_de_la_v1_present_n_est_rajeuni_que_la_v1_arretee(tour: Tour, marqueur: bool) -> None:
    verrou = tour.d / "verrou-v1"
    os.utime(verrou, (1_000_000_000, 1_000_000_000))  # 2001 : `/tmp` est vidé des fichiers de plus de 10 jours
    if marqueur:
        arreter_v1(tour.racine)
    else:
        crontab(tour, CRONTAB_V1)
    assert tour.lancer().returncode == 0
    assert (verrou.stat().st_mtime > 1_000_000_000) is marqueur


def test_v1a_sans_marqueur_le_verrou_de_la_v1_absent_n_est_pas_recree(tour: Tour) -> None:
    crontab(tour, CRONTAB_V1)
    (tour.d / "verrou-v1").unlink()
    r = tour.lancer()
    assert r.returncode == 3 and tour.appels() == []
    assert not (tour.d / "verrou-v1").exists()
    assert len(tour.alertes()) == 1 and "verrou de la V1" in tour.alertes()[0]


def test_v1a_un_verrou_de_la_v1_en_dossier_arrete_toujours_le_tour(tour: Tour) -> None:
    arreter_v1(tour.racine)
    (tour.d / "verrou-v1").unlink()
    (tour.d / "verrou-v1").mkdir()
    r = tour.lancer()
    assert r.returncode == 3 and tour.appels() == []
    assert len(tour.alertes()) == 1 and "verrou de la V1" in tour.alertes()[0]


def test_v1a_apres_une_etape_coupee_le_tour_suivant_la_passe_alerte_et_joue_les_autres(tour: Tour) -> None:
    arreter_v1(tour.racine)
    (tour.d / "bin/date").write_text(FAUSSE_DATE, encoding="utf-8", newline="\n")
    (tour.d / "bin/date").chmod(0o755)
    tour.base.update({"FAUX_HORLOGE": str(tour.d / "horloge"), "FAUX_PAS": "3450"})  # 6 900 s notées : la borne sans la V1
    coupee = ("consolider coupée par sa borne (code 124) : sa durée compte dans sa marge, elle repart quand sa marge tient "
              "avant l'échéance de 2 h")
    bloquee = ("consolider ne tient plus avant l'échéance de 2 h : marge de 125 min, 120 ou plus : passée ce tour-ci, "
               "sa plus longue durée est oubliée")
    assert couper(tour) == 5
    assert tour.alertes() == [coupee]
    assert tour.lancer(FAUX_PAS="0").returncode == 0
    assert "consolider T8 ne tient pas avant l'échéance de 2 h : consolider (marge 125 min, échéance à 14:45)" in tour.decisions()
    assert tour.lancements()[:2] == [A_BORD_CLICS, DETECTER]
    assert tour.alertes() == [coupee, bloquee]
    assert tour.lancer(FAUX_PAS="0").returncode == 0
    assert tour.lancements()[0] == CONSOLIDER


# --- les commandes à la main ---------------------------------------------------------------------------------------------

def outil(tour: Tour, **plus: str):
    return tour.lancer("extraire", script=HOTE / "outil-v2.sh", **plus)


def test_v1a_outil_v2_dans_une_ancienne_fenetre_lance_sans_sonde_et_recree_le_verrou(tour: Tour) -> None:
    arreter_v1(tour.racine)
    (tour.d / "verrou-v1").unlink()
    tour.regle(SONDE_V1, 0)
    r = outil(tour, RECO_HORAIRE_MAINTENANT=VENDREDI_12H05)
    assert (r.returncode, tour.appels()) == (0, [STOP, EXTRAIRE, START]), r.stderr
    assert (tour.d / "verrou-v1").is_file()


def test_v1a_outil_v2_trouve_le_verrou_dans_le_env_comme_compose(tour: Tour) -> None:
    arreter_v1(tour.racine)
    (tour.d / "verrou-v1").unlink()
    (tour.racine / ".env").write_text(f"RECO_V2_VERROU_V1={tour.base.pop('RECO_V2_VERROU_V1')}\n", encoding="utf-8", newline="\n")
    assert outil(tour).returncode == 0
    assert (tour.d / "verrou-v1").is_file()


def test_v1a_outil_v2_refuse_un_verrou_de_la_v1_en_dossier(tour: Tour) -> None:
    arreter_v1(tour.racine)
    (tour.d / "verrou-v1").unlink()
    (tour.d / "verrou-v1").mkdir()
    r = outil(tour)
    assert (r.returncode, tour.appels()) == (3, [])
    assert "outil-v2 : refus, le verrou de la V1 est absent ou n'est pas un fichier ordinaire" in r.stderr


def test_v1a_outil_v2_sans_marqueur_ne_touche_pas_au_verrou(tour: Tour) -> None:
    crontab(tour, CRONTAB_V1)
    (tour.d / "verrou-v1").unlink()
    assert outil(tour).returncode == 0
    assert not (tour.d / "verrou-v1").exists() and SONDE_V1 in tour.appels()


def test_v1a_reconcilier_v2_dans_une_ancienne_fenetre_lance_et_recree_le_verrou(tour: Tour) -> None:
    arreter_v1(tour.racine)
    (tour.d / "verrou-v1").unlink()
    r = tour.lancer(script=HOTE / "reconcilier-v2.sh", RECO_HORAIRE_MAINTENANT=VENDREDI_12H05, FAUX_HEAD="bbb")
    assert (r.returncode, tour.appels()) == (0, [STOP, RECONCILIER, START]), r.stderr
    assert (tour.d / "verrou-v1").is_file()


def test_v1a_deployer_v2_dans_une_ancienne_fenetre_deploie(tmp_path: Path) -> None:
    depot: Depot = nouveau_depot(tmp_path)
    depot.base["RECO_HORAIRE_MAINTENANT"] = MIDI
    arreter_v1(depot.racine)
    r = depot.lancer(depot.commit_a, RECO_HORAIRE_MAINTENANT=VENDREDI_12H05)
    assert r.returncode == 0, r.stderr
    assert any(a.startswith("compose up -d") for a in depot.appels())
