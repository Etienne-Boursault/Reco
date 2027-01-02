"""Tests de la recherche d'une vidéo ou d'une chaîne sur YouTube (T3 de la PR « liens à la source »).

Les réponses de `tests/fixtures/liens/youtube/` sont les vraies réponses de l'API YouTube Data v3, relevées le
2026-12-14 (aucune ne contient de clé) : `search.list` de type vidéo sur « Inoxtag 48H », de type chaîne sur « Paul
Mirabel » (trois chaînes s'appellent exactement ainsi), `channels.list`, et la réponse à une clé invalide. Les cas
inventés (fans, doublons, pannes) sont écrits ici. Aucun appel réseau : une fausse session répond, et la clé n'est
qu'une chaîne de test. Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import copy
import json
import logging

import pytest
import requests

import podcasts_apple as pa
import wikidata_matching as wm
import youtube_videos as yv
from _liens_fakes import YT_CHAINES as CHAINES
from _liens_fakes import YT_GOOGLE_DEV as GOOGLE_DEV
from _liens_fakes import YT_RECHERCHE as RECHERCHE
from _liens_fakes import YT_TITRE_AVION as TITRE_AVION
from _liens_fakes import FausseReponse, FausseSession
from _liens_fakes import fixture_youtube as _fixture
from _liens_fakes import liste_youtube as _liste
from _liens_fakes import panne_youtube as _panne
from _liens_fakes import reponse_youtube as _ok

CLE = "cle-de-test-AIzaSyXXXX"
INOXTAG = "UCL9aTJb0ur4sovxcppAopEw"
AUTRE_ID = "UC" + "a" * 22


class SessionCle(FausseSession):
    """Une fausse session qui garde l'adresse que `requests` enverrait, paramètres compris."""

    def __init__(self, pages=None):
        super().__init__(pages)
        self.adresses: list[str] = []

    def get(self, url, params=None, headers=None, timeout=None):
        self.adresses.append(requests.Request("GET", url, params=params).prepare().url)
        return super().get(url, params=params, headers=headers, timeout=timeout)


def _chercher(pages, titre, createur, type_="video", id_chaine=None, cle=CLE, **plus):
    session = SessionCle(pages)
    return yv.chercher(session, titre, createur, type_, cle=cle, id_chaine=id_chaine, **plus), session


def _video(ident: str, titre: str, chaine: str, id_chaine: str = INOXTAG) -> dict:
    return {"id": {"kind": "youtube#video", "videoId": ident},
            "snippet": {"channelId": id_chaine, "title": titre, "channelTitle": chaine}}


def _chaine(ident: str, nom: str) -> dict:
    return {"id": {"kind": "youtube#channel", "channelId": ident},
            "snippet": {"channelId": ident, "title": nom, "channelTitle": nom}}


def _avion(chaine: str) -> dict:
    """La recherche d'Inoxtag, où la vidéo de l'avion est publiée par `chaine`."""
    reponse = copy.deepcopy(_fixture("recherche_video"))
    for item in reponse["items"]:
        if item["id"]["videoId"] == "2wJuFzwBWkI":
            item["snippet"]["channelTitle"] = chaine
    return reponse


def _liens(res) -> list[str]:
    return [lien.url for lien in res.liens]


# ===== vidéos ===============================================================
def test_inoxtag_48h_est_accepte_titre_decode_sans_parenthese_et_cle_dans_l_en_tete_seulement():
    """Le titre arrive échappé (`D&#39;AVION`) et suivi de « (ft Amine, … ) » : la vraie réponse de l'API."""
    res, session = _chercher({RECHERCHE: _ok(_fixture("recherche_video"))}, TITRE_AVION, "Inoxtag")
    assert res.raison == wm.RAISON_OK and res.preuve == "titre+chaîne" and res.detail == "Inoxtag"
    assert _liens(res) == ["https://www.youtube.com/watch?v=2wJuFzwBWkI"]
    assert res.liens[0].as_link() == {"kind": "streaming", "ethics": "neutral", "label": "YouTube",
                                      "url": "https://www.youtube.com/watch?v=2wJuFzwBWkI"}
    assert session.appels == [{"url": RECHERCHE, "headers": {"X-Goog-Api-Key": CLE}, "params": {
        "part": "snippet", "type": "video", "q": f"{TITRE_AVION} Inoxtag", "maxResults": 10}}]
    assert CLE not in session.adresses[0]


