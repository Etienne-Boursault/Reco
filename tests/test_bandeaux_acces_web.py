"""Tests de `tools/bandeaux.py` pour les accès ajoutés le 28/12/2026 (décision « BANDEAUX A »).

Sur S6-E14, deux bandeaux de la fin d'épisode étaient perdus : Octobre Rose, dont la ligne 2 est une
adresse web, et l'ARSLA, dont la ligne 2 est un compte « @ », écarté comme celui d'une personne. Ce
fichier garde l'adresse web prise pour un accès, le compte d'une association gardé quand ni le titre ni
le compte ne ressemblent à une personne de l'épisode, et les accès inconnus écrits dans le fichier des
bandeaux pour la relecture. Les noms de personne sont inventés ; les attendus sont écrits en dur (F6).
Repris de la V1 (PR #297, commit `b75e7fcc`), à part de `test_bandeaux_cadres.py` (500 lignes au plus).
"""
from __future__ import annotations

import pytest

import bandeaux as bd

INCONNU = "TARIF SPECIAL ETUDIANTS"


def _cadres(texte: str):
    return bd.analyser(texte, par_cadres=True)


# --- l'adresse web -------------------------------------------------------------------------------------------
@pytest.mark.parametrize("acces", [
    "HTTPS://OCTOBREROSE.FONDATION-ARC.ORG",   # S6-E14 à 1:26:31, tel qu'il s'affiche
    "HIIPS.//0CIOBREROSE.FOUNDATION-AKC.UKG",  # la même seconde, tel que Tesseract l'a lu à l'image voisine
    "HTTP://EXEMPLE.FR",
    "WWW.ARSLA.ORG",
    "ARSLA.ORG",
    "DONS SUR FONDATION-ARC.ORG",
    "MONSITE.COM",
])
def test_acces_une_adresse_web_est_un_acces(acces):
    assert _cadres(f"OCTOBRE ROSE\n{acces}") == ("OCTOBRE ROSE", acces)


@pytest.mark.parametrize("acces", ["HTTPS", "ORGANISATION", "LE.COMTE", "WWWW", "HTT://"])
def test_acces_un_mot_proche_d_une_adresse_n_en_est_pas_une(acces):
    assert _cadres(f"OCTOBRE ROSE\n{acces}") is None


def test_acces_une_adresse_web_de_code_promotionnel_reste_ecartee():
    assert _cadres("UNBONMOMENT20\nCODE UNBONMOMENT20 SUR WWW.EXEMPLE.COM") is None


def test_l_ancien_mode_ne_prend_pas_une_adresse_web_pour_un_acces():
    """Seul le mode par cadres, celui de la chaîne, reconnaît l'adresse : l'ancien la chercherait dans le titre."""
    assert bd.analyser("OCTOBRE ROSE\nHTTPS://OCTOBREROSE.FONDATION-ARC.ORG\n") is None


# --- le compte d'une association, le compte et le site d'une personne ------------------------------------------
ANIMATION = ["Gaston Leblanchet", "Octave Ferrand", "Luciane Vernois"]


def _avec_personnes(texte: str, personnes=ANIMATION):
    return bd.analyser(texte, par_cadres=True, personnes=personnes)


def test_compte_d_une_association_garde_quand_les_personnes_sont_connues():
    assert _avec_personnes("ARSLA\n@ARSLA_") == ("ARSLA", "@ARSLA_")
    assert _avec_personnes("ARSLA\n(@ARSLA_", personnes=[]) == ("ARSLA", "(@ARSLA_")


@pytest.mark.parametrize("texte", [
    "GASTON LEBLANCHET\n@GASTONLEBLANCHET",   # un animateur ou un invité
    "LUCIANE VERNOIS\n@LUCIANE.V",
    "GASTON LEBLANCHE7\n@GASTONLEBLANCHET",   # mal lu d'une lettre
    "G4STON LEBLANCH\n@GASTONLEBLANCHET",     # le titre mal lu, le compte reconnu
    "OCTAVE FERRAND\n@OCTAVEFERRAND_",
    "@ARMEL.TOURNESOL : | @OPHELIEBRANCHU\n",  # des comptes dans la ligne du titre : un plateau d'invités
    "AB\n@AB",                                 # un titre de moins de 3 lettres
])
def test_compte_d_une_personne_de_l_episode_reste_ecarte(texte):
    assert _avec_personnes(texte) is None


