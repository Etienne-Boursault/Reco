"""Tests de Qobuz par MusicBrainz (T1 de la PR 6 des liens, plan v4, 16/12/2026).

Aucun réseau : `responses` coupe toute requête non prévue (elle devient une
panne), et l'horloge et l'attente du client sont injectées (F15). Les réponses
sont des fixtures écrites à la main d'après le format JSON de `/ws/2/`, lues en
octets (F13) ; les attendus sont en dur.

Voisin non étendu : `test_matching.py::test_verdict_two_releases_of_one_work_keep_the_first`
couvre `departager=True` ; le cas `departager=False` est ici, dans le scénario
des deux « Weezer » (le périmètre de T1 limite les tests à ce fichier).
"""
from __future__ import annotations

from unittest.mock import MagicMock

import pytest
import responses

import music_links_matching as m
import music_links_qobuz as mq
import qobuz_musicbrainz as qm
from _musicbrainz_fakes import ALBUM, _json, _nouveau, _octets, _page, _release, _requetes, _servir

GB_EN = "https://www.qobuz.com/gb-en/album/civilisation-orelsan/0060075472911"
MBID_ARTISTE = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001"


def _album(mb, groupes, editions, **kw):
    _servir(mb, "/release-group", groupes, **kw)
    _servir(mb, "/release", editions, **kw)


# ===== chemin_qobuz : la seule règle de forme ================================
@pytest.mark.parametrize(("url", "attendu"), [
    ("https://www.qobuz.com/fr-fr/album/civilisation/0060075472911", ("album", "fr-fr", "0060075472911")),
    ("https://www.qobuz.com/gb-en/album/civilisation/z8cbk6g7tz8ra", ("album", "gb-en", "z8cbk6g7tz8ra")),
    ("https://www.qobuz.com/album/civilisation/0060075472911", ("album", "", "0060075472911")),
    ("https://www.qobuz.com/us-en/interpreter/orelsan/1234567", ("artist", "us-en", "1234567")),
    ("https://www.qobuz.com/interpreter/orelsan/1234567", ("artist", "", "1234567")),
    ("https://WWW.qobuz.com/be-fr/album/x/1", ("album", "be-fr", "1")),
])
def test_chemin_qobuz_accepte_toutes_les_regions_et_leur_absence(url, attendu):
    assert mq.chemin_qobuz(url) == attendu


@pytest.mark.parametrize("url", [
    "http://www.qobuz.com/fr-fr/album/x/1",
    "https://open.qobuz.com/album/1",
    "https://play.qobuz.com/album/1",
    "https://qobuz.com/fr-fr/album/x/1",
    "https://www.qobuz.com.exemple.fr/fr-fr/album/x/1",
    "https://www.qobuz.com:443/fr-fr/album/x/1",
    "https://compte@www.qobuz.com/fr-fr/album/x/1",
    "https://www.qobuz.com/fr-fr/album/x/1/",
    "https://www.qobuz.com/fr-fr/album/x/1/queue",
    "https://www.qobuz.com/fr-fr/album/x/1?q=1",
    "https://www.qobuz.com/fr-fr/album/x/1?",
    "https://www.qobuz.com/fr-fr/album/x/1#a",
    "https://www.qobuz.com/fr-fr/album/x/1#",
    "https://www.qobuz.com/fr-fr/album/x/1\n",
    "https://www.qobuz.com/fr-fr/album/x/1 ",
    "https://www.qobuz.com/fr-fr/album/x",
    "https://www.qobuz.com/fr/album/x/1",
    "https://www.qobuz.com/fr-fr/interpreter/orelsan/abc",
    "https://www.qobuz.com/fr-fr/search?q=orelsan",
    "https://[x/fr-fr/album/x/1",
    "",
    None,
    42,
])
def test_chemin_qobuz_refuse_toute_autre_forme(url):
    assert mq.chemin_qobuz(url) is None


