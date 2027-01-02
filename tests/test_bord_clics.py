"""Les clics du `/bord` côté chaîne : `tools/bord_clics.py` (BV-4b-1, T2, plan v2 du 9/12/2026, § 2 ; constats 1, 2, 5, 7, 8, 12 et 14).

F1 : `tests/fixtures/bord/empreintes-clics.json` est écrit par le vrai code du site (`tests/bord/empreinteClic.test.ts`, qui le
garde frais) ; l'identifiant et la forme de la cible sont comparés à lui, jamais à une valeur écrite à la main.
F6 : les attendus de la table d'états sont écrits en dur ; le nom de chaque test dit la ligne de la table qu'il joue.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import pytest

import bord_clics
from bord_clics import (
    APPLIQUEE,
    ATTENDRE,
    BORD,
    CASE_YOUTUBE,
    ECARTER_LIEN,
    EN_ATTENTE,
    REFUSEE,
    TOUR,
    Clic,
    Etat,
    Issue,
    cible_valide,
    empreinte,
    etats_derives,
    juger,
    lire_remises,
    raison_non_retirable,
    rapports,
    retirable,
    valider_remises,
)

FIXTURE = Path(__file__).parent / "fixtures" / "bord" / "empreintes-clics.json"
DONNEES: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))
URL = "https://example.org/mort"
GUID = "episode-42"


def clic(type_: str, cible: str) -> Clic:
    return Clic(empreinte(type_, cible), type_, cible)


def reseaux(*episodes: tuple[str, str]) -> dict[str, Any]:
    """Le bloc `reseaux` du résumé : `(guid, état du commentaire YouTube)`."""
    return {"episodes": [{"guid": g, "youtube": {"etat": e, "lien": None, "date": None}} for g, e in episodes]}


# --- F1 : l'identifiant et la forme de la cible, contre le code du site ----------------------------------------------

@pytest.mark.parametrize("cas", DONNEES["empreintes"], ids=lambda c: c["nom"])
def test_l_empreinte_est_celle_du_site(cas: dict[str, Any]) -> None:
    assert empreinte(cas["type"], cas["cible"]) == cas["empreinte"]
    assert len(cas["empreinte"]) == 16


@pytest.mark.parametrize("cas", DONNEES["cibles"], ids=lambda c: c["nom"])
def test_la_forme_de_la_cible_est_celle_du_site(cas: dict[str, Any]) -> None:
    assert cible_valide(cas["type"], cas["cible"]) is cas["valide"]


# --- La règle « retirable » : une seule, pour le bouton et pour l'application (F2) ----------------------------------

def test_un_lien_valide_cite_par_une_reco_et_porte_par_une_carte_est_retirable() -> None:
    assert retirable(URL, ["reco-a"], {URL}) is True
    assert raison_non_retirable(URL, ["reco-a"], {URL}) is None


def test_un_lien_sans_reco_ou_d_une_forme_refusee_n_est_pas_retirable() -> None:
    assert retirable(URL, [], {URL}) is False
    assert raison_non_retirable(URL, [], {URL}) == "aucune reco ne cite ce lien"
    assert retirable("ftp://example.org/x", ["reco-a"], {"ftp://example.org/x"}) is False
    assert raison_non_retirable("ftp://example.org/x", ["reco-a"], {"ftp://example.org/x"}) == "adresse que le clic refuse"


def test_un_lien_que_aucune_carte_ne_porte_n_est_pas_retirable_la_meme_regle_que_le_clic() -> None:
    """Revue de BV-4b-1, tour 1, constat 11 : `portees` entre dans la règle du bouton (le tour refuserait ce clic, `juger` le dit déjà)."""
    assert raison_non_retirable(URL, ["reco-a"], set()) == "adresse portée par aucune carte prise de l'œuvre"
    assert retirable(URL, ["reco-a"], {"https://autre.example.org/"}) is False


# --- La forme de `remises.json` -----------------------------------------------------------------------------------

def test_une_remise_valide_se_lit() -> None:
    c = clic("youtube-fait", GUID)
    brut = [{"id": c.id, "type": c.type, "cible": c.cible}]
    assert valider_remises(brut) == [c]


def test_une_entree_dont_l_id_n_est_pas_l_empreinte_est_ecartee_avec_une_ligne_au_journal(caplog: pytest.LogCaptureFixture) -> None:
    bonne = clic("retirer-lien", URL)
    faux = {"id": "0" * 16, "type": "youtube-fait", "cible": GUID}
    with caplog.at_level(logging.WARNING):
        assert valider_remises([faux, {"id": bonne.id, "type": bonne.type, "cible": bonne.cible}]) == [bonne]
    assert "écartée" in caplog.text


@pytest.mark.parametrize("entree", [
    "pas un objet", {"id": 1, "type": "youtube-fait", "cible": GUID}, {"id": "a", "type": "autre", "cible": "x"},
    {"id": "a", "type": "retirer-lien", "cible": "ftp://example.org/x"}, {"type": "youtube-fait", "cible": GUID},
    # BV-4b-1, mutation P30 : l'id est bien l'empreinte (écrite en dur), mais la cible est refusée par `cibleValide`.
    {"id": "81481acdcc2cada5", "type": "retirer-lien", "cible": "ftp://example.org/x"},
])
def test_une_entree_de_forme_fausse_est_ecartee(entree: Any) -> None:
    assert valider_remises([entree]) == []


def test_une_liste_qui_n_en_est_pas_une_vaut_liste_vide_avec_une_ligne_au_journal(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        assert valider_remises({"actions": []}) == []
        assert valider_remises(42) == []  # BV-4b-1, mutation P28 : un nombre ne s'itère pas, et rien ne lève
    # Le message dit « pas une liste », et non « entrée de forme fausse » (ce que dirait l'itération sur les clés d'un objet).
    assert caplog.messages == ["remises : le fichier n'est pas une liste, aucun clic lu"] * 2


def test_une_entree_en_double_n_est_gardee_qu_une_fois() -> None:
    c = clic("youtube-fait", GUID)
    brut = {"id": c.id, "type": c.type, "cible": c.cible}
    assert valider_remises([brut, brut]) == [c]


def test_remises_absentes_ou_illisibles_valent_liste_vide_avec_une_ligne_au_journal(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO):
        assert lire_remises(tmp_path / "absent.json") == []
        (tmp_path / "abime.json").write_text("{pas du json", encoding="utf-8")
        assert lire_remises(tmp_path / "abime.json") == []
    assert caplog.text.count("remises") >= 2


def test_remises_lues_sur_disque(tmp_path: Path) -> None:
    c = clic("retirer-lien", URL)
    chemin = tmp_path / "remises.json"
    chemin.write_text(json.dumps([{"id": c.id, "type": c.type, "cible": c.cible}]), encoding="utf-8")
    assert lire_remises(chemin) == [c]


# --- La table d'états, `youtube-fait` (plan § 2) --------------------------------------------------------------------

YT = clic("youtube-fait", GUID)


def test_yt_case_non_cochee_le_bord_coche_et_rapporte_appliquee() -> None:
    assert juger(YT, BORD, Etat(reseaux=reseaux((GUID, "a-faire")))) == Issue(APPLIQUEE, None, CASE_YOUTUBE)


def test_yt_case_deja_cochee_est_appliquee_sans_rien_ecrire() -> None:
    assert juger(YT, BORD, Etat(reseaux=reseaux((GUID, "fait")))) == Issue(APPLIQUEE)


def test_yt_case_deja_cochee_n_est_pas_reecrite_meme_si_le_fichier_est_illisible() -> None:
    for fichier in ("illisible", "verrou"):
        assert juger(YT, BORD, Etat(reseaux=reseaux((GUID, "fait")), fichier_reseaux=fichier)).appliquer is None


def test_yt_bloc_nul_attendre() -> None:
    assert juger(YT, BORD, Etat(reseaux=None)) == ATTENDRE


def test_yt_bloc_de_forme_fausse_attendre() -> None:
    assert juger(YT, BORD, Etat(reseaux={"episodes": "pas une liste"})) == ATTENDRE


def test_yt_bloc_lisible_guid_absent_refusee() -> None:
    assert juger(YT, BORD, Etat(reseaux=reseaux(("autre", "a-faire")))) == Issue(REFUSEE, "épisode plus à l'affiche")


def test_yt_reseaux_json_illisible_ou_verrou_pris_attendre_sans_rien_ecrire() -> None:
    for fichier in ("illisible", "verrou"):
        assert juger(YT, BORD, Etat(reseaux=reseaux((GUID, "a-faire")), fichier_reseaux=fichier)) == ATTENDRE


def test_yt_commentaire_non_propose_refusee() -> None:
    """Le site ne propose le bouton que pour `a-faire` (`cibleProposee`) : un épisode `pas-enregistre` est refusé."""
    assert juger(YT, BORD, Etat(reseaux=reseaux((GUID, "pas-enregistre")))) == Issue(REFUSEE, "commentaire non proposé par le résumé")


def test_yt_le_tour_ne_fait_rien() -> None:
    assert juger(YT, TOUR, Etat(reseaux=reseaux((GUID, "a-faire")))) == ATTENDRE


# --- La table d'états, `retirer-lien` -------------------------------------------------------------------------------

RL = clic("retirer-lien", URL)
MORTS = {URL: ["reco-a"]}


def lien(**champs: Any) -> Etat:
    return Etat(**{"morts": MORTS, "portees": {URL}, **champs})


def test_rl_au_rapport_retirable_pas_ecartee_le_bord_attend() -> None:
    assert juger(RL, BORD, lien()) == ATTENDRE


def test_rl_au_rapport_retirable_pas_ecartee_le_tour_ecarte() -> None:
    assert juger(RL, TOUR, lien()) == Issue(None, None, ECARTER_LIEN)


def test_rl_ecartee_au_rapport_en_attente_de_publication() -> None:
    assert juger(RL, BORD, lien(ecartees={URL})) == Issue(EN_ATTENTE)


def test_rl_ecartee_absente_du_rapport_appliquee() -> None:
    assert juger(RL, BORD, Etat(morts={"https://example.org/autre": ["r"]}, ecartees={URL})) == Issue(APPLIQUEE)


def test_rl_pas_ecartee_absente_du_rapport_refusee() -> None:
    assert juger(RL, BORD, Etat(morts={"https://example.org/autre": ["r"]})) == Issue(REFUSEE, "plus morte au dernier contrôle")


def test_rl_au_rapport_portee_par_aucune_carte_prise_refusee() -> None:
    assert juger(RL, BORD, lien(portees=frozenset())) == Issue(REFUSEE, "adresse portée par aucune carte prise de l'œuvre")


def test_rl_au_rapport_sans_reco_non_retirable_refusee() -> None:
    assert juger(RL, BORD, lien(morts={URL: []})) == Issue(REFUSEE, "aucune reco ne cite ce lien")


def test_rl_aucun_rapport_lisible_attendre_au_bord_comme_au_tour() -> None:
    for acteur in (BORD, TOUR):
        assert juger(RL, acteur, Etat(morts=None, portees={URL})) == ATTENDRE
        assert juger(RL, acteur, Etat(morts=None, ecartees={URL})) == ATTENDRE


def test_rl_le_tour_n_agit_que_sur_le_cas_a_ecarter() -> None:
    assert juger(RL, TOUR, lien(ecartees={URL})) == ATTENDRE
    assert juger(RL, TOUR, Etat(morts={"https://example.org/autre": ["r"]})) == ATTENDRE
    assert juger(RL, TOUR, lien(portees=frozenset())) == ATTENDRE


def test_rl_le_bord_n_applique_jamais_une_ecriture_de_carte() -> None:
    for etat in (lien(), lien(ecartees={URL}), lien(portees=frozenset()), Etat(morts=None)):
        assert juger(RL, BORD, etat).appliquer is None


# --- Redemandé, rejoué : sans effet -------------------------------------------------------------------------------

def test_un_clic_redemande_apres_faite_donne_la_meme_issue_sans_ecriture() -> None:
    """Le site a passé le clic à `faite` ; `remises.json` périmé le rend : la case cochée ne se réécrit pas, l'adresse écartée non plus."""
    yt = juger(YT, BORD, Etat(reseaux=reseaux((GUID, "fait"))))
    rl = juger(RL, BORD, Etat(morts={}, ecartees={URL}))
    assert (yt, rl) == (Issue(APPLIQUEE), Issue(APPLIQUEE))
    assert yt.appliquer is None and rl.appliquer is None


