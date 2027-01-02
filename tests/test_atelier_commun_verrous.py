"""CMN-1 et CMN-2 de PR-SAUVEGARDE (tranche S4 ; plan du 25/11/2026, § 3 E1 à E6 et § 5) : la prise de verrou commune
(`prendre_verrou`), la borne donnée à `lancer_etape` (`ETAPE_BORNE`) et la séquence des verrous de la copie
(`verrous_copie_prendre`, `verrous_copie_rendre`), de `deploy/venus-v2/commun-v2.sh`. Même banc que `test_atelier_commun.py`, de vrais
`flock` : un faux `flock` note chaque prise (arguments et fichier tenu au descripteur) dans le journal de `docker`, puis lance le vrai ;
un faux `docker` note chaque appel et l'état de chaque verrou à l'arrêt et à la relance de la relecture. Ces tests demandent Linux
(`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import json
import re
import shutil
import signal
import subprocess
import time
from pathlib import Path

import pytest

from atelier_deployer_banc import Depot, nouveau_depot
from atelier_linux import exiger_linux
from atelier_tour_banc import MIDI, verrou_tenu
from test_atelier_commun import COMMUN, Banc, q

FAUX_FLOCK = """#!/bin/sh
for d; do :; done
printf 'flock %s -> %s\\n' "$*" "$(basename "$(readlink "/proc/$$/fd/$d")")" >> "$FAUX_JOURNAL"
[ -z "${FAUX_FLOCK_CODE:-}" ] || exit "$FAUX_FLOCK_CODE"
exec "$FLOCK_VRAI" "$@"
"""
# à l'arrêt et à la relance de la relecture : quels verrous sont tenus (un autre processus ne peut pas les prendre)
FAUX_DOCKER = """#!/bin/sh
sonde() { "$FLOCK_VRAI" -n "$RECO_V2_RACINE/$2" true && echo "$1=libre" || echo "$1=tenu"; }
etat() { echo "[$(sonde l2 verrous/tour.lock) $(sonde l3 verrous/etape.lock) $(sonde pub publication/.publication.lock) $(sonde chaine output/.review_pipeline.lock)]"; }
case "$1 $2" in
  "compose stop") printf '%s %s\\n' "$*" "$(etat)" >> "$FAUX_JOURNAL"; case "$*" in *ecoute*) exit "${FAUX_STOP_ECOUTE:-0}" ;; *site*) exit "${FAUX_STOP_SITE:-0}" ;; *) exit "${FAUX_STOP:-0}" ;; esac ;;
  "compose start") printf '%s %s\\n' "$*" "$(etat)" >> "$FAUX_JOURNAL"; case "$*" in *ecoute*) exit "${FAUX_START_ECOUTE:-0}" ;; *site*) exit "${FAUX_START_SITE:-0}" ;; *) exit "${FAUX_START:-0}" ;; esac ;;
  *) printf '%s\\n' "$*" >> "$FAUX_JOURNAL"
     if [ "$1 $2" = "compose ps" ]; then  # `FAUX_ECOUTE_TOURNE` : l'écoute est en marche ; `FAUX_PS` : le code de `ps` (la relecture n'est jamais en marche)
       case "$*" in *ecoute*) [ -z "${FAUX_ECOUTE_TOURNE:-}" ] || echo ecoute-en-marche ;; *site*) [ -z "${FAUX_SITE_TOURNE:-}" ] || echo site-en-marche ;; esac  # `FAUX_SITE_TOURNE` : le site de même
       exit "${FAUX_PS:-0}"
     fi
     if [ "$1 $2" = "compose run" ] && [ -n "${FAUX_DORT:-}" ]; then
       [ -z "${FAUX_SOURD:-}" ] || trap '' TERM
       exec sleep "$FAUX_DORT"
     fi
     exit "${FAUX_RUN:-0}" ;;
