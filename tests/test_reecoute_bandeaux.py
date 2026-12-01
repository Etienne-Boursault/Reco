"""Tests de `tools/reecoute_bandeaux.py` : la fenêtre, l'appel et le choix de la carte.

Décisions d'Étienne du 1/12/2026 (15 h 48 et 15 h 50). Les cas viennent des épisodes réels (S6-E10, S6-E11, S6-E07),
réécrits à la main et en dur : aucune donnée réelle. Le client du modèle est un double (`_reecoute_fakes`) : aucun appel
réel. Les attendus sont écrits en clair, jamais recalculés par le code testé.
"""
from __future__ import annotations

import logging

import pytest

import consigne_extraction as ce
from _reecoute_fakes import (
    CITATION_DUNE,
    CITATION_FOLAMOUR,
    CITATION_GAULLE,
    CITATION_RUMOURS,
    FOLAMOUR,
    GAULLE,
    INDICATION_FOLAMOUR,
    LIGNE_FOLAMOUR,
    RUMOURS,
    Client,
    _bandeaux,
    _carte,
    _extrait,
    _fiches,
    _reco,
    _reecouter,
    _source,
    _transcription,
    monter_depot,
)

depot = pytest.fixture(monter_depot)


# ===== l'indication ============================================================
def test_le_texte_de_l_indication():
    assert ce.INDICATION_REECOUTE.format(titre="DOCTEUR FOLAMOUR 7", heure="00:14:49") == (
        "[Indication, pas dans l'audio] L'écran affiche « DOCTEUR FOLAMOUR 7 » à 00:14:49. Cherche dans cet "
        "extrait l'œuvre que l'écran affiche, même si elle n'est que citée ou comparée ; elle peut être dite par "
        "son titre anglais ou par un titre approximatif. Donne son titre exact, en français s'il existe. La citation "
        "est la phrase où l'œuvre est nommée. Ajoute le champ « dit » : les mots exacts, copiés de la citation, par "
        "lesquels l'œuvre y est nommée (son titre anglais, ou un titre inexact).")


# ===== la fenêtre et l'appel ===================================================
def test_l_extrait_ne_contient_que_l_indication_et_les_lignes_de_la_fenetre(depot):
    _bandeaux(FOLAMOUR)
    client = Client([])

    _reecouter(client)

    assert _extrait(client) == [
        INDICATION_FOLAMOUR,
        "[00:13:19] Je te le demande.",
        "[00:14:21] Mais vous présentez le film Jupiter qui sort le 18 novembre au cinéma.",
        LIGNE_FOLAMOUR,
        "[00:14:47] ce côté un peu bunker et il a des décisions à prendre.",
        "[00:14:54] On est loin du président de Rumors.",
        "[00:15:00] C'était la satire Rumors.",
        "[00:15:01] C'était une satire sur un G7 Apocalypse.",
        "[00:15:21] Dernière ligne de la fenêtre."]


def test_la_fenetre_va_de_90_s_avant_le_debut_a_30_s_apres_la_fin(depot):
    """Bandeau de 1000 à 1002 : lignes de 910 (00:15:10) à 1032 (00:17:12) comprises, 909 et 1033 exclues."""
    _transcription("".join(f"[{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}] ligne {s}\n" for s in range(900, 1100)))
    _bandeaux({"debut": 1000, "fin": 1002, "titre": "FIASCORAMA", "acces": "TV"})
    client = Client([])

    _reecouter(client)

    lignes = _extrait(client)[1:]
    assert (lignes[0], lignes[-1], len(lignes)) == ("[00:15:10] ligne 910", "[00:17:12] ligne 1032", 123)


def test_un_groupe_de_deux_bandeaux_lointains_reunit_leurs_deux_fenetres(depot):
    _transcription("".join(f"[{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}] ligne {s}\n"
                           for s in range(900, 3200, 10)))
    _bandeaux({"debut": 1000, "fin": 1002, "titre": "FIASCORAMA", "acces": "TV"},
              {"debut": 3000, "fin": 3002, "titre": "FIASCORAMA", "acces": "TV"})
    client = Client([])

    _reecouter(client)

    assert len(client.appels) == 1
    lignes = _extrait(client)[1:]
    assert "[00:15:10] ligne 910" in lignes and "[00:51:10] ligne 3070" not in lignes
    assert "[00:50:00] ligne 3000" in lignes and "[00:33:20] ligne 2000" not in lignes


