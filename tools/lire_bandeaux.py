"""lire_bandeaux.py — l'étape `lire-bandeaux` : lire à l'écran les bandeaux d'un épisode.

Demande d'Étienne du 30/11/2026 : « les bandeaux est un excellent détecteur des oeuvres qui complète très bien
l'extraction audio et que moi, ensuite, peux valider comme reco ou citation ». Copie de la V1 (code
identique, gardé par `tests/test_copies_v1.py`) ; la partie pure (rose, regroupement, forme du fichier) est dans
`bandeaux.py` (B1). Ici : le téléchargement (yt-dlp), un seul passage ffmpeg, Tesseract, le fichier et la table d'états.

Un épisode `yt-…` transcrit, pas encore extrait (dans la V2, `bandeaux_v2` ne lui passe que les épisodes suivis, avec `extracted` vide : un épisode
extrait et inscrit au rapprochement se lit comme un épisode pas encore extrait ; `--guid` passe outre ce filtre), dont le fichier `output/bandeaux/<source>/<guid>.json` manque ou est
« à reprendre », passe par là. L'étape écrit l'un des trois états :
- `lu` (même sans bandeau) ; `sans` (définitif : Acast, pas de vidéo, vidéo retirée ou privée, trois échecs) ;
- `a-reprendre` avec `essais` (échec passager : réseau, 429, ffmpeg ou Tesseract coupé), la sonde le relit au tour suivant. L'essai est
  écrit avant le téléchargement : une coupure ou une exception en compte un, et le troisième donne `sans`.

- D4 : seuls les épisodes transcrits depuis l'audio de YouTube ont des bandeaux (Acast est décalé par les publicités) ;
  les autres reçoivent `sans`, pour que la sonde ne les reprenne pas.
- D5 : au plus trois échecs passagers (`attend` rend la règle ; l'extraction de la V1 l'attend, celle de la V2 non) ; la vidéo et les
  images vivent dans un dossier temporaire, jamais sous `output/` (`output/audio` part à l'archive).
- Choix des images : ffmpeg rend, par seconde, une bande de 1024 x 116 en RVB et, dessous, la même en gris de la vidéo ;
  Python mesure le rose sur la couleur et n'écrit en PPM (la couleur) que les secondes que `bandeaux.secondes_a_lire`
  voudra (celles de rose et leurs deux voisines), par une fenêtre d'une image : une image pèse 356 Ko et 5 600 secondes
  feraient 2 Go. Le gris reste dans le filtre sans être lu : le retirer est un ménage à mesurer à part, ce filtre ayant
  déjà cassé une fois (30/11/2026).
- Lecture par cadres (décision du 1/12/2026, Étienne : « mesure OK », puis « une fois qu'on a la bonne méthode, on la
  mettra dans la v2 ») : `_tesseract` repère le cadre rouge du titre et le cadre violet de l'accès
  (`cadres_bandeaux.preparer`), puis lit chaque ligne en `--psm 7`, et en `--psm 13` quand la première lecture rend
  moins de 2 caractères alphanumériques (un mot seul, gras). Mesure du code tel qu'il est livré (rejeu du 1/12/2026,
  vidéos réelles) : 73 titres exacts sur 77 (3 épisodes de réglage, 4 proches) contre 20 sur 77 en lisant la bande
  entière en gris ; sur 2 épisodes neufs, 31 exacts sur 37, 6 proches, aucun faux, aucun manqué, aucun bruit. Le gris
  de la vidéo, qui avait décidé de la
  lecture d'avant (S6-E10 : 22 bandeaux sur 29 avec un gris recalculé), n'est donc plus lu.
- L'accès d'une seconde lue, quand rien ne l'explique (ni bandeau, ni promotion, ni personne), est écrit au journal : la
  validation ne repose que sur 2 épisodes, et ces lignes diront quand `bandeaux.ACCES` doit grandir.
- L'étape traite un épisode par appel avec `--une`, rend 0 même quand l'épisode échoue (l'échec est dans le fichier et
  au journal : le tour continue vers `extraire`) et ne rend autre chose que pour une erreur de programme. Relancer une
  lecture : effacer le fichier, puis `lire-bandeaux --guid <guid>` ; `--guid` passe outre « pas encore extrait » mais
  garde « transcrit depuis YouTube ». `extraire` n'attend plus l'étape et n'a pas de `--guid`.
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

import bandeaux
import cadres_bandeaux
import common
from common import log

# L'AV1 en 720p d'abord : c'est le format de la mesure de référence, et le H.264 de la même vidéo se lit moins bien
# (le 1/12/2026 : dans l'image en service, S6-E10 rendait 25 bandeaux en AV1, 24 en H.264,
# dont un doublon et un bout de bruit, qui perdait Birdman, The Studio et Les Visiteurs). En 720p exactement : un AV1 plus
# petit, agrandi avant la lecture, passerait sinon avant le H.264 en 720p (revue). Le H.264, puis tout format, en repli.
# Le SDR d'abord dans les deux premiers choix (`dynamic_range=?SDR` : un format sans `dynamic_range` passe aussi) : un
# AV1 HDR, décodé par ffmpeg sans conversion de tons, sort pâle, et la couleur du cadre rose comme le texte en souffrent
# (ménage du 1/12/2026). Puis tout format SDR : le tri par défaut de yt-dlp préfère le HDR
# à résolution égale, un VP9 HDR passerait sinon avant un VP9 SDR. Le dernier choix reste ouvert à tout format, HDR compris.
FORMAT = ("bestvideo[height=720][vcodec^=av01][dynamic_range=?SDR]/bestvideo[height<=720][vcodec^=avc1][dynamic_range=?SDR]"
          "/bestvideo[height<=720][dynamic_range=?SDR]/bestvideo[height<=720]")
LARGEUR, HAUTEUR = 1024, 116
# La couleur en haut (le rose), le gris de la vidéo en bas, répété en R = V = B (la lecture) : un seul passage.
# `format=yuv420p` avant `split` : `split` donne un même format à ses deux sorties, et sans lui le gris s'imposait
# aussi à la couleur, qui ne montrait plus aucun rose (`tests/test_lire_bandeaux_ffmpeg.py`, vrai ffmpeg).
FILTRE = (f"[0:v]fps=1,scale=1280:720,crop={LARGEUR}:{HAUTEUR}:128:490,format=yuv420p,split[c][g];"
          "[g]format=gray,format=rgb24[n];[c]format=rgb24[h];[h][n]vstack")
EN_TETE_PPM = f"P6\n{LARGEUR} {HAUTEUR}\n255\n".encode()
# Un épisode d'une heure ou plus sans aucun bandeau : la maquette a sans doute changé (D3).
SECONDES_SANS_BANDEAU = 3600
DELAI_TESSERACT_S = 60
MAX_RAISON = 300
# Les refus que YouTube ne reviendra pas sur ; tout autre refus (429, « Sign in to confirm you're not a bot »,
# réseau) est passager.
_DEFINITIF = re.compile(r"private video|video unavailable|video is (?:not available|unavailable|private)"
                        r"|has been removed|no longer available|account .{0,80}terminated", re.IGNORECASE)
# Une limite de débit dit aussi « Video unavailable » (« This content isn't available, try again later ») : passager.
_LIMITE = re.compile(r"try again later|rate.?limit", re.IGNORECASE)
DELAI_RESEAU_S = 60  # `socket_timeout` de yt-dlp (E1) : un réseau muet n'attend pas la borne de l'étape
_INACCESSIBLE = "inaccessible"  # le début de la raison d'une erreur d'accès (`OSError`) à la lecture du fichier


class EchecPassager(Exception):
    """Un échec qui peut passer : l'épisode sera repris, trois fois au plus."""