@pytest.mark.parametrize(("titre", "chaine"), [
    ("On a reconstruit les Backroom dans la vraie vie !", "Inoxtag 2.0"),
    ("On a passé 48h en ENFER...", "Mastu"),
    ("INOXTAG 48H pour survivre à un crash d'avion", "Izana"),  # la copie d'un tiers, qui cite Inoxtag dans son titre
])
def test_une_chaine_voisine_ne_passe_pas_pour_inoxtag(titre, chaine):
    res, _ = _chercher({RECHERCHE: _ok(_fixture("recherche_video"))}, titre, "Inoxtag")
    assert res.liens == () and res.raison == yv.RAISON_AUTEUR
    assert chaine in res.detail


@pytest.mark.parametrize("nom", ["Inoxtag Clips", "Best of Inoxtag", "Inoxtags", "Mirabel Fan"])
def test_l_accord_d_une_chaine_est_le_nom_entier_jamais_un_mot(nom):
    """« Inoxtag Clips » contient « Inoxtag » : la similarité et l'accord par mot le laisseraient passer."""
    createur = "Paul Mirabel" if nom == "Mirabel Fan" else "Inoxtag"
    res, _ = _chercher({RECHERCHE: _ok(_avion(nom))}, TITRE_AVION, createur)
    assert res.liens == () and res.raison == yv.RAISON_AUTEUR


@pytest.mark.parametrize(("nom", "createur"), [
    ("Inoxtag Officiel", "Inoxtag"), ("INOXTAG OFFICIAL", "Inoxtag"), ("Inoxtag officielle", "Inoxtag"),
    ("McFly &amp; Carlito", "McFly et Carlito"), ("McFly et Carlito", "McFly & Carlito"),  # « &amp; » : l'API échappe
])
def test_officiel_et_l_esperluette_ne_changent_pas_le_nom_d_une_chaine(nom, createur):
    res, _ = _chercher({RECHERCHE: _ok(_avion(nom))}, TITRE_AVION, createur)
    assert _liens(res) == ["https://www.youtube.com/watch?v=2wJuFzwBWkI"]


@pytest.mark.parametrize("titre_youtube", ["Cube - Inoxtag", "Cube (Clip officiel)", "Cube (Clip officiel) - Inoxtag"])
def test_cube_titre_apres_retrait_de_la_parenthese_et_de_la_chaine(titre_youtube):
    pages = {RECHERCHE: _ok(_liste([_video("abcdefghijk", titre_youtube, "Inoxtag")]))}
    res, _ = _chercher(pages, "Cube", "Inoxtag")
    assert _liens(res) == ["https://www.youtube.com/watch?v=abcdefghijk"]


def test_une_video_dont_le_titre_n_est_pas_celui_de_la_reco_est_refusee():
    """McFly : le titre de la reco décrit la vidéo sans l'égaler."""
    pages = {RECHERCHE: _ok(_liste([_video("abcdefghijk", "McFly et Carlito dans une nouvelle vidéo", "Inoxtag")]))}
    res, _ = _chercher(pages, "McFly", "Inoxtag")
    assert res.liens == () and res.raison == wm.RAISON_NO_ENTITY


def test_sans_createur_la_video_est_refusee_sans_appel():
    """Tribute : la carte est visée, puis refusée sous une raison nommée."""
    res, session = _chercher({}, "Tribute", None)
    assert res.liens == () and res.raison == yv.RAISON_SANS_CREATEUR == pa.RAISON_SANS_CREATEUR
    assert session.appels == []


def test_deux_videos_d_accord_sont_refusees():
    pages = {RECHERCHE: _ok(_liste([_video("aaaaaaaaaaa", "Cube", "Inoxtag"), _video("bbbbbbbbbbb", "Cube", "Inoxtag")]))}
    res, _ = _chercher(pages, "Cube", "Inoxtag")
    assert res.liens == () and res.raison == wm.RAISON_AMBIGUOUS


def _mesure(nom: str) -> dict:
    """Une vraie réponse de l'API relevée à la mesure du 14/12 (M3), réduite aux quelques résultats lus."""
    return _ok(_fixture("recherche_video_mesure_1214")[nom])


