"""Tests des enveloppes de `tools/lire_bandeaux.py` qui appellent l'extérieur : yt-dlp, ffmpeg et Tesseract.

Ni réseau ni binaire : la bibliothèque yt-dlp, `subprocess.Popen` et `subprocess.run` sont remplacés par des
doublures. Les erreurs de yt-dlp sont les vraies (`yt_dlp.utils.DownloadError`), avec les messages que YouTube
donne (PR-BANDEAUX, B2 ; D5 : un refus définitif écrit `sans`, tout le reste est passager).
"""
from __future__ import annotations

import io
import subprocess
from pathlib import Path
from types import SimpleNamespace
from typing import ClassVar

import pytest
import yt_dlp

import bandeaux
import lire_bandeaux as lb

PIXELS = lb.LARGEUR * lb.HAUTEUR
OCTETS = PIXELS * 3
ROSE = bytes([200, 50, 100]) * PIXELS
NOIR = bytes(OCTETS)
EN_TETE = f"P5\n{lb.LARGEUR} {lb.HAUTEUR}\n255\n".encode()
# Le gris vient de ffmpeg, sous l'image en couleur, chaque valeur répétée trois fois (R = V = B). Les valeurs
# sont choisies loin de la luminance de l'image du haut (le rose donnerait 100) : un gris recalculé depuis la
# couleur ne passerait pas (après fusion de PR-BANDEAUX : S6-E10 lisait 22 bandeaux sur 29).
GRIS_ROSE, GRIS_NOIR = 123, 7


def _image(couleur: bytes, gris: int) -> bytes:
    return couleur + bytes([gris]) * OCTETS


ROSE_IMAGE, NOIR_IMAGE = _image(ROSE, GRIS_ROSE), _image(NOIR, GRIS_NOIR)


# ===== yt-dlp ===============================================================
class FauxYoutubeDL:
    options: ClassVar[dict] = {}
    erreur: ClassVar[Exception | None] = None
    produit: ClassVar[str | None] = "video.webm"

    def __init__(self, options):
        FauxYoutubeDL.options = options

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def download(self, urls):
        if FauxYoutubeDL.erreur:
            raise FauxYoutubeDL.erreur
        if FauxYoutubeDL.produit:
            (Path(FauxYoutubeDL.options["outtmpl"]).parent / FauxYoutubeDL.produit).write_bytes(b"video")


@pytest.fixture
def ydl(monkeypatch):
    monkeypatch.setattr(yt_dlp, "YoutubeDL", FauxYoutubeDL)
    FauxYoutubeDL.erreur, FauxYoutubeDL.produit = None, "video.webm"
    return FauxYoutubeDL


def test_le_telechargement_prend_la_video_seule_en_720p_au_plus_dans_le_dossier_donne(ydl, tmp_path):
    video = lb._telecharger("https://youtu.be/x", tmp_path)

    assert video == tmp_path / "video.webm"
    # L'AV1 en 720p d'abord, celui de la mesure de référence : en H.264, S6-E10 perdait Birdman, The Studio et Les
    # Visiteurs dans l'image en service (1/12/2026 ; 24 bandeaux, dont un doublon et un bout de bruit, contre 25 en AV1).
    assert ydl.options["format"] == ("bestvideo[height=720][vcodec^=av01][dynamic_range=?SDR]"
                                     "/bestvideo[height<=720][vcodec^=avc1][dynamic_range=?SDR]"
                                     "/bestvideo[height<=720][dynamic_range=?SDR]/bestvideo[height<=720]")
    assert Path(ydl.options["outtmpl"]).parent == tmp_path
    assert ydl.options["noplaylist"] and ydl.options["quiet"] and ydl.options["noprogress"]
    assert ydl.options["socket_timeout"] == 60  # E1 : un réseau muet ne tient pas l'étape jusqu'à sa borne


def _video(format_id: str, hauteur: int, codec: str, plage: str | None = "SDR") -> dict:
    """`plage` : la plage dynamique (`SDR`, `HDR10`…) ; `None` pour un format qui ne la dit pas."""
    video = {"format_id": format_id, "height": hauteur, "width": hauteur * 16 // 9, "vcodec": codec, "acodec": "none",
             "ext": "mp4", "url": f"https://exemple.invalid/{format_id}", "protocol": "https", "tbr": hauteur}
    return {**video, "dynamic_range": plage} if plage else video


