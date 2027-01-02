"""Tests de la recherche d'un podcast sur Apple Podcasts (T1 de la PR « liens à la source »).

Les réponses d'iTunes de `tests/fixtures/liens/apple_podcasts/` ont été relevées le
2026-12-14 (recherche `entity=podcast`, `country=FR`), puis réduites aux champs que le
module lit. Les cas inventés (homonymes, épisode, pannes) sont écrits ici. Aucun appel
réseau : une fausse session répond, et la pause est une fonction qui note sa durée.
Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
import requests

import podcasts_apple as pa
import wikidata_matching as wm
from _liens_fakes import FausseReponse, FausseSession

FIXTURES = Path(__file__).parent.parent / "fixtures" / "liens" / "apple_podcasts"
RECHERCHE = "https://itunes.apple.com/search"


def _fixture(nom: str) -> dict:
    return json.loads((FIXTURES / f"{nom}.json").read_text(encoding="utf-8"))


def _podcast(nom: str, auteur: str, ident: int, suite: str = "") -> dict:
    """Un résultat d'iTunes réduit à ce que le module lit."""
    return {"wrapperType": "track", "kind": "podcast", "collectionId": ident,
            "collectionName": nom, "artistName": auteur,
            "collectionViewUrl": f"https://podcasts.apple.com/fr/podcast/p/id{ident}{suite}"}


def _chercher(reponse, titre, createur, type_="podcast", status=200):
    """Lance la recherche sur une fausse session ; rend (résolution, session, pauses)."""
    charge = {"resultCount": len(reponse), "results": reponse} if isinstance(reponse, list) else reponse
    session = FausseSession({RECHERCHE: reponse if isinstance(reponse, Exception)
                             else FausseReponse(status_code=status, charge=charge)})
    pauses: list[float] = []
    resolution = pa.chercher(session, titre, createur, type_, pause=pauses.append)
    return resolution, session, pauses


def _liens(resolution) -> list[str]:
    return [lien.url for lien in resolution.liens]


def test_300_plaisir_accepte_par_et_commercial_et_adresse_nettoyee():
    """Apple écrit « Babor, Camille Fievez & Etienne Lautrette » : l'accord par « & » joue
    après le titre vérifié. L'adresse perd `?uo=4`. 1 appel, 1 pause de 3 s."""
    res, session, pauses = _chercher(_fixture("plaisir"), "300% Plaisir",
                                     "Babor Lelefan, Camille Fievez, Etienne Lautrette")
    assert res.raison == wm.RAISON_OK
    assert _liens(res) == ["https://podcasts.apple.com/fr/podcast/300-plaisir/id1801775824"]
    assert res.liens[0].as_link() == {
        "kind": "streaming", "ethics": "neutral", "label": "Apple Podcasts",
        "url": "https://podcasts.apple.com/fr/podcast/300-plaisir/id1801775824"}
    assert session.appels == [{"url": RECHERCHE, "headers": {}, "params": {
        "term": "300% Plaisir", "entity": "podcast", "country": "FR", "limit": 10}}]
    assert pauses == [3.0]


@pytest.mark.parametrize("nom_apple", [
    "PAUSE - le podcast d’Alexandre Mars",
    "PAUSE (le podcast d’Alexandre Mars)",
    "PAUSE : le podcast d’Alexandre Mars",
])
def test_forme_lache_acceptee_avec_l_auteur_et_jamais_pause_latte(nom_apple):
    """Titre lâche = sans parenthèse, ou la partie avant « - » ou « : ». « Pause Latte »,
    qui n'a pas ce titre, n'est jamais prise."""
    reponse = _fixture("pause")["results"]
    reponse[0]["collectionName"] = nom_apple
    res, _, _ = _chercher(reponse, "PAUSE", "Alexandre Mars")
    assert _liens(res) == [
        "https://podcasts.apple.com/fr/podcast/pause-le-podcast-dalexandre-mars/id1449979526"]


def test_forme_lache_refusee_quand_l_auteur_differe():
    res, _, _ = _chercher(_fixture("pause"), "PAUSE", "Jessica Martin")
    assert res.liens == ()
    assert res.raison == pa.RAISON_AUTEUR


def test_les_pieds_sur_terre_refuse_car_l_auteur_apple_est_france_culture():
    """Le titre est strict, mais l'auteur Apple n'est pas Sonia Kronlund."""
    res, _, _ = _chercher(_fixture("pieds"), "Les Pieds sur terre", "Sonia Kronlund")
    assert res.liens == ()
    assert res.raison == pa.RAISON_AUTEUR
    assert "France Culture" in res.detail


def test_plusieurs_candidats_d_accord_refuses():
    """Deux émissions distinctes, même titre, même auteur : on ne choisit pas."""
    reponse = [_podcast("Encore un soir", "Léa Roy", 1), _podcast("Encore un soir", "Léa Roy", 2)]
    res, _, _ = _chercher(reponse, "Encore un soir", "Léa Roy")
    assert res.liens == ()
    assert res.raison == wm.RAISON_AMBIGUOUS


