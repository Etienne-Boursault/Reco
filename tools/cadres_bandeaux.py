"""Repérage des cadres d'un bandeau et préparation des images à lire (Pillow seul, sans numpy).

Le bandeau de l'émission est un cadre rouge (le titre) surmontant un cadre violet (l'accès :
« DISPONIBLE SUR ARTE », « AU THÉÂTRE »…). Lire la bande entière en gris donne du bruit ; lire
chaque cadre recadré, en noir et blanc franc, agrandi trois fois, donne des titres justes : sur
77 bandeaux de trois épisodes, 73 exacts avec cette méthode (1/12/2026, variante « V3p » de la
mesure), contre 20 pour la lecture de la bande entière en gris.

Ce module est pur : il prend les octets RVB de la bande et rend deux images « L » prêtes pour
Tesseract (texte noir sur fond blanc, marge de 12 pixels), ou `None`. Il ne lance rien et ne lit
aucun fichier. Les constantes ci-dessous sont celles de la mesure : chacune change les lectures,
aucune ne se déplace sans rejouer la mesure.

Pas de numpy : il n'est pas déclaré dans `tools/requirements.txt`, et le déclarer changerait
l'étiquette de l'image de la V1 (« F13 »). Les opérations de la mesure ont un équivalent exact
dans Pillow : `point` et `ImageChops` pour les masques, `darker` pour le minimum des canaux, les
octets d'un masque pour les comptes, `histogram` pour Otsu, le même rééchantillonnage Lanczos.

Une copie de ce module vit dans l'autre dépôt (`tests/test_copies_v2.py` en garde l'empreinte) :
une correction se porte des deux côtés.
"""
from __future__ import annotations

import math

from PIL import Image, ImageChops, ImageOps

AGRANDISSEMENT = 3
MARGE = 12            # pixels blancs autour de l'image donnée à Tesseract
SEUIL_UNIFORME = 128  # seuil d'une image d'une seule valeur : rien à séparer
COLONNE_MIN = 3       # une colonne compte au-delà de ce nombre de pixels du masque (strict)
TAILLE_MIN = 6        # une zone de moins de 6 pixels de haut ou de large n'est pas lue
ECART_ROUGE = ECART_VIOLET = 3  # écart toléré entre deux lignes du masque d'un même cadre
ECART_ROSE = 1

# Zone lue : retrait (haut, bas, gauche, droite) compté depuis les bornes de la boîte, la borne
# basse et la borne droite étant celles d'une tranche (exclues), comme dans la mesure.
RETRAIT_TITRE = (3, 2, 4, 3)
RETRAIT_ACCES = (2, 1, 3, 2)

Boite = tuple[int, int, int, int]  # (y0, y1, x0, x1), bornes incluses


def _sup(canal: Image.Image, borne: int) -> Image.Image:
    return canal.point(lambda v: 255 if v > borne else 0)


def _inf(canal: Image.Image, borne: int) -> Image.Image:
    return canal.point(lambda v: 255 if v < borne else 0)


def _et(*masques: Image.Image) -> Image.Image:
    resultat = masques[0]
    for masque in masques[1:]:
        resultat = ImageChops.darker(resultat, masque)
    return resultat


def _rouge(r, v, b):
    """Rouge du titre : R > 200, V < 90, B < 130, R - V > 130."""
    return _et(_sup(r, 200), _inf(v, 90), _inf(b, 130), _sup(ImageChops.subtract(r, v), 130))


def _rose(r, v, b):
    """Rose clair (repli du titre) : R > 200, V < 130, R - V > 110, B < 200."""
    return _et(_sup(r, 200), _inf(v, 130), _sup(ImageChops.subtract(r, v), 110), _inf(b, 200))


def _violet(r, v, b):
    """Violet de l'accès : B - V > 70, R > 100, V < 130, B > 120."""
    return _et(_sup(ImageChops.subtract(b, v), 70), _sup(r, 100), _inf(v, 130), _sup(b, 120))


def _comptes(masque: Image.Image) -> list[int]:
    """Nombre de pixels du masque (0 ou 255) sur chaque ligne."""
    octets, largeur = masque.tobytes(), masque.width
    return [octets[i:i + largeur].count(255) for i in range(0, len(octets), largeur)]


def _boite(masque: Image.Image, ymin: int, mini: int, ecart: int) -> Boite | None:
    """Premier paquet de lignes contiguës du masque, à partir de la ligne `ymin` (incluse).

    Une ligne compte au-delà de `mini` pixels (strict) ; deux lignes sont du même paquet quand
    leur écart ne dépasse pas `ecart`. Les colonnes se comptent sur les lignes du paquet.
    """
    lignes = [y for y, n in enumerate(_comptes(masque)) if n > mini and y >= ymin]
    if not lignes:
        return None
    fin = lignes[0]
    for y in lignes[1:]:
        if y - fin > ecart:
            break
        fin = y
    y0 = lignes[0]
    bande = masque.crop((0, y0, masque.width, fin + 1)).transpose(Image.Transpose.TRANSPOSE)
    colonnes = [x for x, n in enumerate(_comptes(bande)) if n > COLONNE_MIN]
    if not colonnes:
        return None
    return y0, fin, colonnes[0], colonnes[-1]


