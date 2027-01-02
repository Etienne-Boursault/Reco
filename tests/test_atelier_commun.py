"""CMN-1 à CMN-9 : les fonctions communes des scripts de l'hôte, `deploy/venus-v2/commun-v2.sh` (PR-ATELIER, plan du
25/11/2026, tranche C1a ; ATELIER-D3, D6, D7, D14, D15 ; N-1, N-4).

Chaque fonction est jouée seule : le test source le fichier dans un `sh`, puis appelle la fonction. Un faux `docker`, un
faux `crontab` et un faux `curl` sont sur le `PATH` ; chacun note ses appels et rend le code que le test demande
(variable `FAUX_<cas>`). L'heure est `RECO_HORAIRE_MAINTENANT` (F15), les verrous sont de vrais `flock` quand un test en
a besoin, et le `python3` de l'hôte est celui qui lance les tests (un petit script sur le `PATH`, qui appelle le chemin
absolu de `sys.executable`). Ces tests demandent Linux (`atelier_linux`). Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import json
import os
import re
import shlex
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

from atelier_linux import exiger_linux

RACINE = Path(__file__).resolve().parents[1]
HOTE = RACINE / "deploy/venus-v2"
COMMUN = HOTE / "commun-v2.sh"
MERCREDI_MIDI = "2026-11-25T12:00:00+01:00"  # hors des fenêtres de la V1 ; son tour suivant est à 14 h 05
UNE_SECONDE = "2026-11-24T02:00:02+01:00"  # 298 s avant le tour de 2 h 05 : la borne de l'étape tombe à son plancher, 1 s
CRONTAB_V1 = ("*/10 9-18 * * 0 cd /x/docker/reco/ && /x/docker/reco/deploy/venus/tick.sh\n"
              "*/10 11-16 * * 5 cd /x/docker/reco/ && /x/docker/reco/deploy/venus/tick.sh\n"
              "5 */2 * * * cd /x/docker/reco/ && /x/docker/reco/deploy/venus/tick.sh\n")
SALON = "RECO_MATRIX_HOMESERVER=http://salon.test/\nRECO_MATRIX_TOKEN=jeton-d-essai\nRECO_MATRIX_ROOM=!salle:exemple.test\n"
DELAI = 60  # borne un test qui ne finirait pas, jamais atteinte sinon
q = shlex.quote

FAUX_DOCKER = """#!/bin/sh
printf '%s\\n' "$*" >> "$FAUX_JOURNAL"
if [ "$1" = compose ]; then cas="compose_$2"; else cas="$1"; fi
eval "sortie=\\${FAUX_SORTIE_$cas:-}"
[ -z "$sortie" ] || printf '%s\\n' "$sortie"
if [ "$cas" = compose_run ] && [ -n "${FAUX_DORT:-}" ]; then
  [ -z "${FAUX_SOURD:-}" ] || trap '' TERM
  exec sleep "$FAUX_DORT"