esac
"""
TOUS_TENUS_SAUF_LA_CHAINE = "[l2=tenu l3=tenu pub=tenu chaine=libre]"
FICHIERS = ("verrous/tour.lock", "verrous/etape.lock", "publication/.publication.lock", "output/.review_pipeline.lock")


@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed", "flock", "readlink")
    b = Banc(tmp_path)
    for nom, texte in (("flock", FAUX_FLOCK), ("docker", FAUX_DOCKER)):
        (tmp_path / "bin" / nom).write_text(texte, encoding="utf-8", newline="\n")
        (tmp_path / "bin" / nom).chmod(0o755)
    racine = tmp_path / "racine"
    for f in FICHIERS:
        (racine / f).parent.mkdir(parents=True, exist_ok=True)
        (racine / f).touch()
    b.base.update({"RECO_V2_RACINE": str(racine), "FLOCK_VRAI": shutil.which("flock") or "flock"})
    return b


def racine(banc: Banc, fichier: str = "") -> Path:
    return banc.d / "racine" / fichier


def flock_pris(banc: Banc) -> list[str]:
    return [ligne for ligne in banc.journal() if ligne.startswith("flock ")]


# --- CMN-1 : `prendre_verrou <fd> <fichier> [<secondes>]` ----------------------------------------------------------

def test_sauv_cmn1_un_verrou_libre_est_pris_tenu_par_son_descripteur_et_ne_dit_rien(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    r = banc.jouer(f'prendre_verrou 4 {q(str(f))}; echo "rc=$? v=$VERROU_RC fichier=$VERROU_FICHIER"; flock -n {q(str(f))} true; echo "second=$?"')
    assert (r.stdout, r.stderr) == (f"rc=0 v=0 fichier={f}\nsecond=1\n", "")
    assert flock_pris(banc)[0] == "flock -n -E 75 4 -> essai.lock"


def test_sauv_cmn1_sans_attente_un_verrou_pris_rend_75_aussitot_avec_n(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    with verrou_tenu(f):
        r = banc.jouer(f'prendre_verrou 4 {q(str(f))}; echo "rc=$? v=$VERROU_RC"')
        r0 = banc.jouer(f'prendre_verrou 4 {q(str(f))} 0; echo "rc=$?"')
    assert (r.stdout, r.stderr) == ("rc=75 v=75\n", "")
    assert r0.stdout == "rc=75\n"
    assert flock_pris(banc)[0] == "flock -n -E 75 4 -> essai.lock" and flock_pris(banc)[1] == "flock -n -E 75 4 -> essai.lock"


def test_sauv_cmn1_avec_attente_le_verrou_pris_rend_75_apres_l_attente_avec_w(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    with verrou_tenu(f):
        r = banc.jouer(f'prendre_verrou 4 {q(str(f))} 1; echo "rc=$? v=$VERROU_RC pid=[$VERROU_PID]"')
    assert (r.stdout, r.stderr) == ("rc=75 v=75 pid=[]\n", "")
    assert flock_pris(banc) == ["flock -w 1 -E 75 4 -> essai.lock"]


def test_sauv_cmn1_une_attente_de_un_seconde_est_une_attente_et_non_un_essai_sans_attente(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    r = banc.jouer(f'prendre_verrou 4 {q(str(f))} 1; echo "rc=$?"')
    assert r.stdout == "rc=0\n"
    assert flock_pris(banc) == ["flock -w 1 -E 75 4 -> essai.lock"]


def test_sauv_cmn1_un_verrou_rendu_pendant_l_attente_est_pris(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    with verrou_tenu(f, 2):
        r = banc.jouer(f'prendre_verrou 4 {q(str(f))} 40; echo "rc=$?"; flock -n {q(str(f))} true; echo "second=$?"')
    assert r.stdout == "rc=0\nsecond=1\n"


def test_sauv_cmn1_un_fichier_qui_ne_s_ouvre_pas_rend_3_sans_lancer_flock(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    f.mkdir()  # un dossier à la place du fichier
    r = banc.jouer(f'prendre_verrou 4 {q(str(f))} 5; echo "rc=$? v=[$VERROU_RC]"')
    assert (r.stdout, r.stderr) == ("rc=3 v=[]\n", "")
    assert flock_pris(banc) == []


def test_sauv_cmn1_un_flock_en_erreur_rend_4_avec_son_code(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    for attente in ("", " 3"):
        r = banc.jouer(f'prendre_verrou 4 {q(str(f))}{attente}; echo "rc=$? v=$VERROU_RC"', FAUX_FLOCK_CODE="1")
        assert (r.stdout, r.stderr) == ("rc=4 v=1\n", "")


def test_sauv_cmn1_un_signal_pendant_l_attente_est_traite_aussitot_et_l_appelant_peut_arreter_le_flock(banc: Banc) -> None:
    f = racine(banc, "verrous/essai.lock")
    corps = f"trap 'echo signal; kill \"$VERROU_PID\"; exit 143' TERM\nprendre_verrou 4 {q(str(f))} 60; echo \"rc=$?\""
    with verrou_tenu(f):
        p = subprocess.Popen(["sh", "-c", f". {q(str(COMMUN))}\n{corps}"], env=banc.env(), stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True)
        try:
            fin = time.monotonic() + 30
            while not flock_pris(banc) and time.monotonic() < fin:
                time.sleep(0.05)
            p.send_signal(signal.SIGTERM)
            sortie, _ = p.communicate(timeout=30)  # 30 s : la moitié de l'attente de 60 s, loin du cas où le signal attend le flock
        finally:
            p.kill()
    assert (p.returncode, sortie) == (143, "signal\n")


# --- CMN-2 : `lancer_etape` sous une borne donnée (ETAPE_BORNE) ----------------------------------------------------

LIRE = 'echo "rc=$? ETAPE_RC=$ETAPE_RC coupee=$ETAPE_COUPEE"'
HEURE_ILLISIBLE = "pas une heure"  # `horaire borne` échouerait : seule la borne donnée peut lancer l'étape


def appels(banc: Banc) -> list[str]:
    return [" ".join(ligne.split()[:2]) for ligne in banc.journal()]


def test_sauv_cmn2_une_borne_donnee_remplace_celle_de_l_horaire_et_une_etape_qui_la_depasse_est_coupee_conteneur_arrete(banc: Banc) -> None:
    r = banc.jouer(f"lancer_etape etape verif; {LIRE}", ETAPE_BORNE="1", FAUX_DORT="30", RECO_HORAIRE_MAINTENANT=HEURE_ILLISIBLE)
    assert r.stdout == "rc=124 ETAPE_RC=124 coupee=1\n"
    run, stop = banc.journal()
    nom = run.split()[5]
    assert re.fullmatch(r"reco-v2-etape-\d+", nom) and stop == f"stop {nom}"


def test_sauv_cmn2_un_137_apres_la_borne_donnee_est_une_coupure_et_le_conteneur_est_arrete(banc: Banc) -> None:
    r = banc.jouer(f"lancer_etape etape verif; {LIRE}", ETAPE_BORNE="1", FAUX_DORT="30", FAUX_SOURD="1", RECO_V2_ETAPE_GRACE="1s",
                   RECO_HORAIRE_MAINTENANT=HEURE_ILLISIBLE)
    assert r.stdout == "rc=137 ETAPE_RC=137 coupee=1\n"
    assert [a.split()[0] for a in appels(banc)] == ["compose", "stop"]


def test_sauv_cmn2_un_137_avant_la_borne_donnee_est_une_panne_et_le_conteneur_est_arrete_quand_meme(banc: Banc) -> None:
    r = banc.jouer(f"lancer_etape etape verif; {LIRE}", ETAPE_BORNE="600", FAUX_RUN="137", RECO_HORAIRE_MAINTENANT=HEURE_ILLISIBLE)
    assert r.stdout == "rc=137 ETAPE_RC=137 coupee=0\n"
    assert [a.split()[0] for a in appels(banc)] == ["compose", "stop"]


def test_sauv_cmn2_une_etape_qui_finit_dans_sa_borne_donnee_rend_son_code_sans_docker_stop(banc: Banc) -> None:
    r = banc.jouer(f"lancer_etape etape verif; {LIRE}", ETAPE_BORNE="900", FAUX_RUN="5", RECO_HORAIRE_MAINTENANT=HEURE_ILLISIBLE)
    assert r.stdout == "rc=5 ETAPE_RC=5 coupee=0\n"
    assert appels(banc) == ["compose run"]


@pytest.mark.parametrize("borne", ["abc", "0", "012", "15m", "-5", "1.5"])
def test_sauv_cmn2_une_borne_donnee_qui_n_est_pas_un_nombre_de_secondes_ne_lance_pas_l_etape(banc: Banc, borne: str) -> None:
    r = banc.jouer(f"lancer_etape etape verif; {LIRE}", ETAPE_BORNE=borne)
    assert r.stdout == "rc=70 ETAPE_RC=70 coupee=0\n"
    assert banc.journal() == []
    assert f"ETAPE_BORNE « {borne} » n'est pas un nombre de secondes" in r.stderr


def test_sauv_cmn2_sans_borne_donnee_c_est_celle_de_l_horaire(banc: Banc) -> None:
    r = banc.jouer(f"lancer_etape etape verif; {LIRE}", ETAPE_BORNE="", RECO_HORAIRE_MAINTENANT=HEURE_ILLISIBLE)
    assert r.stdout == "rc=70 ETAPE_RC=70 coupee=0\n"
    assert "borne de l'étape illisible" in r.stderr


# --- CMN-3 : la séquence des verrous de la copie (E1 à E4, puis E6) ------------------------------------------------

PRENDRE = 'verrous_copie_prendre {a} 1; echo "rc=$? refus=[$COPIE_REFUS] arretee=$COPIE_RELECTURE_ARRETEE"'


def prendre(banc: Banc, attente: int = 1, suite: str = "", **plus: str) -> subprocess.CompletedProcess[str]:
    return banc.jouer(PRENDRE.format(a=attente) + "\n" + suite, **plus)


def tour_de_prise(banc: Banc) -> list[str]:
    """Les prises, dans l'ordre, puis les appels à `docker` (sans la sonde des verrous)."""
    return [re.sub(r" \[.*", "", ligne) for ligne in banc.journal()]


