"""BORD-7 : l'étape du rappel du dimanche de `deploy/venus-v2/bord-v2.sh` (BV-4b-2, T3 ; plan de BV-4b § 1, § 3, § 4 ; constats 11 et 13).

Après l'envoi et les sorties, sous le même verrou, le script lance `bord python rappel_dimanche.py texte` (sa borne : `RECO_BORD_RAPPEL_BORNE`,
120 s) ; si le conteneur laisse `output/bord/rappel-texte.txt` (la semaine ISO, puis le texte), le SCRIPT l'envoie par `envoyer_salon` (m.text,
aucun jeton dans le conteneur), puis fait marquer la semaine du texte par `rappel_dimanche.py marquer --semaine …` APRÈS un envoi réussi
seulement (F17). Le banc est celui de `test_atelier_bord.py` (Linux) : le faux `docker` laisse le fichier que laisserait le conteneur, le faux
`curl` note chaque message envoyé (un envoi réel n'a jamais lieu) et peut échouer (`FAUX_curl=22`). Attendus en dur (F6).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from atelier_tour_banc import Tour, nouveau_tour, verrou_tenu
from test_atelier_bord import BORD, COMMANDE, RAPPEL, SORTIES, bord

A_ENVOYER = 10  # le code de `rappel_dimanche.py texte` quand un texte est laissé (en dur : le script de l'hôte l'attend tel quel)
MARQUER = "bord python rappel_dimanche.py marquer --semaine 2026-W50"
CORPS = "🗒️ Il te reste : relire S6·E12 (2 recos) · 1 lien mort"
TEXTE = {"output/bord/rappel-texte.txt": f"2026-W50\n{CORPS}\n"}


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def messages(tour: Tour) -> list[str]:
    return [m for m in tour.alertes()]


def test_bord7_le_rappel_part_apres_les_sorties_le_texte_est_envoye_par_le_script_puis_la_semaine_est_marquee(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER, ecrit=TEXTE)
    r = bord(tour)
    assert r.returncode == 0
    assert tour.lancements() == [COMMANDE, SORTIES, RAPPEL, MARQUER]
    assert messages(tour) == [CORPS]  # un message, le texte du fichier sans sa première ligne, m.text


def test_bord7_les_quatre_conteneurs_d_un_passage_ont_chacun_leur_nom(tour: Tour) -> None:
    """Revue de BV-4b-2, tour 1, constat 3 : l'envoi, les sorties, le rappel et le marquage portaient le même nom (`reco-v2-etape-<pid>`) :
    un conteneur resté après une coupe faisait refuser le nom au suivant, et `docker stop` visait le mauvais."""
    tour.regle(RAPPEL, A_ENVOYER, ecrit=TEXTE)
    bord(tour)
    noms = [ligne.split("--name ")[1].split(" ")[0] for ligne in tour.journal() if ligne.startswith("compose run ")]
    assert len(noms) == 4 and len(set(noms)) == 4
    assert all(n.startswith("reco-v2-etape-") for n in noms)  # le préfixe reste celui que les autres tests et `docker stop` attendent
    # Chaque étape porte son suffixe, dans l'ordre du script : l'envoi qui perdrait le sien garderait un nom distinct des trois autres
    # (`reco-v2-etape-<pid>`) et passerait les contrôles ci-dessus (BV-4b-2, mutation P183 ; à voir rouge au seul passage sur Linux).
    assert [n.rsplit("-", 1)[1] for n in noms] == ["envoi", "sorties", "rappel", "marquage"]


def test_bord7_le_message_part_en_m_text_et_non_en_m_notice(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER, ecrit=TEXTE)
    bord(tour)
    (appel,) = tour.journal("curl")
    assert json.loads(appel.split("--data ")[1].rsplit(" http", 1)[0])["msgtype"] == "m.text"  # un `m.notice` ne notifie jamais (T1)


def test_bord7_un_envoi_en_echec_ne_marque_pas_la_semaine_et_le_journal_le_dit(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER, ecrit=TEXTE)
    r = bord(tour, FAUX_curl="22")
    assert r.returncode == 0
    assert tour.lancements() == [COMMANDE, SORTIES, RAPPEL]  # aucun `marquer` : F17, la semaine ne se marque qu'après un envoi réussi
    assert "rappel non envoyé" in r.stderr and "2026-W50" in r.stderr and "n'est pas marquée" in r.stderr


def test_bord7_un_envoi_en_echec_repart_au_passage_suivant_et_se_marque_alors(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER, ecrit=TEXTE)
    bord(tour, FAUX_curl="22")
    bord(tour)
    assert tour.lancements() == [COMMANDE, SORTIES, RAPPEL, MARQUER]  # le journal du banc est celui du dernier passage : le marquage est celui du second
    assert messages(tour) == [CORPS, CORPS]  # deux tentatives d'envoi (la première refusée par le salon), le même texte


def test_bord7_sans_texte_rien_ne_part_aucune_alerte_et_la_semaine_n_est_pas_marquee(tour: Tour) -> None:
    r = bord(tour)
    assert r.returncode == 0 and tour.lancements() == [COMMANDE, SORTIES, RAPPEL]
    assert tour.journal("curl") == []


def test_bord7_le_texte_d_un_passage_precedent_n_est_jamais_renvoye(tour: Tour) -> None:
    ancien = tour.racine / "output/bord/rappel-texte.txt"
    ancien.parent.mkdir(parents=True, exist_ok=True)
    ancien.write_text("2026-W49\nvieux rappel\n", encoding="utf-8", newline="\n")
    r = bord(tour)  # le conteneur n'en laisse aucun : rien à dire cette fois
    assert r.returncode == 0 and tour.journal("curl") == [] and tour.lancements() == [COMMANDE, SORTIES, RAPPEL]
    assert not ancien.exists()


def test_bord7_un_fichier_sans_texte_ne_part_pas(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER, ecrit={"output/bord/rappel-texte.txt": "2026-W50\n"})
    r = bord(tour)
    assert r.returncode == 0 and tour.journal("curl") == [] and tour.lancements() == [COMMANDE, SORTIES, RAPPEL]
    assert "rappel non envoyé" in r.stderr


def test_bord7_un_texte_annonce_mais_absent_alerte_au_lieu_de_passer_pour_rien_a_dire(tour: Tour) -> None:
    """Revue de BV-4b-2, tour 2, constat 8 : le module rend 10 (« un texte t'attend ») mais l'hôte ne trouve pas `output/bord/rappel-texte.txt`
    (le module l'aurait écrit ailleurs, ou le dossier ne se monte pas) : le rappel serait perdu sans un mot. L'alerte le dit, une fois."""
    tour.regle(RAPPEL, A_ENVOYER)  # le faux conteneur ne laisse aucun fichier
    r = bord(tour)
    assert r.returncode == 0 and tour.lancements() == [COMMANDE, SORTIES, RAPPEL]  # ni envoi ni marquage
    assert "rappel-texte.txt" in r.stderr and "absent" in r.stderr
    (alerte,) = messages(tour)
    assert "rappel du dimanche" in alerte and "texte" in alerte and "perdu" in alerte
    bord(tour)
    assert len(messages(tour)) == 1  # une fois par motif


def test_bord7_un_fichier_vide_annonce_par_le_code_10_alerte_de_meme(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER, ecrit={"output/bord/rappel-texte.txt": ""})
    bord(tour)
    assert len(messages(tour)) == 1 and "perdu" in messages(tour)[0]


def test_bord7_le_code_0_ne_renvoie_jamais_un_fichier_meme_s_il_en_reste_un(tour: Tour) -> None:
    """Le code 0 dit « rien à dire » : un texte posé là (par un conteneur qui aurait mal effacé) ne part pas."""
    tour.regle(RAPPEL, 0, ecrit=TEXTE)
    r = bord(tour)
    assert r.returncode == 0 and tour.journal("curl") == [] and tour.lancements() == [COMMANDE, SORTIES, RAPPEL]
    assert tour.alertes() == []


def test_bord7_un_texte_perdu_leve_son_alerte_au_passage_suivant_sans_rien_a_dire(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER)
    bord(tour)
    tour.regle(RAPPEL, 0)
    bord(tour)
    tour.regle(RAPPEL, A_ENVOYER)
    bord(tour)
    assert len(messages(tour)) == 2  # levée au passage où il n'y a rien à dire, donc l'alerte repart au suivant


def test_bord7_une_etape_en_echec_alerte_une_fois_sans_envoi_ni_marquage_et_sans_changer_le_code_de_l_envoi(tour: Tour) -> None:
    tour.regle(RAPPEL, 1, ecrit=TEXTE)  # même si un texte traîne : le code 1 le fait ignorer
    r = bord(tour)
    assert r.returncode == 0 and "l'étape du rappel rend 1" in r.stderr
    assert tour.lancements() == [COMMANDE, SORTIES, RAPPEL]
    assert len(messages(tour)) == 1 and "rappel du dimanche ne se prépare pas" in messages(tour)[0] and "code 1" in messages(tour)[0]
    bord(tour)
    assert len(messages(tour)) == 1  # une fois par motif


def test_bord7_un_passage_reussi_leve_l_alerte_qui_repart_a_l_echec_suivant(tour: Tour) -> None:
    tour.regle(RAPPEL, 1)
    bord(tour)
    tour.regle(RAPPEL, 0)
    bord(tour)
    tour.regle(RAPPEL, 1)
    bord(tour)
    assert len(messages(tour)) == 2


def test_bord7_un_marquage_en_echec_alerte_et_le_message_est_deja_parti(tour: Tour) -> None:
    tour.regle(RAPPEL, A_ENVOYER, ecrit=TEXTE)
    tour.regle(MARQUER, 1)
    r = bord(tour)
    assert r.returncode == 0 and "ne se marque pas (code 1)" in r.stderr
    assert messages(tour)[0] == CORPS and len(messages(tour)) == 2 and "n'a pas pu marquer la semaine" in messages(tour)[1]


def test_bord7_la_borne_coupe_le_rappel_sans_toucher_au_code_de_l_envoi(tour: Tour) -> None:
    tour.regle(RAPPEL, 0, dort=30)
    r = bord(tour, RECO_BORD_RAPPEL_BORNE="1")
    assert r.returncode == 0 and "l'étape du rappel rend 124" in r.stderr
    assert [a for a in tour.appels() if a.startswith("stop reco-v2-etape-")] != []
    assert len(messages(tour)) == 1 and "code 124" in messages(tour)[0]


def test_bord7_une_borne_illisible_alerte_sans_lancer_le_rappel_et_l_envoi_part(tour: Tour) -> None:
    r = bord(tour, RECO_BORD_RAPPEL_BORNE="deux-minutes")
    assert r.returncode == 0 and tour.lancements() == [COMMANDE, SORTIES]
    assert len(messages(tour)) == 1 and "code 70" in messages(tour)[0]


def test_bord7_un_envoi_refuse_ne_prive_pas_le_rappel_de_son_passage(tour: Tour) -> None:
    tour.regle(COMMANDE, 2)
    tour.regle(RAPPEL, A_ENVOYER, ecrit=TEXTE)
    r = bord(tour)
    assert r.returncode == 2 and tour.lancements()[-2:] == [RAPPEL, MARQUER]


def test_bord7_un_envoi_deja_en_cours_ne_lance_pas_le_rappel(tour: Tour) -> None:
    with verrou_tenu(tour.racine / "verrous/bord.lock"):
        r = bord(tour)
    assert r.returncode == 75 and tour.lancements() == []


def test_bord7_la_borne_du_rappel_est_posee_puis_videe_et_le_script_ne_porte_aucun_jeton() -> None:
    texte = BORD.read_text(encoding="utf-8")
    assert "ETAPE_BORNE=${RECO_BORD_RAPPEL_BORNE:-120}; ETAPE_SUFFIXE=rappel; lancer_etape bord python rappel_dimanche.py texte; rcp=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=\n" in texte
    assert "ETAPE_BORNE=60; ETAPE_SUFFIXE=marquage; lancer_etape bord python rappel_dimanche.py marquer --semaine \"$semaine\"; rcm=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=\n" in texte
    assert "RECO_MATRIX" not in texte and "RECO_RAPPEL_DIMANCHE=" not in texte  # le salon est celui de `envoyer_salon` ; l'interrupteur se lit dans le conteneur
