"""Tests de `sorties_plan` : le plan du jour de la relance des sorties annoncées (R4 B, 27/11/2026).

Repris de la V1 et adapté à l'état du § 5.3 du plan des reprises (R4b-T1, 8/12/2026) : plus de
git ni de PR (l'état garde `ajoutees`, `identifiants`, `annonces` à la place de `propositions`).

Pur : « aujourd'hui », les recos et l'état sont passés en paramètres. Seule l'écriture de
l'état touche au disque, dans un dossier temporaire.
"""
from __future__ import annotations

import copy
import json
import os
from datetime import date

import pytest

import sorties_plan as sp

AUJOURDHUI = date(2026, 11, 27)
REVUE = "https://revue.exemple/"
CLES_DE_L_ETAT = {"dernier_jour", "relancees", "liens_au_depart", "ajoutees", "identifiants",
                  "annonces", "signaux", "erreurs"}


def reco(num: int = 3348, **champs) -> dict:
    doc = {"id": f"ubm-{num}", "sourceId": "un-bon-moment", "status": "validated",
           "types": ["album"], "title": "(Re)belle", "releaseDate": "2026-11-20"}
    doc.update(champs)
    return doc


def plan(recos, jour=AUJOURDHUI):
    return sp.plan_du_jour(list(recos), jour)


# --- la clé -----------------------------------------------------------------------

def test_la_cle_joint_la_source_et_l_identifiant():
    assert sp.cle_de(reco()) == "un-bon-moment/ubm-3348"


# --- la sélection -----------------------------------------------------------------

def test_une_reco_dans_la_fenetre_est_a_relancer():
    r = reco()
    assert plan([r]) == [r]


@pytest.mark.parametrize("statut", ["draft", "discard", None])
def test_seule_une_reco_validee_est_retenue(statut):
    assert plan([reco(status=statut)]) == []


@pytest.mark.parametrize("types", [["film"], ["serie"], ["artiste"], []])
def test_un_type_hors_de_la_v1_est_ignore(types):
    assert plan([reco(types=types)]) == []


@pytest.mark.parametrize("type_", ["album", "musique", "livre", "jeu"])
def test_les_types_de_la_v1_sont_retenus(type_):
    assert len(plan([reco(types=[type_])])) == 1


def test_un_type_servi_parmi_d_autres_suffit():
    assert len(plan([reco(types=["film", "album"])])) == 1


@pytest.mark.parametrize("sortie,attendu", [
    ("2026-11-28", False),  # veille de la sortie
    ("2026-11-27", True),   # le jour même
    ("2026-10-28", True),   # J+30
    ("2026-10-27", False),  # J+31
])
def test_la_fenetre_va_du_jour_de_la_sortie_a_j_plus_30(sortie, attendu):
    assert bool(plan([reco(releaseDate=sortie)])) is attendu


@pytest.mark.parametrize("valeur", [None, "", "2026-02-30", "20261120", 20261120])
def test_une_date_absente_ou_fausse_est_ignoree_sans_erreur(valeur):
    r = reco(releaseDate=valeur)
    assert plan([r]) == []
    sans = {k: v for k, v in r.items() if k != "releaseDate"}
    assert plan([sans]) == []


def test_les_recos_hors_fenetre_ne_gardent_pas_les_autres():
    a, b, c = reco(1), reco(2, releaseDate="2024-01-01"), reco(3)
    assert plan([a, b, c]) == [a, c]


def test_en_fenetre_dit_si_la_reco_est_relancable_aujourd_hui():
    assert sp.en_fenetre(reco(releaseDate="2026-11-20"), AUJOURDHUI)
    assert not sp.en_fenetre(reco(releaseDate="2026-10-27"), AUJOURDHUI)  # J+31
    assert not sp.en_fenetre(reco(releaseDate="2026-11-28"), AUJOURDHUI)  # demain
    assert not sp.en_fenetre(reco(status="draft"), AUJOURDHUI)


# --- la non-réécriture des mêmes adresses (C4, F11) ----------------------------------

def test_une_adresse_deja_ecrite_n_est_pas_reecrite():
    cle = sp.cle_de(reco())
    etat = sp.noter_ajout(sp.etat_vide(), cle, ["https://a.exemple/1", "https://a.exemple/2"])
    assert sp.adresses_nouvelles(
        etat, cle, ["https://a.exemple/1", "https://a.exemple/3", "https://a.exemple/2"]
    ) == ["https://a.exemple/3"]