def test_pulsions_titre_dans_un_morceau_et_nom_de_l_auteur_dans_l_autre_l_emporte_sur_le_making_of():
    """M3 : « Kyan Khojandi - PULSIONS [SUBS : ENG, …] » (l'autre morceau est l'auteur, le crochet est retiré avant
    la coupe) et « PULSIONS - LE MAKING OF (…) » sont sur la chaîne de Kyan Khojandi, créateur « Kyan Khojandi, Navo »
    (un des deux noms suffit). Le premier seul a un autre morceau qui est l'auteur : il est pris."""
    res, _ = _chercher({RECHERCHE: _mesure("pulsions")}, "Pulsions", "Kyan Khojandi, Navo")
    assert _liens(res) == ["https://www.youtube.com/watch?v=u41ujNodvnM"] and res.detail == "Kyan Khojandi"


def test_that_s_my_people_clip_et_live_au_meme_rang_sont_refuses():
    """M3 : « Suprême NTM - That's My People (Clip officiel) » et « … (Live au Zénith de Paris 1998) », tous deux sur
    NTMVEVO : l'autre morceau « Suprême NTM » n'est pas « NTM », les deux sont au même rang, on ne choisit pas."""
    res, _ = _chercher({RECHERCHE: _mesure("that_s_my_people")}, "That's My People", "NTM")
    assert res.liens == () and res.raison == wm.RAISON_AMBIGUOUS and res.detail == "2 vidéos d'accord"


def test_la_chaine_vevo_de_l_auteur_est_celle_de_l_auteur():
    """« NTMVEVO » est la chaîne de « NTM » : seule, la vidéo du clip est prise ; la chaîne d'un fan « GwaanBad »,
    dont le titre « NTM - That's My People (98) » a aussi le bon morceau, ne l'est pas. Le clip est écrit ici avec
    l'auteur pour autre morceau (rang 1) : le vrai titre, « Suprême NTM - … », est au rang 2, refusé seul."""
    fan = _fixture("recherche_video_mesure_1214")["that_s_my_people"]["items"][2]
    clip = _video("zKFqbyDR6M4", "NTM - That&#39;s My People (Clip officiel)", "NTMVEVO")
    res, _ = _chercher({RECHERCHE: _ok(_liste([clip, fan]))}, "That's My People", "NTM")
    assert _liens(res) == ["https://www.youtube.com/watch?v=zKFqbyDR6M4"] and res.detail == "NTMVEVO"


@pytest.mark.parametrize(("cas", "garde", "titre", "createur"), [
    ("pulsions", 1, "Pulsions", "Kyan Khojandi, Navo"),  # « PULSIONS - LE MAKING OF » seul
    ("that_s_my_people", 0, "That's My People", "NTM"),  # « Suprême NTM - … (Clip officiel) » seul
])
def test_un_titre_seulement_dans_un_morceau_a_cote_d_autre_chose_que_l_auteur_est_refuse_seul(cas, garde, titre,
                                                                                               createur):
    """Revue du tour 2 (14/12) : le rang 2 seul (making-of, bande-annonce, « Suprême NTM ») était pris. Sans titre
    entier ni morceau dont les autres sont l'auteur, aucune vidéo n'est sûre : refus, avec le titre lu."""
    item = _fixture("recherche_video_mesure_1214")[cas]["items"][garde]
    res, _ = _chercher({RECHERCHE: _ok(_liste([item]))}, titre, createur)
    assert res.liens == () and res.raison == wm.RAISON_NO_ENTITY
    assert res.detail == "titre seulement dans un morceau : " + yv.html.unescape(item["snippet"]["title"])


@pytest.mark.parametrize(("chaine", "createur"), [
    ("Simon", "Simon & Garfunkel"), ("Simon", "Simon et Garfunkel"), ("Earth", "Earth, Wind & Fire"),
    ("Navo", "Kyan Khojandi, Navo"),
])
def test_un_morceau_d_un_seul_mot_ou_un_membre_d_un_duo_n_est_pas_l_auteur(chaine, createur):
    """Revue du tour 2 (14/12) : le créateur était coupé sur « , », « & » et « et » ; la chaîne « Simon » passait pour
    « Simon & Garfunkel ». Il n'est plus coupé que sur la virgule, et un morceau d'un seul mot ne suffit pas."""
    res, _ = _chercher({RECHERCHE: _ok(_avion(chaine))}, TITRE_AVION, createur)
    assert res.liens == () and res.raison == yv.RAISON_AUTEUR


