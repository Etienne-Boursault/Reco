"""Le bloc `afaire` du résumé du `/bord` : `tools/bord_afaire.py` (BV-4a, T6, plan § 2 et § 11, R-5, R-10).

Le module n'ouvre aucun fichier : il reçoit les groupes de relecture (la forme de `review_render.load_groups`), la
lecture du publieur (`bord_publication.Publication`), les épisodes finalisés de l'état de la chaîne et le bloc
`liensMorts`. Les tests lui donnent ces formes à la main ; la forme du bloc rendu, elle, est comparée aux clés de
`tests/fixtures/bord/resume-exemple.json` (écrit par le site), et T9 la passera à `validerResume`.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import pytest

import bord_afaire
from bord_afaire import PLAFOND, construire_afaire
from bord_publication import Publication

RACINE = Path(__file__).resolve().parent
EXEMPLE = json.loads((RACINE / "fixtures" / "bord" / "resume-exemple.json").read_text(encoding="utf-8"))["afaire"]
CLES = set(EXEMPLE["liste"][0])
BLOCS = {"relecture", "publication", "reseaux", "liens", "sorties"}


def ep(guid: str, saison: int | None = 6, numero: int | None = 11, titre: str | None = None, date: str | None = None) -> dict[str, Any]:
    # Sans date donnée, un numéro plus haut est plus récent (le tri du module va par la date).
    return {"guid": guid, "season": saison, "number": numero, "title": titre or f"Titre {guid} (Émission, S{saison}-E{numero})",
            "date": date or f"2026-12-01T00:{numero or 0:02d}:00Z"}


def reco(etat: str = "draft") -> dict[str, Any]:
    return {"status": etat, "kind": "reco"}


def groupes(*episodes: tuple[dict[str, Any], list[dict[str, Any]]]) -> tuple[dict[str, Any], dict[str, Any]]:
    return {e["guid"]: e for e, _ in episodes}, {e["guid"]: recos for e, recos in episodes}


def pub(non_confirmes: Any = (), publies: Any = frozenset()) -> Publication:
    return Publication(publies=publies, heures={}, non_confirmes=None if non_confirmes is None else tuple(non_confirmes))


def tout_connu(**remplace: Any) -> dict[str, Any]:
    """Des sources lisibles où il n'y a rien à faire ; un test remplace celle qui l'intéresse."""
    base: dict[str, Any] = {"groupes": groupes(), "publication": pub(), "finalises": [],
                            "liens": {"date": "2026-12-08", "ancien": False, "morts": 0}}
    return {**base, **remplace}


def textes(bloc: dict[str, Any]) -> list[str]:
    return [i["texte"] for i in bloc["liste"]]


# --- Rien à faire n'est pas « inconnu » --------------------------------------------------------------------------------

def test_tout_est_lu_et_rien_n_attend_le_bloc_est_vide_mais_present():
    assert construire_afaire(**tout_connu()) == {"liste": [], "total": 0}


# --- Relecture --------------------------------------------------------------------------------------------------------

def test_relecture_une_ligne_par_episode_avec_ses_recos_a_relire_et_le_pluriel():
    a, b, c = ep("yt-a", 6, 12), ep("yt-b", 6, 11), ep("yt-c", 6, 10)
    bloc = construire_afaire(**tout_connu(groupes=groupes(
        (a, [reco(), reco(), reco("validated")]), (b, [reco()]), (c, [reco("validated"), reco("discarded")]))))
    assert [(i["texte"], i["guid"]) for i in bloc["liste"]] == [
        ("relire S6·E12 (2 recos)", "yt-a"), ("relire S6·E11 (1 reco)", "yt-b")]
    assert all(i["bloc"] == "relecture" and not i["inconnu"] and not i["note"] for i in bloc["liste"])


def test_relecture_un_episode_sans_numero_se_nomme_par_son_titre_court_puis_par_son_guid():
    sans_numero = ep("yt-t", None, None, titre="Un titre libre (Émission, S6-E03)")
    sans_titre = {"guid": "yt-g", "title": "", "date": "2026-12-01"}
    bloc = construire_afaire(**tout_connu(groupes=groupes((sans_numero, [reco()]), (sans_titre, [reco()]))))
    assert sorted(textes(bloc)) == ["relire Un titre libre (1 reco)", "relire yt-g (1 reco)"]


def test_relecture_illisible_se_dit_inconnue_et_jamais_rien_a_faire(caplog: pytest.LogCaptureFixture):
    with caplog.at_level(logging.WARNING, logger="reco.bord_afaire"):
        bloc = construire_afaire(**tout_connu(groupes=None))
    assert bloc["liste"] == [{"bloc": "relecture", "texte": "relecture : inconnu", "guid": None, "inconnu": True,
                              "note": False, "href": None}]
    assert "relecture" in caplog.text  # F4 : la raison va au journal


# --- Publication ------------------------------------------------------------------------------------------------------

def test_publication_un_envoi_non_confirme_est_une_ligne_avec_son_numero_et_son_resultat():
    envois = [{"envoiId": "E1", "numero": 44, "resultat": "refuse", "le": "2026-12-05T09:00:00.000Z"},
              {"envoiId": "E2", "numero": 45, "resultat": "abandonnee", "le": "2026-12-06T09:00:00.000Z"}]
    bloc = construire_afaire(**tout_connu(publication=pub(envois)))
    assert textes(bloc) == ["publication n° 44 non confirmée (refuse)", "publication n° 45 non confirmée (abandonnee)"]
    assert {i["bloc"] for i in bloc["liste"]} == {"publication"}


def test_publication_un_episode_finalise_et_pas_publie_est_a_publier_un_publie_ne_l_est_pas():
    a, b = ep("yt-a", 6, 12, date="2026-12-08"), ep("yt-b", 6, 11, date="2026-12-01")
    bloc = construire_afaire(**tout_connu(groupes=groupes((a, []), (b, [])), finalises=["yt-a", "yt-b"],
                                          publication=pub(publies=frozenset({"yt-b"}))))
    assert [(i["bloc"], i["texte"], i["guid"]) for i in bloc["liste"]] == [("publication", "publier S6·E12", "yt-a")]


def test_publication_le_plus_recent_d_abord_et_un_guid_sans_fiche_garde_son_guid():
    a, b = ep("yt-a", 6, 12, date="2026-12-08"), ep("yt-b", 6, 11, date="2026-12-01")
    bloc = construire_afaire(**tout_connu(groupes=groupes((b, []), (a, [])), finalises=["yt-b", "yt-sans-fiche", "yt-a"]))
    assert textes(bloc) == ["publier S6·E12", "publier S6·E11", "publier yt-sans-fiche"]


@pytest.mark.parametrize("remplace, attendu", [
    ({"publication": pub(non_confirmes=None)}, "envois de publication : inconnu"),
    ({"publication": None}, "envois de publication : inconnu"),
    ({"publication": pub(publies=None)}, "épisodes à publier : inconnu"),
    ({"publication": None, "finalises": ["yt-a"]}, "épisodes à publier : inconnu"),
    ({"finalises": None}, "épisodes à publier : inconnu"),
])
def test_publication_une_source_illisible_se_dit_inconnue_et_jamais_rien_a_faire(remplace: dict[str, Any], attendu: str,
                                                                                 caplog: pytest.LogCaptureFixture):
    with caplog.at_level(logging.WARNING, logger="reco.bord_afaire"):
        bloc = construire_afaire(**tout_connu(**remplace))
    inconnues = [i for i in bloc["liste"] if i["inconnu"]]
    assert attendu in textes(bloc)
    assert all(i["bloc"] == "publication" and i["guid"] is None for i in inconnues)
    assert "publication" in caplog.text


def test_publication_les_deux_sources_illisibles_donnent_deux_lignes_distinctes():
    bloc = construire_afaire(**tout_connu(publication=None, finalises=None))
    assert textes(bloc) == ["envois de publication : inconnu", "épisodes à publier : inconnu"]


# --- Liens morts ------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("morts, attendu", [(1, "1 lien mort"), (3, "3 liens morts")])
def test_liens_morts_une_ligne_avec_le_compte_et_le_pluriel(morts: int, attendu: str):
    bloc = construire_afaire(**tout_connu(liens={"date": "2026-12-08", "ancien": False, "morts": morts}))
    assert [(i["bloc"], i["texte"], i["guid"], i["inconnu"], i["note"]) for i in bloc["liste"]] == [
        ("liens", attendu, None, False, False)]


def test_liens_morts_un_rapport_ancien_est_une_note_grisee_meme_a_zero():
    bloc = construire_afaire(**tout_connu(liens={"date": "2026-11-24", "ancien": True, "morts": 0}))
    assert [(i["bloc"], i["texte"], i["inconnu"], i["note"]) for i in bloc["liste"]] == [
        ("liens", "liens morts : rapport ancien du 24/11", True, True)]


@pytest.mark.parametrize("liens", [None, {"date": "2026-12-08", "ancien": False, "morts": "3"},
                                   {"date": "2026-12-08", "ancien": False, "morts": True},
                                   {"date": "2026-12-08", "ancien": False}, "texte"])
def test_liens_morts_sans_rapport_lisible_la_ligne_est_inconnue_et_jamais_vide(liens: Any, caplog: pytest.LogCaptureFixture):
    with caplog.at_level(logging.WARNING, logger="reco.bord_afaire"):
        bloc = construire_afaire(**tout_connu(liens=liens))
    assert [(i["bloc"], i["texte"], i["inconnu"], i["note"]) for i in bloc["liste"]] == [
        ("liens", "liens morts : inconnu", True, False)]
    assert "liens" in caplog.text


def test_liens_morts_un_rapport_ancien_dont_la_date_est_illisible_reste_une_note():
    bloc = construire_afaire(**tout_connu(liens={"date": "n'importe quoi", "ancien": True, "morts": 5}))
    assert textes(bloc) == ["liens morts : rapport ancien"]


# --- Ordre, plafond et total ------------------------------------------------------------------------------------------

def test_l_ordre_est_relecture_puis_publication_puis_liens():
    a = ep("yt-a", 6, 12)
    bloc = construire_afaire(groupes=groupes((a, [reco()])), publication=pub([{"envoiId": "E", "numero": 7, "resultat": "refuse",
                                                                              "le": "x"}]),
                             finalises=["yt-a"], liens={"date": "2026-12-08", "ancien": False, "morts": 2})
    assert [i["bloc"] for i in bloc["liste"]] == ["relecture", "publication", "publication", "liens"]


def test_plus_de_30_elements_en_rend_30_et_le_total_dit_le_vrai_nombre():
    # F8 : le total diffère du nombre rendu ; le site refuse 31 éléments et un total inférieur à la liste.
    eps = [(ep(f"yt-{n:02d}", 6, n), [reco()]) for n in range(1, 36)]
    bloc = construire_afaire(**tout_connu(groupes=groupes(*eps), liens={"date": "2026-12-08", "ancien": False, "morts": 4}))
    assert PLAFOND == 30
    assert len(bloc["liste"]) == 30
    assert bloc["total"] == 36
    assert bloc["total"] >= len(bloc["liste"])
    # On coupe par la fin : les lignes de relecture (en tête) restent, les liens morts (en queue) tombent.
    assert "4 liens morts" not in textes(bloc)


def test_exactement_30_elements_ne_sont_pas_coupes():
    eps = [(ep(f"yt-{n:02d}", 6, n), [reco()]) for n in range(1, 31)]
    bloc = construire_afaire(**tout_connu(groupes=groupes(*eps)))
    assert (len(bloc["liste"]), bloc["total"]) == (30, 30)


# --- Les textes : propre sur le texte, rien d'autre -------------------------------------------------------------------

def test_un_titre_qui_ressemble_a_de_l_infrastructure_est_remplace_par_un_texte_neutre():
    # Le site refuse tout le résumé (400) pour un seul texte qui cite un chemin ou une adresse (INFRA).
    mauvais = [(ep(f"yt-{n}", None, None, titre=t), [reco()]) for n, t in enumerate(
        ["Rangé dans /home/etienne/x", "Serveur 192.0.2.10 en panne", "Disque C:\\Users\\x"])]
    bloc = construire_afaire(**tout_connu(groupes=groupes(*mauvais)))
    assert textes(bloc) == ["ligne non affichable"] * 3
    assert all(i["guid"] is not None for i in bloc["liste"])  # la ligne reste, avec son épisode


def test_un_texte_long_est_coupe_a_300_unites_utf16_sans_couper_un_emoji():
    long = "é" * 400
    emoji = "😀" * 200  # 400 unités UTF-16, 200 points de code
    bloc = construire_afaire(**tout_connu(groupes=groupes(
        (ep("yt-l", None, None, titre=long), [reco()]), (ep("yt-e", None, None, titre=emoji), [reco()]))))
    for texte in textes(bloc):
        octets = texte.encode("utf-16-le")
        assert len(octets) // 2 <= 300
        octets.decode("utf-16-le")  # une paire coupée en deux ne se décode pas
    # « relire » (7 unités) puis des emoji de 2 unités : la coupe à 300 s'arrête à 299 plutôt que de séparer une paire.
    assert sorted(len(t.encode("utf-16-le")) // 2 for t in textes(bloc)) == [299, 300]


@pytest.mark.parametrize("guid", ["yt-" + "x" * 118, "yt-\u0007bip", "yt-\x7f", "yt-" + "😀" * 60])
def test_un_guid_que_le_site_ou_le_clic_refuse_n_est_pas_envoye_mais_la_ligne_reste(guid: str):
    # `idCorpus` : 1 à 120 unités UTF-16. Un guid trop long ferait refuser le résumé entier (400) ; le couper en ferait un autre.
    bloc = construire_afaire(**tout_connu(groupes=groupes((ep(guid, 6, 3), [reco()]))))
    assert [i["guid"] for i in bloc["liste"]] == [None]
    assert textes(bloc) == ["relire S6·E3 (1 reco)"]


def test_un_guid_de_120_unites_exactement_est_envoye():
    guid = "yt-" + "x" * 117
    bloc = construire_afaire(**tout_connu(groupes=groupes((ep(guid, 6, 3), [reco()]))))
    assert [i["guid"] for i in bloc["liste"]] == [guid]


# --- La forme du site -------------------------------------------------------------------------------------------------

def test_chaque_element_a_exactement_les_cles_du_site_sans_lien_ni_bouton():
    a = ep("yt-a", 6, 12)
    bloc = construire_afaire(groupes=groupes((a, [reco()])),
                             publication=pub([{"envoiId": "E", "numero": 7, "resultat": "refuse", "le": "x"}]),
                             finalises=["yt-a"], liens={"date": "2026-11-01", "ancien": True, "morts": 2})
    assert set(bloc) == set(EXEMPLE) == {"liste", "total"}
    assert len(bloc["liste"]) == bloc["total"] == 4
    for i in bloc["liste"]:
        assert set(i) == CLES  # aucune clé `retirable` ni autre drapeau de bouton (Q-B4a-5 A)
        assert i["bloc"] in BLOCS
        assert isinstance(i["texte"], str) and 1 <= len(i["texte"]) <= 300
        assert i["href"] is None  # aucune page de la chaîne n'est en ligne dans BV-4a (plan § 2)
        assert isinstance(i["inconnu"], bool) and isinstance(i["note"], bool)
        assert i["guid"] is None or isinstance(i["guid"], str)


# --- Réseaux et sorties (BV-4b-2, T3 : ce que le rappel du dimanche dit aussi, plan § 4) -----------------------------------

def yt(guid: str, titre: str, etat: str) -> dict[str, Any]:
    return {"guid": guid, "titre": titre, "commentaire": None, "youtube": {"etat": etat, "lien": None, "date": None}}


def sorties(echecs: int | None = 0, illisibles: int = 0) -> dict[str, Any]:
    return {"liste": [], "total": 0, "interroges": 5, "echecs": echecs, "illisibles": illisibles}


def test_reseaux_un_episode_a_cocher_sur_youtube_est_une_ligne_un_coche_n_en_est_pas_une():
    bloc = construire_afaire(**tout_connu(reseaux={"episodes": [
        yt("yt-a", "Un titre (Émission, S6-E12)", "a-faire"), yt("yt-b", "Autre (Émission, S6-E11)", "fait"),
        yt("yt-c", "Dernier", "a-faire")]}))
    assert [(i["bloc"], i["texte"], i["guid"], i["inconnu"], i["note"]) for i in bloc["liste"]] == [
        ("reseaux", "réseaux de Un titre : YouTube", "yt-a", False, False), ("reseaux", "réseaux de Dernier : YouTube", "yt-c", False, False)]
    assert bloc["total"] == 2


def test_reseaux_et_sorties_absents_interrupteur_coupe_ne_disent_rien_mais_inconnus_se_disent(caplog: pytest.LogCaptureFixture):
    assert construire_afaire(**tout_connu()) == {"liste": [], "total": 0}  # coupé : ni « rien à faire » inventé ni « inconnu »
    with caplog.at_level(logging.INFO, logger="reco.bord_afaire"):
        bloc = construire_afaire(**tout_connu(reseaux=None, sorties=None))
    assert [(i["bloc"], i["texte"], i["inconnu"]) for i in bloc["liste"]] == [
        ("reseaux", "réseaux : inconnu", True), ("sorties", "sorties : inconnu", True)]
    assert "réseaux" in caplog.text and "sorties" in caplog.text
    assert [r.levelno for r in caplog.records] == [logging.INFO, logging.INFO]  # un bloc à null : son producteur l'a déjà dit, pas d'avertissement de plus


def test_un_bloc_reseaux_ou_sorties_present_mais_mal_forme_avertit(caplog: pytest.LogCaptureFixture):
    with caplog.at_level(logging.INFO, logger="reco.bord_afaire"):
        bloc = construire_afaire(**tout_connu(reseaux={"episodes": 3}, sorties={"echecs": "2"}))  # type: ignore[arg-type]
    assert textes(bloc) == ["réseaux : inconnu", "sorties : inconnu"]
    assert [r.levelno for r in caplog.records] == [logging.WARNING, logging.WARNING]


def test_sorties_des_fiches_non_verifiees_sont_une_note_grisee_avec_le_pluriel_et_zero_ne_dit_rien():
    un = construire_afaire(**tout_connu(sorties=sorties(echecs=1)))
    trois = construire_afaire(**tout_connu(sorties=sorties(echecs=3)))
    assert [(i["bloc"], i["texte"], i["inconnu"], i["note"]) for i in un["liste"]] == [("sorties", "1 fiche de sortie non vérifiée", True, True)]
    assert textes(trois) == ["3 fiches de sorties non vérifiées"]
    assert construire_afaire(**tout_connu(sorties=sorties(echecs=0))) == {"liste": [], "total": 0}


def test_sorties_un_nombre_d_echecs_inconnu_ou_un_booleen_se_dit_inconnu():
    for echecs in (None, True):
        bloc = construire_afaire(**tout_connu(sorties=sorties(echecs=echecs)))  # type: ignore[arg-type]
        assert textes(bloc) == ["sorties : inconnu"], echecs


def test_reseaux_et_sorties_suivent_les_liens_et_le_total_compte_ce_que_le_plafond_laisse_tomber():
    episodes = [yt(f"yt-{n:02d}", f"Titre {n}", "a-faire") for n in range(40)]
    bloc = construire_afaire(**tout_connu(reseaux={"episodes": episodes}, sorties=sorties(echecs=2),
                                          liens={"date": "2026-12-08", "ancien": False, "morts": 2}))
    assert bloc["total"] == 42 and len(bloc["liste"]) == PLAFOND  # F8 : le total n'est pas le nombre de lignes rendues
    assert textes(bloc)[0] == "2 liens morts"  # l'ordre : relecture, publication, liens, réseaux, sorties


# --- BV-4b-2, revue du tour 1, constats 7 et 8 ------------------------------------------------------------------------------------

def test_l_en_tete_cite_la_ligne_reseaux_que_le_code_produit_pas_un_libelle_de_saison_et_de_numero():
    """Constat 7 : le bloc `reseaux` n'a ni saison ni numéro, la ligne porte le titre court (ou le guid)."""
    produit = textes(construire_afaire(**tout_connu(reseaux={"episodes": [yt("yt-a", "Un titre (Émission, S6-E12)", "a-faire")]})))[0]
    assert produit == "réseaux de Un titre : YouTube"
    en_tete = bord_afaire.__doc__ or ""
    assert produit.replace("Un titre", "<titre court, ou guid>") in en_tete
    assert "S6·E12 : YouTube" not in en_tete


