"""bord_episode.py — le bloc `episode` du résumé du `/bord` : le dernier épisode et ses six étapes (BV-4a, T4).

Rend, sans rien écrire, `{guid, titre, date, etatLu, fichesIllisibles, attenteBandeaux, etapes, enEchec}` dans la forme
de `episode` de `validerResume` (`src/lib/bord/resume-recu.mjs`), ou `None` quand il n'y a rien à montrer. Aucun appelant
avant T9, qui assemble le résumé et entoure l'appel d'un `try` (plan § 3, C3 : un bloc qui lève vaut `null`).

L'ÉPISODE (comme `bord_chaine` de la V1) : le plus récent des épisodes `yt-…` pas encore publiés et plus récent que le
dernier publié ; à défaut, le dernier publié. Les fiches illisibles se comptent (`fichesIllisibles`) : sans ce compte, un
épisode plus ancien passerait pour « l'épisode de la semaine » (F22 de la V1).

LES SIX ÉTAPES, dans l'ordre du plan § 2 : `detectee`, `transcrite`, `extraite`, `finalisee`, `relue`, `publiee`.
- `fait` / `a_venir` / `inconnu`, jamais « fait » faute de donnée ;
- `detectee` : la fiche existe (la télémétrie n'a pas de `fetch` par épisode : la V2 ne le note que pour la source) ;
- `transcrite`, `extraite`, `finalisee` : l'état de la chaîne (`pipeline/<source>.json`, listes `extracted` et `finalized`,
  fiche pour la transcription) ou une tentative réussie de `stage_attempts` ; l'heure est la fin de la dernière tentative
  réussie. Une source qui pourrait prouver l'étape est illisible et les sources lues ne la prouvent pas : `inconnu`, sans heure
  (revue de BV-4a, dernier tour, constat 2) ; `a_venir` seulement quand toutes ont été lues ;
- `relue` : l'épisode a des recos et aucune n'est à relire (`entry_state` « draft ») ; `inconnu` si les groupes de
  relecture ne se lisent pas (`review_render.load_groups` lève sur une reco illisible : on ne sait pas lui attribuer) ;
- `publiee` : le guid est dans `publies`, les guids de `deja-publies.json`, jamais dans `state["published"]`, que la V2
  ne remplit pas (plan § 1, tableau des écarts) ; l'heure vient de `heures_publication` (`publications.jsonl`). Ces deux
  registres sont écrits par le publieur en TS : leur lecture et sa fixture sont celles de T5 (`bord_publication`, F1) ;
  ce module ne les ouvre pas et reçoit leur contenu en arguments. `publies=None` : registre illisible, `publiee` inconnue, et
  l'épisode montré est le plus récent, publié ou non (revue de BV-4a, tour 1, constat 12 : sans registre, « le plus récent non
  publié » n'a pas de sens ; le journal le dit).

LES TEXTES : le titre du corpus est seulement coupé (`bord_propre.titre`, décision du 2/12 et constat R-5), jamais filtré ;
`attenteBandeaux` (cause venue de la chaîne, qui peut citer un chemin) passe par `propre`.

LE GUID : le site le prend tel quel (`idCorpus`, 1 à 120 unités UTF-16, aucun contrôle des caractères) mais le clic
`cibleValide('youtube-fait', guid)` refuse un caractère de contrôle (revue de BV-2, tour 3). Un guid à caractère de
contrôle, vide ou trop long écarte l'épisode (`None`), journalisé : le couper ferait un autre guid.

`enEchec` : les clés `<étape>:<guid>` de `lastErrors` pour ce guid, ramenées au nom de l'étape (jamais le message, qui peut
citer un chemin). Un nom hors de `^[a-z0-9-]{1,40}$` est écarté de la liste et compté dans `total` (`borne(etape, 20)`).
Les erreurs sans guid (`extraction:client`, `veille-modeles`) ne sont pas celles de cet épisode : le tour les dit déjà
par ses échecs (`passages`).
"""
from __future__ import annotations

import logging
import re
import sqlite3
from collections.abc import Callable, Collection, Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import bandeaux_v2
import common
from bord_propre import propre, titre
from review_render_focus import entry_state
from traiter_nouveaux_episodes import state_path

