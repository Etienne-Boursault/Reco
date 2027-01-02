"""Tests de `enrich_tmdb.tmdb_search` avec l'année et le créateur de la reco (TEST-LIENS A, 2026-12-13).

Fichier à part : `test_enrich_tmdb_main.py` est figé à son plafond de lignes (`PLAFONDS`).
`_tmdb_get` est remplacé par un double qui note chaque appel : les `responses` de ce
fichier voisin ne voient ni le paramètre d'année ni le nombre de lectures de crédits.
Chaque test dit la mutation qui le fait rougir (F6).
"""
from __future__ import annotations

import pytest
import requests

import enrich_tmdb


def _tmdb_double(monkeypatch, *, recherche, credits=None, pannes=()):
    """`recherche(kind, params)` rend les résultats ; `credits` : {"movie/111": "Réalisateur"}.

    `pannes` : chemins de crédits en panne, dont la lecture rend None (mode non strict, comme
    `_tmdb_get`) ou lève `TMDBAPIError` (mode strict) ; la liste est vidée au fur et à mesure :
    passer une liste `["/movie/1/credits"]` donne UNE panne puis la lecture normale.
    """
    appels: list[tuple[str, dict]] = []
    credits = credits or {}

    def faux(_session, chemin, params=None, api_key=None, strict=False, timeout=15):
        appels.append((chemin, dict(params or {})))
        if chemin.startswith("/search/"):
            return {"results": recherche(chemin.split("/")[2], params or {})}
        if chemin in pannes:
            pannes.remove(chemin)
            if strict:
                raise enrich_tmdb.TMDBAPIError(f"TMDB {chemin} → HTTP 503", status_code=503)
            return None
        kind, tmdb_id = chemin.split("/")[1:3]
        nom = credits.get(f"{kind}/{tmdb_id}")
        if kind == "movie":
            return {"crew": [{"job": "Director", "name": nom}] if nom else []}
        return {"created_by": [{"name": nom}] if nom else []}

    monkeypatch.setattr(enrich_tmdb, "_tmdb_get", faux)
    return appels


def _films(*fiches):
    return lambda kind, _p: [
        {"id": i, "title": t, "release_date": d} for i, t, d in fiches] if kind == "movie" else []


def test_drive_le_realisateur_departage_deux_homonymes_de_la_meme_annee(monkeypatch):
    """Mutations : retirer la lecture des crédits (premier homonyme pris) -> 111 ; ne plus passer `year` -> l'assertion d'année."""
    appels = _tmdb_double(
        monkeypatch,
        recherche=_films((111, "Drive", "2011-03-01"), (64690, "Drive", "2011-09-16")),
        credits={"movie/111": "Jean Dupont", "movie/64690": "Nicolas Winding Refn"})
    out = enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", "Nicolas Winding Refn", year=2011)
    assert out == ("64690", "movie")
    assert all(p["year"] == 2011 for c, p in appels if c == "/search/movie")
    assert [c for c, _ in appels if "credits" in c] == ["/movie/111/credits", "/movie/64690/credits"]


def test_les_miserables_l_annee_departage_sans_lire_de_credits(monkeypatch):
    """Mutation : retirer `year_matches` du filtre -> deux candidats, des crédits lus (et 1474666 pris sans créateur)."""
    appels = _tmdb_double(
        monkeypatch,
        recherche=_films((1474666, "Les Misérables", "2025-01-01"), (586863, "Les Misérables", "2019-11-20")))
    out = enrich_tmdb.tmdb_search(requests.Session(), "film", "Les Misérables", None, year=2019)
    assert out == ("586863", "movie")
    assert not [c for c, _ in appels if "credits" in c]


def test_une_serie_passe_first_air_date_year(monkeypatch):
    """Mutation : le même nom de paramètre pour film et série -> `year` sur /search/tv."""
    appels = _tmdb_double(
        monkeypatch,
        recherche=lambda kind, _p: [{"id": 5, "name": "Dark Matter", "first_air_date": "2024-05-08"}] if kind == "tv" else [])
    assert enrich_tmdb.tmdb_search(requests.Session(), "serie", "Dark Matter", year=2024) == ("5", "tv")
    assert appels[0][1]["first_air_date_year"] == 2024 and "year" not in appels[0][1]


