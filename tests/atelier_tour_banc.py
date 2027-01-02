"""Le banc des tests du tour de la V2 (PR-ATELIER, tranche C1b) : `tests/test_atelier_tour.py` et `tests/test_atelier_tour_etapes.py`
jouent `deploy/venus-v2/tour-v2.sh` en entier avec lui.

Même banc que `test_atelier_commun.py` (ses aides sont importées : le faux `crontab`, le faux `curl`, le `python3` de l'hôte),
avec un faux `docker` plus riche : chaque `docker compose run` est joué d'après une règle (code, sortie, durée) qui porte sur
la commande entière, sans le nom du conteneur ; chaque appel est noté. L'heure est `RECO_HORAIRE_MAINTENANT` (F15), les verrous
sont de vrais `flock`. Ces tests demandent Linux (`atelier_linux`).

Par défaut, un tour de mercredi à 12 h 45 (prochain tour de la V1 à 14 h 05) trouve la V1 sans épisode à transcrire (`sonde-v1`
rend 1), la relecture en marche, la réconciliation et la récupération hebdomadaire à jour, aucun blocage de récupération, et
chaque sonde rend 0 (du travail), sauf `a-sorties` qui rend 1 (R4b-T4 : le jour est traité, l'étape `sorties` est passée) et `a-bord-clics` (aucun clic à appliquer) ;
`a-transcrire` annonce toujours 3 épisodes : la transcription n'avance pas.
"""
from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from atelier_linux import exiger_linux
from test_atelier_commun import DELAI, HOTE, Banc, q

TOUR = HOTE / "tour-v2.sh"
S = "un-bon-moment"
MIDI = "2026-11-25T12:45:00+01:00"  # un mercredi, l'heure du tour de la V2 ; la V1 repasse à 14 h 05, dans 80 min
TROIS_H_40 = "2026-11-24T03:40:00+01:00"  # un mardi ; la V1 repasse à 4 h 05, dans 25 min
TREIZE_H = "2026-11-25T13:00:00+01:00"  # la V1 repasse dans 65 min


def etape(*mots: str) -> str:
    return f"etape python traiter_nouveaux_episodes.py --source {S} " + " ".join(mots)


SONDE_V1 = f"sonde-v1 python traiter_nouveaux_episodes.py --source {S} a-transcrire --exiger-episodes"
CONSOLIDER = f"etape python registre_chaine.py consolider --source {S}"
RECONCILIER = f"etape-publieur node scripts/publieur-sous-verrou.ts --python tools/reconcilier_identifiants.py --source {S}"
RECUPERER = f"etape-publieur node scripts/publieur-sous-verrou.ts recuperer --source {S} --sortie-chaine /app/tools/output"
PREPARER = f"etape-publieur node scripts/publieur-sous-verrou.ts preparer --source {S} --sortie-chaine /app/tools/output -- lot"
VERSER = "etape-publieur python3 tools/metrics_report.py verser-publication --publication /publication"
RECOVER = "etape python metrics_report.py recover"
GRAPHIES = "etape python graphies_tour.py"  # R6 A : la dernière étape du tour, le rattrapage des graphies ; RV1-1 : par le lanceur, qui rend 2 sur un plantage
DETECTER, TRANSCRIRE, LIRE, EXTRAIRE, LIENS, FINALISER, VEILLER, RAPPROCHER = (etape(m) for m in (
    "detecter", "transcrire --une", "lire-bandeaux --une", "extraire", "chercher-liens", "finaliser", "veiller-modeles", "rapprocher"))
A_TRANSCRIRE, A_LIRE, A_EXTRAIRE, A_LIENS, A_FINALISER, A_RAPPROCHER = (etape(m) for m in (
    "a-transcrire", "a-lire-bandeaux", "a-extraire", "a-chercher-liens", "a-finaliser", "a-rapprocher"))
SORTIES = f"etape python sorties_annoncees.py --source {S}"  # R4b-T4 : la relance des sorties annoncées, entre `rapprocher` et `graphies`
A_SORTIES = etape("a-sorties")
# PR-VOIX, C2 : l'étape `voix`, entre `sorties` et `graphies` ; son service est `voix` (le premier mot), non `etape`. La sonde reste dans `etape` ; par défaut 1 (rien).
VOIX = "voix python voix_tour.py voix"
A_VOIX = etape("a-voix")
IMAGE_VOIX = "image inspect reco-v2-voix:v-essai"  # le contrôle d'image du tour : un appel de `docker` hors de `compose`, jamais compté dans `lancements()`
A_BORD_CLICS = etape("a-bord-clics")  # BV-4b-1, revue, tour 1, constat 2 : la sonde de `bord-clics` ; par défaut 1 (aucun clic à appliquer), un test de l'étape la règle à 0
BORD_CLICS = f"etape python bord_clics_tour.py --source {S}"  # BV-4b-1, T4 : les clics « retirer ce lien » du /bord, entre `recuperer` et `detecter`
TROIS = "3 épisode(s) à transcrire."
STOP, START = "compose stop review", "compose start review"

