"""Tests de `tools/bandeaux.py` pour la lecture par cadres (décision du 1/12/2026).

Avec la lecture par cadres, une lecture est « titre, saut de ligne, accès » : la ligne 1 est toujours le
titre et la ligne 2 l'accès. `analyser` et `regrouper` ont alors un mode `par_cadres`, et le reste de ce
fichier garde ce qui change pour lui : les liens de `_nettoyer`, les accès reconnus, la promo écartée, les
accès inconnus écrits au journal. Les attendus sont écrits en dur (F6). La fixture
`lectures-v3p-s6e08-s6e09.json` porte les 311 lectures de la méthode par cadres sur deux épisodes de
validation, avec des noms de personne et des comptes inventés. Règle de la fixture (décision du 1/12/2026) : les
titres d'œuvres publiques gardent leur titre réel (le site les publie déjà, et un titre d'œuvre peut être un nom
d'artiste), seuls les noms des personnes montrées à l'écran (invités, comptes) sont inventés, y compris celui d'un
spectacle qui porte le nom de la personne.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import bandeaux as bd

FIXTURE = Path(__file__).parent / "fixtures" / "bandeaux" / "lectures-v3p-s6e08-s6e09.json"


def _cadres(texte: str):
    return bd.analyser(texte, par_cadres=True)


# --- _nettoyer : les liens entre deux mots ------------------------------------------------------
@pytest.mark.parametrize("titre", [
    "BIGFLO & OLI - DOMMAGE",
    "THOMAS VDB - FIASCORAMA",
    "LOUIS CATTELAT – ARECIBO",
    "SAVAGE + FILS",
])
def test_nettoyer_garde_les_liens_entre_deux_mots(titre):
    assert bd._nettoyer(titre) == titre


@pytest.mark.parametrize("lu,attendu", [
    ("BIGFLO & OLI &", "BIGFLO & OLI"),
    ("MOLIÈRE -", "MOLIÈRE"),
    ("MOLIÈRE –", "MOLIÈRE"),
    ("MOLIÈRE +", "MOLIÈRE"),
    ("MOLIÈRE & -", "MOLIÈRE"),
    ("- MOLIÈRE", "MOLIÈRE"),
    ("KARMA - xx", "KARMA"),
    ("& & &", ""),
    ("FOO bruit - BAR", "FOO"),          # un lien n'ouvre pas de suite : il ne la rallonge pas
])
def test_nettoyer_retire_les_liens_en_bout_de_titre(lu, attendu):
    assert bd._nettoyer(lu) == attendu


@pytest.mark.parametrize("titre", ["APPLE TV+", "DISNEY+", "CANAL+", "APPLE TV+ - LE FILM"])
def test_nettoyer_garde_le_plus_colle_au_dernier_mot_du_titre(titre):
    assert bd._nettoyer(titre) == titre


def test_nettoyer_retire_toujours_un_plus_detache_en_bout_de_titre():
    assert bd._nettoyer("APPLE TV +") == "APPLE TV"


def test_nettoyer_un_lien_ne_ressoude_pas_deux_suites_separees_par_du_bruit():
    # Le bruit en minuscules coupe la suite : le lien d'avant reste en bout de suite, donc retiré.
    assert bd._nettoyer("MOLIÈRE - bruit LE MISANTHROPE") == "LE MISANTHROPE"


def test_nettoyer_garde_toujours_les_autres_regles():
    assert bd._nettoyer("k __ KARMA r.") == "KARMA"
    assert bd._nettoyer("[MON] \\TITRE|") == "MON TITRE"


# --- ACCES : « THÉÂTRE » avec une lettre mal lue, date suivie de « EN TOURNÉE » -----------------
@pytest.mark.parametrize("acces", [
    "AU THÉÂTRE LA PÉPINIÈRE",
    "AU THEAIRE LA PEPINIERE",          # lu sur S6-E08 : le T de THÉÂTRE devient un I
    "AU XHÉÂTRE MARIGNY", "AU TXÉÂTRE MARIGNY", "AU THXÂTRE MARIGNY", "AU THÉXTRE MARIGNY",
    "AU THÉÂXRE MARIGNY", "AU THÉÂTXE MARIGNY", "AU THÉÂTRX MARIGNY",
    "AUTHEATRE MARIGNY",
])
def test_acces_reconnait_theatre_avec_une_lettre_mal_lue(acces):
    assert _cadres(f"MON TITRE\n{acces}") == ("MON TITRE", acces)
    assert bd.analyser(f"MON TITRE\n{acces}\n") == ("MON TITRE", acces)


@pytest.mark.parametrize("acces", ["AU XXÉÂTRE MARIGNY", "AU THÉÂTXX MARIGNY", "AU TXEAIRE MARIGNY"])
def test_acces_refuse_theatre_avec_deux_lettres_mal_lues(acces):
    assert _cadres(f"MON TITRE\n{acces}") is None



# « DISPONIBLE » et « SPECTACLE » admettent aussi une lettre mal lue (S6-E12, 4/12/2026) : deux bandeaux d'œuvre au
# titre bien lu étaient écartés par leur seule ligne d'accès.
@pytest.mark.parametrize("acces", [
    "DISPUNIBLE SUK LA CHAINE YOUIUBE DE RIL",   # S6-E12 à 27:23, tel que lu : le O devient un U
    "SPECIACLE DISPUNIBLE SUR PARIS",            # S6-E12 à 47:17, tel que lu : le T devient un I
    "SPECIACLE À PARIS",
    "XISPONIBLE SUR ARTE", "DISPONIBXE SUR ARTE", "DISPONIBLX SUR ARTE",
    "XPECTACLE À PARIS", "SPECTAXLE À PARIS", "SPECTACLX À PARIS",
    "ISPECTACLE À PARIS", "1SPECTACLE À PARIS",  # un glyphe parasite collé devant le mot bien lu
])
def test_acces_reconnait_disponible_et_spectacle_avec_une_lettre_mal_lue(acces):
    assert _cadres(f"MON TITRE\n{acces}") == ("MON TITRE", acces)


@pytest.mark.parametrize("titre", ["UN HOMME RESPECTABLE", "LES IRRESPECTABLES"])
def test_un_mot_du_titre_proche_de_spectacle_n_est_pas_un_acces(titre):
    """« RESPECTABLE » contient « SPECTABLE », à une lettre de « SPECTACLE » : la forme approchée commence un mot."""
    assert bd.ACCES.search(titre) is None


@pytest.mark.parametrize("acces", ["DISPUNIBXE SUR ARTE", "XISPUNIBLE SUR ARTE", "SPECIACXE À PARIS", "XPECIACLE À PARIS"])
def test_acces_refuse_disponible_et_spectacle_avec_deux_lettres_mal_lues(acces):
    assert _cadres(f"MON TITRE\n{acces}") is None

@pytest.mark.parametrize("acces", [
    "LE12 NOVEMBRE 2027 & EN TOURNÉE",   # S6-E09, tel qu'il s'affiche
    "LET2 NOVEMBRE 2027 & EN TOURNEE",   # tel que Tesseract le lit
    "LE 12 DÉCEMBRE 2026 EN TOURNÉE",
    "JUIN 2027 - EN TOURNÉE",
    "MAI 2027 EN TOURNÉE",               # un mois de trois lettres
    "NOVEMBRE2027&ENTOURNEE",            # Tesseract perd souvent les espaces
])
def test_acces_reconnait_une_date_suivie_de_en_tournee(acces):
    assert _cadres(f"MON TITRE\n{acces}") == ("MON TITRE", acces)


@pytest.mark.parametrize("acces", [
    "LE12 NOVEMBRE 2027",                # une date seule n'est pas un accès
    "EN TOURNÉE",                        # ni « en tournée » sans date
    "NOVEMBRE 2027 TOURNÉE",
    "NOVEMBRE 1927 EN TOURNÉE",
    "NO 2027 EN TOURNÉE",                # un mois fait au moins trois lettres
    "MOIS 12 2027 EN TOURNÉE",           # et ne contient pas de chiffre
    "LE 1212 2027 EN TOURNÉE",
    "NOVEMBRE 2027 EN TOURNOI",
])
def test_acces_refuse_une_date_sans_en_tournee_et_l_inverse(acces):
    assert _cadres(f"MON TITRE\n{acces}") is None


# --- le code promotionnel est écarté par sa ligne d'accès ---------------------------------------
@pytest.mark.parametrize("acces", [
    "PRO RE VALABLE DANS LA LIMITE DES CODES DISPONIBLES, EEE",   # S6-E08 et S6-E09, tel que lu
    "DISPONIBLE : VALABLE JUSQU'AU 30",
    "DISPONIBLE AVEC LE CODE UN BON MOMENT",
    "DISPONIBLE : CODES LIMITÉS",
    "PROFITEZ DE 20 € DISPONIBLE",
    "DISPONIBLE EN RÉDUCTION",
    "DISPONIBLE EN REDUCTION",
    "disponible : profitez-en",
    "disponible : valable",
])
def test_promo_ecarte_la_lecture(acces):
    assert bd.ACCES.search(acces)       # l'accès serait reconnu : c'est la promo qui l'écarte
    assert _cadres(f"UNBONMOMENT20\n{acces}") is None


@pytest.mark.parametrize("acces", [
    "DISPONIBLE : VALAB1E JUSQU'AU 30",     # un mot de la promo lu avec une lettre fausse
    "DISPONIBLE : VALABLF JUSQU'AU 30",
    "DISPONIBLE : PR0FITEZ DE 20 €",
    "DISPONIBLE : PROFITEZ DE 20 €",
    "DISPONIBLE EN RÉDUCT1ON",
    "DISPONIBLE EN REDUCTI0N",
])
def test_promo_ecarte_un_mot_mal_lu_d_une_lettre(acces):
    assert bd.ACCES.search(acces)
    assert _cadres(f"UNBONMOMENT20\n{acces}") is None


@pytest.mark.parametrize("acces", [
    "DISPONIBLE SUR ARTE",
    "DISPONIBLE : VALABLE",           # le mot exact est écarté, pas ses voisins
    "DISPONIBLE SUR VAL ABLE",        # deux lettres de trop : pas un mot de promo
    "DISPONIBLE : VALOBLX JUSQU'AU",  # deux lettres fausses
    "DISPONIBLE SUR PROFITE",
])
def test_promo_floue_ne_va_pas_au_dela_d_une_lettre(acces):
    ecartee = _cadres(f"MON TITRE\n{acces}") is None
    assert ecartee == (acces == "DISPONIBLE : VALABLE")


def test_promo_cherche_le_mot_entier_code():
    assert _cadres("MON TITRE\nDISPONIBLE SUR DÉCODEUR") == ("MON TITRE", "DISPONIBLE SUR DÉCODEUR")
    assert _cadres("MON TITRE\nDISPONIBLE SUR ENCODE") == ("MON TITRE", "DISPONIBLE SUR ENCODE")
    assert _cadres("MON TITRE\nDISPONIBLE SUR CODEX") == ("MON TITRE", "DISPONIBLE SUR CODEX")
    assert _cadres("MON TITRE\nDISPONIBLE SUR LE CODE") is None


def test_promo_ne_cherche_que_dans_la_ligne_d_acces():
    assert _cadres("CODE PROMO VALABLE\nDISPONIBLE SUR ARTE") == ("CODE PROMO VALABLE", "DISPONIBLE SUR ARTE")


# --- le mode par cadres : le titre est la ligne 1 entière, l'accès la ligne 2 --------------------
def test_cadres_un_titre_qui_contient_le_mot_spectacle_n_est_pas_coupe():
    assert _cadres("MOLIÈRE SPECTACLE\nDISPONIBLE SUR ARTE") == ("MOLIÈRE SPECTACLE", "DISPONIBLE SUR ARTE")
    # L'ancien mode cherchait l'accès dans toutes les lignes : il coupait ce titre en deux.
    assert bd.analyser("MOLIÈRE SPECTACLE\nDISPONIBLE SUR ARTE\n") == ("MOLIÈRE", "SPECTACLE")


def test_cadres_un_titre_qui_ressemble_a_un_acces_reste_entier():
    assert _cadres("CONCERT JUIN 2027 EN TOURNÉE\nDISPONIBLE SUR ARTE") == (
        "CONCERT JUIN 2027 EN TOURNÉE", "DISPONIBLE SUR ARTE")
    assert bd.analyser("CONCERT JUIN 2027 EN TOURNÉE\nDISPONIBLE SUR ARTE\n") == (
        "CONCERT", "JUIN 2027 EN TOURNÉE")
    assert _cadres("JUIN 1944\nDISPONIBLE SUR ARTE") == ("JUIN 1944", "DISPONIBLE SUR ARTE")
    assert _cadres("KARMA AU CINÉMA\nDISPONIBLE SUR ARTE") == ("KARMA AU CINÉMA", "DISPONIBLE SUR ARTE")


def test_cadres_l_acces_se_cherche_dans_la_seule_ligne_2():
    assert _cadres("KARMA AU CINÉMA\n") is None
    assert _cadres("KARMA AU CINÉMA") is None
    assert _cadres("KARMA\nUNE AUTRE LIGNE") is None
    assert _cadres("KARMA\nxx\nDISPONIBLE SUR ARTE") is None


def test_cadres_le_titre_passe_par_nettoyer_et_l_acces_est_borne():
    assert _cadres("k __ KARMA r.\nDISPONIBLE [SUR] ARTE") == ("KARMA", "DISPONIBLE SUR ARTE")
    titre, acces = _cadres("ABCDEFGHI " * 30 + "\nDISPONIBLE " + "SUR " * 60)
    assert len(titre) <= 120 and len(acces) <= 120


def test_cadres_un_titre_de_moins_de_trois_lettres_ou_absent_ecarte_la_lecture():
    assert _cadres("AB\nDISPONIBLE SUR ARTE") is None
    assert _cadres("ABC\nDISPONIBLE SUR ARTE") == ("ABC", "DISPONIBLE SUR ARTE")
    assert _cadres("\nDISPONIBLE SUR ARTE") is None
    assert _cadres("") is None


def test_regrouper_par_cadres_ne_coupe_pas_un_titre_et_l_ancien_mode_reste_le_defaut():
    lectures = {10: "MOLIÈRE SPECTACLE\nDISPONIBLE SUR ARTE", 11: "MOLIÈRE SPECTACLE\nDISPONIBLE SUR ARTE"}
    assert bd.regrouper(lectures, par_cadres=True) == [
        {"debut": 10, "fin": 11, "titre": "MOLIÈRE SPECTACLE", "acces": "DISPONIBLE SUR ARTE"}]
    assert [b["titre"] for b in bd.regrouper(lectures)] == ["MOLIÈRE"]


def test_regrouper_par_cadres_ecarte_la_promo():
    lectures = {s: "UNBONMOMENT20\nPRO RE VALABLE DANS LA LIMITE DES CODES DISPONIBLES, EEE"
                for s in range(81, 90)}
    assert bd.regrouper(lectures, par_cadres=True) == []


# --- les accès inconnus : ce qu'aucune règle n'explique -----------------------------------------
INCONNU = "TARIF SPECIAL ETUDIANTS"


def test_inconnu_un_format_nouveau_est_garde():
    assert bd.secondes_inconnues({40: f"MON TITRE\n{INCONNU}", 41: f"MON TITRE\n{INCONNU}"}) == {
        40: INCONNU, 41: INCONNU}


def test_inconnu_ni_la_personne_ni_la_promo_ni_l_animation_ne_comptent():
    lectures = {
        10: "GASTON LEBLANCHET\n@GASTONLEBLANCHET",        # une personne : un compte
        20: "UNBONMOMENT20\nPRO RE VALABLE DANS LA LIMITE DES CODES DISPONIBLES",   # la promo
        29: "KARMA\nDISPUNIBLE SUK HBU MAX",               # l'animation d'entrée, à 3 s du bandeau
        30: "KARMA\nDISPONIBLE SUR HBO MAX",
        31: "KARMA\nDISPONIBLE SUR HBO MAX",
        60: f"MON TITRE\n{INCONNU}",                       # le format inconnu
    }
    assert bd.secondes_inconnues(lectures) == {60: INCONNU}


def test_inconnu_une_personne_mal_lue_est_expliquee_par_la_seconde_voisine():
    lectures = {50: "GILDAS HERBELIN\nWGILDASHERBEL", 51: "GILDAS HERBELIN\n@GILDASHERBELIN"}
    assert bd.secondes_inconnues(lectures) == {}
    assert bd.secondes_inconnues({50: lectures[50]}) == {50: "WGILDASHERBEL"}


def test_inconnu_une_promo_mal_lue_est_expliquee_par_la_seconde_voisine():
    lectures = {80: "UNBONMOMENT20\nPRO RE VALABLE DANS LA LIMITE", 83: f"UNBONMOMENT20\n{INCONNU}"}
    assert bd.secondes_inconnues(lectures) == {}


@pytest.mark.parametrize("seconde,attendu", [(97, {}), (103, {}), (104, {104: INCONNU}), (96, {96: INCONNU})])
def test_inconnu_la_voisine_explique_jusqu_a_trois_secondes(seconde, attendu):
    lectures = {100: "KARMA\nDISPONIBLE SUR ARTE", seconde: f"MON TITRE\n{INCONNU}"}
    assert bd.secondes_inconnues(lectures) == attendu


def test_inconnu_un_compte_dans_la_ligne_du_titre_explique_aussi_la_seconde():
    assert bd.secondes_inconnues({1: f"@ARMEL.TOURNESOL : | @OPHELIEBRANCHU\n{INCONNU}"}) == {}


def test_inconnu_il_faut_un_titre_lisible_et_un_acces_non_vide():
    assert bd.secondes_inconnues({1: f"AB\n{INCONNU}", 2: f"\n{INCONNU}", 3: "MON TITRE\n",
                                  4: "MON TITRE", 5: "", 6: "MON TITRE\n  \t ",
                                  7: f"ab cd ef\n{INCONNU}"}) == {}
    assert bd.secondes_inconnues({1: f"ABC\n{INCONNU}"}) == {1: INCONNU}


def test_inconnu_l_acces_est_nettoye_et_borne():
    assert bd.secondes_inconnues({1: "MON TITRE\n[TARIF]   SPECIAL \t ETUDIANTS"}) == {1: INCONNU}
    assert bd.secondes_inconnues({1: "MON TITRE\n" + "X" * 200}) == {1: "X" * 120}


def test_inconnu_une_ligne_de_plus_n_est_pas_l_acces():
    assert bd.secondes_inconnues({1: f"MON TITRE\n{INCONNU}\nUNE TROISIÈME LIGNE"}) == {1: INCONNU}


def test_acces_inconnus_distincts_dans_l_ordre_des_secondes_et_bornes_a_60_signes():
    lectures = {s: f"MON TITRE\nFORMAT NUMERO {s}" for s in (10, 20, 30, 40, 50)}
    assert bd.acces_inconnus(lectures) == [
        "FORMAT NUMERO 10", "FORMAT NUMERO 20", "FORMAT NUMERO 30", "FORMAT NUMERO 40", "FORMAT NUMERO 50"]
    assert bd.acces_inconnus({}) == []
    assert bd.acces_inconnus({1: f"MON TITRE\n{INCONNU}", 9: f"MON TITRE\n{INCONNU}"}) == [INCONNU]
    assert bd.acces_inconnus({1: "MON TITRE\n" + "X" * 61}) == ["X" * 60]
    assert bd.acces_inconnus({1: "MON TITRE\n" + "X" * 60}) == ["X" * 60]
    # Deux accès qui ne diffèrent qu'après le 60e signe s'écrivent pareil : une seule ligne.
    assert bd.acces_inconnus({1: "MON TITRE\n" + "X" * 60 + "A", 9: "MON TITRE\n" + "X" * 60 + "B"}) == ["X" * 60]


def test_acces_inconnus_au_dela_de_cinq_dit_combien_restent():
    lectures = {s: f"MON TITRE\nFORMAT NUMERO {s}" for s in (50, 10, 60, 20, 70, 30, 40)}
    assert bd.acces_inconnus(lectures) == [
        "FORMAT NUMERO 10", "FORMAT NUMERO 20", "FORMAT NUMERO 30", "FORMAT NUMERO 40", "FORMAT NUMERO 50",
        "+ 2 autres"]
    six = {s: f"MON TITRE\nFORMAT NUMERO {s}" for s in (10, 20, 30, 40, 50, 60)}
    assert bd.acces_inconnus(six)[-1] == "+ 1 autre"


def test_acces_inconnus_les_doublons_ne_comptent_qu_une_fois_dans_les_restes():
    lectures = {s: f"MON TITRE\nFORMAT NUMERO {s // 100}" for s in range(100, 800, 100)}
    lectures.update({s + 1: f"MON TITRE\nFORMAT NUMERO {s // 100}" for s in range(100, 800, 100)})
    assert bd.acces_inconnus(lectures)[-1] == "+ 2 autres"


# --- les lectures réelles : deux épisodes de validation ------------------------------------------
def _episode(nom: str) -> dict[int, str]:
    brut = json.loads(FIXTURE.read_text(encoding="utf-8"))[nom]
    return {int(s): t for s, t in brut.items()}


# Vérifiés à la main contre les images des deux épisodes : (début, fin, titre) de chaque bandeau d'œuvre. Le titre
# est la lecture la plus fréquente de la suite ; 20 bandeaux dans S6-E08, 17 dans S6-E09.
S6E08 = [
    (156, 158, "LA LETTRE"),
    (536, 537, "SOIXANTE ANNÉES 80"),
    (542, 544, "SOIXANTE 9"),
    (1100, 1102, "LA LETTRE"),
    (1178, 1179, "LES PETITS MOUCHOIRS"),
    (1931, 1932, "MYTHBUSTERS"),
    (1974, 1976, "THE SLOW MO GUYS"),
    (2055, 2057, "JACKASS"),
    (2157, 2159, "FRIENDS"),
    (2298, 2300, "THE LAST OF US"),
    (6009, 6009, "AU PAYS DU PÈRE NOËL"),
    (6032, 6034, "AMADEUS"),
    (6039, 6040, "J'ESPÈRE QUE NOS ENFANTS IRONT MIEUX QUE NOUS"),   # accès lu « AU THEAIRE LA PEPINIERE »
    (6044, 6045, "BREF. 2"),
    (6122, 6124, "LANTERNS"),             # 6122 lu « DISPUNIBLE SUK HBU MAX » (4/12/2026)
    (6195, 6196, "MOBLAND"),
    (6199, 6200, "THE GENTLEMEN"),
    (6214, 6216, "PAOLO"),
    (6228, 6229, "PIERRE HILLAIRET- JOUR DE PLUIE"),
    (6332, 6334, "LA LETTRE"),
]
S6E09 = [
    (323, 325, "MIKI -GRAOU"),
    (670, 671, "ADELE CASTILLON - (RE)BELLE"),
    (745, 746, "VIDEOCLUB - AMOUR PLASTIQUE"),
    (749, 750, "ADELE CASTILLON - EN BOUCLE"),
    (783, 784, "HOT ONES MIKI, CA PIK PIK FORT QUAND MEME"),
    (911, 912, "JEANETTE - SOY REBELDE"),
    (2384, 2385, "PIERRE HILLAIRET- JOUR DE PLUIE"),
    (2805, 2806, "NARDWUAR"),
    (3075, 3076, "BLOQUÉS"),
    (3262, 3263, "ADELE CASTILLON - (RE)BELLE"),
    (3939, 3940, "ROSALIE TANGUY À LA CIGALE"),                    # accès lu « LET2 NOVEMBRE 2027 & EN TOURNEE »
    (4377, 4378, "SYNECDOCHE, NEW YORK"),
    (4457, 4459, "LA MÉMOIRE ÉTERNELLE"), # 4459 lu « DISPUNIBLE SUR IUUTES… » (4/12/2026)
    (4503, 4505, "PASSAGES - MENTEUSE, MENTEUSE SOSEP57"),
    (4763, 4764, "THE FATHER"),
    (4830, 4831, "BLONDE REDHEAD"),
    (4964, 4966, "ADELE CASTILLON - (RE)BELLE"),
]


@pytest.mark.parametrize("episode,attendu", [("S6-E08", S6E08), ("S6-E09", S6E09)])
def test_regrouper_par_cadres_donne_les_bandeaux_d_oeuvre_des_deux_episodes(episode, attendu):
    trouves = [(b["debut"], b["fin"], b["titre"]) for b in bd.regrouper(_episode(episode), par_cadres=True)]
    assert trouves == attendu


@pytest.mark.parametrize("episode", ["S6-E08", "S6-E09"])
def test_regrouper_par_cadres_ecarte_la_promo_et_les_personnes_que_l_ancien_mode_gardait(episode):
    lectures = _episode(episode)
    anciens = {b["titre"] for b in bd.regrouper(lectures)}
    nouveaux = bd.regrouper(lectures, par_cadres=True)
    assert "UNBONMOMENT20" in anciens
    assert all("UNBONMOMENT20" not in b["titre"] and "@" not in b["titre"] + b["acces"] for b in nouveaux)


def test_regrouper_par_cadres_les_deux_bandeaux_que_l_ancienne_reconnaissance_manquait():
    s6e08 = {b["debut"]: b for b in bd.regrouper(_episode("S6-E08"), par_cadres=True)}
    s6e09 = {b["debut"]: b for b in bd.regrouper(_episode("S6-E09"), par_cadres=True)}
    assert s6e08[6039]["acces"] == "AU THEAIRE LA PEPINIERE"
    assert s6e09[3939]["acces"] == "LET2 NOVEMBRE 2027 & EN TOURNEE"


@pytest.mark.parametrize("episode", ["S6-E08", "S6-E09"])
def test_aucune_seconde_inconnue_sur_les_deux_episodes(episode):
    # Tout ce que la lecture rend est un bandeau, la promo, une personne ou l'image d'entrée d'un bandeau.
    assert bd.secondes_inconnues(_episode(episode)) == {}
    assert bd.acces_inconnus(_episode(episode)) == []


def test_la_fixture_n_a_que_des_noms_de_personne_inventes():
    texte = FIXTURE.read_text(encoding="utf-8")
    assert "@GASTONLEBLANCHET" in texte and "OCTAVE FERRAND" in texte
    assert len(_episode("S6-E08")) + len(_episode("S6-E09")) == 311
