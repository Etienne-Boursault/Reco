"""Tests des enchaînements : ce que la passe retient, et surtout ce qu'elle refuse.

On remplace les clients (pas `_demander`) pour éprouver la logique de décision
sans dérouler la forme des réponses, déjà couverte par `test_clients`. Les pauses
entre appels sont mises à zéro : ces tests ne doivent pas attendre.

Les livres n'y sont plus (PR 4 des liens, T3b) : la source « Livres » de
`sources_liens` les cherche seule, et la boutique n'en voit aucun.
"""
from __future__ import annotations

import boutique_links as bl
import boutique_matching as bm

JEU = {"id": "a-1", "title": "The Witness", "creator": "Thekla, Inc.",
       "types": ["jeu"], "status": "validated", "links": []}
LIVRE = {"id": "a-2", "title": "Les Solitudes de Petite Rivière",
         "creator": "Kalindi Ramphul", "types": ["livre"],
         "status": "validated", "links": []}


def _fiches(mapping):
    """Double de `steam_fiche` : chaque identifiant rend la fiche voulue."""
    return lambda _session, appid: mapping.get(appid)


def _steam(monkeypatch, items, fiches):
    monkeypatch.setattr(bl, "steam_candidats", lambda _s, _t: items)
    monkeypatch.setattr(bl, "steam_fiche", _fiches(fiches))


# ===== jeux =================================================================
def test_un_jeu_corrobore_par_son_studio_recoit_son_lien(monkeypatch):
    _steam(monkeypatch, [{"id": 210970, "name": "The Witness"}],
           {210970: {"type": "game", "steam_appid": 210970,
                     "developers": ["Thekla, Inc."]}})

    resolution = bl.resoudre_jeu(JEU, session=None, pause=0)

    assert resolution.raison == bm.RAISON_OK
    assert resolution.liens[0].url == "https://store.steampowered.com/app/210970/"
    assert resolution.liens[0].label == "Steam"
    assert resolution.preuve == "Thekla, Inc."


def test_une_bande_son_au_bon_titre_est_refusee(monkeypatch):
    """`storesearch` l'étiquette « app » ; seul `appdetails` dit « music »."""
    _steam(monkeypatch, [{"id": 4943810, "name": "Looking For Fael"}],
           {4943810: {"type": "music", "steam_appid": 4943810,
                      "developers": ["Swing Swing Submarine"]}})
    reco = {**JEU, "title": "Looking For Fael", "creator": "Swing Swing Submarine"}

    assert bl.resoudre_jeu(reco, session=None, pause=0).raison == bm.RAISON_PAS_UN_JEU


def test_un_studio_qui_ne_correspond_pas_fait_refuser(monkeypatch):
    _steam(monkeypatch, [{"id": 210970, "name": "The Witness"}],
           {210970: {"type": "game", "steam_appid": 210970,
                     "developers": ["Un autre studio"]}})

    assert bl.resoudre_jeu(JEU, session=None,
                           pause=0).raison == bm.RAISON_STUDIO_MISMATCH


def test_une_fiche_qui_parle_d_un_autre_jeu_fait_refuser(monkeypatch):
    """Le piège mesuré, vu depuis la résolution : on ne devine pas."""
    _steam(monkeypatch, [{"id": 210970, "name": "The Witness"}], {210970: None})

    assert bl.resoudre_jeu(JEU, session=None,
                           pause=0).raison == bm.RAISON_STEAM_ID_MISMATCH


def test_deux_jeux_au_meme_titre_et_au_meme_studio_restent_ambigus(monkeypatch):
    _steam(monkeypatch,
           [{"id": 1, "name": "The Witness"}, {"id": 2, "name": "The Witness"}],
           {1: {"type": "game", "steam_appid": 1, "developers": ["Thekla, Inc."]},
            2: {"type": "game", "steam_appid": 2, "developers": ["Thekla, Inc."]}})

    resolution = bl.resoudre_jeu(JEU, session=None, pause=0)

    assert resolution.raison == bm.RAISON_AMBIGUOUS
    assert resolution.liens == ()
    assert "1" in resolution.detail and "2" in resolution.detail