log = logging.getLogger("reco.bord_episode")

_ETAPES = (("detectee", "Détecté"), ("transcrite", "Transcrit"), ("extraite", "Extrait"),
           ("finalisee", "Finalisé"), ("relue", "Relu"), ("publiee", "Publié"))
_STAGES = ("fetch", "transcribe", "extract", "finalize")
_TRANSCRIT = {"auto", "validated"}
_NOM_ETAPE = re.compile(r"[a-z0-9-]{1,40}", re.ASCII)
_CONTROLE = re.compile(r"[\x00-\x1f\x7f]")
_JOUR = re.compile(r"\d{4}-\d{2}-\d{2}")
_EN_ECHEC_MAX = 20


class _NonLu:
    """Le type de `_NON_LU` : « l'appelant n'a pas lu l'état », distinct de `None` (« lu, et illisible »)."""


_NON_LU = _NonLu()


def instant(valeur: Any) -> str | None:
    """Un instant ISO 8601 avec fuseau, à la seconde ; un jour seul vaut minuit UTC ; `None` pour le reste (sans fuseau, le site refuse)."""
    if not isinstance(valeur, str):
        return None
    try:
        quand = datetime.fromisoformat(valeur + "T00:00:00+00:00" if _JOUR.fullmatch(valeur) else valeur)
    except ValueError:
        return None
    return quand.astimezone(UTC).isoformat(timespec="seconds") if quand.tzinfo else None


def lire_etat(source_id: str) -> dict[str, Any] | None:
    """`pipeline/<source>.json`, ou `None` s'il manque ou n'est pas un objet : `etatLu` le dit au site (F4). Public : `bord_resume` le
    lit une fois par résumé et le passe à `lire_episode` (`etat_chaine`), `bord_systeme` et `bord_resume` importent `instant`."""
    chemin = state_path(source_id)
    try:
        etat = common.read_json(chemin)
    except FileNotFoundError:
        log.warning("épisode : état de la chaîne absent : étapes de l'état et erreurs inconnues")
        return None
    except (OSError, ValueError) as exc:
        log.warning("épisode : état de la chaîne illisible (%s) : étapes de l'état et erreurs inconnues", type(exc).__name__)
        return None
    if not isinstance(etat, dict):
        log.warning("épisode : état de la chaîne qui n'est pas un objet : étapes de l'état et erreurs inconnues")
        return None
    return etat


def _fiches(source_id: str, *, journaliser: bool = True) -> tuple[list[dict[str, Any]], int]:
    """Les fiches `yt-…` lisibles, et le nombre de fiches `yt-…` illisibles ou mal formées (sautées, journalisées ; `journaliser=False`
    quand le bloc `episode` du même résumé les a déjà dites : un seul avertissement par fiche et par envoi)."""
    fiches, illisibles = [], 0
    for chemin in common.list_episode_files(source_id):
        if not chemin.name.startswith("yt-"):
            continue
        try:
            fiche = common.read_json(chemin)
        except (OSError, ValueError) as exc:
            if journaliser:
                log.warning("épisode : fiche illisible (%s) : %s", chemin.name, type(exc).__name__)
            illisibles += 1
            continue
        if isinstance(fiche, dict) and isinstance(fiche.get("guid"), str) and fiche["guid"].startswith("yt-"):
            fiches.append(fiche)
        else:
            if journaliser:
                log.warning("épisode : fiche mal formée (%s) : pas une fiche d'épisode YouTube", chemin.name)
            illisibles += 1
    return fiches, illisibles


def _cle(f: dict[str, Any]) -> tuple[str, str]:
    return str(f.get("date") or ""), f["guid"]


def derniers_publies(source_id: str, publies: Collection[str], n: int) -> list[dict[str, Any]]:
    """Les `n` fiches les plus récentes (date, puis guid) des épisodes de `publies`, la plus récente d'abord ; les fiches illisibles
    manquent (déjà dites par `lire_episode` dans le même résumé). `bord_reseaux` (BV-4b-1, T5) : les trois derniers publiés."""
    fiches, _ = _fiches(source_id, journaliser=False)
    return sorted((f for f in fiches if f["guid"] in publies), key=_cle, reverse=True)[:n]