def test_une_annee_qui_ne_va_pas_relance_la_requete_suivante(monkeypatch):
    """Mutation : retomber sur le premier résultat (comportement d'avant) -> 999, la fausse fiche."""
    def recherche(kind, params):
        if kind != "movie":
            return []
        if params.get("language") == "fr-FR":
            return [{"id": 999, "title": "Drive", "release_date": "2023-01-01"}]
        return [{"id": 64690, "title": "Drive", "release_date": "2011-09-16"}]
    appels = _tmdb_double(monkeypatch, recherche=recherche)
    out = enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None, year=2011)
    assert out == ("64690", "movie")
    # fr-FR avec année, fr-FR sans année (relance), puis « toutes langues » avec année : trouvé.
    assert len([c for c, _ in appels if c == "/search/movie"]) == 3


def test_enrich_one_rien_de_sur_ne_pose_aucune_fiche(monkeypatch):
    """Mutation : retirer la garde d'année -> `externalIds` posé avec la fiche de 2023."""
    appels = _tmdb_double(monkeypatch, recherche=_films((999, "Drive", "2023-01-01")))
    reco = {"id": "a", "types": ["film"], "title": "Drive", "year": 2011}
    out = enrich_tmdb.enrich_one(reco, session=requests.Session(), api_key="fake")
    assert out["_enrich_status"] == "not_found"
    assert "externalIds" not in out and "watchProviders" not in out
    assert not [c for c, _ in appels if "watch" in c]


def test_createur_sans_accord_aucune_fiche_et_trois_lectures_au_plus(monkeypatch):
    """Mutations : prendre le premier homonyme faute d'accord -> 1 ; retirer la borne -> 5 lectures au lieu de 3 ; retirer le cache `credits_lus` -> 18 lectures."""
    appels = _tmdb_double(
        monkeypatch,
        recherche=_films(*[(i, "Drive", "2011-01-01") for i in range(1, 6)]),
        credits={f"movie/{i}": "Autre Personne" for i in range(1, 6)})
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", "Nicolas Winding Refn", year=2011) is None
    lectures = [c for c, _ in appels if "credits" in c]
    assert len(lectures) == 3 and len(set(lectures)) == 3  # une lecture par fiche, malgré six recherches


def test_createur_inconnu_et_deux_homonymes_aucune_fiche(monkeypatch):
    """Mutation : rendre le premier homonyme faute de créateur -> ("1", "movie")."""
    appels = _tmdb_double(monkeypatch, recherche=_films((1, "Drive", "2011-01-01"), (2, "Drive", "2011-01-01")))
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", "Inconnu", year=2011) is None
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None, year=2011) is None
    assert not [c for c, _ in appels if "credits" in c]


def test_un_seul_candidat_sans_createur_est_pris(monkeypatch):
    """Mutation : exiger un créateur même pour un candidat unique -> None."""
    _tmdb_double(monkeypatch, recherche=_films((1, "Drive", "2011-01-01"), (2, "Drive Away Dolls", "2011-01-01")))
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None, year=2011) == ("1", "movie")


def test_sans_annee_ni_createur_le_premier_resultat_comme_avant(monkeypatch):
    """Mutation : appliquer le filtre aussi sans année ni créateur -> None au lieu du premier résultat."""
    _tmdb_double(monkeypatch, recherche=_films((7, "Drive Away", "2011-01-01"), (8, "Drive", "2011-01-01")))
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None) == ("7", "movie")


def test_titre_strict_refuse_inclusion_de_mots_et_quasi_homonymes(monkeypatch):
    """Mutation : `any_title_matches` au lieu de l'égalité stricte -> « The White Lotus » (mots contigus) et « Columbo » (ratio 0,86) acceptés."""
    for demande, fiche in (("White Lotus", "The White Lotus"), ("Colombo", "Columbo"), ("Mortal", "Mortal Kombat")):
        _tmdb_double(monkeypatch, recherche=_films((1, fiche, "2021-04-07")))
        assert enrich_tmdb.tmdb_search(requests.Session(), "film", demande, None, year=2021) is None, demande


