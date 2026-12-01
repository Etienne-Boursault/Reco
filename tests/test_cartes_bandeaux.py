"""Tests de `tools/cartes_bandeaux.py` : la règle bandeau / carte (décisions du 1/12/2026, 14 h 38 et 14 h 47).

Les cas viennent des épisodes réels (S6-E10, S6-E11, S6-E07), réécrits à la main et en dur : aucune donnée
réelle dans le dépôt. Les attendus sont écrits en clair, jamais recalculés par le code testé.
"""
from __future__ import annotations

import copy

import pytest

import cartes_bandeaux as cb
from caler_citations import mots


def _b(debut: int, titre: str, fin: int | None = None) -> dict:
    return {"debut": debut, "fin": debut + 2 if fin is None else fin, "titre": titre, "acces": "AU CINÉMA"}


def _c(titre: str, minutage: str | None, creator: str | None = None, quote: str | None = None) -> dict:
    carte = {"title": titre, "creator": creator, "quote": quote}
    if minutage is not None:
        carte["timestamp"] = minutage
    return carte


def _l(*lignes: tuple[int, str]) -> list:
    return [(d, mots(t)) for d, t in lignes]


def _sorts(bandeaux, cartes, lignes=()):
    return [(s.sort, s.carte) for s in cb.classer(bandeaux, cartes, list(lignes)).sorts]


# --- la plage d'une carte ---------------------------------------------------------------------------
def test_plage_de_la_ligne_du_minutage():
    lignes = _l((100, "a b"), (110, "c d"), (120, "e"))
    assert cb.plage_carte(_c("Zorro", "00:01:50"), lignes) == ((110, 120), "ligne")


def test_plage_avant_la_premiere_ligne_prend_la_premiere():
    lignes = _l((100, "a b"), (110, "c d"))
    assert cb.plage_carte(_c("Zorro", "00:00:05"), lignes) == ((100, 110), "ligne")


def test_plage_de_la_citation_sur_plusieurs_lignes():
    lignes = _l((100, "x y alpha beta"), (105, "gamma delta z"), (110, "q"))
    carte = _c("Zorro", "00:01:40", quote="Alpha beta gamma delta")
    assert cb.plage_carte(carte, lignes) == ((100, 110), "citation")


def test_plage_citation_introuvable_ou_trop_longue_reste_la_ligne():
    lignes = _l((100, "a"), *[(101 + k, "b") for k in range(8)], (109, "fin de la phrase"))
    # la fin de la citation est à la 10e ligne : au-delà des 8 lignes permises
    assert cb.plage_carte(_c("Zorro", "00:01:40", quote="fin de la phrase"), lignes) == ((100, 101), "ligne")
    assert cb.plage_carte(_c("Zorro", "00:01:40", quote="rien de tout cela"), lignes) == ((100, 101), "ligne")
    assert cb.plage_carte(_c("Zorro", "00:01:40"), lignes) == ((100, 101), "ligne")


def test_plage_citation_sur_huit_lignes_exactement():
    lignes = _l((100, "a"), *[(101 + k, "b") for k in range(6)], (107, "fin de la phrase"))
    assert cb.plage_carte(_c("Zorro", "00:01:40", quote="fin de la phrase"), lignes) == ((100, 107 + 3), "citation")


def test_plage_titre_dit_avant_le_minutage_a_60_s_au_plus():
    lignes = _l((49, "zorro"), (50, "zorro"), (110, "autre"), (140, "x"))
    assert cb.plage_carte(_c("Zorro", "00:01:50"), lignes) == ((50, 140), "ligne+titre")


def test_plage_titre_dit_juste_apres_le_minutage_n_allonge_pas_d_une_ligne():
    lignes = _l((100, "autre"), (105, "zorro"), (130, "x"), (140, "y"))
    assert cb.plage_carte(_c("Zorro", "00:01:40"), lignes) == ((100, 130), "ligne+titre")