fi
eval "exit \\${FAUX_$cas:-0}"
"""
FAUX_CRONTAB = """#!/bin/sh
echo "$*" >> "$FAUX_JOURNAL_CRONTAB"
[ "${FAUX_crontab:-0}" -eq 0 ] || { echo "no crontab for essai" >&2; exit "$FAUX_crontab"; }
cat "$FAUX_CRONTAB_FICHIER"
"""
FAUX_CURL = """#!/bin/sh
printf '%s\\n' "$*" >> "$FAUX_JOURNAL_CURL"
cat > "$FAUX_CURL_ENTREE"
exit "${FAUX_curl:-0}"
"""


class Banc:
    """Les faux outils sur le `PATH`, et un `sh` qui source `commun-v2.sh` puis joue un corps de script."""

    def __init__(self, dossier: Path) -> None:
        self.d = dossier
        (dossier / "bin").mkdir()
        for nom, texte in (("docker", FAUX_DOCKER), ("crontab", FAUX_CRONTAB), ("curl", FAUX_CURL),
                           ("python3", f'#!/bin/sh\nexec {q(sys.executable)} "$@"\n')):
            (dossier / "bin" / nom).write_text(texte, encoding="utf-8", newline="\n")
            (dossier / "bin" / nom).chmod(0o755)
        (dossier / "crontab").write_text(CRONTAB_V1, encoding="utf-8", newline="\n")
        (dossier / "salon.env").write_text(SALON, encoding="utf-8", newline="\n")
        self.base = {k: v for k, v in os.environ.items() if not k.startswith(("RECO_", "FAUX_"))}
        self.base.update({
            "PATH": f"{dossier / 'bin'}:{os.environ['PATH']}", "RECO_V2_HOTE": str(HOTE), "RECO_HORAIRE_MAINTENANT": MERCREDI_MIDI,
            "RECO_V2_ALERTES": str(dossier / "alertes"), "RECO_V2_ENV_SALON": str(dossier / "salon.env"),
            "FAUX_JOURNAL": str(dossier / "docker.log"), "FAUX_JOURNAL_CRONTAB": str(dossier / "crontab.log"),
            "FAUX_JOURNAL_CURL": str(dossier / "curl.log"), "FAUX_CURL_ENTREE": str(dossier / "curl.entree"),
            "FAUX_CRONTAB_FICHIER": str(dossier / "crontab")})

    def env(self, **plus: str) -> dict[str, str]:
        return {**self.base, **plus}

    def jouer(self, corps: str, **plus: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(["sh", "-c", f". {q(str(COMMUN))}\n{corps}\n"], env=self.env(**plus), capture_output=True,
                              text=True, timeout=DELAI, check=False)

    def journal(self, nom: str = "docker") -> list[str]:
        chemin = self.d / f"{nom}.log"
        return chemin.read_text(encoding="utf-8").splitlines() if chemin.exists() else []


@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed")
    return Banc(tmp_path)


# --- CMN-1 : la crontab de la V1 (T0, T1 ; D7) ---------------------------------------------------------------------

def test_cmn1_la_crontab_conforme_rend_0_sans_rien_dire(banc: Banc) -> None:
    r = banc.jouer("verifier_crontab_v1")
    assert (r.returncode, r.stdout) == (0, "")
    assert banc.journal("crontab") == ["-l"]


def test_cmn1_une_ligne_changee_rend_1_et_nomme_l_ecart(banc: Banc) -> None:
    (banc.d / "crontab").write_text(CRONTAB_V1.replace("5 */2 * * *", "35 */2 * * *"), encoding="utf-8", newline="\n")
    r = banc.jouer("verifier_crontab_v1")
    assert r.returncode == 1
    assert "ligne inattendue : 35 */2 * * *" in r.stdout and "ligne absente : 5 */2 * * *" in r.stdout


def test_cmn1_une_crontab_illisible_rend_2_et_ne_vaut_pas_une_crontab_vide(banc: Banc) -> None:
    r = banc.jouer("verifier_crontab_v1", FAUX_crontab="1")
    assert r.returncode == 2
    assert "crontab -l en échec (code 1)" in r.stderr
    assert r.stdout == ""  # une crontab vide aurait écrit les trois lignes absentes


@pytest.mark.parametrize("fabrique, rc", [("touch f", 0), ("mkdir f", 1), ("true", 1)], ids=["fichier", "dossier", "absent"])
def test_cmn1_le_verrou_de_la_v1_doit_etre_un_fichier_ordinaire(banc: Banc, fabrique: str, rc: int) -> None:
    r = banc.jouer(f"cd {q(str(banc.d))}; {fabrique}; verifier_verrou_v1 f")
    assert r.returncode == rc
    assert ("ordinaire" in r.stderr) == (rc == 1)


# --- CMN-2 : l'appel de l'horaire (T2, T8 ; D6) --------------------------------------------------------------------

@pytest.mark.parametrize("heure, rc", [("2026-11-22T10:00:00+01:00", 1), ("2026-11-22T08:00:00+01:00", 0)],
                         ids=["dimanche-10h", "dimanche-8h"])
def test_cmn2_l_horaire_lit_l_heure_injectee_et_rend_son_code(banc: Banc, heure: str, rc: int) -> None:
    r = banc.jouer("horaire hors-fenetre", RECO_HORAIRE_MAINTENANT=heure)
    assert (r.returncode, r.stdout) == (rc, "")


def test_cmn2_une_etape_trop_pres_de_la_v1_rend_1_et_dit_pourquoi(banc: Banc) -> None:
    (banc.d / "durees.json").write_text("{}", encoding="utf-8")
    r = banc.jouer(f"horaire tient transcrire {q(str(banc.d / 'durees.json'))}", RECO_HORAIRE_MAINTENANT="2026-11-25T13:30:00+01:00")
    assert r.returncode == 1
    assert r.stdout == "trop près de la V1 : transcrire (marge 50 min, prochain tour de la V1 à 14:05)\n"


def test_cmn2_une_heure_illisible_rend_2(banc: Banc) -> None:
    r = banc.jouer("horaire hors-fenetre", RECO_HORAIRE_MAINTENANT="pas une heure")
    assert r.returncode == 2
    assert "RECO_HORAIRE_MAINTENANT illisible" in r.stderr


def test_cmn2_sans_le_dossier_des_scripts_la_coquille_s_arrete_en_le_disant(banc: Banc) -> None:
    env = banc.env()
    del env["RECO_V2_HOTE"]
    r = subprocess.run(["sh", "-c", f". {q(str(COMMUN))}\nhoraire borne\necho suite"], env=env, capture_output=True, text=True,
                       timeout=DELAI, check=False)
    assert r.returncode != 0 and "RECO_V2_HOTE" in r.stderr and "suite" not in r.stdout


# --- CMN-3 : la relecture, arrêter, relancer, trouver arrêtée (T4, T12, T15 ; N-1) ---------------------------------

@pytest.mark.parametrize("appel, attendu", [("relecture_arreter", "compose stop review"),
                                            ("relecture_relancer", "compose start review")])
@pytest.mark.parametrize("code", [0, 1])
def test_cmn3_arreter_et_relancer_appellent_docker_et_rendent_son_code(banc: Banc, appel: str, attendu: str, code: int) -> None:
    r = banc.jouer(appel, FAUX_compose_stop=str(code), FAUX_compose_start=str(code))
    assert r.returncode == code
    assert banc.journal() == [attendu]


def test_cmn3_la_relecture_est_trouvee_arretee_quand_docker_ne_liste_aucun_conteneur_en_marche(banc: Banc) -> None:
    r = banc.jouer("relecture_trouvee_arretee")
    assert r.returncode == 0
    assert banc.journal() == ["compose ps --status running -q review"]


def test_cmn3_la_relecture_n_est_pas_trouvee_arretee_quand_elle_tourne(banc: Banc) -> None:
    assert banc.jouer("relecture_trouvee_arretee", FAUX_SORTIE_compose_ps="a1b2c3").returncode == 1


def test_cmn3_docker_en_panne_ne_dit_pas_relecture_arretee(banc: Banc) -> None:
    r = banc.jouer("relecture_trouvee_arretee", FAUX_compose_ps="125")
    assert r.returncode == 2
    assert "docker compose ps en échec (code 125)" in r.stderr


def test_cmn3_relecture_absente_aucun_appel_a_docker_et_jamais_trouvee_arretee(banc: Banc) -> None:
    r = banc.jouer("relecture_arreter; echo a=$?; relecture_relancer; echo b=$?; relecture_trouvee_arretee; echo c=$?",
                   RECO_V2_RELECTURE="absente", FAUX_compose_stop="1", FAUX_compose_start="1")
    assert r.stdout == "a=0\nb=0\nc=1\n"
    assert banc.journal() == []


def test_cmn3_une_valeur_inconnue_se_lit_lancee_et_le_dit(banc: Banc) -> None:
    r = banc.jouer("relecture_arreter", RECO_V2_RELECTURE="bizarre")
    assert r.returncode == 0
    assert banc.journal() == ["compose stop review"]
    assert "« bizarre » inconnue" in r.stderr


# --- CMN-4 : le lancement d'une étape et la lecture de ses codes (T5 à T14 ; N-4) ----------------------------------

def test_cmn4_l_etape_se_lance_en_compose_run_avec_un_nom_et_sa_sortie_passe(banc: Banc) -> None:
    r = banc.jouer("lancer_etape etape detecter --source x", FAUX_SORTIE_compose_run="3 épisode(s) à transcrire.")
    assert (r.returncode, r.stdout) == (0, "3 épisode(s) à transcrire.\n")
    (appel,) = banc.journal()
    assert re.fullmatch(r"compose run --rm -T --name reco-v2-etape-\d+ etape detecter --source x", appel)


@pytest.mark.parametrize("code", [0, 1, 2, 3, 75, 125])
def test_cmn4_le_code_de_l_etape_est_rendu_tel_quel_sans_docker_stop(banc: Banc, code: int) -> None:
    r = banc.jouer("lancer_etape etape detecter; echo \"rc=$? ETAPE_RC=$ETAPE_RC\"", FAUX_compose_run=str(code))
    assert r.stdout == f"rc={code} ETAPE_RC={code}\n"
    assert [ligne.split()[1] for ligne in banc.journal()] == ["run"]


def test_cmn4_une_etape_qui_depasse_sa_borne_est_coupee_et_son_conteneur_arrete(banc: Banc) -> None:
    r = banc.jouer("lancer_etape etape transcrire", RECO_HORAIRE_MAINTENANT=UNE_SECONDE, FAUX_DORT="30")
    assert r.returncode == 124
    run, stop = banc.journal()
    nom = run.split()[5]  # `compose run --rm -T --name <nom> …`
    assert re.fullmatch(r"reco-v2-etape-\d+", nom) and stop == f"stop {nom}"


def test_cmn4_une_etape_qui_ignore_le_signal_est_tuee_apres_le_delai_de_grace(banc: Banc) -> None:
    r = banc.jouer("lancer_etape etape transcrire", RECO_HORAIRE_MAINTENANT=UNE_SECONDE, FAUX_DORT="30", FAUX_SOURD="1",
                   RECO_V2_ETAPE_GRACE="1s")
    assert r.returncode == 137
    assert [ligne.split()[0] for ligne in banc.journal()] == ["compose", "stop"]


def test_cmn4_un_137_de_docker_arrete_aussi_le_conteneur_et_un_stop_en_echec_se_dit(banc: Banc) -> None:
    r = banc.jouer("lancer_etape etape extraire", FAUX_compose_run="137", FAUX_stop="1")
    assert r.returncode == 137
    assert [ligne.split()[0] for ligne in banc.journal()] == ["compose", "stop"]
    assert "déjà arrêté, ou docker stop en échec" in r.stderr


def test_cmn4_une_borne_illisible_ne_lance_pas_l_etape(banc: Banc) -> None:
    r = banc.jouer("lancer_etape etape detecter; echo \"rc=$? ETAPE_RC=$ETAPE_RC\"", RECO_HORAIRE_MAINTENANT="pas une heure")
    assert r.stdout == "rc=70 ETAPE_RC=70\n"
    assert banc.journal() == []
    assert "borne de l'étape illisible (code 2)" in r.stderr


@pytest.mark.parametrize("genre, code, lu", [
    ("sonde", 0, "fait"), ("sonde", 1, "rien"), ("sonde", 75, "occupe"), ("sonde", 2, "panne"), ("sonde", 3, "panne"),
    ("sonde", 124, "coupee"), ("sonde", 125, "panne"), ("sonde", 137, "panne"),
    ("etape", 0, "fait"), ("etape", 1, "panne"), ("etape", 75, "occupe"), ("etape", 2, "panne"),
    ("etape", 124, "coupee"), ("etape", 137, "panne")])
def test_cmn4_chaque_code_se_lit_selon_le_genre_de_l_etape(banc: Banc, genre: str, code: int, lu: str) -> None:
    r = banc.jouer(f"classer_code {genre} {code}")
    assert (r.returncode, r.stdout) == (0, f"{lu}\n")


def test_cmn4_un_genre_inconnu_est_refuse(banc: Banc) -> None:
    r = banc.jouer("classer_code sondes 0")
    assert (r.returncode, r.stdout) == (2, "")
    assert "genre « sondes » inconnu" in r.stderr


# --- CMN-5 : l'étape lancée relecture arrêtée (T12, T13, T14, T15) -------------------------------------------------

BILAN = "lancer_etape_relecture_arretee etape extraire; echo \"rc=$? stop=$STOP_RC etape=$ETAPE_RC start=$START_RC\""


def verbes(banc: Banc) -> list[str]:
    return [" ".join(ligne.split()[:3]) for ligne in banc.journal()]


def test_cmn5_arreter_puis_lancer_puis_relancer_dans_cet_ordre(banc: Banc) -> None:
    r = banc.jouer(BILAN)
    assert r.stdout == "rc=0 stop=0 etape=0 start=0\n"
    assert verbes(banc) == ["compose stop review", "compose run --rm", "compose start review"]


def test_cmn5_le_trap_des_signaux_est_retire_une_fois_l_etape_finie(banc: Banc) -> None:
    r = banc.jouer(f"{BILAN}\ntrap")
    assert r.stdout == "rc=0 stop=0 etape=0 start=0\n"  # `trap` seul liste les pièges restants : aucun


@pytest.mark.parametrize("code", [1, 75, 124])
def test_cmn5_la_relecture_est_relancee_que_l_etape_reussisse_ou_non(banc: Banc, code: int) -> None:
    r = banc.jouer(BILAN, FAUX_compose_run=str(code))
    assert r.stdout == f"rc={code} stop=0 etape={code} start=0\n"
    assert verbes(banc)[-1] == "compose start review"


def test_cmn5_un_arret_en_echec_ne_lance_pas_l_etape_ni_ne_relance(banc: Banc) -> None:
    r = banc.jouer(BILAN, FAUX_compose_stop="1")
    assert r.stdout == "rc=1 stop=1 etape= start=0\n"
    assert verbes(banc) == ["compose stop review"]


def test_cmn5_une_relance_en_echec_n_efface_pas_le_code_de_l_etape(banc: Banc) -> None:
    r = banc.jouer(BILAN, FAUX_compose_start="1")
    assert r.stdout == "rc=0 stop=0 etape=0 start=1\n"


def test_cmn5_relecture_absente_l_etape_tourne_sans_arret_ni_relance(banc: Banc) -> None:
    r = banc.jouer(BILAN, RECO_V2_RELECTURE="absente")
    assert r.stdout == "rc=0 stop=0 etape=0 start=0\n"
    assert verbes(banc) == ["compose run --rm"]


def test_cmn5_un_script_tue_pendant_l_etape_relance_quand_meme_la_relecture(banc: Banc) -> None:
    p = subprocess.Popen(["sh", "-c", f". {q(str(COMMUN))}\n{BILAN}"], env=banc.env(FAUX_DORT="4"), stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, text=True)
    try:
        fin = time.monotonic() + 30  # l'étape dort 4 s : le signal part dès que son appel est noté
        while "compose run" not in " ".join(banc.journal()) and time.monotonic() < fin:
            time.sleep(0.05)
        p.send_signal(signal.SIGTERM)
        sortie, _ = p.communicate(timeout=DELAI)
    finally:
        p.kill()
    assert (p.returncode, sortie) == (143, "")
    assert verbes(banc) == ["compose stop review", "compose run --rm", "compose start review"]


# --- CMN-6 : les alertes, une fois par motif (T0, T4, T7, T11, T14, T15 ; D15) -------------------------------------

def test_cmn6_une_alerte_part_une_fois_puis_se_tait_tant_que_le_motif_dure(banc: Banc) -> None:
    r = banc.jouer("alerter 'extraire en échec (code 2)'; alerter 'extraire en échec (code 2)'; echo rc=$?")
    assert r.stdout == "rc=0\n"
    assert len(banc.journal("curl")) == 1


def test_cmn6_un_autre_motif_part_et_un_motif_leve_part_de_nouveau(banc: Banc) -> None:
    r = banc.jouer("alerter m1; alerter m2; alerter m1; alerte_levee m1; alerter m1; alerter m1")
    assert r.returncode == 0
    assert len(banc.journal("curl")) == 3  # m1, m2, m1 levé puis renvoyé ; le deuxième m1 et le dernier se taisent


def test_cmn6_le_motif_garde_l_alerte_et_le_message_peut_changer(banc: Banc) -> None:
    banc.jouer("alerter attente 'la V1 attend depuis 12 h 00'; alerter attente 'la V1 attend depuis 14 h 00'")
    assert len(banc.journal("curl")) == 1
    assert "12 h 00" in json.dumps(banc.journal("curl"))


def test_cmn6_un_envoi_en_echec_rend_1_sans_marquer_le_motif_et_se_retente(banc: Banc) -> None:
    r = banc.jouer("alerter m; echo rc=$?; alerter m; echo rc=$?", FAUX_curl="22")
    assert r.stdout == "rc=1\nrc=1\n"
    assert len(banc.journal("curl")) == 2
    assert "non envoyé" in r.stderr
    assert not (banc.d / "alertes").exists()


def test_cmn6_la_requete_a_son_adresse_son_corps_et_le_jeton_hors_des_arguments(banc: Banc) -> None:
    banc.jouer("alerter m 'sonde \"a\" en panne \\ (code 2)'")
    (appel,) = banc.journal("curl")
    adresse = re.search(r"http://salon\.test/_matrix/client/v3/rooms/%21salle%3Aexemple\.test/send/m\.room\.message/(\S+)$", appel)
    assert adresse and re.fullmatch(r"\d+-\d+-\d+", adresse.group(1))
    corps = re.search(r"--data (\{.*\}) http", appel)
    assert corps and json.loads(corps.group(1)) == {"msgtype": "m.text", "body": 'sonde "a" en panne \\ (code 2)'}
    assert appel.startswith("-fsS -m 10 -o /dev/null -K - -X PUT -H Content-Type: application/json --data ")
    assert "jeton-d-essai" not in appel
    assert (banc.d / "curl.entree").read_text(encoding="utf-8") == 'header = "Authorization: Bearer jeton-d-essai"\n'


@pytest.mark.parametrize("contenu", [None, "RECO_MATRIX_HOMESERVER=http://salon.test\nRECO_MATRIX_TOKEN=t\n",
                                     "RECO_MATRIX_TOKEN=t\nRECO_MATRIX_ROOM=!s:e\n", "RECO_MATRIX_HOMESERVER=h\nRECO_MATRIX_ROOM=!s:e\n"],
                         ids=["fichier-absent", "sans-salon", "sans-serveur", "sans-jeton"])
def test_cmn6_un_fichier_du_salon_absent_ou_incomplet_n_envoie_rien_et_le_dit(banc: Banc, contenu: str | None) -> None:
    if contenu is None:
        (banc.d / "salon.env").unlink()
    else:
        (banc.d / "salon.env").write_text(contenu, encoding="utf-8", newline="\n")
    r = banc.jouer("alerter m; echo rc=$?")
    assert r.stdout == "rc=1\n"
    assert banc.journal("curl") == []
    assert ("illisible" if contenu is None else "manque") in r.stderr  # le fichier absent se dit illisible, un fichier lu mais incomplet « manque »


def test_cmn6_un_message_sur_plusieurs_lignes_reste_un_json_valide(banc: Banc) -> None:
    banc.jouer("alerter m 'ligne 1\nligne 2'")
    corps = re.search(r"--data (\{.*\}) http", banc.journal("curl")[0])
    assert corps and json.loads(corps.group(1))["body"] == "ligne 1 ligne 2"


# --- CMN-7 : le compteur d'attente (T9, D14) ----------------------------------------------------------------------

def noter(banc: Banc, heure: str, cle: str = "v1") -> subprocess.CompletedProcess[str]:
    return banc.jouer(f"attente_noter {q(str(banc.d / 'attente.json'))} {cle}", RECO_HORAIRE_MAINTENANT=heure)


def etat(banc: Banc) -> dict:
    return json.loads((banc.d / "attente.json").read_text(encoding="utf-8"))


def test_cmn7_six_tours_de_suite_atteignent_le_seuil_au_sixieme_et_pas_avant(banc: Banc) -> None:
    tours = [noter(banc, f"2026-11-25T{h:02d}:45:00+01:00") for h in (0, 2, 4, 6, 8, 10)]
    assert [t.returncode for t in tours] == [1, 1, 1, 1, 1, 0]
    assert [t.stderr for t in tours] == [""] * 6  # un fichier absent est normal : aucun message au premier tour
    assert etat(banc) == {"v1": {"tours": 6, "depuis": "2026-11-24T23:45:00+00:00"}}


def test_cmn7_la_duree_s_ecrit_en_heures_et_minutes_sur_la_sortie(banc: Banc) -> None:
    noter(banc, "2026-11-25T00:45:00+01:00")
    r = noter(banc, "2026-11-25T10:50:00+01:00")
    assert (r.returncode, r.stdout) == (1, "10 h 05\n")


def test_cmn7_plus_de_12_heures_atteint_le_seuil_mais_12_heures_pile_non(banc: Banc) -> None:
    noter(banc, "2026-11-25T00:45:00+01:00")
    assert noter(banc, "2026-11-25T12:45:00+01:00").returncode == 1  # 12 h 00 : « plus de 12 h » est strict
    assert noter(banc, "2026-11-25T12:46:00+01:00").returncode == 0  # 12 h 01 ; deuxième tour seulement : c'est la durée


def test_cmn7_remettre_a_zero_ne_touche_que_sa_cle_et_le_compte_repart_de_un(banc: Banc) -> None:
    noter(banc, "2026-11-25T00:45:00+01:00", "v1")
    noter(banc, "2026-11-25T00:45:00+01:00", "recuperation")
    r = banc.jouer(f"attente_remettre {q(str(banc.d / 'attente.json'))} v1")
    assert (r.returncode, r.stdout) == (0, "")
    assert list(etat(banc)) == ["recuperation"]
    noter(banc, "2026-11-25T02:45:00+01:00", "v1")
    assert etat(banc)["v1"] == {"tours": 1, "depuis": "2026-11-25T01:45:00+00:00"}


def test_cmn7_remettre_a_zero_sans_compte_n_ecrit_rien(banc: Banc) -> None:
    r = banc.jouer(f"attente_remettre {q(str(banc.d / 'attente.json'))} v1")
    assert r.returncode == 0 and not (banc.d / "attente.json").exists()


@pytest.mark.parametrize("contenu", ["pas du json", "[1, 2]"], ids=["illisible", "pas-un-objet"])
def test_cmn7_un_fichier_illisible_repart_de_zero_et_le_dit(banc: Banc, contenu: str) -> None:
    (banc.d / "attente.json").write_text(contenu, encoding="utf-8", newline="\n")
    r = noter(banc, "2026-11-25T00:45:00+01:00")
    assert r.returncode == 1 and "illisible" in r.stderr and "repris à zéro" in r.stderr
    assert etat(banc)["v1"]["tours"] == 1


def test_cmn7_un_compte_abime_repart_de_un_et_le_dit(banc: Banc) -> None:
    (banc.d / "attente.json").write_text('{"v1": {"tours": "x", "depuis": "hier"}}', encoding="utf-8", newline="\n")
    r = noter(banc, "2026-11-25T00:45:00+01:00")
    assert r.returncode == 1 and "compte « v1 » illisible" in r.stderr
    assert etat(banc)["v1"] == {"tours": 1, "depuis": "2026-11-24T23:45:00+00:00"}


def test_cmn7_une_heure_illisible_rend_2_et_n_ecrit_rien(banc: Banc) -> None:
    r = noter(banc, "pas une heure")
    assert r.returncode == 2 and "RECO_HORAIRE_MAINTENANT illisible" in r.stderr
    assert not (banc.d / "attente.json").exists()


def test_cmn7_le_dossier_manquant_est_cree_et_aucun_fichier_temporaire_ne_reste(banc: Banc) -> None:
    cible = banc.d / "sous" / "tour" / "attente.json"
    r = banc.jouer(f"attente_noter {q(str(cible))} v1", RECO_HORAIRE_MAINTENANT="2026-11-25T00:45:00+01:00")
    assert r.returncode == 1
    assert sorted(p.name for p in cible.parent.iterdir()) == ["attente.json"]


# --- CMN-8 : les durées notées par le tour (D6, TOUR-12) ----------------------------------------------------------

def durees(banc: Banc, etape: str, secondes: str) -> subprocess.CompletedProcess[str]:
    return banc.jouer(f"duree_noter {q(str(banc.d / 'durees.json'))} {etape} {secondes}")


def lues(banc: Banc) -> dict:
    return json.loads((banc.d / "durees.json").read_text(encoding="utf-8"))


def test_cmn8_une_duree_s_ajoute_a_la_liste_de_son_etape_sans_toucher_aux_autres(banc: Banc) -> None:
    (banc.d / "durees.json").write_text('{"extraire": [10, 20]}', encoding="utf-8", newline="\n")
    durees(banc, "detecter", "7")
    r = durees(banc, "extraire", "35")
    assert (r.returncode, r.stdout, r.stderr) == (0, "", "")
    assert lues(banc) == {"extraire": [10, 20, 35], "detecter": [7]}


def test_cmn8_la_liste_garde_les_vingt_dernieres_durees(banc: Banc) -> None:
    (banc.d / "durees.json").write_text(json.dumps({"extraire": list(range(1, 21))}), encoding="utf-8", newline="\n")
    durees(banc, "extraire", "99")
    assert lues(banc)["extraire"] == [*range(2, 21), 99]


@pytest.mark.parametrize("contenu", ["pas du json", "[1, 2]", '{"extraire": "x"}'], ids=["illisible", "pas-un-objet", "liste-fausse"])
def test_cmn8_un_fichier_abime_repart_de_zero_et_le_dit(banc: Banc, contenu: str) -> None:
    (banc.d / "durees.json").write_text(contenu, encoding="utf-8", newline="\n")
    r = durees(banc, "extraire", "5")
    assert r.returncode == 0 and "durées" in r.stderr and "reprises à zéro" in r.stderr
    assert lues(banc) == {"extraire": [5]}


def test_cmn8_une_duree_qui_n_est_pas_un_nombre_rend_2_et_n_ecrit_rien(banc: Banc) -> None:
    r = durees(banc, "extraire", "beaucoup")
    assert r.returncode == 2 and "beaucoup" in r.stderr
    assert not (banc.d / "durees.json").exists()


def test_cmn8_le_dossier_manquant_est_cree_et_aucun_fichier_temporaire_ne_reste(banc: Banc) -> None:
    cible = banc.d / "sous" / "durees.json"
    assert banc.jouer(f"duree_noter {q(str(cible))} extraire 4").returncode == 0
    assert sorted(p.name for p in cible.parent.iterdir()) == ["durees.json"]
