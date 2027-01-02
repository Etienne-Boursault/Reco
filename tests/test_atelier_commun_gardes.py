"""CMN-11 : les gardes communes des scripts de l'hôte, `gardes_hote` et `prendre_l2` de `deploy/venus-v2/commun-v2.sh` (PR-ATELIER,
plan du 25/11/2026, tranche C3b ; ATELIER-D3, D6, T2, T3, T8 ; F2). Avant elles, `outil-v2.sh` et `reconcilier-v2.sh` portaient chacun
leur copie du bloc « fenêtre de la V1, L2 pris, marge », et `tour-v2.sh` sa propre prise de L2. Même banc que `test_atelier_commun.py` :
la fonction est jouée seule, avec de vrais `flock`. Les appelants ont les leurs (OUT-2, REC, TOUR-3). Ces tests demandent Linux
(`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import MIDI, TROIS_H_40, verrou_tenu
from test_atelier_commun import CRONTAB_V1, Banc

VENDREDI_11H05 = "2026-11-27T11:05:00+01:00"  # dans la fenêtre du vendredi de la V1 (*/10 11-16)
BILAN = 'echo "rc=$? l2=$L2_RC"'


@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed", "flock")
    b = Banc(tmp_path)
    b.base["RECO_V2_RACINE"] = str(tmp_path / "racine")
    b.base["RECO_HORAIRE_MAINTENANT"] = MIDI  # le prochain tour de la V1 est à 14 h 05 : 80 min de marge
    return b


def verrou(banc: Banc) -> Path:
    return banc.d / "racine/verrous/tour.lock"


def test_cmn11_hors_fenetre_avec_de_la_marge_et_l2_libre_les_gardes_passent_et_l2_reste_tenu(banc: Banc) -> None:
    r = banc.jouer(f'gardes_hote essai detecter; {BILAN}; flock -n "{verrou(banc)}" true; echo "second=$?"')
    assert r.stdout == "rc=0 l2=0\nsecond=1\n"
    assert "essai :" not in r.stderr  # seul `horaire.py` parle (le fichier des durées n'existe pas encore)


def test_cmn11_une_crontab_de_la_v1_qui_a_change_refuse_3_avant_toute_autre_garde(banc: Banc) -> None:
    """T1-17 (ATELIER-D7) : le tour la vérifie à T0 ; les commandes à la main, qui jugent la même fenêtre et la même marge, aussi."""
    (banc.d / "crontab").write_text(CRONTAB_V1.replace("5 */2 * * *", "35 */2 * * *"), encoding="utf-8", newline="\n")
    r = banc.jouer(f"gardes_hote essai detecter 0 crontab; {BILAN}", RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)  # la fenêtre refuserait aussi : la crontab d'abord
    assert r.stdout == "rc=3 l2=\n"
    assert r.stderr.startswith("essai : refus, la crontab de la V1 n'est plus celle que l'horaire connaît : ")
    assert "ligne inattendue : 35 */2 * * *" in r.stderr and "ligne absente : 5 */2 * * *" in r.stderr
    assert not (banc.d / "racine").exists()


def test_t23_sans_la_demander_une_crontab_changee_ou_illisible_ne_refuse_pas(banc: Banc) -> None:
    """Revue 2, T2-3 : le déploiement, qui apporte le remède (un nouvel `horaire.py`), ne la demande pas ; `crontab -l` n'est pas lancé."""
    (banc.d / "crontab").write_text(CRONTAB_V1.replace("5 */2 * * *", "35 */2 * * *"), encoding="utf-8", newline="\n")
    assert banc.jouer(f"gardes_hote essai detecter; {BILAN}", FAUX_crontab="1").stdout == "rc=0 l2=0\n"
    assert banc.journal("crontab") == []


def test_cmn11_une_crontab_illisible_refuse_3_sans_etre_prise_pour_une_crontab_vide(banc: Banc) -> None:
    r = banc.jouer(f"gardes_hote essai detecter 0 crontab; {BILAN}", FAUX_crontab="1")
    assert r.stdout == "rc=3 l2=\n"
    assert "crontab -l en échec (code 1)" in r.stderr and "ligne absente" not in r.stderr
    assert not (banc.d / "racine").exists()