@pytest.mark.parametrize("texte", [
    "LUCIANE VERNOIS\nWWW.LUCIANEVERNOIS.FR",     # le site d'une invitée
    "LE SPECTACLE\nHTTPS://GASTONLEBLANCHET.COM",  # le titre ne dit rien, l'adresse est un nom
    "OCTAVE FERRAND\nPRODUCTIONS-DU-SOIR.FR",      # le titre est un nom, l'adresse ne dit rien
])
def test_adresse_web_d_une_personne_de_l_episode_reste_ecartee(texte):
    """Comme son compte « @ », le site d'un animateur ou d'un invité n'est pas une œuvre."""
    assert _avec_personnes(texte) is None


def test_adresse_web_d_une_oeuvre_gardee_avec_ou_sans_personnes_connues():
    """Sans personnes connues, l'adresse reste gardée : c'est le cas d'Octobre Rose, presque jamais une personne."""
    texte = "OCTOBRE ROSE\nHTTPS://OCTOBREROSE.FONDATION-ARC.ORG"
    attendu = ("OCTOBRE ROSE", "HTTPS://OCTOBREROSE.FONDATION-ARC.ORG")
    assert _avec_personnes(texte) == attendu
    assert _avec_personnes(texte, personnes=None) == attendu


@pytest.mark.parametrize(("texte", "personnes"), [
    ("OCTOBRE ROSE\nHTTPS://OCTOBREROSE.FONDATION-ARC.ORG", ["Rose Martin"]),  # un prénom dans le titre de l'œuvre
    ("LE GUIDE\nWWW.GUIDEDEMARIE.FR", ["Marie Dupont"]),                       # un prénom au milieu du domaine
    ("LE GUIDE\nWWW.CASANAVOLO.FR", ["Navo"]),                                 # un nom d'un seul mot, de même
    ("FONDATION ARC\nWWW.FONDATION-ARC.ORG/MARIE-DUPONT", ["Marie Dupont"]),   # un nom dans le chemin, pas le domaine
])
def test_adresse_web_d_une_oeuvre_gardee_meme_si_un_morceau_ressemble_a_une_personne(texte, personnes):
    """L'adresse se compare au nom entier par ressemblance, domaine par domaine, jamais par morceau : un prénom
    d'invité dans un titre ou une adresse d'œuvre ne la fait pas écarter."""
    assert _avec_personnes(texte, personnes=personnes) is not None


@pytest.mark.parametrize("texte", ["JUL OFFICIEL\n@JULOFFICIEL", "JUL\n@JUL_", "MAX BIRD\nWWW.MAXBIRD.FR"])
def test_un_nom_court_se_retrouve_comme_mot_entier_du_titre(texte):
    assert _avec_personnes(texte, personnes=["Jul", "Max"]) is None


def test_un_nom_court_ne_se_retrouve_pas_dans_un_mot_plus_long():
    """« Lou » n'est pas dans « LOUVRE » : un nom de moins de 4 lettres se compare entier, jamais comme morceau."""
    assert _avec_personnes("LE LOUVRE\n@MUSEELOUVRE", personnes=["Lou"]) == ("LE LOUVRE", "@MUSEELOUVRE")
    assert _avec_personnes("LOU\n@LOU", personnes=["Lou"]) is None
    assert _avec_personnes("LE LOUVRE\nWWW.LOUVRE.FR", personnes=["Lou"]) == ("LE LOUVRE", "WWW.LOUVRE.FR")


def test_compte_sans_personnes_connues_reste_ecarte_comme_avant():
    """`personnes=None` : on ne sait pas qui est à l'antenne (F22), aucun compte n'est gardé."""
    assert bd.analyser("ARSLA\n@ARSLA_", par_cadres=True) is None
    assert _avec_personnes("ARSLA\n@ARSLA_", personnes=None) is None