# ===== l'album : groupe, édition au titre exact, adresse telle quelle ========
@pytest.mark.parametrize("inverse", [False, True])
def test_civilisation_pose_l_adresse_gb_en_du_titre_exact_telle_quelle(mb, client, monkeypatch, inverse):
    journal = MagicMock()
    monkeypatch.setattr(qm, "log", journal)
    editions = _json("civilisation-editions.json")
    if inverse:
        editions["releases"].reverse()
    _album(mb, _octets("civilisation-groupes.json"), editions)
    assert qm.chercher(client, ALBUM, "album") == qm.Lecture(GB_EN, "linked", "")
    assert client.pannes == 0
    assert ("  MusicBrainz : %d adresse(s) Qobuz de forme refusée", 3) in [
        c.args for c in journal.info.call_args_list]


def test_les_requetes_de_l_album(mb, client):
    _album(mb, _octets("civilisation-groupes.json"), _octets("civilisation-editions.json"))
    qm.chercher(client, {**ALBUM, "creator": "Orelsan feat. Yoa"}, "album")
    assert _requetes(mb) == [
        ("/ws/2/release-group", {"query": 'releasegroup:"Civilisation" AND artist:"Orelsan"',
                                 "limit": "10", "fmt": "json"}),
        ("/ws/2/release", {"release-group": "11111111-1111-4111-8111-000000000001", "inc": "url-rels",
                           "limit": "100", "offset": "0", "fmt": "json"})]
    assert mb.calls[0].request.headers["User-Agent"] == "reco-liens-musique/1.0 (+https://unebonnere.co)"


def test_guillemets_et_operateurs_lucene_sont_echappes(mb, client):
    _servir(mb, "/release-group", {"release-groups": []})
    qm.chercher(client, {"title": 'Dis "oui" (live)', "creator": "A-B"}, "album")
    assert _requetes(mb)[0][1]["query"] == 'releasegroup:"Dis \\"oui\\" \\(live\\)" AND artist:"A\\-B"'


@pytest.mark.parametrize("reco", [
    {"title": "", "creator": "Orelsan"}, {"title": "  ", "creator": "Orelsan"}, {"creator": "Orelsan"},
    {"title": "Civilisation", "creator": ""}, {"title": "Civilisation"}])
def test_sans_titre_ou_sans_createur_aucune_requete_ne_part(mb, client, reco):
    client.pannes = 2
    lecture = qm.chercher(client, reco, "album")
    assert (lecture.url, lecture.reason) in [
        (None, m.REASON_NO_MATCH), (None, m.REASON_NO_CREATOR)]
    assert len(mb.calls) == 0
    assert client.pannes == 2


def test_mesdames_dont_seule_la_deluxe_a_qobuz_ne_recoit_rien(mb, client):
    _album(mb, _octets("mesdames-groupes.json"), _octets("mesdames-editions.json"))
    lecture = qm.chercher(client, {"title": "Mesdames", "creator": "Hoshi"}, "album")
    assert lecture == qm.Lecture(None, "no-match", "autre édition seule")


def test_un_groupe_sans_adresse_qobuz_ne_recoit_rien(mb, client):
    _album(mb, _octets("civilisation-groupes.json"), _octets("sans-qobuz-editions.json"))
    assert qm.chercher(client, ALBUM, "album") == qm.Lecture(None, "no-match", "aucun lien Qobuz")


@pytest.mark.parametrize("url", [
    "http://www.qobuz.com/fr-fr/album/x/1", "https://open.qobuz.com/album/1", "https://play.qobuz.com/album/1",
    "https://www.qobuz.com/fr-fr/album/x/1/queue", "https://www.qobuz.com/fr-fr/album/x/1?q=1",
    "https://www.qobuz.com/fr-fr/interpreter/orelsan/1"])
def test_une_adresse_de_forme_refusee_n_est_jamais_posee(mb, client, url):
    _album(mb, _octets("civilisation-groupes.json"), _page([_release(1, url=url)]))
    assert qm.chercher(client, ALBUM, "album") == qm.Lecture(None, "no-match", "aucun lien Qobuz")


