"""IS-12, IS-13 et IS-14 de PR-SAUVEGARDE (tranche S6 ; plan du 25/11/2026, § 3 table E et § 5) : les pannes injectées dans la copie de
nuit, jouées sur `deploy/venus-v2/instantane-v2.sh` avec le banc de `test_sauvegarde_instantane_script.py` (F2 : pas de copie du banc).
- IS-12 : chaque commande du script échoue tour à tour (E0 à E12, une ligne par commande) ; chaque cas dit l'issue de la table E : le code,
  la relecture relancée si elle avait été arrêtée (une seule fois), l'ancienne copie intacte en octets, aucun provisoire ni copie neuve,
  une alerte qui nomme la cause et la copie saine gardée. L'identifiant de chaque cas (`eNN-…`) est celui que cite
  `sauvegarde-s6-mutations.mjs` : la mutation qui le fait rougir.
- IS-13 : disque plein pendant les copies (une cale `rsync` écrit la moitié d'un fichier puis rend 11, avec le message du vrai), puis
  pendant le manifeste (une cale `python3` écrit un bout de `MANIFESTE.sha256` puis rend l'erreur ENOSPC). Un vrai `tmpfs` borné n'est
  pas joué : seule la réaction du script au code de la commande l'est.
- IS-14 : un signal pendant l'effacement d'une ancienne copie par la rotation (une cale en efface la moitié puis attend) : le reste part
  au passage suivant, et deux copies saines restent.
Ces tests demandent Linux.
"""
from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess

import pytest

from test_sauvegarde_instantane_script import (
    ANCIENNE,
    NOUVELLE,
    SCRIPT,
    VERIF_SAINE,
    Copie,
    attendre,
    echec_propre,
    ligne_verif,
    signaux_par_defaut,
)
from test_sauvegarde_instantane_script import (
    banc as banc_de_s5a,  # noqa: F401  (la fixture du premier fichier, reprise sous un autre nom)
)
from test_sauvegarde_instantane_script_fin import en_place, heure, noms, poser

ABIMEE = ligne_verif("abimee")  # la ligne du vrai `principal` (T1-8)
FORME_COPIE = re.compile(r"\d{8}-\d{4}")

# Un `mkdir` qui échoue pour le dossier provisoire (`.en-cours-…`), comme sur un disque plein ou en lecture seule.
FAUX_MKDIR = """#!/bin/sh
case "$*" in *.en-cours-*) [ -z "${FAUX_MKDIR_ECHEC:-}" ] || { echo "mkdir : No space left on device" >&2; exit 1; } ;; esac
exec "$MKDIR_VRAI" "$@"
"""
# `FAUX_PLEIN_RSYNC` : le chemin dont la copie se remplit le disque. La moitié d'un fichier est écrite, puis `rsync` rend 11 (erreur
# d'entrée-sortie), le code du vrai `rsync` ; les autres chemins passent par le vrai (`RSYNC_REEL`). Posé en `RSYNC_VRAI` du banc.
FAUX_PLEIN = """#!/bin/sh
n=$#; i=0
for a; do i=$((i+1)); [ "$i" -ne $((n-1)) ] || src=$a; dest=$a; done
chemin=${src#*/./}
if [ "$chemin" = "${FAUX_PLEIN_RSYNC:-}" ]; then
  mkdir -p "$(dirname "$dest$chemin")" && printf 'moitie' > "$dest$chemin.part"
  echo "rsync: [receiver] write failed on \\"$chemin\\": No space left on device (28)" >&2
  echo "rsync error: error in file IO (code 11)" >&2
  exit 11
fi
exec "$RSYNC_REEL" "$@"
"""
# Deux pannes de `instantane.py`, posées devant le `python3` du banc (rangé sous `python3-base`) : `FAUX_PLEIN_MANIFESTE` (un bout du
# manifeste, puis ENOSPC) et `FAUX_ROTATION_BLOQUEE` (la rotation passe par `bloque.py`).
FAUX_PYTHON_PLEIN = """#!/bin/sh
case "$1" in */instantane.py)
  if [ "$2" = manifeste ] && [ -n "${FAUX_PLEIN_MANIFESTE:-}" ]; then
    printf 'instantane manifeste %s\\n' "$3" >> "$FAUX_JOURNAL"
    printf 'abc' > "$3/MANIFESTE.sha256"
    echo "instantane : manifeste refusée : [Errno 28] No space left on device" >&2
    exit 1
  fi
  if [ "$2" = rotation ] && [ -n "${FAUX_ROTATION_BLOQUEE:-}" ]; then
    printf 'instantane rotation %s %s\\n' "$3" "$4" >> "$FAUX_JOURNAL"
    exec "$(dirname "$0")/python3-base" "$FAUX_BLOQUE_PY" "$@"
  fi ;;
esac
exec "$(dirname "$0")/python3-base" "$@"
"""
# La rotation réelle, mais l'effacement d'une copie renommée en `.a-effacer-…` s'arrête à la moitié : un fichier est effacé, le
# test est prévenu (`FAUX_ARRIVE`), puis le processus attend son signal.
BLOQUE_PY = """import os
import pathlib
import runpy
import shutil
import sys
import time

script = sys.argv[1]
sys.argv = sys.argv[1:]


def rmtree(chemin, *args, **options):
    for f in sorted(pathlib.Path(chemin).rglob("*")):
        if f.is_file():
            f.unlink()
            break
    pathlib.Path(os.environ["FAUX_ARRIVE"]).touch()
    time.sleep(120)


shutil.rmtree = rmtree
runpy.run_path(script, run_name="__main__")
"""


