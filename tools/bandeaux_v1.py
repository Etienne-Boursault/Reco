"""bandeaux_v1.py — les bandeaux de l'écran dans la chaîne de la V1 : l'interrupteur, la sonde et le suivi.

Demande d'Étienne du 1/12/2026 (« Tu peux ajouter la lecture des bandeaux à la v1 aussi ? », décision « BV1 B » du
1/12/2026 : tout le chantier, comme dans la V2), consigne : « j'ai toujours
vu les bandeaux comme un complément pas comme un remplacement ». Dans la V1, fusionner met en service (le passage tire
`main`) : tout ce qui touche l'utilisateur passe donc par `RECO_BANDEAUX=1`, lu comme `RECO_SORTIES_ANNONCEES`
(seule la valeur « 1 » compte). Interrupteur coupé, la chaîne se comporte comme avant : la sonde répond 3, l'étape ne
lit rien.

Plus rien n'attend les bandeaux (« R1 A », 1/12/2026 : l'extraction de l'audio ne dépend plus de la lecture de l'écran).
La lecture choisit elle-même ses épisodes : ceux qui sont **suivis**, c'est-à-dire détectés (`yt-…` avec leur vidéo), pas
finalisés, et soit pas extraits, soit inscrits au rapprochement (`rapprochement_bandeaux.inscrit`). Détectés, pas
transcrits : demande d'Étienne du 4/12/2026, lire les bandeaux en parallèle de la transcription ; `tick.sh` lance la
lecture détachée dès la détection. La copie exige `transcriptSource: youtube`, que seule la transcription écrit : un
épisode qui n'en a pas encore lui est passé avec, car la transcription prend la vidéo dès qu'elle existe
(`transcribe._resolve_audio`) ; la fiche n'est pas modifiée. Un épisode extrait puis inscrit
se lit donc comme un épisode pas encore extrait. La copie `lire_bandeaux` filtre sur `state["extracted"]` et rappelle
`a_lire` elle-même : on lui passe les épisodes déjà filtrés et `{**state, "extracted": []}`, sans modifier la copie.
Une panne avant Python (Docker refusé, image absente) n'écrit rien dans le fichier : l'épisode reste à lire au passage
suivant, et le tableau de bord le dit.
"""
from __future__ import annotations

import os
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import common
import lire_bandeaux
from common import log

VARIABLE = "RECO_BANDEAUX"
#: Le code de la sonde `a-lire-bandeaux` quand il n'y a rien à lire (0 : un épisode à lire). Ni 1, que `docker compose run`
#: rend quand le démon ne répond pas, ni 2, celui d'une panne de la sonde : tout autre code est un échec.
RIEN_A_LIRE = 3
ETAT_INCONNU = "état de la chaîne illisible ou absent : suivi inconnu"
PANNE = 2  # le code d'une sonde en panne : l'état de la chaîne ou la source est illisible
#: Les sondes à trois codes (0 : du travail ; 3 : rien ; 2 : la sonde est en panne), `sonder` les rend.
SONDES = ("a-lire-bandeaux", "a-rapprocher")


def actif(env: Mapping[str, str] = os.environ) -> bool:
    return env.get(VARIABLE) == "1"


def transcrit(source_id: str, episode: dict[str, Any]) -> bool:
    """Un épisode `yt-…` dont la transcription est faite et le fichier là : le point de départ de l'extraction."""
    guid = str(episode.get("guid", ""))
    # `fetch_youtube_episodes.GUID_PREFIX`, non importé : la page de relecture n'a pas à charger le téléchargement.
    return (guid.startswith("yt-") and episode.get("transcriptStatus") in {"auto", "validated"}
            and common.transcript_path_for(source_id, guid).exists())


def detecte(episode: dict[str, Any]) -> bool:
    """Un épisode `yt-…` avec sa vidéo, transcrit ou non : le point de départ de la lecture."""
    return str(episode.get("guid", "")).startswith("yt-") and bool(episode.get("youtubeUrl"))


def _source_supposee(episode: dict[str, Any]) -> dict[str, Any]:
    """L'épisode tel que la copie l'attend : `transcriptSource` à `youtube` tant que la transcription ne l'a pas écrit."""
    return episode if episode.get("transcriptSource") else {**episode, "transcriptSource": "youtube"}