@pytest.mark.parametrize(("formats", "attendu"), [
    # Le cas courant de YouTube : l'AV1 en 720p.
    ([_video("395", 480, "av01.0.04M.08"), _video("136", 720, "avc1.4d401f"), _video("398", 720, "av01.0.05M.08")],
     "398"),
    # Revue de `v2/bandeaux-av1` : un AV1 en 480p seulement ne passe pas avant le H.264 en 720p (texte agrandi, flou).
    ([_video("395", 480, "av01.0.04M.08"), _video("136", 720, "avc1.4d401f")], "136"),
    # Ni AV1 en 720p ni H.264 : tout format en 720p au plus.
    ([_video("244", 480, "vp9"), _video("247", 720, "vp9")], "247"),
    # Ménage de PR-BANDEAUX : l'AV1 en 720p n'existe qu'en HDR (plus pâle une fois décodé) : le H.264 en 720p SDR passe avant.
    ([_video("136", 720, "avc1.4d401f"), _video("698", 720, "av01.0.08M.10", "HDR10")], "136"),
    # Un format qui ne dit pas sa plage passe comme le SDR (la forme `=?`).
    ([_video("136", 720, "avc1.4d401f"), _video("398", 720, "av01.0.05M.08", None)], "398"),
    # Ni AV1 ni H.264 en 720p : un VP9 SDR passe avant un VP9 HDR, que le tri par défaut de yt-dlp préférerait.
    ([_video("302", 720, "vp9", "SDR"), _video("334", 720, "vp9.2", "HDR10")], "302"),
    # Rien en SDR : le dernier choix prend le HDR plutôt que rien.
    ([_video("698", 720, "av01.0.08M.10", "HDR10")], "698"),
])
def test_le_vrai_selecteur_de_yt_dlp_prend_l_av1_en_720p_puis_le_h264(formats, attendu):
    selection = yt_dlp.YoutubeDL({"quiet": True}).build_format_selector(lb.FORMAT)
    choisis = list(selection({"formats": formats, "has_merged_format": False, "incomplete_formats": False}))
    assert [f["format_id"] for f in choisis] == [attendu]


def test_un_telechargement_qui_ne_produit_rien_est_un_echec_passager(ydl, tmp_path):
    ydl.produit = None
    with pytest.raises(lb.EchecPassager, match="aucun fichier"):
        lb._telecharger("https://youtu.be/x", tmp_path)


@pytest.mark.parametrize("message", [
    "ERROR: [youtube] abc: Private video. Sign in if you've been granted access to this video",
    "ERROR: [youtube] abc: Video unavailable",
    "ERROR: [youtube] abc: This video has been removed by the uploader",
    ("ERROR: [youtube] abc: This video is no longer available because the YouTube account associated "
     "with this video has been terminated."),
    "ERROR: [youtube] abc: This video is not available",
])
def test_un_refus_definitif_de_yt_dlp_est_definitif(ydl, tmp_path, message):
    ydl.erreur = yt_dlp.utils.DownloadError(message)
    with pytest.raises(lb.EchecDefinitif, match="vidéo retirée ou privée"):
        lb._telecharger("https://youtu.be/x", tmp_path)


@pytest.mark.parametrize("message", [
    "ERROR: [youtube] abc: Sign in to confirm you're not a bot",
    "ERROR: unable to download video data: HTTP Error 429: Too Many Requests",
    "ERROR: [youtube] abc: Unable to download webpage: <urlopen error timed out>",
    "ERROR: quelque chose que personne n'a prévu",
    # M1 (tour 1) : YouTube limite le débit de la session avec ces mots, « Video unavailable » compris : passager.
    "ERROR: [youtube] abc: Video unavailable. This content isn't available, try again later.",
    ("ERROR: [youtube] abc: Video unavailable. This content isn't available, try again later. "
     "The current session has been rate-limited by YouTube for up to an hour."),
    "ERROR: [youtube] abc: Video unavailable. Rate limit exceeded",
])
def test_tout_autre_refus_de_yt_dlp_est_passager(ydl, tmp_path, message):
    ydl.erreur = yt_dlp.utils.DownloadError(message)
    with pytest.raises(lb.EchecPassager, match=message.split(": ")[-1][:20]):
        lb._telecharger("https://youtu.be/x", tmp_path)


def test_une_panne_du_disque_au_telechargement_est_passagere(ydl, tmp_path):
    ydl.erreur = OSError("disque plein")
    with pytest.raises(lb.EchecPassager, match="disque plein"):
        lb._telecharger("https://youtu.be/x", tmp_path)


# ===== ffmpeg ===============================================================
def _faux_popen(monkeypatch, flux: bytes, code: int = 0, erreur: bytes = b"", leve: Exception | None = None):
    appel = SimpleNamespace(commande=None)

    class FauxPopen:
        def __init__(self, commande, stdout, stderr):
            if leve:
                raise leve
            appel.commande = commande
            self.stdout = io.BytesIO(flux)
            stderr.write(erreur)

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def wait(self):
            return code

    monkeypatch.setattr(lb.subprocess, "Popen", FauxPopen)
    return appel


def _ecrites(dossier: Path) -> set[int]:
    return {int(p.stem) for p in dossier.glob("*.pgm")}