def test_un_episode_reseaux_illisible_ou_au_youtube_inattendu_se_journalise_et_se_compte(caplog: pytest.LogCaptureFixture):
    """Constat 8 (F4, F22) : un épisode que la lecture n'a pas compris ne passe pas pour « rien à cocher »."""
    episodes = [yt("yt-a", "Un titre", "a-faire"), "pas un épisode", {"guid": "yt-b", "titre": "B"},
                {"guid": "yt-c", "youtube": {"etat": "bizarre"}}, yt("yt-d", "Fait", "fait")]
    with caplog.at_level(logging.WARNING, logger="reco.bord_afaire"):
        bloc = construire_afaire(**tout_connu(reseaux={"episodes": episodes}))
    assert [(i["bloc"], i["texte"], i["inconnu"], i["note"]) for i in bloc["liste"]] == [
        ("reseaux", "réseaux de Un titre : YouTube", False, False), ("reseaux", "réseaux : 3 épisodes illisibles", True, True)]
    assert [r.levelno for r in caplog.records] == [logging.WARNING]
    assert "3" in caplog.text and "yt-b" in caplog.text


def test_un_seul_episode_reseaux_illisible_le_dit_au_singulier():
    bloc = construire_afaire(**tout_connu(reseaux={"episodes": [{"guid": "yt-b"}]}))
    assert textes(bloc) == ["réseaux : 1 épisode illisible"]


