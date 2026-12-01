"""Tests de `tools/cadres_bandeaux.py` : le repérage des cadres et la préparation des images.

Chaque constante de la mesure a son cas à la frontière : un cran de moins passe, un cran de plus
(ou une comparaison large au lieu de stricte) change le résultat. Les bandes sont fabriquées ici,
en mémoire, avec des rectangles de couleur unie ; aucune image réelle de l'émission.

Les attendus sont écrits en dur. Ceux de `_binaire` ont été calculés une fois par le code numpy de
la mesure, un autre code que celui testé ; le test d'équivalence complet est dans
`test_cadres_equivalence.py`.
"""
from __future__ import annotations

import pytest
from PIL import Image, ImageChops, ImageDraw

import cadres_bandeaux as cb

L, H = 1024, 116
ROUGE = (230, 40, 40)
ROSE = (231, 120, 150)
VIOLET = (150, 50, 200)
BLANC = (255, 255, 255)


def _bande(rectangles=(), contours=(), largeur=L, hauteur=H) -> bytes:
    """Une bande noire ; `rectangles` : ((x0, y0, x1, y1), couleur) pleins, `contours` : tracés après."""
    image = Image.new("RGB", (largeur, hauteur), (0, 0, 0))
    dessin = ImageDraw.Draw(image)
    for boite, couleur in rectangles:
        dessin.rectangle(boite, fill=couleur)
    for boite, couleur in contours:
        dessin.rectangle(boite, outline=couleur)
    return image.tobytes()


# --- les boîtes -----------------------------------------------------------------------------
def test_le_titre_rouge_et_l_acces_violet_sont_reperes_avec_leurs_bornes_incluses():
    octets = _bande([((100, 10, 499, 40), ROUGE), ((100, 42, 399, 70), VIOLET)])
    assert cb.boites(octets, L, H) == ((10, 40, 100, 499), (42, 70, 100, 399))


def test_une_bande_sans_cadre_ne_donne_rien():
    octets = _bande()
    assert cb.boites(octets, L, H) == (None, None)
    assert cb.preparer(octets, L, H) == (None, None)


def test_un_cadre_violet_seul_ne_suffit_pas():
    octets = _bande([((100, 42, 399, 70), VIOLET)])
    assert cb.boites(octets, L, H) == (None, None)
    assert cb.preparer(octets, L, H) == (None, None)


def test_une_taille_qui_ne_correspond_pas_aux_octets_est_refusee():
    with pytest.raises(ValueError):
        cb.boites(b"abc", L, H)
    with pytest.raises(ValueError):
        cb.preparer(b"abc", L, H)


def test_le_cadre_rouge_l_emporte_sur_le_rose_clair_meme_plus_haut():
    octets = _bande([((100, 5, 499, 15), ROSE), ((100, 50, 499, 60), ROUGE)])
    assert cb.boites(octets, L, H)[0] == (50, 60, 100, 499)


def test_seul_le_premier_paquet_de_lignes_est_retenu():
    octets = _bande([((100, 10, 499, 20), ROUGE), ((100, 26, 499, 36), ROUGE)])  # 5 lignes vides
    assert cb.boites(octets, L, H)[0] == (10, 20, 100, 499)


# --- les couleurs : chaque frontière, un cran de part et d'autre ----------------------------
# Un cadre fait de deux blocs séparés par deux lignes vides (écart 3) : le rouge les joint
# (fin 40), le rose clair les sépare (fin 30). La fin dit donc quel masque a reconnu la couleur.
def _fin_du_titre(couleur):
    octets = _bande([((100, 10, 499, 30), couleur), ((100, 33, 499, 40), couleur)])
    titre = cb.boites(octets, L, H)[0]
    return titre and titre[1]


@pytest.mark.parametrize("couleur, fin", [
    ((230, 40, 40), 40),
    ((201, 40, 40), 40), ((200, 40, 40), None),       # R > 200
    ((230, 89, 40), 40), ((230, 90, 40), 30),         # V < 90 (sinon le rose clair le prend)
    ((230, 40, 129), 40), ((230, 40, 130), 30),       # B < 130
    ((216, 85, 40), 40), ((215, 85, 40), 30),         # R - V > 130
])
def test_les_seuils_du_rouge_du_titre(couleur, fin):
    assert _fin_du_titre(couleur) == fin