@pytest.fixture
def banc(request: pytest.FixtureRequest) -> Copie:
    b = request.getfixturevalue("banc_de_s5a")
    cales = b.d / "bin"
    (cales / "python3").rename(cales / "python3-base")
    for nom, texte in (("python3", FAUX_PYTHON_PLEIN), ("mkdir", FAUX_MKDIR)):
        (cales / nom).write_text(texte, encoding="utf-8", newline="\n")
        (cales / nom).chmod(0o755)
    (b.d / "plein.sh").write_text(FAUX_PLEIN, encoding="utf-8", newline="\n")
    (b.d / "plein.sh").chmod(0o755)
    (b.d / "bloque.py").write_text(BLOQUE_PY, encoding="utf-8", newline="\n")
    b.base.update({"RSYNC_REEL": b.base["RSYNC_VRAI"], "RSYNC_VRAI": str(b.d / "plein.sh"), "MKDIR_VRAI": shutil.which("mkdir") or "mkdir",
                   "FAUX_BLOQUE_PY": str(b.d / "bloque.py")})
    return b


def panne(banc: Copie, code: int, cause: str, relances: int, **env: str) -> subprocess.CompletedProcess[str]:
    """L'issue de la table E pour un échec : `relances` arrêts et relances de la relecture (0 avant son arrêt, 1 ensuite, jamais deux),
    l'ancienne copie intacte, rien d'autre dans `instantane`, une alerte qui nomme la cause et la copie saine gardée."""
    avant = banc.ancienne()
    r = banc.lancer(**env)
    echec_propre(banc, r, code, "copie Reco en échec", cause, avant)
    assert noms(banc) == [ANCIENNE], r.stderr
    assert (len(banc.docker("stop")), len(banc.docker("start"))) == (relances, relances), r.stderr
    assert [a for a in banc.alertes() if f"la dernière copie saine, {ANCIENNE}, est gardée" in a] != [] and len(banc.alertes()) == 1
    return r


