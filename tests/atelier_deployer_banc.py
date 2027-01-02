"""Le banc de `deploy/venus-v2/deployer-v2.sh` (PR-ATELIER, plan du 25/11/2026, tranche C3b) : `tests/test_atelier_deployer.py` le joue en entier.

Même banc que `test_atelier_commun.py` (`Banc` : faux `crontab`, `curl`, `python3` de l'hôte, `RECO_HORAIRE_MAINTENANT`), avec un faux
`docker` qui note chaque appel et ce que l'hôte voit à cet instant (version de `.env`, lien `hote/courant`, scripts extraits, L2 et L3 tenus),
et un vrai `git` : un dépôt nu de deux commits, dont les fichiers diffèrent par leur contenu (`marque`). Les verrous sont de vrais `flock`.
Par défaut un mercredi à midi, la racine a ses verrous, sa clé, sa phrase et sa clé TLS en 600, un `.env` complet à la version « ancienne »
et un lien `hote/courant` vers « ancienne » ; le déploiement du premier commit réussit.
"""
from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

from atelier_linux import exiger_linux
from test_atelier_commun import DELAI, HOTE, Banc

DEPLOYER = HOTE / "deployer-v2.sh"
BASE_V1 = "reco-v2-base:2026-11-14"
EMPREINTE = "sha256:0123abcd"
ADRESSE = "https://essai.test"

FAUX_DOCKER = """#!/bin/sh
dernier=
for a in "$@"; do dernier=$a; done
etat=avant
[ ! -e "${FAUX_TEMOIN:-/inexistant}" ] || etat=apres
case "$1" in
  build)
    printf '%s [%s]\\n' "$*" "$etat" >> "$FAUX_JOURNAL"
    [ ! -f "$dernier/marque" ] || printf 'contexte %s\\n' "$(cat "$dernier/marque")" >> "$FAUX_JOURNAL" ;;
  *)
    v=${RECO_V2_VERSION:-}
    ve=$(sed -n 's/^RECO_V2_VERSION=//p' .env)
    racine=$(cd "$RECO_V2_RACINE" && pwd -P)
    [ -f "$racine/hote/$v/deploy/venus-v2/marque" ] && extrait=oui || extrait=non
    flock -n "$racine/verrous/tour.lock" true && l2=libre || l2=tenu
    flock -n "$racine/verrous/etape.lock" true && l3=libre || l3=tenu
    printf '%s [%s] version=%s env=%s courant=%s extrait=%s l2=%s l3=%s cwd=%s\\n' "$*" "$etat" "$v" "$ve" \\
      "$(readlink "$racine/hote/courant" || echo -)" "$extrait" "$l2" "$l3" "$(pwd -P | sed "s|^$racine/||")" >> "$FAUX_JOURNAL"
    for d in audience clicks reports bord-site; do  # l'état du disque à l'appel : les dossiers d'écriture du site existent-ils déjà ?
      [ -d "$racine/output/$d" ] && echo "$d oui" || echo "$d non"
    done >> "$FAUX_JOURNAL.dossiers"
    [ "$1 $2" != "image ls" ] || printf '%s\\n' ${FAUX_IMAGES:-}  # PR-VOIX, C2 : les étiquettes de `reco-v2-voix` que l'hôte « a »
    [ -z "${FAUX_FIGER:-}" ] || chmod 555 "$FAUX_FIGER" ;;  # après l'appel : la racine n'est plus écrivable (le renommage de `.env` échoue)
esac
for mot in "$@"; do [ "$mot" != "${FAUX_ECHEC:-@}" ] || exit 1; done
"""


