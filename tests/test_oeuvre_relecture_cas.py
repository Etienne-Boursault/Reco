"""Les cas de la relecture qui écrit l'œuvre relevés à la seconde revue de 2a
(PR-MC-outils-2) : « ↩ Annuler » après la correction d'une carte sœur, deux
cartes d'une même œuvre dans « Consolider », l'acceptation d'un type, « Ré-
enrichir », les types et les liens que le formulaire ne sait pas montrer.

Les aides et le corpus viennent de `test_oeuvre_relecture.py`.
"""
# ruff: noqa: F811 (les fixtures `corpus` et `oeuvre` viennent du fichier d'aides)
from __future__ import annotations

import urllib.parse

import pytest

import ecrire_oeuvre as eo
import review_edit
import review_requalif
from review_lock import acquire_server_lock
from test_oeuvre_relecture import (  # noqa: F401 (corpus, oeuvre : les fixtures)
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

DOUTES = "http://127.0.0.1:8000/doutes"


def annuler() -> None:
    _Requete("/undo-save", b"", DOUTES).do_POST()


def flash(r: _Requete) -> str:
    return urllib.parse.unquote(r._sent_headers["Location"])


def test_annuler_garde_ce_qu_une_carte_soeur_a_corrige_depuis(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    with acquire_server_lock():
        corriger("ubm-1", title="Titre Y")
        corriger("ubm-2", referer="http://127.0.0.1:8000/ep", title="Titre Z")
        annuler()
    # La correction de B (sans instantané) reste : la fiche et les deux cartes disent Z.
    assert lire(p_f)["title"] == lire(p_1)["title"] == lire(p_2)["title"] == "Titre Z"


def test_annuler_une_decision_garde_les_champs_d_oeuvre_courants(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = poser(corpus, 1)
    poser(corpus, 2)
    with acquire_server_lock():
        _Requete("/save", urllib.parse.urlencode({"id": "ubm-1", "action": "citation", "who": "Bob"}).encode(),
                 DOUTES).do_POST()
        corriger("ubm-2", referer="http://127.0.0.1:8000/ep", title="Titre Z")
        annuler()
    assert lire(p_1)["kind"] != "citation"
    assert lire(p_f)["title"] == lire(p_1)["title"] == "Titre Z"


def test_sans_la_variable_annuler_remet_la_carte_entiere_comme_avant(corpus):
    p_1 = poser(corpus, 1)
    avant = lire(p_1)
    with acquire_server_lock():
        corriger("ubm-1", title="Titre Y")
        annuler()
    assert lire(p_1) == avant


def test_consolider_deux_cartes_d_une_meme_oeuvre_ne_defait_pas_la_correction(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": ["ubm-1", "ubm-2"],
                                    "title_ubm-1": "Le Parrain II", "title_ubm-2": "Mr. Nobody"}, doseq=True)
    with acquire_server_lock():
        _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons").do_POST()
    assert lire(p_f)["title"] == lire(p_1)["title"] == lire(p_2)["title"] == "Le Parrain II"


def test_une_consolidation_arretee_dit_ce_qui_est_deja_fait(corpus, oeuvre):
    fiche(corpus)
    poser(corpus, 1)
    p_2 = poser(corpus, 2)
    ecrire(corpus / "mentions" / SOURCE / "ubm-2.json", {**lire(corpus / "mentions" / SOURCE / "ubm-2.json"),
                                                         "itemId": "fff00000"})
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": ["ubm-1", "ubm-2"],
                                    "title_ubm-2": "Autre"}, doseq=True)
    with acquire_server_lock():
        r = _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons")
        r.do_POST()
    assert "arrêtée sur ubm-2" in flash(r) and "déjà consolidées : ubm-1" in flash(r)
    assert lire(p_2)["title"] == "Mr. Nobody"


def test_accepter_un_type_le_dit_quand_la_carte_echoue_apres_la_fiche(corpus, oeuvre, monkeypatch):
    import review_routes_table

    monkeypatch.setattr(review_routes_table, "load_type_proposals", lambda: {"ubm-1": {"types": ["film", "serie"]}})
    p_f = fiche(corpus)
    poser(corpus, 1)
    poser(corpus, 2)

    def panne(path, doc):
        raise OSError("fichier verrouillé")

    monkeypatch.setattr(review_requalif, "write_json_if_changed", panne)
    with acquire_server_lock():
        r = _Requete("/accept-type", b"id=ubm-1", "http://127.0.0.1:8000/tableau")
        r.do_POST()
    assert "Type non mis à jour pour ubm-1 : la fiche et les autres cartes sont écrites" in flash(r)
    assert lire(p_f)["types"] == ["film", "serie"]


