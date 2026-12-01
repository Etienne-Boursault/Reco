"""Tests de `tools/bandeaux.py` (PR-BANDEAUX, B1) : l'appariement bandeau-carte (D6)."""
from __future__ import annotations

import bandeaux as bd


# --- apparier -----------------------------------------------------------------------------------
def _b(debut: int, titre: str) -> dict:
    return {"debut": debut, "fin": debut + 2, "titre": titre, "acces": "DISPONIBLE SUR ARTE"}


def _c(titre: str, timestamp: str | None, creator: str | None = None) -> dict:
    carte = {"title": titre, "creator": creator}
    if timestamp is not None:
        carte["timestamp"] = timestamp
    return carte


def test_apparier_babel_chaque_carte_garde_son_bandeau():
    bandeaux = [_b(4612, "LA BIBLIOTHEQUE DE BABEL"),                               # 1:16:52
                _b(4630, "Histoires de nuit #1 - La Bibliothèque de Babel")]       # 1:17:10
    cartes = [_c("Histoires de nuit #1 - La Bibliothèque de Babel", "01:17:05"),
              _c("La Bibliothèque de Babel", "01:16:52", "Jorge Luis Borges")]
    assert bd.apparier(bandeaux, cartes) == {0: 1, 1: 0}
    # Même résultat si l'ordre des cartes est inversé.
    assert bd.apparier(bandeaux, cartes[::-1]) == {0: 0, 1: 1}


def test_apparier_babel_avec_les_lectures_reelles_de_tesseract():
    bandeaux = [_b(4612, "LABIBLIOTHEQUE DE BABEL"),
                _b(4630, "HISTOIRES DE NUIT #1 LA BIBLIOTHEQUE DE BABEL")]
    cartes = [_c("Histoires de nuit #1 - La Bibliothèque de Babel", "01:17:05"),
              _c("La Bibliothèque de Babel", "01:16:52", "Jorge Luis Borges")]
    assert bd.apparier(bandeaux, cartes) == {0: 1, 1: 0}


def test_apparier_le_createur_et_le_titre_dans_le_bandeau():
    # « Pierre Hillairet - Jour de pluie » : la carte validée porte « Pierre Hillairet » seul.
    assert bd.apparier([_b(4128, "PIERRE HILLAIRET- JOUR DE PLUIE")],
                       [_c("Pierre Hillairet", "01:08:40")]) == {0: 0}
    assert bd.apparier([_b(4128, "PIERRE HILLAIRET- JOUR DE PLUIE")],
                       [_c("Jour de pluie", "01:08:48", "Pierre Hillairet")]) == {0: 0}
    # « Thomas VDB - Fiascorama » contre « Fiascorama » de Thomas VDB, et contre « créateur - titre ».
    assert bd.apparier([_b(4708, "THOMAS VDB- FIASCORAMA")],
                       [_c("Fiascorama", "01:18:30", "Thomas VDB")]) == {0: 0}
    assert bd.apparier([_b(4708, "THOMAS VDB- FIASCORAMA")],
                       [_c("Fiascorama", "01:18:30")]) == {0: 0}
    # La lecture la plus fréquente de S6-E11 n'a pas d'espace après le tiret.
    assert bd.apparier([_b(4708, "THOMAS VDB-FIASCORAMA")],
                       [_c("Fiascorama", "01:18:30")]) == {0: 0}
    assert bd.apparier([_b(4803, "CHANTIERS, JE DOMINIQUE BLANC")],
                       [_c("Chantiers, je", "01:20:00", "Dominique Blanc")]) == {0: 0}


def test_apparier_le_titre_egal_passe_avant_le_titre_proche():
    # Le bandeau est plus proche en temps de la carte voisine, mais seul le titre égal compte d'abord.
    bandeaux = [_b(4000, "KARMA POLICE")]
    cartes = [_c("Karma", "01:06:40"), _c("Karma Police", "01:07:30")]
    assert bd.apparier(bandeaux, cartes) == {0: 1}


def test_apparier_titres_proches_prend_le_plus_proche_en_temps():
    # « Kaamelot » n'est égal à aucune des deux, proche des deux : la plus proche en temps l'emporte.
    cartes = [_c("Kaamelott", "00:10:50"), _c("Kaamelott", "00:10:20")]
    assert bd.apparier([_b(620, "KAAMELOT")], cartes) == {0: 1}
    assert bd.apparier([_b(620, "KAAMELOT")], cartes[::-1]) == {0: 0}