# Le faux `docker` : chaque appel est noté ; un `compose run` suit sa règle (par la commande sans `--name <nom>`), les autres appels
# suivent `FAUX_<cas>` (une liste de codes séparés par des virgules, un par appel, le dernier se répète) et `FAUX_SORTIE_<cas>`.
FAUX_DOCKER = """import json, os, sys, time

args = sys.argv[1:]
journal = os.environ["FAUX_JOURNAL"]
with open(journal, "a", encoding="utf-8") as f:
    f.write(" ".join(args) + "\\n")
chemin = os.path.join(os.path.dirname(journal), "compteurs.json")
try:
    with open(chemin, encoding="utf-8") as f:
        compteurs = json.load(f)
except OSError:
    compteurs = {}
cas = "compose_" + args[1] if args[0] == "compose" else args[0]
regle = {}
if cas == "compose_run":
    cle = " ".join(args[args.index("--name") + 2:])
    with open(os.environ["FAUX_REGLES"], encoding="utf-8") as f:
        regle = json.load(f).get(cle, {})
    codes, sorties = regle.get("codes", []), regle.get("sorties", [])
else:
    cle = cas
    texte = os.environ.get(f"FAUX_{cas}", "")
    codes, sorties = [int(c) for c in texte.split(",")] if texte else [], [os.environ.get(f"FAUX_SORTIE_{cas}", "")]
n = compteurs.get(cle, 0)
compteurs[cle] = n + 1
with open(chemin, "w", encoding="utf-8") as f:
    json.dump(compteurs, f)
if sorties and sorties[min(n, len(sorties) - 1)]:
    print(sorties[min(n, len(sorties) - 1)])
for relatif, texte in regle.get("ecrit", {}).items():  # ce que l'étape réelle laisse sur le disque (F-3, tour 1 de PR-BANDEAUX)
    cible = os.path.join(os.environ["RECO_V2_RACINE"], relatif)
    os.makedirs(os.path.dirname(cible), exist_ok=True)
    with open(cible, "w", encoding="utf-8", newline="\\n") as f:
        f.write(texte.replace("{PASSAGE}", os.environ.get("RECO_BORD_PASSAGE", "")))  # l'identifiant que `bord-v2.sh` donne au passage
if regle.get("dort"):
    time.sleep(regle["dort"])
sys.exit(codes[min(n, len(codes) - 1)] if codes else 0)
"""
FAUX_GIT = """#!/bin/sh
printf '%s\\n' "$*" >> "$FAUX_JOURNAL_GIT"
[ "${FAUX_git:-0}" -eq 0 ] || exit "$FAUX_git"
echo "$FAUX_HEAD"
"""


