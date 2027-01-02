"""IS-3 à IS-9 et CMP-V de PR-SAUVEGARDE (tranche S5a ; plan du 25/11/2026, § 3 E0 à E8 et § 5) : le script de la copie de nuit,
`deploy/venus-v2/instantane-v2.sh`, et le service `verif-copie` du compose. Le script est joué en entier, avec le vrai
`instantane.py`, de vrais `flock`, `rsync` et `sha256sum` : des cales sur le `PATH` (`flock`, `rsync`, `python3`, `sha256sum`, `timeout`)
et un faux `docker` (celui de `test_atelier_commun_verrous.py`, qui note l'état des quatre verrous à l'arrêt et à la relance de la
relecture ; pour `verif-copie`, il rend la ligne `FAUX_VERIF` et le code `FAUX_VERIF_RC`) écrivent dans un seul journal commun, pour
lire l'ordre. Une cale n'échoue que sur ce que le test désigne (un fichier de verrou, un chemin de `rsync`, une sous-commande
d'`instantane.py`). Les attendus sont écrits en dur (F6). Ces tests demandent Linux (sauf CMP-V). Le banc est repris par
`test_sauvegarde_instantane_script_fin.py` (S5b : IS-1, IS-2, la fin d'IS-3 et d'IS-9 ; S5c : E0 version, E13, IS-10 et IS-11).
"""
from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
import yaml

from atelier_linux import exiger_linux
from atelier_tour_banc import verrou_tenu
from test_atelier_commun import DELAI, HOTE, Banc, q
from test_atelier_commun_verrous import FAUX_DOCKER

SCRIPT = HOTE / "instantane-v2.sh"
COMPOSE = HOTE / "compose.yml"
COPIES = ("editorial", "publication", "vignettes", "arbitrages", "donnees-outils", "output/pipeline", "output/transcripts")
# `output/youtube` et `output/reconciliation` manquent : notés, jamais créés. Depuis le 31/12/2026, les sept derniers sont facultatifs.
FACULTATIFS_PRESENTS = ("output/liens", "output/curation", "output/rapprochement", "output/types_proposes.json", "output/rss",
                        "output/review-undo", "output/dedup-backup", "output/match_audit", "output/enrich_audit", "output/publication")
HORS_COPIE = ("output/tour/durees.json", "output/cache/c.txt", "data/site/t.txt", "tls/k.pem", "journaux/j.log")
ANCIENNE = "20261124-0300"
BASE = "[l2=tenu l3=tenu pub=tenu chaine=libre]"  # l'état des verrous à l'arrêt et à la relance de la relecture
JOURNAL_NOMINAL = [
    "flock -n -E 75 4 -> instantane.lock", "instantane menage R/instantane", "instantane table",
    "flock -w 2400 -E 75 8 -> tour.lock", "flock -w 60 -E 75 7 -> etape.lock", "flock -w 60 -E 75 6 -> .publication.lock",
    f"compose stop review {BASE}", "flock -w 60 -E 75 5 -> .review_pipeline.lock",
    *(f"rsync {c}" for c in (*COPIES, *FACULTATIFS_PRESENTS)),
    "instantane telemetrie R/output/telemetry/reco_metrics.sqlite R/instantane/.en-cours-N/output/telemetry/reco_metrics.sqlite",
    f"compose start review {BASE}", "instantane ensemble R/instantane/.en-cours-N",
]
VERSION = "v-essai"
VERSION_ENV = "v-deployee"  # celle de `.env` du banc : l'environnement (VERSION) l'emporte, sans elle `.env` donne celle-ci
NOUVELLE = "20261125-1100"  # le nom que prend la copie : `RECO_HORAIRE_MAINTENANT` du banc (12 h 00, heure de Paris) en UTC


def ligne_verif(cas: str) -> str:
    """La ligne de `verif-copie` d'un cas (saine, gardee, abimee, sans-publication), écrite par le vrai `principal` de `scripts/verifier-copie.ts`
    (`tests/catalog/verifierCopie.test.ts`, VC-8 ; T1-8, F1 côté consommateur) : jamais une forme écrite à la main."""
    return (Path(__file__).parent / "fixtures/sauvegarde" / f"verif-copie-{cas}.json").read_text(encoding="utf-8").rstrip("\n")


