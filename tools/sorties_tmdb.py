"""
sorties_tmdb.py — les sorties à venir des films et séries recommandés, pour le tableau de bord.

Décision du 2026-12-01 (tableau de bord sur le site) : une fois par jour, au premier passage à partir de 6 h
à Paris, l'étape interroge TMDB sur les recos validées de type film ou série, et écrit
`<dossier du tableau de bord>/sorties.json` (par défaut `tools/output/bord/`, hors de Git). Les sorties
annoncées à la main (`releaseDate`) y restent, sans appel.

Format de `sorties.json` :
  genere, jour      l'instant UTC et le jour de Paris du passage (la cadence se lit sur `jour`) ;
  interroges, echecs  les fiches interrogées ce jour-là, dont celles que TMDB n'a pas rendues : le
                    tableau de bord dit « N fiches non vérifiées » dès la première ;
  complet           `false` quand l'échéance de l'étape a coupé le passage : les fiches restantes sont comptées
                    dans `echecs` (« non vérifiées », jamais « sans sortie ») et le passage suivant du même
                    jour reprend là où il s'est arrêté ; `true` sinon ;
  illisibles        les recos du dossier qui ne se lisent pas, ou dont le JSON n'est pas un objet (F22 :
                    comptées, jamais « aucune ») ;
  liste             les sorties de J-7 à J+60, triées : {id, titre, date, detail, origine} ; `detail` dit
                    « saison N » (le prochain épisode est le premier) ou « épisode N », `origine` vaut
                    `tmdb` ou `annoncee` ;
  vus               la mémoire de la passe d'avant, par id de reco : {date, detail, mondiale, verifie}.

Ce qui n'est pas réinterrogé : un film sorti dans le monde depuis plus d'un an, une série sans prochain
épisode vérifiée depuis moins de 7 jours. Une fiche en échec garde sa dernière valeur connue. Un film sans
date française n'est pas listé. Au plus `MAX_APPELS` appels par passage, les plus anciennement vérifiés
d'abord : les autres attendent le lendemain. Le passage s'arrête de lui-même après `ECHEANCE_S` secondes
(`tick.sh` coupe l'étape à 300 s, sans rien écrire) : il écrit alors ce qui est fait, et une fiche déjà
vérifiée ce jour-là n'est pas rappelée.

Codes de sortie : 0 (passage fait, ou rien à faire aujourd'hui) ; 1 (toutes les fiches en échec, ou fichier
d'état illisible, jamais écrasé) ; 3 (clé TMDB absente). Ni le journal ni l'exception ne portent la clé
(`enrich_tmdb._tmdb_get`).

Appel : `python tools/sorties_tmdb.py --source un-bon-moment` (depuis `tick.sh`).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections.abc import Callable
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import requests

import common
import enrich_tmdb
from common import log, write_json_if_changed
from date_sortie import jour_a_paris

AVANT_JOURS = 7
APRES_JOURS = 60
#: Un film sorti dans le monde il y a plus que cela n'est plus interrogé.
VIEUX_JOURS = 365
#: Une série sans prochain épisode est revérifiée au bout de ce délai.
SERIE_FINIE_JOURS = 7
#: Bornes d'un passage : 10 appels par seconde (`RATE_LIMIT_SLEEP`) font moins de 1 min 30.
MAX_APPELS = 300
#: Échéance interne du passage, sous la borne de 300 s de `tick.sh` : ce qui est fait s'écrit avant la coupe.
ECHEANCE_S = 240


def chemin_sorties() -> Path:
    return Path(os.environ.get("RECO_BORD_DIR") or common.OUTPUT_DIR / "bord") / "sorties.json"


def _maintenant() -> datetime:
    return datetime.now(UTC)


def _ouvert(maintenant: datetime) -> bool:
    """6 h passées à Paris ; sans `tzdata`, 5 h passées en UTC."""
    try:
        return maintenant.astimezone(ZoneInfo("Europe/Paris")).hour >= 6
    except ZoneInfoNotFoundError:
        return maintenant.astimezone(UTC).hour >= 5


def _date(texte: object) -> date | None:
    try:
        return date.fromisoformat(str(texte)[:10])
    except ValueError:
        return None


def _film(charge: object) -> dict[str, Any]:
    """`{date, mondiale}` d'après `/movie/<id>/release_dates` : la date française (en salle d'abord),
    et la plus ancienne de toutes. Lève `ValueError` si la charge n'a pas la forme attendue."""
    if not isinstance(charge, dict) or not isinstance(charge.get("results"), list):
        raise ValueError("charge inattendue")
    francaises: list[tuple[bool, date]] = []
    toutes: list[date] = []
    for pays in charge["results"]:
        for sortie in pays.get("release_dates") or []:
            jour = _date(sortie.get("release_date"))
            if jour is None:
                continue
            toutes.append(jour)
            if pays.get("iso_3166_1") == "FR":
                francaises.append((sortie.get("type") not in (1, 2, 3), jour))  # les sorties en salle d'abord
    fr = min(francaises)[1] if francaises else None
    return {"date": fr and fr.isoformat(), "detail": None,
            "mondiale": min(toutes).isoformat() if toutes else None}