def test_compte_d_une_association_avec_un_code_promotionnel_reste_ecarte():
    assert _avec_personnes("ARSLA\n@ARSLA_ CODE ARSLA20") is None


def test_regrouper_garde_le_compte_d_une_association_et_ecarte_l_invite():
    lectures = {10: "GASTON LEBLANCHET\n@GASTONLEBLANCHET", 11: "GASTON LEBLANCHET\n@GASTONLEBLANCHET",
                5182: "ARSLA\n@ARSLA_", 5183: "ARSLA\n@ARSLA_", 5184: "ARSLA\n@ARSLA_"}
    assert bd.regrouper(lectures, par_cadres=True, personnes=ANIMATION) == [
        {"debut": 5182, "fin": 5184, "titre": "ARSLA", "acces": "@ARSLA_"}]
    assert bd.regrouper(lectures, par_cadres=True) == []


# --- les accès inconnus gardés pour la relecture ----------------------------------------------------------------
def test_l_adresse_web_n_est_plus_un_acces_inconnu():
    lectures = {5191: "OCTOBRE ROSE\nHTTPS://OCTOBREROSE.FONDATION-ARC.ORG"}
    assert bd.secondes_inconnues(lectures) == {}


def test_lignes_inconnues_distinctes_dans_l_ordre_des_secondes_avec_leur_debut():
    lectures = {60: f"MON TITRE\n{INCONNU}", 61: f"MON TITRE\n{INCONNU}", 200: "AUTRE TITRE\nPRIX LIBRE",
                30: "TROISIÈME\nENTRÉE GRATUITE"}
    assert bd.lignes_inconnues(lectures) == {"inconnus": [
        {"debut": 30, "titre": "TROISIÈME", "texte": "ENTRÉE GRATUITE"},
        {"debut": 60, "titre": "MON TITRE", "texte": INCONNU},
        {"debut": 200, "titre": "AUTRE TITRE", "texte": "PRIX LIBRE"}], "inconnus_total": 3}


def test_lignes_inconnues_aucune_ne_donne_rien():
    assert bd.lignes_inconnues({30: "KARMA\nDISPONIBLE SUR ARTE"}) == {}


def test_lignes_inconnues_coupees_aux_premieres_avec_le_total():
    lectures = {s * 10: f"TITRE {s}\nACCES NUMERO {s}" for s in range(25)}
    lignes = bd.lignes_inconnues(lectures)
    assert len(lignes["inconnus"]) == 20
    assert lignes["inconnus"][0] == {"debut": 0, "titre": "TITRE 0", "texte": "ACCES NUMERO 0"}
    assert lignes["inconnus_total"] == 25
    assert bd.lire_fichier({"v": 1, "etat": "lu", "bandeaux": [], **lignes}, strict=True) is not None


def test_lignes_inconnues_deux_titres_au_meme_acces_font_deux_lignes():
    """Deux œuvres vendues sous la même formule : une seule ligne en cacherait une, sans même dire son titre."""
    lectures = {100: f"LE GRAND SOIR\n{INCONNU}", 900: f"MARÉE BASSE\n{INCONNU}", 1500: f"MARÉE BASSE\n{INCONNU}"}
    assert bd.lignes_inconnues(lectures) == {"inconnus": [
        {"debut": 100, "titre": "LE GRAND SOIR", "texte": INCONNU},
        {"debut": 900, "titre": "MARÉE BASSE", "texte": INCONNU}], "inconnus_total": 2}


def test_lignes_inconnues_les_variantes_d_un_meme_bandeau_font_une_ligne_la_plus_lue():
    lectures = {40: "MAREE BASE\nTARIF SPEC1AL ETUD", 41: f"MARÉE BASSE\n{INCONNU}", 42: f"MARÉE BASSE\n{INCONNU}",
                43: "MARÉE BASSE.\nTARIF SPECIAL ETUDIANIS"}
    assert bd.lignes_inconnues(lectures) == {"inconnus": [
        {"debut": 40, "titre": "MARÉE BASSE", "texte": INCONNU}], "inconnus_total": 1}


