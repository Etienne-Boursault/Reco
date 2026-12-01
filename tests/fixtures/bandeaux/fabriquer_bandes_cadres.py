"""Fabrique les bandes de `tests/fixtures/bandeaux/bandes_cadres/*.png` (python fabriquer_bandes_cadres.py [dossier]).

Décision du 1/12/2026 : aucune image réelle de l'émission dans le dépôt. Ces bandes de 1024 x 116 pixels sont
dessinées : fond sombre, cadres rouge, rose clair et violet aux couleurs des seuils de `tools/cadres_bandeaux.py`,
texte blanc en Bebas Neue (licence OFL, `src/fonts/og/`).

Le test d'équivalence lit les PNG versés, pas ce script : le dessin du texte dépend de la version de FreeType, pas
le décodage d'un PNG. Régénérer les bandes change leurs pixels, donc les empreintes écrites dans
`tests/test_cadres_equivalence.py`, à recalculer alors par le code de référence.
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

RACINE = Path(__file__).resolve().parents[3]
POLICE = RACINE / "src" / "fonts" / "og" / "bebas-neue-latin-400-normal.woff"
L, H = 1024, 116
FOND = (24, 20, 30)
BLANC = (255, 255, 255)
ROUGE = (230, 40, 40)
ROSE_CLAIR = (255, 70, 135)  # ni rouge (B >= 130) ni violet (B - V <= 70)
ROSE_MAGENTA = (255, 50, 160)  # le rose réel passe aussi le masque violet : le violet est cherché dès la ligne du titre
VIOLET = (150, 50, 200)
CARTON = (235, 235, 235)  # cadre d'accès pas encore coloré (image d'entrée)


def _cadre(dessin, x, y, hauteur, texte, taille, fond, encre=BLANC):
    police = ImageFont.truetype(str(POLICE), taille)
    gauche, haut, droite, bas = police.getbbox(texte)
    largeur = droite - gauche + 24
    dessin.rectangle((x, y, x + largeur, y + hauteur), fill=fond)
    dessin.text((x + 12 - gauche, y + (hauteur - (bas - haut)) // 2 - haut), texte, font=police, fill=encre)
    return y + hauteur


def _bande(titre, acces, fond_titre=ROUGE, fond_acces=VIOLET, encre_acces=BLANC):
    image = Image.new("RGB", (L, H), FOND)
    dessin = ImageDraw.Draw(image)
    bas = _cadre(dessin, 120, 12, 40, titre, 34, fond_titre) if titre else 0
    if acces:
        _cadre(dessin, 150, bas + 2, 30, acces, 24, fond_acces, encre_acces)
    return image


BANDES = {
    "rouge-violet-court": lambda: _bande("BIGFLO & OLI", "DISPONIBLE SUR ARTE"),
    "rouge-violet-tiret": lambda: _bande("MOLIÈRE - SPECTACLE", "AU THÉÂTRE"),
    "rose-clair": lambda: _bande("PIERRE HILLAIRET - JOUR DE PLUIE", "SPECTACLE DISPONIBLE SUR PARIS", ROSE_CLAIR),
    "rose-magenta": lambda: _bande("PIERRE HILLAIRET - JOUR DE PLUIE", "SPECTACLE DISPONIBLE SUR PARIS", ROSE_MAGENTA),
    "acces-absent": lambda: _bande("NARDWUAR", None),
    "entree-acces-blanc": lambda: _bande("BIGFLO & OLI", "DISPONIBLE SUR ARTE", fond_acces=CARTON, encre_acces=FOND),
    "sans-cadre": lambda: _bande(None, None),
}


if __name__ == "__main__":
    sortie = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "bandes_cadres"
    sortie.mkdir(parents=True, exist_ok=True)
    for nom, fabrique in BANDES.items():
        fabrique().save(sortie / f"{nom}.png", optimize=True)
