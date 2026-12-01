"""Le passage ffmpeg de `tools/lire_bandeaux.py`, joué par le vrai ffmpeg sur une petite vidéo fabriquée.

Les autres tests remplacent ffmpeg par une doublure : ils ne voient pas ce que fait le filtre. Après la fusion de
Le 30/11/2026, le filtre qui empile la couleur et le gris rendait une couleur grise : `split` donne le
même format à ses deux sorties, et le gris de la lecture l'imposait aussi à la couleur, si bien qu'aucun rose n'était
plus vu (S6-E11 : 0 bandeau sur 5 066 s). Ce test le voit : il demande du rose là où la vidéo en a, et le gris de
la vidéo tel que `format=gray` le rend. Depuis PR-LECTURE (1/12/2026), les images écrites sont la couleur (PPM) : les
cadres rouge et violet se repèrent à la couleur, le gris n'est plus lu.
"""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

import bandeaux
import lire_bandeaux as lb

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg absent")

# Un fond noir, et à la seconde 1 seulement un cadre rose dans la bande lue (rangées 490 à 605 de l'image 720p).
SOURCE = ("color=c=black:s=1280x720:r=1:d=3,"
          "drawbox=x=200:y=510:w=600:h=80:color=0xC83264:t=fill:enable='eq(n,1)'")


def _video(dossier: Path) -> Path:
    video = dossier / "video.mkv"
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i", SOURCE, "-pix_fmt", "yuv420p",
                    "-c:v", "ffv1", str(video)], check=True, timeout=60)
    return video


def _couleur_de_reference(video: Path) -> bytes:
    """La couleur de la bande, passée par ffmpeg seul, sans l'empilement ni le gris du filtre de production."""
    return subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", str(video), "-vf",
                           f"fps=1,crop={lb.LARGEUR}:{lb.HAUTEUR}:128:490,format=rgb24",
                           "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                          capture_output=True, check=True, timeout=60).stdout


def test_le_vrai_ffmpeg_voit_le_rose_et_ecrit_la_couleur_de_la_video(tmp_path):
    video = _video(tmp_path)
    images = tmp_path / "images"
    images.mkdir()

    parts = lb._passage_ffmpeg(video, images)

    assert len(parts) == 3
    assert parts[0] == parts[2] == 0
    assert parts[1] >= bandeaux.SEUIL_ROSE  # le cadre couvre environ 40 % de la bande
    assert {int(p.stem) for p in images.glob("*.ppm")} == {0, 1, 2}
    octets = lb.LARGEUR * lb.HAUTEUR * 3
    reference = _couleur_de_reference(video)
    rouge, vert, _ = reference[octets + (50 * lb.LARGEUR + 300) * 3:][:3]  # dans le cadre rose : de la couleur, pas du gris
    assert rouge > 150 and vert < 100
    assert (images / "1.ppm").read_bytes() == lb.EN_TETE_PPM + reference[octets:2 * octets]
