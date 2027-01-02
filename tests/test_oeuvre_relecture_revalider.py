"""Une carte publiée écartée ne suit pas sa fiche (`02` § 8) ; revalidée (« Valider »,
« Corriger » avec une décision, « Consolider », « ↩ Annuler » d'un « Pas une reco »),
elle redevient une copie de sa fiche : titre, créateur, types et année exactement,
identifiants de la fiche avec la règle de `tmdb`, ceux qu'elle porte seule restent ;
« ↩ Annuler » de la revalidation lui rend toutes ses valeurs (revue 21 de 2b). Une fiche
illisible ne fait pas perdre la décision.

Les aides et le corpus viennent de `test_oeuvre_relecture.py`.
"""
# ruff: noqa: F811 (les fixtures `corpus` et `oeuvre` viennent du fichier d'aides)
from __future__ import annotations

import urllib.parse

import review_edit
from review_lock import acquire_server_lock
from test_oeuvre_relecture import (  # noqa: F401
    SOURCE,
    _Requete,
    corpus,
    corriger,
    ecrire,
    fiche,
    lire,
    oeuvre,
    poser,
)
from test_oeuvre_relecture_cas import DOUTES, annuler, ecartee


def renommer(p_f, **plus) -> None:
    ecrire(p_f, {**lire(p_f), "title": "Mister Nobody", "types": ["film", "serie"], **plus})


def sauver(rid: str, action: str) -> _Requete:
    r = _Requete("/save", urllib.parse.urlencode({"id": rid, "action": action}).encode(), DOUTES)
    r.do_POST()
    return r


def test_valider_rend_la_carte_copie_de_sa_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1, year=1999, creator="Jaco")
    renommer(p_f)
    with acquire_server_lock():
        sauver("ubm-1", "validate")
    carte_ = lire(p_1)
    assert carte_["status"] == "validated" and (carte_["title"], carte_["types"]) == ("Mister Nobody", ["film", "serie"])
    assert "year" not in carte_ and "creator" not in carte_  # absents de la fiche, absents de la carte


def test_annuler_la_revalidation_rend_a_la_carte_toutes_ses_valeurs(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1, year=1999)
    avant = lire(p_1)
    renommer(p_f)
    with acquire_server_lock():
        sauver("ubm-1", "validate")
        annuler()
    assert lire(p_1) == avant


def test_les_identifiants_suivent_la_fiche_avec_la_regle_de_tmdb(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1, externalIds={"deezer": "123", "tmdb": "111", "tmdbType": "movie",
                                          "watchPage": "https://www.themoviedb.org/movie/111/watch"})
    ecrire(p_f, {**lire(p_f), "externalIds": {"tmdb": 603}})
    with acquire_server_lock():
        sauver("ubm-1", "validate")
    assert lire(p_1)["externalIds"] == {"deezer": "123", "tmdb": "603"}


def test_corriger_avec_valider_ecrit_la_correction_puis_reprend_la_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1)
    renommer(p_f)
    with acquire_server_lock():
        corriger("ubm-1", title="Mr Nobody", action="validate")
    assert lire(p_f)["title"] == lire(p_1)["title"] == "Mr Nobody"
    assert lire(p_1)["status"] == "validated" and lire(p_1)["types"] == ["film", "serie"]


def test_annuler_pas_une_reco_rend_la_carte_copie_de_sa_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = poser(corpus, 1)
    with acquire_server_lock():
        sauver("ubm-1", "discard")
        renommer(p_f)
        annuler()
    assert lire(p_1)["status"] == "validated" and lire(p_1)["title"] == "Mister Nobody"


def test_consolider_une_carte_ecartee_gardee_reprend_sa_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1, year=1999)
    poser(corpus, 2)
    renommer(p_f)
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": "ubm-1"}, doseq=True)
    with acquire_server_lock():
        _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons").do_POST()
    assert lire(p_1)["status"] == "validated" and lire(p_1)["title"] == "Mister Nobody" and "year" not in lire(p_1)


def test_une_fiche_illisible_ne_fait_pas_perdre_la_decision(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1)
    p_f.write_text("{pas du json", encoding="utf-8")
    with acquire_server_lock():
        r = sauver("ubm-1", "validate")
    assert r._status == 303 and lire(p_1)["status"] == "validated"