def test_trois_groupes_qui_se_chevauchent_font_un_seul_appel_et_un_groupe_lointain_un_autre(depot):
    _transcription("".join(f"[{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}] ligne {s}\n"
                           for s in range(900, 5400, 10)))
    _bandeaux({"debut": 1000, "fin": 1002, "titre": "FIASCORAMA", "acces": "TV"},
              {"debut": 1100, "fin": 1102, "titre": "HIPPOCRATE", "acces": "TV"},
              {"debut": 1200, "fin": 1202, "titre": "POINT LIMITE", "acces": "TV"},
              {"debut": 5000, "fin": 5002, "titre": "TRUE DETECTIVE", "acces": "TV"})
    client = Client([], [])

    resultats = _reecouter(client)

    assert len(client.appels) == 2
    assert [r.etat for r in resultats] == ["vide"] * 4
    premier = _extrait(client, 0)
    assert [ligne[:32] for ligne in premier[:3]] == [
        "[Indication, pas dans l'audio] L", "[Indication, pas dans l'audio] L", "[Indication, pas dans l'audio] L"]
    assert premier[3] == "[00:15:10] ligne 910" and premier[-1] == "[00:20:30] ligne 1230"


# ===== le choix de la carte ====================================================
@pytest.mark.parametrize("annonce", ["00:14:42", "00:15:22", "00:14:02"], ids=["juste", "plus-40-s", "moins-40-s"])
def test_docteur_folamour_prend_le_minutage_de_la_ligne_ou_la_citation_est_dite(depot, annonce):
    _bandeaux(FOLAMOUR)

    resultats = _reecouter(Client([_reco("Docteur Folamour", CITATION_FOLAMOUR, annonce)]))

    assert [r.etat for r in resultats] == ["creee"]
    fiche = _fiches()["0001.json"]
    assert (fiche["title"], fiche["timestamp"], fiche["quote"]) == ("Docteur Folamour", "00:14:42", CITATION_FOLAMOUR)


def test_strangelove_et_folamour_rendus_pour_un_meme_bandeau_donnent_une_seule_carte(depot):
    _bandeaux(FOLAMOUR)
    recos = [_reco("Docteur Strangelove", CITATION_FOLAMOUR), _reco("Docteur Folamour", CITATION_FOLAMOUR)]

    resultats = _reecouter(Client(recos))

    assert [f["title"] for f in _fiches().values()] == ["Docteur Folamour"]
    assert resultats[0].refusees == [("Docteur Strangelove", "ne ressemble à aucun bandeau à créer")]


def test_de_gaulle_dit_a_la_ligne_de_00_26_39_alors_que_le_modele_annonce_00_27_20(depot):
    _bandeaux(GAULLE)

    _reecouter(Client([_reco("La Bataille de Gaulle", CITATION_GAULLE, "00:27:20", dit="De Gaulle")]))

    fiche = _fiches()["0001.json"]
    assert (fiche["title"], fiche["timestamp"]) == ("La Bataille de Gaulle", "00:26:39")


def test_un_long_bandeau_refuse_le_sommet_des_dieux_et_garde_rumours(depot):
    _bandeaux(RUMOURS)
    recos = [_reco("Le Sommet des dieux", CITATION_RUMOURS, dit="Rumors"), _reco("Rumours", CITATION_RUMOURS, dit="Rumors")]

    resultats = _reecouter(Client(recos))

    assert [f["title"] for f in _fiches().values()] == ["Rumours"]
    assert resultats[0].refusees == [("Le Sommet des dieux", "ne ressemble à aucun bandeau à créer")]


def test_deux_groupes_dans_la_meme_fenetre_donnent_une_carte_chacun_avec_un_seul_appel(depot):
    _bandeaux(FOLAMOUR, RUMOURS)
    client = Client([_reco("Rumours", CITATION_RUMOURS, dit="Rumors"), _reco("Docteur Folamour", CITATION_FOLAMOUR),
                     _reco("Un bon moment", CITATION_FOLAMOUR)])

    resultats = _reecouter(client)

    assert len(client.appels) == 1
    assert [r.refusees for r in resultats] == [[("Un bon moment", "titre de la source")]] * 2
    assert [(r.titre, r.reco["title"], r.etat) for r in resultats] == [
        ("DOCTEUR FOLAMOUR 7", "Docteur Folamour", "creee"), ("RUMOURS, NUIT BLANCHE AU SOMMET", "Rumours", "creee")]
    assert sorted(f["title"] for f in _fiches().values()) == ["Docteur Folamour", "Rumours"]