def test_sans_ajout_toutes_les_adresses_sont_nouvelles():
    assert sp.adresses_nouvelles(sp.etat_vide(), "x/y", ["https://a.exemple/1",
                                                          "https://a.exemple/2"]) == [
        "https://a.exemple/1", "https://a.exemple/2"]


@pytest.mark.parametrize("deja,retrouvee", [
    ("https://www.deezer.com/fr/album/123", "https://deezer.com/album/123/"),             # www, /fr, « / » final
    ("https://www.deezer.com/album/123", "https://www.deezer.com/album/123?utm_source=x#haut"),  # suivi, ancre
    ("https://www.deezer.com/album/123", "HTTPS://WWW.DEEZER.COM/album/123"),             # casse du schéma et de l'hôte
])
def test_deux_ecritures_de_la_meme_adresse_ne_sont_pas_nouvelles(deja, retrouvee):
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", [deja])
    assert sp.adresses_nouvelles(etat, "x/y", [retrouvee]) == []


def test_une_adresse_voisine_mais_differente_reste_nouvelle():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://www.deezer.com/album/123"])
    assert sp.adresses_nouvelles(etat, "x/y", ["https://www.deezer.com/album/124"]) == [
        "https://www.deezer.com/album/124"]


def test_deux_ecritures_de_la_meme_adresse_dans_la_recherche_ne_comptent_qu_une_fois():
    assert sp.adresses_nouvelles(sp.etat_vide(), "x/y", ["https://www.deezer.com/album/123",
                                                         "https://deezer.com/fr/album/123/"]) == [
        "https://www.deezer.com/album/123"]


@pytest.mark.parametrize("vide", ["", None, 12])
def test_une_adresse_sans_cle_n_est_jamais_proposee(vide):
    assert sp.adresses_nouvelles(sp.etat_vide(), "x/y", [vide, "https://a.exemple/1"]) == [
        "https://a.exemple/1"]


def test_une_adresse_illisible_a_une_cle_et_n_est_proposee_qu_une_fois():
    # `cle_sure` rend « \x00 » + l'adresse : le contrôle de forme (C5) la jugera, pas ce module.
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["pas une adresse"])
    assert sp.adresses_nouvelles(etat, "x/y", ["pas une adresse"]) == []


def test_le_contexte_de_l_oeuvre_est_transmis_a_la_cle():
    contexte = {"poignee": "Rebelle", "youtubeChannelId": "UCabc"}
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://www.youtube.com/channel/UCabc"],
                          contexte=contexte)
    assert sp.adresses_nouvelles(etat, "x/y", ["https://www.youtube.com/@rebelle"],
                                 contexte) == []
    assert sp.adresses_nouvelles(etat, "x/y", ["https://www.youtube.com/@rebelle"]) == [
        "https://www.youtube.com/@rebelle"]


def test_les_adresses_s_accumulent_d_un_ajout_a_l_autre():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://a.exemple/1"])
    etat = sp.noter_ajout(etat, "x/y", ["https://a.exemple/2", "https://a.exemple/1"])
    assert etat["ajoutees"] == {"x/y": ["https://a.exemple/1", "https://a.exemple/2"]}


def test_un_ajout_cumule_les_identifiants_et_garde_l_annonce():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://a.exemple/1"], {"deezer": "1"}, "🗓️ a")
    etat = sp.noter_ajout(etat, "x/y", ["https://a.exemple/2"], {"itunes": "2"})
    assert etat["identifiants"] == {"x/y": {"deezer": "1", "itunes": "2"}}
    assert etat["annonces"] == {"x/y": "🗓️ a"}  # un ajout sans annonce n'efface pas la précédente


def test_un_ajout_sans_adresse_ne_note_pas_la_carte_comme_pourvue():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", [], {"deezer": "1"})
    assert etat["ajoutees"] == {} and etat["identifiants"] == {"x/y": {"deezer": "1"}}


