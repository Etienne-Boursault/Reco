"""voix_apprendre.py — apprendre les centres de voix de Kyan et de Navo sur des épisodes validés (PR-VOIX, tranche B, 15/12/2026).

Demande d'Étienne du 14/12/2026 (VOIX-V2) ; plan § 3 (« Le modèle et les références ») et VOIX-3. Deux commandes : `voix_tour.py
son-references --saison N` (service `etape`, avec réseau) télécharge le son de six épisodes validés ; puis, sans réseau, dans le
service `voix` : `voix_apprendre.py --saison N`. Ce son va dans `output/audio/voix-references/<source>/`, jamais dans le dossier
du son que l'étape `voix` attend (revue du 15/12/2026) ; seuls les épisodes à recos validées comptent. Le centre de chaque animateur se calcule sur les tranches autour des recos dont il
est l'unique recommandeur (une « fenêtre » = une reco ; `voix_calcul.tranches`, comme au calcul), puis le son est effacé.

Fichier `output/voix/references/<source>.json` (hors du dépôt : des empreintes de personnes) :
`{"v": 1, "saisons": {"6": {"centres": {"Kyan": [...], "Navo": [...]}, "episodes": [guid], "fenetres": {"Kyan": n, "Navo": n},
"similarite_kyan_navo": x}}}`. Une saison sans entrée utilise la plus proche en dessous (`charger_references`).
"""
from __future__ import annotations

import argparse
import sys
from collections.abc import Callable
from pathlib import Path

import numpy as np

import common
import transcribe
import voix
import voix_calcul
import voix_modele
from review_render_common import _ts_seconds

#: Le son des références vit à part (revue de PR-VOIX, 15/12/2026) : `AUDIO_DIR/voix-references/<source>/`, hors du motif
#: `AUDIO_DIR/<source>/<guid>*` de `transcribe.fichiers_audio`. Sans cela, l'apprentissage prenait et effaçait le son d'un épisode
#: que l'étape `voix` attend encore, et l'étape effaçait le son téléchargé pour l'apprentissage (épisode finalisé, son présent).
DOSSIER_SON = "voix-references"
GARDER = 0.4  # part des tranches gardée à chaque tour : les plus proches du centre (l'essai : `centre_robuste(e, garder=0.4, tours=4)`)
TOURS = 4
MINIMUM_FENETRES = 10  # sous ce nombre de fenêtres par animateur, on refuse d'apprendre


class ReferencesInsuffisantes(ValueError):
    """Pas assez de fenêtres ou de son pour apprendre : rien n'est écrit, le son reste (F4)."""


def centre_robuste(e: np.ndarray, garder: float = GARDER, tours: int = TOURS) -> np.ndarray:
    """Le centre d'empreintes de norme 1 : part de la moyenne, puis `tours` fois ramené à la norme 1 et recalculé sur la part
    `garder` des empreintes les plus proches (`sim >= quantile(sim, 1 - garder)`). Rendu de norme 1."""
    c = e.mean(axis=0)
    for _ in range(tours):
        c = c / np.linalg.norm(c)
        sim = e @ c
        c = e[sim >= np.quantile(sim, 1 - garder)].mean(axis=0)
    return c / np.linalg.norm(c)


def chemin(source_id: str) -> Path:
    return common.OUTPUT_DIR / "voix" / "references" / f"{source_id}.json"


def lire(source_id: str) -> dict:
    p = chemin(source_id)
    return common.read_json(p) if p.exists() else {"v": 1, "saisons": {}}


def charger_references(source_id: str, saison: int) -> tuple[dict[str, np.ndarray], int]:
    """Les centres de la saison, ou de la plus proche en dessous, avec la saison utilisée (l'appelant la note, plan § 3).
    Aucune saison à ce niveau : `ReferencesInsuffisantes`, jamais un défaut muet."""
    saisons = lire(source_id)["saisons"]
    proches = [int(s) for s in saisons if int(s) <= saison]
    if not proches:
        raise ReferencesInsuffisantes(f"voix : aucune référence pour la saison {saison} ou en dessous ({chemin(source_id)})")
    s = max(proches)
    return {nom: np.array(c) for nom, c in saisons[str(s)]["centres"].items()}, s


def source_son(source_id: str) -> str:
    """Le « source » que `transcribe.fichiers_audio` et `_resolve_audio` joignent à `AUDIO_DIR` : le dossier des références (F2 :
    les noms du son restent ceux de `transcribe`, seul le dossier change)."""
    return f"{DOSSIER_SON}/{source_id}"


def _son(source_id: str, guid: str) -> Path | None:
    """Le fichier de son de référence de l'épisode, ou `None`. Plusieurs fichiers : on refuse (lequel suit les horodatages ?)."""
    trouves = transcribe.fichiers_audio(source_son(source_id), guid)
    if len(trouves) > 1:
        raise ReferencesInsuffisantes(f"voix : plusieurs sons pour {guid} : {[p.name for p in trouves]}")
    return trouves[0] if trouves else None


