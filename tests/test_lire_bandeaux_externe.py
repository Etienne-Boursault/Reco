"""Tests des enveloppes de `tools/lire_bandeaux.py` qui appellent l'extérieur : yt-dlp, ffmpeg et Tesseract.

Ni réseau ni binaire : la bibliothèque yt-dlp, `subprocess.Popen` et `subprocess.run` sont remplacés par des
doublures. Les erreurs de yt-dlp sont les vraies (`yt_dlp.utils.DownloadError`), avec les messages que YouTube
donne (D5 : un refus définitif écrit `sans`, tout le reste est passager).
"""
from __future__ import annotations

import io
import subprocess
from pathlib import Path
from types import SimpleNamespace
from typing import ClassVar

import pytest
import yt_dlp
from PIL import Image

import bandeaux
import lire_bandeaux as lb

PIXELS = lb.LARGEUR * lb.HAUTEUR
OCTETS = PIXELS * 3
ROSE = bytes([200, 50, 100]) * PIXELS
NOIR = bytes(OCTETS)
EN_TETE = f"P6\n{lb.LARGEUR} {lb.HAUTEUR}\n255\n".encode()
# Le gris vient de ffmpeg, sous l'image en couleur, chaque valeur répétée trois fois (R = V = B). Il n'est plus lu
# (depuis le 1/12/2026, les cadres se repèrent à la couleur) : ses valeurs, loin de celles de la couleur, font échouer
# le test si le PPM écrit en reprend un octet.
GRIS_ROSE, GRIS_NOIR = 123, 7
BANDES = Path(__file__).parent / "fixtures" / "bandeaux" / "bandes_cadres"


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
    # L'AV1 en 720p n'existe qu'en HDR (plus pâle une fois décodé) : le H.264 en 720p SDR passe avant.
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
    # YouTube limite le débit de la session avec ces mots, « Video unavailable » compris : passager.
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
    return {int(p.stem) for p in dossier.glob("*.ppm")}


def test_ffmpeg_donne_la_part_de_rose_de_chaque_seconde_et_garde_celles_que_secondes_a_lire_veut(
        monkeypatch, tmp_path):
    """Garde : la fenêtre glissante écrit exactement l'ensemble de `bandeaux.secondes_a_lire`, y compris au bord."""
    images = [ROSE_IMAGE, NOIR_IMAGE, NOIR_IMAGE, NOIR_IMAGE, ROSE_IMAGE, ROSE_IMAGE, NOIR_IMAGE, NOIR_IMAGE,
              NOIR_IMAGE, ROSE_IMAGE]
    appel = _faux_popen(monkeypatch, b"".join(images))

    parts = lb._passage_ffmpeg(tmp_path / "video.mp4", tmp_path)

    assert parts == [1000, 0, 0, 0, 1000, 1000, 0, 0, 0, 1000]
    assert _ecrites(tmp_path) == bandeaux.secondes_a_lire(parts) == {0, 1, 3, 4, 5, 6, 8, 9}
    # La couleur de la seconde (le PPM), pas le gris qui la suit dans l'image de ffmpeg.
    assert (tmp_path / "4.ppm").read_bytes() == EN_TETE + ROSE
    assert (tmp_path / "3.ppm").read_bytes() == EN_TETE + NOIR
    assert (tmp_path / "6.ppm").read_bytes() == EN_TETE + NOIR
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
def _ppm(dossier: Path, nom: str) -> Path:
    """La seconde 7 d'une bande fabriquée (1024 x 116), écrite en PPM par la fonction de production."""
    couleur = Image.open(BANDES / f"{nom}.png").convert("RGB").tobytes()
    lb._ecrire_image(dossier, 7, couleur + bytes([GRIS_NOIR]) * OCTETS)
    return dossier / "7.ppm"


def _faux_run(monkeypatch, *, code=0, sorties=(b"",), erreur=b"", leve: Exception | None = None):
    """`sorties` : ce que rend chaque appel, dans l'ordre (le dernier se répète). Note, à chaque appel, la commande,
    les options et l'image PNG telle que Tesseract la lirait à cet instant (format, taille, résolution)."""
    appel = SimpleNamespace(commandes=[], options=[], images=[])

    def run(commande, **options):
        appel.commandes.append(commande)
        appel.options.append(options)
        if leve:
            raise leve
        with Image.open(commande[1]) as png:
            appel.images.append((png.format, png.size, png.info.get("dpi")))
        return SimpleNamespace(returncode=code, stderr=erreur,
                               stdout=sorties[min(len(appel.commandes), len(sorties)) - 1])

    monkeypatch.setattr(lb.subprocess, "run", run)
    return appel


