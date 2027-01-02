"""Tests de `tools/bandeaux.py` (PR-BANDEAUX, B1, 30/11/2026) : les fonctions pures des bandeaux.

Les attendus sont écrits en dur (F6). La fixture `lectures-s6e11.json` a la forme des lectures de
Tesseract sur un épisode, avec 24 bandeaux et des secondes de bruit : lettres coupées, casse, accents
perdus, répétitions. Ses titres et ses noms sont inventés (PR sans données, tranche 6c, 31/12/2026).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import bandeaux as bd

FIXTURE = Path(__file__).parent / "fixtures" / "bandeaux" / "lectures-s6e11.json"


# --- part_rose ----------------------------------------------------------------------------------
def _image(largeur: int, hauteur: int, pixel=(0, 0, 0), *, sauf: dict | None = None) -> bytes:
    """Image RVB uniforme, avec quelques pixels `{(x, y): (r, g, b)}` différents."""
    sauf = sauf or {}
    return b"".join(bytes(sauf.get((x, y), pixel)) for y in range(hauteur) for x in range(largeur))


def test_part_rose_toute_l_image_rose_donne_mille():
    assert bd.part_rose(_image(16, 16, (200, 50, 100)), 16, 16) == 1000


def test_part_rose_une_image_noire_donne_zero():
    assert bd.part_rose(_image(16, 16), 16, 16) == 0


@pytest.mark.parametrize("pixel,rose", [
    ((171, 89, 130), True),    # juste au seuil : rouge 171, vert 89, rouge - bleu 41
    ((170, 50, 100), False),   # rouge 170 : pas > 170
    ((200, 90, 100), False),   # vert 90 : pas < 90
    ((200, 50, 160), False),   # rouge - bleu = 40 : pas > 40
    ((200, 50, 159), True),    # rouge - bleu = 41
    ((255, 0, 255), False),    # magenta : rouge - bleu = 0
])
def test_part_rose_aux_seuils(pixel, rose):
    assert bd.part_rose(_image(16, 16, pixel), 16, 16) == (1000 if rose else 0)


def test_part_rose_n_echantillonne_qu_un_pixel_sur_pas():
    rose = (200, 50, 100)
    # 16 x 16, pas 8 : quatre pixels mesurés, en (0,0), (8,0), (0,8) et (8,8).
    assert bd.part_rose(_image(16, 16, sauf={(1, 1): rose, (7, 7): rose}), 16, 16) == 0
    assert bd.part_rose(_image(16, 16, sauf={(8, 8): rose}), 16, 16) == 250
    assert bd.part_rose(_image(16, 16, sauf={(8, 8): rose, (0, 0): rose}), 16, 16) == 500


def test_part_rose_pas_donne_le_pas_en_largeur_et_en_hauteur():
    rose = (200, 50, 100)
    # pas 1 : tous les pixels comptent ; un seul rose sur 16 x 16 = 256 pixels : 3 pour mille.
    assert bd.part_rose(_image(16, 16, sauf={(1, 1): rose}), 16, 16, pas=1) == 3


def test_part_rose_une_taille_qui_n_est_pas_un_multiple_du_pas():
    # 17 x 9, pas 8 : colonnes 0, 8, 16 et lignes 0, 8 : six pixels mesurés, dont les plus éloignés.
    rose = (200, 50, 100)
    assert bd.part_rose(_image(17, 9, sauf={(16, 8): rose}), 17, 9) == 166
    assert bd.part_rose(_image(17, 9, sauf={(15, 8): rose, (16, 7): rose}), 17, 9) == 0


def test_part_rose_sur_la_bande_de_1024_par_116():
    # Un pixel sur huit : 128 colonnes x 15 lignes = 1 920 pixels ; 96 roses font 50 pour mille.
    rose = (200, 50, 100)
    sauf = {(8 * i, 0): rose for i in range(96)}
    assert bd.part_rose(_image(1024, 116, sauf=sauf), 1024, 116) == 50


def test_part_rose_refuse_des_octets_qui_ne_font_pas_la_taille_annoncee():
    with pytest.raises(ValueError, match="octets"):
        bd.part_rose(b"\x00" * 10, 16, 16)
    with pytest.raises(ValueError, match="octets"):
        bd.part_rose(_image(16, 16) + b"\x00", 16, 16)


def test_part_rose_refuse_une_taille_ou_un_pas_nuls():
    with pytest.raises(ValueError, match="taille"):
        bd.part_rose(b"", 0, 16)
    with pytest.raises(ValueError, match="pas"):
        bd.part_rose(_image(16, 16), 16, 16, pas=0)


# --- secondes_a_lire ----------------------------------------------------------------------------
def test_secondes_a_lire_garde_la_seconde_et_ses_deux_voisines():
    assert bd.secondes_a_lire([0, 0, 25, 0, 0, 0, 30, 0]) == {1, 2, 3, 5, 6, 7}


def test_secondes_a_lire_seuil_inclus_et_juste_en_dessous():
    assert bd.secondes_a_lire([0, 0, 20, 0, 0]) == {1, 2, 3}
    assert bd.secondes_a_lire([0, 0, 19, 0, 0]) == set()
    assert bd.secondes_a_lire([0, 0, 10, 0, 0], seuil=10) == {1, 2, 3}


def test_secondes_a_lire_borne_a_l_episode():
    assert bd.secondes_a_lire([30, 0, 0]) == {0, 1}
    assert bd.secondes_a_lire([0, 0, 30]) == {1, 2}
    assert bd.secondes_a_lire([30]) == {0}


def test_secondes_a_lire_accepte_un_dictionnaire_et_ses_trous():
    assert bd.secondes_a_lire({0: 0, 1: 0, 2: 40, 3: 5}) == {1, 2, 3}
    # Une seconde absente du dictionnaire vaut zéro ; la dernière seconde connue borne l'épisode.
    assert bd.secondes_a_lire({10: 25, 12: 0}) == {9, 10, 11}
    assert bd.secondes_a_lire({5: 30}) == {4, 5}
    assert bd.secondes_a_lire({}) == set()
    assert bd.secondes_a_lire([]) == set()


# --- analyser -----------------------------------------------------------------------------------
def test_analyser_prend_la_ligne_au_dessus_de_la_ligne_d_acces():
    texte = "es, | 7\nDOCTEUR GIROUETTE\nDISPONIBLE SUR TOUTES LES BONNES PLATEFORMES DEVOL\n"
    assert bd.analyser(texte) == ("DOCTEUR GIROUETTE",
                                  "DISPONIBLE SUR TOUTES LES BONNES PLATEFORMES DEVOL")


def test_analyser_titre_et_acces_sur_une_meme_ligne():
    texte = "KARMA AUCINEMA DEPUIS LE 27 OCTOBRE 2026\nxx\n"
    assert bd.analyser(texte) == ("KARMA", "AUCINEMA DEPUIS LE 27 OCTOBRE 2026")


@pytest.mark.parametrize("acces", [
    "DISPONIBLE SUR ARTE", "DISPONTBLE SUR ARTE", "AU CINEMA", "AU CINÉMA", "AU THÉÂTRE",
    "SPECTACLE DISPONIBLE", "DISPONIBLE EN LIBRAIRIE", "BIENTÔT EN VOD",
])
def test_analyser_reconnait_les_lignes_d_acces(acces):
    assert bd.analyser(f"MON TITRE\n{acces}\n") == ("MON TITRE", acces)


def test_analyser_sans_ligne_d_acces_ou_sans_texte_rend_none():
    assert bd.analyser("MON TITRE\nUNE AUTRE LIGNE\n") is None
    assert bd.analyser("") is None
    assert bd.analyser("\n \n") is None


def test_analyser_ecarte_un_titre_de_moins_de_trois_lettres():
    assert bd.analyser("AB\nDISPONIBLE SUR ARTE\n") is None
    assert bd.analyser("A1 2\nDISPONIBLE SUR ARTE\n") is None
    assert bd.analyser("ABC\nDISPONIBLE SUR ARTE\n") == ("ABC", "DISPONIBLE SUR ARTE")


def test_analyser_cherche_une_autre_ligne_d_acces_apres_un_titre_trop_court():
    assert bd.analyser("AB\nDISPONIBLE SUR X\nKARMA\nAU CINEMA\n") == ("KARMA", "AU CINEMA")


def test_analyser_nettoie_le_titre_des_bords_de_la_bande():
    # Les bribes en minuscules des bords tombent ; la plus longue suite de capitales reste.
    assert bd.analyser("k __ KARMA r.\nAUCINEMA DEPUIS LE 27\n") == ("KARMA", "AUCINEMA DEPUIS LE 27")
    assert bd.analyser("GASPARD VELLOIS- SOIR DE NEIGE,\nSPECTACLE DISPONIBLE\n") == (
        "GASPARD VELLOIS- SOIR DE NEIGE", "SPECTACLE DISPONIBLE")


def test_analyser_retire_les_crochets_du_titre_et_de_l_acces():
    titre, acces = bd.analyser("[MON] TITRE]\nDISPONIBLE [SUR] ARTE\n")
    assert (titre, acces) == ("MON TITRE", "DISPONIBLE SUR ARTE")


def test_analyser_borne_le_titre_et_l_acces_a_120_signes():
    titre, acces = bd.analyser("ABCDEFGHI " * 30 + "\nDISPONIBLE " + "SUR " * 60 + "\n")
    assert len(titre) <= 120 and not titre.endswith(" ")
    assert titre.startswith("ABCDEFGHI ABCDEFGHI")
    assert len(acces) <= 120 and acces.startswith("DISPONIBLE SUR SUR")


def test_analyser_la_ligne_de_l_acces_perd_ses_espaces_en_double():
    assert bd.analyser("MON TITRE\nDISPONIBLE   SUR \t ARTE\n") == ("MON TITRE", "DISPONIBLE SUR ARTE")


# --- regrouper ----------------------------------------------------------------------------------
def _lecture(titre: str, acces: str = "DISPONIBLE SUR ARTE") -> str:
    return f"{titre}\n{acces}\n"


def test_regrouper_deux_lectures_voisines_n_en_font_qu_une():
    lectures = {10: _lecture("KARMA"), 12: _lecture("KARMA"), 13: _lecture("KARMA")}
    assert bd.regrouper(lectures) == [
        {"debut": 10, "fin": 13, "titre": "KARMA", "acces": "DISPONIBLE SUR ARTE"}]


def test_regrouper_au_dela_de_trois_secondes_fait_deux_bandeaux():
    lectures = {10: _lecture("KARMA"), 14: _lecture("KARMA")}   # 4 s après la fin
    assert [(b["debut"], b["fin"]) for b in bd.regrouper(lectures)] == [(10, 10), (14, 14)]
    lectures = {10: _lecture("KARMA"), 13: _lecture("KARMA")}   # 3 s : même bandeau
    assert [(b["debut"], b["fin"]) for b in bd.regrouper(lectures)] == [(10, 13)]


def test_regrouper_deux_titres_differents_voisins_font_deux_bandeaux():
    lectures = {10: _lecture("DOCTEUR FOLAMOUR"), 11: _lecture("RUMOURS NUIT BLANCHE")}
    assert [b["titre"] for b in bd.regrouper(lectures)] == ["DOCTEUR FOLAMOUR", "RUMOURS NUIT BLANCHE"]


def test_regrouper_garde_la_lecture_la_plus_frequente_pas_la_plus_longue():
    lectures = {100: _lecture("TASK"), 101: _lecture("TASK 1"), 102: _lecture("TASK")}
    assert [b["titre"] for b in bd.regrouper(lectures)] == ["TASK"]


def test_regrouper_a_egalite_de_frequence_garde_la_plus_longue():
    lectures = {100: _lecture("TASK"), 101: _lecture("TASK 1")}
    assert [b["titre"] for b in bd.regrouper(lectures)] == ["TASK 1"]


def test_regrouper_l_acces_est_celui_d_une_lecture_du_titre_retenu():
    lectures = {100: _lecture("TASK", "DISPONIBLE SUR HBO"), 101: _lecture("TASK 1", "DISPONIBLE SUR MAX")}
    assert bd.regrouper(lectures) == [
        {"debut": 100, "fin": 101, "titre": "TASK 1", "acces": "DISPONIBLE SUR MAX"}]


def test_regrouper_ecarte_les_secondes_sans_acces_et_les_titres_trop_courts():
    lectures = {1: "du bruit\nencore du bruit\n", 2: _lecture("AB"), 3: ""}
    assert bd.regrouper(lectures) == []
    assert bd.regrouper({}) == []


def test_regrouper_trie_par_seconde_et_rend_des_entiers():
    lectures = {50: _lecture("DOCTEUR FOLAMOUR"), 5: _lecture("HIPPOCRATE")}
    bandeaux = bd.regrouper(lectures)
    assert [b["debut"] for b in bandeaux] == [5, 50]
    assert all(type(b["debut"]) is int and type(b["fin"]) is int for b in bandeaux)


def _fixture() -> dict[int, str]:
    return {int(s): t for s, t in json.loads(FIXTURE.read_text(encoding="utf-8")).items()}


# Vérifiés à la main sur la fixture : (début, fin, titre) de chacun de ses bandeaux, et la ligne d'accès
# de quelques-uns. Le titre est la lecture la plus fréquente de la suite, sinon la plus longue.
S6E11 = [
    (41, 42, "À BRUMA L"),
    (889, 891, "DOCTEUR GIROUETTE"),
    (898, 900, "MURMURES, NUIT CLAIRE AU REFUGE"),
    (950, 952, "EN ESCALE"),
    (1603, 1605, "LA TRAVERSEE DE LOIRE"),
    (2038, 2038, "NEPTUNE"),
    (2675, 2677, "PYTHAGORE +B"),
    (3158, 3161, "UNRULY WANDERERS"),  # 3158 lu « DISPOWIBLE… » (4/12/2026)
    (4029, 4031, "A BARN OF FIREWORKS"),
    (4069, 4071, "BORNE ULTIME"),
    (4128, 4130, "GASPARD VELLOIS- SOIR DE NEIGE"),
    (4393, 4395, "GASPARD VELLOIS- SOIR DE NEIGE"),
    (4428, 4430, "THE WREN"),
    (4460, 4462, "LES MAINS SURTABLE"),
    (4503, 4505, "5 7 LACHAUMIERE"),  # trois lectures différentes : la plus longue
    (4550, 4552, "DEEP HARBOUR LO"),
    (4558, 4560, "TIDE OF WESTFIELD"),
    (4572, 4574, "KILN"),
    (4612, 4614, "LACHAPELLE DE SABLE"),
    (4630, 4632, "CONTES DE BRUME #1 - LA CHAPELLE DE SABLE"),  # le tiret entre deux mots est gardé
    (4708, 4710, "LUCIEN PRV-BAZARORAMA"),  # deux lectures sur trois, sans l'espace
    (4803, 4805, "GRENIERS, NU - CAMILLE BRUN"),
    (4845, 4845, "MARTHE"),
    (4920, 4922, "LA FUGUE DU PÂTRE"),
]


def test_regrouper_sur_s6e11_donne_les_24_bandeaux():
    trouves = [(b["debut"], b["fin"], b["titre"]) for b in bd.regrouper(_fixture())]
    assert trouves == S6E11


def test_regrouper_sur_s6e11_une_seconde_de_bruit_ne_donne_aucun_bandeau():
    lectures = _fixture()
    couvertes = {s for debut, fin, _ in S6E11 for s in range(debut, fin + 1)}
    bruit = {s: t for s, t in lectures.items() if s not in couvertes}
    # Les secondes sans bandeau : 30 de bruit, dont des lectures vides, et les secondes où le titre est
    # illisible (ligne d'accès sans titre) ; aucune ne donne un bandeau.
    assert len(bruit) >= 30
    assert bd.regrouper(bruit) == []
    for seconde, texte in bruit.items():
        assert bd.analyser(texte) is None, seconde


def test_regrouper_sur_s6e11_les_acces_et_les_bornes():
    par_debut = {b["debut"]: b for b in bd.regrouper(_fixture())}
    assert par_debut[889]["acces"] == "DISPONIBLE SUR TOUTES LES BONNES PLATEFORMES DEVOL"
    assert par_debut[4128]["acces"].startswith("\\ SPECTACLE DISPONIBLE")
    assert par_debut[4572]["titre"] == "KILN"
    assert all(len(b["titre"]) <= 120 and "[" not in b["titre"] for b in par_debut.values())
