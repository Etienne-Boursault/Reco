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

    python tools/mesure_bandeaux.py --source un-bon-moment --guids yt-AAA --reecouter [--sortie DOSSIER]

`--reecouter` (tranche F, décisions du 1/12/2026 à 15 h 48 et 15 h 50) fait de vrais appels : pour chaque groupe de
bandeaux à créer, il appelle `reecoute_bandeaux.reecouter` (le client et le modèle sont ceux de la chaîne : modèle
d'extraction, secours) et montre le bandeau, la carte que le modèle propose (titre, créateur, minutage, citation), les
refus avec leur raison et l'état du groupe. Il n'écrit jamais de carte : `reecoute_bandeaux.creer` n'est pas appelé.
Avec `--sortie`, le rendu entier est aussi écrit dans `DOSSIER/reecoute.txt`. La télémétrie (passage `experiment`, une
étape `banner_relisten` par appel) va dans la base habituelle, jamais sous `--sortie` : le coût relevé est imprimé.
"""
from __future__ import annotations

import argparse
import io
import os
import sqlite3
import sys
from collections import Counter
from collections.abc import Callable, Sequence
from decimal import Decimal
from pathlib import Path
from typing import Any, TextIO

import cartes_bandeaux
import common
import lire_bandeaux
import modeles_llm
import reecoute_bandeaux
import telemetry
from caler_citations import horodatage
from telemetry.recorder import ENV_DB, default_db_path

ETATS_REECOUTE = ("retenue", "refusees", "vide", "echec", "promo", "sans_transcription")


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


def _rendre(res: reecoute_bandeaux.Resultat, bandeaux: list[dict]) -> list[str]:
    """Un groupe réécouté : le bandeau et son état, la carte proposée, les refus."""
    lignes = [f"  réécoute « {res.titre} » à {_h(bandeaux[res.groupe[0]]['debut'])} : {res.etat}"
              + (f" ({res.cause})" if res.cause else "")]
    if res.reco:
        lignes.append(f"    carte proposée : « {res.reco['title']} » | créateur {res.reco.get('creator') or '—'}"
                      f" | minutage {_h(res.minutage)} | modèle {res.modele}")
        lignes.append(f"    citation : « {res.reco['quote']} »")
    lignes += [f"    refusée : « {titre} » ({raison})" for titre, raison in res.refusees]
    return lignes


def mesurer_episode(source: str, guid: str, sortie: TextIO,
                    reecoute: tuple[Any, str, str | None] | None = None) -> Counter | None:
    """Imprime les lignes et les cartes proposées d'un épisode ; rend ses totaux, ou `None` sans fichier `lu`.
    `reecoute` (client, modèle, secours) : réécoute aussi chaque groupe à créer, sans rien écrire."""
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
    if reecoute:
        client, modele, secours = reecoute
        episode = common.read_json(common.find_episode_by_guid(source, guid))
        for res in reecoute_bandeaux.reecouter(source, episode, bandeaux, classement.a_creer(),
                                               common.transcript_path_for(source, guid), client, modele, secours):
            print("\n".join(_rendre(res, bandeaux)), file=sortie)
            totaux["reecoute_" + res.etat] += 1
    return totaux


def _totaux(t: Counter, sortie: TextIO) -> None:
    print(f"TOTAUX : {t['bandeaux']} bandeaux", file=sortie)
    print(f"  fondus {t['fondu']} : titre égal {t['egal']}, ressemblance {t['ressemblance']} "
          f"(dont morceau commun seul {t['morceau']}), écart le plus grand {t['ecart_max']} s", file=sortie)
    print(f"  rappels {t['rappel']}", file=sortie)
    print(f"  bruits {t['bruit']}", file=sortie)
    print(f"  libres {t['libre']}, cartes proposées {t['cartes_proposees']}", file=sortie)


def _parcourir(source: str, guids: str, sortie: TextIO, reecoute) -> tuple[Counter, int]:
    total, manques = Counter(), 0
    for guid in (g.strip() for g in guids.split(",") if g.strip()):
        t = mesurer_episode(source, guid, sortie, reecoute)
        if t is None:
            manques += 1
        else:
            total["ecart_max"] = max(total["ecart_max"], t["ecart_max"])
            total.update({k: v for k, v in t.items() if k != "ecart_max"})
    return total, manques


def _cout(run_id: str) -> str:
    """Le coût des appels du passage, lu dans la base de télémétrie (celle qu'ils ont écrite)."""
    if not telemetry.get_recorder().enabled:
        return "coût non relevé : télémétrie coupée (RECO_METRICS_ENABLED=0)"
    appels: list[tuple] = []
    if default_db_path().exists():  # sans appel, rien n'a ouvert la base
        base = sqlite3.connect(default_db_path())
        try:
            appels = base.execute(
                "SELECT l.cost_decimal, l.cost_currency, l.input_tokens, l.output_tokens FROM llm_calls l "
                "JOIN stage_attempts s ON s.id = l.stage_attempt_id WHERE s.workflow_run_id = ?",
                (run_id,)).fetchall()
        finally:
            base.close()
    if not appels:
        return "coût relevé : aucun appel enregistré"
    prix = [Decimal(c[0]) for c in appels if c[0] is not None]
    devise = next((c[1] for c in appels if c[1]), "")
    montant = f"{sum(prix, Decimal(0)):f} {devise}" if prix else "inconnu"
    return (f"coût relevé : {len(appels)} appels, {sum(c[2] or 0 for c in appels)} jetons lus, "
            f"{sum(c[3] or 0 for c in appels)} écrits, {montant}"
            + (f" ({len(appels) - len(prix)} sans tarif)" if len(prix) < len(appels) else ""))


def _totaux_reecoute(t: Counter, cout: str, sortie: TextIO) -> None:
    print(f"RÉÉCOUTE : {sum(t['reecoute_' + e] for e in ETATS_REECOUTE)} groupes", file=sortie)
    print("  " + ", ".join(f"{e} {t['reecoute_' + e]}" for e in ETATS_REECOUTE), file=sortie)
    print("  " + cout, file=sortie)


class _Deux:
    """Un flux qui écrit sur deux autres : l'écran et le rendu gardé dans `--sortie`."""

    def __init__(self, *flux: TextIO) -> None:
        self.flux = flux

    def write(self, texte: str) -> None:
        for flux in self.flux:
            flux.write(texte)


def main(argv: Sequence[str] | None = None, sortie: TextIO | None = None,
         client_factory: Callable[[], Any] | None = None) -> int:
    sortie = sortie or sys.stdout
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--source", required=True, help="identifiant de la source (dossier des cartes)")
    p.add_argument("--guids", required=True, help="guids des épisodes, séparés par des virgules")
    p.add_argument("--sortie", type=Path, help="autre dossier que tools/output (bandeaux/ et transcripts/)")
    p.add_argument("--reecouter", action="store_true",
                   help="appelle le modèle sur chaque groupe à créer (payant) ; n'écrit aucune carte")
    args = p.parse_args(argv)
    reecoute, rendu = None, io.StringIO()
    if args.reecouter:
        try:
            client = (client_factory or common.make_anthropic_client)()
        except RuntimeError as exc:
            print(f"Réécoute impossible : {exc}", file=sortie)
            return 2
        modele = modeles_llm.modele_extraction()
        modeles_llm.noter_capacites(client, modele)
        reecoute = (client, modele, modeles_llm.modele_secours())
        sortie = _Deux(sortie, rendu)
    ancien = common.OUTPUT_DIR, common.TRANSCRIPTS_DIR, os.environ.get(ENV_DB)
    os.environ[ENV_DB] = str(default_db_path())  # la base se fixe avant que `--sortie` ne déplace OUTPUT_DIR
    if args.sortie:
        common.OUTPUT_DIR, common.TRANSCRIPTS_DIR = args.sortie, args.sortie / "transcripts"
    try:
        if reecoute:
            with telemetry.workflow_run(args.source, trigger="cli", command="mesure_bandeaux:reecouter",
                                        intent="experiment") as run:
                total, manques = _parcourir(args.source, args.guids, sortie, reecoute)
            cout = _cout(run.id)
        else:
            total, manques = _parcourir(args.source, args.guids, sortie, reecoute)
    finally:
        common.OUTPUT_DIR, common.TRANSCRIPTS_DIR = ancien[:2]
        if ancien[2] is None:
            os.environ.pop(ENV_DB, None)
        else:
            os.environ[ENV_DB] = ancien[2]
    _totaux(total, sortie)
    if reecoute:
        _totaux_reecoute(total, cout, sortie)
        if args.sortie:
            (args.sortie / "reecoute.txt").write_text(rendu.getvalue(), encoding="utf-8")
    return 1 if manques else 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