def verif(numero: int, cas: str = "saine") -> str:
    """La ligne de `cas` du vrai `principal`, au numéro demandé (seul ce champ change : le banc veut un numéro au-dessus de celui de ANCIENNE, 3)."""
    return json.dumps({**json.loads(ligne_verif(cas)), "numero": numero}, separators=(",", ":"), ensure_ascii=False)


NUMERO = 7  # le numéro de la copie du banc
VERIF_SAINE = verif(NUMERO)
EMPREINTE = json.loads(ligne_verif("saine"))["empreinte"]  # celle de la fixture, pour les attendus
JOURNAL_FIN = [  # E9 à E13 : la borne de 900 s, la copie en lecture seule, le résumé avant le manifeste, le contrôle avant le nom, la rotation après le mv
    "timeout --kill-after=60s 900 docker compose run --rm -T --name reco-v2-etape-N -v R/instantane/.en-cours-N:/copie:ro verif-copie",
    f"instantane resume R/instantane/.en-cours-N R/instantane/.en-cours-N.verification.json {VERSION}",
    "instantane manifeste R/instantane/.en-cours-N", "sha256sum -c --strict --quiet MANIFESTE.sha256",
    "instantane ensemble R/instantane/.en-cours-N --manifeste", "instantane nom R/instantane", f"instantane rotation R/instantane {NOUVELLE}",
]

FAUX_FLOCK = """#!/bin/sh
for d; do :; done
cible=$(basename "$(readlink "/proc/$$/fd/$d")")
printf 'flock %s -> %s\\n' "$*" "$cible" >> "$FAUX_JOURNAL"
[ "$cible" != "${FAUX_FLOCK_CIBLE:-}" ] || exit 1
exec "$FLOCK_VRAI" "$@"
"""
# `FAUX_RSYNC_BLOQUE` : attend un fichier que le test écrit (F15), après avoir dit qu'il est arrivé
FAUX_RSYNC = """#!/bin/sh
n=$#; i=0
for a; do i=$((i+1)); [ "$i" -ne $((n-1)) ] || src=$a; done
chemin=${src#*/./}
printf 'rsync %s\\n' "$chemin" >> "$FAUX_JOURNAL"
if [ "$chemin" = "${FAUX_RSYNC_BLOQUE:-}" ]; then
  : > "$FAUX_ARRIVE"
  while [ ! -e "$FAUX_LIBERE" ]; do sleep 0.05; done
fi
[ "$chemin" != "${FAUX_RSYNC_ECHEC:-}" ] || { echo "rsync : échec d'essai" >&2; exit 11; }
exec "$RSYNC_VRAI" "$@"
"""
# `FAUX_INSTANTANE_ECHEC` : la sous-commande qui échoue ; `FAUX_LISTE` : où noter les fichiers de la copie à l'appel d'`ensemble`
FAUX_PYTHON = f"""#!/bin/sh
case "$1" in */instantane.py)
  script=$1; shift
  printf 'instantane %s\\n' "$*" >> "$FAUX_JOURNAL"
  [ "$1" != "${{FAUX_INSTANTANE_ECHEC:-}}" ] || {{ echo "instantane : $1 refusée : essai" >&2; exit 1; }}
  [ "$3" != --manifeste ] || [ -z "${{FAUX_MANIFESTE_ECHEC:-}}" ] || {{ echo "instantane : ensemble refusée : essai du manifeste" >&2; exit 1; }}
  if [ "$1" = ensemble ] && [ "$3" != --manifeste ] && [ -n "${{FAUX_LISTE:-}}" ]; then (cd "$2" && find . -type f | sort) > "$FAUX_LISTE"; fi
  set -- "$script" "$@" ;;
esac
exec {q(sys.executable)} "$@"
"""

