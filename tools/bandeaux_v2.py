"""bandeaux_v2.py — les bandeaux de l'écran dans la chaîne de la V2 : l'interrupteur, le suivi et les sondes.

Jumeau de `bandeaux_v1.py` de la V1 (PR-BANDEAUX-JUMELLE, « R1 A » du 1/12/2026 : mêmes noms, mêmes états), sans la
fonction `sonder` : la V2 a `sonde_chaine`, qui rend 0 (travail), 1 (rien) ou 2 (panne) à partir de la liste que lui
donne `a_lire`. Consigne d'Étienne : « j'ai toujours vu les bandeaux comme un complément pas comme un remplacement ».

Tout ce qui touche l'utilisateur passe par `RECO_BANDEAUX=1` (R-15 : lu dans `os.environ`, comme la V1 ; en service,
`env_file` le donne aux services `etape` et `review`, et il n'est pas lu dans `tools/.env`, `04` § 6). Seule la valeur
« 1 » compte. Coupé, la chaîne se comporte comme avant : la sonde de la lecture rend une liste vide, l'étape ne lit rien.

Plus rien n'attend les bandeaux : la lecture choisit elle-même ses épisodes, ceux qui sont **suivis** (transcrits,
`yt-…`, pas finalisés, et soit pas extraits, soit inscrits au rapprochement : `rapprochement_bandeaux.inscrit`). La copie
`lire_bandeaux` filtre sur `state["extracted"]` et rappelle `a_lire` elle-même : on lui passe les épisodes déjà filtrés et
`{**state, "extracted": []}`, sans modifier la copie. Une panne avant Python (Docker refusé, image absente) n'écrit rien
dans le fichier : l'épisode reste à lire au passage suivant.

L'inscription (`inscrire`, B2b) est faite par `extraire` avant l'appel du modèle, sous `RECO_BANDEAUX=1` seulement (R-9).
Un ancien épisode extrait sans inscription n'est donc plus lu (comme dans la V1) : la lecture « de l'arriéré » de la revue de
JUMELLE-A (T2-1), faute d'inscription, est retirée avec `bandeaux_suivis.py`.
"""
from __future__ import annotations

import os
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import common
import lire_bandeaux
from common import log

VARIABLE = "RECO_BANDEAUX"
ETAT_INCONNU = "état de la chaîne illisible ou absent : suivi inconnu"


def actif(env: Mapping[str, str] = os.environ) -> bool:
    return env.get(VARIABLE) == "1"


def transcrit(source_id: str, episode: dict[str, Any]) -> bool:
    """Un épisode `yt-…` dont la transcription est faite et le fichier là : le point de départ de la lecture."""
    guid = str(episode.get("guid", ""))
    # `fetch_youtube_episodes.GUID_PREFIX`, non importé : la page de relecture n'a pas à charger le téléchargement.
    return (guid.startswith("yt-") and episode.get("transcriptStatus") in {"auto", "validated"}
            and common.transcript_path_for(source_id, guid).exists())


def suivi(source_id: str, episode: dict[str, Any], state: dict[str, Any]) -> bool:
    """Un épisode que la chaîne lit encore : transcrit, pas finalisé, et soit pas extrait, soit inscrit au rapprochement."""
    from rapprochement_bandeaux import inscrit
    guid = episode["guid"]
    return (transcrit(source_id, episode) and guid not in state.get("finalized", [])
            and (guid not in state.get("extracted", []) or inscrit(source_id, guid)))


def _cause(source_id: str, guid: str) -> str:
    """Pourquoi la lecture reste à faire : fichier absent, à reprendre (avec ses essais) ou abîmé (illisible, hors forme)."""
    donnees, raison = lire_bandeaux._etat(source_id, guid)
    return raison or (f"à reprendre après {donnees['essais']} essai{'s' * (donnees['essais'] > 1)}" if donnees else "fichier absent")


def attente(source_id: str, episode: dict[str, Any] | None, state: dict[str, Any] | None, *,
            env: Mapping[str, str] = os.environ) -> str | None:
    """La cause si la lecture des bandeaux d'un épisode suivi reste à faire, sinon `None` ; `"inconnu"` quand l'état de la
    chaîne est illisible (`None` : on ne sait pas si l'épisode est suivi).

    Pour le tableau de bord, qui l'appelle à chaque affichage : rien n'est écrit ni journalisé, et aucune horloge."""
    if (not actif(env) or not episode or not transcrit(source_id, episode)
            or lire_bandeaux._en_attente(*lire_bandeaux._etat(source_id, episode["guid"])) is None):
        return None
    if state is None:
        return "inconnu"
    return _cause(source_id, episode["guid"]) if suivi(source_id, episode, state) else None