def test_cmn11_dans_une_fenetre_de_la_v1_refus_3_avant_de_toucher_aux_verrous(banc: Banc) -> None:
    r = banc.jouer(f"gardes_hote essai detecter; {BILAN}", RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.stdout == "rc=3 l2=\n"
    assert r.stderr == "essai : refus, une fenêtre de la V1 est ouverte (la V1 a la main)\n"
    assert not (banc.d / "racine").exists()


def test_cmn11_une_heure_illisible_refuse_comme_une_fenetre(banc: Banc) -> None:
    r = banc.jouer(f"gardes_hote essai detecter; {BILAN}", RECO_HORAIRE_MAINTENANT="pas une heure")
    assert r.stdout == "rc=3 l2=\n"
    assert "essai : refus, l'heure est illisible : on ne sait pas si une fenêtre de la V1 est ouverte\n" in r.stderr
    assert not (banc.d / "racine").exists()


def test_cmn11_la_fenetre_l_emporte_sur_un_l2_pris(banc: Banc) -> None:
    (banc.d / "racine/verrous").mkdir(parents=True)
    with verrou_tenu(verrou(banc)):
        r = banc.jouer(f"gardes_hote essai detecter; {BILAN}", RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.stdout == "rc=3 l2=\n"


def test_cmn11_un_l2_pris_refuse_75_sans_attendre_et_dit_qu_un_tour_tourne(banc: Banc) -> None:
    (banc.d / "racine/verrous").mkdir(parents=True)
    with verrou_tenu(verrou(banc)):
        r = banc.jouer(f"gardes_hote essai detecter; {BILAN}")
    assert r.stdout == "rc=75 l2=75\n"
    assert r.stderr == "essai : un tour tourne (le verrou du tour est pris) : réessayer quand il aura fini\n"


def test_cmn11_un_l2_pris_plus_longtemps_que_l_attente_refuse_75_et_le_dit(banc: Banc) -> None:
    (banc.d / "racine/verrous").mkdir(parents=True)
    with verrou_tenu(verrou(banc)):
        r = banc.jouer(f"gardes_hote essai detecter 1; {BILAN}")
    assert r.stdout == "rc=75 l2=75\n"
    assert r.stderr == "essai : le verrou du tour est resté pris pendant 1 s : rien n'a été fait\n"


def test_cmn11_un_l2_rendu_pendant_l_attente_est_pris(banc: Banc) -> None:
    (banc.d / "racine/verrous").mkdir(parents=True)
    with verrou_tenu(verrou(banc), 2):
        r = banc.jouer(f'gardes_hote essai detecter 40; {BILAN}; flock -n "{verrou(banc)}" true; echo "second=$?"')
    assert r.stdout == "rc=0 l2=0\nsecond=1\n"
    assert "essai :" not in r.stderr


def test_cmn11_un_verrou_qui_ne_s_ouvre_pas_refuse_3_en_nommant_le_fichier(banc: Banc) -> None:
    verrou(banc).mkdir(parents=True)  # un dossier à la place du fichier
    r = banc.jouer(f"gardes_hote essai detecter; {BILAN}")
    assert r.stdout == "rc=3 l2=\n"
    assert r.stderr == f"essai : verrou du tour impossible à ouvrir : {verrou(banc)}\n"


def test_cmn11_un_flock_en_erreur_refuse_3_avec_son_code(banc: Banc) -> None:
    (banc.d / "bin/flock").write_text("#!/bin/sh\nexit 1\n", encoding="utf-8", newline="\n")
    (banc.d / "bin/flock").chmod(0o755)
    r = banc.jouer(f"gardes_hote essai detecter; {BILAN}")
    assert r.stdout == "rc=3 l2=1\n"
    assert r.stderr == "essai : flock du tour en erreur (code 1)\n"


def test_cmn11_trop_pres_de_la_v1_refus_3_avec_la_marge(banc: Banc) -> None:
    r = banc.jouer(f"gardes_hote essai extraire; {BILAN}", RECO_HORAIRE_MAINTENANT=TROIS_H_40)  # la V1 repasse dans 25 min
    assert r.stdout == "rc=3 l2=0\n"
    assert r.stderr.endswith("essai : refus, trop près de la V1 : extraire (marge 30 min, prochain tour de la V1 à 04:05)\n")


def test_cmn11_les_durees_notees_comptent_dans_la_marge(banc: Banc) -> None:
    f = banc.d / "racine/output/tour/durees.json"
    f.parent.mkdir(parents=True)
    f.write_text('{"detecter": [1800]}', encoding="utf-8", newline="\n")  # 30 min notées : marge de 40
    r = banc.jouer(f"gardes_hote essai detecter; {BILAN}", RECO_HORAIRE_MAINTENANT="2026-11-25T13:30:00+01:00")
    assert r.stdout == "rc=3 l2=0\n"
    assert "marge 40 min" in r.stderr


def test_cmn11_le_nom_de_la_commande_prefixe_chaque_message(banc: Banc) -> None:
    r = banc.jouer("gardes_hote reconcilier-v2 detecter", RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.stderr.startswith("reconcilier-v2 : refus")


def test_cmn11_prendre_l2_rend_0_75_3_ou_4_sans_rien_dire_et_pose_le_chemin_et_le_code(banc: Banc) -> None:
    (banc.d / "racine/verrous").mkdir(parents=True)
    r = banc.jouer('prendre_l2; echo "rc=$? l2=$L2_RC chemin=$L2_FICHIER"')
    assert (r.stdout, r.stderr) == (f"rc=0 l2=0 chemin={verrou(banc)}\n", "")
    with verrou_tenu(verrou(banc)):
        r = banc.jouer('prendre_l2; echo "rc=$? l2=$L2_RC"')
        assert (r.stdout, r.stderr) == ("rc=75 l2=75\n", "")
    verrou(banc).unlink()
    verrou(banc).mkdir()
    r = banc.jouer('prendre_l2; echo "rc=$?"')
    assert (r.stdout, r.stderr) == ("rc=3\n", "")


def test_cmn11_prendre_l2_rend_4_et_le_code_de_flock_quand_flock_est_en_erreur(banc: Banc) -> None:
    (banc.d / "racine/verrous").mkdir(parents=True)
    (banc.d / "bin/flock").write_text("#!/bin/sh\nexit 1\n", encoding="utf-8", newline="\n")
    (banc.d / "bin/flock").chmod(0o755)
    r = banc.jouer('prendre_l2; echo "rc=$? l2=$L2_RC"')
    assert (r.stdout, r.stderr) == ("rc=4 l2=1\n", "")


def test_cmn11_prendre_l2_sans_racine_s_arrete(banc: Banc) -> None:
    r = banc.jouer("prendre_l2; echo suite", RECO_V2_RACINE="")
    assert r.returncode != 0 and "RECO_V2_RACINE" in r.stderr and "suite" not in r.stdout
