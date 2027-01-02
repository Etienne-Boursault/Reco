"""Le champ « Sortie annoncée » branché dans « Corriger » (R4 B, 27/11/2026 ; R4a-T4, 7/12/2026).

`review_edit_sortie` ne se teste seul que dans `test_review_edit_sortie.py` ; ici, le branchement :
`apply_edit` (la date se contrôle et se pose AVANT `ecrire_correction`, qui en fait un `champs_corriges`
pour l'œuvre), le formulaire (`champ_sortie`) et la route (le message de refus se voit).
« Q1 A » (7/12/2026) : le champ est offert sur une carte déjà en ligne, et sa date passe par l'œuvre.
F17 : une date refusée n'est jamais écrite, ni sur la carte ni sur l'œuvre ; le reste de la correction
l'est, comme en V1 (un refus de date n'empêche pas d'enregistrer le reste). Horloge injectée.
"""
# ruff: noqa: F811 (les fixtures viennent de `test_oeuvre_relecture`)
from __future__ import annotations

import urllib.parse
from datetime import UTC, datetime

import pytest

import common
import review_edit
from review_lock import acquire_server_lock
from test_oeuvre_relecture import SOURCE, corpus, corriger, ecrire, lire, oeuvre  # noqa: F401

MAINTENANT = datetime(2026, 11, 27, 12, 0, tzinfo=UTC)
DATE = "2026-12-20"
INTERRUPTEURS = ("RECO_LIENS_REGLES", "RECO_OEUVRE_RELECTURE", "RECO_RATTACHEMENT")


@pytest.fixture(autouse=True)
def _interrupteurs_poses(monkeypatch):
    for nom in INTERRUPTEURS:
        monkeypatch.setenv(nom, "1")


@pytest.fixture(autouse=True)
def _verrou_de_la_relecture():
    """L'écriture de l'œuvre exige le verrou de la relecture (comme la route le tient)."""
    with acquire_server_lock():
        yield


def poser_album(content, n: int, *, publiee: bool, **plus):
    """Une carte d'album, publiée (mention et fiche `abc12345`) ou brouillon."""
    rid = f"ubm-{n}"
    if publiee:
        ecrire(content / "mentions" / SOURCE / f"{rid}.json", {
            "id": rid, "itemId": "abc12345", "kind": "reco", "status": "validated", "schemaVersion": 1,
            "sourceRef": {"sourceId": SOURCE, "episodeGuid": "g1"}})
    return ecrire(content / "recos" / SOURCE / f"{n:04d}.json", {
        "id": rid, "sourceId": SOURCE, "episodeGuid": "g1", "title": "Un album", "types": ["album"],
        "kind": "reco", "status": "validated" if publiee else "draft", **plus})


def fiche_album(content):
    return ecrire(content / "items" / SOURCE / "abc12345.json", {
        "id": "abc12345", "schemaVersion": 1, "title": "Un album", "types": ["album"]})


def formulaire(**plus) -> dict:
    return {"title": ["Un album"], "types": ["album"], **{k: [v] for k, v in plus.items()}}


def champ_present(carte: dict) -> bool:
    html = review_edit.render_edit_form(carte, {"guid": "g1", "title": "Ep"})
    return 'name="releaseDate"' in html


# ===== la date, gardée ou refusée ====================================================

def test_corriger_garde_la_date_et_l_annee_d_un_brouillon(corpus):
    p = poser_album(corpus, 1, publiee=False)
    avis: list[str] = []
    review_edit.apply_edit(p, formulaire(releaseDate=DATE), MAINTENANT, avis)
    assert (lire(p)["releaseDate"], lire(p)["year"], avis) == (DATE, 2026, [])


def test_une_date_refusee_laisse_enregistrer_le_reste_et_dit_pourquoi(corpus):
    p = poser_album(corpus, 1, publiee=False)
    avis: list[str] = []
    review_edit.apply_edit(p, formulaire(title="Autre titre", releaseDate="2026-02-30"), MAINTENANT, avis)
    assert lire(p)["title"] == "Autre titre" and "releaseDate" not in lire(p)
    assert len(avis) == 1 and avis[0].startswith("date ignorée : ")