@pytest.mark.parametrize("couleur, fin", [
    ((201, 80, 150), 30), ((200, 80, 150), None),     # R > 200
    ((245, 129, 150), 30), ((245, 130, 150), None),   # V < 130
    ((231, 120, 150), 30), ((230, 120, 150), None),   # R - V > 110
    ((230, 80, 199), 30), ((230, 80, 200), None),     # B < 200
])
def test_les_seuils_du_rose_clair_du_titre(couleur, fin):
    assert _fin_du_titre(couleur) == fin


def _repere_sans_zone(octets):
    """Les boîtes du repérage seul : `boites` ne cherche pas l'accès sous un titre trop petit pour être lu, et ces
    tests de seuils du violet dessinent des titres de 10 lignes."""
    return cb._repere(cb._bande(octets, L, H))


def _acces(couleur):
    octets = _bande([((100, 10, 499, 20), ROUGE), ((100, 25, 399, 35), couleur)])
    return _repere_sans_zone(octets)[1]


@pytest.mark.parametrize("couleur, trouve", [
    ((150, 50, 200), True),
    ((101, 50, 200), True), ((100, 50, 200), False),  # R > 100
    ((150, 129, 200), True), ((150, 130, 231), False),  # V < 130
    ((150, 50, 121), True), ((150, 49, 120), False),  # B > 120
    ((150, 60, 131), True), ((150, 60, 130), False),  # B - V > 70
])
def test_les_seuils_du_violet_de_l_acces(couleur, trouve):
    assert (_acces(couleur) is not None) == trouve


# --- les lignes, les colonnes, les écarts ---------------------------------------------------
def _bloc(couleur, n):
    """Un bloc de couleur de `n` pixels de large, sur les lignes 10 à 20."""
    return ((100, 10, 99 + n, 20), couleur)


@pytest.mark.parametrize("couleur", [ROUGE, ROSE])
def test_une_ligne_du_titre_compte_au_dela_de_25_pixels(couleur):
    assert cb.boites(_bande([_bloc(couleur, 26)]), L, H)[0] == (10, 20, 100, 125)
    assert cb.boites(_bande([_bloc(couleur, 25)]), L, H)[0] is None


def test_une_ligne_de_l_acces_compte_au_dela_de_25_pixels():
    titre = ((100, 10, 499, 20), ROUGE)
    assert _repere_sans_zone(_bande([titre, ((100, 25, 125, 35), VIOLET)]))[1] == (25, 35, 100, 125)
    assert _repere_sans_zone(_bande([titre, ((100, 25, 124, 35), VIOLET)]))[1] is None


@pytest.mark.parametrize("largeur, mini", [(400, 15), (1200, 30)])
def test_le_seuil_de_ligne_suit_la_largeur_avec_un_plancher_de_15(largeur, mini):
    plein = _bande([((10, 10, 9 + mini + 1, 20), ROUGE)], largeur=largeur)
    juste = _bande([((10, 10, 9 + mini, 20), ROUGE)], largeur=largeur)
    assert cb.boites(plein, largeur, H)[0] == (10, 20, 10, 9 + mini + 1)
    assert cb.boites(juste, largeur, H)[0] is None


def test_une_colonne_compte_au_dela_de_3_pixels():
    base = ((100, 10, 139, 15), ROUGE)
    sans = _bande([base, ((200, 10, 200, 12), ROUGE)])   # 3 pixels dans la colonne 200
    avec = _bande([base, ((200, 10, 200, 13), ROUGE)])   # 4 pixels
    assert cb.boites(sans, L, H)[0] == (10, 15, 100, 139)
    assert cb.boites(avec, L, H)[0] == (10, 15, 100, 200)


def test_un_cadre_de_trois_lignes_n_a_aucune_colonne():
    assert cb.boites(_bande([((100, 10, 139, 12), ROUGE)]), L, H)[0] is None
    assert cb.boites(_bande([((100, 10, 139, 13), ROUGE)]), L, H)[0] == (10, 13, 100, 139)


