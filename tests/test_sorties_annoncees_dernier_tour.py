"""Tests de `tools/sorties_annoncees.py` ajoutés au dernier tour de la revue de R4b (tour 2, 8/12/2026).

Suite de `test_sorties_annoncees_revue.py` (même corpus, mêmes passes, même horloge) : une exception hors de
l'essai par carte (recherche, fusion, champ mal formé, sabliers) ne fait plus tomber l'étape ni repartir les
messages déjà partis ; un message parti est noté dans l'état avant l'étape suivante ; `_restaurer` qui lève ;
les interrupteurs jugés sur le même `env` par la sonde et l'étape, et leur signal qui s'efface ; les erreurs
d'une carte sortie du plan qui s'effacent ; les libellés du message choisis par clé (F11).
"""
from __future__ import annotations

import pytest

import _reunion_corpus as rc
import liens_brouillon as lb
import liens_reunion
import sorties_annoncees as sa
import sorties_plan as sp
from _reunion_corpus import SOURCE
from test_sorties_annoncees_ecriture import (  # noqa: F401  (`poste` est une fixture, jouée d'office)
    CLE,
    CLE2,
    ENV,
    MESSAGE_A,
    URL_A,
    URL_B,
    Banc,
    carte,
    casse,
    chemin,
    liens_de_la_carte,
    passe,
    poste,
    publiee,
    urls_de_la_fiche,
)
from test_sorties_annoncees_revue import FERMEE, deux_cartes, sonde, une_fois

PREFIXE = "⚠️ Relance des sorties annoncées, "


@pytest.fixture
def banc(tmp_path):
    return Banc(tmp_path)


def alertes(banc):
    return [m for m in banc.messages if m.startswith("⚠️")]


def malformee(rid="ubm-3", **champs):
    """Une carte validée, sortie le 20/11, dont un champ lu par la sonde ou par `_cartes` est mal formé."""
    return rc.carte(rid, [], releaseDate="2026-11-20", title="Mal formée", **{"types": ["album"], **champs})


# --- constat 2 : une carte aux champs mal formés est illisible, jamais une panne de l'étape ----------

@pytest.mark.parametrize("champs", [{"types": 3}, {"externalIds": []}], ids=["types", "externalIds"])
def test_une_carte_aux_champs_mal_formes_est_signalee_une_fois_et_l_etape_traite_les_autres(banc, champs):
    p = deux_cartes()
    malformee(**champs)
    assert banc.lancer(p) == 0  # ni plantage, ni code 1 : dernier_jour noté
    assert liens_de_la_carte() == [URL_A] and liens_de_la_carte("ubm-2") == [URL_B]
    assert banc.etat()["dernier_jour"] == "2026-11-27"
    champ = next(iter(champs))
    assert alertes(banc) == [f"{PREFIXE}reco {SOURCE}/ubm-3 : carte illisible, sautée (champs mal formés : `{champ}`)"]
    banc.demain()
    assert banc.lancer(p) == 0 and len(alertes(banc)) == 1  # dite une fois en deux passages


def test_la_sonde_ne_repond_plus_du_travail_pour_une_carte_a_types_mal_formes_une_fois_signalee(banc):
    malformee(types=3)
    assert len(sonde(banc)) == 1  # une carte illisible pas encore signalée, pas une panne de la sonde
    assert sonde(banc)[0] == ("illisible", f"{SOURCE}/ubm-3")
    assert banc.lancer(passe()) == 0 and len(banc.messages) == 1
    assert sonde(banc) == []


# --- constat 2 : la recherche et la fusion de chaque carte ont leur propre essai --------------------

@pytest.mark.parametrize("ou", ["relire", "fusion"])
def test_une_exception_de_la_recherche_d_une_carte_se_dit_une_fois_et_la_carte_suivante_passe(banc, monkeypatch, ou):
    p = deux_cartes()
    if ou == "relire":
        vrai = lb._relire

        def relire(ch):
            if ch.stem == "ubm-1":
                raise OSError("lecture")
            return vrai(ch)
        monkeypatch.setattr(lb, "_relire", relire)
        motif = "OSError: lecture"
    else:
        vraie = sa._fusion

        def fusion(source, cle, *a, **k):
            if cle == CLE:
                raise ValueError("fusion")
            return vraie(source, cle, *a, **k)
        monkeypatch.setattr(sa, "_fusion", fusion)
        motif = "ValueError: fusion"
    assert banc.lancer(p) == 0
    assert liens_de_la_carte() == [] and liens_de_la_carte("ubm-2") == [URL_B]
    assert banc.etat()["dernier_jour"] == "2026-11-27"
    assert alertes(banc) == [f"{PREFIXE}carte {CLE} : {motif}"]
    banc.demain()
    assert banc.lancer(p) == 0 and len(alertes(banc)) == 1  # toujours en panne : dite une fois