class EchecDefinitif(Exception):
    """Un refus définitif : l'épisode n'aura pas de bandeaux."""


# --- Les appels extérieurs (les tests les remplacent par des doublures) ---------------------------
def _telecharger(url: str, dossier: Path) -> Path:
    """La vidéo seule, 720p au plus, AV1 en 720p de préférence, puis H.264, dans `dossier` (options de `transcribe._download_youtube`)."""
    import yt_dlp  # type: ignore
    options = {"format": FORMAT, "outtmpl": str(dossier / "video.%(ext)s"), "noplaylist": True,
               "quiet": True, "no_warnings": True, "noprogress": True, "socket_timeout": DELAI_RESEAU_S}
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            ydl.download([url])
    except yt_dlp.utils.DownloadError as exc:
        if _DEFINITIF.search(str(exc)) and not _LIMITE.search(str(exc)):
            raise EchecDefinitif(f"vidéo retirée ou privée : {exc}"[:MAX_RAISON]) from exc
        raise EchecPassager(f"yt-dlp : {exc}"[:MAX_RAISON]) from exc
    except OSError as exc:
        raise EchecPassager(f"téléchargement : {exc}") from exc
    fichiers = sorted(dossier.glob("video.*"))
    if not fichiers:
        raise EchecPassager("yt-dlp n'a produit aucun fichier vidéo")
    return fichiers[0]


