"""
liens_journaux_json.py — les lignes du journal des adresses, validées, pour l'amorçage de la V2.

PRIMP-D21 (plan PR-IMPORT, 24/11/2026) : une dernière ligne coupée est sautée,
toute autre ligne invalide refuse. C'est la règle de `liens_journaux.lire` pour
la dernière ligne, et le contraire de son avertissement pour les autres : une
donnée fausse ne se convertit pas en silence (F4). Chaque ligne passe par
`liens_journaux.valider` (F2 : le schéma n'est pas recopié en TS). Seul
`adresses.jsonl` est lu : `retraits.jsonl` reste une trace (PRIMP-D6).
Le dossier est celui qu'on donne (`--dossier`, la copie des journaux de la V2,
`--journaux` de l'amorçage), jamais `liens_journaux.dossier()`. Toutes les
lignes sont validées, puis seules celles de `--source` sont rendues.

    python liens_journaux_json.py --dossier <journaux> --source <sourceId>

Sortie (stdout, UTF-8, LF, clés triées) : `{"lignes": [...], "sautees": 0|1}`,
lue par `etatDesLiens` (`src/lib/catalog/etatDesLiens.ts`). Codes : 0 lu ;
1 une ligne invalide (fichier et numéro de ligne, jamais son contenu) ;
2 usage, ou dossier absent.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import liens_journaux as lj


class LigneInvalide(ValueError):
    """Une ligne du journal hors de son schéma, ailleurs qu'en dernière ligne sans saut."""


def lire(dossier: Path, source: str) -> tuple[list[dict[str, Any]], int]:
    """Les lignes de `source` dans `dossier/adresses.jsonl`, et 1 si la dernière, coupée, a été sautée."""
    chemin = dossier / lj.ADRESSES
    if not chemin.exists():
        return [], 0
    morceaux = chemin.read_bytes().split(b"\n")
    lignes, sautees = [], 0
    for n, brute in enumerate(morceaux, start=1):
        derniere = n == len(morceaux)
        if derniere and brute == b"":
            break  # le fichier finit par un saut de ligne
        try:
            ligne = json.loads(brute.decode("utf-8"))
            lj.valider(lj.ADRESSES, ligne)
        except ValueError:  # UnicodeDecodeError et JSONDecodeError en sont
            if derniere:  # sans saut de ligne : une écriture coupée par une panne
                sautees = 1
                break
            raise LigneInvalide(f"{lj.ADRESSES}, ligne {n} : hors du schéma") from None
        lignes.append(ligne)
    return [l for l in lignes if l["sourceId"] == source], sautees


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Les lignes validées du journal des adresses (PRIMP-D21).")
    p.add_argument("--dossier", required=True, type=Path)
    p.add_argument("--source", required=True)
    a = p.parse_args(argv)
    if not a.dossier.is_dir():
        sys.stderr.write(f"dossier des journaux absent : {a.dossier}\n")
        return 2
    try:
        lignes, sautees = lire(a.dossier, a.source)
    except LigneInvalide as exc:
        sys.stderr.write(f"{exc}\n")
        return 1
    sortie = json.dumps({"lignes": lignes, "sautees": sautees}, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    sys.stdout.buffer.write(sortie.encode("utf-8") + b"\n")  # F13 : LF, quel que soit le système
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
