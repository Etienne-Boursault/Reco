"""nouvelle_reco.py — l'allocation d'une carte, et le suffixe du message des cartes retrouvées à l'audio autour des bandeaux.

Décisions d'Étienne du 1/12/2026 : à 14 h 38, l'audio et l'écran vont « en parallèle et se complètent » ; à 14 h 47, on
compare leurs plages ; à 15 h 48, « il peut y avoir une oeuvre à l'audio sans bandeau mais pas d'oeuvre au bandeau sans
l'audio » : un bandeau que l'audio n'a pas trouvé ne donne plus de carte du texte lu à l'écran. La chaîne réécoute l'audio
autour de lui (`reecoute_bandeaux`), à l'étape `rapprocher` (`rapprochement_bandeaux`), que l'extraction n'attend plus
(« R1 A », 1/12/2026) ; les cartes retrouvées sont des brouillons : Étienne les relit, les corrige ou les écarte. Seul son
bouton « Créer la carte » fait une carte du texte lu.

`allouer` est l'allocation de `/add-reco`, sortie de `review_routes_reco` et durcie le même jour :
- le numéro est le plus grand de l'`id` (`<préfixe>-NNNN`) et du nom de fichier (`NNNN.json`), plus un : une fiche
  illisible ne fausse pas le numéro, et un fichier dont le nom a dépassé son `id` non plus ;
- le fichier est créé sans jamais en remplacer un (lien dur d'un fichier temporaire complet) ; s'il existe déjà, le
  numéro suivant est pris et le journal le dit.

`_suffixe` dit, dans le message de l'étape, les cartes retrouvées, les bandeaux restés sans œuvre à l'audio et la cause de
chaque appel en échec.

COPIE ADAPTÉE de celle de la V1 (JUMELLE-A, A3b, 1/12/2026 ; R-3 et R-7 de la relecture du plan) : `tests/test_copies_v1.py`
ramène ce fichier à la forme de la V1 par une table de remplacements déclarés, puis compare son empreinte. Les écarts :
- la numérotation passe par `noms_fichiers` (`reco_id`, `reco_filename`, `reco_stem_index`, `reco_index_of_id`), la règle
  de la V2, et l'extraction (`extract_recos._next_reco_index`) appelle `_plus_grand_numero` d'ici : une seule règle (F2),
  pas la seconde de la V1 ;
- `garde_ecriture.exiger` joue avant toute écriture (M-05) : sans elle, `/add-reco` sortirait de la garde en passant par
  `allouer` ;
- `relu` vit ici, à côté de `cartes_episode` : `publier_episode.py` est à 496 lignes (R-3). Texte identique à la V1.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import garde_ecriture
from common import log, read_json, reco_prefix, recos_dir_for
from noms_fichiers import reco_filename, reco_id, reco_index_of_id, reco_stem_index


def _plus_grand_numero(dossier: Path, prefixe: str) -> int:
    """Le plus grand numéro pris, lu sur le nom du fichier ET sur l'`id` : une fiche illisible compte par son nom."""
    plus_grand = 0
    for chemin in dossier.glob("*.json"):
        plus_grand = max(plus_grand, reco_stem_index(chemin.stem) or 0)
        try:
            rid = read_json(chemin).get("id")
        except (OSError, ValueError, AttributeError):  # illisible, ou JSON qui n'est pas un objet
            continue
        if isinstance(rid, str):
            plus_grand = max(plus_grand, reco_index_of_id(rid, prefixe) or 0)
    return plus_grand