def test_lignes_inconnues_les_variantes_de_lecture_ne_chassent_pas_un_autre_bandeau():
    """Coupée aux 20 premières lignes, la liste comptait chaque variante : le dernier bandeau n'y entrait plus."""
    lectures = {s: f"MARÉE BASSE\nTARIF {'X' * (s + 1)}" for s in range(25)}
    lectures[900] = "LE GRAND SOIR\nPRIX LIBRE"
    lignes = bd.lignes_inconnues(lectures)
    assert [ligne["titre"] for ligne in lignes["inconnus"]] == ["MARÉE BASSE", "LE GRAND SOIR"]
    assert lignes["inconnus_total"] == 2


# --- la revue du report dans la V2 (28/12/2026) ------------------------------------------------------------------
def test_un_compte_qui_finit_comme_un_domaine_n_est_pas_une_adresse_web():
    """« @LUCIANEVERNOIS.FR » est un compte : sans animateurs connus, il reste écarté comme les autres."""
    assert _avec_personnes("LUCIANE VERNOIS\n@LUCIANEVERNOIS.FR", personnes=None) is None
    assert _avec_personnes("ARSLA\n@ARSLA_ WWW.ARSLA.ORG", personnes=None) == ("ARSLA", "@ARSLA_ WWW.ARSLA.ORG")
    assert _avec_personnes("ARSLA\nDONS@ARSLA.ORG", personnes=None) == ("ARSLA", "DONS@ARSLA.ORG")  # un courriel


@pytest.mark.parametrize("acces", [
    "WWW.FONDATION-ARC.ORG/MARIE-DUPONT.HTML",
    "HTTPS://FONDATION-ARC.ORG/P/MARIE.DUPONT.PHP",
])
def test_le_chemin_d_une_adresse_ne_se_compare_a_personne_meme_avec_un_point(acces):
    assert _avec_personnes(f"FONDATION ARC\n{acces}", personnes=["Marie Dupont"]) == ("FONDATION ARC", acces)


@pytest.mark.parametrize("texte", [
    "LUCIANE VERNOIS, HUMORISTE\nWWW.LVPROD.FR",          # le nom entier au milieu du titre
    "HUMORISTE\nWWW.LUCIANEVERNOIS-OFFICIEL.FR",          # ou au milieu du domaine
    "HUMORISTE\nHTTPS.//LUCIANE-VERNOIS-OFFICIEL.FR/X",
])
def test_adresse_web_le_nom_entier_d_une_personne_se_retrouve_au_milieu(texte):
    """Un prénom seul au milieu ne suffit pas (« GUIDEDEMARIE.FR »), le prénom et le nom ensemble, si."""
    assert _avec_personnes(texte) is None


@pytest.mark.parametrize("texte", ["LE SON\n@JUL_OFFICIEL", "LE SON\nWWW.JUL_OFFICIEL.FR"])
def test_un_nom_court_se_retrouve_aussi_devant_un_tiret_bas(texte):
    assert _avec_personnes(texte, personnes=["Jul"]) is None


# Une personne : son site, bien lu, est écarté ; mal lu (« G4ST0N »), il passerait seul pour une œuvre.
SITE = "GASTON LEBLANCHET\nWWW.GASTONLEBLANCHET.FR"
SITE_MAL_LU = "G4ST0N LEBL4NCH\nWWW.G4ST0NLEBL4NCH.FR"
OEUVRE = "KARNAK\nWWW.KARNAK-LEFILM.FR"
OEUVRE_MAL_LUE = "KARIM\nWWW.KARNAK-LEFILM.FR"


def _regroupes(lectures, personnes=ANIMATION):
    return [(b["debut"], b["fin"], b["titre"]) for b in bd.regrouper(lectures, par_cadres=True, personnes=personnes)]