class Tour(Banc):
    def __init__(self, dossier: Path) -> None:
        super().__init__(dossier)
        self.racine = dossier / "racine"
        for sous in ("verrous", "publication", "output/tour", "output/reconciliation"):
            (self.racine / sous).mkdir(parents=True)
        (dossier / "verrou-v1").write_text("", encoding="utf-8")
        (self.racine / "output/reconciliation/dernier-commit").write_text("aaa\n", encoding="utf-8", newline="\n")
        (self.racine / "output/tour/recover.json").write_text('{"semaine": "2026-W48"}\n', encoding="utf-8", newline="\n")
        outils = {"docker": f"#!/bin/sh\nexec python3 {q(str(dossier / 'faux_docker.py'))} \"$@\"\n", "git": FAUX_GIT,
                  "python3": ('#!/bin/sh\nif [ -n "${FAUX_BORNE:-}" ] && [ "${2:-}" = borne ]; then echo "$FAUX_BORNE"; exit 0; fi\n'
                              f'exec {q(sys.executable)} "$@"\n')}
        (dossier / "faux_docker.py").write_text(FAUX_DOCKER, encoding="utf-8", newline="\n")
        for nom, texte in outils.items():
            (dossier / "bin" / nom).write_text(texte, encoding="utf-8", newline="\n")
            (dossier / "bin" / nom).chmod(0o755)
        self.base.update({"RECO_V2_RACINE": str(self.racine), "RECO_V2_VERROU_V1": str(dossier / "verrou-v1"),
                          "RECO_V2_CLONE_V1": str(dossier / "clone-v1"), "FAUX_REGLES": str(dossier / "regles.json"),
                          "FAUX_HEAD": "aaa", "FAUX_JOURNAL_GIT": str(dossier / "git.log"), "RECO_HORAIRE_MAINTENANT": MIDI,
                          "FAUX_SORTIE_compose_ps": "a1b2c3", "RECO_V2_ETAPE_GRACE": "1s", "RECO_V2_VERSION": "v-essai"})
        self.regles: dict[str, dict] = {SONDE_V1: {"codes": [1]}, A_TRANSCRIRE: {"sorties": [TROIS]}, A_SORTIES: {"codes": [1]},
                                       A_BORD_CLICS: {"codes": [1]}, A_VOIX: {"codes": [1]}}

    def regle(self, commande: str, *codes: int, sorties: tuple[str, ...] = (), dort: int = 0,
              ecrit: dict[str, str] | None = None) -> None:
        """`ecrit` : des fichiers (chemin sous la racine de la V2, contenu) que la commande laisse sur le disque."""
        self.regles[commande] = {"codes": list(codes), "sorties": list(sorties), "dort": dort, "ecrit": ecrit or {}}

    def lancer(self, *args: str, script: Path = TOUR, **plus: str) -> subprocess.CompletedProcess[str]:
        (self.d / "regles.json").write_text(json.dumps(self.regles), encoding="utf-8", newline="\n")
        (self.d / "compteurs.json").unlink(missing_ok=True)
        (self.d / "docker.log").unlink(missing_ok=True)  # les appels sont ceux du dernier tour ; les alertes et `git` s'accumulent
        r = subprocess.run(["sh", str(script), *args], env=self.env(**plus), capture_output=True, text=True, timeout=DELAI, check=False)
        journal = self.racine / "journaux/tour.log"
        if journal.exists():  # un test rouge montre ce que le tour a écrit
            r.stderr += "\n--- journal du tour ---\n" + "\n".join(journal.read_text(encoding="utf-8").splitlines()[-40:])
        return r

    def appels(self) -> list[str]:
        """Tous les appels à `docker`, sans le nom du conteneur d'une étape."""
        return [re.sub(r"--name reco-v2-etape-\d+(-[a-z]+)? ", "", ligne).removeprefix("compose run --rm -T ") for ligne in self.journal()]

    def lancements(self) -> list[str]:
        return [a for a in self.appels() if not a.startswith(("compose ", "stop ", "image "))]

    def alertes(self) -> list[str]:
        corps = (re.search(r"--data (\{.*\}) http", ligne) for ligne in self.journal("curl"))
        return [json.loads(m.group(1))["body"] for m in corps if m]

    def decisions(self) -> list[str]:
        """Les lignes de décision du journal du tour, sans l'heure : `<étape> T<n> <texte>`."""
        texte = (self.racine / "journaux/tour.log").read_text(encoding="utf-8")
        return [m.group(1) for ligne in texte.splitlines() if (m := re.fullmatch(r"\S+ ([\w-]+ T\d+ .*)", ligne))]

    def etat(self, nom: str) -> dict:
        return json.loads((self.racine / "output/tour" / nom).read_text(encoding="utf-8"))

    def blocage(self, genre: str = "fichier") -> None:
        cible = self.racine / "publication/RECUPERATION-EN-ATTENTE"
        if genre == "fichier":
            cible.write_text("", encoding="utf-8")
        elif genre == "dossier":
            cible.mkdir()
        else:
            cible.symlink_to(self.d / "n-existe-pas")


def nouveau_tour(dossier: Path) -> Tour:
    exiger_linux("sh", "timeout", "cksum", "sed", "flock", "date", "tail", "grep", "cut")
    return Tour(dossier)


@contextmanager
def verrou_tenu(fichier: Path, duree: int = DELAI, puis: str = "") -> Iterator[None]:
    """Un autre processus tient ce verrou `duree` secondes (par défaut, jusqu'à la fin du test) : un faux processus de la V2.
    `puis` (un mot de `sh`) est joué juste avant qu'il rende le verrou : la preuve qu'on a attendu sa fin.
    Le faux processus attend son tour (`flock` sans `-n`) : la sonde ci-dessous prend le verrou un instant, et un `-n`
    qui tombait dans cet instant faisait mourir le faux processus, le test jouant alors sans verrou tenu (avant-fusion
    du 14/12/2026 sur df5b97aa : 19 morts sur 1 000 démarrages mesurés sur l'Acer, 0 sans `-n`).
    Il faut donc que le verrou soit libre avant de le lancer, sinon il attendrait un autre détenteur ; et on tue tout son
    groupe à la fin : tuer `flock` seul laissait son `sleep` tenir le verrou jusqu'au test suivant (revue du correctif)."""
    def sonde() -> int:  # 0 : libre ; 99 : tenu ; autre code : la sonde n'a pas pu l'ouvrir (dossier absent…)
        return subprocess.run(["flock", "-n", "-E", "99", str(fichier), "true"], check=False).returncode

    if (avant := sonde()) != 0:
        raise AssertionError(f"{fichier} n'est pas libre avant le faux processus (sonde : {avant})")
    commande = ["sh", "-c", f"sleep {duree}; {puis}"] if puis else ["sleep", str(duree)]
    p = subprocess.Popen(["flock", str(fichier), *commande], start_new_session=True)
    try:
        fin = time.monotonic() + 10
        while (etat := sonde()) == 0 and time.monotonic() < fin:
            time.sleep(0.05)
        if etat != 99 or p.poll() is not None:
            raise AssertionError(f"le faux processus ne tient pas {fichier} (sonde : {etat}) : le test jouerait sans verrou pris")
        yield
    finally:
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:  # le groupe a déjà fini (une `duree` courte écoulée)
            pass
        p.wait()


def l2_tenu(tour: Tour):
    """Un autre processus tient L2 (un autre tour, une commande à la main)."""
    return verrou_tenu(tour.racine / "verrous/tour.lock")