def test_plage_de_la_citation_se_juge_sur_ses_trois_derniers_mots():
    lignes = _l((100, "delta"), (101, "x"), (102, "beta gamma delta"), (110, "fin"), (120, "autre"))
    carte = _c("Zorro", "00:01:40", quote="Alpha beta gamma delta")
    assert cb.plage_carte(carte, lignes) == ((100, 110), "citation")


def test_plage_titre_sur_deux_lignes():
    lignes = _l((100, "le grand"), (104, "bleu ici"), (110, "fin"))
    assert cb.plage_carte(_c("Le Grand Bleu", "00:01:44"), lignes) == ((100, 110), "ligne+titre")


def test_plage_titre_entier_sur_la_ligne_suivante_ne_prend_pas_la_precedente():
    lignes = _l((100, "le grand"), (104, "le grand bleu"), (110, "fin"))
    assert cb.plage_carte(_c("Le Grand Bleu", "00:01:50"), lignes) == ((104, 113), "ligne+titre")


def test_plage_sans_transcription_est_l_instant():
    assert cb.plage_carte(_c("Zorro", "01:40"), []) == ((100, 100), "instant")


def test_plage_minutage_illisible_est_aucune():
    assert cb.plage_carte(_c("Zorro", "bientôt"), _l((1, "a"))) == (None, "illisible")
    assert cb.plage_carte(_c("Zorro", None), []) == (None, "illisible")


def test_ecart_recouvrement_contact_et_distance():
    b = _b(100, "X", fin=102)
    assert cb.ecart(b, (95, 101)) == 0       # recouvrement
    assert cb.ecart(b, (90, 100)) == 0       # contact avant
    assert cb.ecart(b, (102, 110)) == 0      # contact après
    assert cb.ecart(b, (60, 90)) == 10
    assert cb.ecart(b, (110, 120)) == 8


def test_lire_lignes_lit_ou_rend_aucune(tmp_path):
    f = tmp_path / "t.txt"
    f.write_text("[00:01:40] Bonjour tout le monde\nsans minutage\n", encoding="utf-8")
    assert cb.lire_lignes(f) == [(100, ["bonjour", "tout", "le", "monde"])]
    assert cb.lire_lignes(tmp_path / "absente.txt") == []


# --- fusions : les vrais cas --------------------------------------------------------------------------
def test_fusion_louis_cattelat_a_3_s_par_ressemblance():
    lignes = _l((5380, "bonjour"), (5382, "louis"))
    c = cb.classer([_b(5385, "LOUIS CATTELAT- ARECIBO", fin=5385)], [_c("Louis Cattelat", "01:29:40")], lignes)
    assert c.sorts == [cb.Sort("fondu", 0, 3, "meme_titre", "ligne")]


def test_fusion_paris_des_femmes_titre_plus_long():
    c = cb.classer([_b(100, "PARIS DES FEMMES SAISON 2")], [_c("Paris des Femmes", "00:01:40")], [])
    assert c.sorts == [cb.Sort("fondu", 0, 0, "meme_titre", "instant")]


def test_fusion_dark_matter_par_le_morceau_commun():
    c = cb.classer([_b(100, "RT DARKMATIER", fin=100)], [_c("Dark Matter", "00:01:40")], [])
    assert c.sorts == [cb.Sort("fondu", 0, 0, "morceau 7", "instant")]
    assert c.fusions() == {0: (0, True)}


def test_fusion_dtf_st_louis_avec_et_sans_la_ligne_du_titre():
    carte = _c("DTF St. Louis", "00:01:40")
    bandeau = _b(124, "4 DTFST.LOUIS", fin=124)
    avec = _l((90, "le titre dtf st louis ici"), (100, "autre chose"), (130, "fin"))
    assert cb.classer([bandeau], [carte], avec).sorts == [cb.Sort("fondu", 0, 0, "meme_titre", "ligne+titre")]
    sans = _l((90, "du blabla"), (100, "autre chose"), (120, "fin"))
    # sans la ligne du titre : 4 s de plus que la ligne du minutage, encore sous la borne
    assert cb.classer([bandeau], [carte], sans).sorts == [cb.Sort("fondu", 0, 4, "meme_titre", "ligne")]


