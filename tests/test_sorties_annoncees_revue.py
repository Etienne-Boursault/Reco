"""Tests de `tools/sorties_annoncees.py` ajoutés par la revue de R4b (tour 1, 8/12/2026).

Cas limites de la table du § 5.1 du plan des reprises R4 à R6 (F10) : la sonde `a-sorties` qui répond
aussi pour ⏳, une annonce en attente, une carte illisible et l'alerte S1b ; une réunion qui ne réunit
pas la fiche (`a_corriger`, `a_trancher`, `deja_publiees`) comme S14 ; une adresse déjà écrite puis
retirée qui n'emporte plus la recherche qu'elle remplaçait ; une exception inattendue qui remet la
carte en état et laisse passer les autres ; le corpus de la recherche ; une adresse comparée par
clé (F11). Corpus, passes et horloge sont ceux de `test_sorties_annoncees_ecriture.py`.
"""
from __future__ import annotations

from datetime import UTC, datetime

import pytest

import _reunion_corpus as rc
import common
import liens_brouillon as lb
import liens_journaux as lj
import liens_reunion
import sorties_annoncees as sa
import sorties_plan as sp
from _reunion_corpus import SOURCE, L
from test_sorties_annoncees_ecriture import (  # noqa: F401  (`poste` est une fixture, jouée d'office)
    CLE,
    CLE2,
    ENV,
    MESSAGE_A,
    SPOTIFY,
    SPOTIFY_SI,
    URL_A,
    URL_B,
    Banc,
    Passe,
    carte,
    casse,
    chemin,
    liens_de_la_carte,
    passe,
    poste,
    publiee,
    urls_de_la_fiche,
)

FERMEE = datetime(2026, 12, 21, 8, 0, tzinfo=UTC)  # J+31 de la sortie du 20/11 : la fenêtre est fermée
RECHERCHE_SPOTIFY = "https://open.spotify.com/search/Rebelle"


@pytest.fixture
def banc(tmp_path):
    return Banc(tmp_path)


def sonde(banc, **kw):
    reglages = {"env": ENV, "maintenant": lambda: banc.maintenant, "chemin_etat": banc.chemin_etat}
    reglages.update(kw)
    return sa.sonde(SOURCE, {}, **reglages)


# --- la sonde répond aussi pour ce qui n'est pas une carte en fenêtre (constat 1) --------------

def test_la_sonde_repond_du_travail_pour_le_sablier_d_une_carte_dont_la_fenetre_vient_de_fermer(banc):
    carte()
    banc.lancer(passe())  # J+7 : relancée, rien trouvé
    banc.maintenant = FERMEE
    assert len(sonde(banc)) == 1  # plus aucune carte en fenêtre, mais le ⏳ promis n'est pas parti
    assert banc.lancer(passe()) == 0 and [m[:1] for m in banc.messages] == ["⏳"]
    assert sonde(banc) == []
    banc.demain()
    assert sonde(banc) == [] and banc.lancer(passe()) == 0 and len(banc.messages) == 1


def test_la_sonde_repond_du_travail_pour_une_annonce_que_matrix_a_refusee_le_dernier_jour(banc):
    publiee()
    banc.lancer(passe(("Deezer", URL_A)), notify=casse)
    assert banc.etat()["annonces"] == {CLE: MESSAGE_A}
    banc.maintenant = FERMEE
    assert len(sonde(banc)) == 1  # rien en fenêtre, une annonce attend
    assert banc.lancer(passe()) == 0 and banc.messages == [MESSAGE_A]
    assert sonde(banc) == []


def test_la_sonde_repond_du_travail_pour_une_carte_illisible_pas_encore_signalee(banc):
    chemin("ubm-3").parent.mkdir(parents=True, exist_ok=True)
    chemin("ubm-3").write_text('{"releaseDate": "2026-11-20", pas du json', encoding="utf-8")
    assert len(sonde(banc)) == 1
    assert banc.lancer(passe()) == 0 and len(banc.messages) == 1
    banc.demain()
    assert sonde(banc) == []  # signalée : la sonde ne réveille plus la chaîne pour elle
    assert banc.lancer(passe()) == 0 and len(banc.messages) == 1