def test_apparier_titres_egaux_le_plus_proche_en_temps_d_abord():
    cartes = [_c("Fleabag (série)", "00:10:50"), _c("Fleabag série", "00:10:20")]
    assert bd.apparier([_b(620, "FLEABAG SERIE")], cartes) == {0: 1}


def test_apparier_au_dela_de_90_secondes_pas_d_appariement():
    cartes = [_c("Karma", "00:03:20")]
    assert bd.apparier([_b(0, "KARMA")], cartes) == {}          # 200 s
    assert bd.apparier([_b(110, "KARMA")], cartes) == {0: 0}    # 90 s
    assert bd.apparier([_b(109, "KARMA")], cartes) == {}        # 91 s
    assert bd.apparier([_b(291, "KARMA")], cartes) == {}        # 91 s, dans l'autre sens
    assert bd.apparier([_b(290, "KARMA")], cartes) == {0: 0}


def test_apparier_deux_bandeaux_pour_une_carte_un_seul_apparie():
    # Les deux bandeaux sont à moins de 90 s de la carte : le plus proche en temps la garde.
    bandeaux = [_b(4393, "PIERRE HILLAIRET- JOUR DE PLUIE"), _b(4420, "PIERRE HILLAIRET- JOUR DE PLUIE")]
    assert bd.apparier(bandeaux, [_c("Pierre Hillairet", "01:13:20")]) == {0: 0}
    assert bd.apparier(bandeaux, [_c("Pierre Hillairet", "01:13:40")]) == {1: 0}


def test_apparier_une_carte_prise_au_premier_tour_n_est_pas_reprise_au_second():
    # « Karma » est prise par le bandeau « KARMA » (égal) ; « KARMA POLICE » la contient mais ne la reprend pas.
    bandeaux = [_b(100, "KARMA"), _b(120, "KARMA POLICE")]
    assert bd.apparier(bandeaux, [_c("Karma", "00:01:40")]) == {0: 0}


def test_apparier_createur_et_titre_de_la_carte_comptent_comme_titre_egal():
    # La carte 1 (Thomas VDB - Fiascorama) est égale au bandeau au premier tour ; la carte 0, plus proche en
    # temps, ne lui est que proche (une moitié du bandeau) et vient au second tour.
    cartes = [_c("Fiascorama", "00:01:45"), _c("Fiascorama", "00:01:20", "Thomas VDB")]
    assert bd.apparier([_b(100, "THOMAS VDB- FIASCORAMA")], cartes) == {0: 1}


def test_apparier_deux_cartes_pour_un_bandeau_une_seule_apparie():
    cartes = [_c("Karma", "00:00:50"), _c("Karma", "00:00:44")]
    assert bd.apparier([_b(41, "KARMA")], cartes) == {0: 1}


def test_apparier_une_carte_sans_minutage_ne_s_apparie_pas():
    # Plus sûr : sans minutage, deux bandeaux au même titre (« Karma » à 0:00:41 et 1:23:23) ne se
    # départagent pas.
    assert bd.apparier([_b(41, "KARMA")], [_c("Karma", None)]) == {}
    assert bd.apparier([_b(41, "KARMA")], [_c("Karma", ""), _c("Karma", "pas une heure")]) == {}


def test_apparier_lit_les_minutages_h_mm_ss_et_mm_ss():
    assert bd.apparier([_b(4630, "KARMA")], [_c("Karma", "1:17:05")]) == {0: 0}
    assert bd.apparier([_b(65, "KARMA")], [_c("Karma", "01:00")]) == {0: 0}
    assert bd.apparier([_b(65, "KARMA")], [_c("Karma", "1:xx:00"), _c("Karma", "1:2:3:4")]) == {}


def test_apparier_titres_differents_ne_s_apparient_pas():
    assert bd.apparier([_b(41, "DOCTEUR FOLAMOUR")], [_c("Karma", "00:00:41")]) == {}
    assert bd.apparier([], [_c("Karma", "00:00:41")]) == {}
    assert bd.apparier([_b(41, "KARMA")], []) == {}


def test_apparier_une_carte_sans_titre_ou_sans_createur_ne_plante_pas():
    cartes = [{"timestamp": "00:00:41"}, {"title": None, "creator": None, "timestamp": "00:00:41"},
              _c("Karma", "00:00:41", None)]
    assert bd.apparier([_b(41, "KARMA")], cartes) == {0: 2}