def test_fusion_par_une_moitie_du_titre_du_bandeau():
    # « ZED » est trop court pour le morceau commun : seule la moitié « créateur - titre » du bandeau le rapproche
    c = cb.classer([_b(100, "ZED- JOUR DE PLUIE", fin=100)], [_c("Zed", "00:01:40")], [])
    assert c.sorts == [cb.Sort("fondu", 0, 0, "meme_titre", "instant")]


def test_la_ressemblance_ne_suffit_pas_a_30_s_ni_au_dela():
    carte = _c("Zorro", "00:01:40")
    assert _sorts([_b(130, "ZORRO", fin=130)], [carte]) == [("fondu", 0)]
    assert _sorts([_b(131, "ZORRO", fin=131)], [carte]) == [("rappel", 0)]
    assert _sorts([_b(131 + 4000, "ZORRO")], [carte]) == [("rappel", 0)]


def test_le_temps_seul_ne_fond_rien():
    # « LES FILS DE L'HOMME » recouvre la phrase de « Birdman », « VS À (TT M » celle de PDC
    lignes = _l((938, "birdman est un film"), (944, "autre"))
    bandeaux = [_b(940, "LES FILS DE L'HOMME", fin=942), _b(941, "VS À (TT M", fin=941)]
    c = cb.classer(bandeaux, [_c("Birdman", "00:15:38"), _c("PDC", "00:15:38")], lignes)
    assert [s.sort for s in c.sorts] == ["libre", "bruit"]
    assert c.a_creer() == [[0]]


def test_titre_court_n_absorbe_pas_les_bandeaux_voisins():
    # « Up » est dans « SUPERMAN », « It » dans « TITANIC » : trop courts pour le morceau commun
    bandeaux = [_b(100, "SUPERMAN", fin=100), _b(200, "TITANIC", fin=200)]
    cartes = [_c("Up", "00:01:40"), _c("It", "00:03:20")]
    assert _sorts(bandeaux, cartes) == [("libre", None), ("libre", None)]


def test_le_morceau_commun_porte_sur_le_titre_de_la_carte_pas_sur_le_createur():
    carte = _c("Fiascorama", "00:01:40", creator="Pierre Hillairet")
    assert _sorts([_b(100, "ZZPIERREHILLAIRETZZ", fin=100)], [carte]) == [("libre", None)]


def test_le_morceau_commun_se_juge_des_cinq_lettres():
    # « abcde » commun : cinq lettres, fondu ; « abcd » : quatre, libre
    assert _sorts([_b(100, "XXABCDEXX", fin=100)], [_c("YYABCDEYY", "00:01:40")]) == [("fondu", 0)]
    assert _sorts([_b(100, "XXABCDXXXX", fin=100)], [_c("YYABCDYYYY", "00:01:40")]) == [("libre", None)]


# --- l'ordre des passes et les égalités -------------------------------------------------------------
def test_le_titre_egal_passe_avant_la_ressemblance():
    # « LOUIS CATELAT » est plus près mais seulement ressemblant : l'égal (à 3 s) prend la carte, l'autre est un rappel
    bandeaux = [_b(103, "LOUIS CATTELAT", fin=103), _b(100, "LOUIS CATELAT", fin=100)]
    assert _sorts(bandeaux, [_c("Louis Cattelat", "00:01:40")]) == [("fondu", 0), ("rappel", 0)]


def test_le_plus_proche_en_temps_passe_d_abord():
    bandeaux = [_b(120, "ZORRO", fin=120), _b(110, "ZORRO", fin=110)]
    assert _sorts(bandeaux, [_c("Zorro", "00:01:40")]) == [("rappel", 0), ("fondu", 0)]


def test_a_egalite_le_plus_petit_rang_de_bandeau_puis_de_carte():
    carte = _c("Zorro", "00:01:40")
    assert _sorts([_b(90, "ZORRO", fin=90), _b(110, "ZORRO", fin=110)], [carte]) == [("fondu", 0), ("rappel", 0)]
    assert _sorts([_b(100, "ZORRO", fin=100)], [carte, copy.deepcopy(carte)]) == [("fondu", 0)]