def test_les_identifiants_ecrits_se_lisent_par_cle():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://a.exemple/1"], {"deezer": "1"})
    assert sp.identifiants_deja_ecrits(etat, "x/y") == {"deezer": "1"}
    assert sp.identifiants_deja_ecrits(etat, "autre") == {}


def test_l_identifiant_lu_est_une_copie():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://a.exemple/1"], {"deezer": "1"})
    sp.identifiants_deja_ecrits(etat, "x/y")["deezer"] = "autre"
    assert etat["identifiants"]["x/y"] == {"deezer": "1"}


# --- l'annonce 🗓️ à retenter ----------------------------------------------------------

def test_une_annonce_reste_en_attente_jusqu_a_son_envoi():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://a.exemple/1"], None, "🗓️ a")
    etat = sp.noter_ajout(etat, "z/w", ["https://a.exemple/2"])  # sans annonce
    assert sp.annonces_en_attente(etat) == {"x/y": "🗓️ a"}
    envoyee = sp.noter_annonce_envoyee(etat, "x/y")
    assert sp.annonces_en_attente(envoyee) == {}
    assert envoyee["ajoutees"] == etat["ajoutees"]  # l'envoi n'efface que l'annonce


def test_les_annonces_de_deux_cartes_attendent_chacune_leur_envoi():
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://a.exemple/1"], None, "🗓️ a")
    etat = sp.noter_ajout(etat, "z/w", ["https://a.exemple/2"], None, "🗓️ b")
    assert sp.annonces_en_attente(etat) == {"x/y": "🗓️ a", "z/w": "🗓️ b"}
    assert sp.annonces_en_attente(sp.noter_annonce_envoyee(etat, "x/y")) == {"z/w": "🗓️ b"}


def test_marquer_envoyee_une_annonce_absente_ne_change_rien():
    assert sp.noter_annonce_envoyee(sp.etat_vide(), "x/y") == sp.etat_vide()


# --- le signal ⏳ -----------------------------------------------------------------

def test_aucun_signal_pour_une_reco_jamais_relancee_meme_vieille_de_deux_ans():
    vieille = reco(releaseDate="2024-11-20")
    assert sp.sabliers([vieille], AUJOURDHUI, sp.etat_vide()) == []


def test_la_fenetre_fermee_d_une_reco_jamais_relancee_ne_dit_rien_meme_sans_ajout():
    r = reco(releaseDate="2026-10-27")  # J+31, aucune entrée dans `relancees`
    assert sp.sabliers([r], AUJOURDHUI, sp.etat_vide()) == []


def test_le_signal_part_a_la_fermeture_de_la_fenetre_d_une_reco_relancee_sans_ajout():
    r = reco(releaseDate="2026-10-27")  # J+31
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)])
    assert sp.sabliers([r], AUJOURDHUI, etat) == [r]


def test_pas_de_signal_tant_que_la_fenetre_est_ouverte():
    r = reco(releaseDate="2026-10-28")  # J+30
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)])
    assert sp.sabliers([r], AUJOURDHUI, etat) == []


def test_pas_de_signal_si_la_relance_a_ecrit_un_lien():
    r = reco(releaseDate="2026-10-27")
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)])
    etat = sp.noter_ajout(etat, sp.cle_de(r), ["https://a.exemple/1"])
    assert sp.sabliers([r], AUJOURDHUI, etat) == []


def test_le_signal_ne_part_qu_une_fois():
    r = reco(releaseDate="2026-10-27")
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)])
    assert sp.sabliers([r], AUJOURDHUI, etat) == [r]
    etat = sp.noter_signal(etat, "sablier", sp.cle_de(r))
    assert sp.sabliers([r], AUJOURDHUI, etat) == []


@pytest.mark.parametrize("champs", [{"status": "draft"}, {"types": ["film"]},
                                    {"releaseDate": "2026-02-30"}])
def test_pas_de_signal_pour_une_reco_qui_n_est_plus_relancable(champs):
    r = {**reco(releaseDate="2026-10-27"), **champs}
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)])
    assert sp.sabliers([r], AUJOURDHUI, etat) == []


def test_la_premiere_relance_garde_les_liens_de_depart_et_la_suivante_ne_les_change_pas():
    etat = sp.noter_relance(sp.etat_vide(), ["x/y"], {"x/y": ["u2", "u1"]})
    assert etat["liens_au_depart"] == {"x/y": ["u1", "u2"]}
    etat = sp.noter_relance(etat, ["x/y"], {"x/y": ["u1", "u2", "u3"]})
    assert etat["liens_au_depart"] == {"x/y": ["u1", "u2"]}