@pytest.mark.parametrize("lectures", [
    {10: SITE_MAL_LU, 11: SITE, 12: SITE},
    {10: SITE, 11: SITE_MAL_LU},                 # à égalité, écarté : la ligne reste visible dans la relecture
    {10: SITE_MAL_LU, 13: SITE},                 # à 3 s, c'est encore le même bandeau
    {10: SITE, 13: SITE_MAL_LU},
    {10: "GASTON LEBLANCHET\n@GASTONLEBLANCHET", 11: "G4ST0N LEBL4NCH\n@G4ST0NLEBL4NCH"},
], ids=["une sur trois", "égalité", "3 s après", "3 s avant", "compte"])
def test_une_seconde_mal_lue_ne_fait_pas_une_oeuvre_du_bandeau_d_une_personne(lectures):
    assert _regroupes(lectures) == []


@pytest.mark.parametrize(("lectures", "personnes", "attendu"), [
    ({10: OEUVRE, 11: OEUVRE, 12: OEUVRE_MAL_LUE}, ["Karim Dupont"], [(10, 11, "KARNAK")]),
    ({10: SITE_MAL_LU, 14: SITE}, ANIMATION, [(10, 10, "G4ST0N LEBL4NCH")]),
    ({10: SITE, 14: SITE_MAL_LU}, ANIMATION, [(14, 14, "G4ST0N LEBL4NCH")]),
    ({10: "OCTOBRE ROSE\nWWW.FONDATION-ARC.ORG", 11: SITE, 12: SITE}, ANIMATION, [(10, 10, "OCTOBRE ROSE")]),
    ({10: "KARNAK\nAU CINÉMA, WWW.KARNAK-LEFILM.FR"} | dict.fromkeys(
        (11, 12), "KARIM\nAU C1N3M4, WWW.KARNAK-LEFILM.FR"), ["Karim Dupont"], [(10, 10, "KARNAK")]),
], ids=["œuvre mal lue une fois", "à 4 s après", "à 4 s avant", "un autre titre", "un accès connu"])
def test_les_secondes_voisines_ne_font_pas_perdre_une_oeuvre(lectures, personnes, attendu):
    """Une œuvre ne se perd que si elle est lue comme une personne au moins aussi souvent ; un accès connu, jamais."""
    assert _regroupes(lectures, personnes) == attendu


def test_une_oeuvre_ecartee_pour_un_nom_proche_reste_visible_dans_la_relecture():
    """« Karma » ressemble à « Karim » : le bandeau est écarté, la ligne dit pourquoi (issue 298 de la V1)."""
    lectures = {70: "KARMA\nWWW.KARMA-LEFILM.FR", 71: "KARMA\nWWW.KARMA-LEFILM.FR"}
    assert _regroupes(lectures, ["Karim Dupont"]) == []
    lignes = bd.lignes_inconnues(lectures, ["Karim Dupont"])
    assert lignes == {"inconnus": [{"debut": 70, "titre": "KARMA", "texte": "WWW.KARMA-LEFILM.FR",
                                    "personne": True}], "inconnus_total": 1}
    assert bd.lire_fichier({"v": 1, "etat": "lu", "bandeaux": [], **lignes}, strict=True) is not None
    assert bd.lignes_inconnues(lectures, ["Octave Ferrand"]) == {}


def test_un_bandeau_ecarte_par_ses_voisines_reste_visible_aussi():
    """Sans cela, la seconde mal lue passerait pour expliquée et cacherait tout le bandeau."""
    lignes = bd.lignes_inconnues({10: SITE_MAL_LU, 11: SITE, 12: SITE}, ANIMATION)
    assert lignes == {"inconnus": [{"debut": 10, "titre": "GASTON LEBLANCHET", "texte": "WWW.GASTONLEBLANCHET.FR",
                                    "personne": True}], "inconnus_total": 1}


# --- la revue des corrections (28/12/2026) : ce qu'un nom écarte ne disparaît jamais sans trace -------------------
def _a_revoir(titre, texte, debut):
    return {"inconnus": [{"debut": debut, "titre": titre, "texte": texte, "personne": True}], "inconnus_total": 1}


