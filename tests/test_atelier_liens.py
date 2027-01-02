"""LIENS-1 à LIENS-6 : `deploy/venus-v2/liens-v2.sh`, le contrôle hebdomadaire des liens morts du site de la V2 (BV-4b-3, T4 de BV-4b-2 ;
« Q-B4b-2 A » d'Étienne, 9/12/2026 ; plan de BV-4b, § 4 et § 6 ; constats 10 et 15 de sa relecture). Le banc du tour (`atelier_tour_banc.py` :
faux `docker`, `curl`, `crontab`, vrais `flock`) joue le vrai script sous `sh`. La commande du conteneur est la règle `liens` du faux `docker` :
le service du compose, sans le nom du conteneur. Ce que le conteneur écrit (la lecture du site, la sonde, le rapport) est joué par
`test_atelier_liens_conteneur.py`. Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import signal
import subprocess
import time
from itertools import permutations
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import Tour, nouveau_tour, verrou_tenu
from test_atelier_commun import DELAI, HOTE
from test_sauvegarde_instantane_script import signaux_par_defaut

LIENS = HOTE / "liens-v2.sh"
COMMANDE = "liens"  # le service du compose, sans le nom du conteneur
SITE_ILLISIBLE = 22  # le code de `liens-conteneur.sh` quand le site en service ne se lit pas
# La ligne de la crontab, telle que le script la documente en tête (Q-B4b-2 A : la nuit du dimanche au lundi, hors de la copie de nuit de
# venus à 3 h 30 et du contrôle de la V1 le lundi à 3 h 17, qui dure 22 minutes) ; `<racine>` : la racine de la V2 sur l'hôte.
LIGNE_CRONTAB = ("15 1 * * 1 RECO_V2_RACINE=<racine> RECO_V2_ENV_SALON=<racine>/env/publieur.env "
                 "<racine>/hote/courant/deploy/venus-v2/liens-v2.sh >> <racine>/journaux/liens.log 2>&1")


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def liens(tour: Tour, **plus: str) -> subprocess.CompletedProcess[str]:
    return tour.lancer(script=LIENS, **plus)


def rapports(tour: Tour) -> list[str]:
    """Ce que le passage a écrit de son résultat sous `output/liens` : un rapport, un état. Les alertes (`alertes/`) n'en sont pas."""
    dossier = tour.racine / "output/liens"
    return sorted(p.name for p in dossier.iterdir() if p.is_file()) if dossier.exists() else []


# --- LIENS-1 : un test par code du conteneur, de la borne (124) et du verrou (75) ----------------------------------------------

def test_liens1_code_0_le_conteneur_tourne_une_fois_sans_alerte_ni_message(tour: Tour) -> None:
    r = liens(tour)
    assert r.returncode == 0, r.stderr
    assert tour.lancements() == [COMMANDE]  # un seul conteneur : la lecture du site et la sonde sont dans le même
    assert tour.alertes() == [] and tour.journal("curl") == []  # le /bord porte le signal, aucun message de plus


def test_liens1_code_22_le_site_ne_se_lit_pas_alerte_une_fois_et_rien_n_est_ecrit(tour: Tour) -> None:
    tour.regle(COMMANDE, SITE_ILLISIBLE)
    r = liens(tour)
    assert r.returncode == SITE_ILLISIBLE and "ne se lit pas" in r.stderr
    assert len(tour.alertes()) == 1 and "n'a pas pu lire le site" in tour.alertes()[0]
    assert rapports(tour) == []
    liens(tour)
    assert len(tour.alertes()) == 1  # une fois par motif


@pytest.mark.parametrize("code", [1, 20, 21, 125, 137], ids=["plantage", "ancien-code", "non-publie", "docker", "tue-avant-la-borne"])
def test_liens1_un_autre_code_est_une_panne_de_la_sonde_avec_son_code_dans_l_alerte(tour: Tour, code: int) -> None:
    tour.regle(COMMANDE, code)
    r = liens(tour)
    assert r.returncode == code
    assert len(tour.alertes()) == 1 and f"code {code}" in tour.alertes()[0] and "lire le site" not in tour.alertes()[0]
    assert rapports(tour) == []