def test_une_citation_dite_hors_de_la_fenetre_est_refusee_et_la_phrase_de_l_indication_aussi(depot, caplog):
    _bandeaux(FOLAMOUR)
    caplog.set_level(logging.INFO)
    indication = "L'écran affiche « DOCTEUR FOLAMOUR 7 » à 00:14:49. Cherche dans cet extrait l'œuvre que l'écran affiche"
    recos = [_reco("Docteur Folamour", CITATION_DUNE), _reco("Docteur Folamour", indication)]

    resultats = _reecouter(Client(recos))

    assert _fiches() == {}
    assert resultats[0].etat == "refusees"
    assert resultats[0].refusees == [("Docteur Folamour", "citation introuvable dans la fenêtre")] * 2
    assert "« Docteur Folamour » refusée (citation introuvable dans la fenêtre)" in caplog.text


def test_une_reco_sans_citation_est_refusee(depot):
    _bandeaux(FOLAMOUR)

    resultats = _reecouter(Client([{"title": "Docteur Folamour", "type": "film"}]))

    assert (_fiches(), resultats[0].etat) == ({}, "refusees")


def test_la_promo_de_l_emission_ne_fait_aucun_appel(depot, caplog):
    _bandeaux({"debut": 3491, "fin": 3493, "titre": "UN BON MOMENT- ALBERT DUPONTEL, CE GRAND MAITRE DU CINEMA",
               "acces": "TV"})
    caplog.set_level(logging.INFO)
    client = Client()

    resultats = _reecouter(client)

    assert (client.appels, _fiches(), [r.etat for r in resultats]) == ([], {}, ["promo"])
    assert "titre de la source" in caplog.text


def test_le_titre_de_la_source_est_lu_dans_la_source_pas_ecrit_en_dur(depot):
    _source("Ça se passe ailleurs")
    _bandeaux({"debut": 900, "fin": 902, "titre": "UN BON MOMENT- ALBERT DUPONTEL", "acces": "TV"},
              {"debut": 3491, "fin": 3493, "titre": "CA SE PASSE AILLEURS- MARIE DUPONT", "acces": "TV"})
    client = Client([])

    resultats = _reecouter(client)

    assert [r.etat for r in resultats] == ["vide", "promo"]
    assert len(client.appels) == 1


def test_une_reco_au_titre_de_la_source_rendue_dans_un_autre_groupe_est_refusee(depot):
    _bandeaux(FOLAMOUR)

    resultats = _reecouter(Client([_reco("Un bon moment", CITATION_FOLAMOUR),
                                   _reco("Docteur Folamour", CITATION_FOLAMOUR)]))

    assert resultats[0].refusees == [("Un bon moment", "titre de la source")]
    assert [f["title"] for f in _fiches().values()] == ["Docteur Folamour"]


def test_un_bandeau_fondu_dans_la_fenetre_ne_donne_rien_et_la_carte_de_l_audio_reste_identique(depot):
    """La fenêtre d'« UNE BONNE SOIREE » contient « JUSTE UNE ILLUSION F 4 », fondu dans la carte de l'audio."""
    _transcription("[01:08:45] juste une illusion c'est un très bon film\n[01:10:05] une bonne soirée avec lui, vraiment\n")
    _bandeaux({"debut": 4119, "fin": 4120, "titre": "JUSTE UNE ILLUSION F 4", "acces": "TV"},
              {"debut": 4209, "fin": 4210, "titre": "UNE BONNE SOIREE", "acces": "TV"})
    audio = _carte("0001", "ds-0001", "Juste une illusion", "01:08:45", quote="juste une illusion c'est un très bon film")
    avant = audio.read_bytes()
    recos = [_reco("Juste une illusion (film)", "juste une illusion c'est un très bon film"),
             _reco("Une bonne soirée", "une bonne soirée avec lui, vraiment")]

    resultats = _reecouter(Client(recos))

    assert audio.read_bytes() == avant
    assert sorted(_fiches()) == ["0001.json", "0002.json"]
    assert _fiches()["0002.json"]["title"] == "Une bonne soirée"
    assert resultats[0].refusees == [("Juste une illusion (film)", "ne ressemble à aucun bandeau à créer")]