# Le faux `docker` de `verif-copie` : la ligne JSON (`FAUX_VERIF`) et le code (`FAUX_VERIF_RC`) de la vérification ; le reste va au faux `docker` commun.
FAUX_DOCKER_VERIF = """#!/bin/sh
[ "$1" != stop ] || : > "$FAUX_LIBERE"  # le conteneur arrêté, le client de `verif-copie` bloqué (FAUX_VERIF_BLOQUE) finit, comme le vrai
case "$*" in *verif-copie*)
  [ ! -e "/proc/$$/fd/4" ] || echo "verif-copie : le verrou propre de l'instantané (descripteur 4) est hérité" >> "$FAUX_JOURNAL"
  # Sous `dash`, `fonction 4>&- &` garde une copie du descripteur dans le sous-shell du fond (piège vu dans la V1, 6/12/2026) :
  # parmi les ancêtres de ce client, seul le script lui-même tient le verrou propre.
  n=0; p=$PPID
  while [ "${p:-1}" -gt 1 ]; do
    for f in /proc/"$p"/fd/*; do case "$(readlink "$f")" in */instantane.lock) n=$((n + 1)); break ;; esac; done
    p=$(awk '/^PPid:/ { print $2 }' /proc/"$p"/status)  # pas `stat` : un nom de commande avec une espace y décale les champs
  done
  [ "$n" -le 1 ] || echo "verif-copie : le verrou propre de l'instantané est tenu par $n processus" >> "$FAUX_JOURNAL"
  printf '%s\\n' "${RECO_V2_VERSION:-}" > "$FAUX_JOURNAL.image"  # T1-7 : la version que `docker compose` verrait pour l'image de `verif-copie`
  if [ -n "${FAUX_VERIF_BLOQUE:-}" ]; then : > "$FAUX_ARRIVE"; while [ ! -e "$FAUX_LIBERE" ]; do sleep 0.05; done; fi
  printf '%s\\n' "$FAUX_VERIF"; exit "${FAUX_VERIF_RC:-0}" ;; esac
exec "$(dirname "$0")/docker-base" "$@"
"""
FAUX_TIMEOUT = """#!/bin/sh
case "$*" in *verif-copie*) printf 'timeout %s\\n' "$*" >> "$FAUX_JOURNAL" ;; esac
exec "$TIMEOUT_VRAI" "$@"
"""
# `FAUX_CORROMPRE` : un fichier de la copie (chemin relatif, le script est dans la copie) qui change juste avant le contrôle
FAUX_SHA256 = """#!/bin/sh
printf 'sha256sum %s\\n' "$*" >> "$FAUX_JOURNAL"
[ -z "${FAUX_CORROMPRE:-}" ] || printf x >> "$FAUX_CORROMPRE"
exec "$SHA256_VRAI" "$@"
"""
FAUX_MV = """#!/bin/sh
[ -z "${FAUX_MV_ECHEC:-}" ] || { echo "mv : échec d'essai" >&2; exit 1; }
exec "$MV_VRAI" "$@"
"""


def octets(dossier: Path) -> dict[str, bytes]:
    return {p.relative_to(dossier).as_posix(): p.read_bytes() for p in sorted(dossier.rglob("*")) if p.is_file()}