def sondes(banc: Banc) -> str:
    """À jouer dans le même `sh` que la séquence : 0 si le verrou est libre, 1 s'il est tenu (par ce `sh` ou un autre processus)."""
    return "".join(f'"$FLOCK_VRAI" -n {q(str(racine(banc, f)))} true; echo "{f}=$?"\n' for f in FICHIERS)


def etat(r: subprocess.CompletedProcess[str]) -> dict[str, int]:
    """Les lignes de `sondes`, du fichier au code de la sonde."""
    return {k: int(v) for k, v in (ligne.rsplit("=", 1) for ligne in r.stdout.splitlines() if ligne.startswith(FICHIERS))}


def tenus(*fichiers: str) -> dict[str, int]:
    return {f: int(f in fichiers) for f in FICHIERS}


def test_sauv_cmn3_la_sequence_prend_l2_l3_le_publieur_arrete_la_relecture_puis_prend_la_chaine_et_rend_tout_dans_l_ordre(banc: Banc) -> None:
    r = prendre(banc, 7, "verrous_copie_rendre; echo \"rendre=$? arretee=$COPIE_RELECTURE_ARRETEE\"")
    assert (r.stdout, r.stderr) == ("rc=0 refus=[] arretee=1\nrendre=0 arretee=0\n", "")
    assert banc.journal() == [
        "flock -w 7 -E 75 8 -> tour.lock", "flock -w 1 -E 75 7 -> etape.lock", "flock -w 1 -E 75 6 -> .publication.lock",
        f"compose stop review {TOUS_TENUS_SAUF_LA_CHAINE}", "flock -w 1 -E 75 5 -> .review_pipeline.lock",
        f"compose start review {TOUS_TENUS_SAUF_LA_CHAINE}"]


