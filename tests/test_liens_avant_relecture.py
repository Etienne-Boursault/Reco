"""Liens cherchés AVANT la relecture (`tools/liens_avant_relecture.py`).

Le point délicat est la fusion : la page de relecture reste ouverte pendant
les passes, et ce que l'humain a décidé entre-temps (statut, lien retiré, lien
ajouté) doit toujours gagner. Aucun test ne sort sur le réseau : les passes
sont des doublures qui écrivent dans la copie de travail.
"""
from __future__ import annotations

import json

import pytest

import common
import liens_avant_relecture as lar
import liens_brouillon as lb
import traiter_nouveaux_episodes as tne

SOURCE = "demo"
GUID = "yt-1"


def L(label, url, kind="streaming", ethics="neutral"):
    return {"ethics": ethics, "kind": kind, "label": label, "url": url}


DEEZER = L("Deezer", "https://www.deezer.com/track/1")
APPLE = L("Apple Music", "https://music.apple.com/x")
QOBUZ = L("Qobuz", "https://www.qobuz.com/y")


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    for name, sub in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"),
                      ("RECOS_DIR", "recos"), ("OUTPUT_DIR", "output"),
                      ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, name, tmp_path / sub)
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    return tmp_path / "recos" / SOURCE


def _reco(dossier, rid, guid=GUID, status="draft", links=(), **champs):
    doc = {"id": rid, "episodeGuid": guid, "sourceId": SOURCE, "title": f"Titre {rid}",
           "creator": "Artiste", "types": ["musique"], "status": status,
           "links": list(links), **champs}
    path = dossier / f"{rid}.json"
    path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return path