def test_la_sonde_repond_rien_quand_il_n_y_a_vraiment_rien(banc):
    carte()
    banc.lancer(passe(("Deezer", URL_A)))  # un lien écrit, annonce partie
    banc.maintenant = FERMEE
    assert sonde(banc) == []  # pas de ⏳ (un lien a été écrit), pas d'annonce, pas d'illisible


# --- S1b : l'interrupteur coupé donne son alerte, une seule fois (constat 2) -------------------

@pytest.mark.parametrize("valeur", ["0", ""])
def test_s1b_la_sonde_repond_du_travail_tant_que_l_alerte_n_est_pas_partie_puis_rien(banc, valeur):
    coupe = {**ENV, "RECO_RATTACHEMENT": valeur}
    p = passe(("Deezer", URL_A))
    assert sonde(banc, env=coupe) != []  # avant l'alerte : du travail
    assert banc.lancer(p, notify=casse, env=coupe) == 0 and sonde(banc, env=coupe) != []  # Matrix a refusé : toujours du travail
    assert banc.lancer(p, env=coupe) == 0
    assert banc.messages == [("⚠️ Relance des sorties annoncées, interrupteurs : RECO_RATTACHEMENT ne vaut pas 1, "
                              "la relance ne tourne pas")]
    assert sonde(banc, env=coupe) == []  # après l'alerte : rien
    banc.demain()
    assert banc.lancer(p, env=coupe) == 0 and len(banc.messages) == 1 and p.appels == 0  # une seule fois, rien cherché


# --- S14 : une réunion qui ne réunit pas la fiche (constat 3) -----------------------------------

NON_REUNIES = {
    "a_corriger": ([("f1", "fiche refusée")], "f1 : fiche refusée"),
    "a_trancher": ([("f1", "décision attendue")], "f1 : décision attendue"),
    "deja_publiees": (["f1"], "f1 : déjà publiée"),
}


@pytest.mark.parametrize("champ", NON_REUNIES)
def test_s14_une_fiche_non_reunie_rend_la_carte_et_ne_note_rien_puis_la_relance_reprend(banc, monkeypatch, champ):
    publiee(links=[L(RECHERCHE_SPOTIFY, "Spotify")])
    avant = chemin().read_bytes()
    valeur, texte = NON_REUNIES[champ]
    vrai = liens_reunion.reunir
    monkeypatch.setattr(liens_reunion, "reunir", lambda *a, **k: liens_reunion.Reunion(**{champ: valeur}))
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert chemin().read_bytes() == avant and urls_de_la_fiche() == []
    etat = banc.etat()
    assert etat["ajoutees"] == {} and etat["annonces"] == {} and etat["identifiants"] == {}
    assert banc.messages == [f"⚠️ Relance des sorties annoncées, réunion {CLE} : {texte}"]  # pas de 🗓️
    monkeypatch.setattr(liens_reunion, "reunir", vrai)
    banc.demain()  # retentée le lendemain
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert banc.messages[1:] == [MESSAGE_A] and banc.etat()["erreurs"] == {}
    assert URL_A in liens_de_la_carte() and urls_de_la_fiche() == [RECHERCHE_SPOTIFY, URL_A]


def test_s14_une_fiche_non_reunie_garde_les_identifiants_ecrits_en_premier_sur_la_fiche_et_la_carte(banc, monkeypatch):
    publiee()
    monkeypatch.setattr(liens_reunion, "reunir",
                        lambda *a, **k: liens_reunion.Reunion(a_corriger=[("f1", "fiche refusée")]))
    assert banc.lancer(passe(("Deezer", URL_A), externes={"deezer": URL_A})) == 0
    assert liens_de_la_carte() == [] and rc.lire(chemin())["externalIds"] == {"deezer": URL_A}  # écriture 1 gardée
    assert rc.lire(common.ITEMS_DIR / SOURCE / "f1.json")["externalIds"] == {"deezer": URL_A}
    assert banc.etat()["identifiants"] == {}


# --- une adresse déjà écrite puis retirée n'emporte pas la recherche qu'elle remplaçait (constat 4) --