def _creer_sans_remplacer(chemin: Path, texte: str) -> None:
    """Écrit `texte` dans un fichier temporaire complet, puis le lie à `chemin` : `FileExistsError` si `chemin` existe,
    jamais de fichier tronqué ni remplacé. Le temporaire est retiré dans tous les cas."""
    tmp = chemin.with_name(f"{chemin.name}.{os.getpid()}.tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(texte)
            f.flush()
            os.fsync(f.fileno())
        os.link(tmp, chemin)
    finally:
        tmp.unlink(missing_ok=True)


def allouer(source_id: str, episode_guid: str, champs: dict | None = None) -> tuple[str, Path]:
    """Crée la fiche d'une reco brouillon et rend `(id, chemin)`. `champs` prime sur le stub (carte d'un bandeau :
    titre, minutage, `extractors`). Le statut reste `draft` : Étienne la valide après l'avoir complétée."""
    dossier = recos_dir_for(source_id)
    garde_ecriture.exiger(dossier)  # M-05, avant même la création du dossier
    dossier.mkdir(parents=True, exist_ok=True)
    prefixe = reco_prefix(source_id)
    n = _plus_grand_numero(dossier, prefixe) + 1
    while True:
        new_id, chemin = reco_id(prefixe, n), dossier / reco_filename(n)
        stub = {"id": new_id, "sourceId": source_id, "episodeGuid": episode_guid, "title": "Nouvelle reco",
                "types": ["autre"], "status": "draft", "extractors": ["manual"], **(champs or {})}
        try:
            _creer_sans_remplacer(chemin, json.dumps(stub, ensure_ascii=False, indent=2))
        except FileExistsError:
            log.warning("Nouvelle reco : %s existe déjà (créée entre-temps), numéro suivant", chemin.name)
            n += 1
            continue
        return new_id, chemin


def cartes_episode(source_id: str, guid: str, *, strict: bool = False) -> list[dict]:
    """Toutes les cartes de l'épisode, écartées et cartes de bandeau comprises. Une fiche illisible est dite au journal
    et ignorée (l'affichage de la relecture), ou, avec `strict`, lève `ValueError` : la réécoute ne prend jamais une
    carte qu'elle n'a pas pu lire pour une carte qui n'existe pas (celle de l'audio ferait un doublon)."""
    cartes = []
    for chemin in sorted(recos_dir_for(source_id).glob("*.json")):
        try:
            carte = read_json(chemin)
        except (OSError, ValueError) as exc:
            if strict:
                raise ValueError(f"fiche {chemin.name} illisible ({exc})") from exc
            log.warning("Cartes des bandeaux : fiche %s illisible, ignorée (%s)", chemin.name, exc)
            continue
        if isinstance(carte, dict) and carte.get("episodeGuid") == guid:
            cartes.append(carte)
    return cartes


def relu(recos: list[dict[str, Any]]) -> bool:
    """L'épisode est relu de bout en bout : il a des recos et aucune n'est en brouillon (une reco sans statut en est
    une). La règle de `traiter_nouveaux_episodes.a_finaliser` ; la réécoute des bandeaux ne crée aucun brouillon sur un
    épisode relu, qu'il soit finalisé ou non."""
    statuts = [r.get("status", "draft") for r in recos]
    return bool(statuts) and "draft" not in statuts


def _suffixe(resultats: list) -> str:
    """Le suffixe du message : les cartes retrouvées à l'audio, les bandeaux restés sans œuvre à l'audio (réponse vide ou
    recos toutes refusées), puis la cause de chaque appel en échec. La promo et un groupe sans transcription n'y sont pas."""
    k = sum(r.carte is not None for r in resultats)  # une carte écrite compte, même si une panne a suivi son écriture
    sans = sum(len(r.groupe) for r in resultats if r.etat in ("vide", "refusees"))  # des bandeaux, comme la relecture
    pannes = [r for r in resultats if r.etat == "echec"]
    causes = sorted({r.cause for r in pannes if r.carte is None})
    reserves = sorted({r.cause for r in pannes if r.carte is not None})  # « carte ds-0002 créée, mais … »
    echecs = sum(len(r.groupe) for r in pannes if r.carte is None)
    return ((f" + {k} carte(s) retrouvée(s) à l'audio grâce à l'écran" if k else "")
            + (f" ({'; '.join(reserves)})" if reserves else "")
            + (f" ({sans} bandeau(x) de l'écran sans œuvre à l'audio)" if sans else "")
            + (f" (réécoute impossible pour {echecs} bandeau(x) de l'écran : {'; '.join(causes)})" if echecs else ""))