def _recos_connues(source_id: str, guid: str) -> list[tuple[str, int]]:
    """(animateur, secondes) des recos de l'épisode **validées** dont le recommandeur est un seul de nos deux animateurs.

    `status == "validated"` : « relu/confirmé » par un humain (`src/lib/catalog/schemas.ts`, schéma des recos : `draft` = extrait par
    l'IA, `discarded` = écarté, faux positif). Un brouillon ou une carte écartée a un recommandeur que personne n'a confirmé."""
    sortie = []
    for p in sorted(common.recos_dir_for(source_id).glob("*.json")):
        doc = common.read_json(p)
        a, s = voix.ANIMATEURS.get(doc.get("recommendedBy")), _ts_seconds(doc.get("timestamp"))
        if doc.get("status") == "validated" and doc.get("episodeGuid") == guid and a and s is not None:
            sortie.append((a, s))
    return sortie


def apprendre(source_id: str, saison: int, *, lire_son: Callable[[Path], np.ndarray],
              encoder: Callable[[np.ndarray], np.ndarray], minimum: int = MINIMUM_FENETRES) -> tuple[dict, list[Path]]:
    """L'entrée de la saison et les fichiers de son utilisés. Rien n'est écrit ici."""
    empreintes: dict[str, list[np.ndarray]] = {a: [] for a in voix.ANIMATEURS.values()}
    fenetres = dict.fromkeys(empreintes, 0)
    guids, sons = [], []
    for fichier in common.list_episode_files(source_id):
        ep = common.read_json(fichier)
        son = _son(source_id, ep["guid"]) if ep.get("season") == saison else None
        if son is None:
            continue
        signal = lire_son(son)
        plonger = voix_modele.plongeur(signal, encoder)
        for animateur, t in _recos_connues(source_id, ep["guid"]):
            e = plonger(voix_calcul.tranches(t, len(signal) / voix_modele.HZ))
            if len(e):
                empreintes[animateur].append(e)
                fenetres[animateur] += 1
        guids.append(ep["guid"])
        sons.append(son)
    manque = {a: n for a, n in fenetres.items() if n < minimum}
    if manque:
        raise ReferencesInsuffisantes(
            f"voix : saison {saison}, trop peu de fenêtres ({', '.join(f'{a} {n}' for a, n in manque.items())} ; "
            f"{minimum} au moins par animateur, sur {len(guids)} épisodes avec son)")
    centres = {a: centre_robuste(np.concatenate(e)) for a, e in empreintes.items()}
    return {"centres": {a: c.tolist() for a, c in centres.items()}, "episodes": guids, "fenetres": fenetres,
            "similarite_kyan_navo": float(centres["Kyan"] @ centres["Navo"])}, sons


def enregistrer(source_id: str, saison: int, entree: dict, sons: list[Path]) -> None:
    """Écrit l'entrée en LF (F13), la relit, et seulement alors efface le son (F17 : l'effacement est l'étape irréversible).

    N'efface que du son de référence : un fichier d'un autre dossier (celui qu'attend l'étape `voix`) est refusé avant toute écriture."""
    dossier = common.AUDIO_DIR / source_son(source_id)
    if any(p.parent != dossier for p in sons):
        raise ReferencesInsuffisantes(f"voix : son hors de {dossier}, rien n'est écrit ni effacé : {[str(p) for p in sons]}")
    doc = lire(source_id)
    doc["saisons"][str(saison)] = entree
    common.atomic_write_text(chemin(source_id), common._serialize(doc), newline="\n")
    if lire(source_id)["saisons"][str(saison)] != entree:
        raise ReferencesInsuffisantes(f"voix : {chemin(source_id)} relu autrement qu'écrit, son gardé")
    reste = transcribe.effacer_audio(sons)  # la règle d'effacement de `transcribe` : ce qui reste est dit, jamais tu (F4)
    if reste:
        common.log.warning("voix : %d fichier(s) de son non effacé(s) : %s", len(reste), [p.name for p in reste])


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="Apprend les centres de voix de Kyan et de Navo sur une saison.")
    ap.add_argument("--saison", type=int, required=True)
    ap.add_argument("--source", default="un-bon-moment")
    a = ap.parse_args(argv)
    entree, sons = apprendre(a.source, a.saison, lire_son=voix_modele.lire_son,
                             encoder=voix_modele.encodeur(voix_modele.charger()))
    enregistrer(a.source, a.saison, entree, sons)
    print(f"voix : saison {a.saison} apprise, fenêtres {entree['fenetres']}, similarité Kyan-Navo {entree['similarite_kyan_navo']:.3f}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
