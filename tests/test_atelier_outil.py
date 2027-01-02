"""OUT-1 à OUT-4, PUB-H1 et PUB-H3 : les outils lancés à la main et le lanceur du publieur sur l'hôte, `deploy/venus-v2/outil-v2.sh` et
`deploy/venus-v2/publieur-v2.sh` (PR-ATELIER, plan du 25/11/2026, tranche C2b ; table T-PUBLIEUR, § 3.5 ; ATELIER-D3, D6, D12, D15 ;
N-4). Le banc du tour (`atelier_tour_banc.py` : faux `docker`, `crontab`, `curl`, `git`, `python3`, l'heure par
`RECO_HORAIRE_MAINTENANT`, vrais `flock`) joue `outil-v2.sh` ; le banc de `test_atelier_commun.py` joue `publieur-v2.sh`, dont les
appels de `docker` n'ont pas de `--name`. Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import (
    A_EXTRAIRE,
    DETECTER,
    EXTRAIRE,
    FINALISER,
    SONDE_V1,
    START,
    STOP,
    TROIS_H_40,
    Tour,
    etape,
    l2_tenu,
    nouveau_tour,
)
from test_atelier_commun import DELAI, HOTE, Banc

OUTIL = HOTE / "outil-v2.sh"
PUBLIEUR = HOTE / "publieur-v2.sh"
JEUDI_11H05 = "2026-11-26T11:05:00+01:00"
VENDREDI_11H05 = "2026-11-27T11:05:00+01:00"  # dans la fenêtre du vendredi de la V1 (*/10 11-16)


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def outil(tour: Tour, *args: str, **plus: str) -> subprocess.CompletedProcess[str]:
    return tour.lancer(*args, script=OUTIL, **plus)


# --- OUT-1 : ce que l'atelier ne lance jamais à la main -----------------------------------------------------------

@pytest.mark.parametrize("commande", ["publier", "commenter"])
def test_out1_publier_et_commenter_sont_refuses_sans_aucun_appel(tour: Tour, commande: str) -> None:
    r = outil(tour, commande, "--une")
    assert r.returncode == 2 and f"« {commande} » n'est pas lancée à la main" in r.stderr
    assert tour.appels() == []


def test_out1_sans_etape_ou_avec_une_option_en_tete_l_usage_est_dit_et_rien_ne_se_lance(tour: Tour) -> None:
    for args in ((), ("--source", "x")):
        r = outil(tour, *args)
        assert r.returncode == 2 and "usage : outil-v2.sh <étape> [arguments…]" in r.stderr
    assert tour.appels() == []


# --- OUT-2 : les quatre gardes (fenêtre, marge, L2, la V1 a un épisode) --------------------------------------------

def test_out2_dans_une_fenetre_de_la_v1_refus_et_le_jeudi_a_la_meme_heure_l_etape_part(tour: Tour) -> None:
    r = outil(tour, "extraire", RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.returncode == 3 and "fenêtre de la V1" in r.stderr
    assert tour.appels() == []
    r = outil(tour, "extraire", RECO_HORAIRE_MAINTENANT=JEUDI_11H05)
    assert r.returncode == 0 and EXTRAIRE in tour.lancements()


def test_out2_une_heure_illisible_refuse_comme_une_fenetre(tour: Tour) -> None:
    r = outil(tour, "extraire", RECO_HORAIRE_MAINTENANT="pas une heure")
    assert r.returncode == 3 and "RECO_HORAIRE_MAINTENANT illisible" in r.stderr
    assert "refus, l'heure est illisible : on ne sait pas si une fenêtre de la V1 est ouverte" in r.stderr  # le refus de la fenêtre, pas celui de la marge
    assert tour.appels() == []


def test_out2_trop_pres_de_la_v1_refus_avec_la_marge_et_aucun_appel(tour: Tour) -> None:
    r = outil(tour, "extraire", RECO_HORAIRE_MAINTENANT=TROIS_H_40)  # la V1 repasse dans 25 min ; extraire veut 30
    assert r.returncode == 3
    assert "trop près de la V1 : extraire (marge 30 min, prochain tour de la V1 à 04:05)" in r.stderr
    assert tour.appels() == []


def test_out2_un_tour_qui_tourne_tient_l2_refus_en_le_disant_et_aucun_appel(tour: Tour) -> None:
    with l2_tenu(tour):
        r = outil(tour, "extraire")
    assert r.returncode == 75 and "un tour tourne" in r.stderr
    assert tour.appels() == []


def test_out2_apres_la_commande_l2_est_rendu(tour: Tour) -> None:
    outil(tour, "extraire")
    r = subprocess.run(["flock", "-n", str(tour.racine / "verrous/tour.lock"), "true"], check=False, timeout=DELAI)
    assert r.returncode == 0


def test_out2_la_v1_a_un_episode_a_transcrire_refus_apres_la_seule_sonde(tour: Tour) -> None:
    tour.regle(SONDE_V1, 0)
    r = outil(tour, "extraire")
    assert r.returncode == 3 and "la V1 a un épisode à transcrire" in r.stderr
    assert tour.appels() == [SONDE_V1]


@pytest.mark.parametrize("code, attendu, texte", [(75, 75, "la V1 tourne"), (2, 5, "sonde de la V1 en panne (code 2)")], ids=["75", "2"])
def test_out2_la_v1_qui_tourne_ou_une_sonde_en_panne_refuse_aussi(tour: Tour, code: int, attendu: int, texte: str) -> None:
    tour.regle(SONDE_V1, code)
    r = outil(tour, "extraire")
    assert r.returncode == attendu and texte in r.stderr
    assert tour.appels() == [SONDE_V1]


def test_out2_une_sonde_a_ne_consulte_pas_la_v1(tour: Tour) -> None:
    tour.regle(SONDE_V1, 0)
    r = outil(tour, "a-extraire")
    assert r.returncode == 0
    assert tour.appels() == [A_EXTRAIRE]  # ni sonde de la V1, ni relecture arrêtée


# --- OUT-3 : la marge d'une commande inconnue de la table ---------------------------------------------------------

@pytest.mark.parametrize("heure, commande, attendu", [
    ("2026-11-25T11:49:00+01:00", "detecter", 0),  # la V1 repasse à 12 h 05 : 16 min ; plancher 5 + 10 = 15
    ("2026-11-25T11:50:00+01:00", "detecter", 3),  # 15 min : l'égalité refuse
    ("2026-11-25T11:51:00+01:00", "detecter", 3),
    ("2026-11-25T11:40:00+01:00", "detecter", 0),
    ("2026-11-25T11:40:00+01:00", "extraire", 3),  # 25 min ; la table veut 20 + 10 pour extraire
], ids=["16-min", "15-min", "14-min", "detecter-25-min", "extraire-25-min"])
def test_out3_une_commande_inconnue_de_la_table_a_un_plancher_de_5_min_plus_10(tour: Tour, heure: str, commande: str, attendu: int) -> None:
    r = outil(tour, commande, RECO_HORAIRE_MAINTENANT=heure)
    assert r.returncode == attendu
    if attendu:
        assert f"trop près de la V1 : {commande}" in r.stderr and tour.appels() == []
    else:
        assert DETECTER in tour.lancements()


def test_out3_les_durees_notees_comptent_dans_la_marge(tour: Tour) -> None:
    heure = "2026-11-25T13:30:00+01:00"  # la V1 repasse à 14 h 05 : 35 min ; 15 min de marge suffisent à `detecter`
    assert outil(tour, "detecter", RECO_HORAIRE_MAINTENANT=heure).returncode == 0
    (tour.racine / "output/tour/durees.json").write_text('{"detecter": [1800]}', encoding="utf-8", newline="\n")  # 30 min notées : marge de 40
    r = outil(tour, "detecter", RECO_HORAIRE_MAINTENANT=heure)
    assert r.returncode == 3 and "marge 40 min" in r.stderr


def test_out3_le_refus_de_detecter_dit_sa_marge_de_15_min(tour: Tour) -> None:
    r = outil(tour, "detecter", RECO_HORAIRE_MAINTENANT="2026-11-25T11:50:00+01:00")
    assert "marge 15 min" in r.stderr


# --- OUT-4 : la relecture, par la fonction du tour ----------------------------------------------------------------

@pytest.mark.parametrize("commande, lancement", [("extraire", EXTRAIRE), ("finaliser", FINALISER)])
def test_out4_extraire_et_finaliser_arretent_la_relecture_puis_la_relancent(tour: Tour, commande: str, lancement: str) -> None:
    r = outil(tour, commande)
    assert r.returncode == 0
    assert tour.appels() == [SONDE_V1, STOP, lancement, START]


def test_bandeaux_rapprocher_a_la_main_passe_son_guid_et_arrete_la_relecture(tour: Tour) -> None:
    """B4 : `rapprocher` écrit des cartes que la relecture lit ; sa marge est son plancher de 10 min, pas celui de 5 des commandes inconnues."""
    r = outil(tour, "rapprocher", "--guid", "yt-abc")
    assert r.returncode == 0
    assert tour.appels() == [SONDE_V1, STOP, etape("rapprocher --guid yt-abc"), START]
    assert len(tour.etat("durees.json")["rapprocher"]) == 1
    refus = outil(tour, "rapprocher", RECO_HORAIRE_MAINTENANT="2026-11-25T11:45:00+01:00")  # 20 min avant la V1 : marge 20, l'égalité refuse
    assert refus.returncode == 3 and "marge 20 min" in refus.stderr


@pytest.mark.parametrize("commande", ["detecter", "chercher-liens", "veiller-modeles"])
def test_out4_les_autres_etapes_laissent_la_relecture_ouverte(tour: Tour, commande: str) -> None:
    r = outil(tour, commande)
    assert r.returncode == 0
    assert tour.appels() == [SONDE_V1, etape(commande)]


def test_bandeaux_lire_bandeaux_a_la_main_passe_son_guid_et_laisse_la_relecture_ouverte(tour: Tour) -> None:
    r = outil(tour, "lire-bandeaux", "--guid", "yt-abc")
    assert r.returncode == 0
    assert tour.appels() == [SONDE_V1, etape("lire-bandeaux --guid yt-abc")]  # ni arrêt ni relance de la relecture
    assert len(tour.etat("durees.json")["lire-bandeaux"]) == 1  # durée notée comme celle du tour


def test_out4_une_etape_en_echec_rend_son_code_et_la_relecture_est_relancee(tour: Tour) -> None:
    tour.regle(EXTRAIRE, 1)
    r = outil(tour, "extraire")
    assert r.returncode == 1
    assert tour.appels() == [SONDE_V1, STOP, EXTRAIRE, START]


def test_out4_une_relecture_non_arretee_ne_lance_pas_l_etape(tour: Tour) -> None:
    r = outil(tour, "extraire", FAUX_compose_stop="1")
    assert r.returncode == 5 and "relecture non arrêtée (code 1) : extraire non lancée" in r.stderr
    assert tour.appels() == [SONDE_V1, STOP]


def test_out4_une_relecture_non_relancee_alerte_une_fois_et_rend_5(tour: Tour) -> None:
    r = outil(tour, "extraire", FAUX_compose_start="1")
    assert r.returncode == 5
    assert tour.alertes() == ["relecture non relancée (code 1)"]


def test_out4_la_relecture_absente_n_est_ni_arretee_ni_relancee(tour: Tour) -> None:
    r = outil(tour, "extraire", RECO_V2_RELECTURE="absente")
    assert r.returncode == 0
    assert tour.appels() == [SONDE_V1, EXTRAIRE]


def test_t22_la_relecture_absente_dans_le_seul_env_de_la_racine_suffit(tour: Tour) -> None:
    (tour.racine / ".env").write_text("RECO_V2_RELECTURE='absente'\n", encoding="utf-8", newline="\n")
    assert outil(tour, "extraire").returncode == 0
    assert tour.appels() == [SONDE_V1, EXTRAIRE]


def test_out4_la_duree_d_une_etape_reussie_est_notee_et_celle_d_un_echec_ou_d_une_sonde_non(tour: Tour) -> None:
    outil(tour, "extraire")
    assert list(tour.etat("durees.json")) == ["extraire"] and len(tour.etat("durees.json")["extraire"]) == 1
    tour.regle(FINALISER, 1)
    outil(tour, "finaliser")
    outil(tour, "a-extraire")
    assert list(tour.etat("durees.json")) == ["extraire"]


# --- PUB-H1, PUB-H3 : le lanceur du publieur sur l'hôte -----------------------------------------------------------

@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed", "date")
    b = Banc(tmp_path)
    b.base["RECO_V2_RACINE"] = str(tmp_path / "racine")
    return b


def publieur(banc: Banc, *args: str, **plus: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["sh", str(PUBLIEUR), *args], env=banc.env(**plus), capture_output=True, text=True, timeout=DELAI, check=False)


def alertes(banc: Banc) -> list[str]:
    return [json.loads(m.group(1))["body"] for ligne in banc.journal("curl") if (m := re.search(r"--data (\{.*\}) http", ligne))]


COMMANDE = "compose run --rm {t}publication node scripts/publieur-sous-verrou.ts {c} --source un-bon-moment{p}"


def test_pub_h1_secours_n_a_pas_de_t_et_garde_les_arguments(banc: Banc) -> None:
    r = publieur(banc, "secours", "recuperer", "--sortie-chaine", "/app/tools/output")
    assert r.returncode == 0
    assert banc.journal() == [COMMANDE.format(t="", c="recuperer", p=" --sortie-chaine /app/tools/output")]


def test_pub_h1_verifier_a_t(banc: Banc) -> None:
    r = publieur(banc, "verifier")
    assert r.returncode == 0
    assert banc.journal() == [COMMANDE.format(t="-T ", c="verifier", p="")]


def test_pub_h1_secours_dit_de_reessayer_quand_le_verrou_est_pris(banc: Banc) -> None:
    r = publieur(banc, "secours", "verifier", FAUX_compose_run="75")
    assert r.returncode == 75 and "une publication tourne, réessaie dans une minute" in r.stderr


def test_pub_h1_secours_rend_le_code_du_publieur_sans_commentaire(banc: Banc) -> None:
    r = publieur(banc, "secours", "verifier", FAUX_compose_run="3")
    assert r.returncode == 3 and r.stderr == ""


@pytest.mark.parametrize("args", [(), ("secours",), ("autre", "x")], ids=["rien", "secours-seul", "inconnu"])
def test_pub_h1_une_forme_fausse_dit_l_usage_et_ne_lance_rien(banc: Banc, args: tuple[str, ...]) -> None:
    r = publieur(banc, *args)
    assert r.returncode == 2 and "usage : publieur-v2.sh verifier | secours <commande> [arguments…]" in r.stderr
    assert banc.journal() == []


def test_pub_h3_un_75_de_verifier_est_silencieux_et_rend_75(banc: Banc) -> None:
    r = publieur(banc, "verifier", FAUX_compose_run="75")
    assert (r.returncode, r.stdout, r.stderr) == (75, "", "")
    assert alertes(banc) == []


def test_pub_h3_au_dela_d_une_heure_de_75_une_alerte_une_seule(banc: Banc) -> None:
    def tour_a(heure: str, code: str = "75") -> int:
        return publieur(banc, "verifier", FAUX_compose_run=code, RECO_HORAIRE_MAINTENANT=f"2026-11-25T{heure}+01:00").returncode

    assert [tour_a(h) for h in ("12:00:00", "12:30:00", "13:00:00")] == [75, 75, 75]
    assert alertes(banc) == []  # 60 min pile : pas « plus d'une heure »
    tour_a("13:00:01")
    assert alertes(banc) == ["la vérification des 10 minutes n'a pas pu tourner depuis 1 h 00 : une publication garde le verrou"]
    tour_a("13:10:00")
    tour_a("13:20:00")
    assert len(alertes(banc)) == 1


def test_pub_h3_un_passage_qui_aboutit_remet_le_compte_et_l_alerte_repart(banc: Banc) -> None:
    def tour_a(heure: str, code: str) -> None:
        publieur(banc, "verifier", FAUX_compose_run=code, RECO_HORAIRE_MAINTENANT=f"2026-11-25T{heure}+01:00")

    for heure in ("12:00:00", "13:10:00"):
        tour_a(heure, "75")
    assert len(alertes(banc)) == 1
    tour_a("13:20:00", "0")
    for heure in ("14:00:00", "14:30:00"):
        tour_a(heure, "75")
    assert len(alertes(banc)) == 1  # 30 min depuis le passage qui a abouti, non 2 h 30
    tour_a("15:10:00", "75")
    assert len(alertes(banc)) == 2
