"""BORD-1 à BORD-4 : `deploy/venus-v2/bord-v2.sh`, le lanceur de l'envoi du résumé au `/bord` du site (BV-4a, T10 ; plan du
8/12/2026, § 3 « Les appelants » et § 4 ; constats R-1, R-2, R-11 et R-13 de la relecture du 8/12/2026 ; Q-B4a-2 et Q-B4a-4, option A,
7/12/2026). Le banc du tour (`atelier_tour_banc.py` : faux `docker`, `curl`, `crontab`, l'heure par `RECO_HORAIRE_MAINTENANT`, vrais
`flock`) joue le vrai script sous `sh`. La commande de l'envoi est la règle `bord python bord_envoi.py` du faux `docker`, qui peut
aussi laisser `envoi.json` sur le disque, comme le vrai envoi. Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import Tour, l2_tenu, nouveau_tour, verrou_tenu
from test_atelier_commun import DELAI, HOTE

BORD = HOTE / "bord-v2.sh"
COMMANDE = "bord python bord_envoi.py"  # le service et la commande, sans le nom du conteneur
SORTIES = "bord python sorties_tmdb.py --source un-bon-moment"  # l'étape des sorties TMDB, après l'envoi (BV-4b-2, T2)
RAPPEL = "bord python rappel_dimanche.py texte"  # l'étape du rappel du dimanche, après les sorties (BV-4b-2, T3)
VENDREDI_11H05 = "2026-11-27T11:05:00+01:00"  # dans la fenêtre du vendredi de la V1 (*/10 11-16)
RAISON_CLE = "adresse inconnue ou clé refusée"
# Un `envoi.json` est de CE passage quand son `passage` est l'identifiant que `bord-v2.sh` a donné à l'envoi (revue de BV-4a, dernier
# tour, constat 8 : plus de comparaison d'horloges, que `RECO_HORAIRE_MAINTENANT` fausse). Le faux `docker` remplace `{PASSAGE}` par cet
# identifiant, qu'il lit dans son environnement ; `UN_AUTRE_PASSAGE` est celui d'un passage précédent.
CE_PASSAGE = "{PASSAGE}"
UN_AUTRE_PASSAGE = "bord-1-1700000000"
QUAND = "2026-11-25T12:45:30+01:00"  # sans effet : le shell ne lit plus `quand`
DANS_LE_FUTUR = "2031-01-01T00:00:00+01:00"
DANS_LE_PASSE = "2020-01-01T00:00:00+01:00"


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def bord(tour: Tour, **plus: str) -> subprocess.CompletedProcess[str]:
    return tour.lancer(script=BORD, **plus)


def envoi(raison: str | None, etat: str = "ok") -> dict[str, str]:
    """Ce que le vrai envoi laisse : `output/bord/envoi.json`, en LF, la raison en clair (`ensure_ascii=False`)."""
    return {"output/bord/envoi.json": envoi_texte(raison, etat, CE_PASSAGE)}


def envoi_texte(raison: str | None, etat: str, passage: str) -> str:
    return json.dumps({"etat": etat, "quand": QUAND, "raison": raison, "passage": passage}, ensure_ascii=False) + "\n"


def attente(tour: Tour) -> dict:
    chemin = tour.racine / "output/bord/attente.json"
    return json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else {}


# --- BORD-1 : un test par code de l'envoi (0 à 4), du verrou (75) et de la borne (124, 70) -----------------------------

def test_bord1_code_0_l_envoi_part_et_rien_n_est_dit_ni_compte(tour: Tour) -> None:
    r = bord(tour)
    assert r.returncode == 0, r.stderr
    assert tour.lancements() == [COMMANDE, SORTIES, RAPPEL]
    assert tour.alertes() == [] and "bord" not in attente(tour)


def test_bord1_code_3_sans_cle_rien_n_est_compte_ni_alerte_et_le_journal_le_dit(tour: Tour) -> None:
    tour.regle(COMMANDE, 3)
    r = bord(tour)
    assert r.returncode == 3 and "clé RECO_AUDIENCE_KEY absente" in r.stderr
    assert tour.alertes() == [] and "bord" not in attente(tour)


def test_bord1_code_2_alerte_tout_de_suite_une_fois_et_ne_compte_pas(tour: Tour) -> None:
    tour.regle(COMMANDE, 2, ecrit=envoi(RAISON_CLE, "refuse"))
    r = bord(tour)
    assert r.returncode == 2
    assert len(tour.alertes()) == 1 and RAISON_CLE in tour.alertes()[0]
    assert "bord" not in attente(tour)  # R-1 de la table des appelants : un refus n'attend pas six tours
    bord(tour)
    assert len(tour.alertes()) == 1  # une fois par motif


def test_bord1_un_envoi_garde_leve_l_alerte_du_refus_qui_repart_au_refus_suivant(tour: Tour) -> None:
    tour.regle(COMMANDE, 2, ecrit=envoi(RAISON_CLE, "refuse"))
    bord(tour)
    tour.regle(COMMANDE, 0)
    bord(tour)
    tour.regle(COMMANDE, 2, ecrit=envoi(RAISON_CLE, "refuse"))
    bord(tour)
    assert len(tour.alertes()) == 2


@pytest.mark.parametrize("code", [1, 4, 9], ids=["panne", "site-indisponible", "autre-code"])
def test_bord1_codes_1_4_et_autres_comptent_et_le_sixieme_de_suite_alerte(tour: Tour, code: int) -> None:
    tour.regle(COMMANDE, code, ecrit=envoi("délai dépassé", "panne"))
    for n in range(1, 6):
        r = bord(tour)
        assert r.returncode == code and f"l'envoi rend {code}" in r.stderr
        assert tour.alertes() == [] and attente(tour)["bord"]["tours"] == n
    bord(tour)
    assert len(tour.alertes()) == 1 and "délai dépassé" in tour.alertes()[0]
    bord(tour)
    assert len(tour.alertes()) == 1  # une seule tant que l'échec dure


def test_bord1_un_code_0_remet_le_compte_a_zero_et_leve_l_alerte(tour: Tour) -> None:
    tour.regle(COMMANDE, 1)
    for _ in range(6):
        bord(tour)
    assert len(tour.alertes()) == 1
    tour.regle(COMMANDE, 0)
    bord(tour)
    assert "bord" not in attente(tour)
    tour.regle(COMMANDE, 1)
    for _ in range(6):
        bord(tour)
    assert len(tour.alertes()) == 2  # un nouvel échec de six tours alerte de nouveau (Q-B4a-4 : remise à zéro au premier 0)


def test_bord1_plus_de_trois_heures_depuis_le_premier_echec_alertent_avant_le_sixieme(tour: Tour) -> None:
    tour.regle(COMMANDE, 1)
    bord(tour, RECO_HORAIRE_MAINTENANT="2026-11-25T08:10:00+01:00")
    assert tour.alertes() == []
    bord(tour, RECO_HORAIRE_MAINTENANT="2026-11-25T11:11:00+01:00")  # 3 h 01 plus tard : le deuxième échec seulement
    assert len(tour.alertes()) == 1 and "3 h 01" in tour.alertes()[0]


def test_bord1_code_124_la_borne_coupe_le_conteneur_et_compte_comme_un_echec(tour: Tour) -> None:
    tour.regle(COMMANDE, 0, dort=30)
    r = bord(tour, RECO_BORD_ENVOI_BORNE="1")
    assert r.returncode == 124
    assert [a for a in tour.appels() if a.startswith("stop reco-v2-etape-")] != []  # `lancer_etape` arrête le conteneur
    assert attente(tour)["bord"]["tours"] == 1 and tour.alertes() == []


def test_bord1_code_70_une_borne_illisible_alerte_tout_de_suite_sans_lancer_l_envoi(tour: Tour) -> None:
    r = bord(tour, RECO_BORD_ENVOI_BORNE="trois-cents")
    assert r.returncode == 70 and tour.lancements() == [SORTIES, RAPPEL]  # l'étape des sorties a sa propre borne et ne dépend pas de celle de l'envoi
    assert len(tour.alertes()) == 1 and "borne" in tour.alertes()[0]
    assert "bord" not in attente(tour)


def test_bord1_code_75_un_envoi_qui_tourne_refuse_en_le_disant_sans_alerte_ni_compte(tour: Tour) -> None:
    with verrou_tenu(tour.racine / "verrous/bord.lock"):
        r = bord(tour)
    assert r.returncode == 75 and "un envoi tourne" in r.stderr
    assert tour.appels() == [] and tour.alertes() == [] and "bord" not in attente(tour)


def test_bord1_la_borne_vaut_300_secondes_par_defaut_et_se_regle_par_une_variable(tour: Tour) -> None:
    # `timeout` est le seul témoin de la borne : un faux, devant le vrai, note son appel puis le lui passe.
    (tour.d / "timeouts.log").write_text("", encoding="utf-8", newline="\n")
    faux = tour.d / "bin/timeout"
    faux.write_text(f'#!/bin/sh\necho "$*" >> "{tour.d}/timeouts.log"\nexec {shutil.which("timeout")} "$@"\n', encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    bord(tour)
    bord(tour, RECO_BORD_ENVOI_BORNE="7")
    appels = (tour.d / "timeouts.log").read_text(encoding="utf-8").splitlines()
    assert [a.split(" ")[1] for a in appels] == ["300", "270", "120", "7", "270", "120"], appels  # l'envoi, les sorties, le rappel, deux fois  # `--kill-after=… <borne> docker compose run …`


# --- BORD-2 : les verrous (R-1) -------------------------------------------------------------------------------------

def test_bord2_un_tour_qui_tient_l2_ne_bloque_pas_le_bord(tour: Tour) -> None:
    with l2_tenu(tour):
        r = bord(tour)
    assert r.returncode == 0 and tour.lancements() == [COMMANDE, SORTIES, RAPPEL]


def test_bord2_dans_une_fenetre_de_la_v1_l_envoi_part_sans_consulter_la_v1(tour: Tour) -> None:
    r = bord(tour, RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.returncode == 0
    assert tour.appels() == [COMMANDE, SORTIES, RAPPEL]  # ni sonde de la V1, ni arrêt de la relecture, ni `crontab -l`
    assert tour.journal("crontab") == []


def test_bord2_un_tour_lance_pendant_un_bord_n_est_pas_saute(tour: Tour) -> None:
    with verrou_tenu(tour.racine / "verrous/bord.lock"):
        r = tour.lancer()
    assert r.returncode == 0, r.stderr
    assert tour.lancements() != []  # le tour a lancé ses étapes : il n'a pas pris `bord.lock`


def test_bord2_le_bord_ne_prend_ni_l2_ni_l3_ni_le_verrou_de_la_v1(tour: Tour) -> None:
    bord(tour)
    assert sorted(p.name for p in (tour.racine / "verrous").iterdir()) == ["bord.lock"]  # ni `tour.lock` (L2) ni le verrou de la chaîne (L3)
    assert tour.journal("crontab") == [] and [a for a in tour.appels() if "sonde-v1" in a] == []  # ni la V1 (L1)


# --- BORD-3 : les alertes du bord vont à Element par `alerter`, comme celles du tour (F2) -------------------------------

def test_bord3_des_clics_remis_par_le_site_alertent_une_fois_avec_leur_nombre(tour: Tour) -> None:
    tour.regle(COMMANDE, 0, ecrit=envoi("2 clics remis sans être appliqués"))
    r = bord(tour)
    assert r.returncode == 0
    assert len(tour.alertes()) == 1 and "2 clics remis sans être appliqués" in tour.alertes()[0]
    bord(tour)
    assert len(tour.alertes()) == 1  # une fois par motif


def test_bord3_un_envoi_sans_clic_ne_dit_rien_et_leve_l_alerte_des_clics(tour: Tour) -> None:
    tour.regle(COMMANDE, 0, ecrit=envoi("1 clic remis sans être appliqué"))
    bord(tour)
    tour.regle(COMMANDE, 0, ecrit=envoi(None))
    bord(tour)
    assert len(tour.alertes()) == 1
    tour.regle(COMMANDE, 0, ecrit=envoi("3 clics remis sans être appliqués"))
    bord(tour)
    assert len(tour.alertes()) == 2  # levée par l'envoi sans clic, donc elle repart


def test_bord3_les_motifs_du_bord_sont_a_part_de_ceux_du_tour(tour: Tour) -> None:
    tour.regle(COMMANDE, 2, ecrit=envoi(RAISON_CLE, "refuse"))
    bord(tour, RECO_V2_ALERTES="")  # le défaut : output/bord/alertes (R-13)
    assert len(list((tour.racine / "output/bord/alertes").iterdir())) == 1
    assert not (tour.racine / "output/tour/alertes").exists()


# --- BORD-4 : la forme du script ----------------------------------------------------------------------------------

def test_bord4_le_script_se_lit_sous_sh_sans_bashisme() -> None:
    exiger_linux("sh")
    r = subprocess.run(["sh", "-n", str(BORD)], capture_output=True, text=True, timeout=DELAI, check=False)
    assert (r.returncode, r.stderr) == (0, "")


def test_bord4_la_borne_est_posee_puis_videe_en_trois_gestes_separes() -> None:
    # R-11 : sous dash, `ETAPE_BORNE=300 lancer_etape …` laisse la variable posée après l'appel ; un second `lancer_etape` du même script la
    # garderait. Un test de comportement ne le voit pas (le script n'a qu'un appel) : la forme est donc gardée telle quelle.
    texte = BORD.read_text(encoding="utf-8")
    assert ("ETAPE_BORNE=${RECO_BORD_ENVOI_BORNE:-300}; ETAPE_SUFFIXE=envoi; lancer_etape bord python bord_envoi.py; rc=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=\n") in texte


def test_bord4_le_script_n_appelle_pas_les_gardes_de_l_hote() -> None:
    sans_commentaires = "\n".join(ligne for ligne in BORD.read_text(encoding="utf-8").splitlines() if not ligne.lstrip().startswith("#"))
    assert "gardes_hote" not in sans_commentaires and "prendre_l2" not in sans_commentaires


# --- BORD-5 : revue de BV-4a, tour 1, constats 2 et 3 -------------------------------------------------------------------
# Table des alertes du script (F10) : le motif, quand il part, quand il se lève (les autres codes ne disent rien de lui).
#   bord-borne   code 70                              tout code d'un envoi lancé (la borne se lisait) ; le 75 sort avant
#   bord-refus   code 2                               code 0 (le site a gardé) ; ni 1, 3, 4 ni les coupures : aucun verdict
#   bord-echecs  6e échec de suite ou après 3 h       code 0 (`attente_remettre`) ; le 2 n'y touche pas : l'envoi n'est pas gardé
#   bord-clics   code 0 avec « clic » dans la raison  code 0 sans clic ; les autres codes ne disent rien des clics

def borne_alertes(tour: Tour) -> list[str]:
    return [a for a in tour.alertes() if "borne" in a]


@pytest.mark.parametrize("code", [0, 1, 2, 3, 4, 9], ids=["garde", "panne", "refus", "sans-cle", "indisponible", "autre"])
def test_bord5_un_envoi_lance_apres_une_borne_illisible_leve_l_alerte_de_la_borne(tour: Tour, code: int) -> None:
    bord(tour, RECO_BORD_ENVOI_BORNE="trois-cents")
    assert len(borne_alertes(tour)) == 1
    tour.regle(COMMANDE, code)
    bord(tour)  # la borne se lit : l'alerte n'a plus lieu d'être
    bord(tour, RECO_BORD_ENVOI_BORNE="trois-cents")
    assert len(borne_alertes(tour)) == 2  # sans la levée, le motif resterait marqué et la seconde alerte ne partirait pas


def test_bord5_un_refus_qui_ne_vient_pas_de_ce_passage_n_est_pas_cite_dans_l_alerte(tour: Tour) -> None:
    # Le code 2 de ce passage n'a pas réécrit `envoi.json` (plantage avant `_fin`) : celui d'hier ne parle pas pour lui.
    ancien = tour.racine / "output/bord/envoi.json"
    ancien.parent.mkdir(parents=True)
    ancien.write_text(envoi_texte("raison d'un autre passage", "refuse", UN_AUTRE_PASSAGE), encoding="utf-8", newline="\n")
    tour.regle(COMMANDE, 2)
    r = bord(tour)
    assert r.returncode == 2 and "raison d'un autre passage" not in r.stderr
    assert len(tour.alertes()) == 1 and "raison d'un autre passage" not in tour.alertes()[0] and "raison illisible" in tour.alertes()[0]


def test_bord5_un_code_0_qui_n_a_pas_reecrit_envoi_json_n_alerte_pas_des_clics_d_un_passage_precedent(tour: Tour) -> None:
    ancien = tour.racine / "output/bord/envoi.json"
    ancien.parent.mkdir(parents=True)
    ancien.write_text(envoi_texte("2 clics remis sans être appliqués", "ok", UN_AUTRE_PASSAGE), encoding="utf-8", newline="\n")
    r = bord(tour)
    assert r.returncode == 0 and tour.alertes() == []


def test_bord5_un_echec_qui_n_a_pas_reecrit_envoi_json_cite_une_raison_illisible_et_non_celle_d_avant(tour: Tour) -> None:
    ancien = tour.racine / "output/bord/envoi.json"
    ancien.parent.mkdir(parents=True)
    ancien.write_text(envoi_texte("raison d'un autre passage", "panne", UN_AUTRE_PASSAGE), encoding="utf-8", newline="\n")
    tour.regle(COMMANDE, 1)  # un plantage qui n'a rien noté
    for _ in range(6):
        bord(tour)
    assert len(tour.alertes()) == 1 and "raison d'un autre passage" not in tour.alertes()[0] and "raison illisible" in tour.alertes()[0]


@pytest.mark.parametrize("passage", ["", 42, None], ids=["vide", "nombre", "absent"])
def test_bord5_un_passage_illisible_dans_envoi_json_vaut_une_raison_ignoree(tour: Tour, passage: str | int | None) -> None:
    ancien = tour.racine / "output/bord/envoi.json"
    ancien.parent.mkdir(parents=True)
    corps = {"etat": "refuse", "quand": QUAND, "raison": "raison sans passage fiable"} | ({} if passage is None else {"passage": passage})
    ancien.write_text(json.dumps(corps) + "\n", encoding="utf-8", newline="\n")
    tour.regle(COMMANDE, 2)
    bord(tour)
    assert len(tour.alertes()) == 1 and "raison sans passage fiable" not in tour.alertes()[0]


# --- BORD-6 : revue de BV-4a, dernier tour, constat 8 : le passage, et non l'horloge, dit de quel envoi est `envoi.json` --------
# Avant : `quand` (l'horloge du conteneur) comparé à l'instant de lancement pris par `horaire.maintenant()` (qui suit
# `RECO_HORAIRE_MAINTENANT`). Posée dans le futur, la variable faisait ignorer la raison de CE passage ; dans le passé, elle faisait
# citer celle d'un passage précédent. Maintenant : l'identifiant de l'envoi est posé par le shell et relu dans `envoi.json`.

@pytest.mark.parametrize("horloge", [DANS_LE_FUTUR, DANS_LE_PASSE], ids=["horloge-dans-le-futur", "horloge-dans-le-passe"])
def test_bord6_la_raison_de_ce_passage_est_citee_quelle_que_soit_l_horloge_du_shell(tour: Tour, horloge: str) -> None:
    tour.regle(COMMANDE, 2, ecrit=envoi(RAISON_CLE, "refuse"))
    bord(tour, RECO_HORAIRE_MAINTENANT=horloge)
    assert len(tour.alertes()) == 1 and RAISON_CLE in tour.alertes()[0]


@pytest.mark.parametrize("horloge", [DANS_LE_FUTUR, DANS_LE_PASSE], ids=["horloge-dans-le-futur", "horloge-dans-le-passe"])
def test_bord6_la_raison_d_un_autre_passage_est_ignoree_quelle_que_soit_l_horloge_du_shell(tour: Tour, horloge: str) -> None:
    ancien = tour.racine / "output/bord/envoi.json"
    ancien.parent.mkdir(parents=True)
    ancien.write_text(envoi_texte("raison d'un autre passage", "refuse", UN_AUTRE_PASSAGE), encoding="utf-8", newline="\n")
    tour.regle(COMMANDE, 2)  # un plantage qui n'a rien noté : le `quand` de l'ancien (2026) est après une horloge de 2020
    bord(tour, RECO_HORAIRE_MAINTENANT=horloge)
    assert len(tour.alertes()) == 1 and "raison d'un autre passage" not in tour.alertes()[0]


def test_bord6_l_envoi_recoit_l_identifiant_du_passage_par_son_environnement(tour: Tour) -> None:
    tour.regle(COMMANDE, 0, ecrit={"output/bord/passage-vu.txt": "{PASSAGE}"})
    bord(tour)
    vu = (tour.racine / "output/bord/passage-vu.txt").read_text(encoding="utf-8")
    assert re.fullmatch(r"bord-\d+-\d+", vu), vu  # `bord-<processus du script>-<secondes>`, jamais l'horloge de `RECO_HORAIRE_MAINTENANT`


# --- BORD-7 : revue de BV-4a, dernier tour, constat 3 : code 5 (le site a gardé, une note locale ne s'écrit pas) -------------
# Table d'états du script pour le code 5 (F10) :
#   compte des échecs (attente.json)  inchangé : ce n'est pas un échec, et ce n'est pas non plus un succès complet
#   alerte `bord-echecs`              ni levée ni posée
#   alerte `bord-note`                posée une fois par motif ; levée par un code 0 ; un autre code ne la touche pas
#   code rendu                        5, tel quel

def note_alertes(tour: Tour) -> list[str]:
    return [a for a in tour.alertes() if "note locale" in a]


def test_bord7_code_5_ne_compte_pas_d_echec_n_alerte_pas_d_echecs_et_alerte_la_note_une_fois(tour: Tour) -> None:
    tour.regle(COMMANDE, 5)
    for _ in range(7):
        r = bord(tour)
        assert r.returncode == 5
    assert "bord" not in attente(tour)  # sept codes 5 de suite : ni compte, ni alerte d'échec
    assert len(tour.alertes()) == 1 and len(note_alertes(tour)) == 1  # une fois par motif


def test_bord7_code_5_laisse_le_compte_des_echecs_comme_il_est(tour: Tour) -> None:
    tour.regle(COMMANDE, 1)
    bord(tour)
    bord(tour)
    tour.regle(COMMANDE, 5)
    bord(tour)
    assert attente(tour)["bord"]["tours"] == 2  # ni remis à zéro (pas un succès complet), ni augmenté (pas un échec)


def test_bord7_un_code_0_leve_l_alerte_de_la_note_qui_repart_au_code_5_suivant(tour: Tour) -> None:
    tour.regle(COMMANDE, 5)
    bord(tour)
    tour.regle(COMMANDE, 0)
    bord(tour)
    tour.regle(COMMANDE, 5)
    bord(tour)
    assert len(note_alertes(tour)) == 2


@pytest.mark.parametrize("code", [1, 2, 4], ids=["panne", "refus", "indisponible"])
def test_bord7_un_autre_code_ne_leve_pas_l_alerte_de_la_note(tour: Tour, code: int) -> None:
    tour.regle(COMMANDE, 5)
    bord(tour)
    tour.regle(COMMANDE, code)
    bord(tour)
    tour.regle(COMMANDE, 5)
    bord(tour)
    assert len(note_alertes(tour)) == 1