# --- constat 2 : un message parti est noté dans l'état avant qu'une exception puisse le renvoyer ---

def leve_une_fois_a_la_fin(monkeypatch, exc=None):
    monkeypatch.setattr(sp, "noter_jour", une_fois(exc or OSError("disque"))(sp.noter_jour))


def test_un_message_d_illisible_parti_n_est_pas_renvoye_quand_une_exception_suit(banc, monkeypatch):
    malformee(types=3)
    leve_une_fois_a_la_fin(monkeypatch)
    with pytest.raises(OSError):  # l'écriture finale peut rendre 1 : elle n'est pas rattrapée
        banc.lancer(passe())
    assert len(banc.messages) == 1
    assert banc.lancer(passe()) == 0 and len(banc.messages) == 1  # l'état le savait déjà


def test_une_annonce_en_attente_partie_n_est_pas_renvoyee_quand_une_exception_suit(banc, monkeypatch):
    publiee()
    banc.lancer(passe(("Deezer", URL_A)), notify=casse)
    assert banc.etat()["annonces"] == {CLE: MESSAGE_A}
    banc.demain()
    leve_une_fois_a_la_fin(monkeypatch)
    with pytest.raises(OSError):
        banc.lancer(passe())
    assert banc.messages == [MESSAGE_A]
    assert banc.lancer(passe()) == 0 and banc.messages == [MESSAGE_A]


def test_un_sablier_parti_n_est_pas_renvoye_quand_une_exception_suit(banc, monkeypatch):
    carte()
    banc.lancer(passe())
    banc.maintenant = FERMEE
    leve_une_fois_a_la_fin(monkeypatch)
    with pytest.raises(OSError):
        banc.lancer(passe())
    assert [m[:1] for m in banc.messages] == ["⏳"]
    assert banc.lancer(passe()) == 0 and [m[:1] for m in banc.messages] == ["⏳"]


def test_une_exception_des_sabliers_se_dit_une_fois_et_dernier_jour_se_note(banc, monkeypatch):
    carte()
    banc.lancer(passe())
    banc.maintenant = FERMEE
    monkeypatch.setattr(sp, "message_sablier", lambda doc: 1 / 0)
    assert banc.lancer(passe()) == 0 and banc.etat()["dernier_jour"] == "2026-12-21"
    assert alertes(banc) == [f"{PREFIXE}sabliers : ZeroDivisionError: division by zero"]
    banc.demain()
    assert banc.lancer(passe()) == 0 and len(alertes(banc)) == 1


# --- constat 8 : une carte qu'on ne peut pas remettre en état ne fait pas tomber l'étape ----------

def _panne_disque(*_a):
    raise OSError("disque plein")


@pytest.mark.parametrize("ou", ["reunion", "journaux"])
def test_une_carte_qui_ne_se_remet_pas_en_etat_dit_les_deux_pannes_et_la_suivante_passe(banc, monkeypatch, ou):
    p = deux_cartes() if ou == "reunion" else None
    if ou == "reunion":
        monkeypatch.setattr(liens_reunion, "reunir", une_fois(AttributeError("pas de verrou"))(liens_reunion.reunir))
        cle, origine = f"réunion {CLE}", "AttributeError: pas de verrou"
    else:  # un brouillon : la panne des journaux reprend la carte, que `_restaurer` ne peut pas rendre
        carte("ubm-1")
        carte("ubm-2", [])
        p = sa_passe_deux()
        from test_sorties_annoncees_revue import JournauxEnPanne
        monkeypatch.setattr(sa, "lj", JournauxEnPanne(TypeError("boum")))
        cle, origine = f"carte {CLE}", "TypeError: boum"
    monkeypatch.setattr(sa, "_restaurer", _panne_disque)
    assert banc.lancer(p) == 0
    assert alertes(banc) == [f"{PREFIXE}{cle} : {origine} ; carte non remise en état (OSError: disque plein)"]
    assert liens_de_la_carte("ubm-2") == [URL_B]  # la carte suivante est traitée
    assert banc.etat()["dernier_jour"] == "2026-11-27"


def sa_passe_deux():
    from test_sorties_annoncees_ecriture import Passe
    return Passe({"ubm-1": [("Deezer", URL_A)], "ubm-2": [("Deezer", URL_B)]})


# --- constat 5 : la sonde et l'étape jugent les interrupteurs sur le même `env` ---------------------

COUPE = {**ENV, "RECO_RATTACHEMENT": "0"}