@pytest.fixture
def enrichir(monkeypatch):
    """« Ré-enrichir » sans réseau : TMDB pose un numéro sur la carte."""
    import enrich_music
    import enrich_tmdb

    monkeypatch.setattr(enrich_tmdb, "is_targetable", lambda r: True)
    monkeypatch.setattr(enrich_music, "is_targetable", lambda r: False)

    def poser_tmdb(reco, **kw):
        reco.setdefault("externalIds", {})["tmdb"] = "999"
        reco["_enrich_status"] = "ok"

    monkeypatch.setattr(enrich_tmdb, "enrich_one", poser_tmdb)


def test_re_enrichir_une_carte_publiee_porte_aussi_le_resultat_sur_sa_fiche(corpus, oeuvre, enrichir):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    with acquire_server_lock():
        _guid, message, genre = review_edit.apply_reenrich(p_1, "ubm-1")
    assert genre == "success" and "trouvée" in message
    assert lire(p_f)["externalIds"] == {"tmdb": 999} and lire(p_2)["externalIds"] == {"tmdb": "999"}
    assert lire(p_1)["externalIds"] == {"tmdb": "999"}


def test_re_enrichir_dit_quand_l_oeuvre_refuse(corpus, oeuvre, enrichir):
    p_1 = poser(corpus, 1)
    with acquire_server_lock():
        _guid, message, genre = review_edit.apply_reenrich(p_1, "ubm-1")
    assert genre == "error" and "Ré-enrichissement non reporté sur l’œuvre" not in message
    assert "Ré-enrichissement non reporté sur l'œuvre : fiche abc12345 absente" in message


def test_un_type_que_le_formulaire_ne_propose_pas_reste_sur_la_carte(corpus, oeuvre):
    p_f = fiche(corpus)
    ecrire(p_f, {**lire(p_f), "types": ["application"]})
    p_1 = poser(corpus, 1, types=["application"])
    with acquire_server_lock():
        corriger("ubm-1", title="Mr. Nobody", types="film")
    assert lire(p_1)["types"] == ["film", "application"]
    assert lire(p_f)["types"] == ["application", "film"]


def test_un_lien_http_deja_porte_reste_un_nouveau_est_refuse(corpus, oeuvre, monkeypatch):
    ancien = {"label": "Site", "url": "http://ancien.example/"}
    p_1 = poser(corpus, 1, publiee=False, customLinks=[ancien], watchProviders=[ancien])
    form = {"title": ["Mr. Nobody"], "types": ["film"],
            "cl_label_0": ["Site"], "cl_url_0": ["http://ancien.example/"],
            "cl_label_1": ["Neuf"], "cl_url_1": ["http://neuf.example/"],
            "wp_label_0": ["Site"], "wp_url_0": ["http://ancien.example/"]}
    review_edit.apply_edit(p_1, form)
    assert lire(p_1)["customLinks"] == [ancien] and lire(p_1)["watchProviders"] == [ancien]
    monkeypatch.delenv(eo.VARIABLE)
    review_edit.apply_edit(p_1, form)
    assert "customLinks" not in lire(p_1) and "watchProviders" not in lire(p_1)


def test_l_instantane_d_apres_selon_ce_que_la_correction_a_fait(corpus, oeuvre, monkeypatch):
    fiche(corpus)
    p_1 = poser(corpus, 1)
    avant = eo.instantane_de_carte(SOURCE, "ubm-1")
    assert review_requalif.instantane_apres(SOURCE, "ubm-1", p_1, None) is None
    # Sans écriture de l'œuvre, mais un champ d'œuvre de la carte changé (écriture partielle,
    # carte écartée) : relu, ou None s'il ne se lit pas.
    ecrire(p_1, {**lire(p_1), "title": "Autre"})
    assert review_requalif.instantane_apres(SOURCE, "ubm-1", p_1, avant)["cartes"]["ubm-1"]["title"] == "Autre"

    def illisible(*a, **kw):
        raise ValueError("mention illisible")

    monkeypatch.setattr(eo, "instantane_de_carte", illisible)
    assert review_requalif.instantane_apres(SOURCE, "ubm-1", p_1, avant) is None


# ===== la décision qui accompagne la correction (dixième revue de 2b) ===================

def ecartee(corpus, n: int, **plus):
    """Une carte publiée, écartée sur la carte comme sur sa mention."""
    p = poser(corpus, n, status="discarded", **plus)
    m = corpus / "mentions" / SOURCE / f"ubm-{n}.json"
    ecrire(m, {**lire(m), "status": "discarded"})
    return p


def test_corriger_et_valider_une_carte_ecartee_ecrit_sa_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = ecartee(corpus, 1), poser(corpus, 2, guid="g2")
    with acquire_server_lock():
        corriger("ubm-1", title="Mister Nobody", action="validate")
    assert lire(p_1)["status"] == "validated"
    assert lire(p_f)["title"] == lire(p_1)["title"] == lire(p_2)["title"] == "Mister Nobody"


