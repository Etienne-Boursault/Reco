"""nouvelle_reco.py — l'allocation d'une carte, et les cartes des bandeaux de l'écran créées à l'extraction.

Décisions d'Étienne du 1/12/2026 : à 14 h 38, l'audio et l'écran vont « en parallèle et se complètent » ; à 14 h 47, on
compare leurs plages. Les bandeaux que l'audio n'a pas trouvés deviennent des cartes proposées, en brouillon, écrites par
la chaîne juste après l'extraction (`cartes_des_bandeaux`) : Étienne les relit, les corrige ou les écarte.

`allouer` est l'allocation de `/add-reco`, sortie de `review_routes_reco` et durcie le même jour :
- le numéro est le plus grand de l'`id` (`<préfixe>-NNNN`) et du nom de fichier (`NNNN.json`), plus un : une fiche
  illisible ne fausse pas le numéro, et un fichier dont le nom a dépassé son `id` non plus ;
- le fichier est créé sans jamais en remplacer un (lien dur d'un fichier temporaire complet) ; s'il existe déjà, le
  numéro suivant est pris et le journal le dit.

`cartes_des_bandeaux` ne fait rien interrupteur `RECO_BANDEAUX` coupé, ni quand le fichier des bandeaux n'est pas `lu`.
Elle prend les cartes proposées de `cartes_bandeaux.classer` (toutes les cartes de l'épisode comptent, écartées et
cartes de bandeau comprises : un second passage ne crée rien), ne modifie jamais une carte de l'audio, et ne lève
jamais : un échec est dit au journal et rendu dans le suffixe du message, la chaîne continue.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

import bandeaux_v1
import cartes_bandeaux
import common
import lire_bandeaux
import review_bandeaux
from common import log, read_json, reco_prefix, recos_dir_for

_NOM = re.compile(r"[0-9]+")  # ASCII seulement : `str.isdigit` accepte « ² »


def _plus_grand_numero(dossier: Path, prefixe: str) -> int:
    """Le plus grand numéro pris, lu sur le nom du fichier ET sur l'`id` : une fiche illisible compte par son nom."""
    plus_grand = 0
    for chemin in dossier.glob("*.json"):
        if _NOM.fullmatch(chemin.stem):
            plus_grand = max(plus_grand, int(chemin.stem))
        try:
            rid = read_json(chemin).get("id")
        except (OSError, ValueError, AttributeError):  # illisible, ou JSON qui n'est pas un objet
            continue
        if isinstance(rid, str) and rid.startswith(f"{prefixe}-") and _NOM.fullmatch(rid[len(prefixe) + 1:]):
            plus_grand = max(plus_grand, int(rid[len(prefixe) + 1:]))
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
    dossier.mkdir(parents=True, exist_ok=True)
    prefixe = reco_prefix(source_id)
    n = _plus_grand_numero(dossier, prefixe) + 1
    while True:
        new_id, chemin = f"{prefixe}-{n:04d}", dossier / f"{n:04d}.json"
        stub = {"id": new_id, "sourceId": source_id, "episodeGuid": episode_guid, "title": "Nouvelle reco",
                "types": ["autre"], "status": "draft", "extractors": ["manual"], **(champs or {})}
        try:
            _creer_sans_remplacer(chemin, json.dumps(stub, ensure_ascii=False, indent=2))
        except FileExistsError:
            log.warning("Nouvelle reco : %s existe déjà (créée entre-temps), numéro suivant", chemin.name)
            n += 1
            continue
        return new_id, chemin


def _cartes_episode(source_id: str, guid: str) -> list[dict]:
    """Toutes les cartes de l'épisode, écartées et cartes de bandeau comprises ; une fiche illisible est dite au journal."""
    cartes = []
    for chemin in sorted(recos_dir_for(source_id).glob("*.json")):
        try:
            carte = read_json(chemin)
        except (OSError, ValueError) as exc:
            log.warning("Cartes des bandeaux : fiche %s illisible, ignorée (%s)", chemin.name, exc)
            continue
        if isinstance(carte, dict) and carte.get("episodeGuid") == guid:
            cartes.append(carte)
    return cartes


def _creer_cartes(source_id: str, guid: str) -> int:
    """Crée une carte par groupe de bandeaux libres ; rend leur nombre."""
    lus = lire_bandeaux.bandeaux_lus(source_id, guid)
    if not lus:
        return 0
    lignes = cartes_bandeaux.lire_lignes(common.transcript_path_for(source_id, guid))
    if not lignes:
        log.info("Bandeaux de %s : transcription absente, plages réduites à l'instant du minutage", guid)
    groupes = cartes_bandeaux.classer(lus, _cartes_episode(source_id, guid), lignes).a_creer()
    for groupe in groupes:
        premier = groupe[0]
        champs, refus = review_bandeaux.champs_carte(source_id, guid, [], str(premier), str(lus[premier]["debut"]))
        if champs is None:
            raise ValueError(refus)
        new_id, _ = allouer(source_id, guid, champs)
        log.info("Carte de bandeau créée : %s « %s » (épisode %s)", new_id, champs["title"], guid)
    return len(groupes)


def cartes_des_bandeaux(source_id: str, guid: str) -> str:
    """Crée les cartes proposées des bandeaux de l'épisode ; rend le suffixe du message de la chaîne : `""`,
    ` + k carte(s) des bandeaux de l'écran`, ou la cause d'un échec (un repli dit sa cause)."""
    if not bandeaux_v1.actif():
        return ""
    try:
        k = _creer_cartes(source_id, guid)
    except Exception as exc:  # noqa: BLE001 — la chaîne continue : l'épisode reste relisable, ses bandeaux dans la liste
        log.error("Cartes des bandeaux de %s impossibles : %s", guid, exc)
        return f" (cartes des bandeaux de l'écran impossibles : {exc})"
    return f" + {k} carte(s) des bandeaux de l'écran" if k else ""