def test_un_bandeau_pour_une_carte_les_deux_karma():
    cartes = [_c("Karma", "00:00:41"), _c("Karma", "01:23:23")]
    assert _sorts([_b(41, "KARMA"), _b(5003, "KARMA")], cartes) == [("fondu", 0), ("fondu", 1)]
    # un seul bandeau près de la seconde : la première carte reste sans bandeau
    c = cb.classer([_b(5003, "KARMA")], cartes, [])
    assert c.fusions() == {0: (1, False)}
    # un rappel s'attache à la première carte de ce titre
    assert _sorts([_b(9000, "KARMA")], cartes) == [("rappel", 0)]


def test_carte_sans_minutage_lisible_ne_fond_rien_mais_reste_un_rappel():
    assert _sorts([_b(100, "KARMA")], [_c("Karma", None)]) == [("rappel", 0)]


def test_les_cartes_ecartees_et_les_cartes_de_bandeau_comptent():
    carte = {**_c("Zorro", "00:01:40"), "status": "rejected", "extractors": ["bandeau"]}
    assert _sorts([_b(100, "ZORRO")], [carte]) == [("fondu", 0)]


# --- rappels ---------------------------------------------------------------------------------------
def test_rappel_a_toute_distance_rattache_a_la_carte():
    c = cb.classer([_b(9000, "IL FAUT BRULER MAMAN")], [_c("Il faut brûler maman", "00:00:41")], [])
    assert c.sorts == [cb.Sort("rappel", 0, None, "meme_titre", "")]
    assert c.rappels() == {0: 0}
    assert c.libres() == [] and c.a_creer() == []


def test_rappel_jamais_par_le_createur_thomas_wiesel_devient_une_carte():
    carte = _c("Société Écran", "00:00:41", creator="Thomas Wiesel")
    c = cb.classer([_b(5224, "THOMAS WIESEL")], [carte], [])
    assert c.sorts == [cb.Sort("libre", None, None, "", "")]
    assert c.a_creer() == [[0]]


def test_rappel_par_le_morceau_commun_du_titre_de_la_carte():
    # le second bandeau, voisin par le seul morceau commun (en mots entiers, 80 % du titre), devient un rappel
    # et non une carte de plus
    bandeaux = [_b(100, "MARE OF EASTTOWN", fin=100), _b(110, "THE MARE OF EASTTOWN FINALE SAISON UN", fin=110)]
    c = cb.classer(bandeaux, [_c("Mare of Easttown", "00:01:40")], [])
    assert c.sorts[0].sort == "fondu"
    assert c.sorts[1] == cb.Sort("rappel", 0, None, "morceau 14", "")
    assert c.a_creer() == []


def test_hillairet_un_rappel_puis_un_fondu_sans_doublon():
    bandeaux = [_b(4130, "PIERRE HILLAIRETS JOUR DE PLUIE)"), _b(4400, "PIERRE HILLAIRET- JOUR DE PLUIE")]
    c = cb.classer(bandeaux, [_c("Jour de pluie", "01:13:20", creator="Pierre Hillairet")], [])
    assert [s.sort for s in c.sorts] == ["rappel", "fondu"]
    assert c.sorts[1].raison == "egal"
    assert c.a_creer() == []


# --- bruit -----------------------------------------------------------------------------------------
def test_bruit_sans_mot_de_quatre_lettres():
    c = cb.classer([_b(1880, "INR", fin=1880), _b(2000, "ABCD", fin=2010)], [], [])
    assert c.sorts == [cb.Sort("bruit", None, None, "sans mot de 4 lettres", ""),
                       cb.Sort("libre", None, None, "", "")]
    assert c.libres() == [0, 1]
    assert cb.classer([_b(100, "1234 5678")], [], []).sorts[0].sort == "bruit"   # des chiffres ne sont pas des lettres


def test_bruit_residu_d_une_seconde_un_instant_apres_un_autre_bandeau():
    bandeaux = [_b(2038, "UNE RELANCE", fin=2040), _b(2041, "ACTUELLEMENT", fin=2041)]
    assert [s.raison for s in cb.classer(bandeaux, [], []).sorts] == ["", "résidu"]