def test_emotions_refuse_quand_deux_emissions_d_une_meme_autrice_ont_une_forme_lache_du_titre():
    """Mesure du 14/12 (M1) : « Émotions (au travail) » (id1502270391) et « Émotions, un podcast pour
    mettre des mots sur vos émotions » (id1447653027), toutes deux de Louie Media, s'accordent au titre
    « Émotions » (parenthèse retirée, partie avant la virgule). La forme lâche ne départage pas : refus,
    jamais la seule fiche que l'ancienne règle voyait."""
    reponse = [_podcast("Émotions (au travail)", "Louie Media", 1502270391),
               _podcast("Émotions, un podcast pour mettre des mots sur vos émotions", "Louie Media", 1447653027)]
    res, _, _ = _chercher(reponse, "Émotions", "Louie Media")
    assert res.liens == ()
    assert res.raison == wm.RAISON_AMBIGUOUS
    assert res.detail == "2 fiches d'accord"


def test_la_meme_fiche_deux_fois_n_est_pas_ambigue():
    reponse = [_podcast("Encore un soir", "Léa Roy", 1, "?uo=4"), _podcast("Encore un soir", "Léa Roy", 1)]
    res, _, _ = _chercher(reponse, "Encore un soir", "Léa Roy")
    assert _liens(res) == ["https://podcasts.apple.com/fr/podcast/p/id1"]


def test_un_episode_est_refuse():
    """Une adresse `?i=` désigne un épisode, pas l'émission."""
    reponse = [_podcast("Encore un soir", "Léa Roy", 1, "?i=1000123")]
    res, _, _ = _chercher(reponse, "Encore un soir", "Léa Roy")
    assert res.liens == ()
    assert res.raison == pa.RAISON_EPISODE


def test_un_titre_contenu_dans_un_autre_n_est_pas_le_meme():
    """« Menteuse, menteuse » n'est pas « Menteuse » (Louie Media) : c'est un épisode."""
    reponse = [_podcast("Menteuse", "Louie Media", 7)]
    res, _, _ = _chercher(reponse, "Menteuse, menteuse", "Louie Media")
    assert res.liens == ()
    assert res.raison == wm.RAISON_NO_ENTITY


def test_sans_createur_deux_homonymes_refuses():
    """The Moth : deux fiches au titre exact, aucun créateur pour départager."""
    reponse = [_podcast("The Moth", "The Moth", 1), _podcast("The Moth", "Autre", 2)]
    res, _, _ = _chercher(reponse, "The Moth", None)
    assert res.liens == ()
    assert res.raison == wm.RAISON_AMBIGUOUS


@pytest.mark.parametrize(("titre", "attendu"), [
    ("Encore", []),                  # un mot
    ("Le Moth Show", []),            # « le » ne compte pas : deux mots
    ("The Joe Budden Podcast", ["https://podcasts.apple.com/fr/podcast/p/id9"]),
    ("Les Pieds sur terre", ["https://podcasts.apple.com/fr/podcast/p/id9"]),  # « les » ne compte pas : trois mots
])
def test_sans_createur_au_moins_trois_mots_hors_articles(titre, attendu):
    res, _, _ = _chercher([_podcast(titre, "Quelqu'un", 9)], titre, "")
    assert _liens(res) == attendu
    assert res.raison == (wm.RAISON_OK if attendu else pa.RAISON_SANS_CREATEUR)


def test_sans_createur_la_forme_lache_ne_suffit_pas():
    """Sans créateur, seul un titre strict passe : jamais « titre : sous-titre »."""
    reponse = [_podcast("Un Podcast Très Long : saison 2", "Quelqu'un", 5)]
    res, _, _ = _chercher(reponse, "Un Podcast Très Long", None)
    assert res.liens == ()
    assert res.raison == wm.RAISON_NO_ENTITY


def test_zero_resultat_est_une_absence_pas_une_panne():
    res, _, _ = _chercher({"resultCount": 0, "results": []}, "Introuvable", "Personne")
    assert res.liens == ()
    assert res.raison == wm.RAISON_NO_ENTITY


@pytest.mark.parametrize("status", [403, 500, 503])
def test_un_403_ou_un_5xx_est_une_panne(status):
    res, _, _ = _chercher({"resultCount": 0, "results": []}, "Introuvable", "Personne", status=status)
    assert res.liens == ()
    assert res.raison == wm.RAISON_HTTP_ERROR


def test_une_coupure_reseau_est_une_panne():
    res, _, _ = _chercher(requests.ConnectionError("coupé"), "Introuvable", "Personne")
    assert res.raison == wm.RAISON_HTTP_ERROR


def test_une_reponse_sans_liste_est_illisible():
    res, _, _ = _chercher({"resultCount": 1, "results": "oups"}, "Introuvable", "Personne")
    assert res.raison == wm.RAISON_UNREADABLE


def test_une_adresse_hors_apple_n_est_jamais_posee():
    reponse = [{**_podcast("Encore un soir", "Léa Roy", 1),
                "collectionViewUrl": "https://exemple.org/fr/podcast/p/id1"}]
    res, _, _ = _chercher(reponse, "Encore un soir", "Léa Roy")
    assert res.liens == ()
    assert res.raison == wm.RAISON_NO_ENTITY


def test_un_autre_type_n_appelle_pas_apple():
    res, session, pauses = _chercher([], "Titre", "Auteur", type_="livre")
    assert res.raison == wm.RAISON_TYPE_UNSUPPORTED
    assert session.appels == []
    assert pauses == []