@pytest.mark.parametrize(("chaine", "createur"), [
    ("Kyan Khojandi", "Kyan Khojandi, Navo"), ("Simon & Garfunkel", "Simon et Garfunkel"),
    ("Simon and GarfunkelVEVO", "Simon and Garfunkel"), ("Pierre-et-Marie", "Pierre-et-Marie"),
])
def test_le_nom_entier_et_un_morceau_de_deux_mots_restent_l_auteur(chaine, createur):
    res, _ = _chercher({RECHERCHE: _ok(_avion(chaine))}, TITRE_AVION, createur)
    assert _liens(res) == ["https://www.youtube.com/watch?v=2wJuFzwBWkI"]


def test_pensees_futiles_quatre_videos_de_la_serie_sont_refusees():
    """M3 : quatre vidéos de la chaîne de Lou Howard portent le morceau « Pensées Futiles » ; aucune n'est « la »."""
    res, _ = _chercher({RECHERCHE: _mesure("pensees_futiles")}, "Pensées futiles", "Lou Howard")
    assert res.liens == () and res.raison == wm.RAISON_AMBIGUOUS and res.detail == "4 vidéos d'accord"


def test_papyrus_publie_par_snl_n_est_pas_publie_par_le_createur_snl():
    """M3 : « Papyrus - SNL » est sur « Saturday Night Live », nom entier différent de « SNL » (le morceau « SNL » du
    titre ne prouve pas la chaîne)."""
    res, _ = _chercher({RECHERCHE: _mesure("papyrus")}, "Papyrus", "SNL")
    assert res.liens == () and res.raison == yv.RAISON_AUTEUR and "Saturday Night Live" in res.detail


def test_la_meme_video_deux_fois_n_est_pas_ambigue():
    pages = {RECHERCHE: _ok(_liste([_video("aaaaaaaaaaa", "Cube", "Inoxtag")] * 2))}
    res, _ = _chercher(pages, "Cube", "Inoxtag")
    assert _liens(res) == ["https://www.youtube.com/watch?v=aaaaaaaaaaa"]


def test_l_identifiant_de_chaine_connu_accepte_la_chaine_qui_le_porte():
    res, _ = _chercher({RECHERCHE: _ok(_avion("Une autre graphie"))}, TITRE_AVION, "Inoxtag", id_chaine=INOXTAG)
    assert _liens(res) == ["https://www.youtube.com/watch?v=2wJuFzwBWkI"] and res.preuve == "titre+identifiant"


def test_l_identifiant_de_chaine_connu_l_emporte_sur_un_nom_egal():
    """Trois chaînes s'appellent « Paul Mirabel » : celle qui n'a pas l'identifiant de la carte est refusée."""
    res, _ = _chercher({RECHERCHE: _ok(_fixture("recherche_video"))}, TITRE_AVION, "Inoxtag", id_chaine=AUTRE_ID)
    assert res.liens == () and res.raison == wm.RAISON_ID_MISMATCH


def test_aucun_resultat_est_une_absence_pas_une_panne():
    res, _ = _chercher({RECHERCHE: _ok(_liste([]))}, "Introuvable", "Personne")
    assert res.liens == () and res.raison == wm.RAISON_NO_ENTITY


# ===== chaînes ==============================================================
def test_trois_chaines_paul_mirabel_sont_refusees_et_rien_n_est_demande_ensuite():
    """Le nom ne suffit pas : la recherche rend trois chaînes exactement nommées « Paul Mirabel »."""
    res, session = _chercher({RECHERCHE: _ok(_fixture("recherche_chaine"))}, "Paul Mirabel", None, "chaine")
    assert res.liens == () and res.raison == wm.RAISON_AMBIGUOUS
    assert res.detail == "3 chaîne(s) au nom « Paul Mirabel »"  # refusée pour le nombre, pas pour le rang
    assert [a["url"] for a in session.appels] == [RECHERCHE]
    assert session.appels[0]["params"] == {"part": "snippet", "type": "channel", "q": "Paul Mirabel", "maxResults": 10}


