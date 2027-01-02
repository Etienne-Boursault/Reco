"""Tests de l'appel d'API Google commun à YouTube et à Google Books (T1 de la PR 4 des liens, plan `pr-liens-livres.md`).

Les cas de YouTube (quota, clé refusée, 5xx, coupure, illisible, clé absente de l'adresse et du journal) restent dans
`test_youtube_videos.py`, qui passe par ce module. Ici : ce que Google Books ajoute (le 429 sans raison nommée, le nom
du service au journal) et le contrat direct de `appeler`. Aucun réseau ; attendus écrits en dur (F6).
"""
from __future__ import annotations

import logging

import pytest
import requests

import google_api as ga
import wikidata_matching as wm
from _liens_fakes import FausseReponse, FausseSession

CLE = "cle-de-test-AIzaSyXXXX"
ADRESSE = "https://exemple.invalide/api/volumes"


def _erreur(code: int, **corps) -> FausseReponse:
    return FausseReponse(status_code=code, charge={"error": {"code": code, **corps}})


def _appeler(reponse, *, service="Books"):
    session = FausseSession({ADRESSE: reponse})
    return session, ga.appeler(session, CLE, ADRESSE, {"q": "x"}, service=service)


def test_la_cle_part_dans_l_en_tete_et_les_items_sont_rendus():
    session, items = _appeler(FausseReponse(charge={"items": [{"id": "a"}]}))
    assert items == [{"id": "a"}]
    assert session.appels[0]["headers"] == {"X-Goog-Api-Key": CLE} and session.appels[0]["params"] == {"q": "x"}


def test_une_reponse_sans_items_est_une_liste_vide():
    """Google Books omet `items` quand `totalItems` vaut 0 : une absence, pas une panne."""
    _, items = _appeler(FausseReponse(charge={"kind": "books#volumes", "totalItems": 0}))
    assert items == []


def _erreur_429(retry_apres=None, **corps) -> FausseReponse:
    en_tetes = {"Retry-After": retry_apres} if retry_apres is not None else None
    return FausseReponse(status_code=429, charge={"error": {"code": 429, **corps}}, headers=en_tetes)


# F2 : une table de cas jouée des deux côtés. Colonnes : réponse, texte pour YouTube, texte pour Google Books.
# R2 (revue F12, 14/12/2026) : un 429 nu n'est « quota épuisé » que pour Google Books ; YouTube rendait « réponse 429 ».
@pytest.mark.parametrize(("reponse", "youtube", "books"), [
    (_erreur(429, message="Quota exceeded", status="RESOURCE_EXHAUSTED"), "réponse 429", "quota épuisé"),
    (_erreur(429), "réponse 429", "quota épuisé"),
    (_erreur_429("86400"), "réponse 429", "quota épuisé"),
    (_erreur_429("30"), "réponse 429", "limite de débit"),
    (_erreur_429("60"), "réponse 429", "limite de débit"),
    (_erreur_429("61"), "réponse 429", "quota épuisé"),
    (_erreur_429("Wed, 21 Oct 2026 07:28:00 GMT"), "réponse 429", "quota épuisé"),
    (_erreur_429("30", errors=[{"reason": "quotaExceeded"}]), "quota épuisé", "quota épuisé"),
    (_erreur_429(errors=[{"reason": "userRateLimitExceeded"}]), "réponse 429", "limite de débit"),
    (_erreur(403, errors=[{"reason": "rateLimitExceeded"}]), "quota épuisé", "limite de débit"),
    (_erreur(403, errors=[{"reason": "dailyLimitExceeded"}]), "quota épuisé", "quota épuisé"),
    (_erreur(400, details=[{"reason": "API_KEY_INVALID"}]), "clé refusée", "clé refusée"),
    (_erreur(403, message="API key not valid"), "clé refusée", "clé refusée"),
    (_erreur(500), "réponse 500", "réponse 500"),
])
@pytest.mark.parametrize("google_books", [False, True], ids=["youtube", "books"])
def test_une_panne_est_nommee(reponse, youtube, books, google_books):
    """Mutation : rendre « quota épuisé » à tout 429 pour YouTube ; ignorer `Retry-After` ou les raisons de débit ;
    changer le seuil de 60 s ; compter une date `Retry-After` comme courte."""
    attendu = books if google_books else youtube
    session = FausseSession({ADRESSE: reponse})
    with pytest.raises(ga.Echec) as echec:
        ga.appeler(session, CLE, ADRESSE, {"q": "x"}, service="Books", google_books=google_books)
    assert echec.value.raison == wm.RAISON_HTTP_ERROR and echec.value.texte == attendu and str(echec.value) == attendu


def test_une_coupure_porte_le_nom_du_service_sans_l_adresse_ni_la_cause(caplog):
    caplog.set_level(logging.DEBUG)
    with pytest.raises(ga.Echec) as echec:
        _appeler(requests.ConnectionError(f"coupé : {ADRESSE}?key={CLE}"), service="Books")
    assert echec.value.texte == "coupure réseau" and echec.value.__cause__ is None and echec.value.__suppress_context__
    assert "Books : coupure (ConnectionError)" in caplog.text
    assert CLE not in caplog.text and "exemple.invalide" not in caplog.text


@pytest.mark.parametrize("reponse", [FausseReponse(charge={"items": "oups"}), FausseReponse(texte="<html>")])
def test_une_reponse_illisible_est_nommee(reponse):
    with pytest.raises(ga.Echec) as echec:
        _appeler(reponse)
    assert echec.value.raison == wm.RAISON_UNREADABLE and echec.value.texte == "réponse illisible"