def test_sauv_cmn3_la_chaine_est_rendue_avant_la_relance_puis_le_publieur_l3_et_l2(banc: Banc) -> None:
    r = prendre(banc, 1, "verrous_copie_rendre\n" + sondes(banc))
    assert r.returncode == 0
    assert banc.journal()[-1] == f"compose start review {TOUS_TENUS_SAUF_LA_CHAINE}"
    assert etat(r) == tenus()  # tout est rendu à la fin


def test_sauv_cmn3_les_quatre_verrous_sont_tenus_pendant_la_copie(banc: Banc) -> None:
    r = prendre(banc, 1, sondes(banc))
    assert etat(r) == tenus(*FICHIERS)


def test_sauv_cmn3_sans_argument_l2_n_est_pas_attendu_et_les_autres_le_sont_60_s(banc: Banc) -> None:
    banc.jouer("verrous_copie_prendre")
    assert [ligne for ligne in banc.journal() if ligne.startswith("flock")] == [
        "flock -n -E 75 8 -> tour.lock", "flock -w 60 -E 75 7 -> etape.lock", "flock -w 60 -E 75 6 -> .publication.lock",
        "flock -w 60 -E 75 5 -> .review_pipeline.lock"]


@pytest.mark.parametrize("pris, refus, attendu", [
    ("verrous/tour.lock", "L2", ["flock -w 1 -E 75 8 -> tour.lock"]),
    ("verrous/etape.lock", "L3", ["flock -w 1 -E 75 8 -> tour.lock", "flock -w 1 -E 75 7 -> etape.lock"]),
    ("publication/.publication.lock", "publieur", ["flock -w 1 -E 75 8 -> tour.lock", "flock -w 1 -E 75 7 -> etape.lock",
                                                    "flock -w 1 -E 75 6 -> .publication.lock"])])
