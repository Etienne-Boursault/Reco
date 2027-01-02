"""BORD-6 : l'étape des sorties TMDB de `deploy/venus-v2/bord-v2.sh` (BV-4b-2, T2 ; Q-B4a-3, option A, 7/12/2026).

Après l'envoi, sous le même verrou, le script lance `docker compose run --rm -T bord python sorties_tmdb.py --source un-bon-moment` sous
`lancer_etape`, avec sa propre borne (`RECO_BORD_SORTIES_BORNE`, 270 s par défaut) : elle ne mange rien des 300 s de l'envoi. Le code de
sortie du script reste celui de l'envoi ; l'étape des sorties n'a qu'une alerte à elle, `bord-sorties`, et ne compte jamais dans
`attente.json` (le compte d'échecs est celui de l'envoi). Le banc est celui de `test_atelier_bord.py` (Linux). Attendus en dur (F6).
"""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_tour_banc import Tour, nouveau_tour, verrou_tenu
from test_atelier_bord import BORD, COMMANDE, RAPPEL, SORTIES, attente, bord


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def test_bord6_l_envoi_part_d_abord_puis_les_sorties_et_le_code_est_celui_de_l_envoi(tour: Tour) -> None:
    tour.regle(COMMANDE, 4)
    tour.regle(SORTIES, 0)
    r = bord(tour)
    assert r.returncode == 4
    assert tour.lancements() == [COMMANDE, SORTIES, RAPPEL]


def test_bord6_des_sorties_en_echec_alertent_une_fois_sans_changer_le_code_ni_le_compte_de_l_envoi(tour: Tour) -> None:
    tour.regle(SORTIES, 1)
    r = bord(tour)
    assert r.returncode == 0 and "l'étape des sorties rend 1" in r.stderr
    assert len(tour.alertes()) == 1 and "sorties TMDB" in tour.alertes()[0] and "code 1" in tour.alertes()[0]
    assert "bord" not in attente(tour)  # ni `bord-echecs` ni compte : ce n'est pas l'envoi
    bord(tour)
    assert len(tour.alertes()) == 1  # une fois par motif


def test_bord6_un_plantage_du_module_alerte_en_le_disant_sans_accuser_tmdb(tour: Tour) -> None:
    """Revue de BV-4b-2, tour 2, constat 6 : le module rend 4 quand une exception imprévue l'arrête ; l'alerte dit « plantage du module »
    (voir le journal), et non « TMDB en panne » : TMDB n'y est pour rien."""
    tour.regle(SORTIES, 4)
    r = bord(tour)
    assert r.returncode == 0 and "l'étape des sorties rend 4" in r.stderr
    (alerte,) = tour.alertes()
    assert "plantage du module" in alerte and "voir le journal" in alerte
    assert "TMDB en panne" not in alerte
    bord(tour)
    assert len(tour.alertes()) == 1  # une fois par motif


def test_bord6_un_passage_des_sorties_reussi_leve_l_alerte_qui_repart_a_l_echec_suivant(tour: Tour) -> None:
    tour.regle(SORTIES, 1)
    bord(tour)
    tour.regle(SORTIES, 0)
    bord(tour)
    tour.regle(SORTIES, 1)
    bord(tour)
    assert len(tour.alertes()) == 2


def test_bord6_sans_cle_tmdb_le_journal_le_dit_sans_alerte(tour: Tour) -> None:
    tour.regle(SORTIES, 3)
    r = bord(tour)
    assert r.returncode == 0 and "clé TMDB_API_KEY absente" in r.stderr
    assert tour.alertes() == []


def test_bord6_la_borne_coupe_les_sorties_sans_toucher_au_code_de_l_envoi(tour: Tour) -> None:
    tour.regle(SORTIES, 0, dort=30)
    r = bord(tour, RECO_BORD_SORTIES_BORNE="1")
    assert r.returncode == 0 and "l'étape des sorties rend 124" in r.stderr
    assert [a for a in tour.appels() if a.startswith("stop reco-v2-etape-")] != []  # `lancer_etape` arrête le conteneur
    assert len(tour.alertes()) == 1 and "code 124" in tour.alertes()[0]


def test_bord6_une_borne_illisible_des_sorties_alerte_sans_les_lancer_et_l_envoi_part(tour: Tour) -> None:
    r = bord(tour, RECO_BORD_SORTIES_BORNE="deux-cent-soixante-dix")
    assert r.returncode == 0
    assert tour.lancements() == [COMMANDE, RAPPEL]
    assert len(tour.alertes()) == 1 and "code 70" in tour.alertes()[0]


def test_bord6_un_envoi_refuse_ne_prive_pas_les_sorties_de_leur_passage(tour: Tour) -> None:
    tour.regle(COMMANDE, 2)
    r = bord(tour)
    assert r.returncode == 2
    assert tour.lancements() == [COMMANDE, SORTIES, RAPPEL]


def test_bord6_un_envoi_deja_en_cours_ne_lance_pas_les_sorties(tour: Tour) -> None:
    with verrou_tenu(tour.racine / "verrous/bord.lock"):
        r = bord(tour)
    assert r.returncode == 75 and tour.lancements() == []


def test_bord6_la_borne_des_sorties_est_posee_puis_videe_et_la_cle_ne_passe_pas_par_le_script() -> None:
    # R-11 : la forme « poser, lancer, vider », comme pour l'envoi (sinon, sous dash, la borne de l'envoi resterait posée).
    texte = BORD.read_text(encoding="utf-8")
    assert ("ETAPE_BORNE=${RECO_BORD_SORTIES_BORNE:-270}; ETAPE_SUFFIXE=sorties; lancer_etape bord python sorties_tmdb.py --source un-bon-moment; rcs=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=\n") in texte
    assert "TMDB_API_KEY=" not in texte  # le script ne pose ni ne lit la clé : elle vient de env/bord.env

