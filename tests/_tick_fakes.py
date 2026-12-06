"""Aides des essais de `deploy/venus/tick.sh` (`test_tick_passages.py`, `test_tick_bandeaux.py`).

Le vrai script tourne, sur une copie dont seuls le dossier de travail et les
verrous sont déplacés vers un dossier temporaire. `docker`, `git` et `curl` sont
de faux programmes placés en tête du `PATH` : ils notent leurs arguments et
répondent selon `FAUX_OUI` (sondes qui disent oui) et `FAUX_ECHEC` (étapes qui
échouent) ; `FAUX_CODES` fixe un code de sortie précis (« mot=code »), `FAUX_LENT` fait durer
un appel jusqu'à ce que le test crée `<FAUX_JOURNAL>.libere` (30 s au plus : les bornes). Il faut `sh`
et `flock` : sous Windows, l'essai se saute (il tourne sur le PC LLM).
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

TICK = Path(__file__).resolve().parent.parent / "deploy" / "venus" / "tick.sh"
DOSSIER_PROD = "/home/etienne/docker/reco"
VERROU_PROD = "/tmp/reco-tick.lock"
VERROU_BANDEAUX_PROD = "/tmp/reco-bandeaux.lock"

_SANS_SH = shutil.which("sh") is None
_SANS_ESSAI = sys.platform == "win32" or _SANS_SH or shutil.which("flock") is None

_FAUX_DOCKER = """#!/bin/sh
printf '%s\\n' "$*" >>"$FAUX_JOURNAL"
# Ce que voit la page pendant le passage.
if [ -f "${RECO_BORD_DIR:-/nulle-part}/en-cours" ]; then
  cp "${RECO_BORD_DIR}/en-cours" "$FAUX_JOURNAL.en-cours"
fi
case "$1" in stop) exit 0 ;; esac
# FAUX_CODES : « mot=code » ; le premier mot trouvé parmi les arguments fixe le code de sortie.
for regle in ${FAUX_CODES:-}; do
  case " $* " in *" ${regle%=*} "*) exit "${regle#*=}" ;; esac
done
# FAUX_LENT : un mot qui fait durer l'appel jusqu'au fichier `.libere`, 30 s au plus (plus que toute borne d'essai).
case " $* " in *" ${FAUX_LENT:-@} "*)
  i=0
  while [ ! -f "$FAUX_JOURNAL.libere" ] && [ "$i" -lt 300 ]; do sleep 0.1; i=$((i + 1)); done
  exit 0 ;;
esac
for dernier in "$@"; do :; done
case " ${FAUX_OUI:-} " in *" $dernier "*) exit 0 ;; esac
case " ${FAUX_ECHEC:-} " in *" $dernier "*) exit 1 ;; esac
# Les sondes des bandeaux disent « rien à faire » par 3, un code que Docker ne rend jamais ; les autres, par 1.
case "$dernier" in a-lire-bandeaux | a-rapprocher) exit 3 ;; a-*) exit 1 ;; esac
exit 0
"""
# `date` : seuls le jour (`+%u`) et l'heure (`+%H`) se fixent (FAUX_JOUR, FAUX_HEURE ; par
# défaut un lundi à midi) ; le reste va au vrai `date`, dont le chemin est posé à l'écriture.
_FAUX_DATE = """#!/bin/sh
case "$*" in
  "+%u") printf '%s\\n' "${FAUX_JOUR:-1}" ;;
  "+%H") printf '%s\\n' "${FAUX_HEURE:-12}" ;;
  *) exec @VRAI_DATE@ "$@" ;;
esac
"""
_FAUX_OUTIL = """#!/bin/sh
printf '%s %s\\n' "$(basename "$0")" "$*" >>"$FAUX_JOURNAL"
exit 0
"""

def _preparer(tmp_path: Path) -> tuple[Path, dict[str, str]]:
    """Copie de tick.sh qui travaille dans `tmp_path`, et l'environnement des faux."""
    travail = tmp_path / "reco"
    travail.mkdir(exist_ok=True)  # exist_ok : plusieurs passages dans le même dossier
    (travail / ".env").write_text("RECO_KUMA_PUSH_URL=https://kuma.invalid/push\n", encoding="utf-8")
    texte = TICK.read_text(encoding="utf-8")
    assert DOSSIER_PROD in texte and VERROU_PROD in texte and VERROU_BANDEAUX_PROD in texte, \
        "tick.sh a changé : revoir l'essai"
    texte = (texte.replace(DOSSIER_PROD, str(travail)).replace(VERROU_PROD, str(tmp_path / "tick.lock"))
             .replace(VERROU_BANDEAUX_PROD, str(tmp_path / "bandeaux.lock")))
    script = tmp_path / "tick.sh"
    script.write_text(texte, encoding="utf-8")
    faux = tmp_path / "bin"
    faux.mkdir(exist_ok=True)
    faux_date = _FAUX_DATE.replace("@VRAI_DATE@", shutil.which("date") or "/bin/date")
    for nom, corps in (("docker", _FAUX_DOCKER), ("git", _FAUX_OUTIL), ("curl", _FAUX_OUTIL),
                       ("date", faux_date)):
        (faux / nom).write_text(corps, encoding="utf-8")
        (faux / nom).chmod(0o755)
    env = {k: v for k, v in os.environ.items() if k != "RECO_BORD_DIR"}
    env.update(PATH=f"{faux}{os.pathsep}{env.get('PATH', '')}",
               FAUX_JOURNAL=str(tmp_path / "appels.txt"), FAUX_OUI="", FAUX_ECHEC="")
    return script, env


def _lancer(script: Path, env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["sh", str(script)], env=env, capture_output=True, text=True,
                          timeout=60, check=False)


def _lignes(chemin: Path) -> list[dict]:
    return [json.loads(x) for x in chemin.read_text(encoding="utf-8").splitlines()]