def _choisir(fiches: list[dict[str, Any]], publies: Collection[str]) -> dict[str, Any] | None:
    """Le plus récent non publié et plus récent que le dernier publié ; à défaut, le dernier publié. `publies` est lu : sans
    registre (`None`), `lire_episode` ne passe pas ici."""
    vus = [f for f in fiches if f["guid"] in publies]
    dernier = max((_cle(f)[0] for f in vus), default=None)
    neufs = [f for f in fiches if f["guid"] not in publies and (dernier is None or _cle(f)[0] > dernier)]
    return max(neufs, key=_cle) if neufs else max(vus, key=_cle, default=None)


#: Attente, en secondes, d'une base de télémétrie verrouillée par le tour : une lecture du `/bord` ne bloque pas l'envoi plus longtemps.
DELAI_BASE = 1


def ouvrir_en_lecture(db_path: Path) -> sqlite3.Connection:
    """La base de télémétrie en lecture seule, avec `DELAI_BASE` ; `sqlite3.OperationalError` si elle n'existe pas (jamais créée par
    cette lecture). Une seule ouverture pour tout le `/bord` (`bord_systeme._ouvrir` la rend) : sans délai, `sqlite3.connect` attend 5 s
    (revue de BV-4a, tour 1, constat 11)."""
    return sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True, timeout=DELAI_BASE)


def _heures(db_path: Path, source_id: str, guid: str) -> dict[str, str] | None:
    """Fin de la dernière tentative réussie de chaque étape mesurée, lue en `mode=ro` ; `None` si la base ne se lit pas."""
    if not db_path.exists():
        log.warning("épisode : base de télémétrie absente : heures inconnues")
        return None
    try:
        conn = ouvrir_en_lecture(db_path)
        try:
            lignes = conn.execute(
                "SELECT stage, MAX(ended_at) FROM stage_attempts WHERE source_id = ? AND episode_guid = ? "
                "AND status = 'succeeded' AND ended_at IS NOT NULL GROUP BY stage", [source_id, guid]).fetchall()
        finally:
            conn.close()
    except sqlite3.Error as exc:
        log.warning("épisode : télémétrie illisible (%s) : heures inconnues", type(exc).__name__)
        return None
    return {stage: fin for stage, fin in lignes if stage in _STAGES}


def _relue(source_id: str, guid: str, charger: Callable[[str], Any] | None) -> bool | None:
    """Des recos, aucune à relire ; `None` si les groupes de relecture ne se lisent pas."""
    try:
        if charger is None:
            from review_render import load_groups as charger
        recos = charger(source_id)[2].get(guid) or []
    except Exception as exc:  # noqa: BLE001 — une relecture illisible ne fait pas perdre le bloc
        log.warning("épisode : relecture non lue (%s) : étape « relue » inconnue", type(exc).__name__)
        return None
    return bool(recos) and not any(entry_state(r) == "draft" for r in recos)


def _en_echec(etat: dict[str, Any] | None, guid: str) -> dict[str, Any]:
    erreurs = (etat or {}).get("lastErrors")
    if erreurs is not None and not isinstance(erreurs, dict):
        log.warning("épisode : lastErrors n'est pas un objet : erreurs inconnues")
    if not isinstance(erreurs, dict):
        return {"liste": [], "total": 0}
    noms = [cle.partition(":")[0] for cle in map(str, erreurs) if cle.partition(":")[2] == guid]
    valides = sorted(n for n in noms if _NOM_ETAPE.fullmatch(n))
    return {"liste": valides[:_EN_ECHEC_MAX], "total": len(noms)}


def _attente(source_id: str, fiche: dict[str, Any], etat: dict[str, Any] | None) -> str | None:
    try:
        cause = bandeaux_v2.attente(source_id, fiche, etat)
    except Exception as exc:  # noqa: BLE001 — la cause est un complément : « inconnu », pas un bloc perdu
        log.warning("épisode : attente des bandeaux non lue (%s) : « inconnu »", type(exc).__name__)
        return "inconnu"
    return None if cause is None else propre(cause, 300, "cause non affichable")


