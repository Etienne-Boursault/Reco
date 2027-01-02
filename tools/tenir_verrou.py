"""
tenir_verrou.py — tient le verrou de la chaîne pour un appelant qui ne sait pas le prendre (plan PR-IMPORT, § 4.1).

L'amorçage (`scripts/amorcer.ts`, A6c-1, 24/11/2026) écrit sous le verrou de la chaîne de la V2, celui de
`review_lock.acquire_pipeline_lock` (le même que l'écrivain de la récupération, PR07v-D233) ; Node ne sait pas
prendre ce verrou (PR07v-D4). Ce fils le prend, puis le tient jusqu'à ce que l'appelant le rende.

Choix qui peuvent surprendre :
- l'appelant est synchrone : il ne lit pas la sortie d'un fils en cours. L'échange passe par des fichiers vides du
  dossier donné : le fils pose `pris` (ou `occupe`, `erreur` avec la raison), l'appelant pose `rendre`, le fils rend le
  verrou puis pose `rendu` ;
- l'entrée standard fermée (l'appelant arrêté sans rendre) rend aussi le verrou : un appelant tué ne le garde pas ;
- `occupe` et `erreur` s'écrivent à côté, puis se renomment : l'appelant lit le fichier dès qu'il le voit, et le lirait
  vide sinon (« tenu ailleurs () », PR-MENAGE-IMPORT A-1, 25/11/2026).

    python tenir_verrou.py <dossier de l'échange>

Codes : 0 rendu ; 4 tenu ailleurs (comme l'écrivain, PR07v-D226) ; 2 une autre erreur, nommée dans `erreur`.
"""
from __future__ import annotations

import os
import sys
import threading
from pathlib import Path


def _attendre_la_fermeture(ferme: threading.Event) -> None:
    try:
        os.read(0, 1)
    finally:  # T1-8 : une lecture qui lève compte aussi comme l'appelant parti
        ferme.set()


def _poser(dossier: Path, nom: str, texte: str) -> None:
    temporaire = dossier / f".{nom}.tmp"  # un nom que l'appelant ne guette pas
    temporaire.write_text(texte, encoding="utf-8")
    os.replace(temporaire, dossier / nom)


def main(argv: list[str]) -> int:
    dossier = Path(argv[0])
    ferme = threading.Event()
    # `os.read` plutôt que `sys.stdin` : un fil bloqué dans le lecteur tamponné empêcherait Python de finir.
    threading.Thread(target=_attendre_la_fermeture, args=(ferme,), daemon=True).start()
    try:
        import review_lock  # dans le `try` : un import raté est dit dans `erreur` (T1-8)
        try:
            with review_lock.acquire_pipeline_lock():
                (dossier / "pris").touch()
                while not (dossier / "rendre").exists() and not ferme.wait(0.02):
                    pass
        except review_lock.LockBusy as exc:
            _poser(dossier, "occupe", str(exc))
            return 4
    except Exception as exc:  # noqa: BLE001 : la raison va à l'appelant, qui la dit (F4)
        _poser(dossier, "erreur", f"{type(exc).__name__} : {exc}")
        return 2
    (dossier / "rendu").touch()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