def test_un_compte_ecarte_par_ses_voisines_va_dans_la_relecture():
    """« KARNAK » lu une fois « KARIM » : la suite tombe à égalité, et sa ligne à « @ » reste visible."""
    lectures = {10: "KARNAK\n@KARNAK_LEFILM", 11: "KARIM\n@KARNAK_LEFILM"}
    assert _regroupes(lectures, ["Karim Dupont"]) == []
    assert bd.lignes_inconnues(lectures, ["Karim Dupont"]) == _a_revoir("KARNAK", "@KARNAK_LEFILM", 10)


@pytest.mark.parametrize("voisine", ["TASK\nDISPONIBLE SUR ARTE", "KARIM DUPONT\n@KARIMDUPONT", "TASK\nCODE PROMO UBM"])
def test_une_adresse_ecartee_reste_visible_a_cote_d_une_autre_ligne(voisine):
    """Le filtre des 3 s vise l'image de transition d'un bandeau gardé, pas une autre œuvre."""
    lignes = bd.lignes_inconnues({70: "KARMA\nWWW.KARMA-LEFILM.FR", 73: voisine}, ["Karim Dupont"])
    assert lignes == _a_revoir("KARMA", "WWW.KARMA-LEFILM.FR", 70)


def test_une_seconde_mal_lue_d_une_oeuvre_gardee_n_est_pas_a_revoir():
    assert bd.lignes_inconnues({10: OEUVRE, 11: OEUVRE, 12: OEUVRE_MAL_LUE}, ["Karim Dupont"]) == {}
    loin = {10: OEUVRE, 11: OEUVRE, 15: OEUVRE_MAL_LUE}  # à 4 s, ce n'est plus la même ligne
    assert bd.lignes_inconnues(loin, ["Karim Dupont"]) == _a_revoir("KARIM", "WWW.KARNAK-LEFILM.FR", 15)


@pytest.mark.parametrize("acces", ["CONTACT@KARMA-LEFILM.FR", "@KARMA_LEFILM WWW.KARMA-LEFILM.FR"])
def test_un_courriel_ou_une_adresse_a_cote_d_un_compte_reste_visible(acces):
    assert bd.lignes_inconnues({70: f"KARMA\n{acces}"}, ["Karim Dupont"]) == _a_revoir("KARMA", acces, 70)


def test_une_ligne_a_revoir_n_explique_pas_sa_voisine():
    """Un courriel écarté porte un « @ », mais il n'explique rien : l'autre ligne inconnue reste visible aussi."""
    lectures = {70: "KARMA\nCONTACT@KARMA-LEFILM.FR", 73: "TASK\nLIGNE JAMAIS VUE"}
    assert bd.lignes_inconnues(lectures, ["Karim Dupont"]) == {"inconnus": [
        {"debut": 70, "titre": "KARMA", "texte": "CONTACT@KARMA-LEFILM.FR", "personne": True},
        {"debut": 73, "titre": "TASK", "texte": "LIGNE JAMAIS VUE"}], "inconnus_total": 2}


@pytest.mark.parametrize("acces", ["HTTPS.I/LUCIANEVERNOIS.FR", "HIIPS:/I/LUCIANEVERNOIS.FR/X", "HTTP://LUCIANEVERNOIS.FR"])
def test_une_barre_mal_lue_ne_cache_pas_le_domaine_d_une_personne(acces):
    assert _avec_personnes(f"HUMORISTE\n{acces}") is None


@pytest.mark.parametrize("titre", ["LUCIANE VERNOIS - MARÉE BASSE", "LUCIANE VERNOIS - HUMORISTE"])
def test_le_nom_d_un_invite_suivi_d_un_tiret_est_a_revoir(titre):
    """Une œuvre ou un métier suit le tiret, rien ne les distingue : pas de bandeau, mais la ligne se voit."""
    acces = "WWW.THEATRE-DU-SOIR.FR"
    assert _avec_personnes(f"{titre}\n{acces}") is None
    assert bd.lignes_inconnues({70: f"{titre}\n{acces}"}, ["Luciane Vernois"]) == _a_revoir(titre, acces, 70)