def test_la_sonde_et_l_etape_lisent_les_interrupteurs_dans_env_quand_le_processus_est_vert(banc):
    publiee()
    p = passe(("Deezer", URL_A))
    assert sonde(banc, env=COUPE) == [("interrupteurs", ["RECO_RATTACHEMENT"])]
    assert banc.lancer(p, env=COUPE) == 0 and p.appels == 0
    assert [m.split(" : ")[1] for m in alertes(banc)] == ["RECO_RATTACHEMENT ne vaut pas 1, la relance ne tourne pas"]


def test_la_sonde_et_l_etape_lisent_les_interrupteurs_dans_env_quand_le_processus_est_coupe(banc, monkeypatch):
    publiee()
    monkeypatch.setenv("RECO_RATTACHEMENT", "0")  # le processus dit coupé, `env` dit vert : `env` l'emporte
    assert [type(x) for x in sonde(banc, env=ENV)] == [dict]  # la carte en fenêtre, pas l'alerte
    p = passe(("Deezer", URL_A))
    assert banc.lancer(p, env=ENV) == 0 and p.appels == 1 and banc.messages == [MESSAGE_A]


# --- constat 6 : les signaux et les erreurs périmés s'effacent -----------------------------------

def test_l_alerte_d_interrupteur_se_redit_quand_il_est_recoupe_apres_avoir_ete_remis(banc):
    p = passe()
    assert banc.lancer(p) == 0  # le jour est traité
    assert banc.lancer(p, env=COUPE) == 0 and len(banc.messages) == 1  # coupé : alerte
    assert sonde(banc) != []  # remis : le signal périmé est du travail, même un jour déjà traité
    assert banc.lancer(p) == 0 and banc.etat()["signaux"] == [] and sonde(banc) == []
    assert banc.lancer(p, env=COUPE) == 0 and len(banc.messages) == 2  # recoupé : deux alertes en tout


def test_l_erreur_d_une_carte_sortie_de_la_fenetre_s_efface_et_celle_d_une_carte_en_fenetre_reste(banc):
    carte("ubm-1")  # sortie le 20/11 : fenêtre fermée au 21/12
    rc.carte("ubm-2", [], types=["album"], releaseDate="2026-12-18", title="Autre")  # J+3 : en fenêtre
    sp.ecrire_etat(banc.chemin_etat, {**sp.etat_vide(), "relancees": [CLE], "ajoutees": {CLE: [URL_A]}, "erreurs": {
        f"carte {CLE}": "boum", f"réunion {CLE}": "x", f"carte {CLE2}": "y", "passe musique": "z"}})
    banc.maintenant = FERMEE
    assert banc.lancer(passe()) == 0
    assert banc.etat()["erreurs"] == {f"carte {CLE2}": "y"}


def test_la_sonde_repond_du_travail_pour_l_erreur_d_une_carte_sortie_de_la_fenetre_puis_rien(banc):
    carte()
    sp.ecrire_etat(banc.chemin_etat, {**sp.etat_vide(), "relancees": [CLE], "ajoutees": {CLE: [URL_A]},
                                      "erreurs": {f"carte {CLE}": "boum"}})
    banc.maintenant = FERMEE
    assert sonde(banc) != []
    assert banc.lancer(passe()) == 0 and banc.etat()["erreurs"] == {} and sonde(banc) == []


# --- constat 7 (F11) : les libellés du message se choisissent par `cle_sure` ------------------------

def lien(url, label, **autres):
    return {"kind": "streaming", "label": label, "url": url, "ethics": "neutral", **autres}


def test_les_libelles_se_choisissent_par_cle_et_non_par_texte():
    doc = {"links": [lien("https://www.deezer.com/fr/album/1", "Deezer"), lien("https://open.spotify.com/album/9", "Spotify"),
                     "pas un lien"]}
    assert sp.libelles(doc, ["https://deezer.com/album/1"], None) == ["Deezer"]


def test_deux_entrees_de_meme_cle_et_de_regions_differentes_donnent_un_libelle_comme_les_nouvelles():
    doc = {"links": [lien("https://www.deezer.com/album/1", "Deezer FR", region="fr"),
                     lien("https://www.deezer.com/album/1", "Deezer BE", region="be")]}
    assert sp.libelles(doc, ["https://www.deezer.com/album/1"], None) == ["Deezer FR"]


def test_f8_le_message_nomme_et_compte_le_lien_meme_quand_les_nouvelles_ont_une_autre_forme(banc, monkeypatch):
    publiee()
    monkeypatch.setattr(sp, "adresses_nouvelles",
                        lambda etat, cle, adresses, contexte=None: ["https://deezer.com/album/1"] if list(adresses) else [])
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert banc.messages == [MESSAGE_A]  # « 1 lien trouvé (Deezer) », pas « 0 liens trouvés () »