def test_le_message_de_refus_arrive_a_l_utilisateur_par_la_route(corpus):
    p = poser_album(corpus, 1, publiee=False)
    r = corriger("ubm-1", types="album", title="Autre titre", releaseDate="2026-02-30")
    flash = urllib.parse.unquote(r._sent_headers["Location"])
    assert "date ignorée" in flash and "Modifications enregistrées" in flash and "kind=warning" in flash
    assert lire(p)["title"] == "Autre titre" and "releaseDate" not in lire(p)


def test_sans_refus_le_message_de_la_route_ne_change_pas(corpus):
    poser_album(corpus, 1, publiee=False)
    r = corriger("ubm-1", types="album", title="Autre titre")
    flash = urllib.parse.unquote(r._sent_headers["Location"])
    assert "date ignorée" not in flash and "Modifications enregistrées" in flash and "kind=success" in flash


def test_l_horloge_injectee_fixe_l_horizon_de_la_date_par_apply_edit(corpus):
    """Trois ans pile après le 27/11/2026 passent ; le lendemain, non (l'horloge réelle n'y est pour rien)."""
    p = poser_album(corpus, 1, publiee=False)
    avis: list[str] = []
    review_edit.apply_edit(p, formulaire(releaseDate="2029-11-28"), MAINTENANT, avis)
    assert "releaseDate" not in lire(p) and len(avis) == 1
    review_edit.apply_edit(p, formulaire(releaseDate="2029-11-27"), MAINTENANT)
    assert lire(p)["releaseDate"] == "2029-11-27"


# ===== « Q1 A » : une carte déjà en ligne, la date passe par l'œuvre ======================

def test_une_carte_en_ligne_offre_le_champ_et_sa_date_va_sur_la_fiche_et_les_soeurs(corpus, oeuvre):
    p_f = fiche_album(corpus)
    p_1, p_2 = poser_album(corpus, 1, publiee=True), poser_album(corpus, 2, publiee=True)
    assert champ_present(lire(p_1))
    review_edit.apply_edit(p_1, formulaire(releaseDate=DATE), MAINTENANT)
    assert (lire(p_1)["releaseDate"], lire(p_1)["year"]) == (DATE, 2026)
    assert all((lire(p)["releaseDate"], lire(p)["year"]) == (DATE, 2026) for p in (p_f, p_2))


def test_une_date_refusee_n_atteint_ni_la_carte_ni_l_oeuvre_mais_le_reste_si(corpus, oeuvre):
    p_f = fiche_album(corpus)
    p_1, p_2 = poser_album(corpus, 1, publiee=True), poser_album(corpus, 2, publiee=True)
    avis: list[str] = []
    review_edit.apply_edit(p_1, formulaire(title="Autre titre", releaseDate="2026-02-30"), MAINTENANT, avis)
    assert all(lire(p)["title"] == "Autre titre" for p in (p_f, p_1, p_2))  # le reste a bien été écrit
    assert all("releaseDate" not in lire(p) and "year" not in lire(p) for p in (p_f, p_1, p_2))
    assert avis and avis[0].startswith("date ignorée : ")


def test_la_date_reprise_par_une_correction_sans_date_reste_sur_l_oeuvre(corpus, oeuvre):
    p_f = fiche_album(corpus)
    p_1 = poser_album(corpus, 1, publiee=True)
    review_edit.apply_edit(p_1, formulaire(releaseDate=DATE), MAINTENANT)
    review_edit.apply_edit(p_1, formulaire(title="Autre titre"), MAINTENANT)  # le champ n'est pas posté
    assert lire(p_f)["releaseDate"] == lire(p_1)["releaseDate"] == DATE


def test_un_type_devenu_non_servi_retire_la_date_de_la_fiche_de_la_carte_et_de_la_soeur_par_le_vrai_formulaire(corpus, oeuvre):
    """Tour 2 de revue de R4a (RV2-1, 7/12) : le formulaire poste le nouveau type ET la date pré-remplie ;
    les types étant ceux de l'œuvre, la date part de la fiche et de la sœur, avec un seul message."""
    p_f = fiche_album(corpus)
    p_1, p_2 = poser_album(corpus, 1, publiee=True), poser_album(corpus, 2, publiee=True)
    review_edit.apply_edit(p_1, formulaire(releaseDate=DATE), MAINTENANT)
    avis: list[str] = []
    review_edit.apply_edit(p_1, formulaire(types="film", releaseDate=DATE), MAINTENANT, avis)
    assert avis == ["date de sortie retirée : type non servi"]
    assert all("releaseDate" not in lire(p) for p in (p_f, p_1, p_2))