def test_un_type_inconnu_est_refuse_au_bord_et_ignore_au_tour() -> None:
    inconnu = Clic("x", "autre", "y")
    assert juger(inconnu, BORD, Etat()) == Issue(REFUSEE, "type de clic inconnu")
    assert juger(inconnu, TOUR, Etat()) == ATTENDRE


# --- Rapports : un par clic de `remises.json` jugé -----------------------------------------------------------------

def test_un_rapport_par_clic_juge_dans_l_ordre_de_remises() -> None:
    a, b = clic("youtube-fait", "a"), clic("retirer-lien", URL)
    sorti = rapports([a, b], {a.id: Issue(APPLIQUEE), b.id: Issue(REFUSEE, "plus morte au dernier contrôle")})
    assert sorti == [
        {"id": a.id, "etat": "appliquee", "raison": None, "pr": None},
        {"id": b.id, "etat": "refusee", "raison": "plus morte au dernier contrôle", "pr": None},
    ]


def test_un_clic_qui_attend_n_a_pas_de_rapport() -> None:
    a = clic("youtube-fait", "a")
    assert rapports([a], {a.id: ATTENDRE}) == []
    assert rapports([a], {}) == []


def test_un_id_absent_de_remises_n_est_jamais_rapporte() -> None:
    a, intrus = clic("youtube-fait", "a"), clic("youtube-fait", "intrus")
    sorti = rapports([a], {a.id: Issue(APPLIQUEE), intrus.id: Issue(REFUSEE, "x")})
    assert [r["id"] for r in sorti] == [a.id]