def _serie(charge: object) -> dict[str, Any]:
    """`{date, detail}` du prochain épisode d'après `/tv/<id>`, ou une date vide si la série est finie."""
    if not isinstance(charge, dict):
        raise ValueError("charge inattendue")
    suivant = charge.get("next_episode_to_air")
    jour = _date(suivant.get("air_date")) if isinstance(suivant, dict) else None
    if jour is None:
        return {"date": None, "detail": None, "mondiale": None}
    if suivant.get("episode_number") == 1 and suivant.get("season_number"):
        detail = f"saison {suivant['season_number']}"
    elif suivant.get("episode_number"):
        detail = f"épisode {suivant['episode_number']}"
    else:
        detail = None
    return {"date": jour.isoformat(), "detail": detail, "mondiale": None}


def _a_interroger(vu: dict[str, Any] | None, genre: str, aujourdhui: date) -> bool:
    if not vu:
        return True
    if genre == "movie":
        mondiale = _date(vu.get("mondiale"))
        return not (mondiale and (aujourdhui - mondiale).days > VIEUX_JOURS)
    verifie = _date(vu.get("verifie"))
    return bool(vu.get("date")) or verifie is None or (aujourdhui - verifie).days >= SERIE_FINIE_JOURS


def _lire_etat(chemin: Path) -> dict[str, Any] | None:
    """Le fichier du passage d'avant, `None` s'il n'existe pas ; lève `ValueError` s'il est illisible."""
    if not chemin.exists():
        return None
    try:
        etat = json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ValueError(type(exc).__name__) from None
    if not isinstance(etat, dict) or not isinstance(etat.get("vus", {}), dict):
        raise ValueError("forme inattendue")
    return etat


def _lire_recos(dossier: Path) -> tuple[list[dict[str, Any]], int]:
    recos, illisibles = [], 0
    for chemin in sorted(dossier.glob("*.json")):
        try:
            doc = common.read_json(chemin)
        except (OSError, ValueError):
            log.error("reco illisible : %s", chemin.name)
            illisibles += 1
            continue
        if not isinstance(doc, dict):  # un JSON valide qui n'est pas un objet est illisible, comme un JSON faux
            log.error("reco qui n'est pas un objet : %s", chemin.name)
            illisibles += 1
            continue
        if doc.get("status") == "validated" and doc.get("id"):
            recos.append(doc)
    return recos, illisibles