# Un cas par commande, dans l'ordre du script : (identifiant, environnement du banc, code, cause, relances de la relecture).
# L'identifiant commence par le numéro de l'étape de la table E ; `sauvegarde-s6-mutations.mjs` le cite pour la mutation du cas.
CAS = [
    ("e00-flock-propre", {"FAUX_FLOCK_CIBLE": "instantane.lock"}, 4, "flock de l'instantané en erreur (code 1)", 0),
    ("e00-menage", {"FAUX_INSTANTANE_ECHEC": "menage"}, 5, "ménage des restes en échec", 0),
    ("e00-table", {"FAUX_INSTANTANE_ECHEC": "table"}, 5, "instantane.py table en échec", 0),
    ("e01-flock-L2", {"FAUX_FLOCK_CIBLE": "tour.lock"}, 4, "flock du verrou L2 en erreur (code 1)", 0),
    ("e02-flock-L3", {"FAUX_FLOCK_CIBLE": "etape.lock"}, 4, "flock du verrou L3 en erreur (code 1)", 0),
    ("e02-flock-publieur", {"FAUX_FLOCK_CIBLE": ".publication.lock"}, 4, "flock du verrou publieur en erreur (code 1)", 0),
    ("e03-docker-stop", {"FAUX_STOP": "1"}, 5, "arrêt de la relecture en échec", 1),
    ("e04-flock-chaine", {"FAUX_FLOCK_CIBLE": ".review_pipeline.lock"}, 4, "flock du verrou chaine en erreur (code 1)", 1),
    ("e05-mkdir", {"FAUX_MKDIR_ECHEC": "1"}, 5, "dossier provisoire impossible à créer", 1),
    ("e05-rsync-copie", {"FAUX_RSYNC_ECHEC": "editorial"}, 5, "rsync de editorial en échec (code 11)", 1),
    ("e05-rsync-facultatif", {"FAUX_RSYNC_ECHEC": "output/liens"}, 5, "rsync de output/liens en échec (code 11)", 1),
    ("e05-telemetrie", {"FAUX_INSTANTANE_ECHEC": "telemetrie"}, 5, "télémétrie refusée", 1),
    ("e07-ensemble", {"FAUX_INSTANTANE_ECHEC": "ensemble"}, 5, "contrôle d'ensemble refusé", 1),
    ("e09-verif-abimee", {"FAUX_VERIF": ABIMEE, "FAUX_VERIF_RC": "1"}, 5, "vérification de la copie en échec (code 1)", 1),
    ("e09-verif-coupee", {"FAUX_VERIF": VERIF_SAINE, "FAUX_VERIF_RC": "124"}, 5, "vérification de la copie en échec (code 124)", 1),
    ("e10-resume", {"FAUX_INSTANTANE_ECHEC": "resume"}, 5, "résumé refusé", 1),
    ("e11-manifeste", {"FAUX_INSTANTANE_ECHEC": "manifeste"}, 5, "manifeste refusé", 1),
    ("e11-sha256", {"FAUX_CORROMPRE": "editorial/x.txt"}, 5, "sha256sum -c refuse la copie", 1),
    ("e11-ensemble-manifeste", {"FAUX_MANIFESTE_ECHEC": "1"}, 5, "contrôle du manifeste refusé", 1),
    ("e12-nom", {"FAUX_INSTANTANE_ECHEC": "nom"}, 5, "nom de la copie refusé", 1),
    ("e12-mv", {"FAUX_MV_ECHEC": "1"}, 5, "mise en place de la copie impossible", 1),
]


@pytest.mark.parametrize(("env", "code", "cause", "relances"), [c[1:] for c in CAS], ids=[c[0] for c in CAS])
def test_is12_chaque_commande_qui_echoue_laisse_l_ancienne_copie_seule_et_relance_la_relecture_une_fois(
        banc: Copie, env: dict[str, str], code: int, cause: str, relances: int) -> None:
    r = panne(banc, code, cause, relances, **env)
    if relances:  # la relecture arrêtée est relancée avant le ménage final : un seul appel, et après l'arrêt
        appels = banc.appels()
        assert [a.split(" ")[1] for a in appels if a.startswith("compose ")] == ["stop", "start"], r.stderr