def _lire(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _episode(root, guid=GUID):
    (root / "episodes" / SOURCE / f"{common.slugify(guid)}.json").write_text(
        json.dumps({"sourceId": SOURCE, "guid": guid, "title": f"Épisode {guid}"}),
        encoding="utf-8")


def passe_ajoute(*liens):
    """Doublure : ajoute `liens` à chaque reco visée, dans le dossier COURANT."""
    def passe(source_id, ids):
        for path in common.recos_dir_for(source_id).glob("*.json"):
            doc = _lire(path)
            if doc["id"] in ids:
                assert doc["status"] == "validated"  # la copie est « validée »
                doc["links"] = [*doc.get("links", []), *liens]
                path.write_text(json.dumps(doc), encoding="utf-8")
    return passe


# ===== fusion =================================================================
def test_fusion_adds_only_new_links_and_keeps_human_decisions():
    instantane = {"status": "draft", "links": [DEEZER]}
    copie = {"status": "validated", "links": [APPLE, DEEZER, QOBUZ],
             "externalIds": {"tmdb": "1"}, "watchProviders": ["Netflix"],
             "enrichedAt": {"links": "t"}}
    # Pendant les passes : l'humain a validé, retiré Deezer, ajouté un lien.
    perso = L("Site", "https://perso.fr", kind="official")
    reel = {"status": "validated", "recommendedBy": "Carla", "links": [perso],
            "linksRejected": [QOBUZ["url"]]}

    sortie = lar.fusionner(copie, instantane, reel)

    assert sortie["status"] == "validated" and sortie["recommendedBy"] == "Carla"
    assert [link["url"] for link in sortie["links"]] == [APPLE["url"], perso["url"]]
    assert sortie["externalIds"] == {"tmdb": "1"}
    assert sortie["watchProviders"] == ["Netflix"]
    assert sortie["enrichedAt"] == {"links": "t"}
    assert reel["links"] == [perso]  # la reco réelle n'est pas mutée


def test_fusion_returns_none_when_nothing_new():
    reco = {"links": [DEEZER], "externalIds": {"tmdb": "1"}, "watchProviders": []}
    assert lar.fusionner(reco, reco, reco) is None


def test_fusion_keeps_existing_ids_and_providers():
    copie = {"links": [], "externalIds": {"tmdb": "9", "imdb": "tt1"}, "watchProviders": ["X"]}
    reel = {"links": [], "externalIds": {"tmdb": "1"}, "watchProviders": ["Y"]}
    sortie = lar.fusionner(copie, {"links": []}, reel)
    assert sortie["externalIds"] == {"tmdb": "1", "imdb": "tt1"}
    assert sortie["watchProviders"] == ["Y"]


def test_fusion_prend_la_fiche_en_bloc_ou_pas_du_tout():
    """La copie a reçu tmdb 64690, tmdbType et watchPage ; l'éditeur a posé tmdb 999 seul sur la carte réelle."""
    fiche = {"tmdb": "64690", "tmdbType": "movie", "watchPage": "https://w/64690"}
    sortie = lar.fusionner({"links": [], "externalIds": {**fiche, "imdb": "tt1"}}, {"links": []},
                           {"links": [], "externalIds": {"tmdb": "999"}})
    assert sortie["externalIds"] == {"tmdb": "999", "imdb": "tt1"}
    assert lar.fusionner({"links": [], "externalIds": fiche}, {"links": []},
                         {"links": [], "externalIds": {"tmdb": "999"}}) is None
    # Sans clé de fiche sur la carte réelle, le bloc entier passe.
    sortie = lar.fusionner({"links": [], "externalIds": fiche}, {"links": []}, {"links": [], "externalIds": {"imdb": "tt2"}})
    assert sortie["externalIds"] == {"imdb": "tt2", **fiche}


def test_fusion_selon_les_regles_prend_la_fiche_en_bloc_ou_pas_du_tout():
    """Même course que ci-dessus, avec la variable `RECO_LIENS_REGLES` : `fusionner_selon_regles`."""
    fiche = {"tmdb": "64690", "tmdbType": "movie", "watchPage": "https://w/64690"}

    def selon_regles(copie_ext, reel_ext):
        base = {"id": "r1", "links": []}
        return lb.fusionner_selon_regles(SOURCE, "r1", {**base, "externalIds": copie_ext}, base,
                                         {**base, "externalIds": reel_ext}).doc

    assert selon_regles({**fiche, "imdb": "tt1"}, {"tmdb": "999"})["externalIds"] == {"tmdb": "999", "imdb": "tt1"}
    assert selon_regles(fiche, {"tmdb": "999"}) is None
    assert selon_regles({**fiche, "imdb": "tt1"}, {"imdb": "tt2"})["externalIds"] == {"imdb": "tt2", **fiche}


# ===== même œuvre ============================================================
def test_same_work_links_come_from_the_validated_corpus():
    brouillon = {"title": "Fleabag", "types": ["serie"], "creator": "Phoebe Waller-Bridge",
                 "links": [L("IMDb", "https://www.imdb.com/title/tt5687612/", "info")]}
    relue = {"title": "Fleabag", "types": ["serie"], "creator": "Phoebe Waller-Bridge",
             "links": [L("Prime Video", "https://www.primevideo.com/x", ethics="avoid"),
                       L("IMDb", "https://www.imdb.com/title/tt5687612/", "info")]}
    assert [link["label"] for link in lar.liens_meme_oeuvre(brouillon, [relue])] == ["Prime Video"]


def test_same_work_refuses_homonyms_and_short_titles():
    brouillon = {"title": "Happy End", "types": ["album"], "links": []}
    podcast = {"title": "Happy End", "types": ["podcast"], "links": [DEEZER]}
    assert lar.liens_meme_oeuvre(brouillon, [podcast]) == []
    assert lar.liens_meme_oeuvre({"title": "Vu", "types": ["film"]}, [podcast]) == []
    assert lar.liens_meme_oeuvre(brouillon, []) == []
    # Même refus pour l'identifiant : un livre n'hérite pas de la fiche du film homonyme.
    film = {"title": "Drive", "types": ["film"], "externalIds": {"tmdb": "64690", "tmdbType": "movie"}}
    assert lar.ids_meme_oeuvre({"title": "Drive", "types": ["livre"]}, [film]) == {}


def test_same_work_ids_come_from_one_validated_work_only():
    """TEST-LIENS A (13/12/2026) : Drive recevait la fiche TMDB 1596275 cherchée par titre, pas la 64690 connue."""
    drive = {"title": "Drive", "types": ["film"], "creator": "Nicolas Winding Refn"}
    connue = {"title": "Drive", "types": ["film"], "creator": "Nicolas Winding Refn",
              "externalIds": {"tmdb": "64690", "tmdbType": "movie", "watchPage": "https://www.themoviedb.org/movie/64690/watch"}}
    # La page « où regarder » ne se copie pas : la passe TMDB la relit sur la bonne fiche.
    assert lar.ids_meme_oeuvre(drive, [connue]) == {"tmdb": "64690", "tmdbType": "movie"}
    # Deux œuvres validées de même titre, sans lien qui les départage : on ne choisit pas.
    autre = {**connue, "externalIds": {"tmdb": "1596275", "tmdbType": "movie"}}
    assert lar.ids_meme_oeuvre(drive, [connue, autre]) == {}
    # Un identifiant déjà posé sur le brouillon (humain, relecture précédente) n'est jamais remplacé.
    assert lar.ids_meme_oeuvre({**drive, "externalIds": {"tmdb": "7", "tmdbType": "movie"}}, [connue]) == {}
    # Une œuvre connue sans identifiant n'en invente pas.
    assert lar.ids_meme_oeuvre(drive, [{**connue, "externalIds": {"watchPage": "x"}}]) == {}


def test_same_work_ids_never_complete_half_a_pair_nor_an_old_watch_page():
    """Constats 1 et 4 de la revue de liens-reprise : le brouillon qui a déjà une clé de fiche (même vide) n'en reçoit pas d'autre."""
    drive = {"title": "Drive", "types": ["film"], "creator": "Nicolas Winding Refn"}
    connue = {"title": "Drive", "types": ["film"], "creator": "Nicolas Winding Refn",
              "externalIds": {"tmdb": "64690", "tmdbType": "movie"}}
    for ext in ({"tmdbType": "tv"}, {"tmdb": ""}, {"tmdbType": "movie", "tmdb": ""},
                {"watchPage": "https://www.themoviedb.org/movie/1596275/watch"}):
        assert lar.ids_meme_oeuvre({**drive, "externalIds": ext}, [connue]) == {}, ext


def test_same_work_ids_ignorent_une_fiche_mal_formee_du_corpus():
    """Un `tmdbType` en liste ou un `tmdb` vide dans le corpus ne plante pas l'épisode et ne donne rien."""
    drive = {"title": "Drive", "types": ["film"], "creator": "Nicolas Winding Refn"}
    for ext in ({"tmdb": "64690", "tmdbType": ["movie"]}, {"tmdb": "", "tmdbType": "movie"}):
        assert lar.ids_meme_oeuvre(drive, [{**drive, "externalIds": ext}]) == {}, ext


def test_same_work_ids_refuse_a_fiche_that_contradicts_a_tmdb_link():
    """Constat 2 : un lien themoviedb.org d'une autre fiche, sur le brouillon ou sur l'œuvre du corpus, interdit la fiche connue."""
    lien = [L("TMDB", "https://www.themoviedb.org/movie/1596275", "info")]
    drive = {"title": "Drive", "types": ["film"], "creator": "Nicolas Winding Refn"}
    connue = {**drive, "externalIds": {"tmdb": "64690", "tmdbType": "movie"}}
    assert lar.ids_meme_oeuvre({**drive, "links": lien}, [connue]) == {}
    assert lar.ids_meme_oeuvre(drive, [{**connue, "links": lien}]) == {}
    # Le même lien que la fiche connue ne contredit rien ; une série de même numéro est une autre fiche.
    juste = [L("TMDB", "https://www.themoviedb.org/movie/64690", "info")]
    assert lar.ids_meme_oeuvre({**drive, "links": juste}, [connue]) == {"tmdb": "64690", "tmdbType": "movie"}
    serie = [L("TMDB", "https://www.themoviedb.org/tv/64690", "info")]
    assert lar.ids_meme_oeuvre({**drive, "links": serie}, [connue]) == {}


def test_same_work_ids_refuse_a_fiche_of_the_wrong_kind():
    """Constat 3 : Fargo film et série ; le brouillon série ne reçoit pas la fiche du film, ni l'inverse."""
    corpus = {"title": "Fargo", "types": ["film", "serie"], "externalIds": {"tmdb": "275", "tmdbType": "movie"}}
    assert lar.ids_meme_oeuvre({"title": "Fargo", "types": ["serie"]}, [corpus]) == {}
    assert lar.ids_meme_oeuvre({"title": "Fargo", "types": ["film"]}, [corpus]) == {"tmdb": "275", "tmdbType": "movie"}
    serie = {**corpus, "externalIds": {"tmdb": "60622", "tmdbType": "tv"}}
    assert lar.ids_meme_oeuvre({"title": "Fargo", "types": ["film"]}, [serie]) == {}
    assert lar.ids_meme_oeuvre({"title": "Fargo", "types": ["serie"]}, [serie]) == {"tmdb": "60622", "tmdbType": "tv"}


def test_work_on_copy_gives_the_fiche_only_when_asked(corpus):
    """Constat 5 : `ids=False` (chemin des sorties annoncées) ne pose aucune fiche sur la copie."""
    vues = []

    def passe(source, _ids):
        vues.append(json.loads((common.RECOS_DIR / source / "b.json").read_text(encoding="utf-8")).get("externalIds"))

    brouillon = {"b": {"id": "b", "title": "Drive", "types": ["film"], "links": []}}
    connue = [{"id": "c", "title": "Drive", "types": ["film"], "externalIds": {"tmdb": "64690", "tmdbType": "movie"}}]
    lar._travailler_sur_copie(SOURCE, brouillon, connue, [("p", passe)])
    lar._travailler_sur_copie(SOURCE, brouillon, connue, [("p", passe)], ids=False)
    assert vues == [{"tmdb": "64690", "tmdbType": "movie"}, None]


# ===== un épisode de bout en bout ============================================
def test_chercher_episode_writes_found_links_on_the_real_drafts(corpus):
    reel = _reco(corpus, "r-1", links=[DEEZER])
    autre = _reco(corpus, "r-2", guid="yt-2")
    valide = _reco(corpus, "r-3", status="validated")

    ajoutes, sans_lien = lar.chercher_episode(SOURCE, GUID, [("musique", passe_ajoute(APPLE))])

    assert (ajoutes, sans_lien) == (1, 0)
    doc = _lire(reel)
    assert doc["status"] == "draft"  # jamais le statut forcé de la copie
    assert [link["url"] for link in doc["links"]] == [DEEZER["url"], APPLE["url"]]
    assert _lire(autre)["links"] == [] and _lire(valide)["links"] == []
    assert common.RECOS_DIR == corpus.parent  # redirection rendue


def test_a_decision_taken_during_the_passes_is_kept(corpus):
    reel = _reco(corpus, "r-1")

    def humain_pendant_les_passes(source_id, ids):
        doc = _lire(reel)  # la page écrit dans le VRAI fichier
        doc.update(status="validated", recommendedBy="Carla")
        reel.write_text(json.dumps(doc), encoding="utf-8")

    lar.chercher_episode(SOURCE, GUID, [("humain", humain_pendant_les_passes),
                                        ("musique", passe_ajoute(APPLE))])

    doc = _lire(reel)
    assert doc["status"] == "validated" and doc["recommendedBy"] == "Carla"
    assert [link["url"] for link in doc["links"]] == [APPLE["url"]]


def test_a_failing_pass_does_not_stop_the_others(corpus):
    reel = _reco(corpus, "r-1")

    def en_panne(*_a):
        raise RuntimeError("TMDB_API_KEY absent")

    assert lar.chercher_episode(SOURCE, GUID, [("TMDB", en_panne),
                                               ("musique", passe_ajoute(APPLE))]) == (1, 0)
    assert _lire(reel)["links"] == [APPLE]


def test_rejected_and_vanished_recos_are_respected(corpus):
    rejete = _reco(corpus, "r-1", linksRejected=[APPLE["url"]])
    disparue = _reco(corpus, "r-2")

    def supprime(*_a):
        disparue.unlink()

    assert lar.chercher_episode(SOURCE, GUID, [("musique", passe_ajoute(APPLE)),
                                               ("suppression", supprime)]) == (0, 1)
    assert _lire(rejete)["links"] == []


def test_same_work_is_applied_before_the_passes(corpus):
    _reco(corpus, "r-0", guid="yt-0", status="validated", title="Fleabag",
          types=["serie"], links=[QOBUZ], externalIds={"tmdb": "42", "tmdbType": "tv"})
    reel = _reco(corpus, "r-1", title="Fleabag", types=["serie"])
    vus, ids_vus = [], []

    def regarde(source_id, ids):
        doc = _lire(common.recos_dir_for(source_id) / "r-1.json")
        vus.append([link["url"] for link in doc["links"]])
        ids_vus.append(doc.get("externalIds"))

    lar.chercher_episode(SOURCE, GUID, [("regarde", regarde)])

    assert vus == [[QOBUZ["url"]]]  # la passe voit déjà le lien du corpus
    assert ids_vus == [{"tmdb": "42", "tmdbType": "tv"}]  # et la fiche connue : la passe TMDB ne cherche plus
    assert _lire(reel)["links"] == [QOBUZ]
    assert _lire(reel)["externalIds"] == {"tmdb": "42", "tmdbType": "tv"}


def test_un_status_absent_vaut_brouillon(corpus):
    """Remarque 9 du plan 2c-2 : la fixture figée ne garde pas « `status` absent vaut brouillon »."""
    reel = _reco(corpus, "r-1")
    doc = _lire(reel)
    del doc["status"]
    reel.write_text(json.dumps(doc), encoding="utf-8")

    assert lar.chercher_episode(SOURCE, GUID, [("musique", passe_ajoute(APPLE))]) == (1, 0)
    assert _lire(reel)["links"] == [APPLE]


def test_le_filtre_des_rejets_joue_sur_les_liens_de_la_meme_oeuvre(corpus):
    """Remarque 9 du plan 2c-2 : un lien rejeté du même titre ne revient pas, même sur la copie des passes."""
    _reco(corpus, "r-0", guid="yt-0", status="validated", title="Fleabag",
          types=["serie"], links=[QOBUZ, APPLE])
    reel = _reco(corpus, "r-1", title="Fleabag", types=["serie"], linksRejected=[QOBUZ["url"]])
    vus = []

    def regarde(source_id, ids):
        doc = _lire(common.recos_dir_for(source_id) / "r-1.json")
        vus.append([link["url"] for link in doc["links"]])

    lar.chercher_episode(SOURCE, GUID, [("regarde", regarde)])

    assert vus == [[APPLE["url"]]]  # la passe ne voit jamais le lien rejeté
    assert _lire(reel)["links"] == [APPLE]


def test_no_draft_means_nothing_to_do(corpus):
    _reco(corpus, "r-1", status="validated")
    assert lar.chercher_episode(SOURCE, GUID, []) == (0, 0)


# ===== étape de la chaîne =====================================================
def test_a_chercher_and_chercher(corpus, tmp_path):
    _episode(tmp_path, GUID)
    _episode(tmp_path, "yt-2")
    _episode(tmp_path, "yt-3")
    _reco(corpus, "r-1")
    _reco(corpus, "r-2", guid="yt-2")
    _reco(corpus, "r-3", guid="yt-3", status="validated")  # plus rien à relire
    state = {"extracted": [GUID, "yt-2", "yt-3"], "finalized": ["yt-2"]}

    assert [ep["guid"] for _p, ep in lar.a_chercher(SOURCE, state)] == [GUID]

    inbox: list[str] = []
    lar.chercher(SOURCE, inbox.append, state, passes=[("musique", passe_ajoute(APPLE))])

    assert state[lar.ETAT] == [GUID]
    assert inbox == ["🔗 « Épisode yt-1 » : 1 lien(s) trouvé(s) avant la relecture."]
    assert lar.a_chercher(SOURCE, state) == []  # une seule fois par épisode


def test_chercher_lit_la_variable_des_regles_une_seule_fois_pour_tous_les_episodes(corpus, tmp_path, monkeypatch):
    """T1-3 (JUMELLE-B, revue, tour 1) : le docstring du module (D8) dit « lue une fois » ; `chercher_episode` la relisait
    à chaque épisode."""
    for guid in (GUID, "yt-2", "yt-3"):
        _episode(tmp_path, guid)
        _reco(corpus, f"r-{guid}", guid=guid)
    lectures: list[int] = []
    monkeypatch.setattr(lar, "actif", lambda *_a: lectures.append(1) or False)
    state = {"extracted": [GUID, "yt-2", "yt-3"]}

    lar.chercher(SOURCE, lambda _m: None, state, passes=[])

    assert (state[lar.ETAT], lectures) == ([GUID, "yt-2", "yt-3"], [1])


def test_chercher_reports_recos_left_without_links_and_survives_errors(corpus, tmp_path,
                                                                        monkeypatch):
    _episode(tmp_path, GUID)
    _episode(tmp_path, "yt-2")
    _reco(corpus, "r-1")
    _reco(corpus, "r-2", guid="yt-2")
    state = {"extracted": [GUID, "yt-2"]}
    vraie = lar.chercher_episode

    def parfois(source_id, guid, passes, **options):
        if guid == "yt-2":
            raise OSError("disque plein")
        return vraie(source_id, guid, passes, **options)

    monkeypatch.setattr(lar, "chercher_episode", parfois)
    inbox: list[str] = []
    lar.chercher(SOURCE, inbox.append, state, passes=[])

    assert state[lar.ETAT] == [GUID]  # yt-2 sera retenté au prochain passage
    assert inbox == [("🔗 « Épisode yt-1 » : 0 lien(s) trouvé(s) avant la relecture ; "
                      "1 reco(s) encore sans lien, à compléter pendant la relecture.")]


def test_default_passes_follow_the_finalisation_order():
    noms = [nom for nom, _p in lar._passes_par_defaut()]
    assert noms == ["musique", "TMDB", "fiches", "Wikidata", "boutique", "plateformes",
                    "jeux", "YouTube Music", "sources"]


def test_pipeline_cli_knows_the_new_steps(corpus, monkeypatch):
    assert "chercher-liens" in tne.STEPS and "a-chercher-liens" in tne.SONDES
    appels = []
    monkeypatch.setattr(lar, "chercher", lambda *a, **_k: appels.append(a[0]) or 0)
    assert tne.main(["chercher-liens", "--source", SOURCE, "--notify", "none"]) == 0
    assert tne.main(["a-chercher-liens", "--source", SOURCE, "--notify", "none"]) == 1
    assert appels == [SOURCE]


# ===== purge des rejetés ======================================================
def test_purger_rejetes_removes_links_a_pass_put_back(corpus):
    reco = _reco(corpus, "r-1", status="validated", links=[DEEZER, APPLE],
                 linksRejected=[APPLE["url"]])
    sans = _reco(corpus, "r-2", status="validated", links=[APPLE])
    hors = _reco(corpus, "r-3", status="validated", links=[APPLE],
                 linksRejected=[APPLE["url"]])

    assert lar.purger_rejetes(SOURCE, {"r-1", "r-2"}) == 1
    assert _lire(reco)["links"] == [DEEZER]
    assert _lire(sans)["links"] == [APPLE] and _lire(hors)["links"] == [APPLE]
    assert lar.purger_rejetes(SOURCE, {"r-1"}) == 0  # idempotent


def test_an_unreadable_corpus_file_is_skipped(corpus):
    (corpus / "casse.json").write_text("{pas du json", encoding="utf-8")
    _reco(corpus, "r-0", guid="yt-0", status="validated")
    assert [d["id"] for d in lar._corpus_valide(SOURCE)] == ["r-0"]


# ===== les cartes des bandeaux et `ids=` (B2b de PR-BANDEAUX-JUMELLE, 1/12/2026, comme la V1) ===========
def test_une_carte_de_bandeau_n_est_jamais_cherchee_et_reste_a_l_octet_pres(corpus, tmp_path, monkeypatch):
    """Son titre lu à l'écran chercherait de faux liens : Étienne les ajoute à la main. Un épisode qui n'a que des cartes de
    bandeau n'a rien à chercher (interrupteur mis)."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(tmp_path, GUID)
    audio = _reco(corpus, "r-1")
    bandeau = _reco(corpus, "r-2", extractors=["bandeau"], title="AHOUSE OF DYNAMITE")
    avant = bandeau.read_bytes()
    vus: list[set[str]] = []

    lar.chercher_episode(SOURCE, GUID, [("espion", lambda _s, ids: vus.append(set(ids)))])

    assert vus == [{"r-1"}] and bandeau.read_bytes() == avant
    audio.unlink()
    assert lar.a_chercher(SOURCE, {"extracted": [GUID]}) == []


def test_interrupteur_coupe_une_carte_de_bandeau_est_cherchee_comme_avant_la_branche(corpus, tmp_path, monkeypatch):
    """T1-2 (JUMELLE-B, revue, tour 1) : le bouton « Créer la carte » existe aussi interrupteur coupé ; sa carte, seul
    brouillon de l'épisode, recevait ses liens avant la branche, et les reçoit encore."""
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    _episode(tmp_path, GUID)
    _reco(corpus, "r-2", extractors=["bandeau"], title="AHOUSE OF DYNAMITE")
    vus: list[set[str]] = []

    lar.chercher_episode(SOURCE, GUID, [("espion", lambda _s, ids: vus.append(set(ids)))])

    assert vus == [{"r-2"}]
    assert [ep["guid"] for _, ep in lar.a_chercher(SOURCE, {"extracted": [GUID]})] == [GUID]


def test_ids_limite_la_recherche_aux_cartes_donnees(corpus, monkeypatch):
    """R-4 : la réécoute ne cherche que les liens des cartes qu'elle vient de créer, jamais ceux de l'audio."""
    monkeypatch.delenv(lar.VARIABLE, raising=False)
    audio = _reco(corpus, "r-1")
    avant = audio.read_bytes()
    vus: list[set[str]] = []

    lar.chercher_episode(SOURCE, GUID, [("espion", lambda _s, ids: vus.append(set(ids)))], ids={"r-2"})
    assert vus == []  # aucune carte « r-2 » : rien à chercher
    _reco(corpus, "r-2")
    lar.chercher_episode(SOURCE, GUID, [("espion", lambda _s, ids: vus.append(set(ids)))], ids={"r-2"})

    assert vus == [{"r-2"}] and audio.read_bytes() == avant