def test_une_adresse_refusee_par_c4_laisse_la_recherche_et_les_journaux_sans_retrait_ni_adresse(banc):
    publiee(links=[L(RECHERCHE_SPOTIFY, "Spotify")])
    sp.ecrire_etat(banc.chemin_etat, {**sp.etat_vide(), "ajoutees": {CLE: [SPOTIFY_SI]}, "relancees": [CLE],
                                      "liens_au_depart": {CLE: [RECHERCHE_SPOTIFY]}})
    assert banc.lancer(passe(("Spotify", SPOTIFY), ("Deezer", URL_A))) == 0
    assert liens_de_la_carte() == [RECHERCHE_SPOTIFY, URL_A]  # la recherche reste : son remplaçant est refusé
    assert lj.lire(lj.RETRAITS)[0] == []
    assert lj.lire(lj.ADRESSES)[0] == []  # un lien ajouté tel quel n'a pas d'événement d'adresse
    assert banc.etat()["ajoutees"] == {CLE: [SPOTIFY_SI, URL_A]}


# --- une exception inattendue : la carte revient, la panne se dit, les autres passent (constat 5) --

def deux_cartes():
    publiee("ubm-1", item="f1")
    publiee("ubm-2", item="f2")
    return Passe({"ubm-1": [("Deezer", URL_A)], "ubm-2": [("Deezer", URL_B)]})


def une_fois(exc):
    """Un double qui lève `exc` au premier appel seulement, puis rend ce que fait le vrai."""
    appels = []

    def piege(vrai):
        def appel(*a, **k):
            appels.append(1)
            if len(appels) == 1:
                raise exc
            return vrai(*a, **k)
        return appel
    return piege


class JournauxEnPanne:
    """`sorties_annoncees.lj` dont `ajouter_retraits` lève une fois (la réunion garde le vrai module : elle a son
    propre `except`, et c'est l'écriture 4 de `_ecrire` qu'on vise)."""

    def __init__(self, exc):
        self.exc, self.leve = exc, False

    def ajouter_retraits(self, *a, **k):
        if not self.leve:
            self.leve = True
            raise self.exc
        return lj.ajouter_retraits(*a, **k)

    def __getattr__(self, nom):
        return getattr(lj, nom)


def etat_ecrit_en_panne(exc):
    """`sp.ecrire_etat` qui lève une fois, à l'écriture 5 de `ubm-1` (celle qui porte son annonce 🗓️)."""
    vrai, faits = sp.ecrire_etat, []

    def appel(chemin_etat, etat):
        if CLE in etat["annonces"] and not faits:
            faits.append(1)
            raise exc
        return vrai(chemin_etat, etat)
    return appel


@pytest.mark.parametrize("ou", ["journaux", "etat", "message"])
def test_une_exception_apres_la_reunion_laisse_la_carte_comme_la_fiche_dit_la_panne_et_ne_retente_rien(banc, monkeypatch, ou):
    """R4b, revue, dernier tour, constat 1 : la fiche a reçu les liens par `reunir` ; la carte ne les perd pas."""
    exc = {"journaux": TypeError("boum"), "etat": OSError("disque"), "message": KeyError("title")}[ou]
    p = deux_cartes()
    rc.ecrire(chemin("ubm-2"), {**rc.lire(chemin("ubm-2")), "title": "Autre", "episodeGuid": "yt-2"})  # une autre œuvre :
    # sinon la carte du lendemain recevrait le lien de sa voisine, que le corpus de la recherche lui donne
    if ou == "journaux":  # écriture 4 de `_ecrire`
        monkeypatch.setattr(sa, "lj", JournauxEnPanne(exc))
    elif ou == "etat":  # écriture 5, l'état, après la carte, la réunion et les journaux
        monkeypatch.setattr(sp, "ecrire_etat", etat_ecrit_en_panne(exc))
    else:  # le texte du message, avant l'état
        monkeypatch.setattr(sp, "message_trouvaille", une_fois(exc)(sp.message_trouvaille))
    assert banc.lancer(p) == 0  # ni plantage de l'étape, ni dernier_jour perdu
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]  # la carte reste comme la fiche
    assert liens_de_la_carte("ubm-2") == [URL_B] and urls_de_la_fiche("f2") == [URL_B]
    etat = banc.etat()
    assert etat["ajoutees"] == {CLE2: [URL_B]} and etat["dernier_jour"] == "2026-11-27"
    assert [m for m in banc.messages if m.startswith("⚠️")] == [
        f"⚠️ Relance des sorties annoncées, carte {CLE} : {type(exc).__name__}: {exc}"]  # dite avec son motif
    assert [m.split("\n")[1] for m in banc.messages if m.startswith("🗓️")] == [f"Carte : {CLE2}"]
    avant, n = banc.fichiers(), len(banc.messages)
    banc.demain()  # le lien est sur la carte : la fusion ne le voit plus comme nouveau, rien n'est retenté
    assert banc.lancer(p) == 0
    assert banc.fichiers() == avant and len(banc.messages) == n
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]