def test_ffmpeg_donne_la_part_de_rose_de_chaque_seconde_et_garde_celles_que_secondes_a_lire_veut(
        monkeypatch, tmp_path):
    """Garde : la fenêtre glissante écrit exactement l'ensemble de `bandeaux.secondes_a_lire`, y compris au bord."""
    images = [ROSE_IMAGE, NOIR_IMAGE, NOIR_IMAGE, NOIR_IMAGE, ROSE_IMAGE, ROSE_IMAGE, NOIR_IMAGE, NOIR_IMAGE,
              NOIR_IMAGE, ROSE_IMAGE]
    appel = _faux_popen(monkeypatch, b"".join(images))

    parts = lb._passage_ffmpeg(tmp_path / "video.mp4", tmp_path)

    assert parts == [1000, 0, 0, 0, 1000, 1000, 0, 0, 0, 1000]
    assert _ecrites(tmp_path) == bandeaux.secondes_a_lire(parts) == {0, 1, 3, 4, 5, 6, 8, 9}
    # Le gris de la vidéo, celui de ffmpeg, pas une luminance recalculée depuis la couleur.
    assert (tmp_path / "4.pgm").read_bytes() == EN_TETE + bytes([GRIS_ROSE]) * PIXELS
    assert (tmp_path / "3.pgm").read_bytes() == EN_TETE + bytes([GRIS_NOIR]) * PIXELS
    assert (tmp_path / "6.pgm").read_bytes() == EN_TETE + bytes([GRIS_NOIR]) * PIXELS
    filtre = appel.commande[appel.commande.index("-filter_complex") + 1]
    assert filtre == ("[0:v]fps=1,scale=1280:720,crop=1024:116:128:490,format=yuv420p,split[c][g];"
                      "[g]format=gray,format=rgb24[n];[c]format=rgb24[h];[h][n]vstack")
    assert appel.commande[appel.commande.index("-f") + 1] == "rawvideo" and "rgb24" in appel.commande
    assert appel.commande[appel.commande.index("-i") + 1] == str(tmp_path / "video.mp4")


def test_ffmpeg_sans_rose_n_ecrit_aucune_image(monkeypatch, tmp_path):
    _faux_popen(monkeypatch, NOIR_IMAGE * 5)

    assert lb._passage_ffmpeg(tmp_path / "video.mp4", tmp_path) == [0] * 5
    assert _ecrites(tmp_path) == set()


def test_ffmpeg_qui_rend_un_code_d_erreur_est_un_echec_passager_avec_sa_raison(monkeypatch, tmp_path):
    _faux_popen(monkeypatch, NOIR_IMAGE, code=1, erreur=b"Invalid data found when processing input")

    with pytest.raises(lb.EchecPassager, match=r"code 1.*Invalid data"):
        lb._passage_ffmpeg(tmp_path / "video.mp4", tmp_path)


def test_ffmpeg_qui_coupe_une_image_en_deux_est_un_echec_passager(monkeypatch, tmp_path):
    _faux_popen(monkeypatch, NOIR_IMAGE + NOIR)  # la couleur seule, sans son gris : une image coupée

    with pytest.raises(lb.EchecPassager, match="tronquée"):
        lb._passage_ffmpeg(tmp_path / "video.mp4", tmp_path)


def test_ffmpeg_qui_ne_rend_aucune_image_est_un_echec_passager(monkeypatch, tmp_path):
    _faux_popen(monkeypatch, b"")

    with pytest.raises(lb.EchecPassager, match="aucune image"):
        lb._passage_ffmpeg(tmp_path / "video.mp4", tmp_path)


def test_ffmpeg_absent_est_un_echec_passager(monkeypatch, tmp_path):
    _faux_popen(monkeypatch, b"", leve=FileNotFoundError("ffmpeg"))

    with pytest.raises(lb.EchecPassager, match="ffmpeg"):
        lb._passage_ffmpeg(tmp_path / "video.mp4", tmp_path)


# ===== Tesseract ============================================================
def _faux_run(monkeypatch, *, code=0, sortie=b"", erreur=b"", leve: Exception | None = None):
    appel = SimpleNamespace(commande=None)

    def run(commande, **options):
        appel.commande, appel.options = commande, options
        if leve:
            raise leve
        return SimpleNamespace(returncode=code, stdout=sortie, stderr=erreur)

    monkeypatch.setattr(lb.subprocess, "run", run)
    return appel


def test_tesseract_lit_une_image_en_psm_6_en_francais_et_en_anglais(monkeypatch, tmp_path):
    appel = _faux_run(monkeypatch, sortie=b"TASK\nSPECTACLE DISPONIBLE\n")

    assert lb._tesseract(tmp_path / "7.pgm") == "TASK\nSPECTACLE DISPONIBLE\n"
    assert appel.commande == ["tesseract", str(tmp_path / "7.pgm"), "-", "--psm", "6", "-l", "fra+eng"]
    assert appel.options["timeout"] > 0


def test_tesseract_qui_rend_un_code_d_erreur_est_un_echec_passager(monkeypatch, tmp_path):
    _faux_run(monkeypatch, code=1, erreur=b"Failed loading language 'fra'")

    with pytest.raises(lb.EchecPassager, match=r"code 1.*Failed loading"):
        lb._tesseract(tmp_path / "7.ppm")


@pytest.mark.parametrize("panne", [FileNotFoundError("tesseract"), subprocess.TimeoutExpired("tesseract", 60)])
def test_tesseract_absent_ou_trop_long_est_un_echec_passager(monkeypatch, tmp_path, panne):
    _faux_run(monkeypatch, leve=panne)

    with pytest.raises(lb.EchecPassager, match="tesseract"):
        lb._tesseract(tmp_path / "7.ppm")
