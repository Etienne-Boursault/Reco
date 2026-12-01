"""mesure_bandeaux.py — ce que la règle des bandeaux ferait de chaque bandeau, sans rien écrire ni appeler d'API.

Décisions d'Étienne du 1/12/2026 (14 h 38 : l'audio et l'écran en parallèle ; 14 h 47 : comparer les plages) :
avant que la règle de `cartes_bandeaux` crée des cartes, on la regarde jouer sur des épisodes réels.

    python tools/mesure_bandeaux.py --source un-bon-moment --guids yt-AAA,yt-BBB [--sortie DOSSIER]

Pour chaque épisode, l'outil lit le fichier des bandeaux (il doit être `lu`), la transcription et les cartes de
l'épisode (celles des bandeaux, `extractors == ["bandeau"]`, ne comptent pas : on mesure ce que la règle
proposerait à un premier passage). Il imprime une ligne par bandeau : sort, carte, écart, plages (bandeau, puis
phrase de la carte), titre de l'écran, titre de la carte, raison. Puis les cartes proposées, et les totaux.

Il ne fait aucune écriture : la sortie va à l'écran. `--sortie` lit les fichiers `bandeaux/<source>/<guid>.json` et
`transcripts/<source>/<guid>.txt` d'un autre dossier que `tools/output` (une copie hors du dépôt).
Code de sortie : 0, ou 1 si un épisode n'a pas de fichier `lu` (dit sur la sortie, jamais en silence).
"""
from __future__ import annotations

import argparse
import sys
from collections import Counter
from collections.abc import Sequence
from pathlib import Path
from typing import TextIO

import cartes_bandeaux
import common
import lire_bandeaux
from caler_citations import horodatage


def _h(secondes: int) -> str:
    return horodatage(secondes)


def _cartes(source: str, guid: str, sortie: TextIO) -> list[dict]:
    """Les cartes de l'épisode, écartées comprises, sauf celles des bandeaux ; une fiche illisible est dite."""
    cartes = []
    dossier = common.recos_dir_for(source)
    for chemin in sorted(dossier.glob("*.json")):
        try:
            carte = common.read_json(chemin)
        except (OSError, ValueError) as exc:
            print(f"  fiche illisible, ignorée : {chemin.name} ({exc})", file=sortie)
            continue
        if isinstance(carte, dict) and carte.get("episodeGuid") == guid and carte.get("extractors") != ["bandeau"]:
            cartes.append(carte)
    return cartes


def _ligne(b: dict, s: cartes_bandeaux.Sort, cartes: list[dict], lignes: list) -> str:
    carte = cartes[s.carte] if s.carte is not None else None
    plages = f"{_h(b['debut'])}-{_h(b['fin'])}"
    if s.sort == "fondu":
        a, z = cartes_bandeaux.plage_carte(carte, lignes)[0]
        plages += f" / carte {_h(a)}-{_h(z)}"
    ecart = "" if s.ecart is None else f"{s.ecart} s"
    nom = f"{carte.get('id', '?')} « {carte.get('title')} »" if carte else "—"
    return f"  {s.sort:<6} | {nom} | écart {ecart or '—'} | {plages} | écran « {b['titre']} » | {s.raison or '—'}"


def mesurer_episode(source: str, guid: str, sortie: TextIO) -> Counter | None:
    """Imprime les lignes et les cartes proposées d'un épisode ; rend ses totaux, ou `None` sans fichier `lu`."""
    donnees = lire_bandeaux.fichier_bandeaux(source, guid)
    if not donnees or donnees["etat"] != "lu":
        etat = donnees["etat"] if donnees else "absent, illisible ou hors forme"
        print(f"=== {guid} : fichier des bandeaux {etat}, rien à mesurer", file=sortie)
        return None
    bandeaux = donnees["bandeaux"]
    cartes = _cartes(source, guid, sortie)
    lignes = cartes_bandeaux.lire_lignes(common.transcript_path_for(source, guid))
    classement = cartes_bandeaux.classer(bandeaux, cartes, lignes)
    print(f"=== {guid} : {len(bandeaux)} bandeaux, {len(cartes)} cartes"
          + ("" if lignes else ", SANS transcription (plages réduites à l'instant)"), file=sortie)
    totaux: Counter = Counter()
    for b, s in zip(bandeaux, classement.sorts, strict=True):
        print(_ligne(b, s, cartes, lignes), file=sortie)
        totaux["bandeaux"] += 1
        totaux[s.sort] += 1
        if s.sort == "fondu":
            totaux["egal" if s.raison == "egal" else "ressemblance"] += 1
            totaux["morceau"] += s.raison.startswith("morceau")
            totaux["ecart_max"] = max(totaux["ecart_max"], s.ecart)
    for groupe in classement.a_creer():
        premier = bandeaux[groupe[0]]
        print(f"  carte proposée : « {premier['titre']} » à {_h(premier['debut'])} ({len(groupe)} bandeau(x))",
              file=sortie)
    totaux["cartes_proposees"] = len(classement.a_creer())
    return totaux


def _totaux(t: Counter, sortie: TextIO) -> None:
    print(f"TOTAUX : {t['bandeaux']} bandeaux", file=sortie)
    print(f"  fondus {t['fondu']} : titre égal {t['egal']}, ressemblance {t['ressemblance']} "
          f"(dont morceau commun seul {t['morceau']}), écart le plus grand {t['ecart_max']} s", file=sortie)
    print(f"  rappels {t['rappel']}", file=sortie)
    print(f"  bruits {t['bruit']}", file=sortie)
    print(f"  libres {t['libre']}, cartes proposées {t['cartes_proposees']}", file=sortie)


def main(argv: Sequence[str] | None = None, sortie: TextIO | None = None) -> int:
    sortie = sortie or sys.stdout
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--source", required=True, help="identifiant de la source (dossier des cartes)")
    p.add_argument("--guids", required=True, help="guids des épisodes, séparés par des virgules")
    p.add_argument("--sortie", type=Path, help="autre dossier que tools/output (bandeaux/ et transcripts/)")
    args = p.parse_args(argv)
    ancien = common.OUTPUT_DIR, common.TRANSCRIPTS_DIR
    if args.sortie:
        common.OUTPUT_DIR, common.TRANSCRIPTS_DIR = args.sortie, args.sortie / "transcripts"
    try:
        total, manques = Counter(), 0
        for guid in (g.strip() for g in args.guids.split(",") if g.strip()):
            t = mesurer_episode(args.source, guid, sortie)
            if t is None:
                manques += 1
            else:
                total["ecart_max"] = max(total["ecart_max"], t["ecart_max"])
                total.update({k: v for k, v in t.items() if k != "ecart_max"})
    finally:
        common.OUTPUT_DIR, common.TRANSCRIPTS_DIR = ancien
    _totaux(total, sortie)
    return 1 if manques else 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