@pytest.mark.parametrize("couleur, debut, fin", [
    (ROUGE, 33, 40), (ROUGE, 34, 30),     # écart toléré : 3 (deux lignes vides passent, trois coupent)
    (ROSE, 31, 38), (ROSE, 32, 30),       # écart toléré : 1 (aucune ligne vide ne coupe, une coupe)
])
def test_l_ecart_tolere_entre_lignes_d_un_cadre_de_titre(couleur, debut, fin):
    octets = _bande([((100, 10, 499, 30), couleur), ((100, debut, 499, debut + 7), couleur)])
    assert cb.boites(octets, L, H)[0][1] == fin


@pytest.mark.parametrize("debut, fin", [(33, 40), (34, 30)])
def test_l_ecart_tolere_entre_lignes_d_un_cadre_d_acces(debut, fin):
    octets = _bande([((100, 10, 499, 20), ROUGE), ((100, 20, 399, 30), VIOLET),
                     ((100, debut, 399, debut + 7), VIOLET)])
    assert _repere_sans_zone(octets)[1][1] == fin


def test_le_violet_se_cherche_des_la_derniere_ligne_du_titre_incluse():
    # Violet à droite du titre, de la ligne 10 à 50 : seule la ligne 30 (dernière du titre) et celles d'après comptent.
    octets = _bande([((100, 10, 499, 30), ROUGE), ((600, 10, 900, 50), VIOLET)])
    assert cb.boites(octets, L, H)[1] == (30, 50, 600, 900)


def test_le_violet_au_dessus_de_la_fin_du_titre_est_ignore():
    octets = _bande([((100, 20, 499, 30), ROUGE), ((100, 2, 399, 8), VIOLET), ((100, 42, 399, 60), VIOLET)])
    assert _repere_sans_zone(octets)[1] == (42, 60, 100, 399)
    assert _repere_sans_zone(_bande([((100, 20, 499, 30), ROUGE), ((100, 2, 399, 8), VIOLET)]))[1] is None


# --- Otsu ------------------------------------------------------------------------------------
def _histo(valeurs: dict[int, int]) -> list[int]:
    histo = [0] * 256
    for valeur, n in valeurs.items():
        histo[valeur] = n
    return histo


@pytest.mark.parametrize("valeurs, seuil", [
    ({40: 1, 200: 1}, 40),                 # tout seuil de 40 à 199 sépare : le premier l'emporte
    ({10: 2, 100: 1, 200: 1}, 10),
    ({10: 1, 100: 1, 200: 2}, 100),
    ({0: 5}, 128), ({255: 5}, 128), ({77: 5}, 128),   # image uniforme : rien à séparer
])
def test_seuil_d_otsu(valeurs, seuil):
    assert cb._otsu(_histo(valeurs)) == seuil


# --- le noir et blanc franc : seuil après l'agrandissement, marge, strict --------------------
def test_le_seuil_est_calcule_apres_l_agrandissement():
    canal = Image.new("L", (8, 4), 40)
    canal.paste(255, (4, 0, 8, 4))
    sortie = cb._binaire(canal)
    assert sortie.size == (48, 36)
    octets = sortie.tobytes()
    assert list(octets[18 * 48:19 * 48]) == [255] * 24 + [0] * 12 + [255] * 12   # Otsu à 105 (à 40 avant)
    assert set(octets[:12 * 48]) == {255}                                         # marge du haut


def test_le_reechantillonnage_est_lanczos():
    # Deux traits d'un pixel inégalement espacés : Lanczos les rend larges de 5 pixels, bicubique de 3.
    canal = Image.new("L", (8, 2), 40)
    for x in (3, 6):
        canal.paste(255, (x, 0, x + 1, 2))
    ligne = cb._binaire(canal).tobytes()[15 * 48:16 * 48]
    assert list(ligne) == [255] * 20 + [0] * 5 + [255] * 4 + [0] * 5 + [255] * 14