@pytest.mark.parametrize(("fixture", "titre"), [
    ("recherche_chaine_chef_otaku", "Chef Otaku"),  # 5e : « LeChefOtaku » est en tête
    ("recherche_chaine_nardwuar", "Nardwuar"),      # 4e : « NardwuarServiette » est en tête
])
def test_un_seul_nom_egal_mais_pas_en_tete_est_refuse_sans_lire_la_chaine(fixture, titre):
    """Mesure du 14/12 (M2) : l'homonyme exact n'est qu'un petit canal, la vraie chaîne s'écrit autrement et passe
    en premier. Réponses réelles de l'API. Un seul nom égal ne suffit plus : il doit aussi arriver en tête."""
    res, session = _chercher({RECHERCHE: _ok(_fixture(fixture))}, titre, None, "chaine")
    assert res.liens == () and res.raison == wm.RAISON_AMBIGUOUS and res.qid is None
    assert "pas en tête" in res.detail
    assert [a["url"] for a in session.appels] == [RECHERCHE]  # aucune lecture de la chaîne homonyme


def test_un_identifiant_connu_demande_la_chaine_sans_chercher():
    res, session = _chercher({CHAINES: _ok(_fixture("chaine_par_id"))}, "Google for Developers", None, "chaine",
                             id_chaine=GOOGLE_DEV)
    assert res.liens[0].as_link() == {"kind": "official", "ethics": "neutral", "label": "YouTube — chaîne",
                                      "url": "https://www.youtube.com/@googledevelopers"}
    assert res.qid == GOOGLE_DEV and res.preuve == "identifiant" and res.detail == "Google for Developers"
    assert session.appels == [{"url": CHAINES, "headers": {"X-Goog-Api-Key": CLE},
                               "params": {"part": "snippet", "id": GOOGLE_DEV}}]


@pytest.mark.parametrize("nom_trouve", ["Google for Developers", "GOOGLE FOR DEVELOPERS Officiel", "Google &amp; Developers"])
def test_une_seule_chaine_au_nom_entier_est_acceptee_puis_sa_poignee_est_lue(nom_trouve):
    titre = "Google & Developers" if "&amp;" in nom_trouve else "Google for Developers"
    pages = {RECHERCHE: _ok(_liste([_chaine(GOOGLE_DEV, nom_trouve), _chaine(AUTRE_ID, "Google for Developers Fans")])),
             CHAINES: _ok(_fixture("chaine_par_id"))}
    res, session = _chercher(pages, titre, None, "chaine")
    assert _liens(res) == ["https://www.youtube.com/@googledevelopers"]
    assert res.qid == GOOGLE_DEV and res.preuve == "nom"
    assert [a["url"] for a in session.appels] == [RECHERCHE, CHAINES]


@pytest.mark.parametrize("nom", ["Mirabel Fan", "Paul Mirabel Fans", "Paul"])
def test_une_chaine_de_fans_ou_un_nom_partiel_n_est_pas_la_chaine(nom):
    res, _ = _chercher({RECHERCHE: _ok(_liste([_chaine(GOOGLE_DEV, nom)]))}, "Paul Mirabel", None, "chaine")
    assert res.liens == () and res.raison == wm.RAISON_NO_ENTITY


def test_sans_poignee_le_lien_est_l_adresse_de_la_chaine():
    fiche = copy.deepcopy(_fixture("chaine_par_id"))
    del fiche["items"][0]["snippet"]["customUrl"]
    res, _ = _chercher({CHAINES: _ok(fiche)}, "Google for Developers", None, "chaine", id_chaine=GOOGLE_DEV)
    assert _liens(res) == [f"https://www.youtube.com/channel/{GOOGLE_DEV}"]


def test_un_identifiant_inconnu_de_youtube_est_une_absence():
    res, _ = _chercher({CHAINES: _ok({"kind": "youtube#channelListResponse", "pageInfo": {"totalResults": 0}})},
                       "Google", None, "chaine", id_chaine=GOOGLE_DEV)
    assert res.liens == () and res.raison == wm.RAISON_NO_ENTITY


@pytest.mark.parametrize("id_chaine", ["pas-un-identifiant", 12, ["UC"]])
def test_un_identifiant_present_mais_illisible_n_est_pas_remplace_par_une_recherche(id_chaine):
    res, session = _chercher({}, "Paul Mirabel", None, "chaine", id_chaine=id_chaine)
    assert res.liens == () and res.raison == wm.RAISON_ID_MISMATCH
    assert session.appels == []


def test_un_autre_type_n_appelle_pas_youtube():
    res, session = _chercher({}, "Titre", "Auteur", "livre")
    assert res.raison == wm.RAISON_TYPE_UNSUPPORTED and session.appels == []


