#!/usr/bin/env python3
"""Vérifie la couverture Python métrique par métrique.

POURQUOI CE SCRIPT EXISTE — ne le supprimez pas en le prenant pour une
redondance avec `--cov-fail-under`.

`--cov-fail-under` de coverage.py porte sur un TOTAL COMBINÉ lignes+branches
(`totals.percent_covered`). Autrement dit, ceci passe un seuil de 95 % :

    lignes    99,0 %   (9900/10000)
    branches  91,0 %   ( 3640/4000)   <-- très en dessous
    combiné   96,7 %   -> --cov-fail-under=95 : OK

L'exigence du projet (« COV A », 2026-12-04) est de 90 % sur CHAQUE métrique,
et de 100 % des branches, fichier par fichier, sur les modules critiques
(`CRITIQUES`). Il faut donc lire le rapport JSON et comparer les ratios
séparément — ce que fait ce script. Avant le 2026-12-04 : 95 % partout.

Contexte : jusqu'au 2026-07-29, la CI lançait `pytest -q` **sans** `--cov`.
Le `fail_under = 95` du projet n'avait donc jamais été évalué une seule fois,
et les branches n'étaient pas mesurées du tout (elles étaient à 94,8 %, sous
la barre, sans que rien ne le signale). Ce script est la moitié « mesure » du
garde-fou ; l'autre moitié est l'étape `--cov` dans `.github/workflows/ci.yml`.

Usage :
    pytest tests/ --cov=tools --cov-branch --cov-report=json
    python scripts/check_coverage.py
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import sys
from collections.abc import Sequence
from pathlib import Path

#: Métriques vérifiées : clé dans `totals`, libellé, et de quoi chiffrer le
#: manque (total, couvert) pour que le message d'échec soit actionnable.
METRIQUES = (
    ("percent_statements_covered", "statements", "num_statements", "covered_lines"),
    ("percent_branches_covered", "branches", "num_branches", "covered_branches"),
)

#: Les modules critiques (« COV A », 2026-12-04) : écriture chez un tiers, droits, envoi de messages. Chacun doit
#: avoir 100 % de ses branches couvertes, fichier par fichier ; le reste n'a que le seuil global. La liste est
#: recopiée dans le `CLAUDE.md` du dépôt : une entrée se change aux deux endroits.
CRITIQUES = (
    "tools/publication.py",          # pousse une branche et ouvre une PR sur GitHub
    "tools/branche_de_contenu.py",   # publie une branche de contenu
    "tools/bord_envoi.py",           # envoie le résumé au site
    "tools/bord_actions.py",         # applique les clics de l'éditeur (PR, cases cochées)
    "tools/commentaire_youtube.py",  # poste le commentaire sous la vidéo
    "tools/youtube_autoriser.py",    # obtient le droit d'écrire sur YouTube
    "tools/poll_rss.py",             # déclenche GitHub et prévient Matrix
    "tools/notify/*.py",             # Matrix, Discord, Slack, courriel
)


def _forcer_sortie_utf8() -> None:
    """Évite un `UnicodeEncodeError` sur console Windows (cp1252).

    Les messages sont en français et le rapport affiche des symboles hors
    Latin-1. Sans ça, le script PLANTE au moment d'annoncer un succès — ce qui
    ferait échouer une CI dont la couverture est pourtant bonne, et donnerait
    une erreur incompréhensible à qui le lance à la main sous Windows.
    """
    for flux in (sys.stdout, sys.stderr):
        reconfigure = getattr(flux, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="replace")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Échoue si une métrique de couverture passe sous le seuil.",
    )
    p.add_argument(
        "--input",
        default="coverage.json",
        help="Rapport JSON produit par `--cov-report=json` (défaut : coverage.json).",
    )
    p.add_argument(
        "--min",
        type=float,
        default=90.0,
        help="Seuil global appliqué à CHAQUE métrique (défaut : 90, « COV A »).",
    )
    p.add_argument(
        "--critique",
        action="append",
        help="Motif d'un module critique, à 100 %% des branches (répétable ; défaut : CRITIQUES).",
    )
    return p


def _critiques(rapport: dict, motifs: Sequence[str]) -> list[str]:
    """Les manques des modules critiques, une ligne chacun ; un motif sans fichier mesuré est un manque (F22)."""
    fichiers = rapport.get("files")
    if not isinstance(fichiers, dict):
        return ["le rapport ne détaille aucun fichier (section `files` absente) : modules critiques inconnus"]
    par_chemin = {chemin.replace("\\", "/"): bloc for chemin, bloc in fichiers.items()}
    manques: list[str] = []
    for motif in motifs:
        trouves = sorted(c for c in par_chemin if fnmatch.fnmatchcase(c, motif))
        if not trouves:
            manques.append(f"{motif} : absent du rapport, couverture inconnue")
        for chemin in trouves:
            resume = (par_chemin[chemin] or {}).get("summary") or {}
            manque = (resume.get("num_branches") or 0) - (resume.get("covered_branches") or 0)
            if manque > 0:
                manques.append(f"{chemin} : {manque} branche(s) non couverte(s) sur {resume['num_branches']}")
    return manques


def _echec(message: str) -> int:
    """Échec bruyant. Un garde-fou qui se tait quand il ne peut pas mesurer
    est pire que pas de garde-fou : il rend la CI verte par accident."""
    print(f"[couverture] ECHEC — {message}")
    return 1


def main(argv: Sequence[str] | None = None) -> int:
    _forcer_sortie_utf8()
    args = build_parser().parse_args(argv)
    chemin = Path(args.input)

    if not chemin.is_file():
        return _echec(
            f"rapport introuvable : {chemin}. La couverture n'a pas été mesurée "
            "(l'étape pytest a-t-elle bien `--cov-report=json` ?)."
        )
    try:
        rapport = json.loads(chemin.read_text(encoding="utf-8"))
    except (ValueError, OSError) as exc:
        return _echec(f"rapport illisible ({chemin}) : {exc}")

    totals = rapport.get("totals")
    if not isinstance(totals, dict):
        return _echec(f"rapport sans section `totals` : {chemin}")

    manquantes: list[str] = []
    lignes: list[str] = []
    for cle, libelle, cle_total, cle_couvert in METRIQUES:
        valeur = totals.get(cle)
        if not isinstance(valeur, (int, float)):
            manquantes.append(libelle)
            continue
        etat = "OK  " if valeur >= args.min else "SOUS"
        detail = ""
        if valeur < args.min:
            total = totals.get(cle_total) or 0
            couvert = totals.get(cle_couvert) or 0
            besoin = max(0, int(args.min / 100 * total + 0.999) - couvert)
            detail = f" — il en manque {besoin} sur {total} pour atteindre {args.min:g} %"
        lignes.append(f"  {etat} {libelle:11} {valeur:6.2f} % (seuil {args.min:g} %){detail}")

    # On affiche TOUJOURS les deux chiffres : une CI verte muette laisse la
    # dérive s'installer entre deux mesures.
    print("[couverture] Python, métrique par métrique :")
    for ligne in lignes:
        print(ligne)

    manques = _critiques(rapport, args.critique or CRITIQUES)
    print("[couverture] Modules critiques, 100 % des branches :")
    for ligne in manques or ["OK, tous complets"]:
        print(f"  {ligne}")

    if manquantes:
        return _echec(
            "métrique(s) absente(s) du rapport : " + ", ".join(manquantes)
            + ". `--cov-branch` est-il bien passé à pytest ?"
        )
    if any(ligne.lstrip().startswith("SOUS") for ligne in lignes):
        return _echec(f"au moins une métrique est sous le seuil de {args.min:g} %.")
    if manques:
        return _echec("au moins un module critique n'a pas toutes ses branches couvertes.")

    print(f"[couverture] OK — les {len(METRIQUES)} métriques sont ≥ {args.min:g} %.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
