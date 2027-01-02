"""
transcribe.py — Étape 2 du pipeline « Reco ».

Pour un épisode donné (identifié par son guid, ou tous les épisodes d'une
source) :
  1. télécharge l'audio depuis `audioUrl` (requests), ou via yt-dlp s'il n'y a
     qu'une `youtubeUrl` ;
  2. transcrit l'audio en local avec faster-whisper (CPU par défaut), puis
     réécoute les passages que la transcription longue a sautés
     (combler_trous.py) ;
  3. écrit la transcription dans
     `tools/output/transcripts/<sourceId>/<guid>.txt` avec timestamps ;
  4. met à jour `transcriptStatus="auto"` dans le JSON de l'épisode.

Cache : si la transcription existe déjà (et que --force n'est pas passé), on ne
retranscrit pas. L'audio téléchargé est gardé dans `tools/output/audio/` et
réutilisé.

Dépendances lourdes (faster-whisper, yt-dlp) importées paresseusement pour que
`--help` et les autres scripts ne les exigent pas.

Usage :
    python transcribe.py --source un-bon-moment --guid <GUID>
    python transcribe.py --source un-bon-moment --all [--limit N]
    python transcribe.py --source un-bon-moment --guid <GUID> --model small --force
"""

from __future__ import annotations

import argparse
import contextlib
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

import common
import telemetry
import transcription_mesures as _mesures
from combler_trous import Bilan
from combler_trous import combler as combler_trous
from common import (
    AUDIO_DIR,
    find_episode_by_guid,
    format_timestamp,
    list_episode_files,
    log,
    read_json,
    slugify,
    transcript_path_for,
    write_json_if_changed,
)

# Modèle Whisper par défaut.
#
# `small` tenait ici au nom d'un « compromis qualité/vitesse ». Le corpus dit
# autre chose : sur les 110 épisodes transcrits, 110 le sont en `large-v3`
# (98) ou `large-v3-turbo` (12). Aucun n'a gardé ce défaut — il était donc
# faux, et il envoyait dans le mur quiconque le suivait.
#
# En dessous de `large`, sur du français conversationnel à voix qui se
# chevauchent, les noms propres deviennent inexploitables. Or ce sont eux
# qu'on cherche : un titre d'œuvre, un nom d'auteur. Une recommandation dont
# le titre est mal transcrit est perdue, et rien en aval ne la rattrape —
# l'extraction LLM ne peut pas deviner ce que la transcription n'a pas entendu.
#
# Re-transcrire coûte plus cher que transcrire bien une fois : il faut aussi
# re-extraire, puis re-relire à la main.
DEFAULT_MODEL = "large-v3"
# Taille de chunk de téléchargement (octets).
_CHUNK = 1 << 16
# Acast (et d'autres CDN) renvoient 403 sans User-Agent de navigateur.
_HTTP_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
}


# Alias historique : délègue à common.format_timestamp.
_format_timestamp = format_timestamp