def test_titre_egal_apres_normalisation_est_accepte(monkeypatch):
    """Mutation : comparer les titres bruts -> « Les Misérables » refusé contre « les miserables »."""
    _tmdb_double(monkeypatch, recherche=_films((4, "les miserables", "2019-11-20")))
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Les Misérables", None, year=2019) == ("4", "movie")


def test_annee_d_ecart_d_un_an_retrouve_la_fiche_sans_le_parametre(monkeypatch):
    """Mutation : ne pas relancer sans `year` -> None (Drive sorti en France en 2012, TMDB 2011)."""
    def recherche(kind, params):
        if kind != "movie" or params.get("year") == 2012:
            return []
        return [{"id": 64690, "title": "Drive", "release_date": "2011-09-16"}]
    appels = _tmdb_double(monkeypatch, recherche=recherche)
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None, year=2012) == ("64690", "movie")
    assert [("year" in p) for c, p in appels if c == "/search/movie"] == [True, False]


def test_une_annee_hors_tolerance_reste_refusee_apres_la_relance(monkeypatch):
    """Mutation : retirer `year_matches` après la relance sans année -> la fiche de 2005 est prise."""
    _tmdb_double(monkeypatch, recherche=lambda kind, p: [] if kind != "movie" or "year" in p
                 else [{"id": 3, "title": "Drive", "release_date": "2005-01-01"}])
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None, year=2012) is None


def test_pas_de_repli_sur_l_autre_type_quand_le_film_homonyme_est_refuse(monkeypatch):
    """Mutation : retirer l'arrêt après le type principal -> la série homonyme est posée sur le film."""
    def recherche(kind, _p):
        if kind == "movie":
            return [{"id": 1, "title": "Drive", "release_date": "2023-01-01"}]
        return [{"id": 9, "name": "Drive", "first_air_date": "2011-01-01"}]
    appels = _tmdb_double(monkeypatch, recherche=recherche)
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None, year=2011) is None
    assert not [c for c, _ in appels if c == "/search/tv"]


def test_mortel_un_resultat_sans_rapport_de_titre_laisse_le_repli_jouer(monkeypatch):
    """Mutation : `resultats_vus` vrai pour n'importe quel résultat (comme avant) -> None, la série « Mortel » perdue."""
    def recherche(kind, _p):
        if kind == "movie":
            return [{"id": 1, "title": "Autre", "release_date": "2020-01-01"}]
        return [{"id": 7, "name": "Mortel", "first_air_date": "2020-10-08"}]
    _tmdb_double(monkeypatch, recherche=recherche)
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Mortel", None, year=2020) == ("7", "tv")


def test_repli_sur_l_autre_type_quand_le_principal_ne_rend_rien(monkeypatch):
    """Mutation : supprimer le repli -> None (film mal typé « serie » par le LLM)."""
    _tmdb_double(monkeypatch, recherche=lambda kind, _p: [
        {"id": 9, "name": "Drive", "first_air_date": "2011-01-01"}] if kind == "tv" else [])
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", None, year=2011) == ("9", "tv")


def test_resultat_sans_date_refuse_quand_la_reco_a_une_annee(monkeypatch):
    """Mutation : laisser passer l'absence de date (`year_matches` seul) -> « Definition » sans date prise."""
    _tmdb_double(monkeypatch, recherche=_films((5, "Definition", "")))
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Definition", None, year=1974) is None


def test_resultat_sans_date_pris_quand_la_reco_n_a_pas_d_annee(monkeypatch):
    """Mutation : refuser les résultats sans date même sans année dans la reco -> None."""
    _tmdb_double(monkeypatch, recherche=_films((5, "Definition", "")))
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Definition", "Jean Dupont") == ("5", "movie")


def test_une_particule_ne_suffit_pas_gus_van_sant_contre_dries_van_noten(monkeypatch):
    """Mutation : comparer les mots de plus de 2 lettres (« van » commun) -> la fiche de Dries Van Noten."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Elephant", "2003-01-01"), (2, "Elephant", "2003-01-01")),
        credits={"movie/1": "Dries Van Noten", "movie/2": "Autre Personne"})
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Elephant", "Gus Van Sant", year=2003) is None


def test_une_particule_premier_ou_seul_mot_ne_vaut_pas_nom(monkeypatch):
    """Mutation : garder la particule dans la paire -> « Van » seul s'accorde avec « Van Dyke »."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Elephant", "2003-01-01"), (2, "Elephant", "2003-01-01")),
        credits={"movie/1": "Van Dyke", "movie/2": "Autre Personne"})
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Elephant", "Van", year=2003) is None


