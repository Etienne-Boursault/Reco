"""
traiter_nouveaux_episodes.py — la chaîne automatique d'un nouvel épisode.

Lancé à intervalles réguliers sur venus, en huit temps que le script d'hôte
enchaîne (cf. deploy/venus/) :

    detecter     nouvelles vidéos de la chaîne -> épisodes `yt-…`
    transcrire   épisodes `yt-…` pas encore transcrits (faster-whisper, CPU)
    a-extraire   code 0 s'il reste un épisode transcrit à extraire, 1 sinon
    extraire     extraction des recos, puis message avec le lien de validation
    a-finaliser  code 0 s'il reste un épisode entièrement relu, 1 sinon
    finaliser    liens d'écoute + œuvres et mentions, puis message du reste à faire
    a-publier    code 0 s'il reste un épisode finalisé à pousser, 1 sinon
    publier      commit + branche sur GitHub, puis message avec le lien de la PR

Pourquoi découper : l'extraction et la finalisation prennent le verrou pipeline,
que le review_server tient tant qu'il tourne (cf. review_lock.py). Le script
d'hôte n'arrête donc la page de validation que le temps de ces étapes — une à
deux minutes — et seulement quand `a-extraire` ou `a-finaliser` a répondu qu'il
y a du travail.

Seuls les épisodes `yt-…` sont concernés. Les épisodes Acast ont été traités à
la main : les ré-extraire serait facturé et écraserait des mois de relecture.

État : `tools/output/pipeline/<source>.json` — épisodes déjà extraits, finalisés,
publiés, et dernière erreur signalée par étape et par épisode, pour qu'une panne
qui dure ne produise pas un message à chaque passage.

PR-ATELIER (ATELIER-D8, 25/11/2026) : `a_transcrire` est la règle de `transcrire` et de la sonde `a-transcrire` (F2) ;
`transcrire --une` tente un seul épisode ; les codes des sondes : `sonde_chaine`.
PR-BANDEAUX (B2, 30/11/2026) : `lire-bandeaux` et `rapprocher` (et leurs sondes) ; `a_extraire` n'attend plus les bandeaux
(1/12/2026, JUMELLE-B) : `extraire` inscrit l'épisode au rapprochement, sous `RECO_BANDEAUX=1` seulement, et le reste vit
dans `bandeaux_v2` (plafond de lignes de ce fichier). `_signaler_trous` vit dans `combler_trous`.
"""

from __future__ import annotations

import argparse
import contextlib
import functools
import importlib
import os
import sys
import urllib.parse
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import bandeaux_v2
import common
import graphies
import liens_avant_relecture as _liens_avant
import liens_reunion as _reunion
import modeles_llm
import rapprochement_bandeaux
import sonde_chaine
import telemetry
import voix
from caler_citations import resume as _resume_calage
from combler_trous import signaler_trous as _signaler_trous
from common import list_episode_files, load_source, log, read_json, slugify, write_json_if_changed
from fetch_youtube_episodes import GUID_PREFIX, fetch_youtube_episodes

# Ré-exportés : la section « finalisation » vit ici, son message dans son module.
from finalisation_message import HORS_PERIMETRE, MAX_RESTES, Passe  # noqa: F401
from finalisation_message import message as _message_finalisation
from finalisation_passes import fiches_tmdb as _fiches_tmdb
from finalisation_passes import fiches_video as _fiches_video
from finalisation_passes import liens_boutique as _liens_boutique
from finalisation_passes import liens_jeux as _liens_jeux
from finalisation_passes import liens_musicaux as _liens_musicaux
from finalisation_passes import liens_plateformes as _liens_plateformes
from finalisation_passes import liens_sources as _liens_sources
from finalisation_passes import liens_wikidata as _liens_wikidata
from finalisation_passes import liens_youtube_music as _liens_youtube_music
from finalisation_passes import meme_oeuvre as _meme_oeuvre
from match_youtube import _build_suffix_regex
from nouvelle_reco import relu
from publier_episode import noter_graphies
from transcribe import retirer_audio as _remove_audio

# Mesuré sur le CPU de venus le 2026-09-17 : 4,8 × le temps réel, un épisode de
# 82 min en ~17 min. `large-v3` y tient 1,4 × : une heure par épisode.
WHISPER_MODEL = "large-v3-turbo"
DEFAULT_REVIEW_URL = "http://localhost:8000"  # sur la machine de la chaîne, RECO_REVIEW_URL (env/chaine.env) la remplace

Notify = Callable[[str], None]
PasseLiens = Callable[[str, set[str]], Any]


# ===== état ==================================================================
def state_path(source_id: str) -> Path:
    return common.OUTPUT_DIR / "pipeline" / f"{slugify(source_id)}.json"