def test_une_oeuvre_deja_couverte_ne_cree_rien_et_le_journal_nomme_la_carte(depot, caplog):
    """Le bandeau « GIRS » est libre (aucune carte ne lui ressemble), mais « Girls » ressemble à « Girls (série) »."""
    _transcription("[00:22:05] on a revu Girls cet été, une série géniale\n")
    _bandeaux({"debut": 1329, "fin": 1329, "titre": "GIRS", "acces": "TV"})
    _carte("0001", "ds-0001", "Girls (série)", "01:00:00")
    caplog.set_level(logging.INFO)

    resultats = _reecouter(Client([_reco("Girls", "on a revu Girls cet été, une série géniale")]))

    assert sorted(_fiches()) == ["0001.json"]
    assert (resultats[0].etat, resultats[0].cause) == ("couverte", "ds-0001 « Girls (série) »")
    assert "ds-0001" in caplog.text


def test_deux_groupes_qui_rendent_le_meme_titre_ne_font_qu_une_carte(depot):
    """Les cartes sont relues juste avant chaque création, y compris celles créées plus tôt dans le même passage."""
    _transcription("[00:16:20] ce soir une bonne soirée avec lui\n[01:23:10] une bonne soirée encore une fois\n")
    _bandeaux({"debut": 1000, "fin": 1002, "titre": "BONNE SOIREE", "acces": "TV"},
              {"debut": 5000, "fin": 5002, "titre": "UNE BONNE SOIREE LIVE SHOW", "acces": "TV"})
    client = Client([_reco("Une bonne soirée", "ce soir une bonne soirée avec lui")],
                    [_reco("Une bonne soirée", "une bonne soirée encore une fois")])

    resultats = _reecouter(client)

    assert len(client.appels) == 2
    assert [r.etat for r in resultats] == ["creee", "couverte"]
    assert sorted(_fiches()) == ["0001.json"]


def test_la_meilleure_reco_est_celle_au_meme_titre_avant_celle_au_morceau_commun(depot):
    """Deux recos passent : celle au titre du bandeau l'emporte sur « Docteur Folamour » (morceau commun de 15 lettres)."""
    titre = "DOCTEUR FOLAMOUR 7 AVEC PETER SELLERS"
    citation = "on revoit Docteur Folamour 7 avec Peter Sellers, un classique, vraiment"
    _transcription(f"[00:14:42] {citation}\n")
    _bandeaux({"debut": 889, "fin": 891, "titre": titre, "acces": "VOD"})
    recos = [_reco("Docteur Folamour", citation), _reco("Docteur Folamour 7 avec Peter Sellers", citation)]

    resultats = _reecouter(Client(recos))

    assert [f["title"] for f in _fiches().values()] == ["Docteur Folamour 7 avec Peter Sellers"]
    assert resultats[0].refusees == [("Docteur Folamour", "une autre reco ressemble davantage")]


def test_entre_deux_morceaux_communs_le_plus_long_l_emporte(depot):
    """« Docteur Folamour » (15 lettres communes) passe avant « Folamour » (8 lettres, 100 % de son titre)."""
    _bandeaux({"debut": 889, "fin": 891, "titre": "DOCTEUR FOLAMOUR 7 AVEC PETER SELLERS", "acces": "VOD"})
    recos = [_reco("Folamour", CITATION_FOLAMOUR), _reco("Docteur Folamour", CITATION_FOLAMOUR)]

    resultats = _reecouter(Client(recos))

    assert [f["title"] for f in _fiches().values()] == ["Docteur Folamour"]
    assert resultats[0].refusees == [("Folamour", "une autre reco ressemble davantage")]


# ===== la citation nomme l'œuvre (revue du tour 1, T1-2) ========================
def test_une_citation_qui_ne_nomme_pas_l_oeuvre_ne_cree_pas_de_carte(depot, caplog):
    """Le bandeau est « DOCTEUR FOLAMOUR 7 », le modèle recopie le titre de l'écran et cite une phrase sur Rumours."""
    _bandeaux(FOLAMOUR)
    caplog.set_level(logging.INFO)

    resultats = _reecouter(Client([_reco("Docteur Folamour", CITATION_RUMOURS)]))

    assert (_fiches(), resultats[0].etat) == ({}, "refusees")
    assert resultats[0].refusees == [("Docteur Folamour", "la citation ne nomme pas l'œuvre")]
    assert "la citation ne nomme pas l'œuvre" in caplog.text


def test_thomas_wiesel_dont_la_citation_ne_nomme_pas_l_artiste_reste_sans_carte(depot):
    _transcription("[00:10:00] Il y en a qui sont dispo sur YouTube.\n")
    _bandeaux({"debut": 600, "fin": 602, "titre": "THOMAS WIESEL", "acces": "TV"})

    resultats = _reecouter(Client([_reco("Thomas Wiesel", "Il y en a qui sont dispo sur YouTube.")]))

    assert (_fiches(), resultats[0].etat) == ({}, "refusees")