def test_un_nom_court_ne_compte_qu_en_tete_d_un_morceau_de_compte():
    assert _avec_personnes("TASK\n@HBO_MAX", personnes=["Max"]) == ("TASK", "@HBO_MAX")
    for compte in ("@_MAX_OFFICIEL", "@OFFICIEL.MAX_13", "@OFFICIEL._MAX_13"):
        assert _avec_personnes(f"TASK\n{compte}", personnes=["Max"]) is None, compte


def test_un_dossier_du_chemin_n_est_pas_un_protocole():
    acces = "WWW.FONDATION-ARC.ORG/HELP/LUCIANE.VERNOIS.PHP"
    assert _avec_personnes(f"TASK\n{acces}") == ("TASK", acces)


# --- la revue de la PR V1 #300 (28/12/2026) : une voisine n'est la même ligne que si l'accès ressemble aussi ------
@pytest.mark.parametrize("acces", ["@MARIEDUPONT", "WWW.MARIEDUPONT.FR"])
def test_le_bandeau_d_un_invite_ne_fait_pas_tomber_une_oeuvre_au_titre_proche(acces):
    film = "MARIE-ANTOINETTE\nWWW.MARIEANTOINETTE-LEFILM.FR"
    lectures = {s: f"MARIE DUPONT\n{acces}" for s in (10, 11, 12)} | {14: film, 15: film}
    assert _regroupes(lectures, ["Marie Dupont"]) == [(14, 15, "MARIE-ANTOINETTE")]


@pytest.mark.parametrize(("film", "site"), [
    ("MARIE DUPRE", "WWW.MARIEDUPRE-LEFILM.FR"), ("MARIE DUBOIS", "WWW.MARIEDUBOIS.FR")])
def test_le_site_a_moitie_apparu_d_une_invitee_ne_fait_pas_tomber_un_film_au_titre_proche(film, site):
    """« WWW.MARIE » commence les deux sites : il ne dit pas lequel est celui de l'invitée (28/12/2026)."""
    lectures = {10: f"{film}\n{site}", 11: "MARIE DUPONT\nWWW.MARIE"}
    assert _regroupes(lectures, ["Marie Dupont"]) == [(10, 10, film)]


def test_un_invite_a_la_meme_adresse_ne_fait_pas_tomber_une_oeuvre():
    lectures = {10: "OCTOBRE ROSE\nWWW.FONDATION-ARC.ORG"} | {
        s: "GASTON LEBLANCHET\nWWW.FONDATION-ARC.ORG" for s in (11, 12)}
    assert _regroupes(lectures) == [(10, 10, "OCTOBRE ROSE")]


def test_une_oeuvre_ecartee_ne_se_cache_pas_derriere_un_bandeau_au_titre_proche():
    lectures = {70: "KARMA\nWWW.KARMA-LEFILM.FR", 73: "KARNAK\nDISPONIBLE SUR ARTE"}
    assert _regroupes(lectures, ["Karim Dupont"]) == [(73, 73, "KARNAK")]
    assert bd.lignes_inconnues(lectures, ["Karim Dupont"]) == _a_revoir("KARMA", "WWW.KARMA-LEFILM.FR", 70)


def test_une_oeuvre_a_compte_ecartee_pour_son_titre_reste_visible():
    """Seul le titre ressemble à l'invité : rien ne dit que le compte est le sien."""
    lectures = {70: "KARMA\n@KARMA_LEFILM", 71: "KARMA\n@KARMA_LEFILM"}
    assert _regroupes(lectures, ["Karim Dupont"]) == []
    assert bd.lignes_inconnues(lectures, ["Karim Dupont"]) == _a_revoir("KARMA", "@KARMA_LEFILM", 70)
    assert bd.lignes_inconnues({70: "KARMA\n@DUPONTOFFICIEL"}, ["Karim Dupont"]) == {}


def test_le_compte_d_une_personne_n_est_pas_une_ligne_a_revoir():
    assert bd.lignes_inconnues({10: "LUCIANE VERNOIS\n@LUCIANEVERNOIS"}, ANIMATION) == {}