class Copie(Banc):
    def __init__(self, dossier: Path) -> None:
        super().__init__(dossier)
        self.racine = dossier / "racine"
        for chemin in (*COPIES, *FACULTATIFS_PRESENTS, *HORS_COPIE):
            cible = self.racine / chemin
            cible.parent.mkdir(parents=True, exist_ok=True)
            if chemin.endswith(".json") and chemin not in HORS_COPIE:
                cible.write_text("{}\n", encoding="utf-8", newline="\n")
            elif chemin in HORS_COPIE:
                cible.write_text(chemin, encoding="utf-8", newline="\n")
            else:
                cible.mkdir(exist_ok=True)
                (cible / "x.txt").write_text(chemin, encoding="utf-8", newline="\n")
        (self.racine / "verrous").mkdir()
        (self.racine / ".env").write_text(f"RECO_V2_VERSION={VERSION_ENV}\n", encoding="utf-8", newline="\n")  # ce que `deployer-v2.sh` y écrit (T1-7)
        for f in ("verrous/tour.lock", "verrous/etape.lock", "publication/.publication.lock", "output/.review_pipeline.lock"):
            (self.racine / f).touch()
        base = self.racine / "output/telemetry/reco_metrics.sqlite"
        base.parent.mkdir(parents=True)
        with sqlite3.connect(base) as c:
            c.execute("create table t (a integer)")
            c.executemany("insert into t values (?)", [(i,) for i in range(50)])
        ancienne = self.racine / "instantane" / ANCIENNE
        ancienne.mkdir(parents=True)
        (ancienne / "RESUME.json").write_text('{"numero": 3}\n', encoding="utf-8", newline="\n")
        (ancienne / "editorial.txt").write_bytes(b"\x00ancienne\xff")
        for nom, texte in (("flock", FAUX_FLOCK), ("rsync", FAUX_RSYNC), ("python3", FAUX_PYTHON), ("docker-base", FAUX_DOCKER),
                           ("docker", FAUX_DOCKER_VERIF), ("timeout", FAUX_TIMEOUT), ("sha256sum", FAUX_SHA256),
                           ("mv", FAUX_MV)):
            (dossier / "bin" / nom).write_text(texte, encoding="utf-8", newline="\n")
            (dossier / "bin" / nom).chmod(0o755)
        self.base.update({"RECO_V2_RACINE": str(self.racine), "FLOCK_VRAI": shutil.which("flock") or "flock",
                          "RSYNC_VRAI": shutil.which("rsync") or "rsync", "FAUX_ARRIVE": str(dossier / "arrive"),
                          "FAUX_LIBERE": str(dossier / "libere"), "TIMEOUT_VRAI": shutil.which("timeout") or "timeout",
                          "SHA256_VRAI": shutil.which("sha256sum") or "sha256sum", "MV_VRAI": shutil.which("mv") or "mv", "RECO_V2_VERSION": VERSION, "FAUX_VERIF": VERIF_SAINE})

    def lancer(self, **plus: str) -> subprocess.CompletedProcess[str]:
        r = subprocess.run(["sh", str(SCRIPT)], env=self.env(**plus), capture_output=True, text=True, timeout=DELAI, check=False)
        r.stderr = f"{r.stderr}\n--- journal ---\n" + "\n".join(self.appels())  # un test rouge montre ce que le script a fait
        return r

    def appels(self) -> list[str]:
        return [re.sub(r"(en-cours|reco-v2-etape)-\d+", r"\1-N", ligne.replace(str(self.racine), "R")) for ligne in self.journal()]

    def docker(self, debut: str) -> list[str]:
        return [a for a in self.appels() if a.startswith(f"compose {debut}")]

    def alertes(self) -> list[str]:
        corps = (re.search(r"--data (\{.*\}) http", ligne) for ligne in self.journal("curl"))
        return [json.loads(m.group(1))["body"] for m in corps if m]

    def provisoires(self) -> list[str]:
        return sorted(p.name for p in (self.racine / "instantane").glob(".en-cours-*"))

    def ancienne(self) -> dict[str, bytes]:
        return octets(self.racine / "instantane" / ANCIENNE)


@pytest.fixture
def banc(tmp_path: Path) -> Copie:
    exiger_linux("sh", "timeout", "cksum", "sed", "flock", "readlink", "rsync", "find", "awk", "basename")
    return Copie(tmp_path)


def tiers_libere(banc: Copie) -> str:
    return f"echo tiers-libere >> {q(str(banc.d / 'docker.log'))}"


def echec_propre(banc: Copie, r: subprocess.CompletedProcess[str], code: int, motif: str, dans_l_alerte: str, avant: dict[str, bytes]) -> None:
    """Ce que fait chaque échec, après E0 (§ 3) : l'ancienne copie intacte, aucun provisoire, une alerte qui nomme la cause et la copie gardée."""
    assert r.returncode == code, r.stderr
    assert banc.ancienne() == avant and banc.provisoires() == []
    assert [a for a in banc.alertes() if motif in a and dans_l_alerte in a and ANCIENNE in a] != [], banc.alertes()


# --- la copie jusqu'à E8 -----------------------------------------------------------------------------------------------

def test_is0_la_copie_jusqu_a_e8_va_dans_l_ordre_et_ne_copie_que_ce_que_dit_la_table(banc: Copie) -> None:
    r = banc.lancer(FAUX_LISTE=str(banc.d / "liste"))
    assert (r.returncode, r.stdout) == (0, ""), r.stderr
    assert banc.appels() == [*JOURNAL_NOMINAL, *JOURNAL_FIN]
    assert (banc.d / "liste").read_text(encoding="utf-8").splitlines() == sorted(
        [c if c.endswith(".json") else f"{c}/x.txt" for c in (f"./{c}" for c in (*COPIES, *FACULTATIFS_PRESENTS))]
        + ["./output/telemetry/reco_metrics.sqlite", "./publication/.publication.lock"])
    assert banc.alertes() == [] and banc.provisoires() == []
    assert not (banc.racine / "output/youtube").exists() and not (banc.racine / "output/reconciliation").exists()  # jamais créés à la source
    assert not (banc.racine / "output/graphies").exists()  # RV1-1 : un hôte neuf n'a pas encore le registre, la copie réussit sans lui