def lecture_abandonnee(source_id: str, guid: str, ep: dict[str, Any], state: dict[str, Any] | None) -> str | None:
    """Pourquoi la lecture n'aura plus lieu, ou `None` : un épisode transcrit depuis YouTube dont le fichier est abîmé
    ou « à reprendre » (une tentative a laissé sa trace), et que la chaîne ne suit plus (finalisé, ou extrait sans être
    inscrit) : la relecture le dit au lieu de promettre une reprise. État de la chaîne illisible ou absent (`None`) : on
    ne sait pas si l'épisode est suivi, et la raison le dit. Fichier absent : rien (aucune tentative : un épisode d'avant la
    mise en service n'est pas une panne). Appelée interrupteur mis seulement (la page le teste avant)."""
    if ep.get("transcriptSource") != "youtube":
        return None
    donnees, raison = lire_bandeaux._etat(source_id, guid)
    if not (donnees or raison) or lire_bandeaux._en_attente(donnees, raison) is None:
        return None
    if state is None:
        return ETAT_INCONNU
    return None if suivi(source_id, {**ep, "guid": guid}, state) else raison or donnees["raison"]


def a_lire(source_id: str, episodes: list[tuple[Path, dict[str, Any]]], state: dict[str, Any],
           guid: str | None = None, env: Mapping[str, str] = os.environ) -> list[tuple[Path, dict[str, Any]]]:
    """La sonde `a-lire-bandeaux` (la liste que `sonde_chaine` compte) : rien interrupteur coupé ; avec `guid`, la mesure
    passe outre l'interrupteur et le suivi. Ceux sans échec d'abord, puis les moins essayés : l'ordre de la copie."""
    if not guid and not actif(env):
        return []
    voulus = episodes if guid else [(p, e) for p, e in episodes if suivi(source_id, e, state)]
    return lire_bandeaux.a_lire(source_id, voulus, {**state, "extracted": []}, guid)


def lire(source_id: str, state: dict[str, Any], episodes: list[tuple[Path, dict[str, Any]]], *,
         une: bool = False, guid: str | None = None, env: Mapping[str, str] = os.environ) -> int:
    """L'étape `lire-bandeaux` : inerte interrupteur coupé, sauf avec `--guid` (la mesure d'une lecture)."""
    if not guid and not actif(env):
        log.info("étape inactive (%s absent)", VARIABLE)
        return 0
    voulus = episodes if guid else a_lire(source_id, episodes, state, env=env)
    return lire_bandeaux.lire(source_id, {**state, "extracted": []}, voulus, une=une, guid=guid)


def a_rapprocher(source_id: str, episodes: list[tuple[Path, dict[str, Any]]], state: dict[str, Any], *,
                 env: Mapping[str, str] = os.environ, maintenant: datetime | None = None) -> list[tuple[Path, dict[str, Any]]]:
    """La sonde `a-rapprocher` (la liste que `sonde_chaine` compte : 0 travail, 1 rien, 2 panne) : les épisodes qui ont un
    appel ou une écriture à faire, plus un épisode « inconnu » dont le message n'est pas déjà dans `lastErrors` (l'étape le
    dit une fois, puis la sonde se tait : plan § 4, R-2, R-10). Interrupteur coupé : rien, sans rien lire. Une fiche de la
    source illisible (`ValueError` de `juger`) n'est pas rattrapée : `sonde_chaine` rend 2 et la raison est au journal. Elle
    lit sans verrou et n'écrit rien. Même `juger` que l'étape (F2)."""
    from rapprochement_bandeaux import juger
    if not actif(env):
        return []
    maintenant = maintenant or datetime.now(UTC)
    dues = []
    for chemin, episode in episodes:
        j = juger(source_id, episode, state, maintenant)
        if j.statut == "inconnu":
            cle, message = inconnu(episode, j.cause)
            if state.get("lastErrors", {}).get(cle) != message:
                dues.append((chemin, episode))
        elif j.statut == "travail":
            dues.append((chemin, episode))
    return dues


def inscrire(source_id: str, episode: dict[str, Any], state: dict[str, Any], notify: Callable[[str], None], *,
             env: Mapping[str, str] = os.environ) -> bool:
    """L'inscription de l'épisode au rapprochement, que `extraire` fait **avant** l'appel payant (sinon l'épisode extrait ne
    serait jamais rapproché) : seulement `RECO_BANDEAUX=1` (R-9), une marque existante n'est jamais touchée. Faux si
    l'écriture est refusée : l'erreur est dite une fois et l'extraction ne part pas (l'épisode sera repris au passage suivant)."""
    if not actif(env):
        return True
    from rapprochement_bandeaux import inscrire as inscrire_marque
    from traiter_nouveaux_episodes import _report_once, _title
    try:
        inscrire_marque(source_id, episode["guid"])
    except OSError as exc:
        _report_once(state, f"extraction:{episode['guid']}",
                     f"⚠️ Extraction impossible pour « {_title(episode)} » : inscription au rapprochement refusée ({exc})", notify)
        return False
    return True


def inconnu(episode: dict[str, Any], cause: str) -> tuple[str, str]:
    """La clé de `lastErrors` et le message d'un épisode « inconnu » du rapprochement (R-10, F2) : l'étape les passe à
    `_report_once`, la sonde compare le message à `lastErrors` pour ne pas se relancer sur ce qui est déjà dit."""
    guid = episode["guid"]
    return f"rapprochement:{guid}", f"⚠️ Rapprochement des bandeaux impossible pour « {episode.get('title') or guid} » : {cause}"