def _ecrire_image(dossier: Path, seconde: int, image: bytes) -> None:
    """La couleur de la seconde (la moitié haute de l'image de ffmpeg) en PPM."""
    (dossier / f"{seconde}.ppm").write_bytes(EN_TETE_PPM + image[:LARGEUR * HAUTEUR * 3])


def _passage_ffmpeg(video: Path, dossier: Path) -> list[int]:
    """Un passage : la part de rose de chaque seconde (toutes, zéros compris), et dans `dossier` les `<seconde>.ppm`
    (couleur) des secondes de rose et de leurs voisines, ce que `bandeaux.secondes_a_lire(parts)` rendra."""
    commande = ["ffmpeg", "-v", "error", "-nostdin", "-i", str(video), "-filter_complex", FILTRE,
                "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    couleur = LARGEUR * HAUTEUR * 3
    taille = 2 * couleur  # la couleur, puis le gris
    parts: list[int] = []
    precedente, rose_avant = b"", False
    try:
        with open(dossier / "ffmpeg.err", "wb") as erreur, \
                subprocess.Popen(commande, stdout=subprocess.PIPE, stderr=erreur) as processus:
            while len(image := processus.stdout.read(taille)) == taille:
                part = bandeaux.part_rose(image[:couleur], LARGEUR, HAUTEUR)
                rose = part >= bandeaux.SEUIL_ROSE
                if rose and parts and not rose_avant:  # la seconde d'avant, qu'on n'avait pas gardée
                    _ecrire_image(dossier, len(parts) - 1, precedente)
                if rose or rose_avant:  # celle-ci, et la suivante d'une seconde de rose
                    _ecrire_image(dossier, len(parts), image)
                parts.append(part)
                precedente, rose_avant = image, rose
            code = processus.wait()
    except (OSError, subprocess.SubprocessError) as exc:
        raise EchecPassager(f"ffmpeg : {exc}") from exc
    if code:
        trace = (dossier / "ffmpeg.err").read_text(encoding="utf-8", errors="replace")[-200:].strip()
        raise EchecPassager(f"ffmpeg code {code} : {trace}")
    if image:
        raise EchecPassager("ffmpeg : dernière image tronquée")
    if not parts:
        raise EchecPassager("ffmpeg : aucune image rendue")
    return parts


def _appel_tesseract(png: Path, psm: int) -> str:
    """Une image lue en `--psm <psm>` ; un seul fil (`OMP_THREAD_LIMIT`), comme la mesure."""
    try:
        resultat = subprocess.run(["tesseract", str(png), "-", "--psm", str(psm), "-l", "fra+eng"],
                                  capture_output=True, timeout=DELAI_TESSERACT_S, check=False,
                                  env={**os.environ, "OMP_THREAD_LIMIT": "1"})
    except (OSError, subprocess.SubprocessError) as exc:
        raise EchecPassager(f"tesseract : {exc}") from exc
    if resultat.returncode:
        trace = resultat.stderr.decode("utf-8", errors="replace")[-200:].strip()
        raise EchecPassager(f"tesseract code {resultat.returncode} : {trace}")
    return resultat.stdout.decode("utf-8", errors="replace").strip()


def _ligne(image: Any, png: Path) -> str:
    """Une ligne de texte : `--psm 7`, et `--psm 13` quand elle rend moins de 2 caractères alphanumériques (un mot seul,
    gras : « NARDWUAR »), comme la mesure de référence (variante V3p)."""
    try:
        image.save(png, "PNG")  # sans résolution : Tesseract en tirerait la taille des caractères
    except OSError as exc:
        raise EchecPassager(f"écriture de l'image : {exc}") from exc
    texte = _appel_tesseract(png, 7)
    return texte if sum(c.isalnum() for c in texte) >= 2 else _appel_tesseract(png, 13)


def _tesseract(image: Path) -> str:
    """Lit une seconde (le PPM de `_ecrire_image`) : `titre + "\\n" + accès`, l'accès vide sans cadre violet, et `""` sans
    cadre de titre. Une panne de fichier (absent, tronqué, écriture refusée) est un échec passager (F22), pas une
    erreur de programme."""
    try:
        octets = image.read_bytes()[len(EN_TETE_PPM):]
    except OSError as exc:
        raise EchecPassager(f"image illisible : {exc}") from exc
    if len(octets) != LARGEUR * HAUTEUR * 3:  # vérifié ici : un `ValueError` de la préparation est un défaut de code
        raise EchecPassager(f"image illisible : {len(octets)} octets lus sur {LARGEUR * HAUTEUR * 3}")
    titre, acces = cadres_bandeaux.preparer(octets, LARGEUR, HAUTEUR)
    if titre is None:
        return ""
    png = image.with_suffix(".png")
    return _ligne(titre, png) + "\n" + (_ligne(acces, png) if acces is not None else "")


# --- Le fichier et son état ----------------------------------------------------------------------
def _etat(source_id: str, guid: str) -> tuple[dict | None, str]:
    """(le fichier contrôlé, « ») ; (None, « ») s'il manque ; (None, la raison) s'il est inaccessible, illisible ou hors forme."""
    chemin = common.bandeaux_path_for(source_id, guid)
    if not chemin.exists():
        return None, ""
    try:
        donnees = common.read_json(chemin)
    except OSError as exc:
        return None, f"{_INACCESSIBLE} ({exc})"
    except ValueError as exc:
        return None, f"illisible ({exc})"
    valide = bandeaux.lire_fichier(donnees)
    return (valide, "") if valide else (None, "hors forme")


def _en_attente(donnees: dict | None, raison: str) -> int | None:
    """Les essais déjà faits si l'épisode attend sa lecture (0 : fichier absent, abîmé), `None` sinon.

    Le 1/12/2026 : un fichier au JSON illisible ou hors forme se relit comme s'il était
    absent ; sinon l'épisode partait pour toujours sans bandeaux. Règle d'attente : `attend`, plus bas.
    raccourci : une erreur d'accès à la lecture n'est pas relue (si l'écriture échoue aussi, la lecture resterait à faire
    sans fin) ; à revoir si l'on veut qu'un droit refusé soit réparé par l'étape. Reste un JSON abîmé dont l'écriture est
    refusée : la lecture reste à faire tant qu'elle échoue (l'étape rend alors ≠ 0, T14)."""
    if raison.startswith(_INACCESSIBLE) or (donnees and donnees["etat"] != "a-reprendre"):
        return None
    return donnees["essais"] if donnees else 0


def attend(source_id: str, guid: str) -> bool:
    """Faut-il encore lire l'écran de cet épisode : fichier absent, abîmé ou à reprendre ? L'extraction de la V1 l'attend, celle de la V2 non. On le dit quand il est abîmé (F4)."""
    donnees, raison = _etat(source_id, guid)
    attente = _en_attente(donnees, raison) is not None
    if raison:
        log.warning("Bandeaux de %s : fichier %s, %s", guid, raison,
                    "sera relu, l'extraction attend" if attente else "extrait sans bandeaux")
    return attente


_DITS: set[tuple] = set()  # les états de fichier abîmé déjà signalés par `fichier_bandeaux`


def fichier_bandeaux(source_id: str, guid: str) -> dict | None:
    """Le fichier de l'épisode, contrôlé, ou `None` : absent, ou abîmé avec une ligne au journal qui dit pourquoi (F4),
    une fois par état du fichier (chemin, taille, date) : la relecture l'appelle pour chaque carte. La lecture
    commune de `bandeaux_lus` et de la relecture (B5a)."""
    donnees, raison = _etat(source_id, guid)
    if raison:
        chemin = common.bandeaux_path_for(source_id, guid)
        try:
            info = chemin.stat()
            etat = (str(chemin), info.st_size, info.st_mtime_ns, raison)  # la raison : un `chmod` ne change ni taille ni date
        except OSError:
            etat = (str(chemin), None, None, raison)
        if etat not in _DITS:
            _DITS.add(etat)
            log.warning("Bandeaux de %s : fichier %s, lu comme sans bandeaux", guid, raison)
    return donnees


def bandeaux_lus(source_id: str, guid: str) -> list[dict]:
    """Les bandeaux de l'épisode quand son fichier est `lu`, sinon `[]` (absent, `sans`, `a-reprendre`, illisible
    ou hors forme). La lecture commune de l'extraction, du lot et du banc (`texte_a_extraire`) et
    des signaux de relecture."""
    donnees = fichier_bandeaux(source_id, guid)
    return donnees["bandeaux"] if donnees and donnees["etat"] == "lu" else []


def texte_a_extraire(source_id: str, guid: str, transcription: str, avec_bandeaux: bool = True) -> tuple[str, int]:
    """(le texte que le modèle reçoit, le nombre de lignes `[À L'ÉCRAN]` ajoutées) : la transcription augmentée des
    bandeaux de l'épisode, ou telle quelle sans eux ou avec `avec_bandeaux=False` (`--sans-bandeaux` du banc)."""
    lus: list[dict] = []
    if avec_bandeaux:
        donnees = fichier_bandeaux(source_id, guid)  # illisible ou hors forme : `None`, avertissement déjà écrit
        if donnees and donnees["etat"] == "lu":
            lus = donnees["bandeaux"]
        # La consigne reçoit la transcription seule ; hors `yt-`, aucun fichier n'est attendu.
        elif donnees or (guid.startswith("yt-") and not common.bandeaux_path_for(source_id, guid).exists()):
            detail = f"{donnees['etat']} ({donnees.get('raison', '')})" if donnees else "fichier absent"
            log.info("Bandeaux de %s : extrait sans bandeaux (%s)", guid, detail)
    return bandeaux.transcription_avec_bandeaux(transcription, lus), len(lus)


def a_lire(source_id: str, episodes: list[tuple[Path, dict[str, Any]]], state: dict[str, Any],
           guid: str | None = None) -> list[tuple[Path, dict[str, Any]]]:
    """Les épisodes (transcrits, `yt-…`) à lire, ceux sans échec d'abord, puis les moins essayés : la règle de l'étape
    et de la sonde `a-lire-bandeaux`. Avec `guid` : cet épisode seul, extrait ou non, s'il vient de YouTube."""
    if guid is None:
        voulus = [(p, e) for p, e in episodes if e["guid"] not in state["extracted"]]
    else:
        voulus = [(p, e) for p, e in episodes if e["guid"] == guid and e.get("transcriptSource") == "youtube"]
    rangs = {e["guid"]: _en_attente(*_etat(source_id, e["guid"])) for _, e in voulus}
    return sorted(((p, e) for p, e in voulus if rangs[e["guid"]] is not None), key=lambda c: rangs[c[1]["guid"]])


def _essais_avant(source_id: str, guid: str) -> int:
    donnees, raison = _etat(source_id, guid)
    if raison:
        log.warning("Bandeaux de %s : fichier %s, on repart à 0 essai", guid, raison)
        return 0
    return donnees.get("essais", 0) if donnees else 0


def _ecrire(source_id: str, guid: str, contenu: dict[str, Any]) -> None:
    if bandeaux.lire_fichier(contenu, strict=True) is None:  # une erreur de programme : le fichier ne doit jamais sortir hors forme
        raise ValueError(f"fichier de bandeaux hors forme : {contenu!r}"[:MAX_RAISON])
    common.write_json_if_changed(common.bandeaux_path_for(source_id, guid), contenu)


def _sans(raison: str) -> dict[str, Any]:
    return {"v": 1, "etat": "sans", "raison": raison}


# --- L'étape -------------------------------------------------------------------------------------
def _debut(essais: int, cause: str = "") -> dict[str, Any]:
    """Ce que le fichier dit pendant la lecture : l'essai est compté avant le téléchargement, pour qu'une coupure (borne,
    `SIGKILL`) ou une exception en compte un (sans cela, l'épisode restait à lire sans fin). Le troisième
    essai commencé et jamais fini donne `sans` ; un succès ou un échec propre le remplace. Avec `cause` (le type et le message
    d'une exception imprévue), la raison la garde, l'état et le compte restant les mêmes."""
    interrompue = f"interrompue par {cause}" if cause else None
    if essais + 1 >= bandeaux.MAX_ESSAIS:
        return _sans(f"{bandeaux.MAX_ESSAIS} essais : lecture {interrompue or 'commencée, jamais finie'}"[:MAX_RAISON])
    return {"v": 1, "etat": "a-reprendre", "essais": essais + 1,
            "raison": f"lecture {interrompue or 'commencée, pas finie'}"[:MAX_RAISON]}


def _personnes(source_id: str, episode: dict[str, Any]) -> list[str] | None:
    """Les animateurs et les invités de l'épisode, dont un compte « @ » à l'écran n'est pas un bandeau (BANDEAUX A,
    28/12/2026). Les invités viennent de l'épisode, sinon de son titre, comme pour l'extraction
    (`extract_recos._intervenants`). Une source illisible ou sans animateurs rend `None`, « inconnu » (F22), et le
    journal le dit : aucun compte n'est alors gardé."""
    from invites_titre import invites_du_titre
    try:
        hotes = list(common.load_source(source_id).get("hosts") or [])
    except (OSError, ValueError) as exc:
        log.warning("Bandeaux de %s : animateurs indéterminés (source %s illisible : %s), comptes « @ » écartés",
                    episode["guid"], source_id, exc)
        return None
    if not hotes:
        log.warning("Bandeaux de %s : animateurs indéterminés (source %s sans animateurs), comptes « @ » écartés",
                    episode["guid"], source_id)
        return None
    return hotes + (list(episode.get("guests") or []) or invites_du_titre(episode.get("title"), hotes))


def _contenu(source_id: str, episode: dict[str, Any], essais: int, telecharger: Callable[[str, Path], Path],
             passage: Callable[[Path, Path], list[int]], tesseract: Callable[[Path], str],
             commencer: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    """Ce que le fichier de l'épisode doit dire : l'état écrit selon l'épisode (`sans` pour Acast ou sans vidéo, `lu`, `a-reprendre`) ; `commencer` écrit l'essai en cours."""
    if episode.get("transcriptSource") != "youtube":
        return _sans("minutages d'Acast")
    if not episode.get("youtubeUrl"):
        return _sans("pas de vidéo")
    commencer(_debut(essais))
    personnes = _personnes(source_id, episode)
    try:
        with tempfile.TemporaryDirectory(prefix="bandeaux-") as nom:  # jamais sous output/ (D5)
            dossier = Path(nom)
            parts = passage(telecharger(episode["youtubeUrl"], dossier), dossier)
            lectures = {s: tesseract(dossier / f"{s}.ppm") for s in sorted(bandeaux.secondes_a_lire(parts))}
        lu = {"v": 1, "etat": "lu", "bandeaux": bandeaux.regrouper(lectures, par_cadres=True, personnes=personnes),
              **bandeaux.lignes_inconnues(lectures, personnes)}  # la relecture les montre (BANDEAUX A)
        if bandeaux.lire_fichier(lu) is None:  # trop de bandeaux, texte hors bornes : du bruit, pas un épisode à attendre
            raise EchecPassager("résultat hors forme (trop de bandeaux ou texte hors bornes)")
    except EchecDefinitif as exc:
        return _sans(str(exc)[:MAX_RAISON])
    except EchecPassager as exc:
        raison = (str(exc) or "échec sans message")[:MAX_RAISON]
        if essais + 1 >= bandeaux.MAX_ESSAIS:
            return _sans(f"{bandeaux.MAX_ESSAIS} échecs : {raison}")
        return {"v": 1, "etat": "a-reprendre", "essais": essais + 1, "raison": raison}
    except Exception as exc:  # une erreur de programme : elle remonte, mais le fichier garde sa cause
        cause = f"{type(exc).__name__} : {exc}" if str(exc) else type(exc).__name__
        try:
            commencer(_debut(essais, cause))
        except Exception:  # noqa: BLE001  l'exception d'origine reste celle qui remonte
            log.exception("Bandeaux de %s : la cause de l'exception n'a pas pu être écrite dans le fichier",
                          episode["guid"])
        raise
    if inconnus := bandeaux.acces_inconnus(lectures):  # ce que `ACCES` ne connaît pas, pour qu'on l'y ajoute
        log.warning("Bandeaux de %s : %d seconde(s) lue(s) dont l'accès est inconnu : %s", episode["guid"],
                    len(bandeaux.secondes_inconnues(lectures)), " | ".join(inconnus))
    if not lu["bandeaux"] and len(parts) >= SECONDES_SANS_BANDEAU:
        log.warning("Bandeaux de %s : aucun bandeau lu sur %d s de vidéo, la maquette a peut-être changé (D3)",
                    episode["guid"], len(parts))
    return lu


def lire(source_id: str, state: dict[str, Any], episodes: list[tuple[Path, dict[str, Any]]], *,
         une: bool = False, guid: str | None = None,
         telecharger: Callable[[str, Path], Path] | None = None,
         passage: Callable[[Path, Path], list[int]] | None = None,
         tesseract: Callable[[Path], str] | None = None) -> int:
    """Lit les bandeaux des épisodes à lire (un seul avec `une`). Rend 0 même quand un épisode échoue."""
    candidats = a_lire(source_id, episodes, state, guid)
    if guid and not candidats:
        log.error("Bandeaux --guid %s : rien à lire (épisode inconnu, pas transcrit depuis YouTube, ou fichier déjà "
                  "là : l'effacer pour relire)", guid)
    for _chemin, episode in candidats[:1] if une else candidats:
        contenu = _contenu(source_id, episode, _essais_avant(source_id, episode["guid"]), telecharger or _telecharger,
                           passage or _passage_ffmpeg, tesseract or _tesseract,
                           lambda debut, guid=episode["guid"]: _ecrire(source_id, guid, debut))
        _ecrire(source_id, episode["guid"], contenu)
        detail = f"{len(contenu['bandeaux'])} bandeau(x)" if contenu["etat"] == "lu" else contenu["raison"]
        (log.info if contenu["etat"] == "lu" else log.warning)("Bandeaux de %s : %s (%s)",
                                                              episode["guid"], contenu["etat"], detail)
    return 0
