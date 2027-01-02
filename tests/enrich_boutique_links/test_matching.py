"""Tests de la couche qui DÉCIDE : aucun réseau, aucun disque.

Chaque test vise un garde-fou précis, et les plus importants portent sur les
pièges mesurés le 2026-09-27 et le 2026-09-28 (cf. l'en-tête de
`boutique_matching`) : la fiche Steam renvoyée sous la clé d'un autre
identifiant, et les bandes-son étiquetées comme des jeux.

Les règles des livres (fiche du libraire, EAN des résultats, Open Library) sont
parties avec la branche livres de la boutique (PR 4 des liens, T3b) ; ne restent
ici que celles que lisent encore `livres_isbn` et `livres_libraire`.
"""
from __future__ import annotations

import pytest

import boutique_matching as bm

PAGE_LIBRAIRE = """<html><head>
<link rel="canonical" href="https://www.placedeslibraires.fr/livre/9782709677424-les-solitudes-de-petite-riviere-kalindi-ramphul/">
</head><body></body></html>"""


# ===== le piège Steam : la fiche revient sous une autre clé =================
def test_la_fiche_est_reconnue_meme_sous_la_cle_d_un_autre_identifiant():
    """Mesuré : appdetails(2521170) répond sous la clé 4943810, sa bande-son.

    Lire `payload[str(appid)]` rendait None — un faux négatif silencieux.
    """
    payload = {"4943810": {"success": True,
                           "data": {"type": "game", "name": "Looking For Fael",
                                    "steam_appid": 2521170,
                                    "developers": ["Swing Swing Submarine"]}}}

    fiche = bm.fiche_demandee(payload, 2521170)

    assert fiche is not None
    assert fiche["name"] == "Looking For Fael"


def test_une_fiche_qui_parle_d_un_autre_jeu_est_refusee():
    """Seul `data.steam_appid` dit de quel jeu Steam parle vraiment."""
    payload = {"2521170": {"success": True,
                           "data": {"type": "game", "steam_appid": 999,
                                    "name": "Autre chose"}}}

    assert bm.fiche_demandee(payload, 2521170) is None


def test_une_fiche_en_echec_est_refusee():
    assert bm.fiche_demandee({"210970": {"success": False}}, 210970) is None


# ===== la recherche Steam étiquette tout en « app » ========================
def test_la_bande_son_et_les_homonymes_sont_ecartes_par_le_titre():
    """« The Witness » ramène quatre « City Legends », « Fael » sa bande-son."""
    items = [{"id": 210970, "type": "app", "name": "The Witness"},
             {"id": 2926180, "type": "app",
              "name": "City Legends: Le Témoin Dans le Seigle Édition Collector"},
             {"id": 4943810, "type": "app", "name": "Looking For Fael Soundtrack"}]

    gardes = bm.candidats_au_bon_titre(items, "The Witness")

    assert gardes == [(210970, "The Witness")]


def test_le_titre_se_compare_sans_casse_ni_accent():
    items = [{"id": 2521170, "name": "Looking For Fael"}]

    assert bm.candidats_au_bon_titre(items, "looking for faël") == [
        (2521170, "Looking For Fael")]


def test_le_nombre_de_fiches_interrogees_est_borne():
    items = [{"id": i, "name": "Même nom"} for i in range(10)]

    assert len(bm.candidats_au_bon_titre(items, "Même nom")) == bm.MAX_FICHES_STEAM


def test_un_resultat_sans_identifiant_entier_est_ignore():
    items = [{"id": "210970", "name": "The Witness"}, {"name": "The Witness"}]

    assert bm.candidats_au_bon_titre(items, "The Witness") == []


# ===== studios ==============================================================
def test_le_studio_correspond_par_le_developpeur_ou_par_l_editeur():
    """Steam rend les deux, et le corpus peut nommer l'un ou l'autre."""
    studios = ["Swing Swing Submarine", "La Poule Noire", "ARTE France"]

    assert bm.studio_correspond(studios, "ARTE France")
    assert bm.studio_correspond(studios, "Swing Swing Submarine, La Poule Noire")
    assert not bm.studio_correspond(studios, "Ubisoft")