def test_is0_sans_base_de_telemetrie_la_copie_continue_et_rien_n_est_cree_a_la_source(banc: Copie) -> None:
    (banc.racine / "output/telemetry/reco_metrics.sqlite").unlink()
    (banc.racine / "output/telemetry").rmdir()
    r = banc.lancer()
    assert r.returncode == 0, r.stderr
    assert not (banc.racine / "output/telemetry").exists()


def test_is0_les_restes_d_une_nuit_ratee_sont_effaces_et_dits_au_journal(banc: Copie) -> None:
    (banc.racine / "instantane/.en-cours-777").mkdir()
    (banc.racine / "instantane/.a-effacer-20261123-0300").mkdir()
    r = banc.lancer()
    assert r.returncode == 0, r.stderr
    assert "instantane : restes effacés (F4) :\nefface\t.a-effacer-20261123-0300\nefface\t.en-cours-777\n" in r.stderr
    assert sorted(p.name for p in (banc.racine / "instantane").iterdir()) == [ANCIENNE, NOUVELLE]


# --- IS-3 : une commande échoue, à trois moments ----------------------------------------------------------------------

def test_is3_avant_l_arret_le_flock_de_l3_en_erreur_ne_touche_pas_a_la_relecture(banc: Copie) -> None:
    avant = banc.ancienne()
    r = banc.lancer(FAUX_FLOCK_CIBLE="etape.lock")
    echec_propre(banc, r, 4, "copie Reco en échec", "L3", avant)
    assert banc.docker("") == [] and not any(a.startswith("rsync") for a in banc.appels())


def test_is3_entre_l_arret_et_la_relance_un_rsync_en_echec_relance_la_relecture(banc: Copie) -> None:
    avant = banc.ancienne()
    r = banc.lancer(FAUX_RSYNC_ECHEC="output/rss")
    echec_propre(banc, r, 5, "copie Reco en échec", "output/rss", avant)
    assert banc.docker("stop") == [f"compose stop review {BASE}"] and banc.docker("start") == [f"compose start review {BASE}"]
    assert "rsync output/review-undo" not in banc.appels()


def test_is3_apres_la_relance_un_controle_d_ensemble_refuse_n_en_relance_pas_une_seconde_fois(banc: Copie) -> None:
    avant = banc.ancienne()
    r = banc.lancer(FAUX_INSTANTANE_ECHEC="ensemble")
    # le refus d'E7, pas celui du contrôle du manifeste qui suit E9 (le faux refuse les deux) : rien n'est vérifié après le refus (S5a, M11)
    echec_propre(banc, r, 5, "copie Reco en échec", "contrôle d'ensemble refusé", avant)
    assert not [a for a in banc.appels() if "verif-copie" in a], banc.appels()
    assert len(banc.docker("start")) == 1 and banc.appels().index(f"compose start review {BASE}") < banc.appels().index("instantane ensemble R/instantane/.en-cours-N")


@pytest.mark.parametrize("chemin", ["donnees-outils", "output/transcripts"])
def test_is3_un_chemin_copie_absent_de_la_source_refuse_la_copie_alors_qu_un_facultatif_absent_passe(banc: Copie, chemin: str) -> None:
    shutil.rmtree(banc.racine / chemin)
    avant = banc.ancienne()
    echec_propre(banc, banc.lancer(), 5, "copie Reco en échec", f"rsync de {chemin} en échec", avant)


def test_is3_un_hote_neuf_sans_les_chemins_qui_n_existent_qu_apres_leur_premiere_ecriture_est_sauvegarde(banc: Copie) -> None:
    # Voisin : le test ci-dessus, qui attend un échec ; ici la copie doit réussir (31/12/2026, constaté sur l'hôte réel).
    (banc.racine / "output/types_proposes.json").unlink()
    for chemin in ("output/rss", "output/review-undo", "output/dedup-backup", "output/match_audit", "output/enrich_audit",
                   "output/publication"):
        shutil.rmtree(banc.racine / chemin)
    r = banc.lancer()
    assert r.returncode == 0, r.stderr
    assert banc.alertes() == [] and not (banc.racine / "output/rss").exists()


@pytest.mark.parametrize("cas, code, texte", [
    ("instantane.lock", 3, "le verrou de l'instantané ne s'ouvre pas"), ("tour.lock", 3, "verrou L2 impossible à ouvrir"),
    ("FAUX:instantane.lock", 4, "flock de l'instantané en erreur (code 1)"), ("FAUX:tour.lock", 4, "flock du verrou L2 en erreur (code 1)")],
    ids=["propre-ne-s-ouvre-pas", "L2-ne-s-ouvre-pas", "propre-flock-en-erreur", "L2-flock-en-erreur"])