# ===== pannes et clé ========================================================
@pytest.mark.parametrize(("reponse", "texte"), [
    (_panne("quotaExceeded"), "quota épuisé"),
    (_panne("dailyLimitExceeded"), "quota épuisé"),
    (_ok(_fixture("cle_refusee"), 400), "clé refusée"),
    (_panne("keyInvalid"), "clé refusée"),
    (_ok({}, 500), "réponse 500"),
    (FausseReponse(status_code=503), "réponse 503"),
    (_ok({"error": {"code": 429}}, 429), "réponse 429"),  # R2 (14/12) : le 429 nu n'est « quota » que côté Google Books
])
@pytest.mark.parametrize(("type_", "page"), [("video", RECHERCHE), ("chaine", CHAINES)])
def test_une_panne_est_nommee_et_n_est_pas_une_absence(reponse, texte, type_, page):
    id_chaine = GOOGLE_DEV if type_ == "chaine" else None
    res, _ = _chercher({page: reponse}, "Cube", "Inoxtag", type_, id_chaine=id_chaine)
    assert res.liens == () and res.raison == wm.RAISON_HTTP_ERROR and res.detail == texte


def test_une_coupure_reseau_est_une_panne_sans_l_adresse():
    res, _ = _chercher({RECHERCHE: requests.ConnectionError(f"coupé : {RECHERCHE}?q=Cube")}, "Cube", "Inoxtag")
    assert res.raison == wm.RAISON_HTTP_ERROR and res.detail == "coupure réseau"


@pytest.mark.parametrize("corps", [{"items": "oups"}, {"items": None}])
def test_une_reponse_sans_liste_est_illisible(corps):
    res, _ = _chercher({RECHERCHE: _ok(corps)}, "Cube", "Inoxtag")
    assert res.raison == wm.RAISON_UNREADABLE


def test_un_corps_qui_n_est_pas_du_json_est_illisible():
    res, _ = _chercher({RECHERCHE: FausseReponse(texte="<html>")}, "Cube", "Inoxtag")
    assert res.raison == wm.RAISON_UNREADABLE


def test_sans_cle_aucun_appel_et_la_panne_le_dit():
    res, session = _chercher({}, "Cube", "Inoxtag", cle="")
    assert res.raison == wm.RAISON_HTTP_ERROR and res.detail == "clé absente" and session.appels == []


def test_la_cle_n_est_ni_dans_l_adresse_ni_au_journal_ni_dans_la_resolution(caplog):
    """Une adresse se retrouve dans le texte d'une coupure : la clé ne doit jamais y être (en-tête seulement)."""
    caplog.set_level(logging.DEBUG)
    cas = [({RECHERCHE: _ok(_fixture("recherche_video"))}, TITRE_AVION, "Inoxtag", "video"),
           ({RECHERCHE: _ok(_fixture("recherche_chaine")), CHAINES: _ok(_fixture("chaine_par_id"))},
            "Paul Mirabel", None, "chaine"),
           ({RECHERCHE: _panne("quotaExceeded")}, "Cube", "Inoxtag", "video"),
           ({RECHERCHE: _ok(_fixture("cle_refusee"), 400)}, "Cube", "Inoxtag", "video"),
           ({RECHERCHE: requests.ConnectionError("coupé")}, "Cube", "Inoxtag", "video")]
    for pages, titre, createur, type_ in cas:
        res, session = _chercher(pages, titre, createur, type_)
        assert all(a["headers"] == {"X-Goog-Api-Key": CLE} and CLE not in json.dumps(a["params"]) for a in session.appels)
        assert not [u for u in session.adresses if CLE in u or "key=" in u]
        assert CLE not in repr(res)
    assert CLE not in caplog.text


# ===== « LIVE A » (16/12/2026) : la citation dit « live » ====================
CLIP = "Woodkid - Run Boy Run (Official Video)"
MONTREUX = "Woodkid - Run Boy Run (Live at Montreux Jazz Festival)"


def _woodkid(*titres: str) -> dict:
    return {RECHERCHE: _ok(_liste([_video(f"{i:011d}", t, "Woodkid") for i, t in enumerate(titres)]))}


def test_run_boy_run_la_citation_dit_live_la_vraie_cible_est_le_live_et_non_le_clip():
    res, _ = _chercher(_woodkid(CLIP, MONTREUX), "Run Boy Run", "Woodkid", live=True)
    assert _liens(res) == ["https://www.youtube.com/watch?v=00000000001"] and res.raison == wm.RAISON_OK