@pytest.mark.parametrize(("bandeau", "titre", "citation", "dit"), [
    ("RUMOURS, NUIT BLANCHE AU SOMMET", "Rumours, nuit blanche au sommet", "On est loin du président de Rumors.", "Rumors"),
    ("EN THERAPIE", "En thérapie", "on a regardé En thérapie hier soir, la saison trois", None),
    ("DOCTEUR FOLAMOUR 7", "Docteur Folamour", "c'est un peu comme Strangelove, ce genre de huis clos", "Strangelove"),
], ids=["rumours", "en-therapie", "strangelove"])
def test_une_citation_qui_nomme_l_oeuvre_sous_un_titre_approche_cree_la_carte(depot, bandeau, titre, citation, dit):
    _transcription(f"[00:14:54] {citation}\n")
    _bandeaux({"debut": 898, "fin": 900, "titre": bandeau, "acces": "VOD"})

    resultats = _reecouter(Client([_reco(titre, citation, dit=dit)]))

    assert [r.etat for r in resultats] == ["creee"]
    assert _fiches()["0001.json"]["title"] == titre


@pytest.mark.parametrize("dit", [None, "Barry Lyndon", "le"], ids=["sans-dit", "dit-absent-de-la-citation", "dit-trop-court"])
def test_une_citation_au_titre_anglais_sans_dit_utilisable_reste_refusee(depot, dit):
    citation = "c'est un peu comme Strangelove, ce genre de huis clos"
    _transcription(f"[00:14:54] {citation}\n")
    _bandeaux({"debut": 898, "fin": 900, "titre": "DOCTEUR FOLAMOUR 7", "acces": "VOD"})

    resultats = _reecouter(Client([_reco("Docteur Folamour", citation, dit=dit)]))

    assert (_fiches(), resultats[0].refusees) == ({}, [("Docteur Folamour", "la citation ne nomme pas l'œuvre")])


def test_l_indication_demande_le_champ_dit():
    assert "« dit »" in ce.INDICATION_REECOUTE


def test_l_indication_dit_que_la_citation_est_la_phrase_ou_l_oeuvre_est_nommee():
    assert "La citation est la phrase où l'œuvre est nommée." in ce.INDICATION_REECOUTE


# ===== la citation se cherche dans toutes les fenêtres de l'appel (T1-14, T1-11) ===
def _lignes_de(debut: int, fin: int, pas: int = 10, **speciales: str) -> str:
    return "".join(f"[{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}] {speciales.get(str(s), f'ligne {s}')}\n"
                   for s in range(debut, fin, pas))


def test_une_citation_dite_dans_la_fenetre_du_groupe_voisin_de_l_appel_est_acceptee(depot):
    """Fenêtres de 910 à 1032 et de 1010 à 1132, un seul appel : l'œuvre du premier groupe est dite à 1050."""
    _transcription(_lignes_de(900, 1200, **{"1050": "on parle de Fiascorama ici, vraiment"}))
    _bandeaux({"debut": 1000, "fin": 1002, "titre": "FIASCORAMA", "acces": "TV"},
              {"debut": 1100, "fin": 1102, "titre": "HIPPOCRATE", "acces": "TV"})

    resultats = _reecouter(Client([_reco("Fiascorama", "on parle de Fiascorama ici, vraiment")]))

    assert [r.etat for r in resultats] == ["creee", "refusees"]
    assert (_fiches()["0001.json"]["title"], _fiches()["0001.json"]["timestamp"]) == ("Fiascorama", "00:17:30")


def test_une_citation_recollee_de_deux_fenetres_lointaines_est_refusee(depot):
    """Le début de la citation finit la première fenêtre, sa fin commence la seconde : jamais dite d'un trait."""
    _transcription(_lignes_de(900, 1100, **{"1030": "dans le film Fiascorama alpha beta"})
                   + _lignes_de(2900, 3100, **{"2910": "gamma delta epsilon zeta fin"}))
    _bandeaux({"debut": 1000, "fin": 1002, "titre": "FIASCORAMA", "acces": "TV"},
              {"debut": 3000, "fin": 3002, "titre": "FIASCORAMA", "acces": "TV"})

    resultats = _reecouter(Client([_reco("Fiascorama", "film Fiascorama alpha beta gamma delta epsilon zeta")]))

    assert (_fiches(), resultats[0].etat) == ({}, "refusees")
    assert resultats[0].refusees == [("Fiascorama", "citation introuvable dans la fenêtre")]