def test_is3_un_verrou_qui_ne_s_ouvre_pas_ou_dont_flock_est_en_erreur_refuse_avec_son_code(banc: Copie, cas: str, code: int, texte: str) -> None:
    avant, plus = banc.ancienne(), {}
    if cas.startswith("FAUX:"):
        plus["FAUX_FLOCK_CIBLE"] = cas.removeprefix("FAUX:")
    else:
        (banc.racine / "verrous" / cas).unlink(missing_ok=True)
        (banc.racine / "verrous" / cas).mkdir()  # un dossier à la place du fichier
    echec_propre(banc, banc.lancer(**plus), code, "copie Reco en échec", texte, avant)


def test_is3_sans_copie_precedente_l_alerte_dit_aucune_copie_saine(banc: Copie) -> None:
    shutil.rmtree(banc.racine / "instantane" / ANCIENNE)
    r = banc.lancer(FAUX_RSYNC_ECHEC="editorial")
    assert r.returncode == 5 and banc.provisoires() == []
    assert [a for a in banc.alertes() if "aucune copie saine" in a and ANCIENNE not in a] != []


def test_is3_une_base_de_telemetrie_abimee_refuse_la_copie_et_relance_la_relecture(banc: Copie) -> None:
    (banc.racine / "output/telemetry/reco_metrics.sqlite").write_bytes(b"pas une base SQLite" * 400)
    avant = banc.ancienne()
    echec_propre(banc, banc.lancer(), 5, "copie Reco en échec", "télémétrie refusée : instantane : telemetrie refusée : file is not a database", avant)
    assert len(banc.docker("start")) == 1


def test_is3_un_lien_symbolique_dans_les_donnees_refuse_la_copie_et_est_nomme(banc: Copie) -> None:
    (banc.racine / "editorial/lien").symlink_to("x.txt")
    avant = banc.ancienne()
    echec_propre(banc, banc.lancer(), 5, "copie Reco en échec", "editorial/lien", avant)


# --- IS-4 : un signal ------------------------------------------------------------------------------------------------

@contextlib.contextmanager
def signaux_par_defaut() -> Iterator[None]:
    """Le script lancé dans ce bloc reçoit HUP et INT avec leur effet par défaut, comme sous la crontab. Un shell ne peut pas capter un
    signal ignoré dès son lancement : sous l'avant-fusion, lancé par `setsid nohup … &`, ils l'étaient, et les cas HUP et INT rougissaient
    (26/11). Un signal capté ici revient à son effet par défaut chez le fils, au contraire d'un signal ignoré (`preexec_fn` : PLW1509)."""
    avant = {s: signal.signal(s, lambda *_: None) for s in (signal.SIGHUP, signal.SIGINT)}
    try:
        yield
    finally:
        for s, h in avant.items():
            signal.signal(s, h)


def attendre(chemin: Path) -> None:
    fin = time.monotonic() + 30
    while not chemin.exists() and time.monotonic() < fin:
        time.sleep(0.05)
    assert chemin.exists(), chemin


@pytest.mark.parametrize("groupe", [False, True], ids=["au-script", "au-groupe"])
@pytest.mark.parametrize("signal_, code", [(signal.SIGHUP, 129), (signal.SIGINT, 130), (signal.SIGTERM, 143)], ids=["HUP", "INT", "TERM"])
def test_is4_un_signal_entre_l_arret_et_la_relance_relance_et_nettoie(banc: Copie, signal_: int, code: int, groupe: bool) -> None:
    avant = banc.ancienne()
    with signaux_par_defaut():
        p = subprocess.Popen(["sh", str(SCRIPT)], env=banc.env(FAUX_RSYNC_BLOQUE="output/rss"), stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True, start_new_session=True)
    try:
        attendre(banc.d / "arrive")
        if groupe:
            os.killpg(p.pid, signal_)
        else:  # dash ne traite le signal qu'à la fin de la commande en cours : la cale finit, le trap sort aussitôt après
            p.send_signal(signal_)
            (banc.d / "libere").touch()
        p.communicate(timeout=30)
    finally:
        p.kill()
    assert p.returncode == code
    assert banc.docker("start") == [f"compose start review {BASE}"] and "rsync output/review-undo" not in banc.appels()
    assert banc.ancienne() == avant and banc.provisoires() == [] and banc.alertes() == []