def test_le_formulaire_d_une_carte_ecartee_dit_ce_que_la_revalidation_reprendra(corpus, oeuvre):
    fiche(corpus)
    form = review_edit.render_edit_form(lire(ecartee(corpus, 1)), {"guid": "g1"})
    assert "revalidée, elle reprendra le titre, le créateur, les types, l’année et les identifiants de sa fiche" in form


def test_deux_fichiers_d_une_meme_fiche_se_comptent(corpus):
    from repository.item_repo import ItemRepoJson

    p_f = fiche(corpus)
    (p_f.parent / "abc12345-copie.json").write_text(p_f.read_text(encoding="utf-8"), encoding="utf-8")
    assert ItemRepoJson(corpus / "items", SOURCE).index_et_alias()[2] == 1


def test_un_brouillon_ecarte_revalide_garde_ses_valeurs(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = poser(corpus, 1, publiee=False, status="discarded", year=1999)
    renommer(p_f)
    with acquire_server_lock():
        sauver("ubm-1", "validate")
    assert (lire(p_1)["status"], lire(p_1)["title"], lire(p_1)["year"]) == ("validated", "Mr. Nobody", 1999)


# ===== vingt-deuxième revue ===============================================================

def test_consolider_dit_la_reprise_et_s_annule(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1, year=1999)
    poser(corpus, 2)
    avant = lire(p_1)
    renommer(p_f)
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": "ubm-1"}, doseq=True)
    with acquire_server_lock():
        r = _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons")
        r.do_POST()
        assert "revalidée(s) : ubm-1 ; publiée, chacune reprend sa fiche" in urllib.parse.unquote(r._sent_headers["Location"])
        annuler()
    assert lire(p_1) == avant


def test_une_page_ou_regarder_sans_ancien_tmdb_reste(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1, externalIds={"watchPage": "https://www.justwatch.com/fr/film/x"})
    ecrire(p_f, {**lire(p_f), "externalIds": {"tmdb": 603}})
    with acquire_server_lock():
        sauver("ubm-1", "validate")
    assert lire(p_1)["externalIds"] == {"watchPage": "https://www.justwatch.com/fr/film/x", "tmdb": "603"}


def test_les_textes_du_formulaire_d_une_carte_ecartee(corpus, oeuvre):
    fiche(corpus)
    r = lire(ecartee(corpus, 1))
    assert "ce que tu corriges s’écrit alors sur sa fiche" in review_edit.render_edit_form(
        r, {"guid": "g1"}, edit_origin="/doutes")
    assert "sa fiche ; revalidée, elle reprendra" in review_edit.render_edit_form(r, {"guid": "g1"})


def test_une_annulation_qui_echoue_dit_son_motif(corpus, oeuvre):
    fiche(corpus)
    p_1 = poser(corpus, 1)
    with acquire_server_lock():
        sauver("ubm-1", "discard")
        p_1.write_text("{tronqué", encoding="utf-8")
        r = _Requete("/undo-save", b"", DOUTES)
        r.do_POST()
    assert "Annulation impossible" in urllib.parse.unquote(r._sent_headers["Location"])


def test_annuler_une_correction_sans_decision_ne_defait_pas_une_revalidation_d_ailleurs(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1)
    with acquire_server_lock():
        corriger("ubm-1", title="Mr. Nobody (1)")  # une correction sans décision, empilée
        renommer(p_f)
        corps = urllib.parse.urlencode({"member": ["ubm-1"], "keep": "ubm-1"}, doseq=True)
        _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons").do_POST()
        annuler()  # l'instantané de « Consolider »
        annuler()  # celui de la correction
    assert lire(p_1)["title"] == "Mr. Nobody"


# ===== vingt-troisième revue ==============================================================


def consolider(**plus) -> None:
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": "ubm-1", **plus}, doseq=True)
    _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons").do_POST()


def test_annuler_consolider_rend_aussi_la_mention_ecartee(corpus, oeuvre, monkeypatch):
    import requalifier_mention as rq

    monkeypatch.setenv(rq.VARIABLE, "1")
    fiche(corpus)
    p_1 = ecartee(corpus, 1)
    poser(corpus, 2)
    m_1 = corpus / "mentions" / SOURCE / "ubm-1.json"
    with acquire_server_lock():
        consolider()
        assert lire(m_1)["status"] == "validated"
        annuler()
    assert lire(p_1)["status"] == lire(m_1)["status"] == "discarded"


def test_annuler_consolider_rend_aussi_le_titre_de_la_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    ecartee(corpus, 1)
    poser(corpus, 2)
    p_3 = poser(corpus, 3, guid="g2")
    with acquire_server_lock():
        consolider(**{"title_ubm-1": "Mister Nobody"})
        assert lire(p_f)["title"] == lire(p_3)["title"] == "Mister Nobody"
        annuler()
    assert lire(p_f)["title"] == lire(p_3)["title"] == "Mr. Nobody"



def test_une_fiche_illisible_ne_fait_pas_planter_consolider(corpus, oeuvre):
    fiche(corpus).write_text("{pas du json", encoding="utf-8")
    p_1 = ecartee(corpus, 1)
    poser(corpus, 2)
    with acquire_server_lock():
        r = _Requete("/consolidate", urllib.parse.urlencode(
            {"member": ["ubm-1", "ubm-2"], "keep": "ubm-1"}, doseq=True).encode(), "http://127.0.0.1:8000/doublons")
        r.do_POST()
        assert r._status == 303 and lire(p_1)["status"] == "validated"  # la décision passe, l'échec se journalise
        annuler()
    assert lire(p_1)["status"] == "discarded"


# ===== vingt-quatrième revue ==============================================================


def test_annuler_consolider_apres_une_correction_ailleurs_rend_le_titre_de_la_fiche(corpus, oeuvre):
    import review_requalif

    p_f = fiche(corpus)
    p_1 = poser(corpus, 1)
    poser(corpus, 2)
    with acquire_server_lock():
        review_requalif.ecrire_correction(SOURCE, p_1, {**lire(p_1), "title": "Mr Nobody"})  # /ep : rien n'est dépilé
        sauver("ubm-1", "discard")
        consolider(**{"title_ubm-1": "Mister Nobody"})
        assert lire(p_f)["title"] == "Mister Nobody"
        annuler()
    assert lire(p_f)["title"] == "Mr Nobody"


def test_doublons_offre_l_annulation_d_une_consolidation_et_y_revient(corpus, oeuvre):
    from review_dedup_page import bouton_annuler

    fiche(corpus)
    p_1 = ecartee(corpus, 1)
    poser(corpus, 2)
    with acquire_server_lock():
        consolider()
        assert "↩ Annuler : ubm-1 redevient écartée" in bouton_annuler(SOURCE)
        r = _Requete("/undo-save", b"", "http://127.0.0.1:8000/doublons")
        r.do_POST()
    assert urllib.parse.unquote(r._sent_headers["Location"]).startswith("/doublons?flash=Annulé")
    assert lire(p_1)["status"] == "discarded"
    assert bouton_annuler(SOURCE) == ""


def test_doublons_n_offre_pas_d_annulation_pour_une_autre_decision(corpus, oeuvre):
    from review_dedup_page import bouton_annuler

    fiche(corpus)
    poser(corpus, 1)
    with acquire_server_lock():
        sauver("ubm-1", "discard")
    assert bouton_annuler(SOURCE) == ""


# ===== vingt-cinquième revue ==============================================================


def test_le_bouton_de_doublons_ne_defait_pas_une_decision_prise_depuis(corpus, oeuvre):
    from review_dedup_page import bouton_annuler

    fiche(corpus)
    ecartee(corpus, 1)
    poser(corpus, 2)
    p_3 = poser(corpus, 3, guid="g2")
    with acquire_server_lock():
        consolider()
        assert 'name="attendu" value="ubm-1"' in bouton_annuler(SOURCE)
        sauver("ubm-3", "discard")  # sur /doutes, la page /doublons restée ouverte
        r = _Requete("/undo-save", b"attendu=ubm-1", "http://127.0.0.1:8000/doublons")
        r.do_POST()
    assert "rien n’est annulé" in urllib.parse.unquote(r._sent_headers["Location"])
    assert lire(p_3)["status"] == "discarded"


def test_sans_la_variable_consolider_ne_promet_pas_la_fiche(corpus):
    fiche(corpus)
    p_1 = ecartee(corpus, 1, year=1999)
    poser(corpus, 2)
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": "ubm-1"}, doseq=True)
    with acquire_server_lock():
        r = _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons")
        r.do_POST()
    message = urllib.parse.unquote(r._sent_headers["Location"])
    assert "fiche" not in message and "« ↩ Annuler » ci-dessous" in message and lire(p_1)["year"] == 1999