class Depot(Banc):
    """Une installation d'essai : racine, `.env`, clé, dépôt nu de deux commits, faux `docker`."""

    def __init__(self, dossier: Path) -> None:
        super().__init__(dossier)
        self.racine, self.home = dossier / "racine", dossier / "home"
        self.cle, self.tmp = dossier / "cle", dossier / "tmp"
        for d in (self.racine / "verrous", self.racine / "tls", self.racine / "hote" / "ancienne" / "x", self.home / "docker", self.tmp):
            d.mkdir(parents=True)
        (self.racine / "tls").chmod(0o700)  # ATELIER-D24 (revue 2, S-1)
        (self.racine / "hote/courant").symlink_to("ancienne")
        self.cle.mkdir(mode=0o700)
        for fichier in (self.cle / "cle-venus", self.cle / "phrase-venus", self.racine / "tls/relecture-cle.pem"):
            fichier.write_text("secret d'essai\n", encoding="utf-8", newline="\n")
            fichier.chmod(0o600)
        self.ecrire_env()
        (dossier / "bin/docker").write_text(FAUX_DOCKER, encoding="utf-8", newline="\n")
        self.depot = dossier / "depot.git"
        self.base.update({"RECO_V2_RACINE": str(self.racine), "RECO_V2_DEPOT": str(self.depot), "HOME": str(self.home),
                          "TMPDIR": str(self.tmp), "RECO_V2_UID_SITE": str(os.getuid()), "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null"})
        self.commit_a, self.commit_b = self._depot()

    def ecrire_env(self, **remplace: str) -> None:
        valeurs = {"RECO_V2_CLE_DOSSIER": str(self.cle), "RECO_V2_NODE_EMPREINTE": EMPREINTE, "RECO_V2_SITE_URL": ADRESSE,
                   "RECO_V2_BASE": BASE_V1, "RECO_V2_PORT_SITE": "8000", "RECO_V2_VERSION": "ancienne", **remplace}
        texte = "# interpolation d'essai\n" + "".join(f"{k}={v}\n" for k, v in valeurs.items() if v)
        (self.racine / ".env").write_text(texte, encoding="utf-8", newline="\n")
        (self.racine / ".env").chmod(0o640)

    def ecrire_chaine(self, texte: str) -> None:
        """`env/chaine.env` de la racine (PR-VOIX, C2) : là que `deployer-v2.sh` lit `RECO_VOIX`. Absent par défaut, comme sur une installation sans la voix."""
        (self.racine / "env").mkdir(exist_ok=True)
        (self.racine / "env/chaine.env").write_text(texte, encoding="utf-8", newline="\n")

    def env_texte(self) -> str:
        return (self.racine / ".env").read_text(encoding="utf-8")

    def _git(self, *args: str, cwd: Path | None = None) -> str:
        r = subprocess.run(["git", "-c", "user.name=essai", "-c", "user.email=essai@exemple.test", *args], cwd=cwd, env=self.env(),
                           capture_output=True, text=True, check=True, timeout=DELAI)
        return r.stdout.strip()

    def _depot(self) -> tuple[str, str]:
        source = self.d / "source"
        source.mkdir()
        self._git("init", "-q", "-b", "main", cwd=source)
        commits = []
        for lettre in ("A", "B"):
            (source / "deploy/venus-v2").mkdir(parents=True, exist_ok=True)
            for chemin, texte in (("marque", f"racine {lettre}"), ("deploy/venus-v2/marque", f"hote {lettre}"),
                                  ("deploy/venus-v2/compose.yml", f"name: {lettre}"), ("hors-hote.txt", "pas pour l'hôte")):
                (source / chemin).write_text(texte + "\n", encoding="utf-8", newline="\n")
            self._git("add", "-A", cwd=source)
            self._git("commit", "-q", "-m", lettre, cwd=source)
            commits.append(self._git("rev-parse", "HEAD", cwd=source))
        self._git("clone", "-q", "--bare", str(source), str(self.depot))
        return commits[0], commits[1]

    def lancer(self, *args: str, **plus: str) -> subprocess.CompletedProcess[str]:
        (self.d / "docker.log").unlink(missing_ok=True)
        (self.d / "docker.log.dossiers").unlink(missing_ok=True)
        return subprocess.run(["sh", str(DEPLOYER), *args], env=self.env(**plus), capture_output=True, text=True, timeout=DELAI, check=False)

    def appels(self) -> list[str]:
        """Les appels à `docker`, le dossier temporaire du contexte de construction écrit `CTX`."""
        return [re.sub(re.escape(str(self.tmp)) + r"/[^/\s]+", "CTX", ligne) for ligne in self.journal()]

    def dossiers_au_up(self) -> list[str]:
        """Pour chaque dossier d'écriture du site, « <nom> oui|non » : s'il existait quand le faux `docker compose up` a été appelé."""
        chemin = self.d / "docker.log.dossiers"
        return chemin.read_text(encoding="utf-8").splitlines() if chemin.exists() else []

    def construction(self, commit: str, contexte: str = "racine A") -> list[str]:
        """Les trois constructions attendues, chacune suivie de la marque du contexte, écrites en dur."""
        s = commit[:12]
        communs = f"--build-arg BASE={BASE_V1} --build-arg NODE_EMPREINTE={EMPREINTE}"
        d = "-f CTX/deploy/venus-v2"
        return [f"build {d}/Dockerfile.chaine --target chaine {communs} -t reco-v2-chaine:{s} CTX [avant]", f"contexte {contexte}",
                f"build {d}/Dockerfile.chaine --target publieur {communs} -t reco-v2-publieur:{s} CTX [avant]", f"contexte {contexte}",
                (f"build {d}/Dockerfile.node --target service --build-arg NODE_EMPREINTE={EMPREINTE} --build-arg SITE_URL={ADRESSE} "
                 f"--build-arg VERSION={s} -t reco-v2-site:{s} CTX [avant]"), f"contexte {contexte}"]


EMPREINTE_VOIX = "sha256:4567ef01"


def construction_voix(commit: str, contexte: str = "racine A") -> list[str]:
    """La quatrième construction, `reco-v2-voix`, quand `RECO_VOIX=1` (PR-VOIX, C2), écrite en dur."""
    construire = (f"build -f CTX/deploy/venus-v2/Dockerfile.voix --target voix --build-arg PYTHON_VOIX_EMPREINTE={EMPREINTE_VOIX} "
                  f"-t reco-v2-voix:{commit[:12]} CTX [avant]")
    return [construire, f"contexte {contexte}"]


def nouveau_depot(dossier: Path) -> Depot:
    exiger_linux("sh", "flock", "git", "tar", "mktemp", "cp", "readlink", "stat", "sed", "grep", "mv", "ln")
    return Depot(dossier)