def test_nom_de_famille_court_s_accorde(monkeypatch):
    """Mutation : garder les mots de plus de 2 lettres -> « Wu » jamais accordé, None."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Drive", "2011-01-01"), (2, "Drive", "2011-01-01")),
        credits={"movie/1": "Jean Dupont", "movie/2": "Jason Wu"})
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", "Wu", year=2011) == ("2", "movie")


def test_le_nom_de_famille_est_le_dernier_mot_pas_n_importe_lequel(monkeypatch):
    """Mutation : accord sur un mot quelconque -> « Gus » commun, la fiche de Gus Dupont est prise."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Elephant", "2003-01-01"), (2, "Elephant", "2003-01-01")),
        credits={"movie/1": "Gus Dupont", "movie/2": "Gus Van Sant"})
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Elephant", "Gus Van Sant", year=2003) == ("2", "movie")


def test_createurs_multiples_un_accord_suffit(monkeypatch):
    """Mutation : ne garder que le dernier mot de la chaîne entière (« joy ») -> None, « Jonathan Nolan » jamais accordé."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Westworld", "2016-01-01"), (2, "Westworld", "2016-01-01")),
        credits={"movie/1": "Jean Dupont", "movie/2": "Jonathan Nolan"})
    for creator in ("Jonathan Nolan et Lisa Joy", "Jonathan Nolan and Lisa Joy", "Jonathan Nolan & Lisa Joy"):
        assert enrich_tmdb.tmdb_search(
            requests.Session(), "film", "Westworld", creator, year=2016) == ("2", "movie"), creator


def test_nom_inverse_s_accorde(monkeypatch):
    """Mutation : ne garder que le dernier mot -> « bong » contre « ho », None."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Parasite", "2019-01-01"), (2, "Parasite", "2019-01-01")),
        credits={"movie/1": "Jean Dupont", "movie/2": "Bong Joon-ho"})
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Parasite", "Joon-ho Bong", year=2019) == ("2", "movie")


def test_deux_series_homonymes_departagees_par_created_by(monkeypatch):
    """Mutation : neutraliser la branche série des crédits (`creators_from_tv`) -> None."""
    appels = _tmdb_double(
        monkeypatch,
        recherche=lambda kind, _p: [{"id": i, "name": "Mortel", "first_air_date": "2020-10-08"}
                                    for i in (1, 2)] if kind == "tv" else [],
        credits={"tv/1": "Jean Dupont", "tv/2": "Vince Gilligan"})
    assert enrich_tmdb.tmdb_search(requests.Session(), "serie", "Mortel", "Vince Gilligan", year=2020) == ("2", "tv")
    assert [c for c, _ in appels if c.startswith("/tv/")][:2] == ["/tv/1", "/tv/2"]


def test_mode_strict_une_panne_des_credits_remonte(monkeypatch):
    """Mutation : ne pas transmettre `strict` à la lecture des crédits -> la panne est avalée, None au lieu de l'erreur."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Drive", "2011-01-01"), (2, "Drive", "2011-01-01")),
        pannes=["/movie/1/credits"])
    with pytest.raises(enrich_tmdb.TMDBAPIError):
        enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", "Nicolas Winding Refn", year=2011, strict=True)


def test_panne_passagere_des_credits_n_est_pas_gardee_comme_refus(monkeypatch):
    """Mutation : mettre en cache la lecture ratée (False) -> la fiche 1 reste refusée, None."""
    _tmdb_double(
        monkeypatch,
        recherche=_films((1, "Drive", "2011-01-01"), (2, "Drive", "2011-01-01")),
        credits={"movie/1": "Nicolas Winding Refn", "movie/2": "Autre Personne"},
        pannes=["/movie/1/credits"])
    assert enrich_tmdb.tmdb_search(requests.Session(), "film", "Drive", "Nicolas Winding Refn", year=2011) == ("1", "movie")