def a_inscrire(episode: dict[str, Any], env: Mapping[str, str] = os.environ) -> bool:
    """L'extraction inscrit-elle l'épisode au rapprochement ? Interrupteur mis, et transcription faite depuis YouTube :
    les bandeaux, lus dès la détection, sont minutés sur la vidéo, et une transcription Acast ne s'y rapproche jamais
    (aucun décalage entre les deux ; constat de la revue de la PR #280, 6/12/2026)."""
    return actif(env) and episode.get("transcriptSource") == "youtube"


def suivi(source_id: str, episode: dict[str, Any], state: dict[str, Any]) -> bool:
    """Un épisode que la chaîne lit encore : détecté, pas finalisé, et soit pas extrait, soit inscrit au rapprochement."""
    from rapprochement_bandeaux import inscrit
    guid = episode["guid"]
    return (detecte(episode) and guid not in state.get("finalized", [])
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
    if (not actif(env) or not episode or not detecte(episode)
            or lire_bandeaux._en_attente(*lire_bandeaux._etat(source_id, episode["guid"])) is None):
        return None
    if state is None:
        return "inconnu"
    return _cause(source_id, episode["guid"]) if suivi(source_id, episode, state) else None


def lecture_abandonnee(source_id: str, guid: str, ep: dict[str, Any], state: dict[str, Any] | None) -> str | None:
    """Pourquoi la lecture n'aura plus lieu, ou `None` : un épisode transcrit depuis YouTube dont le fichier est
    abîmé ou « à reprendre » (une tentative a laissé sa trace), et que la chaîne ne suit plus (finalisé, ou extrait sans
    être inscrit) : la relecture le dit au lieu de promettre une reprise. État de la chaîne illisible ou absent (`None`) :
    on ne sait pas si l'épisode est suivi, et la raison le dit au lieu de promettre une reprise. Fichier absent :
    rien, comme la copie de la V2 (aucune tentative : un épisode d'avant la mise en service n'est pas une panne). Appelée interrupteur mis seulement (la page le teste avant)."""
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
    """La sonde `a-lire-bandeaux` : rien interrupteur coupé ; avec `guid`, la mesure passe outre l'interrupteur et le suivi.

    Les épisodes suivis sont filtrés ici ; la copie reçoit `{**state, "extracted": []}`, sinon elle écarterait un
    épisode extrait et inscrit. Ceux sans échec d'abord, puis les moins essayés : l'ordre de la copie."""
    if not guid and not actif(env):
        return []
    voulus = episodes if guid else [(p, e) for p, e in episodes if suivi(source_id, e, state)]
    return lire_bandeaux.a_lire(source_id, [(p, _source_supposee(e)) for p, e in voulus], {**state, "extracted": []}, guid)


def lire(source_id: str, state: dict[str, Any], episodes: list[tuple[Path, dict[str, Any]]], *,
         une: bool = False, guid: str | None = None, env: Mapping[str, str] = os.environ) -> int:
    """L'étape `lire-bandeaux` : inerte interrupteur coupé, sauf avec `--guid` (la mesure d'une lecture)."""
    if not guid and not actif(env):
        log.info("étape inactive (%s absent)", VARIABLE)
        return 0
    voulus = [(p, _source_supposee(e)) for p, e in episodes] if guid else a_lire(source_id, episodes, state, env=env)
    return lire_bandeaux.lire(source_id, {**state, "extracted": []}, voulus, une=une, guid=guid)


def sonder(etape: str, source_id: str, charger_etat: Callable[[str], dict[str, Any]],
           episodes: Callable[[str], list[tuple[Path, dict[str, Any]]]]) -> int:
    """`a-lire-bandeaux` et `a-rapprocher` : 0 s'il y a du travail, 3 sinon, 2 en panne (dite au journal, jamais levée : une
    exception rendrait 1, le code de Docker quand le démon ne répond pas). Interrupteur coupé : rien n'est lu."""
    try:
        etat = charger_etat(source_id)
        if etape == "a-rapprocher":
            from rapprochement_bandeaux import sonde
            return sonde(source_id, etat, episodes(source_id) if actif() else [])
        a_lire_ = a_lire(source_id, episodes(source_id), etat) if actif() else []
        log.info("%d épisode(s) à lire (bandeaux).", len(a_lire_))
        return 0 if a_lire_ else RIEN_A_LIRE
    except Exception as exc:  # noqa: BLE001
        log.error("Sonde %s en panne pour %s : %s: %s", etape, source_id, type(exc).__name__, exc)
        return PANNE