def test_pas_de_sablier_si_l_editeur_a_pose_un_lien_depuis_la_premiere_relance():
    r = reco(releaseDate="2026-10-27", links=[{"url": "https://a/1"}])
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)], {sp.cle_de(r): ["https://a/1"]})
    assert sp.sabliers([r], AUJOURDHUI, etat) == [r]  # rien de nouveau : le signal part
    r_pose = reco(releaseDate="2026-10-27", links=[{"url": "https://a/1"}, {"url": "https://a/2"}])
    assert sp.sabliers([r_pose], AUJOURDHUI, etat) == []


def test_un_etat_ancien_sans_liens_de_depart_garde_l_ancien_comportement():
    r = reco(releaseDate="2026-10-27", links=[{"url": "https://a/1"}])
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)])  # aucun lien de départ noté
    assert sp.sabliers([r], AUJOURDHUI, etat) == [r]


# --- l'état : fonctions pures ----------------------------------------------------

def test_l_etat_vide_a_toutes_ses_cles_et_n_est_pas_partage():
    a, b = sp.etat_vide(), sp.etat_vide()
    a["relancees"].append("x")
    a["ajoutees"]["x"] = ["u"]
    assert b["relancees"] == [] and b["ajoutees"] == {}
    assert set(a) == CLES_DE_L_ETAT


def test_les_fonctions_de_l_etat_ne_modifient_pas_leur_argument():
    etat = sp.noter_ajout(sp.etat_vide(), "a", ["u0"], {"k": "v"}, "🗓️")
    avant = copy.deepcopy(etat)
    sp.noter_relance(etat, ["a"], {"a": ["u"]})
    sp.noter_ajout(etat, "a", ["u"], {"k2": "v2"}, "autre")
    sp.noter_annonce_envoyee(etat, "a")
    sp.noter_signal(etat, "sablier", "a")
    sp.noter_erreur(etat, "a", "panne")
    sp.noter_jour(etat, AUJOURDHUI)
    assert etat == avant


def test_noter_relance_sans_doublon_et_trie():
    etat = sp.noter_relance(sp.etat_vide(), ["b", "a"])
    etat = sp.noter_relance(etat, ["a", "c"])
    assert etat["relancees"] == ["a", "b", "c"]


def test_le_jour_traite_s_ecrit_et_se_relit():
    etat = sp.etat_vide()
    assert sp.jour_deja_traite(etat, AUJOURDHUI) is False
    etat = sp.noter_jour(etat, AUJOURDHUI)
    assert etat["dernier_jour"] == "2026-11-27"
    assert sp.jour_deja_traite(etat, AUJOURDHUI) is True
    assert sp.jour_deja_traite(etat, date(2026, 11, 28)) is False


def test_signal_deja_envoye():
    etat = sp.etat_vide()
    assert sp.deja_signale(etat, "sablier", "a") is False
    etat = sp.noter_signal(etat, "sablier", "a")
    assert sp.deja_signale(etat, "sablier", "a") is True
    assert sp.deja_signale(etat, "interrupteurs", "a") is False
    assert sp.noter_signal(etat, "sablier", "a")["signaux"] == ["sablier:a"]


def test_une_panne_n_est_signalee_qu_une_fois_par_cle_jusqu_a_sa_reparation():
    etat, premiere = sp.noter_erreur(sp.etat_vide(), "a", "délai dépassé")
    assert premiere is True and etat["erreurs"] == {"a": "délai dépassé"}
    etat, premiere = sp.noter_erreur(etat, "a", "autre message")
    assert premiere is False and etat["erreurs"]["a"] == "autre message"
    etat, premiere = sp.noter_erreur(etat, "b", "panne")
    assert premiere is True
    etat = sp.effacer_erreur(etat, "a")
    assert "a" not in etat["erreurs"] and "b" in etat["erreurs"]
    _, premiere = sp.noter_erreur(etat, "a", "de nouveau")
    assert premiere is True