def test_ce_n_est_pas_un_residu_au_dela_d_une_seconde_ou_si_le_bandeau_dure():
    base = _b(2038, "UNE RELANCE", fin=2040)
    assert _sorts([base, _b(2042, "ACTUELLEMENT", fin=2042)], []) == [("libre", None)] * 2   # 2 s après la fin
    assert _sorts([base, _b(2041, "ACTUELLEMENT", fin=2043)], []) == [("libre", None)] * 2   # lu 3 s
    assert _sorts([_b(2041, "ACTUELLEMENT", fin=2041)], []) == [("libre", None)]             # sans voisin


# --- groupes et second passage ------------------------------------------------------------------------
def test_groupes_sur_le_premier_bandeau_du_groupe():
    # ALPHA BETA ~ ALPHA BETA GAMMA ; le troisième ressemble au second mais pas au premier : il ouvre un groupe
    bandeaux = [_b(100, "ALPHA BETA"), _b(300, "ALPHA BETA GAMMA"), _b(500, "ALPHA BETA GAMMA DELTA ECHO")]
    assert cb.classer(bandeaux, [], []).a_creer() == [[0, 1], [2]]


def test_groupes_dans_l_ordre_du_temps():
    bandeaux = [_b(500, "ZORRO"), _b(100, "AUTRES"), _b(300, "ZORRO")]
    assert cb.classer(bandeaux, [], []).a_creer() == [[1], [2, 0]]


def test_second_passage_ne_cree_rien_et_une_carte_renommee_ramene_le_bandeau():
    bandeaux = [_b(4029, "AHOUSE OF DYNAMITE", fin=4031)]
    assert cb.classer(bandeaux, [], []).a_creer() == [[0]]
    carte = _c("AHOUSE OF DYNAMITE", "01:07:09")      # la carte créée : titre et minutage du premier bandeau
    deux = cb.classer(bandeaux, [carte], [])
    assert deux.a_creer() == [] and deux.sorts[0].sort == "fondu" and deux.sorts[0].ecart == 0
    renommee = _c("A House of Dynamite 2025 Netflix", "01:07:09")   # sans ressemblance utile avec l'écran
    assert cb.classer([_b(4029, "ZZZ NOUVEAU TITRE", fin=4031)], [renommee], []).a_creer() == [[0]]


# --- invariants ------------------------------------------------------------------------------------
def test_aucune_carte_ni_bandeau_n_est_modifie_et_chaque_bandeau_a_un_sort():
    bandeaux = [_b(100, "ZORRO"), _b(9000, "ZORRO"), _b(200, "INR"), _b(300, "LIBRE ICI")]
    cartes = [_c("Zorro", "00:01:40", creator="X", quote="a b c d"), _c("Karma", "00:50:00")]
    avant = copy.deepcopy((bandeaux, cartes))
    c = cb.classer(bandeaux, cartes, _l((100, "a b c d")))
    assert (bandeaux, cartes) == avant
    assert [s.sort for s in c.sorts] == ["fondu", "rappel", "bruit", "libre"]
    assert c.fusions() == {0: (0, False)}
    assert c.libres() == [2, 3] and c.rappels() == {1: 0}


def test_un_fichier_sans_bandeau_ou_sans_carte():
    assert cb.classer([], [_c("Zorro", "00:01:40")], []) == cb.Classement([], [])


# --- une carte minutée après la dernière ligne --------------------------------------------
def test_plage_apres_la_derniere_ligne_est_l_instant_du_minutage():
    lignes = _l((100, "a b"), (110, "c d"))
    # la dernière ligne finit à 113 s : 112 s est encore sur elle, 113 s et au-delà n'y est plus
    assert cb.plage_carte(_c("Zorro", "00:01:52"), lignes) == ((110, 113), "ligne")
    assert cb.plage_carte(_c("Zorro", "00:01:53"), lignes) == ((113, 113), "instant")
    assert cb.plage_carte(_c("Zorro", "00:03:20"), lignes) == ((200, 200), "instant")


