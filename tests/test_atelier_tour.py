"""TOUR-1 à TOUR-9, TOUR-14, TOUR-18 (ping), TOUR-20 et TOUR-24 : le tour de la V2, `deploy/venus-v2/tour-v2.sh` joué en entier
(PR-ATELIER, plan du 25/11/2026, tranche C1b ; table T-TOUR, § 3.2 ; ATELIER-D6, D7, D15 ; N-4, N-5). Les phases 1 et 2, la
marge, les codes des sondes et des étapes, l'étape coupée. La relecture, la liste des étapes, le journal, les attentes et N-2 :
`test_atelier_tour_etapes.py`. Le banc et ses réglages par défaut : `atelier_tour_banc.py`. Attendus en dur (F6).
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

from atelier_tour_banc import (
    A_BORD_CLICS,
    A_EXTRAIRE,
    A_FINALISER,
    A_LIENS,
    A_LIRE,
    A_RAPPROCHER,
    A_SORTIES,
    A_TRANSCRIRE,
    A_VOIX,
    CONSOLIDER,
    DETECTER,
    EXTRAIRE,
    FINALISER,
    GRAPHIES,
    LIRE,
    PREPARER,
    RAPPROCHER,
    RECUPERER,
    SONDE_V1,
    START,
    TOUR,
    TRANSCRIRE,
    TROIS_H_40,
    VEILLER,
    VERSER,
    Tour,
    l2_tenu,
    nouveau_tour,
)
from test_atelier_commun import DELAI, q

RACINE_DEPOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


# --- TOUR-1 à TOUR-3 : la phase 1, avant toute prise de verrou et tout `docker` (T0 à T3) --------------------------

def test_tour1_la_crontab_de_la_v1_changee_arrete_le_tour_avec_une_alerte_et_sans_docker(tour: Tour) -> None:
    (tour.d / "crontab").write_text("5 */3 * * * cd /x/docker/reco/ && /x/docker/reco/deploy/venus/tick.sh\n", encoding="utf-8", newline="\n")
    r = tour.lancer()
    assert r.returncode == 3
    assert len(tour.alertes()) == 1 and "crontab de la V1" in tour.alertes()[0] and "5 */3 * * *" in tour.alertes()[0]
    assert tour.appels() == []


def test_tour1_le_controle_de_la_crontab_joue_avant_la_prise_de_l2(tour: Tour) -> None:
    (tour.d / "crontab").write_text("", encoding="utf-8")
    with l2_tenu(tour):
        r = tour.lancer()
    assert r.returncode == 3 and len(tour.alertes()) == 1


def test_tour1_une_crontab_illisible_arrete_le_tour_et_ne_vaut_pas_une_crontab_vide(tour: Tour) -> None:
    r = tour.lancer(FAUX_crontab="1")
    assert r.returncode == 3 and tour.appels() == []
    assert len(tour.alertes()) == 1 and tour.alertes()[0].startswith("crontab de la V1 illisible : ")
    assert "crontab -l en échec (code 1)" in tour.alertes()[0]


def test_tour1_une_alerte_n_est_envoyee_qu_une_fois_et_repart_quand_le_motif_a_cesse(tour: Tour) -> None:
    mauvaise = "5 */3 * * * cd /x/docker/reco/ && /x/docker/reco/deploy/venus/tick.sh\n"
    bonne = (tour.d / "crontab").read_text(encoding="utf-8")
    for texte in (mauvaise, mauvaise, bonne, mauvaise):
        (tour.d / "crontab").write_text(texte, encoding="utf-8", newline="\n")
        tour.lancer()
    assert len(tour.alertes()) == 2


@pytest.mark.parametrize("fabrique", ["mkdir {f}", "true"], ids=["dossier", "absent"])
def test_tour2_un_verrou_de_la_v1_qui_n_est_pas_un_fichier_arrete_le_tour_sans_docker(tour: Tour, fabrique: str) -> None:
    verrou = tour.d / "verrou-v1"
    verrou.unlink()
    subprocess.run(["sh", "-c", fabrique.format(f=q(str(verrou)))], check=True)
    r = tour.lancer()
    assert r.returncode == 3 and tour.appels() == []
    assert len(tour.alertes()) == 1 and "verrou de la V1" in tour.alertes()[0]


def test_tour3_le_vendredi_a_11h05_rien_ne_se_lance_et_le_jeudi_a_la_meme_heure_si(tour: Tour) -> None:
    r = tour.lancer(RECO_HORAIRE_MAINTENANT="2026-11-27T11:05:00+01:00")
    assert (r.returncode, tour.appels(), tour.alertes()) == (0, [], [])
    assert tour.decisions() == ["tour T2 dans une fenêtre de la V1 : rien"]
    r = tour.lancer(RECO_HORAIRE_MAINTENANT="2026-11-26T11:05:00+01:00")
    assert r.returncode == 0 and tour.lancements()[:2] == [SONDE_V1, CONSOLIDER]


def test_tour3_une_heure_illisible_arrete_le_tour_avec_une_alerte_sans_docker(tour: Tour) -> None:
    r = tour.lancer(RECO_HORAIRE_MAINTENANT="pas une heure")
    assert r.returncode == 3 and tour.appels() == []
    assert len(tour.alertes()) == 1 and "heure illisible" in tour.alertes()[0]


def test_tour3_un_tour_deja_en_cours_rend_0_sans_alerte_ni_docker_et_ecrit_une_ligne_au_journal(tour: Tour) -> None:
    with l2_tenu(tour):
        r = tour.lancer()
    assert (r.returncode, tour.appels(), tour.alertes()) == (0, [], [])
    assert tour.decisions() == ["tour T3 un tour ou une commande tient L2 : rien"]  # T1-16 : comme T2, une ligne par décision


def test_tour3_un_verrou_du_tour_qui_ne_s_ouvre_pas_alerte_et_rend_3_sans_docker(tour: Tour) -> None:
    (tour.racine / "verrous/tour.lock").mkdir()  # un dossier à la place du fichier
    r = tour.lancer()
    assert (r.returncode, tour.appels()) == (3, [])
    assert tour.alertes() == [f"verrou du tour impossible à ouvrir : {tour.racine}/verrous/tour.lock"]


def test_tour3_un_flock_en_erreur_alerte_avec_son_code_et_rend_3_sans_docker(tour: Tour) -> None:
    (tour.d / "bin/flock").write_text("#!/bin/sh\nexit 1\n", encoding="utf-8", newline="\n")
    (tour.d / "bin/flock").chmod(0o755)
    r = tour.lancer()
    assert (r.returncode, tour.appels()) == (3, [])
    assert tour.alertes() == ["flock du tour en erreur (code 1)"]


# --- TOUR-4 : `consolider` en échec (T14, T15) ---------------------------------------------------------------------

def test_tour4_consolider_en_echec_alerte_arrete_le_tour_et_relance_la_relecture(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 1)
    r = tour.lancer()
    assert r.returncode == 5
    assert tour.alertes() == ["consolider en échec (code 1)"]
    assert tour.appels() == ["compose ps --status running -q review", SONDE_V1, "compose stop review", CONSOLIDER, START]
    assert tour.decisions() == ["consolider T14 en échec (code 1) : fin du tour"]


# --- TOUR-5 : la marge, étape par étape (T5, T8 ; remarque 1, N-5) -------------------------------------------------

def test_tour5_a_3h40_seule_l_etape_refusee_par_la_marge_saute(tour: Tour) -> None:
    r = tour.lancer(RECO_HORAIRE_MAINTENANT=TROIS_H_40)
    assert r.returncode == 0
    assert tour.lancements() == [
        SONDE_V1, CONSOLIDER, A_BORD_CLICS, SONDE_V1, DETECTER,  # la sonde de `bord-clics` rend 1 : l'étape est passée sans arrêter la relecture (constat 2)
        A_TRANSCRIRE,
        A_EXTRAIRE, A_LIENS, A_FINALISER,  # leurs sondes jouent (T5), puis la marge les refuse (T8)
        SONDE_V1, PREPARER, SONDE_V1, VERSER, SONDE_V1, VEILLER,
        A_LIRE, SONDE_V1, LIRE, A_RAPPROCHER, SONDE_V1, RAPPROCHER, A_SORTIES, A_VOIX, SONDE_V1, GRAPHIES]  # B4 : l'écran, R4b-T4 : la sonde de `sorties` (rien), PR-VOIX C2 : celle de `voix` (rien), puis R6 : les graphies ; leur marge tient dans les 25 min
    assert [d for d in tour.decisions() if " T8 " in d] == [
        "transcrire T8 trop près de la V1 : transcrire (marge 50 min, prochain tour de la V1 à 04:05)",
        "extraire T8 trop près de la V1 : extraire (marge 30 min, prochain tour de la V1 à 04:05)",
        "chercher-liens T8 trop près de la V1 : chercher-liens (marge 25 min, prochain tour de la V1 à 04:05)",
        "finaliser T8 trop près de la V1 : finaliser (marge 25 min, prochain tour de la V1 à 04:05)"]


def test_tour5b_sans_travail_a_transcrire_la_condition_passe_avant_la_marge(tour: Tour) -> None:
    tour.regle(A_TRANSCRIRE, 1, sorties=("0 épisode(s) à transcrire.",))
    tour.lancer(RECO_HORAIRE_MAINTENANT=TROIS_H_40)
    assert [d for d in tour.decisions() if d.startswith("transcrire ")] == ["transcrire T5 rien à faire"]
    assert TRANSCRIRE not in tour.lancements()


# --- TOUR-6 à TOUR-8 : les codes des sondes et des étapes (T6 à T14) -----------------------------------------------

@pytest.mark.parametrize("commande", [A_EXTRAIRE, EXTRAIRE], ids=["sonde", "etape"])
def test_tour6_un_75_finit_le_tour_en_silence_sans_rien_lancer_apres(tour: Tour, commande: str) -> None:
    tour.regle(commande, 75)
    r = tour.lancer()
    assert (r.returncode, tour.alertes()) == (0, [])
    assert tour.lancements()[-1] == commande
    assert not any(a in tour.lancements() for a in (A_LIENS, FINALISER, PREPARER))


def test_tour7_si_la_v1_a_un_episode_a_transcrire_aucune_etape_n_est_lancee(tour: Tour) -> None:
    tour.regle(SONDE_V1, 0)
    r = tour.lancer()
    assert (r.returncode, tour.alertes()) == (0, [])
    assert tour.appels() == ["compose ps --status running -q review", SONDE_V1]
    assert tour.decisions() == ["consolider T9 la V1 a un épisode à transcrire : fin du tour"]


def test_tour8_une_sonde_qui_rend_2_alerte_et_l_etape_n_est_pas_lancee(tour: Tour) -> None:
    tour.regle(A_EXTRAIRE, 2)
    r = tour.lancer()
    assert r.returncode == 5
    assert tour.alertes() == ["sonde en panne : extraire (code 2)"]
    assert EXTRAIRE not in tour.lancements() and A_LIENS not in tour.lancements()


@pytest.mark.parametrize("code", [3, 125, 137])
def test_tour8b_les_autres_codes_d_une_sonde_sont_aussi_une_panne(tour: Tour, code: int) -> None:
    tour.regle(A_EXTRAIRE, code)
    r = tour.lancer()
    assert r.returncode == 5
    assert tour.alertes() == [f"sonde en panne : extraire (code {code})"]
    assert EXTRAIRE not in tour.lancements()


def test_tour8c_la_sonde_de_la_v1_a_2_est_une_panne_et_a_75_un_silence(tour: Tour) -> None:
    tour.regle(SONDE_V1, 75)
    assert (tour.lancer().returncode, tour.alertes(), tour.lancements()) == (0, [], [SONDE_V1])
    tour.regle(SONDE_V1, 2)
    r = tour.lancer()
    assert r.returncode == 5 and tour.alertes() == ["sonde de la V1 en panne (code 2)"]
    assert tour.lancements() == [SONDE_V1]


# --- TOUR-9 : l'étape lourde (T16) -----------------------------------------------------------------------------------

def test_tour9_apres_une_transcription_reussie_le_tour_finit_et_l_appel_porte_une(tour: Tour) -> None:
    tour.regle(A_TRANSCRIRE, 0, sorties=("2 épisode(s) à transcrire.", "1 épisode(s) à transcrire."))
    r = tour.lancer()
    assert r.returncode == 0
    assert tour.lancements()[-3:] == [SONDE_V1, TRANSCRIRE, A_TRANSCRIRE]
    assert A_EXTRAIRE not in tour.lancements()
    assert tour.decisions()[-2:] == ["transcrire T17 fait", "transcrire T16 un épisode de moins : fin du tour"]


# --- TOUR-14 : le texte du tour ---------------------------------------------------------------------------------

def test_tour14_le_texte_du_tour_ne_dit_pas_que_chercher_liens_n_ecrit_que_les_liens_nouveaux() -> None:
    texte = TOUR.read_text(encoding="utf-8")
    assert "n'écrit que les liens nouveaux" not in texte and "n’écrit que les liens nouveaux" not in texte


# --- TOUR-20 : le blocage de récupération, la même table que `blocagePresent` (F2) -----------------------------------

CAS_BLOCAGE = json.loads((RACINE_DEPOT / "tests/fixtures/publieur/blocage-recuperation-cas.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("cas", CAS_BLOCAGE, ids=[c["cas"] for c in CAS_BLOCAGE])
def test_tour20_le_shell_voit_le_blocage_comme_blocage_present(tour: Tour, cas: dict) -> None:
    for entree in cas["entrees"]:
        cible = tour.racine / "publication" / entree["nom"]
        if entree["genre"] == "dossier":
            cible.mkdir()
        elif entree["genre"] == "lien-casse":
            cible.symlink_to(tour.d / "n-existe-pas")
        else:
            cible.write_text("", encoding="utf-8")
    tour.lancer()
    assert (RECUPERER in tour.lancements()) is cas["present"]


# --- TOUR-24 : une étape bloquée (N-4) -----------------------------------------------------------------------------

def test_tour24_une_etape_qui_depasse_sa_borne_est_coupee_son_conteneur_arrete_et_le_tour_finit(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 0, dort=30)
    r = tour.lancer(FAUX_BORNE="1")
    assert r.returncode == 5
    assert tour.alertes() == ["consolider coupée par sa borne (code 124) : sa durée compte dans sa marge, elle repart quand sa marge tient avant la V1"]
    appels = tour.appels()
    assert re.fullmatch(r"stop reco-v2-etape-\d+", appels[appels.index(CONSOLIDER) + 1]) and appels[-1] == START
    assert tour.lancements() == [SONDE_V1, CONSOLIDER]
    assert subprocess.run(["flock", "-n", str(tour.racine / "verrous/tour.lock"), "true"], check=False).returncode == 0


# --- TOUR-18 (la fin du tour) : le ping de surveillance ; les variables ---------------------------------------------

def test_tour18_le_ping_de_surveillance_part_en_fin_de_tour_si_il_est_configure_et_jamais_avant(tour: Tour) -> None:
    ping = "-fsS -m 10 -o /dev/null -K -"
    tour.lancer()
    assert tour.journal("curl") == []
    tour.regle(CONSOLIDER, 1)
    tour.lancer(RECO_V2_PING="http://ping.test/jeton-secret")  # un tour en échec n'est pas pingué
    assert ping not in tour.journal("curl") and len(tour.alertes()) == 1
    tour.regles.pop(CONSOLIDER)
    assert tour.lancer(RECO_V2_PING="http://ping.test/jeton-secret").returncode == 0
    assert tour.journal("curl")[1:] == [ping]
    assert (tour.d / "curl.entree").read_text(encoding="utf-8") == 'url = "http://ping.test/jeton-secret"\n'
    assert "jeton-secret" not in " ".join(tour.journal("curl"))


def test_tour18_un_ping_en_echec_se_dit_au_journal_sans_changer_le_code_du_tour(tour: Tour) -> None:
    r = tour.lancer(RECO_V2_PING="http://ping.test/x", FAUX_curl="22")
    assert r.returncode == 0
    assert "ping de surveillance en échec" in (tour.racine / "journaux/tour.log").read_text(encoding="utf-8")


@pytest.mark.parametrize("variable", ["RECO_V2_RACINE", "RECO_V2_VERROU_V1", "RECO_V2_CLONE_V1", "RECO_V2_ENV_SALON"])
def test_tour_une_variable_manquante_arrete_le_script_en_la_nommant(tour: Tour, variable: str) -> None:
    env = tour.env()
    del env[variable]
    r = subprocess.run(["sh", str(TOUR)], env=env, capture_output=True, text=True, timeout=DELAI, check=False)
    assert r.returncode != 0 and variable in r.stderr and tour.appels() == []