def test_corriger_et_ecarter_une_carte_validee_n_ecrit_pas_sa_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2, guid="g2")
    with acquire_server_lock():
        corriger("ubm-1", title="Une autre œuvre", action="discard")
    assert lire(p_1)["status"] == "discarded" and lire(p_1)["title"] == "Une autre œuvre"
    assert lire(p_f)["title"] == lire(p_2)["title"] == "Mr. Nobody"


def test_consolider_une_carte_ecartee_gardee_ecrit_sa_fiche(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1)
    poser(corpus, 2)
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": "ubm-1", "title_ubm-1": "Mister Nobody"},
                                   doseq=True)
    with acquire_server_lock():
        _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons").do_POST()
    assert lire(p_1)["status"] == "validated" and lire(p_f)["title"] == lire(p_1)["title"] == "Mister Nobody"


def test_une_decision_qui_echoue_apres_la_correction_se_rejoue(corpus, oeuvre, monkeypatch):
    fiche(corpus)
    ecartee(corpus, 1)
    monkeypatch.setattr(review_requalif, "decider", lambda *_a, **_k: "Correction enregistrée, mais pas la décision : panne.")
    with acquire_server_lock():
        r = corriger("ubm-1", title="Mister Nobody", action="validate")
    assert "pas la décision : panne." in flash(r) and "Rejoue la décision" in flash(r)


def test_une_decision_qui_ne_s_ecrit_pas_le_dit(corpus, oeuvre, monkeypatch):
    fiche(corpus)
    poser(corpus, 1)

    def panne(*_a, **_k):
        raise OSError("disque plein")

    monkeypatch.setattr(review_requalif, "decider", panne)
    with acquire_server_lock():
        r = corriger("ubm-1", title="Mister Nobody", action="discard")
    assert "pas la décision : disque plein" in flash(r)


# ===== « ↩ Annuler » après une correction envoyée avec une décision (douzième revue) ====

def test_annuler_corriger_et_ecarter_rend_la_carte_et_son_titre(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2, guid="g2")
    with acquire_server_lock():
        corriger("ubm-1", title="Une autre œuvre", action="discard")
        assert lire(p_1)["status"] == "discarded" and lire(p_f)["title"] == "Mr. Nobody"
        annuler()
    assert lire(p_1)["status"] == "validated"
    assert lire(p_1)["title"] == lire(p_2)["title"] == lire(p_f)["title"] == "Mr. Nobody"


def test_annuler_corriger_et_valider_une_carte_ecartee_defait_aussi_la_carte(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1)
    with acquire_server_lock():
        corriger("ubm-1", title="Mister Nobody", action="validate")
        assert lire(p_f)["title"] == lire(p_1)["title"] == "Mister Nobody"
        annuler()
    assert lire(p_1)["status"] == "discarded" and lire(p_1)["title"] == lire(p_f)["title"] == "Mr. Nobody"


def test_le_formulaire_d_une_carte_ecartee_compte_la_carte_elle_meme(corpus, oeuvre):
    fiche(corpus)
    form = review_edit.render_edit_form(lire(ecartee(corpus, 1)), {"guid": "g1"}, edit_origin="/doutes")
    assert "s’écrit alors sur sa fiche et sur sa seule carte, dans 1 épisode" in form


def test_le_formulaire_de_la_page_episode_ne_parle_pas_d_une_decision(corpus, oeuvre):
    fiche(corpus)
    p_1 = poser(corpus, 1)
    assert "sauf si tu l’écartes" in review_edit.render_edit_form(lire(p_1), {"guid": "g1"}, edit_origin="/doutes")
    assert "sauf si" not in review_edit.render_edit_form(lire(p_1), {"guid": "g1"})
    assert "sauf si" not in review_edit.render_edit_form(lire(ecartee(corpus, 2)), {"guid": "g1"})


# ===== treizième revue ==================================================================

