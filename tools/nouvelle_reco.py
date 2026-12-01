"""nouvelle_reco.py — l'allocation d'une carte, et les cartes retrouvées à l'audio autour des bandeaux de l'écran.

Décisions d'Étienne du 1/12/2026 : à 14 h 38, l'audio et l'écran vont « en parallèle et se complètent » ; à 14 h 47, on
compare leurs plages ; à 15 h 48, « il peut y avoir une oeuvre à l'audio sans bandeau mais pas d'oeuvre au bandeau sans
l'audio » : un bandeau que l'audio n'a pas trouvé ne donne plus de carte du texte lu à l'écran. La chaîne réécoute l'audio
autour de lui (`reecoute_bandeaux`) juste après l'extraction (`cartes_des_bandeaux`) ; les cartes retrouvées sont des
brouillons : Étienne les relit, les corrige ou les écarte. Seul son bouton « Créer la carte » fait une carte du texte lu.

`allouer` est l'allocation de `/add-reco`, sortie de `review_routes_reco` et durcie le même jour :
- le numéro est le plus grand de l'`id` (`<préfixe>-NNNN`) et du nom de fichier (`NNNN.json`), plus un : une fiche
  illisible ne fausse pas le numéro, et un fichier dont le nom a dépassé son `id` non plus ;
- le fichier est créé sans jamais en remplacer un (lien dur d'un fichier temporaire complet) ; s'il existe déjà, le
  numéro suivant est pris et le journal le dit.

`cartes_des_bandeaux` ne fait aucun appel interrupteur `RECO_BANDEAUX` coupé, ni quand le fichier des bandeaux n'est pas
`lu` (`reecoute_bandeaux.reecouter_episode`). Elle ne modifie jamais une carte de l'audio et ne lève jamais : un échec est
dit au journal et rendu dans le suffixe du message, la chaîne continue.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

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


def cartes_des_bandeaux(source_id: str, guid: str, client: Any, modele: str, secours: str | None = None) -> str:
    """Réécoute l'audio autour de chaque bandeau sans carte et crée les cartes retrouvées ; rend le suffixe du message
    de la chaîne (`""` si rien n'est arrivé, ou la cause d'un échec). Aucune carte ne vient du texte lu à l'écran."""
    import reecoute_bandeaux  # ici : il importe ce module pour `allouer`
    try:
        return _suffixe(reecoute_bandeaux.reecouter_episode(source_id, guid, client, modele, secours))
    except Exception as exc:  # noqa: BLE001 — la chaîne continue : l'épisode reste relisable, ses bandeaux dans la liste
        log.error("Réécoute des bandeaux de %s impossible : %s", guid, exc)
        return f" (réécoute des bandeaux de l'écran impossible : {exc})"