def load_state(source_id: str) -> dict[str, Any]:
    path = state_path(source_id)
    state = read_json(path) if path.exists() else {}
    state.setdefault("extracted", [])
    state.setdefault("finalized", [])
    state.setdefault("published", [])
    state.setdefault("lastErrors", {})
    return state


def save_state(source_id: str, state: dict[str, Any]) -> None:
    path = state_path(source_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_json_if_changed(path, state)


def _report_once(state: dict[str, Any], key: str, message: str, notify: Notify) -> None:
    """Signale une erreur, sauf si c'est la même qu'au passage précédent."""
    log.error("%s", message)
    if state["lastErrors"].get(key) != message:
        notify(message)
        state["lastErrors"][key] = message


def _clear_error(state: dict[str, Any], key: str) -> None:
    state["lastErrors"].pop(key, None)


def _youtube_episodes(source_id: str) -> list[tuple[Path, dict[str, Any]]]:
    out = []
    for path in list_episode_files(source_id):
        episode = read_json(path)
        if str(episode.get("guid", "")).startswith(GUID_PREFIX):
            out.append((path, episode))
    return out


def _title(episode: dict[str, Any]) -> str:
    return episode.get("title") or episode["guid"]


def _saison(episode: dict[str, Any]) -> int | None:
    from transcription_mesures import saison
    return saison(episode)


def amorce_pour(source: dict[str, Any], episode: dict[str, Any]) -> str:
    """Phrase ponctuée redonnée au modèle à chaque fenêtre de transcription.

    Elle ne contient que ce qu'on sait avant d'écouter : les animateurs et le
    titre de la vidéo, où figure l'invité. Sans elle, la ponctuation s'éteint
    au fil de l'épisode (mesuré le 2026-09-17) ; avec elle, elle tient.
    """
    suffixe = _build_suffix_regex(tuple(source.get("youtubeTitleSuffixPatterns") or ()))
    titre = _title(episode)
    if suffixe is not None:
        titre = suffixe.sub("", titre)
    hotes = ", ".join(source.get("hosts") or []) or "ses animateurs"
    return (f"Bonjour et bienvenue dans {source.get('title', 'ce podcast')}, avec {hotes}. "
            f"Aujourd'hui : {titre.strip()}.")


# ===== étapes ================================================================
def detecter(source_id: str, notify: Notify,
             fetch: Callable[[str], Any] | None = None) -> int:
    # Résolu à l'appel : un défaut figé dans la signature rend la ligne de commande intestable (cf. fetch_youtube_episodes).
    result = (fetch or fetch_youtube_episodes)(source_id)
    titles = {ep["guid"]: _title(ep) for _, ep in _youtube_episodes(source_id)}
    for guid in result.created:
        notify(f"🎙️ Nouvel épisode détecté : {titles.get(guid, guid)}. "
               "Transcription en cours.")
    for video in result.unrecognized:
        notify(f"❓ Vidéo non reconnue sur la chaîne : « {video['title']} » "
               f"https://www.youtube.com/watch?v={video['id']}\n"
               "Si c'est un épisode, son titre n'a pas le format attendu "
               "(suffixe du podcast et « S<saison>-E<numéro> ») : rien n'a été traité.")
    return 0


def a_transcrire(source_id: str) -> list[tuple[Path, dict[str, Any]]]:
    """Les épisodes `yt-…` pas encore transcrits : la règle de `transcrire` et de la sonde `a-transcrire` (ATELIER-D8)."""
    return [(path, episode) for path, episode in _youtube_episodes(source_id)
            if episode.get("transcriptStatus", "none") == "none"]


def transcrire(source_id: str, notify: Notify, state: dict[str, Any],
               transcriber: Callable[..., Any] | None = None,
               model: str = WHISPER_MODEL, une: bool = False) -> int:
    if transcriber is None:
        from transcribe import transcribe_episode as transcriber
    source = load_source(source_id)
    for path, episode in sonde_chaine.a_tenter(a_transcrire(source_id), state, une):
        key = f"transcription:{episode['guid']}"
        try:
            transcriber(source_id, path, model, "fr", False,
                        amorce=amorce_pour(source, episode),
                        signaler=lambda bilan, ep=episode: _signaler_trous(_title(ep), bilan, notify))
        except Exception as exc:  # noqa: BLE001 — l'épisode suivant doit passer quand même.
            _report_once(state, key, f"⚠️ Transcription impossible pour « {_title(episode)} » : {exc}", notify)
        else:
            _clear_error(state, key)  # L'audio reste pour la réécoute des citations : `extraire` le retire.
    return 0


def _transcrits(source_id: str) -> list[tuple[Path, dict[str, Any]]]:
    """Les épisodes `yt-…` transcrits (état et fichier) : le point de départ de `lire-bandeaux` et de `a_extraire`."""
    return [(path, episode) for path, episode in _youtube_episodes(source_id) if bandeaux_v2.transcrit(source_id, episode)]


def a_extraire(source_id: str, state: dict[str, Any]) -> list[tuple[Path, dict[str, Any]]]:
    """Transcrits, pas encore extraits : l'extraction n'attend plus la lecture de l'écran (1/12/2026, « en parallèle »)."""
    return [(path, episode) for path, episode in _transcrits(source_id) if episode["guid"] not in state["extracted"]]


def _pipeline_lock() -> contextlib.AbstractContextManager[None]:
    from review_lock import acquire_pipeline_lock
    return acquire_pipeline_lock(force=False)


def extraire(source_id: str, notify: Notify, state: dict[str, Any], *,
             review_url: str,
             client_factory: Callable[[], Any] | None = None,
             extractor: Callable[..., int] | None = None,
             preciseur: Callable[..., Any] | None = None,
             caleur: Callable[..., Any] | None = None,
             lock: Callable[[], contextlib.AbstractContextManager[None]] = _pipeline_lock,
             model: str | None = None) -> int:
    pending = a_extraire(source_id, state)
    if not pending:
        return 0
    if client_factory is None:
        from common import make_anthropic_client as client_factory
    if extractor is None:
        from extract_recos import extract_for_episode as extractor
    if model is None:
        model = modeles_llm.modele_extraction()
    secours = modeles_llm.modele_secours()
    if preciseur is None:
        from preciser_citations import preciser_episode as preciseur
    if caleur is None:
        from caler_citations import caler_episode as caleur

    try:
        client = client_factory()
    except Exception as exc:  # noqa: BLE001
        _report_once(state, "extraction:client", f"⚠️ Extraction impossible : {exc}", notify)
        return 1
    _clear_error(state, "extraction:client")
    modeles_llm.noter_capacites(client, model)

    from review_lock import LockBusy
    try:
        with lock():
            _clear_error(state, "extraction:verrou")
            source = load_source(source_id)
            for path, episode in pending:
                _extract_one(source_id, path, episode, state, notify, client=client,
                             extractor=extractor, model=model, source=source,
                             secours=secours if secours != model else None,
                             review_url=review_url, preciseur=preciseur, caleur=caleur)
    except LockBusy as exc:
        _report_once(state, "extraction:verrou",
                     f"⚠️ Extraction repoussée, la page de validation tient le verrou : {exc}", notify)
        return 1
    return 0


def _extract_one(source_id: str, path: Path, episode: dict[str, Any],
                 state: dict[str, Any], notify: Notify, **kwargs: Any) -> None:
    guid = episode["guid"]
    key = f"extraction:{guid}"
    if not bandeaux_v2.inscrire(source_id, episode, state, notify):  # avant l'appel payant (R-9) ; refusée : pas d'appel
        return
    try:
        count = _extraire_ou_secourir(source_id, path, episode, notify, kwargs)
    except Exception as exc:  # noqa: BLE001
        _report_once(state, key,
                     f"⚠️ Extraction impossible pour « {_title(episode)} » : {exc}", notify)
        return
    _clear_error(state, key)
    state["extracted"].append(guid)

    # Réécoute ciblée : la citation publiée vient telle quelle de la
    # transcription, qui écorche les noms propres ; l'extraction, elle, vient
    # de les rétablir. Si elle échoue, l'épisode reste relisable.
    citations = 0
    mesure = functools.partial(telemetry.stage, source_id=source_id, episode_guid=guid,
                               season=_saison(episode))
    try:
        with mesure("quote_relisten"):
            citations = len(kwargs["preciseur"](source_id, guid, apply=True).precisees)
    except Exception as exc:  # noqa: BLE001
        log.warning("Citations non précisées pour %s : %s", guid, exc)
    finally:
        if not voix.actif():  # PR-VOIX : interrupteur mis, le son reste jusqu'à l'étape `voix`, qui l'efface
            _remove_audio(source_id, guid)

    # Calage sur la transcription : le minutage sur la ligne où la citation est
    # dite, les noms mal transcrits sur la graphie du titre et du créateur.
    # Chaque nom rétabli est cité dans le message : la relecture tranche.
    calage = ""
    try:
        with mesure("quote_align"):
            calage = _resume_calage(kwargs["caleur"](source_id, guid, apply=True))
    except Exception as exc:  # noqa: BLE001
        log.warning("Citations non calées pour %s : %s", guid, exc)
    graphies.garder_brouillons_episode(source_id, guid)  # R6 A (27/11/2026) : après réécoute et calage
    suite = (f" {citations} citation(s) précisée(s)." if citations else "") + (f"\n{calage}" if calage else "")
    link = f"{kwargs['review_url'].rstrip('/')}/ep?guid={urllib.parse.quote(guid, safe='')}"
    notify(f"✅ {_title(episode)} : {count} reco(s) à valider.{suite}\n{link}")


def _extraire_ou_secourir(source_id: str, path: Path, episode: dict[str, Any],
                         notify: Notify, kwargs: dict[str, Any]) -> int:
    """Extrait avec le modèle configuré ; s'il a disparu (404), avec le secours.

    Un modèle retiré arrêtait la chaîne en plein épisode. Le secours la fait
    tourner, et le message demande de choisir un remplaçant mesuré.
    """
    def extraire_avec(modele: str) -> int:
        return kwargs["extractor"](source_id, path, kwargs["client"], False,
                                   model=modele, source=kwargs["source"])

    secours = kwargs.get("secours")
    try:
        return extraire_avec(kwargs["model"])
    except Exception as exc:
        if not (secours and modeles_llm.modele_introuvable(exc)):
            raise
    modeles_llm.noter_capacites(kwargs["client"], secours)
    count = extraire_avec(secours)
    notify(f"⚠️ Modèle « {kwargs['model']} » introuvable : « {_title(episode)} » a été "
           f"extrait avec le secours « {secours} ». Choisir un remplaçant au banc "
           f"d'essai (banc_modeles.py), puis changer {modeles_llm.ENV_MODELE} dans le .env.")
    return count


# ===== veille des modèles ====================================================
def veiller_modeles(source_id: str, notify: Notify, state: dict[str, Any], *,
                    client_factory: Callable[[], Any] | None = None) -> int:
    """Une fois par semaine : modèle disparu, ou plus récent dans sa famille."""
    if client_factory is None:
        from common import make_anthropic_client as client_factory
    try:
        modeles_llm.veiller(client_factory(), state, notify, source_id=source_id,
                            modele=modeles_llm.modele_extraction(),
                            secours=modeles_llm.modele_secours())
    except Exception as exc:  # noqa: BLE001 — la chaîne continue sans veille.
        _report_once(state, "veille-modeles", f"⚠️ Veille des modèles impossible : {exc}", notify)
        return 1
    _clear_error(state, "veille-modeles")
    return 0


# ===== finalisation ==========================================================


def _recos_de(source_id: str, guid: str) -> list[dict[str, Any]]:
    from publier_episode import _episode_recos
    return _episode_recos(source_id, guid)


def a_finaliser(source_id: str, state: dict[str, Any]) -> list[tuple[Path, dict[str, Any]]]:
    """Épisodes relus de bout en bout, pas encore finalisés.

    Une seule reco encore en brouillon suffit à attendre : `publier_episode`
    refuserait l'épisode entier, et poser des liens sur une reco qui sera
    peut-être écartée serait du travail perdu.
    """
    pending = []
    for path, episode in _youtube_episodes(source_id):
        if episode["guid"] not in state["finalized"] and relu(_recos_de(source_id, episode["guid"])):
            pending.append((path, episode))
    return pending


def finaliser(source_id: str, notify: Notify, state: dict[str, Any], *,
              liens: PasseLiens | None = None, fiches: PasseLiens | None = None,
              video: PasseLiens | None = None, wikidata: PasseLiens | None = None,
              boutique: PasseLiens | None = None, plateformes: PasseLiens | None = None,
              jeux: PasseLiens | None = None, youtube_music: PasseLiens | None = None,
              oeuvre: PasseLiens | None = None, sources: PasseLiens | None = None,
              publier: Callable[..., Any] | None = None,
              lock: Callable[[], contextlib.AbstractContextManager[None]] | None = None) -> int:
    pending = a_finaliser(source_id, state)
    if not pending:
        return 0
    try:  # D13 (plan 2c-2) : la variable, puis les règles, lues une fois, avant le verrou
        regles = _liens_avant.actif()
        if regles:
            try:
                for module in ("liens_brouillon", "liens_oeuvre", "liens_journaux"):  # D13, avec ceux de la réunion
                    __import__(module)
            except Exception as exc:  # un catalogue mal formé lève KeyError, TypeError ou re.error
                raise ImportError(f"règles des liens : {exc}") from exc
    except (OSError, ValueError, ImportError) as exc:
        _report_once(state, "finalisation:environnement", f"⚠️ Finalisation impossible : {exc}", notify)
        return 1
    _clear_error(state, "finalisation:environnement")
    # Résolus à l'appel : un défaut figé dans la signature est lié à la définition, et un test qui le remplace prendrait le VRAI verrou.
    liens, oeuvre = liens or _liens_musicaux, oeuvre or _meme_oeuvre
    # Ordre imposé : TMDB pose `externalIds.tmdb` et les fournisseurs FR, dont
    # se servent les fiches puis les plateformes ; YouTube Music suit Wikidata
    # pour ne pas doubler l'Instagram que celui-ci aurait donné.
    complements = [
        ("TMDB", "fiche(s) TMDB", fiches or _fiches_tmdb),
        ("Fiches de référence", "fiche(s) de référence", video or _fiches_video),
        ("Wikidata", "lien(s) Wikidata", wikidata or _liens_wikidata),
        ("Steam", "lien(s) d'achat", boutique or _liens_boutique),
        ("Plateformes vidéo", "lien(s) de plateforme", plateformes or _liens_plateformes),
        ("Jeux par Wikidata", "lien(s) de jeu", jeux or _liens_jeux),
        ("YouTube Music", "lien(s) YouTube Music", youtube_music or _liens_youtube_music),
        ("Podcasts, YouTube, livres et spectacles", "lien(s) de podcast, YouTube, livre ou billetterie", sources or _liens_sources),
    ]
    lock = lock or _pipeline_lock
    if publier is None:
        from publier_episode import preparer as publier

    from review_lock import LockBusy
    try:
        with lock():
            _clear_error(state, "finalisation:verrou")
            for _path, episode in pending:
                with telemetry.stage("finalize", source_id=source_id,
                                     episode_guid=episode["guid"],
                                     season=_saison(episode)) as etape:
                    if not _finaliser_un(source_id, episode, state, notify, liens=liens,
                                         complements=complements, oeuvre=oeuvre,
                                         publier=publier, regles=regles):
                        etape.fail("finalisation refusée ou en panne (cf. lastErrors)")
    except LockBusy as exc:
        _report_once(state, "finalisation:verrou",
                     f"⚠️ Finalisation repoussée, la page de validation tient le verrou : {exc}",
                     notify)
        return 1
    return 0


def _finaliser_un(source_id: str, episode: dict[str, Any], state: dict[str, Any],
                  notify: Notify, *, liens: PasseLiens,
                  complements: list[tuple[str, str, PasseLiens]],
                  oeuvre: PasseLiens,
                  publier: Callable[..., Any], regles: bool = False) -> bool:
    guid = episode["guid"]
    key = f"finalisation:{guid}"
    recos = _recos_de(source_id, guid)
    ids = {r["id"] for r in recos if r.get("id")}
    try:  # le relevé de D16 est une étape de l'épisode : une panne n'arrête que lui (revue 5 de 2c-2b)
        avant = _liens_par_carte(recos) if regles else {}  # D16 : en mémoire, à chaque tentative
        # D'abord les liens déjà relus d'une même œuvre : les passes suivantes ne
        # chercheront que les plateformes encore absentes.
        aligne = _passe_sans_bloquer("Même œuvre", "lien(s) repris du corpus",
                                     oeuvre, source_id, ids, guid)
        try:
            rapport = liens(source_id, ids)
        finally:  # D16 : relevé même si une passe lève, et écrit avant `publier`
            if regles:
                _noter_ajouts_des_passes(source_id, guid, avant, state)
        plan = publier(source_id, guid, apply=True)
    except Exception as exc:  # noqa: BLE001 — l'épisode suivant doit passer quand même.
        _report_once(state, key,
                     f"⚠️ Finalisation impossible pour « {_title(episode)} » : {exc}", notify)
        return False
    if plan.refused:
        motif = ", ".join(plan.errors or plan.drafts)
        _report_once(state, key,
                     f"⚠️ Finalisation à reprendre pour « {_title(episode)} » : {motif}",
                     notify)
        return False
    # Les passes complémentaires en dernier, jamais bloquantes : clé absente, 401 ou panne réseau ne privent pas l'épisode de
    # ses œuvres et de ses mentions, déjà écrites ci-dessus. L'épisode reste finalisé, le message le signale.
    passes = [aligne] + [_passe_sans_bloquer(nom, unite, passe, source_id, ids, guid)
                         for nom, unite, passe in complements]
    # Un lien retiré pendant la relecture ne doit pas revenir par une passe ; les
    # ajouts des passes complémentaires se notent avant, pour survivre à une panne
    # de la purge, qui est une panne de l'épisode (revue 4 de 2c-2b, 14/11).
    try:
        ajoutes = _noter_ajouts_des_passes(source_id, guid, avant, state) if regles else None
        reunion = _reunion.reunir(source_id, ids, regles=regles, ajoutes=ajoutes)  # la purge, puis la réunion (2c-3b)
    except Exception as exc:  # noqa: BLE001 — l'épisode suivant doit passer quand même.
        _report_once(state, key,
                     f"⚠️ Finalisation impossible pour « {_title(episode)} » : {exc}", notify)
        return False
    if not reunion.ok:  # C4 : une panne fait reprendre l'épisode ; les lignes R-L5 des fiches écrites partent ici
        panne = f"réunion des liens en panne ({', '.join(f'{f} : {e}' for f, e in reunion.pannes)})"
        _report_once(state, key, "\n".join([f"⚠️ Finalisation à reprendre pour « {_title(episode)} » : {panne}",
                                            *reunion.lignes_r_l5()]), notify)
        return False
    _clear_error(state, key)
    state["finalized"].append(guid)
    noter_graphies(source_id, guid)  # R6 A, RV3-1 : après l'inscription seulement ; sa panne ne défait pas la finalisation
    if regles:
        _oublier_ajouts_des_passes(state, guid)
    # Relu après les passes : ce sont elles qui viennent d'écrire.
    notify(_message_finalisation(_title(episode), rapport, plan,
                                 _recos_de(source_id, guid), passes, reunion=reunion))
    return True


#: Clé de l'état : par épisode et par carte, les adresses que les passes de la finalisation ont reposées,
#: c'est-à-dire ajoutées alors qu'elles étaient équivalentes à un rejet de la carte (D17), notées après la
#: passe des liens puis après les passes complémentaires, et cumulées d'une tentative à l'autre (D16, 14/11).
AJOUTS_DES_PASSES = "liensAjoutesParPasses"


def _urls_de(reco: dict[str, Any]) -> set[str]:
    """Les adresses textuelles de la carte, par `lire_entrees` (règle C : des `links` mal formés n'en ont aucune)."""
    import liens_brouillon as lb
    return {e.brut["url"] for e in lb.lire_entrees(reco.get("links"), {}) if e.cle is not None}


def _liens_par_carte(recos: list[dict[str, Any]]) -> dict[str, set[str]]:
    return {r["id"]: _urls_de(r) for r in recos if r.get("id")}


def _ajouts_des_passes(source_id: str, guid: str, avant: dict[str, set[str]],
                       state: dict[str, Any]) -> dict[str, set[str]]:
    """Ce que les passes ont reposé : l'ensemble noté aux tentatives d'avant, et cette tentative-ci.

    D17 (revue 4 de 2c-2b, 14/11) : un ajout de cette tentative ne compte que
    s'il est équivalent à un rejet de la carte relue juste après les passes ;
    un ajout qu'aucun rejet ne vise, et que l'éditeur garde ensuite, reste."""
    import liens_brouillon as lb
    notes = (state.get(AJOUTS_DES_PASSES) or {}).get(guid) or {}
    out = {}
    for r in _recos_de(source_id, guid):
        rid, rejete = r.get("id"), lb.rejet_de_carte(r)
        out[rid] = set(notes.get(rid) or ()) | {u for u in _urls_de(r) - avant.get(rid, set()) if rejete(u)}
    return out


def _noter_ajouts_des_passes(source_id: str, guid: str, avant: dict[str, set[str]],
                             state: dict[str, Any]) -> dict[str, set[str]]:
    """D16 et D17 : cumule dans l'état ce que les passes de cette tentative ont reposé, l'écrit aussitôt, et le rend.

    Remplace D15 b, qui figeait les liens d'avant la première tentative et
    effaçait un lien que l'éditeur ajoutait entre deux tentatives. Limites
    acceptées : un processus tué pendant les passes elles-mêmes ne note pas
    leurs ajouts ; une adresse qu'une passe avait ajoutée, que l'éditeur a
    retirée puis remise exactement, compte comme un ajout d'une passe."""
    cumul = _ajouts_des_passes(source_id, guid, avant, state)
    ajoutes = {rid: sorted(urls) for rid, urls in cumul.items() if urls}
    if ajoutes and ajoutes != (state.get(AJOUTS_DES_PASSES) or {}).get(guid):
        state.setdefault(AJOUTS_DES_PASSES, {})[guid] = ajoutes
        save_state(source_id, state)
    return cumul


def _oublier_ajouts_des_passes(state: dict[str, Any], guid: str) -> None:
    notes = state.get(AJOUTS_DES_PASSES) or {}
    notes.pop(guid, None)
    if not notes:
        state.pop(AJOUTS_DES_PASSES, None)


def _passe_sans_bloquer(nom: str, unite: str, passe: Callable[[str, set[str]], Any],
                        source_id: str, ids: set[str], guid: str) -> Passe:
    """Déroule une passe complémentaire ; une panne devient un message, pas un arrêt."""
    try:
        rapport = passe(source_id, ids)
    except Exception as exc:  # noqa: BLE001 — l'épisode garde ses œuvres et mentions.
        panne = f"{type(exc).__name__}: {str(exc)[:120]}"
        log.warning("%s non récupéré(s) pour %s : %s", unite, guid, panne)
        return Passe(nom, unite, panne=panne, cherchees=getattr(exc, "cherchees", frozenset()))
    return Passe(nom, unite, frozenset(rapport.servies), cherchees=frozenset(getattr(rapport, "cherchees", ())))


# ===== publication ==========================================================
def a_publier(source_id: str, state: dict[str, Any]) -> list[tuple[Path, dict[str, Any]]]:
    """Épisodes finalisés — œuvres et mentions écrites — pas encore poussés."""
    return [(path, episode) for path, episode in _youtube_episodes(source_id)
            if episode["guid"] in state["finalized"]
            and episode["guid"] not in state.get("published", [])]


def publier(source_id: str, notify: Notify, state: dict[str, Any], **kwargs: Any) -> int:
    """Pousse les épisodes en attente. La mécanique git vit dans `publication`."""
    import vignettes_episodes
    from publication import publier_les_episodes
    for _path, episode in a_publier(source_id, state):
        # Sans vignette, la carte s'affiche sans image : jamais bloquant.
        try:
            vignettes_episodes.recuperer(episode)
        except Exception as exc:  # noqa: BLE001 — la publication passe avant l'image.
            log.warning("vignette non récupérée pour %s : %s", episode.get("guid"), exc)
    return publier_les_episodes(source_id, a_publier(source_id, state), notify, state,
                                rapporter=_report_once, oublier=_clear_error, **kwargs)


def commenter(source_id: str, notify: Notify, state: dict[str, Any]) -> int:
    """Poste les recos sous la vidéo, une fois la page en ligne."""
    import commentaire_youtube
    return commentaire_youtube.commenter(source_id, notify, state, _youtube_episodes(source_id),
                                         rapporter=_report_once, oublier=_clear_error)


# ===== notification ==========================================================
def build_notify(channel: str) -> Notify:
    sender = None
    if channel != "none":
        from poll_rss import _build_sender
        sender = _build_sender(channel)

    def notify(text: str) -> None:
        log.info("Notification : %s", text)
        if sender is not None:
            sender.send({"msgtype": "m.text", "body": text})

    return notify


# ===== CLI ===================================================================
STEPS = ("detecter", "a-transcrire", "transcrire", "a-lire-bandeaux", "lire-bandeaux", "a-extraire", "extraire",
         "a-chercher-liens", "chercher-liens", "a-finaliser", "finaliser", "a-publier", "publier", "a-commenter", "commenter",
         "veiller-modeles", "a-rapprocher", "rapprocher", "a-sorties", "a-bord-clics", "a-voix")
#: Étapes qui ne font que répondre « il y a du travail » (code 0) ou non (code 1) ; 2 si la sonde lève (T7).
SONDES = {"a-transcrire": ("à transcrire", lambda s, _st: a_transcrire(s)),
          # interrupteur coupé : les fiches ne se lisent pas (une fiche illisible ne fait pas rendre 2 à une fonction éteinte)
          "a-lire-bandeaux": ("à lire (bandeaux)", lambda s, st: bandeaux_v2.a_lire(s, _transcrits(s) if bandeaux_v2.actif() else [], st)),
          "a-rapprocher": ("à rapprocher", lambda s, st: bandeaux_v2.a_rapprocher(s, _youtube_episodes(s) if bandeaux_v2.actif() else [], st)),
          "a-extraire": ("à extraire", a_extraire),
          "a-chercher-liens": ("aux liens à chercher", lambda s, st: _liens_avant.sonde(s, st)),  # D12
          "a-finaliser": ("à finaliser", a_finaliser), "a-publier": ("à publier", a_publier),
          "a-sorties": ("aux sorties annoncées à relancer", lambda s, st: importlib.import_module("sorties_annoncees").sonde(s, st)),  # R4 B, Q4 A ; import à l'appel : O2-7
          "a-commenter": ("à commenter sur YouTube", lambda s, st: importlib.import_module("commentaire_youtube").a_commenter(s, st, _youtube_episodes(s))),
          # PR-VOIX, C1 : sonde sans torch (l'étape tourne dans le service `voix`) ; interrupteur coupé, rien ne se lit
          "a-voix": ("à suivre pour la voix", lambda s, st: importlib.import_module("voix_tour").sonde(s, st, _youtube_episodes(s))),
          "a-bord-clics": ("à appliquer", lambda s, _st: importlib.import_module("bord_clics_tour").a_appliquer(source=s), "clic(s) du bord")}  # BV-4b-1, tour 2, constat 8 : sa propre unité, pas des épisodes


@contextlib.contextmanager
def _state(source_id: str) -> Iterator[dict[str, Any]]:
    state = load_state(source_id)
    try:
        yield state
    finally:
        save_state(source_id, state)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Chaîne automatique d'un nouvel épisode.")
    parser.add_argument("etape", choices=STEPS)
    parser.add_argument("--source", required=True)
    parser.add_argument("--notify", default=os.environ.get("RECO_NOTIFY", "matrix"),
                        help="matrix | discord | slack | email | none (défaut: %(default)s)")
    parser.add_argument("--review-url",
                        default=os.environ.get("RECO_REVIEW_URL", DEFAULT_REVIEW_URL),
                        help="Adresse de la page de validation, pour les liens.")
    parser.add_argument("--modele-transcription", default=WHISPER_MODEL)
    parser.add_argument("--une", action="store_true", help="transcrire, lire-bandeaux : un seul épisode par appel.")
    parser.add_argument("--guid", help="lire-bandeaux : cet épisode seul, même déjà extrait ou interrupteur coupé (effacer son fichier avant) ; rapprocher : de même, page arrêtée.")
    parser.add_argument("--exiger-episodes", action="store_true", help="sondes : code 2 si la source n'a aucun épisode.")
    args = parser.parse_args(argv)
    if args.etape in SONDES:
        return sonde_chaine.executer(args.etape, args.source, SONDES, load_state, exiger_episodes=args.exiger_episodes)

    notify = build_notify(args.notify)
    if args.etape == "detecter":
        return detecter(args.source, notify)
    # Le chemin nominal : chaque tentative y est qualifiée d'après l'historique
    # de la base (première passe, reprise…). Cf. docs/workflow-metrics.md.
    with telemetry.workflow_run(
            args.source, trigger=os.environ.get("RECO_TRIGGER") or "scheduler",
            command=f"traiter_nouveaux_episodes:{args.etape}",
            intent=os.environ.get(telemetry.context.ENV_INTENT) or "standard_first_pass",
            config={"etape": args.etape, "modele_transcription": args.modele_transcription,
                    "modele_extraction": modeles_llm.modele_extraction(),
                    "modele_secours": modeles_llm.modele_secours()}):
        return _executer(args, notify)


#: Étapes mesurées d'un bloc, faute de grain plus fin : on sait leur durée.
_ETAPES_GLOBALES = {"chercher-liens": "link_search", "publier": "publish",
                    "commenter": "comment"}


def _executer(args: argparse.Namespace, notify: Notify) -> int:
    if args.etape in _ETAPES_GLOBALES:
        with telemetry.stage(_ETAPES_GLOBALES[args.etape], source_id=args.source) as etape:
            code = _executer_etape(args, notify)
            if code:
                etape.fail(f"code de sortie {code}")
            return code
    return _executer_etape(args, notify)


def _executer_etape(args: argparse.Namespace, notify: Notify) -> int:
    if args.etape == "lire-bandeaux":  # lecture seule, hors de `_state` qui sauverait l'état lu au départ (T1-1)
        return bandeaux_v2.lire(args.source, load_state(args.source), _transcrits(args.source), une=args.une, guid=args.guid)
    with _state(args.source) as state:
        if args.etape == "transcrire":
            return transcrire(args.source, notify, state, model=args.modele_transcription, une=args.une)
        if args.etape == "rapprocher":  # sauve l'état après (`lastErrors`, `PANNES`) : 0, 75 (verrou tenu), 1 (vraie panne)
            return rapprochement_bandeaux.executer(args.source, notify, state, _youtube_episodes(args.source),
                                                   review_url=args.review_url, lock=_pipeline_lock, guid=args.guid)
        if args.etape == "chercher-liens":
            return _liens_avant.chercher(args.source, notify, state)
        if args.etape == "finaliser":
            return finaliser(args.source, notify, state)
        if args.etape == "publier":
            return publier(args.source, notify, state)
        if args.etape == "commenter":
            return commenter(args.source, notify, state)
        if args.etape == "veiller-modeles":
            return veiller_modeles(args.source, notify, state)
        return extraire(args.source, notify, state, review_url=args.review_url)


if __name__ == "__main__":
    sys.exit(main())