def test_une_coquille_corrigee_sur_la_carte_film_d_une_oeuvre_album_film_garde_la_date_de_l_oeuvre(corpus, oeuvre):
    """D1 (dernier tour, 7/12) : aucun type ne change, la carte « film » n'est pas ce qui rend l'œuvre servie."""
    p_f = ecrire(corpus / "items" / SOURCE / "abc12345.json", {
        "id": "abc12345", "schemaVersion": 1, "title": "Un album", "types": ["album", "film"],
        "releaseDate": DATE, "year": 2026})
    p_1 = poser_album(corpus, 1, publiee=True, types=["film"], releaseDate=DATE, year=2026)
    p_2 = poser_album(corpus, 2, publiee=True, releaseDate=DATE, year=2026)
    avis: list[str] = []
    review_edit.apply_edit(p_1, formulaire(types="film", title="Un albume"), MAINTENANT, avis)
    assert avis == []
    assert all(lire(p)["releaseDate"] == DATE for p in (p_f, p_1, p_2))


@pytest.mark.parametrize("coupe", INTERRUPTEURS)
def test_un_type_devenu_non_servi_ne_touche_pas_la_date_interrupteur_coupe(corpus, oeuvre, monkeypatch, coupe):
    """RV2-1 : un interrupteur coupé masque le champ (rien n'est posté) ; ni retrait, ni message."""
    p_f = fiche_album(corpus)
    p_1 = poser_album(corpus, 1, publiee=True)
    review_edit.apply_edit(p_1, formulaire(releaseDate=DATE), MAINTENANT)
    monkeypatch.setenv(coupe, "0")
    avis: list[str] = []
    review_edit.apply_edit(p_1, formulaire(types="film"), MAINTENANT, avis)
    assert avis == []
    assert all(lire(p)["releaseDate"] == DATE for p in (p_f, p_1))


def test_retirer_la_date_la_retire_de_l_oeuvre(corpus, oeuvre):
    p_f = fiche_album(corpus)
    p_1 = poser_album(corpus, 1, publiee=True)
    review_edit.apply_edit(p_1, formulaire(releaseDate=DATE), MAINTENANT)
    review_edit.apply_edit(p_1, formulaire(releaseDate=""), MAINTENANT)
    assert "releaseDate" not in lire(p_f) and "releaseDate" not in lire(p_1)


# ===== les interrupteurs ==============================================================

@pytest.mark.parametrize("coupe", INTERRUPTEURS)
def test_un_interrupteur_coupe_masque_le_champ_et_fait_refuser_la_valeur(corpus, monkeypatch, coupe):
    p_f = fiche_album(corpus)
    p_1 = poser_album(corpus, 1, publiee=True)
    monkeypatch.setenv(coupe, "0")
    assert not champ_present(lire(p_1))
    avis: list[str] = []
    review_edit.apply_edit(p_1, formulaire(title="Autre titre", releaseDate=DATE), MAINTENANT, avis)
    assert lire(p_1)["title"] == "Autre titre"
    assert all("releaseDate" not in lire(p) for p in (p_f, p_1))
    assert len(avis) == 1 and coupe in avis[0]


def test_tous_les_interrupteurs_poses_le_champ_est_offert(corpus):
    assert champ_present(lire(poser_album(corpus, 1, publiee=False)))


# ===== `tools/.env` illisible : le formulaire entier tombe, comme sa lecture (D8) ===========

def test_un_env_illisible_fait_lever_le_formulaire_et_la_correction_avant_d_ecrire(corpus, tmp_path, monkeypatch):
    mauvais = tmp_path / "mauvais.env"
    mauvais.write_bytes(b"RECO_LIENS_REGLES=\xff\xfe\x80\n")
    monkeypatch.setattr(common, "ENV_OUTILS", mauvais)
    p = poser_album(corpus, 1, publiee=False)
    avant = p.read_text(encoding="utf-8")
    with pytest.raises(ValueError):
        champ_present(lire(p))
    with pytest.raises(ValueError):
        review_edit.apply_edit(p, formulaire(title="Autre titre", releaseDate=DATE), MAINTENANT)
    assert p.read_text(encoding="utf-8") == avant  # rien d'écrit : la date se contrôle avant (F17)