def test_liens1_code_23_l_adresse_du_site_manque_alerte_en_nommant_la_variable(tour: Tour) -> None:
    """Revue, constat 2 : `RECO_V2_SITE_URL` absente ne bloque plus tout le compose, le conteneur la refuse et l'alerte dit laquelle manque."""
    tour.regle(COMMANDE, 23)
    r = liens(tour)
    assert r.returncode == 23 and "RECO_V2_SITE_URL" in r.stderr
    assert len(tour.alertes()) == 1 and "RECO_V2_SITE_URL" in tour.alertes()[0] and "code 23" in tour.alertes()[0]
    assert rapports(tour) == []


def test_liens1_code_24_le_rapport_est_publie_mais_pas_l_etat_l_alerte_dit_que_les_morts_reviendront_nouveaux(tour: Tour) -> None:
    """Revue, tour 2, constat 3 (décision du 9/12/2026 : le doublon plutôt que la perte) : l'état se renomme en dernier ; s'il échoue seul, le rapport
    est publié, donc le message ne dit pas « aucun rapport n'a été écrit » ; il dit la conséquence, les morts de la semaine reviendront « nouveaux »."""
    tour.regle(COMMANDE, 24)
    r = liens(tour)
    assert r.returncode == 24
    assert len(tour.alertes()) == 1
    alerte = tour.alertes()[0]
    assert "code 24" in alerte and "reviendront" in alerte and "nouveaux" in alerte and "aucun rapport n'a été écrit" not in alerte, alerte


def test_liens1_code_124_la_borne_coupe_le_conteneur_alerte_et_ne_laisse_aucun_rapport(tour: Tour) -> None:
    tour.regle(COMMANDE, 0, dort=30)
    r = liens(tour, RECO_LIENS_BORNE="1")
    assert r.returncode == 124
    assert [a for a in tour.appels() if re.fullmatch(r"stop reco-v2-etape-\d+-liens", a)] != []  # `lancer_etape` arrête le conteneur
    assert len(tour.alertes()) == 1 and "borne" in tour.alertes()[0]
    assert rapports(tour) == []