@pytest.mark.parametrize(("type_", "pose"), [("Album", True), ("EP", True), ("Single", False),
                                             ("Broadcast", False)])
def test_seuls_les_groupes_album_et_ep_passent(mb, client, type_, pose):
    groupes = _json("civilisation-groupes.json")
    groupes["release-groups"] = [{**groupes["release-groups"][0], "primary-type": type_}]
    _album(mb, groupes, _octets("civilisation-editions.json"))
    assert (qm.chercher(client, ALBUM, "album").url == GB_EN) is pose


# ===== le choix entre deux éditions au titre exact ===========================
@pytest.mark.parametrize(("releases", "attendu"), [
    pytest.param([_release(5, statut="Promotion", pays="FR", date="2019"), _release(9, pays="XW", date="2021")],
                 ("9", "fr-fr"), id="official-avant-le-reste"),
    pytest.param([_release(1, pays="XW", date="2020"), _release(2, pays="FR", date="2021")],
                 ("2", "fr-fr"), id="fr-avant-xw"),
    pytest.param([_release(1, pays="US", date="2020"), _release(2, pays="XE", date="2021")],
                 ("2", "fr-fr"), id="xe-avant-les-autres"),
    pytest.param([_release(1, pays="US", date="2020"), _release(2, pays="XW", date="2021")],
                 ("2", "fr-fr"), id="xw-avant-les-autres"),
    pytest.param([_release(1, date="2022"), _release(2, date="2020")], ("2", "fr-fr"), id="la-plus-ancienne"),
    pytest.param([_release(1, date=""), _release(2, date="2021")], ("2", "fr-fr"), id="date-absente-en-dernier"),
    pytest.param([_release(7, locale="de-de"), _release(7, locale="fr-fr")], ("7", "fr-fr"),
                 id="fr-fr-a-identifiant-egal"),
    pytest.param([_release(7, locale="gb-en"), _release(7, locale="")], ("7", ""),
                 id="sans-fr-fr-l-ordre-des-adresses"),
    pytest.param([_release(12), _release(9)], ("9", "fr-fr"), id="le-plus-petit-identifiant"),
])
@pytest.mark.parametrize("inverse", [False, True])
def test_classement_des_editions_au_titre_exact(mb, client, releases, attendu, inverse):
    _album(mb, _octets("civilisation-groupes.json"), _page(releases[::-1] if inverse else releases))
    choix = mq.chemin_qobuz(qm.chercher(client, ALBUM, "album").url)
    assert (choix.ident, choix.locale) == attendu


@pytest.mark.parametrize(("total", "illisible"), [(1, False), ("abc", True), ([1], True), (float("inf"), True)])
def test_la_lecture_des_editions_s_arrete_au_nombre_annonce(mb, client, monkeypatch, total, illisible):
    """Un nombre annoncé illisible (texte, liste, `Infinity`) ne lève pas : une page lue, et le journal le dit (F4)."""
    journal = MagicMock()
    monkeypatch.setattr(qm, "log", journal)
    _album(mb, _octets("civilisation-groupes.json"), _page([_release(3)], total))
    assert qm.chercher(client, ALBUM, "album").reason == "linked"
    assert len(mb.calls) == 2
    assert [c.args[0] for c in journal.error.call_args_list] == (
        ["  MusicBrainz : nombre d'éditions illisible (%r), une seule page lue"] if illisible else [])


# ===== deux groupes, l'option `departager` ===================================
def test_deux_groupes_weezer_sont_ambigus_sans_lire_d_edition(mb, client):
    _servir(mb, "/release-group", _octets("weezer-groupes.json"))
    lecture = qm.chercher(client, {"title": "Weezer", "creator": "Weezer"}, "album")
    assert (lecture.url, lecture.reason) == (None, "ambiguous")
    assert lecture.detail.startswith("2 candidats distincts")
    assert len(mb.calls) == 1