def test_effacer_une_erreur_absente_ne_change_rien():
    assert sp.effacer_erreur(sp.etat_vide(), "a") == sp.etat_vide()


# --- l'état : lecture et écriture --------------------------------------------------

def test_un_fichier_absent_donne_l_etat_vide(tmp_path):
    assert sp.lire_etat(tmp_path / "absent.json") == sp.etat_vide()


def test_l_etat_ecrit_se_relit_a_l_identique(tmp_path):
    chemin = tmp_path / "pipeline" / "sorties-annoncees.json"
    etat = sp.noter_ajout(sp.etat_vide(), "x/y", ["https://a.exemple/1"], {"deezer": "1"}, "🗓️ é")
    etat = sp.noter_jour(sp.noter_signal(sp.noter_relance(etat, ["x/y"], {"x/y": ["u"]}),
                                         "sablier", "z/w"), AUJOURDHUI)
    etat, _ = sp.noter_erreur(etat, "x/y", "délai dépassé : é")
    sp.ecrire_etat(chemin, etat)
    assert sp.lire_etat(chemin) == etat
    assert not chemin.with_suffix(".json.tmp").exists()
    assert "é" in chemin.read_text(encoding="utf-8")  # accents gardés, pas d'échappement


def test_l_etat_s_ecrit_en_lf_meme_sous_windows(tmp_path):  # F13 : un fichier de données, lu aussi sous Linux
    chemin = tmp_path / "sorties-annoncees.json"
    sp.ecrire_etat(chemin, sp.etat_vide())
    octets = chemin.read_bytes()
    assert b"\r" not in octets and octets.endswith(b"}\n")


def test_une_adresse_reecrite_par_ce_que_cle_sure_neutralise_n_est_pas_un_lien_pose_a_la_main():  # F11
    r = reco(releaseDate="2026-10-27", links=[{"url": "https://open.spotify.com/album/X?si=abc"}])
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)], {sp.cle_de(r): ["https://open.spotify.com/album/X"]})
    assert sp.sabliers([r], AUJOURDHUI, etat) == [r]  # le ⏳ part : la carte n'a gagné aucune adresse


def test_une_adresse_d_une_autre_plateforme_reste_un_lien_pose_a_la_main():
    r = reco(releaseDate="2026-10-27", links=[{"url": "https://open.spotify.com/album/X"},
                                              {"url": "https://www.deezer.com/album/1"}])
    etat = sp.noter_relance(sp.etat_vide(), [sp.cle_de(r)], {sp.cle_de(r): ["https://open.spotify.com/album/X"]})
    assert sp.sabliers([r], AUJOURDHUI, etat) == []


def test_une_ecriture_ratee_laisse_l_ancien_fichier(tmp_path, monkeypatch):
    chemin = tmp_path / "etat.json"
    sp.ecrire_etat(chemin, sp.noter_relance(sp.etat_vide(), ["a"]))
    avant = chemin.read_text(encoding="utf-8")

    def casse(*_a, **_k):
        raise OSError("disque plein")
    monkeypatch.setattr(os, "replace", casse)
    with pytest.raises(OSError):
        sp.ecrire_etat(chemin, sp.noter_relance(sp.etat_vide(), ["b"]))
    assert chemin.read_text(encoding="utf-8") == avant
    assert not chemin.with_suffix(".json.tmp").exists()


def test_un_etat_incomplet_est_complete_par_les_valeurs_vides(tmp_path):
    chemin = tmp_path / "etat.json"
    chemin.write_text(json.dumps({"relancees": ["a"]}), encoding="utf-8")
    etat = sp.lire_etat(chemin)
    assert etat == {**sp.etat_vide(), "relancees": ["a"]}


def test_une_cle_inconnue_est_gardee_a_la_relecture(tmp_path):
    # Un état de la V1 porte encore `propositions` : on ne l'efface pas, on ne le lit pas.
    chemin = tmp_path / "etat.json"
    chemin.write_text(json.dumps({"propositions": {"a": "b"}, "futur": [1]}), encoding="utf-8")
    etat = sp.lire_etat(chemin)
    assert etat["propositions"] == {"a": "b"} and etat["futur"] == [1]
    sp.ecrire_etat(chemin, etat)
    assert sp.lire_etat(chemin) == etat