def test_liens1_un_137_apres_la_borne_est_une_coupure_et_non_une_panne(tour: Tour) -> None:
    """Revue, tour 2, constat 4 (F2) : `timeout --kill-after` rend 137 quand il a dû tuer le client ; passé la borne c'est la coupure, et c'est
    `lancer_etape` (`ETAPE_COUPEE`) qui le dit, pas une durée recalculée par le script. Un faux `timeout` rend 137 après 2 s, pour une borne de 1 s."""
    faux = tour.d / "bin/timeout"
    faux.write_text("#!/bin/sh\nsleep 2\nexit 137\n", encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    r = liens(tour, RECO_LIENS_BORNE="1")
    assert r.returncode == 124 and "coupé par sa borne" in r.stderr
    assert len(tour.alertes()) == 1 and "borne" in tour.alertes()[0] and "code 137" not in tour.alertes()[0]
    assert [a for a in tour.appels() if re.fullmatch(r"stop reco-v2-etape-\d+-liens", a)] != []


def test_liens1_un_verrou_impossible_a_prendre_alerte_au_lieu_de_se_taire(tour: Tour) -> None:
    """Revue, tour 2, constat 2 : une tâche hebdomadaire muette laisserait le /bord sur un vieux rapport. Un dossier à la place de `liens.lock` : le
    fichier ne s'ouvre pas (code 3 de `prendre_verrou`), ce que même `root` ne peut pas contourner."""
    (tour.racine / "verrous/liens.lock").mkdir()
    r = liens(tour)
    assert r.returncode == 3 and "liens.lock impossible à prendre (code 3)" in r.stderr
    assert len(tour.alertes()) == 1 and "liens.lock impossible à prendre (code 3)" in tour.alertes()[0]
    assert tour.appels() == []  # aucun conteneur lancé


def test_liens1_un_succes_leve_l_alerte_qui_repart_a_la_panne_suivante(tour: Tour) -> None:
    tour.regle(COMMANDE, SITE_ILLISIBLE)
    liens(tour)
    tour.regle(COMMANDE, 0)
    liens(tour)
    tour.regle(COMMANDE, SITE_ILLISIBLE)
    liens(tour)
    assert len(tour.alertes()) == 2  # levée par le code 0, donc elle repart


def test_liens1_une_panne_d_une_autre_nature_leve_l_alerte_precedente_qui_repart_si_la_premiere_revient(tour: Tour) -> None:
    tour.regle(COMMANDE, SITE_ILLISIBLE)
    liens(tour)  # « lire le site »
    tour.regle(COMMANDE, 1)
    liens(tour)  # « code 1 » : une autre panne, la précédente est levée
    tour.regle(COMMANDE, SITE_ILLISIBLE)
    liens(tour)  # « lire le site » revient : elle repart
    assert [("lire le site" in a, "code 1" in a) for a in tour.alertes()] == [(True, False), (False, True), (True, False)]


def test_liens1_code_75_un_controle_tourne_deja_refuse_sans_alerte_ni_conteneur(tour: Tour) -> None:
    with verrou_tenu(tour.racine / "verrous/liens.lock"):
        r = liens(tour)
    assert r.returncode == 75 and "un contrôle des liens tourne" in r.stderr
    assert tour.appels() == [] and tour.alertes() == []


def test_liens1_la_borne_vaut_3600_secondes_par_defaut_et_se_regle_par_une_variable(tour: Tour) -> None:
    # `timeout` est le seul témoin de la borne : un faux, devant le vrai, note son appel puis le lui passe.
    (tour.d / "timeouts.log").write_text("", encoding="utf-8", newline="\n")
    faux = tour.d / "bin/timeout"
    faux.write_text(f'#!/bin/sh\necho "$*" >> "{tour.d}/timeouts.log"\nexec {shutil.which("timeout")} "$@"\n', encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    liens(tour)
    liens(tour, RECO_LIENS_BORNE="7")
    appels = (tour.d / "timeouts.log").read_text(encoding="utf-8").splitlines()
    assert [a.split(" ")[1] for a in appels] == ["3600", "7"], appels  # `--kill-after=… <borne> docker compose run …`


# --- LIENS-2 : une borne fausse rend 2 avant tout, et le dit -----------------------------------------------------------------

@pytest.mark.parametrize("borne", ["trois-cents", "0", "030", "-5", "1.5", "1h"], ids=["mots", "zero", "zero-en-tete", "negative", "decimale", "unite"])
def test_liens2_une_borne_fausse_rend_2_alerte_et_ne_lance_rien(tour: Tour, borne: str) -> None:
    r = liens(tour, RECO_LIENS_BORNE=borne)
    assert r.returncode == 2 and "RECO_LIENS_BORNE" in r.stderr
    assert tour.appels() == [] and len(tour.alertes()) == 1 and "RECO_LIENS_BORNE" in tour.alertes()[0]
    assert rapports(tour) == []


def test_liens2_une_borne_corrigee_leve_l_alerte_de_la_borne(tour: Tour) -> None:
    liens(tour, RECO_LIENS_BORNE="trois-cents")
    liens(tour)
    liens(tour, RECO_LIENS_BORNE="trois-cents")
    assert len(tour.alertes()) == 2  # sans la levée, le motif resterait marqué et la seconde alerte ne partirait pas


# --- LIENS-3 : les verrous -------------------------------------------------------------------------------------------------

def test_liens3_le_controle_ne_prend_ni_l2_ni_l3_ni_le_verrou_de_la_v1(tour: Tour) -> None:
    r = liens(tour, RECO_HORAIRE_MAINTENANT="2026-11-27T11:05:00+01:00")  # dans une fenêtre de la V1 : il part quand même
    assert r.returncode == 0
    assert sorted(p.name for p in (tour.racine / "verrous").iterdir()) == ["liens.lock"]  # ni `tour.lock` (L2) ni le verrou de la chaîne (L3)
    assert tour.journal("crontab") == [] and [a for a in tour.appels() if "sonde-v1" in a] == []  # ni la V1 (L1)


def test_liens3_un_tour_ou_un_bord_en_cours_ne_bloquent_pas_le_controle(tour: Tour) -> None:
    with verrou_tenu(tour.racine / "verrous/tour.lock"), verrou_tenu(tour.racine / "verrous/bord.lock"):
        r = liens(tour)
    assert r.returncode == 0 and tour.lancements() == [COMMANDE]


# --- LIENS-4 : un signal arrête le conteneur et ne laisse rien -------------------------------------------------------------

@pytest.mark.parametrize("signal_, code", [(signal.SIGHUP, 129), (signal.SIGINT, 130), (signal.SIGTERM, 143)], ids=["HUP", "INT", "TERM"])
def test_liens4_un_signal_pendant_le_controle_arrete_le_conteneur_sans_alerte_ni_rapport(tour: Tour, signal_: int, code: int) -> None:
    """Le conteneur dort 4 s (un faux `docker` qui ne se laisse pas arrêter) : un script qui attendrait sa fin avant de traiter le signal, ou
    qui ne ferait pas `docker stop`, ne rendrait pas la main aussitôt (dash ne traite un signal qu'à la fin de la commande en cours)."""
    tour.regle(COMMANDE, 0, dort=4)
    (tour.d / "regles.json").write_text(json.dumps(tour.regles), encoding="utf-8", newline="\n")
    for nom in ("compteurs.json", "docker.log"):
        (tour.d / nom).unlink(missing_ok=True)
    with signaux_par_defaut():
        p = subprocess.Popen(["sh", str(LIENS)], env=tour.env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        fin = time.monotonic() + 30
        while not any(a.startswith("compose run") for a in tour.journal()) and time.monotonic() < fin:
            time.sleep(0.05)
        debut = time.monotonic()
        p.send_signal(signal_)
        p.wait(timeout=30)
        assert time.monotonic() - debut < 3.5, "le script a attendu la fin du conteneur"  # 4 s de sommeil, marge large des deux côtés (F15)
    finally:
        try:
            os.killpg(p.pid, signal.SIGKILL)  # le faux conteneur ne reste pas orphelin
        except ProcessLookupError:
            pass
    assert p.returncode == code
    assert [a for a in tour.appels() if re.fullmatch(r"stop reco-v2-etape-\d+-liens", a)] != []
    assert tour.alertes() == [] and rapports(tour) == []


# --- LIENS-5 : la forme du script --------------------------------------------------------------------------------------------

def test_liens5_le_script_se_lit_sous_sh_sans_bashisme() -> None:
    exiger_linux("sh")
    r = subprocess.run(["sh", "-n", str(LIENS)], capture_output=True, text=True, timeout=DELAI, check=False)
    assert (r.returncode, r.stderr) == (0, "")


def test_liens5_la_borne_est_posee_puis_videe_en_gestes_separes() -> None:
    # R-11 : sous dash, `ETAPE_BORNE=… lancer_etape …` laisse la variable posée après l'appel. La forme est gardée telle quelle : la borne
    # se pose, le conteneur part en fond sans le descripteur du verrou (un `kill -9` du script ne laisse pas un fils qui le tienne) pour que le
    # signal puisse l'interrompre, puis les deux variables se vident. Le sous-shell perd `ETAPE_COUPEE` : il sort avec 124 quand la borne a coupé
    # (revue, tour 2, constat 4, F2 : la règle est celle de `lancer_etape`, le script ne la recalcule pas).
    texte = LIENS.read_text(encoding="utf-8")
    assert ("ETAPE_BORNE=$BORNE; ETAPE_SUFFIXE=liens; ( exec 3>&-; lancer_etape liens; rc=$?; [ \"$ETAPE_COUPEE\" != 1 ] || rc=124; exit \"$rc\" ) "
            "& ETAPE_PID=$!; ETAPE_BORNE=; ETAPE_SUFFIXE=\n" in texte)


def test_liens5_le_script_ne_recalcule_pas_la_regle_de_la_borne_de_lancer_etape() -> None:
    sans_commentaires = "\n".join(ligne for ligne in LIENS.read_text(encoding="utf-8").splitlines() if not ligne.lstrip().startswith("#"))
    assert "duree" not in sans_commentaires and "DEBUT" not in sans_commentaires and "ETAPE_COUPEE" in sans_commentaires


def test_liens5_le_script_n_appelle_pas_les_gardes_de_l_hote() -> None:
    sans_commentaires = "\n".join(ligne for ligne in LIENS.read_text(encoding="utf-8").splitlines() if not ligne.lstrip().startswith("#"))
    assert "gardes_hote" not in sans_commentaires and "prendre_l2" not in sans_commentaires


def test_liens5_l_en_tete_cite_la_decision_qui_l_a_voulu() -> None:
    assert "Q-B4b-2 A" in LIENS.read_text(encoding="utf-8")


# --- LIENS-6 : la ligne de crontab, au caractère près, et l'heure qu'elle dit ----------------------------------------------

def ligne_documentee() -> str:
    lignes = [m.group(1) for m in (re.fullmatch(r"#\s+crontab\s*:\s+`(.+)`", x) for x in LIENS.read_text(encoding="utf-8").splitlines()) if m]
    assert len(lignes) == 1, lignes
    return lignes[0]


def test_liens6_la_ligne_de_crontab_du_script_est_celle_qu_on_installe_au_caractere_pres() -> None:
    assert ligne_documentee() == LIGNE_CRONTAB


def test_liens6_le_controle_part_le_lundi_a_1_h_15_et_finit_avant_celui_de_la_v1_et_la_copie_de_nuit() -> None:
    minute, heure, jour_du_mois, mois, jour_de_semaine = ligne_documentee().split()[:5]
    assert (minute, heure, jour_du_mois, mois, jour_de_semaine) == ("15", "1", "*", "*", "1")  # le lundi, la nuit du dimanche au lundi
    fin = int(heure) * 3600 + int(minute) * 60 + 3600 + 60  # la borne de 3 600 s, puis le délai de grâce de 60 s
    assert fin < 3 * 3600 + 17 * 60  # le contrôle de la V1, le lundi à 3 h 17, et la copie de venus à 3 h 30 : la borne pleine finit avant


def test_liens6_t0_accepte_la_crontab_qui_porte_la_ligne_sans_la_prendre_pour_une_ligne_de_la_v1() -> None:
    from test_atelier_horaire import CRONTAB_BONNE, lancer

    ligne = LIGNE_CRONTAB.replace("<racine>", "/srv/essai/docker/reco-v2")
    assert ligne in CRONTAB_BONNE.splitlines()  # la crontab des tests d'horaire porte la ligne, au caractère près
    r = lancer("crontab-v1", entree=CRONTAB_BONNE)
    assert (r.returncode, r.stdout) == (0, "")


def mode_dans_l_index(script: Path) -> str:
    """Le mode git du script (`100755`), lu dans l'index : le disque d'un poste Windows dit toujours « exécutable » ou jamais. Sans dépôt
    (l'arbre que `pytest-acer.sh` envoie par `git archive`), le mode du fichier extrait est celui de l'index."""
    r = subprocess.run(["git", "ls-files", "-s", "--", script.name], cwd=script.parent, capture_output=True, text=True, check=False)
    if r.returncode == 0 and r.stdout:
        return r.stdout.split()[0]
    return "100755" if script.stat().st_mode & 0o111 else "100644"


def test_liens6_chaque_script_que_la_crontab_lance_directement_est_executable_dans_l_index_git() -> None:
    """Un script en 100644 que cron appelle rend 126 (« Permission denied ») sans alerte : le /bord reste « inconnu » (BV-4b-3, revue, tour 1,
    constat 1 : `liens-v2.sh` était en 100644). Le bloc des lignes de la V2 est celui que les tests d'horaire connaissent."""
    from test_atelier_horaire import CRONTAB_BONNE

    appeles = sorted({Path(m.group(1)).name for ligne in CRONTAB_BONNE.splitlines() if "/reco-v2/" in ligne
                      for m in re.finditer(r"(\S+\.sh)(?=\s|$)", ligne)})
    assert appeles == ["bord-v2.sh", "liens-v2.sh", "tour-v2.sh"]  # une ligne de plus dans ce bloc doit être jugée ici aussi
    assert {n: mode_dans_l_index(HOTE / n) for n in appeles} == {n: "100755" for n in appeles}


# --- LIENS-7 : le verrou, les dossiers et le signal (BV-4b-3, mutations P15 à P18 et P32 survivantes) --------------------------------

DORT = 8  # secondes que dort le faux conteneur : bien plus que les attentes qui suivent (F15, marge large des deux côtés)


def demarrer_pendant_que_le_conteneur_dort(tour: Tour) -> subprocess.Popen[bytes]:
    """Lance le script (nouvelle session) et rend la main quand le faux conteneur dort ; l'appelant arrête le groupe avec `arreter_le_groupe`."""
    tour.regle(COMMANDE, 0, dort=DORT)
    (tour.d / "regles.json").write_text(json.dumps(tour.regles), encoding="utf-8", newline="\n")
    for nom in ("compteurs.json", "docker.log"):
        (tour.d / nom).unlink(missing_ok=True)
    with signaux_par_defaut():
        p = subprocess.Popen(["sh", str(LIENS)], env=tour.env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    fin = time.monotonic() + 30
    while not any(a.startswith("compose run") for a in tour.journal()) and time.monotonic() < fin:
        time.sleep(0.05)
    return p


def arreter_le_groupe(p: subprocess.Popen[bytes]) -> None:
    try:
        os.killpg(p.pid, signal.SIGKILL)  # le faux conteneur ne reste pas orphelin
    except ProcessLookupError:
        pass


def shells_vivants_de_la_session(session: int) -> list[int]:
    """Les processus `sh` non terminés de cette session, lus dans `/proc` : le script et son sous-shell du fond, pas `timeout` ni le faux conteneur."""
    trouves = []
    for dossier in Path("/proc").iterdir():
        if not dossier.name.isdigit():
            continue
        try:
            stat = (dossier / "stat").read_text(encoding="utf-8")
        except OSError:
            continue  # le processus a fini entre-temps
        nom = stat[stat.index("(") + 1:stat.rindex(")")]
        etat, _pere, _groupe, sid = stat[stat.rindex(")") + 2:].split()[:4]
        if nom == "sh" and sid == str(session) and etat != "Z":
            trouves.append(int(dossier.name))
    return trouves


def test_liens7_un_kill_9_du_script_ne_laisse_aucun_fils_qui_garde_le_verrou(tour: Tour) -> None:
    """Le verrou est sur le descripteur 3, que le sous-shell du fond ferme (`exec 3>&-`) : sur un autre numéro, le fond et le conteneur en hériteraient
    et `liens.lock` resterait pris jusqu'à la fin du conteneur (une heure au plus), le contrôle suivant se disant « un contrôle tourne »."""
    p = demarrer_pendant_que_le_conteneur_dort(tour)
    try:
        p.kill()
        p.wait(timeout=10)
        libre = subprocess.run(["flock", "-n", str(tour.racine / "verrous/liens.lock"), "true"], check=False, timeout=DELAI)
        assert libre.returncode == 0  # le verrou est rendu alors que le faux conteneur dort encore
    finally:
        arreter_le_groupe(p)


def test_liens7_un_signal_tue_aussi_le_sous_shell_du_fond_et_ne_laisse_aucun_shell(tour: Tour) -> None:
    """Le conteneur d'essai ne se laisse pas arrêter par `docker stop` : seul le `kill` du script termine le sous-shell qui l'attend."""
    p = demarrer_pendant_que_le_conteneur_dort(tour)
    try:
        assert len(shells_vivants_de_la_session(p.pid)) == 2  # le script et son sous-shell du fond
        p.send_signal(signal.SIGTERM)
        assert p.wait(timeout=10) == 143
        fin = time.monotonic() + 3  # le sous-shell meurt à l'instant ; le conteneur dort encore (8 s)
        while shells_vivants_de_la_session(p.pid) and time.monotonic() < fin:
            time.sleep(0.05)
        assert shells_vivants_de_la_session(p.pid) == []
    finally:
        arreter_le_groupe(p)


def test_liens7_le_dossier_monte_dans_le_conteneur_est_cree_par_le_script(tour: Tour) -> None:
    """Sans lui, Docker créerait `output/liens` en root au premier montage, et le conteneur en 1000 n'y écrirait plus."""
    assert not (tour.racine / "output/liens").exists()
    assert liens(tour).returncode == 0
    assert (tour.racine / "output/liens").is_dir()


def test_liens7_le_dossier_des_verrous_est_cree_par_le_script(tour: Tour) -> None:
    (tour.racine / "verrous").rmdir()  # le banc le crée d'avance, vide
    r = liens(tour)
    assert r.returncode == 0, r.stderr
    assert (tour.racine / "verrous/liens.lock").is_file()


def test_liens7_le_script_se_place_dans_le_dossier_du_compose_avant_de_lancer_docker(tour: Tour, monkeypatch: pytest.MonkeyPatch) -> None:
    """`docker compose run` cherche `compose.yml` dans le dossier courant : le faux `docker` note le sien à chaque appel."""
    docker = tour.d / "bin/docker"
    docker.write_text(docker.read_text(encoding="utf-8").replace("\n", f"\npwd -P >> {tour.d}/dossiers.log\n", 1), encoding="utf-8", newline="\n")
    monkeypatch.chdir(tour.d)  # un dossier qui n'est pas celui des scripts
    assert liens(tour).returncode == 0
    dossiers = (tour.d / "dossiers.log").read_text(encoding="utf-8").splitlines()
    assert dossiers != [] and set(dossiers) == {os.path.realpath(HOTE)}


# --- LIENS-8 : une panne lève les alertes des autres natures, un succès les lève toutes (mutations P36, P37, P42, P43, P46) -----------

MOTS = {"site": "n'a pas pu lire le site", "coupe": "a dépassé sa borne", "panne": "a échoué (code 1)"}  # ce que dit l'alerte de chaque nature


def passer(tour: Tour, nature: str) -> None:
    """Un passage de cette nature : `site` (code 22), `panne` (code 1), `succes` (0), ou `coupe` (un faux `timeout` rend 124 aussitôt)."""
    coupe = tour.d / "timeout.rc"
    coupe.unlink(missing_ok=True)
    if nature == "coupe":
        coupe.write_text("124\n", encoding="utf-8", newline="\n")
    else:
        tour.regle(COMMANDE, {"site": SITE_ILLISIBLE, "panne": 1, "succes": 0}[nature])
    liens(tour)


def natures_alertees(tour: Tour) -> list[str]:
    return [next(n for n, mots in MOTS.items() if mots in a) for a in tour.alertes()]


@pytest.fixture
def tour_a_borne_simulee(tour: Tour) -> Tour:
    """Un `timeout` qui rend le code du fichier `timeout.rc` quand il existe, sinon le vrai."""
    faux = tour.d / "bin/timeout"
    faux.write_text(f'#!/bin/sh\n[ ! -f "{tour.d}/timeout.rc" ] || exit "$(cat "{tour.d}/timeout.rc")"\nexec {shutil.which("timeout")} "$@"\n',
                    encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    return tour


@pytest.mark.parametrize("premiere, seconde", list(permutations(["site", "coupe", "panne"], 2)))
def test_liens8_une_panne_d_une_autre_nature_leve_l_alerte_de_chacune_des_autres(tour_a_borne_simulee: Tour, premiere: str, seconde: str) -> None:
    """Chaque nature est alertée, puis une autre panne la lève, donc elle repart quand elle revient : trois alertes, dans cet ordre."""
    for nature in (premiere, seconde, premiere):
        passer(tour_a_borne_simulee, nature)
    assert natures_alertees(tour_a_borne_simulee) == [premiere, seconde, premiere]


@pytest.mark.parametrize("nature", ["site", "coupe", "panne"])
def test_liens8_un_succes_leve_l_alerte_de_chaque_nature_qui_repart_a_la_panne_suivante(tour_a_borne_simulee: Tour, nature: str) -> None:
    for passage in (nature, "succes", nature):
        passer(tour_a_borne_simulee, passage)
    assert natures_alertees(tour_a_borne_simulee) == [nature, nature]