def test_un_bandeau_voisin_d_une_carte_apres_la_transcription_se_fond():
    lignes = _l((100, "a b"), (110, "c d"))
    c = cb.classer([_b(1500, "ZORRO", fin=1502)], [_c("Zorro", "00:25:00")], lignes)
    assert c.sorts == [cb.Sort("fondu", 0, 0, "egal", "instant")]


# --- la ressemblance stricte (réécoute) et celle des rappels, publiques -------------------------------
@pytest.mark.parametrize(("bandeau", "titre", "attendu"), [
    ("DOCTEUR FOLAMOUR 7", "Docteur Folamour", "meme_titre"),
    ("THOMAS VDB- FIASCORAMA", "Fiascorama", "meme_titre"),  # une moitié « créateur - titre »
    ("UN BON MOMENT- ALBERT DUPONTEL, CE GRAND MAITRE DU CINEMA", "Un bon moment", "meme_titre"),
    ("RUMOURS, NUIT BLANCHE AU SOMMET", "Rumours", "morceau 7"),
    ("RUMOURS, NUIT BLANCHE AU SOMMET", "Le Sommet des dieux", ""),  # « sommet » : 6 lettres sur 17
    ("DOCTEUR FOLAMOUR 7", "Docteur Strangelove", ""),  # « docteur » : 7 lettres sur 18
    ("XX BATAILLE XX", "BATAILLE YY", "morceau 8"),  # 8 lettres sur 10 (le plus court des deux) : 80 % pile
    ("XX BATAILLE XX", "BATAILLE YYY", ""),  # 8 lettres sur 11
    ("XXBATAILLEXX", "BATAILLEYY", ""),  # un mot coupé ne fait pas un morceau commun
    ("UP", "Upside", ""),  # sous 5 lettres, jamais de morceau commun
])
def test_ressemblance_stricte(bandeau, titre, attendu):
    assert cb.ressemblance_stricte(bandeau, titre) == attendu


def test_rappel_rend_la_premiere_carte_dont_le_titre_ressemble():
    cartes = [_c("Dune", "00:40:00"), _c("Girls (série)", "01:00:00"), _c("Girls", "01:01:00")]
    assert cb.rappel("Girls", cartes) == (1, "meme_titre")
    assert cb.rappel("Alien", cartes) is None


# --- revue du tour 1 : le rappel et la fusion ne rapprochent plus deux œuvres différentes ------------
PAIRES_DE_LETTRES_COMMUNES = [
    ("LA VIE DE CHATEAU", "La Vie est belle"),
    ("DOCTEUR FOLAMOUR 7", "Docteur House"),
    ("HOUSE OF THE DRAGON", "A House of Dynamite"),
    ("LE COMTE DE MONTE-CRISTO", "Monte-Carlo"),
    ("LES FILS DE L'HOMME", "Le Fils de Saul"),
]


@pytest.mark.parametrize(("bandeau", "carte"), PAIRES_DE_LETTRES_COMMUNES)
def test_deux_oeuvres_qui_partagent_quelques_lettres_ne_font_pas_de_rappel(bandeau, carte):
    # une heure plus loin : hors de la borne de 30 s, seul le rappel pourrait les rapprocher
    assert _sorts([_b(7200, bandeau)], [_c(carte, "01:00:00")]) == [("libre", None)]


@pytest.mark.parametrize(("bandeau", "carte"), PAIRES_DE_LETTRES_COMMUNES)
def test_limite_connue_les_memes_paires_se_fondent_encore_a_10_s(bandeau, carte):
    # la fusion à 30 s garde le morceau commun de 5 lettres, sur le texte collé (« RT DARKMATIER », « 00 MARIEJAY ») :
    # deux titres qui partagent un morceau de 5 lettres, à 10 s l'un de l'autre, se fondent (README, « limite connue »)
    assert _sorts([_b(3610, bandeau)], [_c(carte, "01:00:00")]) == [("fondu", 0)]


def test_un_vrai_rappel_a_quarante_minutes_le_reste():
    assert _sorts([_b(3000, "DOCTEUR FOLAMOUR")], [_c("Docteur Folamour", "00:10:00")]) == [("rappel", 0)]