@pytest.mark.parametrize("contenu", [
    "", "{pas du json", "[]", '"texte"', "null",
    '{"relancees": "a"}', '{"signaux": {}}', '{"erreurs": []}',
    '{"dernier_jour": 20261127}',
])
def test_un_etat_illisible_arrete_l_etape_sans_reecriture(tmp_path, contenu):
    chemin = tmp_path / "etat.json"
    chemin.write_text(contenu, encoding="utf-8")
    with pytest.raises(sp.EtatIllisible):
        sp.lire_etat(chemin)
    assert chemin.read_text(encoding="utf-8") == contenu


@pytest.mark.parametrize("cle,valeur", [
    ("relancees", {"a": 1}), ("relancees", [1]),
    ("signaux", "a"), ("signaux", [1]),
    ("dernier_jour", 5), ("dernier_jour", ["2026-11-27"]),
    ("liens_au_depart", []), ("liens_au_depart", {"x/y": "u"}), ("liens_au_depart", {"x/y": [1]}),
    ("ajoutees", []), ("ajoutees", {"x/y": "u"}), ("ajoutees", {"x/y": ["u", 2]}),
    ("identifiants", []), ("identifiants", {"x/y": ["pas un objet"]}), ("identifiants", {"x/y": "d"}),
    ("annonces", []), ("annonces", {"x/y": 5}), ("annonces", {"x/y": ["texte"]}),
    ("erreurs", []), ("erreurs", {"x/y": 5}),
])
def test_une_cle_de_forme_fausse_rend_l_etat_illisible(tmp_path, cle, valeur):
    chemin = tmp_path / "etat.json"
    chemin.write_text(json.dumps({cle: valeur}), encoding="utf-8")
    with pytest.raises(sp.EtatIllisible):
        sp.lire_etat(chemin)


def test_un_etat_non_utf8_est_illisible(tmp_path):
    chemin = tmp_path / "etat.json"
    chemin.write_bytes(b"\xff\xfe\x00")
    with pytest.raises(sp.EtatIllisible):
        sp.lire_etat(chemin)


# --- les messages -----------------------------------------------------------------

def test_le_message_de_trouvaille_donne_les_liens_ce_qui_est_ecrit_et_la_carte():
    m = sp.message_trouvaille(reco(episodeGuid="ep 1"), ["Deezer", "Apple Music"], REVUE)
    assert m == (
        "🗓️ « (Re)belle » : 2 liens trouvés après sa sortie du 20/11 (Deezer, Apple Music), "
        "écrits sur la carte et sur l'œuvre. Ils apparaîtront sur l'écran « Publier » au prochain "
        "lot ; à retirer en relecture s'ils sont faux.\n"
        "Carte : un-bon-moment/ubm-3348\n"
        "https://revue.exemple/ep?guid=ep%201")


def test_le_message_de_trouvaille_au_singulier():
    m = sp.message_trouvaille(reco(episodeGuid="g"), ["Deezer"], REVUE)
    assert "1 lien trouvé après sa sortie du 20/11 (Deezer), écrit sur la carte et sur l'œuvre" in m
    assert "liens trouvés" not in m


@pytest.mark.parametrize("guid", [None, "", 5])
def test_le_message_de_trouvaille_sans_episode_se_limite_au_titre_et_a_la_cle(guid):
    m = sp.message_trouvaille(reco(episodeGuid=guid), ["Deezer"], REVUE)
    assert m.endswith("\nCarte : un-bon-moment/ubm-3348") and "http" not in m


def test_le_message_de_trouvaille_ne_parle_plus_de_pr():
    m = sp.message_trouvaille(reco(episodeGuid="g"), ["Deezer"], REVUE)
    assert "PR" not in m and "branche" not in m and "playlist" not in m


def test_le_message_du_signal_dit_que_la_relance_s_arrete():
    m = sp.message_sablier(reco(releaseDate="2026-10-27"))
    assert m.startswith("⏳ « (Re)belle »") and "27/10" in m and "30 jours" in m


def test_le_message_de_panne_porte_la_cle_et_le_message():
    m = sp.message_panne("un-bon-moment/ubm-3348", "délai dépassé")
    assert m.startswith("⚠️") and "un-bon-moment/ubm-3348" in m and "délai dépassé" in m