@pytest.mark.parametrize("signal_, code", [(signal.SIGHUP, 129), (signal.SIGINT, 130), (signal.SIGTERM, 143)], ids=["HUP", "INT", "TERM"])
def test_is4_un_signal_pendant_l_attente_de_l2_est_traite_aussitot_sans_relance(banc: Copie, signal_: int, code: int) -> None:
    with verrou_tenu(banc.racine / "verrous/tour.lock"):
        with signaux_par_defaut():
            p = subprocess.Popen(["sh", str(SCRIPT)], env=banc.env(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            fin = time.monotonic() + 30
            while "flock -w 2400 -E 75 8 -> tour.lock" not in banc.appels() and time.monotonic() < fin:
                time.sleep(0.05)
            p.send_signal(signal_)
            p.communicate(timeout=30)  # l'attente est de 2 400 s : un signal qui attendrait le `flock` ne finirait pas
        finally:
            p.kill()
    assert p.returncode == code
    assert banc.docker("") == [] and banc.provisoires() == []


@pytest.mark.parametrize("signal_, code", [(signal.SIGHUP, 129), (signal.SIGINT, 130), (signal.SIGTERM, 143)], ids=["HUP", "INT", "TERM"])
def test_is4_un_signal_pendant_la_verification_de_e9_arrete_le_conteneur_et_nettoie_aussitot(banc: Copie, signal_: int, code: int) -> None:
    """T1-5 : la vérification (E9) tourne en fond, suivie de `wait` ; le faux `docker` de `verif-copie` ne finit que lorsqu'un `docker stop` le
    libère (ou le test, après coup) : un signal qui attendrait la fin de la vérification, ou qui ne ferait pas `docker stop`, ne finirait pas
    (marge de 30 s, F15)."""
    avant = banc.ancienne()
    with signaux_par_defaut():
        p = subprocess.Popen(["sh", str(SCRIPT)], env=banc.env(FAUX_VERIF_BLOQUE="1"), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             text=True, start_new_session=True)
    try:
        attendre(banc.d / "arrive")
        p.send_signal(signal_)
        try:
            p.communicate(timeout=30)
        except subprocess.TimeoutExpired:
            pytest.fail("le script n'a pas rendu la main pendant E9 : le signal attend la fin de la vérification")
    finally:
        (banc.d / "libere").touch()  # le faux client ne reste pas orphelin
        p.kill()
    assert p.returncode == code
    assert "stop reco-v2-etape-N" in banc.appels() and banc.docker("start") == [f"compose start review {BASE}"]
    assert not any("verrou propre" in a for a in banc.appels())
    assert banc.ancienne() == avant and banc.provisoires() == [] and banc.alertes() == []


# --- IS-5, IS-6, IS-7 : l'attente de L2, l'ordre des prises, la relecture absente ----------------------------------------

def test_is5_l2_tenu_au_dela_de_l_attente_rend_75_alerte_et_n_appelle_pas_docker(banc: Copie) -> None:
    avant = banc.ancienne()
    with verrou_tenu(banc.racine / "verrous/tour.lock"):
        r = banc.lancer(RECO_V2_INSTANTANE_ATTENTE="1")
    echec_propre(banc, r, 75, "copie Reco en échec", "L2", avant)
    assert banc.docker("") == [] and "flock -w 1 -E 75 8 -> tour.lock" in banc.appels()


def test_is5_l2_rendu_pendant_l_attente_la_copie_attend_puis_se_fait(banc: Copie) -> None:
    with verrou_tenu(banc.racine / "verrous/tour.lock", 2, tiers_libere(banc)):
        r = banc.lancer()
    assert r.returncode == 0, r.stderr
    appels = banc.appels()
    assert appels.index("tiers-libere") < appels.index(f"compose stop review {BASE}")


@pytest.mark.parametrize("valeur", ["012", "0", "abc", "-5", "1.5", "2 400"])
def test_is5_une_attente_mal_formee_rend_2_sans_rien_prendre(banc: Copie, valeur: str) -> None:
    r = banc.lancer(RECO_V2_INSTANTANE_ATTENTE=valeur)
    # rien pris ni lancé, sauf la lecture que l'alerte fait de la dernière copie saine (T1-10)
    assert r.returncode == 2 and banc.appels() == ["instantane derniere R/instantane"], r.stderr
    assert [a for a in banc.alertes() if "RECO_V2_INSTANTANE_ATTENTE" in a] != []


@pytest.mark.parametrize("fichier, avant_l_arret", [("verrous/etape.lock", True), ("publication/.publication.lock", True),
                                                    ("output/.review_pipeline.lock", False)], ids=["L3", "publieur", "chaine"])
def test_is6_un_verrou_tenu_par_un_tiers_est_attendu_et_la_relecture_n_est_arretee_qu_apres_le_publieur(
        banc: Copie, fichier: str, avant_l_arret: bool) -> None:
    with verrou_tenu(banc.racine / fichier, 2, tiers_libere(banc)):
        r = banc.lancer()
    assert r.returncode == 0, r.stderr
    appels = banc.appels()
    arret, tiers = appels.index(f"compose stop review {BASE.replace('chaine=libre', 'chaine=tenu') if not avant_l_arret else BASE}"), appels.index("tiers-libere")
    assert (tiers < arret) == avant_l_arret and tiers < appels.index("rsync editorial")  # la chaîne : tenue par le tiers à l'arrêt, prise après lui


def test_is7_relecture_absente_ni_arret_ni_relance(banc: Copie) -> None:
    r = banc.lancer(RECO_V2_RELECTURE="absente")
    assert r.returncode == 0, r.stderr
    assert banc.docker("") == [] and "instantane ensemble R/instantane/.en-cours-N" in banc.appels()
    assert [a for a in banc.appels() if a.startswith("flock -w 60")] == ["flock -w 60 -E 75 7 -> etape.lock", "flock -w 60 -E 75 6 -> .publication.lock",
                                                                        "flock -w 60 -E 75 5 -> .review_pipeline.lock"]


# --- IS-8 : relance ou arrêt en échec ----------------------------------------------------------------------------------

def test_is8_une_relance_en_echec_n_arrete_pas_la_copie_et_le_code_final_est_5(banc: Copie) -> None:
    r = banc.lancer(FAUX_START="1")
    assert r.returncode == 5, r.stderr
    assert len(banc.docker("start")) == 1 and "instantane ensemble R/instantane/.en-cours-N" in banc.appels()  # la copie est allée jusqu'à E7
    assert banc.alertes() == ["relecture non relancée (code 1)"] and banc.provisoires() == []


def test_is8_un_arret_en_echec_relance_la_relecture_et_ne_copie_rien(banc: Copie) -> None:
    avant = banc.ancienne()
    r = banc.lancer(FAUX_STOP="1")
    echec_propre(banc, r, 5, "copie Reco en échec", "arrêt de la relecture", avant)
    assert len(banc.docker("start")) == 1 and not any(a.startswith(("rsync", "instantane telemetrie")) for a in banc.appels())


# --- IS-9 : un second instantané -----------------------------------------------------------------------------------------

def test_is9_un_second_instantane_rend_75_sans_rien_toucher_ni_alerter(banc: Copie) -> None:
    reste = banc.racine / "instantane/.en-cours-777"
    reste.mkdir()  # celui du premier instantané : le second ne doit pas le ranger
    with verrou_tenu(banc.racine / "verrous/instantane.lock"):
        r = banc.lancer()
    assert r.returncode == 75 and reste.is_dir(), r.stderr
    assert banc.appels() == ["flock -n -E 75 4 -> instantane.lock"] and banc.alertes() == []


# --- CMP-V : le service `verif-copie` (SAUV-D5) -------------------------------------------------------------------------

def test_cmp_v_verif_copie_n_a_ni_reseau_ni_montage_ni_environnement_du_publieur() -> None:
    s = yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))["services"]["verif-copie"]
    assert (s["profiles"], s["network_mode"], s.get("restart", "no")) == (["outils"], "none", "no")
    assert s["image"] == "reco-v2-publieur:${RECO_V2_VERSION:?}"  # le code du publieur : `verifier-copie.ts` et ses vecteurs
    assert "volumes" not in s and "env_file" not in s and "entrypoint" not in s  # la copie est donnée à `docker compose run`
    assert [k for k in s.get("environment", {}) if k == "RECO_ARBITRAGES" or k.startswith("RECO_PUBLICATION_")] == []
    assert s["command"] == ["node", "scripts/verifier-copie.ts", "--copie", "/copie", "--source", "un-bon-moment", "--etat", "/etat/etat.json"]
    assert s["tmpfs"] == ["/etat:uid=1000,gid=1000"]  # le seul endroit écrit