@pytest.mark.parametrize(("bandeau", "carte"), [
    ("BONG JOON-HO - MEMORIES OF MURDER", _c("Parasite", "00:50:00", creator="Bong Joon-ho")),
    ("CHRISTOPHER NOLAN - TENET", _c("Memento", "00:50:00", creator="Christopher Nolan")),
    ("ALEJANDRO GONZALEZ INARRITU - BIRDMAN", _c("Babel", "00:50:00", creator="Alejandro González Iñárritu")),
])
def test_le_createur_ne_fond_pas_une_autre_oeuvre_du_meme_createur(bandeau, carte):
    # le bandeau entier se compare au seul titre de la carte : un créateur long n'écrase pas deux titres courts
    assert _sorts([_b(3010, bandeau)], [carte]) == [("libre", None)]


@pytest.mark.parametrize(("bandeau", "carte"), [
    ("BONG JOON-HO - PARASITE", _c("Parasite", "00:50:00", creator="Bong Joon-ho")),
    ("BONG JOON HO PARASITE", _c("Parasite", "00:50:00", creator="Bong Joon-ho")),  # le texte entier, face à « créateur - titre »
    ("CHRISTIAN BOBIN- LE PLATRIER SIFFLEUR", _c("Le Plâtrier siffleur", "00:50:00", creator="Christian Bobin")),
    ("LOUIS CATTELAT- ARECIBO", _c("Louis Cattelat", "00:50:00")),
])
def test_une_fusion_voulue_par_le_titre_reste_fondue(bandeau, carte):
    assert _sorts([_b(3010, bandeau)], [carte]) == [("fondu", 0)]


# --- la citation nomme l'œuvre ----------------------------------------------------------------------------
# Une seule règle : la citation contient en entier un titre nommé (celui de la reco, celui de l'écran, ou `dit`, les
# mots par lesquels le modèle dit que l'œuvre y est nommée), comme suite de mots entiers, accents et casse ignorés.
@pytest.mark.parametrize(("citation", "titres", "dit", "attendu"), [
    ("un huis clos un peu à la Docteur Strangelove, à Docteur Folamour justement,", ("Docteur Folamour",), None, True),
    ("on a regardé En thérapie hier soir, la saison trois", ("En thérapie",), None, True),
    ("la dernière saison d'une série sur les psys", ("En thérapie",), None, False),
    ("C'était la satire Rumors. C'était une satire sur un G7 Apocalypse.", ("DOCTEUR FOLAMOUR 7",), None, False),
    ("Il y en a qui sont dispo sur YouTube.", ("Thomas Wiesel", "THOMAS WIESEL"), None, False),
    # un mot courant d'un titre ne le nomme pas
    ("À la limite, je dirais que oui.", ("Point limite",), None, False),
    ("Il y a un point important.", ("Point limite",), None, False),
    ("Le docteur m'a dit de me reposer", ("Docteur Folamour",), None, False),
    ("Il faut une thérapie de groupe.", ("En thérapie",), None, False),
    ("Il a fait un discours devant tout le monde", ("Le Discours",), None, False),
    ("Bonne soirée à tous", ("Une bonne soirée",), None, False),
    ("au sommet de la tour", ("Rumours, nuit blanche au sommet",), None, False),
    ("Une nuit blanche, vraiment", ("Rumours, nuit blanche au sommet",), None, False),
    ("un sommet du G7, vraiment", ("Le Sommet des dieux",), None, False),
    # un titre court cité mot pour mot passe
    ("Dans Her, il tombe amoureux d'une voix", ("Her",), None, True),
    ("le film Up, de Pixar", ("Up",), None, True),
    ("Saw, le premier", ("Saw",), None, True),
    ("Us de Jordan Peele", ("Us",), None, True),
    ("Big avec Tom Hanks", ("Big",), None, True),
    ("M le maudit de Fritz Lang", ("M le maudit",), None, True),
    ("Pi de Aronofsky", ("Pi",), None, True),
    ("un super film", ("Up",), None, False),
    # `dit` : l'œuvre nommée sous son titre anglais ou sous un titre inexact
    ("c'est un peu comme Strangelove, ce genre de huis clos", ("Docteur Folamour",), "Strangelove", True),
    ("Children of Men, tu te souviens", ("Les Fils de l'homme",), "Children of Men", True),
    ("On est loin du président de Rumors.", ("Rumours, nuit blanche au sommet",), "Rumors", True),
    ("c'est un peu comme Strangelove, ce genre de huis clos", ("Docteur Folamour",), "Barry Lyndon", False),  # absent de la citation
    ("c'est un peu comme Strangelove, ce genre de huis clos", ("Docteur Folamour",), None, False),
    # un `dit` d'un mot de moins de 4 lettres, qui n'est pas un titre, ne suffit pas
    ("le docteur est là", ("Docteur Folamour",), "le", False),
    ("il en a un", ("Docteur Folamour",), "un", False),
    ("il en a un", ("Docteur Folamour",), "", False),
])
def test_la_citation_nomme_l_oeuvre(citation, titres, dit, attendu):
    assert cb.cite(citation, *titres, dit=dit) is attendu