def produire(recos_dir: Path, chemin: Path, *, cle_api: Callable[[], str] = enrich_tmdb.cle_api,
             session: Any = None, maintenant: datetime | None = None,
             pause: Callable[[float], None] = time.sleep,
             horloge: Callable[[], float] = time.monotonic) -> int:
    """Le passage du jour ; rend le code de sortie (voir l'en-tête)."""
    maintenant = maintenant or _maintenant()
    if not _ouvert(maintenant):
        return 0
    jour = jour_a_paris(maintenant)
    try:
        avant = _lire_etat(chemin)
    except ValueError as exc:  # F22 : un fichier qu'on ne sait pas lire n'est jamais écrasé
        log.error("sorties.json illisible (%s), étape arrêtée", exc)
        return 1
    if avant and avant.get("jour") == jour.isoformat() and avant.get("complet", True):
        return 0
    try:
        cle = cle_api()
    except RuntimeError as exc:
        log.error("%s", exc)
        return 3
    debut = horloge()
    session = session or requests.Session()
    anciens = (avant or {}).get("vus", {})
    recos, illisibles = _lire_recos(recos_dir)

    candidats = []
    for doc in recos:
        ext = doc.get("externalIds") or {}
        genre = ext.get("tmdbType")
        if ext.get("tmdb") and genre in ("movie", "tv") and not doc.get("releaseDate"):
            vu = anciens.get(doc["id"])
            if isinstance(vu, dict) and vu.get("verifie") == jour.isoformat():
                continue  # vérifiée plus tôt ce jour (passage coupé par l'échéance, repris) : pas rappelée
            if _a_interroger(vu if isinstance(vu, dict) else None, genre, jour):
                candidats.append((str((vu or {}).get("verifie") or ""), doc["id"], str(ext["tmdb"]), genre))
    candidats.sort()
    presents = {d["id"] for d in recos}
    vus = {k: v for k, v in anciens.items() if isinstance(v, dict) and k in presents}
    a_traiter = candidats[:MAX_APPELS]
    interroges = echecs = faits = 0
    for _verifie, ident, tmdb, genre in a_traiter:
        if horloge() - debut >= ECHEANCE_S:
            break
        faits += 1
        interroges += 1
        chemin_api = f"/movie/{tmdb}/release_dates" if genre == "movie" else f"/tv/{tmdb}"
        try:
            charge = enrich_tmdb._tmdb_get(session, chemin_api, api_key=cle, strict=True)
            vus[ident] = {**(_film if genre == "movie" else _serie)(charge), "verifie": jour.isoformat()}
        except (enrich_tmdb.TMDBAPIError, ValueError, AttributeError):
            echecs += 1  # la dernière valeur connue reste dans `vus`
        pause(enrich_tmdb.RATE_LIMIT_SLEEP)
    complet = faits == len(a_traiter)
    if not complet:  # non interrogées : « non vérifiées », comme un échec, jamais « aucune sortie »
        log.warning("sorties TMDB : échéance de %d s, %d fiche(s) restent pour le prochain passage",
                    ECHEANCE_S, len(a_traiter) - faits)
        interroges, echecs = len(a_traiter), echecs + len(a_traiter) - faits

    liste = []
    for doc in recos:
        annoncee = doc.get("releaseDate")
        vu = None if annoncee else vus.get(doc["id"])
        sortie = _date(annoncee) if annoncee else _date((vu or {}).get("date"))
        if sortie and -AVANT_JOURS <= (sortie - jour).days <= APRES_JOURS:
            liste.append({"id": doc["id"], "titre": str(doc.get("title") or "")[:200], "date": sortie.isoformat(),
                          "detail": None if annoncee else vu.get("detail"),
                          "origine": "annoncee" if annoncee else "tmdb"})
    liste.sort(key=lambda e: (e["date"], e["titre"], e["id"]))
    write_json_if_changed(chemin, {
        "genere": maintenant.astimezone(UTC).isoformat(timespec="seconds"), "jour": jour.isoformat(),
        "interroges": interroges, "echecs": echecs, "complet": complet, "illisibles": illisibles, "liste": liste, "vus": vus})
    log.info("sorties TMDB : %d interrogée(s), %d en échec, %d dans la liste", interroges, echecs, len(liste))
    return 1 if interroges and echecs == interroges else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Écrit les sorties à venir des films et séries recommandés.")
    parser.add_argument("--source", default="un-bon-moment")
    args = parser.parse_args(argv)
    return produire(common.recos_dir_for(args.source), chemin_sorties(), maintenant=_maintenant())


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