def test_sauv_cmn3_un_verrou_pris_avant_l_arret_rend_75_sans_toucher_la_relecture_et_rend_ce_qui_etait_pris(
        banc: Banc, pris: str, refus: str, attendu: list[str]) -> None:
    with verrou_tenu(racine(banc, pris)):
        r = prendre(banc, 1, sondes(banc))
    assert r.stdout.splitlines()[0] == f"rc=75 refus=[{refus}] arretee=0" and r.stderr == ""
    assert banc.journal() == attendu  # ni arrêt ni relance
    assert etat(r) == tenus(pris)  # seul le verrou de l'autre processus reste tenu : ce qui était pris est rendu


def test_sauv_cmn3_la_chaine_prise_apres_l_arret_rend_75_relance_la_relecture_et_rend_tout(banc: Banc) -> None:
    chaine = "output/.review_pipeline.lock"
    with verrou_tenu(racine(banc, chaine)):
        r = prendre(banc, 1, sondes(banc))
    assert r.stdout.splitlines()[0] == "rc=75 refus=[chaine] arretee=0" and r.stderr == ""
    assert tour_de_prise(banc)[-2:] == ["flock -w 1 -E 75 5 -> .review_pipeline.lock", "compose start review"]
    assert banc.journal()[-1] == "compose start review [l2=tenu l3=tenu pub=tenu chaine=tenu]"  # relancée avant que L2, L3 et le publieur soient rendus
    assert etat(r) == tenus(chaine)


def test_sauv_cmn3_un_fichier_de_chaine_qui_ne_s_ouvre_pas_rend_3_apres_l_arret_et_relance_la_relecture(banc: Banc) -> None:
    chaine = racine(banc, "output/.review_pipeline.lock")
    chaine.unlink()
    chaine.mkdir()
    r = prendre(banc, 1, sondes(banc))
    assert r.stdout.splitlines()[0] == "rc=3 refus=[chaine] arretee=0" and r.stderr == ""
    assert tour_de_prise(banc)[-2:] == ["compose stop review", "compose start review"]
    assert etat(r)["verrous/tour.lock"] == 0 and etat(r)["publication/.publication.lock"] == 0