def test_tesseract_lit_le_titre_puis_l_acces_chacun_en_psm_7_dans_un_png_sans_resolution(monkeypatch, tmp_path):
    ppm = _ppm(tmp_path, "rouge-violet-court")
    monkeypatch.setenv("TESSDATA_PREFIX", "/donnees")  # l'environnement du processus reste celui de Tesseract
    appel = _faux_run(monkeypatch, sorties=(b"BIGFLO & OLI\n", b"DISPONIBLE SUR ARTE\n"))

    assert lb._tesseract(ppm) == "BIGFLO & OLI\nDISPONIBLE SUR ARTE"
    png = str(tmp_path / "7.png")
    assert appel.commandes == [["tesseract", png, "-", "--psm", "7", "-l", "fra+eng"]] * 2
    # Les tailles des images prêtes de cette bande, calculées par le code de la mesure (`test_cadres_equivalence.py`) :
    # le titre d'abord, puis l'accès.
    assert appel.images == [("PNG", (450, 129), None), ("PNG", (579, 105), None)]
    assert all(o["timeout"] > 0 and o["env"]["OMP_THREAD_LIMIT"] == "1" and o["env"]["TESSDATA_PREFIX"] == "/donnees"
               for o in appel.options)


def test_tesseract_repli_psm_13_sur_l_acces_et_sur_l_image_de_l_acces(monkeypatch, tmp_path):
    ppm = _ppm(tmp_path, "rouge-violet-court")
    appel = _faux_run(monkeypatch, sorties=(b"BIGFLO & OLI\n", b"I\n", b"ARTE\n"))

    assert lb._tesseract(ppm) == "BIGFLO & OLI\nARTE"
    assert [c[4] for c in appel.commandes] == ["7", "7", "13"]
    assert [i[1] for i in appel.images] == [(450, 129), (579, 105), (579, 105)]


@pytest.mark.parametrize(("premiere", "repli"), [
    (b"", True), (b"A\n", True), (b"A !\n", True),  # moins de 2 caractères alphanumériques
    (b"AB\n", False), (b"42\n", False), (b"A-1\n", False),  # 2 ou plus : les chiffres comptent
])
def test_tesseract_ne_retente_en_psm_13_qu_apres_une_lecture_de_moins_de_2_caracteres_alphanumeriques(
        monkeypatch, tmp_path, premiere, repli):
    appel = _faux_run(monkeypatch, sorties=(premiere, b"NARDWUAR\n"))  # « acces-absent » : le titre seul

    texte = lb._tesseract(_ppm(tmp_path, "acces-absent"))

    assert texte == ("NARDWUAR" if repli else premiere.decode().strip()) + "\n"
    assert [c[4] for c in appel.commandes] == (["7", "13"] if repli else ["7"])


def test_tesseract_sans_cadre_de_titre_ne_lance_rien_et_rend_une_chaine_vide(monkeypatch, tmp_path):
    appel = _faux_run(monkeypatch)

    assert lb._tesseract(_ppm(tmp_path, "sans-cadre")) == ""
    assert appel.commandes == []


@pytest.mark.parametrize(("panne", "raison"), [
    ("absent", "image illisible"),
    ("tronque", "image illisible"),
    ("ecriture", "écriture de l'image"),
])
def test_une_panne_de_fichier_passagere_est_un_echec_passager_sans_lancer_tesseract(
        monkeypatch, tmp_path, panne, raison):
    """Une panne de fichier (F22) : l'image absente, tronquée ou impossible à écrire ne fait pas remonter une erreur de programme."""
    appel = _faux_run(monkeypatch)
    ppm = tmp_path / "7.ppm" if panne == "absent" else _ppm(tmp_path, "rouge-violet-court")
    if panne == "tronque":
        ppm.write_bytes(ppm.read_bytes()[:-1000])
    if panne == "ecriture":
        (tmp_path / "7.png").mkdir()  # l'écriture de l'image prête à lire est refusée

    with pytest.raises(lb.EchecPassager, match=raison):
        lb._tesseract(ppm)

    assert appel.commandes == []


def test_un_defaut_de_programme_de_la_preparation_n_est_pas_pris_pour_une_image_illisible(monkeypatch, tmp_path):
    """Un `ValueError` levé par la préparation elle-même remonte : sinon l'épisode passerait en `sans` au troisième
    essai, chaque soir, sans que la trace d'origine paraisse comme un défaut de code."""
    appel = _faux_run(monkeypatch)

    def casse(*_):
        raise ValueError("max() arg is an empty sequence")

    monkeypatch.setattr(lb.cadres_bandeaux, "preparer", casse)

    with pytest.raises(ValueError, match="empty sequence"):
        lb._tesseract(_ppm(tmp_path, "rouge-violet-court"))

    assert appel.commandes == []


def test_tesseract_qui_rend_un_code_d_erreur_est_un_echec_passager(monkeypatch, tmp_path):
    _faux_run(monkeypatch, code=1, erreur=b"Failed loading language 'fra'")

    with pytest.raises(lb.EchecPassager, match=r"code 1.*Failed loading"):
        lb._tesseract(_ppm(tmp_path, "rouge-violet-court"))


@pytest.mark.parametrize("panne", [FileNotFoundError("tesseract"), subprocess.TimeoutExpired("tesseract", 60)])
def test_tesseract_absent_ou_trop_long_est_un_echec_passager(monkeypatch, tmp_path, panne):
    _faux_run(monkeypatch, leve=panne)

    with pytest.raises(lb.EchecPassager, match="tesseract"):
        lb._tesseract(_ppm(tmp_path, "rouge-violet-court"))