def test_departager_est_vrai_par_defaut_et_faux_pour_musicbrainz():
    reco = {"title": "Weezer", "creator": "Weezer"}
    a, b = (m.Candidate("musicbrainz", "album", f"https://x/{i}", "Weezer", "Weezer", ident=str(i),
                        release=f"199{i}") for i in (1, 2))
    assert m.verdict(reco, [b, a], want_artist_page=False) == (a, "linked", "")
    assert m.verdict(reco, [b, a], want_artist_page=False, departager=False)[:2] == (None, "ambiguous")


# ===== le rejet de l'éditeur (R-10) ==========================================
@pytest.mark.parametrize("refusee", [
    GB_EN, "https://www.qobuz.com/fr-fr/album/civilisation-ultime-orelsan/0060075480022"])
def test_une_adresse_deja_refusee_du_groupe_interdit_toute_pose(mb, client, refusee):
    _album(mb, _octets("civilisation-groupes.json"), _octets("civilisation-editions.json"))
    lecture = qm.chercher(client, {**ALBUM, "linksRejected": [refusee]}, "album")
    assert (lecture.url, lecture.reason) == (None, "qobuz-rejete")


def test_un_rejet_d_un_autre_album_ne_bloque_pas(mb, client):
    _album(mb, _octets("civilisation-groupes.json"), _octets("civilisation-editions.json"))
    reco = {**ALBUM, "linksRejected": ["https://www.qobuz.com/fr-fr/album/autre/0000000000001"]}
    assert qm.chercher(client, reco, "album").url == GB_EN


# ===== les artistes ==========================================================
def test_artiste_orelsan_prefere_fr_fr_pour_un_meme_identifiant(mb, client):
    _servir(mb, "/artist", _octets("artiste-orelsan.json"))
    _servir(mb, f"/artist/{MBID_ARTISTE}", _octets("artiste-orelsan-fiche.json"))
    lecture = qm.chercher(client, {"title": "Orelsan", "types": ["artiste"]}, "artist")
    assert lecture == qm.Lecture("https://www.qobuz.com/fr-fr/interpreter/orelsan/1234567", "linked", "")
    assert _requetes(mb) == [
        ("/ws/2/artist", {"query": 'artist:"Orelsan"', "limit": "10", "fmt": "json"}),
        (f"/ws/2/artist/{MBID_ARTISTE}", {"inc": "url-rels", "fmt": "json"})]


@pytest.mark.parametrize("fichier", ["artistes-solann.json", "artistes-barbara.json"])
def test_deux_artistes_retenus_sont_ambigus_sans_lire_de_fiche(mb, client, fichier):
    _servir(mb, "/artist", _octets(fichier))
    titre = "Solann" if "solann" in fichier else "Barbara"
    lecture = qm.chercher(client, {"title": titre, "types": ["artiste"]}, "artist")
    assert (lecture.url, lecture.reason) == (None, "ambiguous")
    assert len(mb.calls) == 1


def _fiche(*adresses):
    return {"id": MBID_ARTISTE, "relations": [
        {"type": "streaming", "target-type": "url", "url": {"resource": a}} for a in adresses]}


def test_deux_identifiants_qobuz_pour_un_artiste_sont_ambigus(mb, client):
    _servir(mb, "/artist", _octets("artiste-orelsan.json"))
    _servir(mb, f"/artist/{MBID_ARTISTE}", _fiche("https://www.qobuz.com/fr-fr/interpreter/o/1",
                                                  "https://www.qobuz.com/fr-fr/interpreter/o/2"))
    lecture = qm.chercher(client, {"title": "Orelsan"}, "artist")
    assert lecture == qm.Lecture(None, "ambiguous", "2 identifiants Qobuz pour cet artiste")