def test_sauv_cmn3_un_arret_en_echec_rend_5_et_tente_la_relance(banc: Banc) -> None:
    r = prendre(banc, 1, sondes(banc), FAUX_STOP="1")
    assert r.stdout.splitlines()[0] == "rc=5 refus=[] arretee=0" and r.stderr == ""
    assert etat(r) == tenus()
    assert tour_de_prise(banc)[-2:] == ["compose stop review", "compose start review"]
    assert not any("review_pipeline" in ligne for ligne in banc.journal())  # la chaîne n'a pas été demandée


def test_sauv_cmn3_un_flock_en_erreur_rend_4_et_le_dit_par_verrou_rc(banc: Banc) -> None:
    r = banc.jouer('verrous_copie_prendre 1 1; echo "rc=$? refus=[$COPIE_REFUS] v=$VERROU_RC"', FAUX_FLOCK_CODE="1")
    assert (r.stdout, r.stderr) == ("rc=4 refus=[L2] v=1\n", "")


def test_sauv_cmn3_une_relance_en_echec_a_la_fin_rend_5_alerte_une_fois_et_rend_quand_meme_les_verrous(banc: Banc) -> None:
    r = prendre(banc, 1, 'verrous_copie_rendre; echo "rendre=$?"\n' + sondes(banc), FAUX_START="1")
    assert r.stdout.startswith("rc=0 refus=[] arretee=1\nrendre=5\n")
    (appel,) = banc.journal("curl")
    corps = re.search(r"--data (\{.*\}) http", appel)
    assert corps and json.loads(corps.group(1))["body"] == "relecture non relancée (code 1)"
    assert etat(r) == tenus()


def test_sauv_cmn3_rendre_deux_fois_ne_relance_qu_une_fois(banc: Banc) -> None:
    prendre(banc, 1, "verrous_copie_rendre; verrous_copie_rendre")
    assert sum(ligne.startswith("compose start") for ligne in banc.journal()) == 1


def test_sauv_cmn3_rendre_sans_avoir_pris_ne_fait_rien(banc: Banc) -> None:
    r = banc.jouer('verrous_copie_rendre; echo "rc=$?"')
    assert (r.stdout, r.stderr) == ("rc=0\n", "")
    assert banc.journal() == []


def test_sauv_cmn3_relecture_absente_aucun_appel_a_docker_mais_les_quatre_verrous_sont_pris(banc: Banc) -> None:
    r = prendre(banc, 1, "verrous_copie_rendre", RECO_V2_RELECTURE="absente")
    assert r.returncode == 0
    assert [ligne.split()[1] for ligne in banc.journal()] == ["-w"] * 4  # quatre prises, et aucune ligne de `compose`


# --- CMN-1, côté `deployer-v2.sh` : sa prise de L3 passe par `prendre_verrou`, avec les mêmes refus qu'avant -------------

FAUX_FLOCK_L3 = '#!/bin/sh\nfor d; do :; done\n[ "$d" != 7 ] || exit 1\nexec "$FLOCK_VRAI" "$@"\n'  # en erreur pour le seul descripteur 7


@pytest.fixture
def depot(tmp_path: Path) -> Depot:
    d = nouveau_depot(tmp_path)
    d.base.update({"RECO_HORAIRE_MAINTENANT": MIDI, "FLOCK_VRAI": shutil.which("flock") or "flock"})
    return d


def test_sauv_cmn1_un_verrou_des_etapes_qui_ne_s_ouvre_pas_refuse_3_en_le_nommant_sans_rien_faire(depot: Depot) -> None:
    (depot.racine / "verrous/etape.lock").mkdir()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and f"deployer-v2 : verrou des étapes impossible à ouvrir : {depot.racine}/verrous/etape.lock" in r.stderr
    assert depot.appels() == []


def test_sauv_cmn1_un_flock_des_etapes_en_erreur_refuse_3_avec_son_code_sans_rien_faire(depot: Depot) -> None:
    (depot.d / "bin/flock").write_text(FAUX_FLOCK_L3, encoding="utf-8", newline="\n")
    (depot.d / "bin/flock").chmod(0o755)
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and "deployer-v2 : flock des étapes en erreur (code 1)" in r.stderr
    assert depot.appels() == []