def _repere(bande: Image.Image) -> tuple[Boite | None, Boite | None]:
    """Boîtes du cadre du titre (rouge, à défaut rose clair) et du cadre d'accès sous lui."""
    r, v, b = bande.split()
    mini = max(15, bande.width // 40)  # 25 pour la bande de 1024
    titre = _boite(_rouge(r, v, b), 0, mini, ECART_ROUGE) or _boite(_rose(r, v, b), 0, mini, ECART_ROSE)
    if titre is None:
        return None, None
    # Le violet se cherche à partir de la dernière ligne du titre, incluse.
    return titre, _boite(_violet(r, v, b), titre[1], mini, ECART_VIOLET)


def _otsu(histogramme: list[int]) -> int:
    """Seuil d'Otsu d'un histogramme de 256 valeurs, au même ordre de calculs que la mesure.

    Le premier maximum l'emporte ; une image d'une seule valeur donne `SEUIL_UNIFORME`.
    """
    total = float(sum(histogramme))
    cumuls = []
    poids = moyenne = 0.0
    for i, n in enumerate(histogramme):
        p = n / total
        poids += p
        moyenne += p * i
        cumuls.append((poids, moyenne))
    meilleur, seuil = -math.inf, SEUIL_UNIFORME
    for i, (w, m) in enumerate(cumuls):
        denominateur = w * (1 - w)
        if denominateur == 0:
            # raccourci : 0/0 (nan chez numpy, ignoré par son nanargmax) ; l'égalité avec numpy tient tant que les
            # sommes restent exactes en flottant, très au-delà de la taille d'une bande (1024 x 116 agrandie par 3).
            continue
        ecart = moyenne * w - m
        s = ecart * ecart / denominateur
        if s > meilleur:
            meilleur, seuil = s, i
    return seuil


def _binaire(canal: Image.Image) -> Image.Image:
    """Texte clair sur cadre foncé -> texte noir sur fond blanc, agrandi, avec une marge.

    Le seuil est calculé après l'agrandissement ; un pixel strictement au-dessus devient noir.
    """
    grand = canal.resize((canal.width * AGRANDISSEMENT, canal.height * AGRANDISSEMENT),
                         Image.Resampling.LANCZOS)
    seuil = _otsu(grand.histogram())
    return ImageOps.expand(grand.point(lambda v: 0 if v > seuil else 255), MARGE, fill=255)


def _cadre(boite: Boite, retrait: tuple[int, int, int, int]) -> tuple[int, int, int, int] | None:
    """Le rectangle lu (pour `crop`), ou `None` s'il a moins de `TAILLE_MIN` pixels de haut ou de large."""
    y0, y1, x0, x1 = boite
    haut, bas, gauche, droite = retrait
    cadre = (x0 + gauche, y0 + haut, x1 - droite, y1 - bas)
    if cadre[3] - cadre[1] < TAILLE_MIN or cadre[2] - cadre[0] < TAILLE_MIN:
        return None
    return cadre


def _zone(canal: Image.Image, boite: Boite, retrait: tuple[int, int, int, int]) -> Image.Image | None:
    """La zone lue d'un cadre, ou `None` si elle a moins de `TAILLE_MIN` pixels de haut ou de large."""
    cadre = _cadre(boite, retrait)
    return None if cadre is None else _binaire(canal.crop(cadre))


def _bande(octets: bytes, largeur: int, hauteur: int) -> Image.Image:
    """Les octets RVB d'une bande ; une taille qui ne correspond pas lève `ValueError`."""
    return Image.frombytes("RGB", (largeur, hauteur), octets)


def boites(octets: bytes, largeur: int, hauteur: int) -> tuple[Boite | None, Boite | None]:
    """Les boîtes `(y0, y1, x0, x1)` du cadre du titre et du cadre d'accès, ou `None`.

    Sans cadre de titre, aucune des deux ; l'accès se cherche sous le titre, et pas sous un titre dont la zone lue est
    trop petite (une lueur rouge de 4 à 6 lignes) : comme la référence de la mesure, qui s'arrête avant de le chercher
    (rejeu du 1/12/2026 : 4 bandes sur 854 donnaient sinon une boîte d'accès que la référence ne note pas).
    """
    titre, acces = _repere(_bande(octets, largeur, hauteur))
    if titre is not None and _cadre(titre, RETRAIT_TITRE) is None:
        acces = None
    return titre, acces


def preparer(octets: bytes, largeur: int, hauteur: int) -> tuple[Image.Image | None, Image.Image | None]:
    """Les images du titre et de l'accès, prêtes pour Tesseract (texte noir sur fond blanc).

    `(None, None)` quand il n'y a rien à lire : pas de cadre de titre, ou zone du titre trop
    petite. L'accès est `None` seul quand il manque ou que sa zone est trop petite.
    """
    bande = _bande(octets, largeur, hauteur)
    titre, acces = _repere(bande)
    if titre is None:
        return None, None
    r, v, b = bande.split()
    minimum = ImageChops.darker(ImageChops.darker(r, v), b)
    image_titre = _zone(minimum, titre, RETRAIT_TITRE)
    if image_titre is None:
        return None, None
    return image_titre, acces and _zone(minimum, acces, RETRAIT_ACCES)