def test_un_episode_pas_enregistre_n_est_ni_a_cocher_ni_illisible(caplog: pytest.LogCaptureFixture):
    """Revue de BV-4b-2, tour 2, constat 7 : le site accepte les trois états (`fait`, `a-faire`, `pas-enregistre`, `validerResume`) ; un
    état que le site accepte ne se compte pas « illisible », sans quoi la ligne grise le dirait à tort et le rappel du dimanche partirait
    pour rien. Un état hors des trois reste illisible, à côté de lui."""
    with caplog.at_level(logging.INFO, logger="reco.bord_afaire"):
        seul = construire_afaire(**tout_connu(reseaux={"episodes": [yt("yt-p", "Pas enregistré", "pas-enregistre")]}))
    assert seul == {"liste": [], "total": 0} and caplog.records == []  # ni ligne, ni avertissement
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="reco.bord_afaire"):
        mixte = construire_afaire(**tout_connu(reseaux={"episodes": [
            yt("yt-p", "Pas enregistré", "pas-enregistre"), yt("yt-a", "A cocher", "a-faire"), yt("yt-x", "Bizarre", "bizarre")]}))
    assert textes(mixte) == ["réseaux de A cocher : YouTube", "réseaux : 1 épisode illisible"]  # seul « bizarre » est compté illisible
    assert "yt-x" in caplog.text and "yt-p" not in caplog.text


def test_des_episodes_reseaux_tous_lisibles_ne_laissent_aucune_ligne_illisible(caplog: pytest.LogCaptureFixture):
    with caplog.at_level(logging.WARNING, logger="reco.bord_afaire"):
        bloc = construire_afaire(**tout_connu(reseaux={"episodes": [yt("yt-d", "Fait", "fait")]}))
    assert bloc == {"liste": [], "total": 0} and caplog.records == []