def test_un_artiste_sans_lien_qobuz_ne_recoit_rien(mb, client):
    _servir(mb, "/artist", _octets("artiste-orelsan.json"))
    _servir(mb, f"/artist/{MBID_ARTISTE}", _fiche("https://www.wikidata.org/wiki/Q1",
                                                  "https://www.qobuz.com/fr-fr/album/x/1"))
    assert qm.chercher(client, {"title": "Orelsan"}, "artist") == qm.Lecture(None, "no-match", "aucun lien Qobuz")


def test_une_page_artiste_deja_refusee_n_est_pas_reposee(mb, client):
    _servir(mb, "/artist", _octets("artiste-orelsan.json"))
    _servir(mb, f"/artist/{MBID_ARTISTE}", _octets("artiste-orelsan-fiche.json"))
    reco = {"title": "Orelsan", "linksRejected": ["https://www.qobuz.com/fr-fr/interpreter/orelsan/1234567"]}
    assert qm.chercher(client, reco, "artist").reason == "qobuz-rejete"


def test_un_morceau_n_est_pas_cherche(mb, client):
    client.pannes = 2
    assert qm.chercher(client, {"title": "Rupture", "creator": "Ben Mazué"}, "track") == qm.Lecture(
        None, "qobuz-morceau", "")
    assert len(mb.calls) == 0 and client.pannes == 2


# ===== le client : débit, reprises, arrêt, budget ============================
def test_un_peu_plus_d_une_seconde_entre_le_debut_de_deux_requetes(mb, temps):
    _album(mb, _octets("civilisation-groupes.json"), _octets("civilisation-editions.json"), temps=temps, cout=0.3)
    qm.chercher(_nouveau(temps), ALBUM, "album")
    assert temps.attentes == [pytest.approx(0.8)]


def test_la_cadence_vaut_pour_tout_le_processus(mb, temps):
    etat = qm.EtatProcessus()
    _servir(mb, "/artist", {"artists": []}, temps=temps, cout=0.3)
    _nouveau(temps, etat=etat).get("/artist", {})
    _nouveau(temps, etat=etat).get("/artist", {})
    assert temps.attentes == [pytest.approx(0.8)]


@pytest.mark.parametrize(("entetes", "attentes"), [
    ({}, [2.0, 5.0]),
    ({"Retry-After": "1"}, [2.0, 5.0]),
    ({"Retry-After": "8"}, [8.0, 8.0]),
    ({"Retry-After": "60"}, [10.0, 10.0]),
    ({"Retry-After": "demain"}, [2.0, 5.0]),
])
def test_un_503_est_repris_deux_fois_puis_lu(mb, client, temps, entetes, attentes):
    panne = (503, _octets("panne-503.json"), entetes)
    _servir(mb, "/artist", panne, panne, {"artists": []})
    assert client.get("/artist", {}) == {"artists": []}
    assert temps.attentes == attentes
    assert len(mb.calls) == 3


def test_trois_503_de_suite_sont_une_panne_sans_quatrieme_essai(mb, client, temps):
    _servir(mb, "/artist", (503, _octets("panne-503.json"), {}))
    with pytest.raises(qm.Indisponible) as exc:
        client.get("/artist", {})
    assert exc.value.cause == "en panne"
    assert len(mb.calls) == 3 and temps.attentes == [2.0, 5.0]


@pytest.mark.parametrize("reponse", [
    (500, b"{}", {}), (502, b"{}", {}), (404, b"{}", {}), (200, b"<html>", {}), (200, b"[]", {})])
def test_les_autres_pannes_ne_sont_pas_reprises(mb, client, temps, reponse):
    _servir(mb, "/artist", reponse)
    with pytest.raises(qm.Indisponible) as exc:
        client.get("/artist", {})
    assert exc.value.cause == "en panne"
    assert len(mb.calls) == 1 and temps.attentes == []


def test_une_coupure_est_une_panne(client):
    with responses.RequestsMock():  # aucune réponse prévue : `ConnectionError`
        with pytest.raises(qm.Indisponible) as exc:
            client.get("/artist", {})
    assert exc.value.cause == "en panne"


