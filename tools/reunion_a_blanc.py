"""
reunion_a_blanc.py — ce que la réunion des liens changerait sur un dossier de données, sans rien y écrire.

PRIMP-D5 (plan `plans/pr-import.md`, § 4.5, A7a, 24/11/2026) : l'amorçage (IMP-C7) contrôle la garde de la forme
fixe en lançant ici, sur le provisoire, la réunion de `liens_reunion` en mode à blanc (`reunir(simuler=True)`) :
tout est lu par le `DepotJson` du `--contenu` donné, rien par les constantes de `common` (qui existe sous deux noms
de module), sans verrou, sans purge, sans Git ni journaux.

    cd tools && python reunion_a_blanc.py --contenu <dossier> --source <id>

Sortie : une ligne JSON, `{"aEcrire": [{"fiche", "champs"}], "aTrancher": [{"fiche", "cause"}],
"aCorriger": [{"fiche", "cause"}], "pannes": [{"fiche", "erreur"}]}` (`aTrancher` : D27 ; `aCorriger` : D20 à D22).
Codes : 0 la réunion ne changerait rien ; 1 elle écrirait ou différerait une fiche ; 2 une option, le dossier ou une
lecture en panne.

Choix qui peut surprendre : une seule réunion pour toutes les citations de la source, et non une par épisode ; une
fiche y est prise si une citation d'un épisode l'est (`cartes_prises` filtre citation par citation), et chacune
n'est jugée qu'une fois.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from depot_oeuvres import DepotJson
from liens_reunion import reunir
from repository._base import validate_source_id


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="reunion_a_blanc.py", description=__doc__.splitlines()[1])
    p.add_argument("--contenu", required=True, type=Path)
    p.add_argument("--source", required=True)
    a = p.parse_args(argv)
    try:
        validate_source_id(a.source)
        if not a.contenu.is_dir():
            raise ValueError(f"--contenu : {a.contenu} n'est pas un dossier")
        c = a.contenu
        depot = DepotJson(items=c / "items", mentions_dir=c / "mentions", recos=c / "recos")
        ids = {m["id"] for m in depot.mentions(a.source)}
    except (ValueError, OSError) as exc:  # `LectureEnPanne` est une `ValueError`
        sys.stderr.write(f"réunion à blanc : {exc}\n")
        return 2
    try:
        r = reunir(a.source, ids, regles=True, depot=depot, simuler=True)
    except Exception as exc:  # noqa: BLE001 : sans cela le code 1 se lirait « données refusées » et la cause serait perdue (T1-7)
        sys.stderr.write(f"réunion à blanc : {type(exc).__name__} : {exc}\n")
        return 2
    print(json.dumps({
        "aEcrire": [{"fiche": f, "champs": champs} for f, champs in r.a_ecrire],
        "aTrancher": [{"fiche": f, "cause": c} for f, c in r.a_trancher],
        "aCorriger": [{"fiche": f, "cause": c} for f, c in r.a_corriger],
        "pannes": [{"fiche": f, "erreur": e} for f, e in r.pannes],
    }, ensure_ascii=False))
    return 2 if r.pannes else int(bool(r.a_ecrire or r.a_trancher or r.a_corriger))


if __name__ == "__main__":
    sys.exit(main())
