"""Garde statique de l'image de la chaîne (`deploy/venus/`).

POURQUOI CE FICHIER EXISTE : `test_dockerfile_lint.py` ne lit que le Dockerfile de la racine
(le kit self-hostable). L'image de la chaîne a le sien, et la lecture des bandeaux de l'écran
(« BV1 B », 1/12/2026) lui demande Tesseract avec ses deux langues. Sans ces paquets, la lecture
échoue à chaque épisode (l'étape l'écrit « à reprendre » puis « sans »). Rien ici ne construit
l'image : la vérification réelle (`tesseract --list-langs`) se joue dans l'image construite.

Une image reconstruite sous l'ancienne étiquette serait inerte (l'hôte garde l'image qu'il a) :
la nouvelle étiquette change avec le Dockerfile, et tous les services qui partagent l'image
portent la même.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCKERFILE = (ROOT / "deploy" / "venus" / "Dockerfile").read_text(encoding="utf-8")
COMPOSE = (ROOT / "deploy" / "venus" / "compose.yml").read_text(encoding="utf-8")
REQUIREMENTS = (ROOT / "tools" / "requirements.txt").read_text(encoding="utf-8")


def _lignes_sans_commentaire(texte: str) -> str:
    return "\n".join(ligne for ligne in texte.splitlines() if not ligne.lstrip().startswith("#"))


def _paquets_apt() -> set[str]:
    """Les paquets du `apt-get install` du Dockerfile (continuations de ligne jointes)."""
    code = _lignes_sans_commentaire(DOCKERFILE).replace("\\\n", " ")
    bloc = re.search(r"apt-get install\b([^&]*)", code)
    assert bloc, "aucun `apt-get install` dans deploy/venus/Dockerfile"
    return {mot for mot in bloc.group(1).split() if not mot.startswith("-")}


def test_tesseract_et_ses_deux_langues_sont_installes():
    paquets = _paquets_apt()
    assert {"tesseract-ocr", "tesseract-ocr-fra", "tesseract-ocr-eng"} <= paquets


def test_tesseract_s_installe_sans_les_paquets_recommandes():
    code = _lignes_sans_commentaire(DOCKERFILE)
    assert "apt-get install -y --no-install-recommends" in re.sub(r"\s*\\\n\s*", " ", code)


def test_ffmpeg_est_toujours_installe():
    assert "ffmpeg" in _paquets_apt()


def test_deno_est_toujours_installe():
    assert "releases/download/${DENO_VERSION}/deno-" in DOCKERFILE
    assert "deno --version" in DOCKERFILE


def test_yt_dlp_garde_son_extra_default_pour_le_solveur_de_defis():
    assert re.search(r"^yt-dlp\[default\]", REQUIREMENTS, re.MULTILINE)


def _images_du_compose() -> list[str]:
    return re.findall(r"^\s*image:\s*(\S+)", _lignes_sans_commentaire(COMPOSE), re.MULTILINE)


def test_tous_les_services_partagent_une_seule_image() -> None:
    code = _lignes_sans_commentaire(COMPOSE)
    services = code.split("\nservices:\n", 1)[1]
    noms = re.findall(r"^  ([a-z][\w-]*):\s*$", services, re.MULTILINE)
    assert noms, "aucun service lu dans compose.yml"
    # Chaque service reprend l'ancre de l'atelier et ne déclare pas d'image à lui.
    assert services.count("<<: *atelier") == len(noms)
    assert len(_images_du_compose()) == 1


def test_l_etiquette_de_l_image_a_change_avec_le_dockerfile():
    (image,) = _images_du_compose()
    # Attendu en dur : l'étiquette d'avant (`2026-11-14-pillow13`) gardait l'image sans Tesseract.
    assert image == "reco-atelier:2026-12-01-bandeaux"