def test_un_403_arrete_le_client_sans_autre_requete(mb, client):
    _servir(mb, "/artist", (403, b"{}", {}))
    for _ in range(2):
        with pytest.raises(qm.Indisponible) as exc:
            client.get("/artist", {})
        assert exc.value.cause == "arrêté"
    assert client.arret and len(mb.calls) == 1


def test_un_403_n_arrete_que_son_passage(mb, temps):
    etat = qm.EtatProcessus()
    _servir(mb, "/artist", (403, b"{}", {}), {"artists": []})
    with pytest.raises(qm.Indisponible):
        _nouveau(temps, etat=etat).get("/artist", {})
    assert _nouveau(temps, etat=etat).get("/artist", {}) == {"artists": []}


def _panne_503():
    return (503, _octets("panne-503.json"), {})


def test_quatre_cartes_en_panne_puis_une_reponse_n_arretent_pas_c(mb, client):
    _servir(mb, "/release-group", *[_panne_503()] * 12, {"release-groups": []}, *[_panne_503()] * 12)
    details = [qm.chercher(client, ALBUM, "album") for _ in range(9)]
    assert [(d.reason, d.detail) for d in details] == (
        [("qobuz-non-lu", "MusicBrainz en panne")] * 4 + [("no-match", "")]
        + [("qobuz-non-lu", "MusicBrainz en panne")] * 4)
    assert client.pannes == 4 and not client.arret


def test_cinq_cartes_en_panne_de_suite_arretent_c_pour_le_passage(mb, client):
    _servir(mb, "/release-group", _panne_503())
    lectures = [qm.chercher(client, ALBUM, "album") for _ in range(6)]
    assert [(x.reason, x.detail) for x in lectures] == (
        [("qobuz-non-lu", "MusicBrainz en panne")] * 5 + [("qobuz-non-lu", "MusicBrainz arrêté")])
    assert client.arret and len(mb.calls) == 15


def test_une_panne_a_la_seconde_requete_laisse_la_carte_non_lue(mb, client):
    _servir(mb, "/release-group", _octets("civilisation-groupes.json"))
    _servir(mb, "/release", _panne_503())
    assert qm.chercher(client, ALBUM, "album") == qm.Lecture(None, "qobuz-non-lu", "MusicBrainz en panne")
    assert client.pannes == 1


def test_un_403_rend_la_carte_non_lue_sans_compter_de_panne(mb, client):
    _servir(mb, "/release-group", (403, b"{}", {}))
    assert qm.chercher(client, ALBUM, "album") == qm.Lecture(None, "qobuz-non-lu", "MusicBrainz arrêté")
    assert client.pannes == 0


def test_le_budget_epuise_rend_la_carte_non_lue_sans_requete(mb, temps):
    etat = qm.EtatProcessus(depense=180.0)
    client = _nouveau(temps, etat=etat)
    client.pannes = 2
    assert qm.chercher(client, ALBUM, "album") == qm.Lecture(None, "qobuz-non-lu", "budget")
    assert len(mb.calls) == 0 and client.pannes == 2


def test_le_budget_est_celui_du_processus_et_non_celui_d_un_passage(mb, temps):
    etat = qm.EtatProcessus()
    _servir(mb, "/artist", {"artists": []}, temps=temps, cout=6.0)
    premier = _nouveau(temps, etat=etat, budget=10.0)
    premier.get("/artist", {})
    premier.get("/artist", {})
    with pytest.raises(qm.Indisponible) as exc:
        _nouveau(temps, etat=etat, budget=10.0).get("/artist", {})
    assert exc.value.cause == "budget" and len(mb.calls) == 2


def test_l_agent_donne_l_adresse_du_site_et_aucun_courriel():
    # « UA B » du 17/12/2026 : le nom et l'adresse publique du site, jamais un courriel ni le dépôt.
    assert qm.USER_AGENT == "reco-liens-musique/1.0 (+https://unebonnere.co)"
    assert "@" not in qm.USER_AGENT and "github" not in qm.USER_AGENT.lower()