def _make_http_session() -> requests.Session:
    """Session HTTP avec retry exponentiel (3 essais) sur erreurs transitoires."""
    session = requests.Session()
    retry = Retry(
        total=3, backoff_factor=1.0,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset(("GET", "HEAD")),
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("http://", adapter)
    session.mount("https://", adapter)
    return session


def _download_http(url: str, dest: Path) -> Path:
    """Télécharge un fichier audio HTTP(S) en streaming, avec retries. Renvoie le chemin."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        log.info("Audio déjà téléchargé : %s", dest.name)
        telemetry.current_stage().measure("audio_cache_hit", True, "bool")
        return dest
    log.info("Téléchargement de l'audio : %s", url)
    debut = time.perf_counter_ns()
    session = _make_http_session()
    with session.get(url, stream=True, timeout=60, headers=_HTTP_HEADERS) as resp:
        resp.raise_for_status()
        tmp = dest.with_suffix(dest.suffix + ".part")
        with tmp.open("wb") as fh:
            for chunk in resp.iter_content(chunk_size=_CHUNK):
                if chunk:
                    fh.write(chunk)
        tmp.replace(dest)
    log.info("Audio enregistré : %s (%d octets)", dest.name, dest.stat().st_size)
    _mesures.telechargement(dest, debut)
    return dest


def _download_youtube(url: str, dest_base: Path) -> Path:
    """
    Télécharge la piste audio d'une vidéo YouTube via yt-dlp (import paresseux).
    Renvoie le chemin du fichier audio extrait (m4a/mp3).

    Un mp3 déjà là est réutilisé : yt-dlp, lui, retéléchargerait tout, car la
    conversion en mp3 efface la piste d'origine qu'il saurait reconnaître. Or la
    chaîne de venus écoute chaque épisode deux fois — transcription, puis
    réécoute des citations — et retéléchargeait 62 Mo (vu le 2026-09-18).
    """
    mp3 = dest_base.with_suffix(".mp3")
    # yt-dlp n'efface la piste d'origine qu'une fois la conversion finie : s'il
    # en reste une à côté du mp3 (ou un `.part`), il a été coupé en route et le
    # mp3 est peut-être tronqué — on retélécharge.
    if (mp3.exists() and mp3.stat().st_size > 0
            and sorted(dest_base.parent.glob(dest_base.stem + ".*")) == [mp3]):
        log.info("Audio déjà téléchargé : %s", mp3.name)
        telemetry.current_stage().measure("audio_cache_hit", True, "bool")
        return mp3
    try:
        import yt_dlp  # type: ignore
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "yt-dlp n'est pas installé. Ajoute-le (pip install yt-dlp) pour "
            "transcrire depuis YouTube."
        ) from exc

    dest_base.parent.mkdir(parents=True, exist_ok=True)
    outtmpl = str(dest_base.with_suffix("")) + ".%(ext)s"
    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": outtmpl,
        "quiet": True,
        "no_warnings": True,
        # `quiet` ne coupe pas la barre de progression depuis l'API Python (seule
        # la ligne de commande en déduit `noprogress`) : sans ceci, chaque
        # téléchargement écrit des centaines de lignes dans le journal de venus.
        "noprogress": True,
        # ffmpeg est installé : on extrait directement en mp3.
        "postprocessors": [
            {"key": "FFmpegExtractAudio", "preferredcodec": "mp3"}
        ],
    }
    log.info("Téléchargement YouTube (audio) : %s", url)
    debut = time.perf_counter_ns()
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        ydl.download([url])
    if mp3.exists():
        _mesures.telechargement(mp3, debut)
        return mp3
    # Repli : prend le premier fichier produit avec ce préfixe.
    candidates = sorted(dest_base.parent.glob(dest_base.stem + ".*"))
    if not candidates:
        raise RuntimeError("yt-dlp n'a produit aucun fichier audio.")
    _mesures.telechargement(candidates[0], debut)
    return candidates[0]


def _resolve_audio(source_id: str, episode: dict[str, Any],
                   prefer_acast: bool = False) -> tuple[Path, str]:
    """
    Obtient un fichier audio local pour l'épisode + source utilisée.

    **YouTube par défaut** (timecodes alignés sur la vidéo → offset nul côté
    review_server). Acast = repli si YT absent ou si `prefer_acast=True`.

    Retourne `(path, "youtube" | "acast")` pour permettre à l'appelant de
    stocker `transcriptSource` dans l'épisode JSON.
    """
    guid = episode["guid"]
    audio_url = episode.get("audioUrl")
    youtube_url = episode.get("youtubeUrl")
    base = AUDIO_DIR / source_id / slugify(guid)

    if prefer_acast and audio_url:
        suffix = Path(audio_url.split("?")[0]).suffix or ".mp3"
        return _download_http(audio_url, base.with_suffix(suffix)), "acast"
    if youtube_url:
        return _download_youtube(youtube_url, base.with_name(base.name + "-yt")), "youtube"
    if audio_url:
        suffix = Path(audio_url.split("?")[0]).suffix or ".mp3"
        return _download_http(audio_url, base.with_suffix(suffix)), "acast"
    raise ValueError(
        f"L'épisode {guid} n'a ni youtubeUrl ni audioUrl : impossible de transcrire."
    )


def fichiers_audio(source_id: str, guid: str) -> list[Path]:
    """Le son de l'épisode : `<slug>.<ext>` (Acast) ou `<slug>-yt.<ext>` (YouTube), d'où le motif `<slug>*`. Seule règle
    des noms du son (PR-VOIX, C1, 15/12/2026, remarque 16 : l'effacement après la réécoute, l'étape `voix` et l'apprentissage
    des références la partagent, au lieu de la recopier)."""
    return sorted((common.AUDIO_DIR / source_id).glob(f"{slugify(guid)}*"))


def effacer_audio(fichiers: list[Path]) -> list[Path]:
    """Efface ces fichiers de son et rend ceux qui restent (une erreur d'effacement ne lève pas : l'appelant journalise, F4)."""
    for fichier in fichiers:
        with contextlib.suppress(OSError):
            fichier.unlink()
    return [f for f in fichiers if f.exists()]


def retirer_audio(source_id: str, guid: str) -> list[Path]:
    """Retire le son d'un épisode une fois son dernier usage fait ; rend ce qui reste.

    Il sert à la transcription, puis à la réécoute des citations qui suit l'extraction (le retirer dès la transcription
    obligeait à retélécharger 62 Mo), puis, interrupteur `RECO_VOIX` mis, à l'étape `voix`. Au-delà, il se retélécharge :
    inutile de garder ~70 Mo par épisode (ni de les sauvegarder)."""
    return effacer_audio(fichiers_audio(source_id, guid))


def _transcribe_audio(audio_path: Path, model_name: str, language: str | None,
                      amorce: str | None = None) -> tuple[str, Bilan]:
    """
    Transcrit un fichier audio avec faster-whisper. Renvoie le texte annoté de
    timestamps, un segment par ligne « [HH:MM:SS] texte », et le bilan du
    comblement des trous — dont les fenêtres laissées telles quelles, que
    l'appelant signale à l'éditeur.

    `amorce` est une phrase ponctuée, passée en `hotwords` : faster-whisper la
    redonne au modèle À CHAQUE fenêtre de 30 s. Mesuré sur un épisode entier le
    2026-09-17 : sans elle, la ponctuation s'éteint en cours de route (3,4
    virgules pour 1000 caractères, et 0 sur les vingt dernières minutes) ; avec
    elle, elle tient du début à la fin (19 à 29 par tranche de 10 min, contre
    11 à 32 pour la transcription de référence du Mac). Une amorce donnée
    seulement au démarrage (`initial_prompt`) s'épuise après ~50 minutes.
    """
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "faster-whisper n'est pas installé. Installe les dépendances "
            "(pip install -r requirements.txt)."
        ) from exc

    log.info("Chargement du modèle Whisper « %s » (CPU, int8)…", model_name)
    etape = telemetry.current_stage()
    debut = time.perf_counter_ns()
    # compute_type=int8 : rapide et léger en RAM sur CPU.
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    etape.measure("model_load_ms", _mesures.ms_depuis(debut), "ms")

    log.info("Transcription en cours (cela peut être long)…")
    debut = time.perf_counter_ns()
    segments, info = model.transcribe(
        str(audio_path),
        hotwords=amorce or None,
        language=language,           # None = détection automatique.
        vad_filter=True,             # Coupe les silences -> plus rapide/propre.
        beam_size=5,
    )
    log.info("Langue détectée : %s (p=%.2f)", info.language, info.language_probability)
    # Les segments sont un générateur : la transcription a lieu ICI.
    entrees = [(seg.start, seg.text.strip()) for seg in segments]
    _mesures.transcription(etape, info, debut)

    # La transcription longue perd parfois un passage parlé sans le signaler
    # (cf. combler_trous) : on réécoute les fenêtres suspectes avec le modèle
    # déjà chargé, sans filtre de silence (mesuré sans, le 2026-09-21).
    def reecouter(clip: list[float]) -> list[tuple[float, str]]:
        rendus, _info = model.transcribe(
            str(audio_path),
            hotwords=amorce or None,
            language=language or info.language,
            vad_filter=False,
            beam_size=5,
            clip_timestamps=clip,
        )
        return [(seg.start, seg.text) for seg in rendus]

    debut = time.perf_counter_ns()
    entrees, bilan = combler_trous(entrees, reecouter)
    _mesures.comblement(etape, bilan, debut)
    lignes = "\n".join(f"[{_format_timestamp(debut)}] {texte}" for debut, texte in entrees)
    return lignes + "\n", bilan


def transcribe_episode(source_id: str, episode_path: Path, model_name: str,
                       language: str | None, force: bool,
                       prefer_acast: bool = False,
                       amorce: str | None = None,
                       signaler: Callable[[Bilan], None] | None = None) -> bool:
    """
    Transcrit un épisode (fichier JSON donné). Renvoie True si une transcription
    a été produite (ou si le statut a été mis à jour), False si rien à faire.

    `signaler` reçoit le bilan du comblement quand une transcription a réellement
    eu lieu. C'est par là que l'éditeur apprend où la machine a renoncé. Un rappel
    plutôt qu'une valeur de retour : les appelants attendent un booléen d'ici, et
    le cache en rend un sans rien transcrire.
    """
    episode = read_json(episode_path)
    config = _mesures.configuration(model_name, language, amorce, prefer_acast)
    with telemetry.stage("transcribe", source_id=source_id, command="transcribe",
                         episode_guid=episode["guid"], season=_mesures.saison(episode),
                         config=config) as etape:
        etape.set(model=model_name, provider="local")
        return _transcribe_episode(source_id, episode_path, episode, model_name, language,
                                   force, prefer_acast, amorce, signaler, etape)


def _transcribe_episode(source_id: str, episode_path: Path, episode: dict[str, Any],
                        model_name: str, language: str | None, force: bool,
                        prefer_acast: bool, amorce: str | None,
                        signaler: Callable[[Bilan], None] | None,
                        etape: telemetry.StageHandle) -> bool:
    guid = episode["guid"]
    transcript_path = transcript_path_for(source_id, guid)

    # Cache : transcription déjà présente. Ce n'est pas une transcription :
    # aucune durée de calcul, aucun coût.
    if transcript_path.exists() and not force:
        etape.skip("cache_hit")
        log.info("Transcription déjà présente pour %s — ignorée (cache).", guid)
        # On s'assure tout de même que le statut reflète la réalité.
        if episode.get("transcriptStatus") == "none":
            episode["transcriptStatus"] = "auto"
            write_json_if_changed(episode_path, episode)
        return False

    audio_path, source_used = _resolve_audio(source_id, episode, prefer_acast)
    _mesures.media(etape, episode, audio_path, source_used)
    text, bilan = _transcribe_audio(audio_path, model_name, language, amorce)
    etape.set(transcript_id_or_hash=_mesures.empreinte_texte(text))
    if signaler is not None:
        signaler(bilan)

    transcript_path.parent.mkdir(parents=True, exist_ok=True)
    transcript_path.write_text(text, encoding="utf-8")
    log.info("Transcription écrite (%s) : %s", source_used, transcript_path)

    # Met à jour le statut sans régresser un éventuel « validated ».
    # On enregistre AUSSI modèle + source utilisés (traçabilité — permet
    # d'évaluer la qualité a posteriori et de calculer le bon offset YT).
    if episode.get("transcriptStatus") != "validated":
        episode["transcriptStatus"] = "auto"
    episode["transcriptModel"] = model_name
    episode["transcriptSource"] = source_used
    write_json_if_changed(episode_path, episode)
    return True


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Télécharge et transcrit l'audio des épisodes (faster-whisper)."
    )
    parser.add_argument("--source", required=True, help="Identifiant de la source.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--guid", help="Guid de l'épisode à transcrire.")
    group.add_argument("--all", action="store_true",
                       help="Transcrit tous les épisodes de la source.")
    group.add_argument("--guids-file", dest="guids_file",
                       help="Fichier (un guid par ligne) listant les épisodes à transcrire.")
    parser.add_argument("--limit", type=int, default=None,
                        help="Avec --all : limite le nombre d'épisodes.")
    parser.add_argument("--model", default=DEFAULT_MODEL,
                        help=f"Modèle Whisper (défaut: {DEFAULT_MODEL}). "
                             f"Ex: tiny, base, small, medium, large-v3.")
    parser.add_argument("--amorce", default=None,
                        help="Phrase ponctuée redonnée au modèle à chaque fenêtre "
                             "(noms des intervenants, titre de l'épisode). Sans elle, "
                             "la ponctuation s'éteint au fil d'un long épisode.")
    parser.add_argument("--language", default="fr",
                        help="Langue (défaut: fr). Vide pour détection auto.")
    parser.add_argument("--force", action="store_true",
                        help="Retranscrit même si le cache existe.")
    # H1 (revue 2026-07-19) : ex-`--youtube` qui, passé positionnellement à
    # `prefer_acast`, faisait l'INVERSE de sa doc (il forçait Acast) — et
    # YouTube est de toute façon le défaut. Remplacé par `--acast` explicite.
    parser.add_argument("--intent", choices=sorted(telemetry.INTENTS), default=None,
                        help="Raison de l'exécution, pour les métriques (défaut : "
                             "$RECO_RUN_INTENT ou unknown). Ex. source_migration pour "
                             "retranscrire depuis une autre source.")
    parser.add_argument("--acast", action="store_true",
                        help="Force la transcription depuis l'audio Acast. Par "
                             "défaut on prend la vidéo YouTube quand elle existe "
                             "(timecodes alignés, offset nul) ; Acast n'est qu'un "
                             "repli. Utile pour un épisode sans vidéo ou à recaler.")
    args = parser.parse_args()
    with telemetry.workflow_run(args.source, trigger="cli", command="transcribe",
                                intent=args.intent,
                                config={"model": args.model, "language": args.language,
                                        "acast": args.acast, "force": args.force}):
        _main(args)


def _main(args: argparse.Namespace) -> None:
    language = args.language or None

    if args.guid:
        path = find_episode_by_guid(args.source, args.guid)
        transcribe_episode(args.source, path, args.model, language, args.force,
                            prefer_acast=args.acast, amorce=args.amorce)
        return

    # Mode --all ou --guids-file.
    paths = list_episode_files(args.source)
    if args.guids_file:
        wanted = {g.strip() for g in Path(args.guids_file).read_text(encoding="utf-8").splitlines() if g.strip()}
        paths = [p for p in paths if read_json(p).get("guid") in wanted]
    if args.limit is not None:
        paths = paths[: args.limit]
    total = len(paths)
    log.info("%d épisode(s) à transcrire (modèle %s%s).",
             total, args.model, ", audio Acast (forcé)" if args.acast else "")
    for i, path in enumerate(paths, 1):
        title = read_json(path).get("title", path.name)
        try:
            transcribe_episode(args.source, path, args.model, language, args.force,
                            prefer_acast=args.acast, amorce=args.amorce)
            log.info("[%d/%d] ✓ %s", i, total, title)
        except Exception as exc:  # noqa: BLE001 — on continue sur l'épisode suivant.
            log.error("[%d/%d] ✗ %s : %s", i, total, title, exc)


if __name__ == "__main__":
    main()