def test_sans_live_dans_la_citation_le_clip_seul_passe_et_la_requete_n_a_pas_live():
    res, session = _chercher(_woodkid(CLIP), "Run Boy Run", "Woodkid")
    assert _liens(res) == ["https://www.youtube.com/watch?v=00000000000"]
    assert "q=Run+Boy+Run+Woodkid&" in session.adresses[0]
    ambigu, _ = _chercher(_woodkid(CLIP, MONTREUX), "Run Boy Run", "Woodkid")  # inchangé : deux titres d'accord
    assert ambigu.liens == () and ambigu.raison == wm.RAISON_AMBIGUOUS


def test_la_requete_ajoute_live_quand_la_citation_le_dit():
    _, session = _chercher(_woodkid(MONTREUX), "Run Boy Run", "Woodkid", live=True)
    assert "q=Run+Boy+Run+Woodkid+live&" in session.adresses[0]


def test_la_citation_dit_live_mais_aucun_titre_ne_le_dit_la_carte_reste_sans_lien():
    res, _ = _chercher(_woodkid(CLIP), "Run Boy Run", "Woodkid", live=True)
    assert res.liens == () and res.raison == wm.RAISON_NO_ENTITY
    assert res.detail == "la citation dit « live » : aucun titre de vidéo ne dit « live » ni « en concert »"


@pytest.mark.parametrize(("titre_youtube", "passe"), [
    (MONTREUX, True), ("Woodkid - Run Boy Run (LIVE)", True), ("Woodkid - Run Boy Run [live]", True),
    # Revue du 16/12 : la forme à tiret, la plus courante, et « en concert » dans le titre, comme dans la citation.
    ("Woodkid - Run Boy Run - Live at Montreux Jazz Festival 2013", True), ("Woodkid - Run Boy Run (en concert à Paris)", True),
    ("Woodkid - Run Boy Run (Olive Garden)", False), ("Woodkid - Run Boy Run (Lively Remix)", False),
    ("Woodkid - Run Boy Run (Delive)", False), ("Woodkid - Run Boy Run (Lived)", False)])
def test_live_est_exige_en_mot_entier_dans_le_titre_de_la_video(titre_youtube, passe):
    res, _ = _chercher(_woodkid(titre_youtube), "Run Boy Run", "Woodkid", live=True)
    assert bool(res.liens) is passe


def test_un_morceau_live_ne_vaut_nom_de_l_auteur_qu_en_mode_live():
    """Revue du 16/12 : sans la citation « live », « … - Live at Montreux » garde le rang 2, refusé seul (inchangé)."""
    res, _ = _chercher(_woodkid("Woodkid - Run Boy Run - Live at Montreux Jazz Festival 2013"), "Run Boy Run", "Woodkid")
    assert res.liens == () and res.raison == wm.RAISON_NO_ENTITY


def test_le_titre_de_l_oeuvre_ne_dit_pas_le_direct_a_lui_seul():
    """Revue du 16/12 : « Live Forever » d'Oasis ; ni la citation qui le nomme, ni le clip qui le porte ne disent un direct."""
    assert yv.dit_live("Écoutez Live Forever, c'est mon titre préféré", "Live Forever") is False
    assert yv.dit_live("Live Forever, le live à Knebworth", "Live Forever") is True
    oasis = {RECHERCHE: _ok(_liste([_video("00000000000", "Oasis - Live Forever (Official Video)", "Oasis"),
                                     _video("00000000001", "Oasis - Live Forever (Live at Knebworth 1996)", "Oasis")]))}
    res, _ = _chercher(oasis, "Live Forever", "Oasis", live=True)
    assert _liens(res) == ["https://www.youtube.com/watch?v=00000000001"]


@pytest.mark.parametrize(("citation", "dit"), [
    ("Le live à Montreux, par exemple, qu'on peut trouver d'ailleurs sur YouTube", True), ("LIVE", True),
    ("Un Live incroyable", True), ("il joue en concert à Paris", True), ("EN  CONCERT", True), ("en concért", True),
    ("un livre", False), ("il délivre", False), ("une olive", False), ("lived", False), ("un concert", False),
    ("en concerto", False), ("", False), (None, False)])
def test_la_citation_dit_live_en_mots_entiers_sans_accent_ni_casse(citation, dit):
    assert yv.dit_live(citation) is dit
