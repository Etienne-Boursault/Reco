"""OUT-5 : `outil-v2.sh --outil <fichier>.py [arguments…]`, un outil de `tools/` lancé par le chemin que la règle d'usage et le refus de la
garde désignent (PR-ATELIER, revue 1 de la partie C, T1-7 ; AT-Q2 A, GAR-8 ; OUT-1 à OUT-4). Avant la correction, `outil-v2.sh` ne lançait
que les étapes de `traiter_nouveaux_episodes.py` : un outil comme `apply_verdicts.py`, refusé par la garde hors d'un tour, n'avait aucun
chemin permis. Le banc du tour joue le script (`atelier_tour_banc.py`). Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest

from atelier_tour_banc import SONDE_V1, START, STOP, Tour, l2_tenu, nouveau_tour
from test_atelier_commun import CRONTAB_V1
from test_atelier_outil import VENDREDI_11H05, outil

APPLIQUER = "etape python apply_verdicts.py --source un-bon-moment"


@pytest.fixture
def tour(tmp_path):
    return nouveau_tour(tmp_path)


def test_out5_un_outil_de_tools_passe_les_gardes_la_sonde_de_la_v1_et_la_relecture_arretee(tour: Tour) -> None:
    r = outil(tour, "--outil", "apply_verdicts.py", "--source", "un-bon-moment")
    assert r.returncode == 0
    assert tour.appels() == [SONDE_V1, STOP, APPLIQUER, START]


APPRENDRE = "voix python voix_apprendre.py --saison 1"  # le premier mot est le service : `voix`, non `etape` (PR-VOIX, C2)


def test_out5_service_voix_lance_l_outil_dans_le_service_voix_avec_les_memes_gardes(tour: Tour) -> None:
    """PR-VOIX, C2 : `voix_apprendre.py` n'a pas besoin du réseau et tourne dans l'image de la voix ; sonde de la V1, relecture arrêtée, durée notée."""
    r = outil(tour, "--service", "voix", "--outil", "voix_apprendre.py", "--saison", "1")
    assert r.returncode == 0
    assert tour.appels() == [SONDE_V1, STOP, APPRENDRE, START]
    assert list(tour.etat("durees.json")) == ["voix_apprendre.py"]


def test_out5_service_voix_dans_une_fenetre_de_la_v1_ou_sous_un_tour_refuse_sans_aucun_appel(tour: Tour) -> None:
    r = outil(tour, "--service", "voix", "--outil", "voix_apprendre.py", RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.returncode == 3 and "fenêtre de la V1" in r.stderr and tour.appels() == []
    with l2_tenu(tour):
        r = outil(tour, "--service", "voix", "--outil", "voix_apprendre.py")
    assert r.returncode == 75 and "un tour tourne" in r.stderr and tour.appels() == []


@pytest.mark.parametrize("args", [
    ("--service",), ("--service", "voix"), ("--service", "etape", "--outil", "x.py"), ("--service", "base", "--outil", "x.py"),
    ("--service", "voix", "detecter"), ("--service", "voix", "--outil"), ("--service", "voix", "--outil", "../x.py"),
], ids=["sans-service", "sans-outil", "etape", "autre-service", "une-etape", "sans-nom", "remonte"])
def test_out5_service_voix_seul_service_permis_et_toujours_avec_un_nom_d_outil_valide(tour: Tour, args: tuple[str, ...]) -> None:
    r = outil(tour, *args)
    assert r.returncode == 2 and "outil-v2.sh [--service voix] --outil <fichier>.py [arguments…]" in r.stderr
    assert tour.appels() == []


def test_out5_service_voix_refuse_aussi_un_outil_de_publication(tour: Tour) -> None:
    r = outil(tour, "--service", "voix", "--outil", "review_publier.py")
    assert r.returncode == 2 and "n'est pas lancé à la main" in r.stderr and tour.appels() == []


def test_out5_le_code_de_l_outil_est_rendu_et_la_relecture_relancee(tour: Tour) -> None:
    tour.regle(APPLIQUER, 1)
    r = outil(tour, "--outil", "apply_verdicts.py", "--source", "un-bon-moment")
    assert r.returncode == 1
    assert tour.appels() == [SONDE_V1, STOP, APPLIQUER, START]


def test_out5_dans_une_fenetre_de_la_v1_refus_sans_aucun_appel(tour: Tour) -> None:
    r = outil(tour, "--outil", "apply_verdicts.py", RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.returncode == 3 and "fenêtre de la V1" in r.stderr and tour.appels() == []


@pytest.mark.parametrize("heure, attendu", [("2026-11-25T11:49:00+01:00", 0), ("2026-11-25T11:50:00+01:00", 3)], ids=["16-min", "15-min"])
def test_out5_un_outil_a_le_plancher_de_5_min_plus_10_des_commandes_inconnues(tour: Tour, heure: str, attendu: int) -> None:
    r = outil(tour, "--outil", "apply_verdicts.py", RECO_HORAIRE_MAINTENANT=heure)
    assert r.returncode == attendu
    assert (attendu == 0) == (STOP in tour.appels())
    if attendu:
        assert "trop près de la V1 : apply_verdicts.py (marge 15 min" in r.stderr


def test_out5_un_tour_qui_tourne_refuse_75(tour: Tour) -> None:
    with l2_tenu(tour):
        r = outil(tour, "--outil", "apply_verdicts.py")
    assert r.returncode == 75 and "un tour tourne" in r.stderr and tour.appels() == []


def test_out5_la_v1_a_un_episode_a_transcrire_refus_apres_la_seule_sonde(tour: Tour) -> None:
    tour.regle(SONDE_V1, 0)
    r = outil(tour, "--outil", "apply_verdicts.py")
    assert r.returncode == 3 and tour.appels() == [SONDE_V1]


def test_out5_un_outil_dont_le_nom_commence_par_a_tiret_n_est_pas_pris_pour_une_sonde(tour: Tour) -> None:
    outil(tour, "--outil", "a-verifier.py")
    assert tour.appels()[0] == SONDE_V1


def test_out5_la_duree_d_un_outil_reussi_est_notee_sous_son_nom(tour: Tour) -> None:
    outil(tour, "--outil", "apply_verdicts.py")
    assert list(tour.etat("durees.json")) == ["apply_verdicts.py"]


@pytest.mark.parametrize("args", [
    ("--outil",), ("--outil", "../x.py"), ("--outil", "sous/x.py"), ("--outil", "x.sh"), ("--outil", "-x.py"), ("--outil", ".x.py"),
    ("--outil", "a b.py"), ("--outil", "x;y.py"), ("--outil", "x$(id).py"), ("--outil", ""), ("--outil", "x..py"),
], ids=["sans-nom", "remonte", "chemin", "pas-python", "option", "cache", "espace", "point-virgule", "substitution", "vide", "deux-points"])
def test_out5_un_nom_qui_n_est_pas_un_nom_de_fichier_python_dit_l_usage_et_ne_lance_rien(tour: Tour, args: tuple[str, ...]) -> None:
    r = outil(tour, *args)
    assert r.returncode == 2 and "--outil <fichier>.py [arguments…]" in r.stderr
    assert tour.appels() == []


def test_t23_une_crontab_de_la_v1_changee_refuse_3_sans_aucun_appel(tour: Tour) -> None:
    (tour.d / "crontab").write_text(CRONTAB_V1.replace("5 */2 * * *", "35 */2 * * *"), encoding="utf-8", newline="\n")
    for args in (("detecter",), ("--outil", "apply_verdicts.py")):
        r = outil(tour, *args)
        assert r.returncode == 3 and "la crontab de la V1 n'est plus celle que l'horaire connaît" in r.stderr
    assert tour.appels() == []


# T2-7 (revue 2) : la règle porte sur le nom (« publi », « comment »), pas sur une liste de préfixes ; la liste est celle du dossier.
DE_PUBLICATION = sorted(p.name for p in (Path(__file__).resolve().parents[1] / "tools").glob("*.py") if re.search(r"publi|comment", p.name))


def test_t27_le_dossier_tools_a_bien_des_outils_de_publication_et_de_commentaire() -> None:
    assert {"review_publier.py", "client_publieur.py", "importer_publication.py", "rattrapage_commentaires_youtube.py"} <= set(DE_PUBLICATION)


@pytest.mark.parametrize("nom", DE_PUBLICATION)
def test_t27_chaque_outil_de_publication_ou_de_commentaire_de_tools_est_refuse(tour: Tour, nom: str) -> None:
    r = outil(tour, "--outil", nom)
    assert r.returncode == 2 and "n'est pas lancé à la main" in r.stderr and tour.appels() == []


@pytest.mark.parametrize("nom", ["publier_episode.py", "commentaire_youtube.py", "rattrapage_commentaires_youtube.py", "commenter.py"])
def test_out5_les_outils_de_publication_et_de_commentaire_sont_refuses_comme_publier(tour: Tour, nom: str) -> None:
    r = outil(tour, "--outil", nom)
    assert r.returncode == 2 and "n'est pas lancé à la main" in r.stderr and tour.appels() == []
