"""
sorties_tmdb.py — les sorties à venir des films et séries recommandés, pour le `/bord` (BV-4b-2, T2).

Port du module de la V1 (décision du 2026-12-01, tableau de bord sur le site), rouvert pour la V2 par Q-B4a-3 A (7/12/2026) :
une fois par jour, au premier passage à partir de 6 h à Paris, l'étape interroge TMDB sur les recos validées de type film ou
série, et écrit `<dossier du bord>/sorties.json` (`bord_distant.dossier()`, défaut `output/bord`, brut dans la sauvegarde :
IP-0). Les sorties annoncées à la main (`releaseDate`) y restent, sans appel. Le bloc `sorties` du résumé le lit
(`bord_sorties.py`).

Format de `sorties.json` :
  genere, jour      l'instant UTC et le jour de Paris du passage (la cadence se lit sur `jour`) ;
  interroges, echecs  les fiches interrogées ce jour-là, dont celles que TMDB n'a pas rendues : le
                    bord dit « N fiches non vérifiées » dès la première (une fiche en 404 y reste, chaque jour) ;
  complet           `false` quand l'échéance de l'étape a coupé le passage (les fiches restantes sont comptées
                    dans `echecs` : « non vérifiées », jamais « sans sortie »), quand `panne` est vrai, ou dans
                    une écriture en cours de passage (voir `ECRIRE_TOUS_LES`) ; le passage suivant du même jour
                    reprend alors (là où il s'est arrêté, ou toute la journée) ; `true` sinon. Un fichier du jour
                    sans `complet` booléen est repris aussi (revue de BV-4b-2, tour 1, constat 1) ;
  panne             `true` quand TOUTES les fiches appelées ont échoué par une panne générale de TMDB (réseau,
                    401, 429, 5xx, tout statut autre que 404) : aucune n'est marquée vérifiée, le code est 1 et
                    la journée n'est pas faite. Une fiche en échec propre (404, réponse malformée) n'est pas une
                    panne : elle compte dans `echecs`, reçoit `verifie` (elle ne repasse pas en tête chaque jour)
                    et la journée se fait (revue de BV-4b-2, tour 2, constat 2). Un fichier sans `panne` (écrit
                    avant ce tour) se lit « tout en échec » comme avant : `interroges` > 0 et `echecs` = `interroges` ;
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
(`bord-v2.sh` coupe l'étape à `RECO_BORD_SORTIES_BORNE`, 270 s par défaut, sans rien écrire ; 200 s ici, voir `ECHEANCE_S`) : il écrit alors
ce qui est fait, et une fiche déjà vérifiée ce jour-là n'est pas rappelée. Il écrit aussi toutes les `ECRIRE_TOUS_LES`
fiches (revue de BV-4b-2, tour 2, constat 10) : la marge sous la borne n'est pas garantie (voir `ECHEANCE_S`), et une
coupure par la borne ne perd alors que les dernières fiches.

Les recos de la V2 sont des cartes par épisode : plusieurs cartes peuvent citer le même identifiant TMDB, et chacune est
interrogée (raccourci : un appel par carte, à regrouper par identifiant si `MAX_APPELS` devient trop juste).

Codes de sortie : 0 (passage fait, ou rien à faire aujourd'hui) ; 1 (panne générale de TMDB, fichier
d'état illisible, jamais écrasé et lu avant le test d'heure, ou, avant 6 h, un dernier passage en panne :
l'alerte ne se lève que sur un passage sain) ; 3 (clé TMDB absente : aucun appel, le dernier fichier reste) ;
4 (plantage imprévu du module, disque plein par exemple : `main` le journalise par son type et l'endroit, jamais par
son message, qui peut citer la clé ; revue de BV-4b-2, tour 2, constat 6, pour que l'alerte n'accuse pas TMDB). Ni le journal ni
l'exception ne portent la clé (`enrich_tmdb._tmdb_get`, décision du 2026-12-01, F15) ; la clé absente se dit ici,
non par le message de `enrich_tmdb.cle_api`, qui cite un chemin de l'hôte.

L'interrupteur `RECO_BORD_CLICS` (le même que celui des clics, revue de BV-4b-2, tour 1, constat 11) : tant qu'il n'est pas à `1`, le résumé n'a pas
le bloc `sorties` et `main` ne fait aucun appel TMDB, rend 0 (l'alerte `bord-sorties` se lève) et le dit au journal.

Appel : `python sorties_tmdb.py --source un-bon-moment` (étape `bord-sorties` de `bord-v2.sh`).
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import traceback
from collections.abc import Callable
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import requests

import bord_clics
import bord_distant
import common
import enrich_tmdb
from common import log
from date_sortie import jour_a_paris

# « 6 h passées à Paris ; sans `tzdata`, 5 h en UTC » : la règle des sorties annoncées, une seule copie (F2 ; revue de BV-4b-2, tour 1, constat 12).
from sorties_annoncees import _ouvert

AVANT_JOURS = 7
APRES_JOURS = 60
#: Un film sorti dans le monde il y a plus que cela n'est plus interrogé.
VIEUX_JOURS = 365
#: Une série sans prochain épisode est revérifiée au bout de ce délai.
SERIE_FINIE_JOURS = 7
#: Bornes d'un passage : 10 appels par seconde (`RATE_LIMIT_SLEEP`) font moins de 1 min 30.
MAX_APPELS = 300
#: Échéance interne du passage, sous la borne de l'étape de `bord-v2.sh` (`RECO_BORD_SORTIES_BORNE`, 270 s) : ce qui est fait
#: s'écrit avant la coupe. Revue de BV-4b-2, tour 1, constat 2 : l'échéance se teste avant chaque appel, donc le dernier appel part
#: à 200 s au plus ; avec deux attentes de 10 s (connexion, puis réponse), 200 + 20 + 0,1 (pause) = 220,1 s, soit 49,9 s de marge
#: pour l'écriture du fichier et le démarrage du conteneur. Avec 240 s et 15 s par appel, le pire cas (240 + 30 = 270 s) n'avait
#: aucune marge. **Ce qui est borné et ce qui ne l'est pas** (tour 2, constat 10) : `timeout=10` de `requests` borne chaque
#: attente d'un socket (connexion, puis chaque lecture), pas la durée totale ; il ne borne ni la résolution DNS, ni une réponse
#: qui arrive goutte à goutte (chaque octet remet le délai à zéro). La marge de 49,9 s n'est donc PAS garantie, d'où les
#: écritures en cours de passage (`ECRIRE_TOUS_LES`) : une coupure par la borne ne perd que les dernières fiches.
ECHEANCE_S = 200
#: Délai d'un appel TMDB de ce passage (`enrich_tmdb._tmdb_get`, 15 s ailleurs) : il entre dans le calcul de la marge ci-dessus.
TIMEOUT_APPEL_S = 10
#: Le fichier s'écrit en cours de passage toutes les 25 fiches (écriture atomique, `complet: false`), avant la pause de la 25e :
#: une coupure par la borne, qui ne laisse aucune écriture finale, perd au plus 24 fiches de travail (revue de BV-4b-2, tour 2, constat 10).
ECRIRE_TOUS_LES = 25
#: Le seul statut d'une fiche en échec propre : TMDB répond, et ne connaît pas cette fiche (constat 2). Tout autre statut, comme
#: l'absence de statut (réseau), est une panne générale : on ne sait pas, on reprend.
STATUT_FICHE_INTROUVABLE = 404


def chemin_sorties() -> Path:
    return bord_distant.dossier() / "sorties.json"


def _maintenant() -> datetime:
    return datetime.now(UTC)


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
    vus = etat.get("vus", {})
    ecartees = [ident for ident, vu in vus.items() if not isinstance(vu, dict)]
    if ecartees:  # revue de BV-4b-2, tour 2, constat 1 : une entrée qui n'est pas un objet ne fait plus planter tout le passage
        log.warning("sorties.json : %d entrée(s) de `vus` qui ne sont pas des objets, écartées (leurs fiches seront revérifiées)", len(ecartees))
        etat = {**etat, "vus": {ident: vu for ident, vu in vus.items() if isinstance(vu, dict)}}
    return etat


def _tout_en_echec(etat: dict[str, Any] | None) -> bool:
    """Le dernier passage écrit dans `etat` était en panne générale de TMDB : il n'est pas « sain ».

    Un fichier écrit depuis le tour 2 de la revue de BV-4b-2 porte `panne` (booléen). Un fichier plus ancien n'en a pas : on garde
    son critère (au moins une fiche interrogée, toutes en échec), pour reprendre plutôt que de croire la journée faite."""
    if not etat:
        return False
    if isinstance(etat.get("panne"), bool):
        return etat["panne"]
    interroges, echecs = etat.get("interroges"), etat.get("echecs")
    return type(interroges) is int and interroges > 0 and echecs == interroges


def _est_panne(exc: Exception) -> bool:
    """Une panne générale de TMDB (réseau, 401, 429, 5xx, tout statut sauf 404) et non l'échec propre d'une fiche (404, réponse
    malformée). Revue de BV-4b-2, tour 2, constat 2 : une fiche toujours en 404 passait pour « TMDB en panne »."""
    return isinstance(exc, enrich_tmdb.TMDBAPIError) and exc.status_code != STATUT_FICHE_INTROUVABLE


def _fait(etat: dict[str, Any] | None, jour: date) -> bool:
    """La journée est faite : fichier du jour, `complet` vrai (un booléen : absent ou autre chose, on reprend) et passage sain.

    Revue de BV-4b-2, tour 1, constat 1 : `complet` absent valait « vrai », et une journée tout en échec était « faite »."""
    return bool(etat) and etat.get("jour") == jour.isoformat() and etat.get("complet") is True and not _tout_en_echec(etat)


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
            if doc.get("externalIds") is not None and not isinstance(doc["externalIds"], dict):
                # revue de BV-4b-2, tour 2, constat 1 : `.get` sur autre chose qu'un objet levait `AttributeError`, et tout le passage était perdu
                log.error("reco dont externalIds n'est pas un objet : %s", chemin.name)
                illisibles += 1
                continue
            recos.append(doc)
    return recos, illisibles


def _liste(recos: list[dict[str, Any]], vus: dict[str, Any], jour: date) -> list[dict[str, Any]]:
    """Les sorties de J-7 à J+60, triées : les annoncées à la main, puis ce que `vus` sait de TMDB."""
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
    return liste


def _ecrire(chemin: Path, recos: list[dict[str, Any]], vus: dict[str, Any], jour: date, maintenant: datetime, *,
            interroges: int, echecs: int, complet: bool, panne: bool, illisibles: int) -> int:
    """Écrit `sorties.json` (atomique, octets `\\n`, F13) ; rend le nombre de sorties listées."""
    liste = _liste(recos, vus, jour)
    donnees = {"genere": maintenant.astimezone(UTC).isoformat(timespec="seconds"), "jour": jour.isoformat(),
               "interroges": interroges, "echecs": echecs, "complet": complet, "panne": panne,
               "illisibles": illisibles, "liste": liste, "vus": vus}
    common.atomic_write_text(chemin, common._serialize(donnees), newline="\n")
    return len(liste)


def produire(recos_dir: Path, chemin: Path, *, cle_api: Callable[[], str] = enrich_tmdb.cle_api,
             session: Any = None, maintenant: datetime | None = None,
             pause: Callable[[float], None] = time.sleep,
             horloge: Callable[[], float] = time.monotonic) -> int:
    """Le passage du jour ; rend le code de sortie (voir l'en-tête)."""
    maintenant = maintenant or _maintenant()
    jour = jour_a_paris(maintenant)
    try:  # la lecture passe avant le test d'heure : un fichier illisible rend 1 à toute heure (table d'états du journal, ligne 1)
        avant = _lire_etat(chemin)
    except ValueError as exc:  # F22 : un fichier qu'on ne sait pas lire n'est jamais écrasé
        log.error("sorties.json illisible (%s), étape arrêtée", exc)
        return 1
    if not _ouvert(maintenant):
        if _tout_en_echec(avant):  # ligne 5 : ce n'est pas l'heure, mais le dernier passage a échoué : l'alerte ne se lève pas
            log.warning("sorties TMDB : le dernier passage était en panne de TMDB ; la reprise a lieu à partir de 6 h")
            return 1
        return 0
    if _fait(avant, jour):
        return 0
    try:
        cle = cle_api()
    except RuntimeError:  # le message de `cle_api` cite un chemin de l'hôte : on dit la panne, pas son texte
        log.error("sorties TMDB : clé absente (TMDB_API_KEY), aucun appel, le dernier sorties.json reste")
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
    interroges = echecs = faits = pannes = 0

    def ecrire(*, fini: bool) -> int:
        """Le fichier d'après ce qui est fait. `fini` faux : écriture en cours de passage, `complet` faux, les fiches restantes comptées
        « non vérifiées » (revue de BV-4b-2, tour 2, constat 10) ; `panne` : toutes les fiches appelées jusqu'ici sont en panne générale."""
        panne = faits > 0 and pannes == faits
        reste = len(a_traiter) - faits
        total, rates = (interroges, echecs) if fini and reste == 0 else (len(a_traiter), echecs + reste)
        return _ecrire(chemin, recos, vus, jour, maintenant, interroges=total, echecs=rates, panne=panne,
                       complet=fini and reste == 0 and not panne, illisibles=illisibles)

    for _verifie, ident, tmdb, genre in a_traiter:
        if horloge() - debut >= ECHEANCE_S:
            break
        faits += 1
        interroges += 1
        chemin_api = f"/movie/{tmdb}/release_dates" if genre == "movie" else f"/tv/{tmdb}"
        try:
            charge = enrich_tmdb._tmdb_get(session, chemin_api, api_key=cle, strict=True, timeout=TIMEOUT_APPEL_S)
            vus[ident] = {**(_film if genre == "movie" else _serie)(charge), "verifie": jour.isoformat()}
        except (enrich_tmdb.TMDBAPIError, ValueError, AttributeError, TypeError) as exc:
            echecs += 1
            # F4 : la fiche et la cause se disent ; le type seul, le texte d'une erreur d'appel peut citer l'adresse demandée (clé comprise)
            if _est_panne(exc):  # constat 2 : rien n'est marqué, la fiche repart au passage suivant
                pannes += 1
                log.warning("sorties TMDB : fiche %s, panne de TMDB (%s)", ident, type(exc).__name__)
            else:  # 404 ou réponse malformée : la dernière valeur connue reste, et la fiche est marquée vérifiée aujourd'hui
                vus[ident] = {**(vus.get(ident) or {}), "verifie": jour.isoformat()}
                log.warning("sorties TMDB : fiche %s en échec (%s)", ident, type(exc).__name__)
        if faits % ECRIRE_TOUS_LES == 0 and faits < len(a_traiter):  # avant la pause : une coupure pendant elle garde cette fiche
            ecrire(fini=False)
        pause(enrich_tmdb.RATE_LIMIT_SLEEP)
    if faits < len(a_traiter):  # non interrogées : « non vérifiées », comme un échec, jamais « aucune sortie »
        log.warning("sorties TMDB : échéance de %d s, %d fiche(s) restent pour le prochain passage",
                    ECHEANCE_S, len(a_traiter) - faits)
    panne = faits > 0 and pannes == faits
    if panne:
        log.warning("sorties TMDB : TMDB en panne (%d fiche(s) appelée(s), aucune ne répond), la journée sera reprise", faits)
    nombre = ecrire(fini=True)
    log.info("sorties TMDB : %d interrogée(s), %d en échec, %d dans la liste", interroges, echecs, nombre)
    return 1 if panne else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Écrit les sorties à venir des films et séries recommandés.")
    parser.add_argument("--source", default="un-bon-moment")
    args = parser.parse_args(argv)
    if not bord_clics.actif():  # revue de BV-4b-2, tour 1, constat 11 : coupé, le résumé n'a pas le bloc `sorties`, les appels TMDB seraient perdus
        log.info("sorties TMDB : l'interrupteur %s n'est pas à « 1 », aucun appel, le dernier fichier reste", bord_clics.VARIABLE)
        return 0
    try:
        return produire(common.recos_dir_for(args.source), chemin_sorties(), maintenant=_maintenant())
    except Exception as exc:  # noqa: BLE001 — revue de BV-4b-2, tour 2, constat 6 : disque plein, import cassé… le code 4 dit « plantage », pas « TMDB en panne »
        # F4 : le type et l'endroit se disent, jamais le message (une erreur d'appel peut citer l'adresse demandée, clé comprise) ;
        # pour une erreur du système, sa cause (`strerror`, sans le nom du fichier). `SystemExit` et `KeyboardInterrupt` passent.
        cadre = traceback.extract_tb(exc.__traceback__)[-1]
        cause = f", {exc.strerror}" if isinstance(exc, OSError) and exc.strerror else ""
        log.error("sorties TMDB : plantage du module (%s%s, %s ligne %d)", type(exc).__name__, cause, Path(cadre.filename).name, cadre.lineno)
        return 4


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
