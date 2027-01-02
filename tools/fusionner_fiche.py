"""
fusionner_fiche.py — fusionner des fiches d'œuvre depuis un outil qui n'est pas en Python.

POURQUOI
--------
Le lot 7 (`scripts/lot-redirection.ts`) fusionne une fiche dans une autre. La
suppression d'une fiche ne se fait que dans `domain/registre_oeuvres.py`
(R-ID-8, `02` § 7.3) : le lot repointe les citations et écrit les noms, puis
appelle cette commande, qui passe par `registre_operations.fusionner` (R-ID-5) :
la redirection s'écrit, puis le fichier disparaît, puis le registre fichier note
le lot (un seul `consolider`). Depuis B2b-2 (24/11/2026), sous le verrou de la
chaîne, comme la finalisation ; tout le lot est jugé avant la première écriture,
et une perdante déjà effacée et redirigée vers sa gardée est une relance après
une coupure (FU-3), plus un refus : c'est le remède que les outils de doublons
écrivent à leur journal.

AVANT D'ÉCRIRE
--------------
`--simuler` n'écrit rien : il passe chaque fusion par `verifier_fusion`, les
refus que `fusionner_fiche` opposerait, et rend en JSON ces refus et la table
des redirections que les fusions laisseraient (`redirections_oeuvres.ajouter`,
chaînes raccourcies). Le lot le lance avant d'écrire quoi que ce soit : une
fusion refusée par le registre ne laisse jamais de citations repointées vers
une fiche gardée sans que la perdante disparaisse.

    cd tools && python fusionner_fiche.py [--simuler] <items/<source>/<id>.json>... --vers <id>...

Les fiches perdantes et les `--vers` vont par paires, dans l'ordre.

Code de sortie : 0 fusionnées (ou simulées, refus éventuels dans le JSON) ;
1 refusée (citation non repointée, fiche gardée absente ou dans une autre
source, fiche perdante absente sans redirection, verrou tenu, récupération en
attente, registre arrêté) ; 2 erreur d'usage.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from domain import registre_operations
from domain.registre_oeuvres import verifier_fusion
from redirections_oeuvres import fusion_dans_table
from review_lock import acquire_pipeline_lock


def _refus(perdante: Path, vers: str) -> str | None:
    if not perdante.is_file():
        return f"{perdante} n'existe pas"
    try:
        verifier_fusion(perdante, vers)
    except ValueError as exc:
        return str(exc)
    return None


def simuler(paires: list[tuple[Path, str]]) -> dict[str, object]:
    """Les refus du registre et la table que les fusions laisseraient, sans rien écrire :
    la table est calculée par `fusion_dans_table`, que `noter_fusion` emploie aussi."""
    refus: list[str] = []
    for perdante, vers in paires:
        if (r := _refus(perdante, vers)) is not None:
            # `verifier_fusion` nomme déjà la paire dans certains messages.
            prefixe = f"{perdante.stem} → {vers}"
            refus.append(r if r.startswith(prefixe) else f"{prefixe} : {r}")
    tables: dict[Path, dict[str, str]] = {}
    for perdante, vers in paires:
        fusion_dans_table(perdante, vers, tables)
    return {"refus": refus, "tables": {str(f): dict(sorted(t.items())) for f, t in tables.items()}}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fusionne des fiches d'œuvre (R-ID-5), ou simule leur fusion.")
    parser.add_argument("perdantes", type=Path, nargs="+", help="Les fiches perdantes, dont les citations sont déjà repointées.")
    parser.add_argument("--vers", action="append", required=True, help="La fiche gardée de chaque perdante, dans l'ordre.")
    parser.add_argument("--simuler", action="store_true", help="Rend en JSON les refus et la table, sans rien écrire.")
    args = parser.parse_args(argv)
    if len(args.vers) != len(args.perdantes):
        parser.error("une fiche gardée (--vers) par fiche perdante")
    paires = list(zip(args.perdantes, args.vers, strict=True))
    if args.simuler:
        print(json.dumps(simuler(paires), ensure_ascii=False))
        return 0
    try:  # B2b-2 : le verrou de la chaîne, comme la finalisation ; `consolider` écrit le registre sous lui
        with acquire_pipeline_lock():
            registre_operations.fusionner(paires)
    except (ValueError, RuntimeError) as exc:  # un refus, le verrou tenu (`LockBusy`), ou l'arrêt de `consolider`
        print(f"REFUS : {exc}")
        return 1
    for perdante, vers in paires:
        print(f"{perdante.stem} fusionnée dans {vers}")
    return 0


if __name__ == "__main__":  # pragma: no cover - point d'entrée
    raise SystemExit(main())