def test_deux_societes_ne_correspondent_pas_par_leur_seul_suffixe():
    """« Inc. » ne désigne personne : sans ce garde, le découpage sur les
    virgules faisait correspondre n'importe quelles raisons sociales."""
    assert bm.studio_correspond(["Thekla, Inc."], "Thekla, Inc.")
    assert not bm.studio_correspond(["Autre chose, Inc."], "Thekla, Inc.")
    assert not bm.studio_correspond(["Bidule Studios"], "Machin Studios")


def test_un_studio_entier_est_essaye_avant_ses_fragments():
    """Une virgule sépare deux studios chez nous, mais vit aussi dans une
    raison sociale."""
    assert bm.studio_correspond(["Thekla, Inc."], "Thekla, Inc.")
    assert bm.studio_correspond(["La Poule Noire"],
                                "Swing Swing Submarine, La Poule Noire")


def test_les_studios_sont_dedoublonnes_et_sans_trous():
    data = {"developers": ["Dogubomb", "", "Dogubomb"], "publishers": ["Raw Fury", None]}

    assert bm.studios_de(data) == ["Dogubomb", "Raw Fury"]


# ===== l'URL vient du site, jamais de nous =================================
def test_l_url_canonique_declaree_par_le_site_est_preferee():
    url = bm.url_canonique(PAGE_LIBRAIRE,
                           "https://www.placedeslibraires.fr/livre/9782709677424/")

    assert url.endswith("9782709677424-les-solitudes-de-petite-riviere-kalindi-ramphul/")


def test_sans_canonique_on_garde_l_url_que_le_site_a_resolue():
    resolue = "https://www.placedeslibraires.fr/livre/9782253053552-x/"

    assert bm.url_canonique("<html></html>", resolue) == resolue


# ===== EAN ==================================================================
def test_seuls_les_isbn_13_sont_retenus_et_normalises():
    """Un ISBN-10 donnerait un 404 trompeur chez le libraire."""
    assert bm.eans_valides(["978-2-253-05355-2", "2246399513", "", None,
                            "9782253053552"]) == ["9782253053552"]


def test_un_isbn_13_a_la_cle_fausse_est_ecarte():
    """La clé est le chiffre 13 : 9782253053553 est 9782253053552 avec un chiffre faux (PR 4, T1, règle 2)."""
    assert bm.eans_valides(["9782253053553", "9782253053552", "9782253053550"]) == ["9782253053552"]


def test_le_nombre_d_ean_essayes_est_borne():
    bruts = ["9782000000006", "9782000000013", "9782000000020", "9782000000037", "9782000000044",
             "9782000000051", "9782000000068", "9782070000104", "9782070000111", "9782226135025"]

    assert bm.eans_valides(bruts) == bruts[:5] and bm.MAX_EAN_ESSAYES == 5


def test_google_books_doit_corroborer_titre_et_auteur():
    volume = {"volumeInfo": {
        "title": "Les solitudes de Petite Rivière",
        "authors": ["Kalindi Ramphul"],
        "industryIdentifiers": [{"type": "ISBN_13", "identifier": "9782709677424"},
                                {"type": "ISBN_10", "identifier": "2709677424"}]}}

    assert bm.volume_corrobore(volume, "Les Solitudes de Petite Rivière",
                               "Kalindi Ramphul") == ["9782709677424"]
    assert bm.volume_corrobore(volume, "Les Solitudes de Petite Rivière",
                               "Caroline Laurent") == []
    assert bm.volume_corrobore(volume, "Un autre livre", "Kalindi Ramphul") == []


# ===== sélection et absence d'écrasement ===================================
def test_la_source_depend_du_type():
    """T3b : le livre n'est plus servi par la boutique, mais par `sources_liens`."""
    assert bm.source_pour({"types": ["jeu"]}) is bm.SOURCE_STEAM
    assert bm.source_pour({"types": ["livre"]}) is None
    assert bm.source_pour({"types": ["album"]}) is None
    assert bm.TYPES_SERVIS == ("jeu",)