def test_is12_e06_une_relance_en_echec_n_arrete_pas_la_copie_alerte_et_le_code_final_est_5(banc: Copie) -> None:
    r = banc.lancer(FAUX_START="1")
    assert r.returncode == 5, r.stderr
    assert noms(banc) == [ANCIENNE, NOUVELLE] and banc.provisoires() == [] and len(banc.docker("start")) == 1  # la copie est cohérente : elle est mise en place
    assert [a for a in banc.alertes() if a.startswith("relecture non relancée")] != [] and len(banc.alertes()) == 1  # pas « copie Reco en échec »


@pytest.mark.parametrize("chemin", ["editorial", "output/transcripts", "output/liens"], ids=["premier-chemin", "chemin-du-milieu", "facultatif"])
def test_is13_un_disque_plein_pendant_les_copies_efface_le_provisoire_et_ne_copie_pas_la_suite(banc: Copie, chemin: str) -> None:
    r = panne(banc, 5, f"rsync de {chemin} en échec (code 11)", 1, FAUX_PLEIN_RSYNC=chemin)
    assert "No space left on device" in r.stderr  # la cale a joué : une moitié de fichier a été écrite, puis effacée avec le provisoire
    assert [a for a in banc.appels() if a.startswith("rsync")][-1] == f"rsync {chemin}"  # aucun chemin copié après le disque plein


def test_is13_un_disque_plein_pendant_le_manifeste_n_est_pas_controle_ni_mis_en_place(banc: Copie) -> None:
    r = panne(banc, 5, "manifeste refusé : instantane : manifeste refusée : [Errno 28] No space left on device", 1, FAUX_PLEIN_MANIFESTE="1")
    assert "instantane manifeste R/instantane/.en-cours-N" in banc.appels()  # la cale a joué
    assert not any(a.startswith(("sha256sum", "instantane nom", "instantane rotation")) for a in banc.appels()), r.stderr  # F17 : rien après


@pytest.mark.parametrize(("signal_", "code"), [(signal.SIGHUP, 129), (signal.SIGINT, 130), (signal.SIGTERM, 143)], ids=["HUP", "INT", "TERM"])
def test_is14_une_rotation_interrompue_laisse_deux_copies_saines_et_le_reste_part_au_passage_suivant(banc: Copie, signal_: int, code: int) -> None:
    vieille = poser(banc, "20261123-0300", 2)
    (vieille / "editorial.txt").write_bytes(b"vieille")
    avant = banc.ancienne()
    with signaux_par_defaut():
        p = subprocess.Popen(["sh", str(SCRIPT)], env=banc.env(FAUX_ROTATION_BLOQUEE="1"), stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True, start_new_session=True)
    try:
        attendre(banc.d / "arrive")  # la vieille copie est renommée, la moitié effacée : le signal tombe au milieu
        os.killpg(p.pid, signal_)
        p.communicate(timeout=30)
    finally:
        p.kill()
    assert p.returncode == code
    assert sorted(n for n in noms(banc) if FORME_COPIE.fullmatch(n)) == [ANCIENNE, NOUVELLE]  # pas de copie à moitié sous un nom de copie
    assert (en_place(banc) / "RESUME.json").is_file() and banc.ancienne() == avant and banc.provisoires() == []
    assert (banc.racine / "instantane/.a-effacer-20261123-0300").is_dir()  # le reste attend le ménage du passage suivant
    assert len(banc.docker("start")) == 1 and banc.alertes() == []  # la relecture est relancée dès E6 ; un signal n'alerte pas
    r = banc.lancer(RECO_HORAIRE_MAINTENANT=heure(1))
    assert r.returncode == 0, r.stderr
    assert "efface\t.a-effacer-20261123-0300" in r.stderr
    assert noms(banc) == [NOUVELLE, "20261125-1200"]  # le reste est parti, la rotation du passage suivant a laissé deux copies saines
    assert (en_place(banc) / "RESUME.json").is_file() and (banc.racine / "instantane/20261125-1200/RESUME.json").is_file()