def test_aucun_resultat_au_bon_titre_rend_no_match(monkeypatch):
    _steam(monkeypatch, [{"id": 9, "name": "Tout autre chose"}], {})

    assert bl.resoudre_jeu(JEU, session=None, pause=0).raison == bm.RAISON_NO_MATCH


def test_un_jeu_sans_studio_est_refuse_par_defaut(monkeypatch):
    """Sans studio, rien ne corrobore le titre : un homonyme passerait."""
    reco = {**JEU, "creator": ""}

    resolution = bl.resoudre_jeu(reco, session=None, pause=0)

    assert resolution.raison == bm.RAISON_NO_CREATOR


def test_un_jeu_sans_studio_passe_avec_l_option_et_une_seule_fiche(monkeypatch):
    _steam(monkeypatch, [{"id": 210970, "name": "The Witness"}],
           {210970: {"type": "game", "steam_appid": 210970,
                     "developers": ["Thekla, Inc."]}})
    reco = {**JEU, "creator": ""}

    resolution = bl.resoudre_jeu(reco, session=None, permettre_sans_studio=True,
                                 pause=0)

    assert resolution.raison == bm.RAISON_OK


def test_sans_studio_l_option_ne_tranche_pas_entre_deux_fiches(monkeypatch):
    _steam(monkeypatch,
           [{"id": 1, "name": "The Witness"}, {"id": 2, "name": "The Witness"}],
           {1: {"type": "game", "steam_appid": 1, "developers": ["A"]},
            2: {"type": "game", "steam_appid": 2, "developers": ["B"]}})
    reco = {**JEU, "creator": ""}

    resolution = bl.resoudre_jeu(reco, session=None, permettre_sans_studio=True,
                                 pause=0)

    assert resolution.raison == bm.RAISON_AMBIGUOUS


# ===== aiguillage ===========================================================
def test_la_resolution_d_un_jeu_passe_par_steam(monkeypatch):
    monkeypatch.setattr(bl, "resoudre_jeu",
                        lambda *_a, **_k: bm.Resolution(raison="jeu-vu"))

    assert bl.resoudre(JEU, session=None).raison == "jeu-vu"


def test_un_livre_n_est_pas_cherche_par_la_boutique(monkeypatch):
    """T3b : un livre est cherché une seule fois, par la source « Livres ».

    Ni Steam ni aucun autre client n'est appelé : `resoudre_jeu` lève s'il l'est.
    """
    def interdit(*_a, **_k):
        raise AssertionError("la boutique ne cherche plus les livres")
    monkeypatch.setattr(bl, "resoudre_jeu", interdit)

    resolution = bl.resoudre(LIVRE, session=None)

    assert resolution.raison == bm.RAISON_NO_MATCH
    assert resolution.liens == ()


def test_un_type_non_servi_est_ecarte():
    assert bl.resoudre({"types": ["album"], "links": []},
                       session=None).raison == bm.RAISON_NO_MATCH


def test_une_reco_deja_liee_n_est_pas_reinterrogee():
    """Aucun appel réseau : le décor du dossier le prouverait en échouant."""
    reco = {**JEU, "links": [{"url": "https://store.steampowered.com/app/210970/"}]}

    assert bl.resoudre(reco, session=None).raison == bm.RAISON_DEJA_SERVIE


# ===== la politesse envers les sources =====================================
def test_une_pause_separe_deux_fiches_steam(monkeypatch):
    """`appdetails` est sévèrement limité : sans pause, Steam nous coupe."""
    pauses = []
    monkeypatch.setattr(bl.time, "sleep", pauses.append)
    _steam(monkeypatch,
           [{"id": 1, "name": "The Witness"}, {"id": 2, "name": "The Witness"}],
           {1: {"type": "game", "steam_appid": 1, "developers": ["Thekla, Inc."]},
            2: {"type": "game", "steam_appid": 2, "developers": ["Autre"]}})

    bl.resoudre_jeu(JEU, session=None, pause=1.5)

    assert pauses == [1.5]  # une seule : avant la DEUXIÈME fiche