def test_une_exception_apres_l_ecriture_d_un_brouillon_remet_la_carte_en_etat_et_la_relance_reprend(banc, monkeypatch):
    """Sans fiche, rien ne garde le lien que la carte : elle revient, et le lendemain le lien arrive et s'annonce."""
    carte()
    avant = chemin().read_bytes()
    monkeypatch.setattr(sa, "lj", JournauxEnPanne(TypeError("boum")))
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert chemin().read_bytes() == avant and banc.etat()["ajoutees"] == {}
    assert len(banc.messages) == 1 and "carte" in banc.messages[0]
    banc.demain()
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert liens_de_la_carte() == [URL_A] and banc.messages[1:] == [MESSAGE_A]


def test_une_exception_de_reunir_remet_la_carte_en_etat_et_la_carte_suivante_est_traitee(banc, monkeypatch):
    p = deux_cartes()
    avant = chemin().read_bytes()
    monkeypatch.setattr(liens_reunion, "reunir", une_fois(AttributeError("pas de verrou"))(liens_reunion.reunir))
    assert banc.lancer(p) == 0
    assert chemin().read_bytes() == avant and liens_de_la_carte("ubm-2") == [URL_B]
    assert [m for m in banc.messages if m.startswith("⚠️")] == [
        f"⚠️ Relance des sorties annoncées, réunion {CLE} : AttributeError: pas de verrou"]


def test_un_lien_qui_n_est_pas_un_objet_est_refuse_sans_rien_ecrire_et_sans_planter(banc):
    publiee(links=["pas un lien"])
    avant = chemin().read_bytes()
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert chemin().read_bytes() == avant and banc.etat()["ajoutees"] == {}
    assert len(banc.messages) == 1 and banc.messages[0].startswith(
        f"⚠️ Relance des sorties annoncées, carte {CLE} : ValueError: lien refusé par le schéma, pas un objet")


# --- le corpus de la recherche (constat 6) -----------------------------------------------------

def test_une_autre_carte_de_la_meme_oeuvre_qui_porte_deja_le_lien_le_donne_sans_recherche(banc):
    publiee()
    rc.carte("ubm-2", [L(URL_A)], types=["album"], title="(Re)belle")  # validée, sans date : pas relancée
    p = passe()  # la recherche ne trouve rien
    assert banc.lancer(p) == 0 and p.appels == 1
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]
    assert banc.messages == [MESSAGE_A]


# --- F11 : une adresse se compare par sa clé (constat 8) ---------------------------------------

@pytest.mark.parametrize(("sur_la_carte", "dans_la_fusion"), [(SPOTIFY_SI, SPOTIFY), (SPOTIFY, SPOTIFY_SI)])
def test_f11_une_adresse_qui_ne_change_que_par_ce_que_cle_sure_neutralise_n_est_pas_nouvelle(
        banc, monkeypatch, sur_la_carte, dans_la_fusion):
    publiee(links=[L(sur_la_carte, "Spotify")])
    lecture = lb._relire(chemin())
    resultat = lb.Resultat({**lecture.doc, "links": [L(dans_la_fusion, "Spotify")]}, [], [], lb.Bilan(), 0)
    monkeypatch.setattr(lb, "fusionner_selon_regles", lambda *a, **k: resultat)
    assert sa._fusion(SOURCE, CLE, chemin(), lecture.doc, lecture.doc, lecture, sp.etat_vide()) is None