@pytest.mark.parametrize("valeur, centre", [(127, 255), (128, 255), (129, 0)])
def test_une_image_uniforme_se_seuille_a_128_strictement(valeur, centre):
    sortie = cb._binaire(Image.new("L", (2, 2), valeur))
    assert sortie.getpixel((15, 15)) == centre


# --- la zone lue : retraits, taille minimale, marge ------------------------------------------
def _noir(image):
    """Cadre englobant des pixels noirs (le texte) d'une image prête à lire."""
    return ImageChops.invert(image).getbbox()


def test_les_retraits_de_la_zone_du_titre():
    # Un contour blanc sur les bords exacts de la zone (x 104 à 495, y 13 à 37). Deux lignes
    # dedans, pour le minimum des canaux : une verte pure (un canal à 255, minimum 0), qui ne doit
    # pas ressortir, et une cyan (même rouge que le cadre, minimum 230), qui doit ressortir.
    octets = _bande([((100, 10, 499, 40), ROUGE)],
                    [((104, 13, 495, 37), BLANC), ((106, 25, 493, 25), (0, 255, 0)),
                     ((106, 20, 493, 20), (230, 255, 255))])
    assert cb.boites(octets, L, H)[0] == (10, 40, 100, 499)
    titre, acces = cb.preparer(octets, L, H)
    assert acces is None and titre.mode == "L"
    assert titre.size == (392 * 3 + 24, 25 * 3 + 24)
    assert _noir(titre) == (12, 12, 12 + 392 * 3, 12 + 25 * 3)
    octets_titre = titre.tobytes()
    for ligne_source, attendu in ((16, 255), (25, 255), (20, 0)):   # cadre, trait vert, trait cyan
        ligne = 12 + (ligne_source - 13) * 3 + 1
        assert set(octets_titre[ligne * titre.width + 30:ligne * titre.width + 1170]) == {attendu}


def test_les_retraits_de_la_zone_de_l_acces():
    octets = _bande([((100, 10, 499, 40), ROUGE), ((100, 42, 399, 70), VIOLET)],
                    [((103, 44, 396, 68), BLANC)])
    titre, acces = cb.preparer(octets, L, H)
    assert acces.size == (294 * 3 + 24, 25 * 3 + 24)
    assert _noir(acces) == (12, 12, 12 + 294 * 3, 12 + 25 * 3)


@pytest.mark.parametrize("bas, lu", [(20, False), (21, True)])
def test_une_zone_de_titre_de_moins_de_6_pixels_de_haut_n_est_pas_lue(bas, lu):
    octets = _bande([((100, 10, 499, bas), ROUGE), ((100, 24, 399, 40), VIOLET)])
    titre, acces = cb.preparer(octets, L, H)
    if lu:
        assert titre.size == (392 * 3 + 24, 6 * 3 + 24) and acces is not None
    else:
        assert (titre, acces) == (None, None)       # l'accès n'est pas lu non plus


@pytest.mark.parametrize("bas, cherche", [(15, False), (20, False), (21, True)])
def test_l_acces_n_est_pas_cherche_sous_un_titre_de_4_a_6_lignes_comme_dans_la_reference(bas, cherche):
    """Sur les vraies bandes (une lueur rouge de 4 à 6 lignes), la référence s'arrête avant de chercher l'accès : la
    boîte de l'accès est `None`, alors qu'un cadre violet est bien là (rejeu du 1/12/2026 : 4 écarts sur 854 bandes)."""
    octets = _bande([((100, 10, 499, bas), ROUGE), ((100, 24, 399, 40), VIOLET)])
    titre, acces = cb.boites(octets, L, H)
    assert titre == (10, bas, 100, 499)
    assert (acces == (24, 40, 100, 399)) if cherche else (acces is None)


@pytest.mark.parametrize("bas, lu", [(50, False), (51, True)])
def test_une_zone_d_acces_de_moins_de_6_pixels_de_haut_n_est_pas_lue(bas, lu):
    octets = _bande([((100, 10, 499, 40), ROUGE), ((100, 42, 399, bas), VIOLET)])
    titre, acces = cb.preparer(octets, L, H)
    assert titre is not None
    assert (acces is not None) == lu
    if lu:
        assert acces.size == (294 * 3 + 24, 6 * 3 + 24)