# Les quatorze recos de la mesure sur l'audio réel (titre proposé, titre de l'écran, citation, `dit` que le modèle
# aurait donné quand le titre n'est pas dans la citation) : treize passent, dont trois par `dit` seul.
MESURE = [
    ("Le Discours", "LE DISCOURS À", "on a travaillé ensemble dans le discours de Laurent Thirard", None),
    ("Dommage", "WW BIGFLO& OLI-DOMMAGE", "Ouais, c'est dommage de Big Flo.", None),
    ("Bref.2", "BREF.2 4", "T'es sûr que c'est pas un extrait de Bref 2 ?", None),
    ("Une bonne soirée", "2%. UNE BONNE SOIREE (A", "Dans une bonne soirée, mon spectacle.", None),
    ("Docteur Folamour", "DOCTEUR FOLAMOUR 7", "un huis clos un peu à la Docteur Strangelove, à Docteur Folamour justement,", None),
    ("Rumours, nuit blanche au sommet", "RUMOURS, NUIT BLANCHE AU SOMMET", "On est loin du président de Rumors.", "Rumors"),
    ("En thérapie", "EN THERAPIE A 4", "il y avait eu la série en thérapie à l'époque où c'était un huis clos", None),
    ("La Bataille de Gaulle", "LA BATAILLE DE GAULLE", "Il y a eu le succès énorme de De Gaulle, là, en salle.", "De Gaulle"),
    ("Hippocrate", "HIPPOCRATE", "C'est marrant parce que c'était quand j'avais reçu ce César pour le film Hippocrate, il y a quelques années.", None),
    ("A House of Dynamite", "AHOUSE OF DYNAMITE", "Vous avez regardé House of Dynamite, parce que j'ai trouvé que c'était un peu le troisième acte d'House of Dynamite en mieux, Jupiter.", "House of Dynamite"),
    ("Point limite", "POINT LIMITE, À", "Mais il y a un film qui s'appelle Point Limite, de Sidney Lumet, qui avait été torpillé d'ailleurs par Stanley Kubrick,", None),
    ("True Detective", "TRUE DETECTIVE LE", "Vous avez vu True Detective déjà la série.", None),
    ("Girls", "GIRS", "Girls, dans Girls, ils en parlaient un peu.", None),
    ("Thomas Wiesel", "THOMAS WIESEL", "Il y en a qui sont dispo sur YouTube.", None),
]


def test_les_quatorze_citations_de_la_mesure_sur_l_audio_reel():
    passent = [t for t, e, q, d in MESURE if cb.cite(q, t, e, dit=d)]
    assert len(passent) == 13 and "Thomas Wiesel" not in passent
    # sans `dit`, seuls trois titres ne sont pas dits en entier dans leur citation
    sans_dit = [t for t, e, q, _ in MESURE if not cb.cite(q, t, e)]
    assert sans_dit == ["Rumours, nuit blanche au sommet", "La Bataille de Gaulle", "A House of Dynamite", "Thomas Wiesel"]