def test_consolider_n_ecrit_pas_la_correction_sur_une_carte_ecartee_du_meme_envoi(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    corps = urllib.parse.urlencode({"member": ["ubm-1", "ubm-2"], "keep": "ubm-1", "title_ubm-1": "Mister Nobody"},
                                   doseq=True)
    with acquire_server_lock():
        _Requete("/consolidate", corps.encode(), "http://127.0.0.1:8000/doublons").do_POST()
    assert lire(p_f)["title"] == lire(p_1)["title"] == "Mister Nobody"
    assert lire(p_2)["status"] == "discarded" and lire(p_2)["title"] == "Mr. Nobody"


def test_corriger_une_carte_ecartee_garde_par_defaut_pas_une_reco(corpus, oeuvre):
    fiche(corpus)
    form = review_edit.render_edit_form(lire(ecartee(corpus, 1)), {"guid": "g1"}, edit_origin="/doutes")
    assert 'value="discard" checked' in form and 'value="validate" checked' not in form


def test_les_instantanes_ne_lisent_les_cartes_qu_une_fois(corpus, oeuvre):
    fiche(corpus)
    poser(corpus, 1)
    lectures: list[int] = []

    class Compte(eo.DepotJson):
        def cartes(self, source_id, ids):
            lectures.append(1)
            return super().cartes(source_id, ids)

    assert eo.instantane_de_carte(SOURCE, "ubm-1", depot=Compte()) is not None
    assert eo.impact(SOURCE, "ubm-1", depot=Compte()) is not None
    assert len(lectures) == 2


def test_corriger_le_tmdb_d_une_carte_ecartee_retire_aussi_sa_page_tmdb(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1, externalIds={"tmdb": "603", "tmdbType": "movie",
                                          "watchPage": "https://www.themoviedb.org/movie/603/watch"})
    reco = {**lire(p_1), "externalIds": {**lire(p_1)["externalIds"], "tmdb": "1399"}}
    assert eo.ecrire_carte(p_1, reco, source_id=SOURCE) is None
    assert reco["externalIds"] == {"tmdb": "1399"} and "externalIds" not in lire(p_f)


def test_une_carte_ecartee_se_corrige_meme_si_sa_mention_ne_se_lit_pas(corpus, oeuvre):
    fiche(corpus)
    p_1 = ecartee(corpus, 1)
    (corpus / "mentions" / SOURCE / "ubm-1.json").write_text("{pas du json", encoding="utf-8")
    assert eo.ecrire_carte(p_1, {**lire(p_1), "title": "Une autre œuvre"}, source_id=SOURCE) is None


def test_un_brouillon_ecarte_garde_ses_valeurs_jusqu_a_la_finalisation(corpus, oeuvre):
    p_1 = poser(corpus, 1, publiee=False, status="discarded",
                externalIds={"tmdb": "603", "tmdbType": "movie"})
    reco = {**lire(p_1), "externalIds": {"tmdb": "1399", "tmdbType": "movie"}}
    assert eo.ecrire_carte(p_1, reco, source_id=SOURCE) is None
    assert reco["externalIds"] == {"tmdb": "1399", "tmdbType": "movie"}


def test_l_instantane_d_apres_ne_relit_pas_l_oeuvre_sans_champ_d_oeuvre_change(corpus, oeuvre, monkeypatch):
    fiche(corpus)
    p_1 = poser(corpus, 1)
    avant = eo.instantane_de_carte(SOURCE, "ubm-1")
    monkeypatch.setattr(eo, "instantane_de_carte", lambda *a, **kw: pytest.fail("œuvre relue"))
    assert review_requalif.instantane_apres(SOURCE, "ubm-1", p_1, avant) is avant


def test_l_instantane_d_apres_d_une_carte_illisible_se_relit(corpus, oeuvre):
    fiche(corpus)
    p_1 = poser(corpus, 1)
    avant = eo.instantane_de_carte(SOURCE, "ubm-1")
    p_1.write_text("{tronqué", encoding="utf-8")
    assert review_requalif.instantane_apres(SOURCE, "ubm-1", p_1, avant) is None


def test_annuler_une_correction_partielle_remet_la_fiche(corpus, oeuvre, monkeypatch):
    import common

    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    vrai = common.write_json_if_changed
    panne = {"active": True}

    def ecrire_json(path, doc):
        if panne["active"] and str(path) == str(p_2):
            raise OSError("disque plein")
        return vrai(path, doc)

    monkeypatch.setattr(common, "write_json_if_changed", ecrire_json)
    with acquire_server_lock():
        corriger("ubm-1", title="Mister Nobody")
        assert lire(p_f)["title"] == "Mister Nobody"
        panne["active"] = False
        annuler()
    assert lire(p_f)["title"] == lire(p_1)["title"] == lire(p_2)["title"] == "Mr. Nobody"


def test_valider_une_carte_ecartee_ne_relit_pas_son_statut_sur_le_disque(corpus, oeuvre, monkeypatch):
    """B4 (ménage M1) : /save connaît le statut d'avant, il le donne à la revalidation."""
    import review_routes
    p_f = fiche(corpus)
    p_1 = ecartee(corpus, 1)
    ecrire(p_f, {**lire(p_f), "title": "Mister Nobody"})
    lectures: list[str] = []
    for module in (review_routes, review_requalif):
        vraie = module.read_json
        monkeypatch.setattr(module, "read_json", lambda p, _v=vraie: lectures.append(str(p)) or _v(p))
    with acquire_server_lock():
        _Requete("/save", urllib.parse.urlencode({"id": "ubm-1", "action": "validate"}).encode(), DOUTES).do_POST()
    assert lire(p_1)["status"] == "validated" and lire(p_1)["title"] == "Mister Nobody"
    assert lectures.count(str(p_1)) == 1