def test_la_raison_d_un_rapport_passe_par_propre_et_tient_en_120_signes() -> None:
    a = clic("youtube-fait", "a")
    assert rapports([a], {a.id: Issue(REFUSEE, "x" * 300)})[0]["raison"] == "x" * 120
    assert rapports([a], {a.id: Issue(REFUSEE, "voir /home/etienne/x")})[0]["raison"] == "raison non affichable"


# --- États dérivés --------------------------------------------------------------------------------------------------

def test_un_etat_derive_par_adresse_ecartee_et_au_rapport() -> None:
    autre = "https://example.org/autre"
    sorti = etats_derives({URL: ["a"], autre: ["b"]}, {URL}, set())
    assert sorti == [{"id": empreinte("retirer-lien", URL), "etat": "en-attente-publication", "raison": None, "pr": None}]


def test_aucun_etat_derive_sans_rapport_lisible() -> None:
    assert etats_derives(None, {URL}, set()) == []


def test_un_clic_deja_rapporte_n_a_pas_d_etat_derive_en_double() -> None:
    assert etats_derives({URL: ["a"]}, {URL}, {empreinte("retirer-lien", URL)}) == []


def test_une_adresse_que_le_clic_refuse_n_a_pas_d_etat_derive() -> None:
    assert etats_derives({"ftp://example.org/x": ["a"]}, {"ftp://example.org/x"}, set()) == []


def test_les_constantes_d_etat_sont_celles_de_etat_apres_rendu_du_site() -> None:
    """`ETAT_APRES_RENDU` (`actions.mjs`) : appliquee, pr-ouverte, en-attente-publication, refusee."""
    assert (APPLIQUEE, REFUSEE, EN_ATTENTE) == ("appliquee", "refusee", "en-attente-publication")
    assert bord_clics.TYPES == ("youtube-fait", "retirer-lien")


def test_un_passage_qui_commence_a_l_instant_meme_de_la_reception_compte_comme_apres() -> None:
    """BV-4b-1, mutation P33 : `passage_apres` est « à `vu` ou après » ; un passage avant `vu` ne compte pas, aucun passage non plus."""
    vu = bord_clics.instant("2026-12-08T12:00:00+00:00")
    assert vu is not None
    avant, apres = bord_clics.instant("2026-12-08T11:59:59+00:00"), bord_clics.instant("2026-12-08T12:00:01+00:00")
    assert [bord_clics.passage_apres(vu, [d]) for d in (vu, apres, avant)] == [True, True, False]
    assert bord_clics.passage_apres(vu, []) is False
