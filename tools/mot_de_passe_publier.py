"""mot_de_passe_publier.py — fait la ligne du mot de passe de l'écran « Publier » (PR-07b-2,
tranche 2.1, 22/11 ; décision PR07b-D8).

    python tools/mot_de_passe_publier.py

Demande le mot de passe deux fois, sans l'afficher (`getpass`) ; refuse moins de 12 signes, plus de 1 024 octets ou deux
saisies différentes, sans rien afficher sur la sortie. Sinon affiche la ligne à coller dans le
`.env` de venus : `RECO_PUBLICATION_MOT_DE_PASSE=scrypt:15:8:1:<sel>:<empreinte>`, sans `$` (D8).
La dérivation est celle de `review_session.empreinte_mot_de_passe` (F2).
"""

from __future__ import annotations

import getpass
import sys
from collections.abc import Callable

from review_session import MAX_CHAMP, VAR_MOT_DE_PASSE, empreinte_mot_de_passe

LONGUEUR_MIN = 12


def main(saisir: Callable[[str], str] = getpass.getpass) -> int:
    mot = saisir("Mot de passe de l'écran « Publier » : ")
    if saisir("Le même, encore une fois : ") != mot:
        print("refusé : les deux saisies diffèrent", file=sys.stderr)
        return 1
    if len(mot) < LONGUEUR_MIN:
        print(f"refusé : {LONGUEUR_MIN} signes au moins", file=sys.stderr)
        return 1
    if len(mot.encode("utf-8")) > MAX_CHAMP:  # la connexion le refuserait toujours (C1)
        print(f"refusé : {MAX_CHAMP} octets au plus", file=sys.stderr)
        return 1
    print(f"{VAR_MOT_DE_PASSE}={empreinte_mot_de_passe(mot)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