def lire_episode(source_id: str, *, publies: Collection[str] | None, heures_publication: Mapping[str, str] | None = None,
                 db_path: Path | None = None, charger_groupes: Callable[[str], Any] | None = None,
                 etat_chaine: dict[str, Any] | _NonLu | None = _NON_LU) -> dict[str, Any] | None:
    """Le bloc `episode` du résumé, ou `None` (aucune fiche, ou guid écarté).

    `publies` : les guids de `deja-publies.json` (`None` : registre illisible) ; `heures_publication` : guid → instant de
    sa publication ; `db_path` : la télémétrie (défaut `telemetry.recorder.default_db_path`) ; `charger_groupes` :
    `review_render.load_groups` (défaut), rend `(source, épisodes, recos par guid)` ; `etat_chaine` : le résultat de `lire_etat`,
    quand l'appelant l'a déjà lu (`None` compris : état illisible, déjà dit) ; sans lui, il est lu ici (revue de BV-4a, dernier
    tour, constat 7 : le résumé le lisait deux fois, d'où deux avertissements identiques par envoi).
    """
    etat = lire_etat(source_id) if isinstance(etat_chaine, _NonLu) else etat_chaine
    fiches, illisibles = _fiches(source_id)
    if publies is None:
        # Revue de BV-4a, tour 1, constat 12 : sans registre, on ne sait ni quels épisodes sont publiés, ni lequel est le dernier
        # publié ; `_choisir(…, ())` les tenait tous pour non publiés, sans le dire. Le choix est ici explicite : le plus récent,
        # que le journal dit n'être pas su publié ou non, et dont `publiee` reste « inconnu ».
        log.warning("épisode : registre des publications illisible : « publiée » inconnue, et l'épisode montré est le plus récent, "
                    "publié ou non (on ne sait pas)")
        fiche = max(fiches, key=_cle, default=None)
    else:
        fiche = _choisir(fiches, publies)
    if fiche is None:
        return None
    guid = fiche["guid"]
    if _CONTROLE.search(guid) or titre(guid, 120) != guid:
        log.warning("épisode : guid écarté (caractère de contrôle, vide ou plus de 120 unités) : %r", guid[:40])
        return None
    if db_path is None:
        from telemetry.recorder import default_db_path
        db_path = default_db_path()
    mesures = _heures(db_path, source_id, guid)

    def selon(stage: str, liste: str | None) -> tuple[bool | None, str | None]:
        # Revue de BV-4a, dernier tour, constat 2 : « à venir » (False) seulement si TOUTES les sources qui pourraient prouver l'étape
        # ont été lues (les mesures ; l'état de la chaîne, quand l'étape y a une liste) ; une seule illisible et sans preuve : inconnu.
        heure = instant((mesures or {}).get(stage))
        dans_etat = liste is not None and isinstance((etat or {}).get(liste), list) and guid in etat[liste]  # type: ignore[index]
        if heure is not None or dans_etat:
            return True, heure
        return (None if mesures is None or (liste is not None and etat is None) else False), None

    transcrite = selon("transcribe", None)  # l'état n'a pas de liste des transcriptions : la fiche (ci-dessous) et les mesures seules
    faits = {
        "detectee": (True, instant((mesures or {}).get("fetch"))),
        "transcrite": (True, transcrite[1]) if fiche.get("transcriptStatus") in _TRANSCRIT else transcrite,
        "extraite": selon("extract", "extracted"),
        "finalisee": selon("finalize", "finalized"),
        "relue": (_relue(source_id, guid, charger_groupes), None),
        "publiee": (None if publies is None else guid in publies,
                    instant((heures_publication or {}).get(guid)) if publies is not None and guid in publies else None),
    }
    etapes = [{"cle": cle, "libelle": libelle,
               "etat": "inconnu" if faits[cle][0] is None else "fait" if faits[cle][0] else "a_venir",
               "heure": faits[cle][1]} for cle, libelle in _ETAPES]
    return {"guid": guid, "titre": titre(fiche.get("title"), 200), "date": instant(fiche.get("date")),
            "etatLu": etat is not None, "fichesIllisibles": illisibles,
            "attenteBandeaux": _attente(source_id, fiche, etat), "etapes": etapes, "enEchec": _en_echec(etat, guid)}