def test_une_reco_deja_liee_a_la_boutique_est_reconnue():
    """On ne remplace jamais : la passe ne comble qu'une absence."""
    jeu = {"types": ["jeu"], "links": [
        {"url": "https://store.steampowered.com/app/210970/"}]}

    assert bm.deja_servie(jeu, bm.SOURCE_STEAM)
    assert not bm.deja_servie({"types": ["jeu"], "links": []}, bm.SOURCE_STEAM)


def test_un_lien_d_une_autre_boutique_ne_compte_pas_comme_servi():
    jeu = {"types": ["jeu"], "links": [{"url": "https://www.nintendo.com/x"}]}

    assert not bm.deja_servie(jeu, bm.SOURCE_STEAM)


def test_le_type_servi_est_le_premier_reconnu():
    assert bm.type_servi({"types": ["autre", "jeu"]}) == "jeu"
    assert bm.type_servi({"types": ["album"]}) is None
    assert bm.type_servi({"types": ["livre"]}) is None


def test_l_hote_ignore_www_et_la_casse():
    assert bm.hote("https://WWW.PlaceDesLibraires.fr/livre/x/") == "placedeslibraires.fr"
    assert bm.hote("pas une url") == "pas une url"


def test_la_forme_des_liens_suit_le_corpus():
    """18 liens Steam en buy/neutral."""
    assert (bm.SOURCE_STEAM.kind, bm.SOURCE_STEAM.ethics) == ("buy", "neutral")
    lien = bm.Lien(bm.SOURCE_STEAM.nom, bm.SOURCE_STEAM.kind, bm.SOURCE_STEAM.ethics,
                   bm.SOURCE_STEAM.label, bm.url_steam(210970))
    assert lien.as_link() == {"kind": "buy", "ethics": "neutral", "label": "Steam",
                              "url": "https://store.steampowered.com/app/210970/"}


def test_la_resolution_se_resume_en_json_pour_le_journal():
    resolution = bm.Resolution(raison=bm.RAISON_OK, preuve="Thekla, Inc.")

    assert bm.resolution_json(resolution) == (
        '{"raison": "ok", "liens": [], "preuve": "Thekla, Inc."}')


def test_la_normalisation_est_celle_des_comparaisons():
    assert bm._normalise("Les Solitudes, de Petite Rivière !") == (
        "les solitudes de petite riviere")


def test_l_auteur_se_compare_des_deux_cotes():
    """La fiche d'un livre à quatre mains nomme ses auteurs d'un bloc.

    « Bruno Muschio, Kyan Khojandi » contre « Kyan Khojandi, Navo » : comparer
    les chaînes entières donnait 0,65 pour 0,88 requis, un refus injustifié.
    """
    assert bm.auteur_correspond(["Bruno Muschio, Kyan Khojandi"],
                                "Kyan Khojandi, Navo")
    assert not bm.auteur_correspond(["Bruno Muschio, Marianne Chaillan"],
                                    "Benoîte Groult")


# ===== un défi anti-robots se reconnaît à son titre ENTIER (PR 6b, tour 1, constat 1) =====
@pytest.mark.parametrize(("titre", "attendu"), [
    ("Access Denied", True), ("  Access Denied \n", True), ("Just a moment...", True),
    ("Attention Required! | Cloudflare", True),
    ("Access Denied - Album de Daft Punk | Qobuz", False), ("Le livre Access Denied", False),
    ("Just a moment, dit le notaire", False), ("Attention Required, le spectacle", False),
])
def test_titre_de_defi_demande_le_titre_entier(titre, attendu):
    """Mutation : retirer l'ancrage `</title>` et le début de titre (le motif cherché n'importe où dans le titre)."""
    assert bm.titre_de_defi(f"<html><head><TITLE>{titre}</TITLE></head></html>") is attendu
