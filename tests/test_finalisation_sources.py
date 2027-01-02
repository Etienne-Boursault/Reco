"""Le branchement de la passe « Podcasts et YouTube » dans la finalisation (T2 de la PR « liens à la source », plan § 3).

Quatre choses : `finaliser` déroule la passe après YouTube Music, par son argument `sources=` dont le défaut se lit
à l'appel ; la passe est aussi la dernière de celles d'avant la relecture, hors des sorties annoncées ; le message
donne une raison par type couvert ; et le décor du `conftest` ferme la source réelle à tous les tests. Aucun test
voisin à étendre : `test_adaptateurs_finalisation.py` (ordre des sept passes) et `test_traiter_nouveaux_episodes.py`
(au plafond, intouchable) ne sont pas le bon endroit. Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import contextlib
from types import SimpleNamespace

import pytest

import finalisation_message as fm
import finalisation_passes as fp
import liens_avant_relecture as lar
import sorties_annoncees
import sources_liens
import traiter_nouveaux_episodes as tne


def _passe(servies=()):
    appels: list[tuple[str, set[str]]] = []

    def passe(source_id, ids):
        appels.append((source_id, ids))
        return SimpleNamespace(servies=set(servies))

    passe.appels = appels
    return passe


def _finaliser(monkeypatch, **passes):
    """`finaliser` sur un épisode, toutes les autres passes vides ; rend (état, messages)."""
    episode = {"guid": "yt-1", "title": "S6-E04"}
    monkeypatch.setattr(tne, "a_finaliser", lambda *_a: [(None, episode)])
    monkeypatch.setattr(tne, "_recos_de", lambda *_a: [{"id": "r-1", "links": [{"url": "x"}]}])
    for nom in ("_fiches_tmdb", "_fiches_video", "_liens_wikidata", "_liens_boutique", "_liens_plateformes",
                "_liens_jeux", "_liens_youtube_music"):
        monkeypatch.setattr(tne, nom, _passe())
    messages, etat = [], {"finalized": [], "lastErrors": {}}
    tne.finaliser("src", messages.append, etat,
                  liens=lambda *_a: SimpleNamespace(linked=[], outcomes=[]),
                  oeuvre=_passe(),
                  publier=lambda *_a, **_k: SimpleNamespace(
                      refused=False, items_created=[], items_reused=[], mentions_created=[]),
                  lock=contextlib.nullcontext, **passes)
    return etat, messages


def test_finaliser_deroule_la_passe_groupee_apres_youtube_music_et_la_compte(monkeypatch):
    ordre = []
    for nom in ("_liens_youtube_music",):
        monkeypatch.setattr(tne, nom, lambda *_a: ordre.append("ytmusic") or SimpleNamespace(servies=set()))
    sources = _passe({"r-1", "r-2"})

    def suivie(source_id, ids):
        ordre.append("sources")
        return sources(source_id, ids)

    etat, messages = _finaliser(monkeypatch, sources=suivie)

    assert etat["finalized"] == ["yt-1"] and sources.appels == [("src", {"r-1"})]
    assert "2 lien(s) de podcast, YouTube, livre ou billetterie." in messages[0]
    assert messages[0].index("lien(s) YouTube Music.") < messages[0].index(
        "lien(s) de podcast, YouTube, livre ou billetterie.")


def test_une_panne_de_la_passe_groupee_ne_bloque_pas_l_episode_et_le_message_dit_le_compte(monkeypatch):
    def panne(*_a):
        raise sources_liens.PanneDeSource("Apple Podcasts : iTunes Search n'a pas répondu ; 2 lien(s) posé(s) avant")

    etat, messages = _finaliser(monkeypatch, sources=panne)

    assert etat["finalized"] == ["yt-1"]
    assert ("⚠️ Podcasts, YouTube, livres et spectacles indisponible : PanneDeSource: Apple Podcasts : iTunes Search n'a pas répondu ; "
            "2 lien(s) posé(s) avant") in messages[0]


def test_le_defaut_de_sources_est_lu_a_l_appel_comme_les_autres(monkeypatch):
    appelee = _passe({"r-1"})
    monkeypatch.setattr(tne, "_liens_sources", appelee)  # remplacé après l'import de `finaliser`

    _, messages = _finaliser(monkeypatch)

    assert appelee.appels == [("src", {"r-1"})] and "1 lien(s) de podcast, YouTube, livre ou billetterie." in messages[0]


def test_la_passe_groupee_est_la_derniere_avant_la_relecture_et_hors_des_sorties_annoncees():
    noms = [nom for nom, _passe_ in lar._passes_par_defaut()]
    assert noms[-2:] == ["YouTube Music", "sources"]
    assert "sources" not in sorties_annoncees.PASSES_RETENUES  # R14 : elle ne sert pas les sorties annoncées


def test_le_decor_ferme_la_source_reelle_a_tous_les_tests(monkeypatch):
    def interdit(**_kw):
        raise AssertionError("la passe groupée a appelé une vraie source")

    monkeypatch.setattr(sources_liens, "run", interdit)

    assert tne._liens_sources("src", {"r-1"}).servies == set()
    assert fp.liens_sources("src", {"r-1"}).servies == set()
    assert [n for n, _p in lar._passes_par_defaut()][-1] == "sources"


@pytest.mark.parametrize("types,attendu", [
    (["podcast"], "aucun podcast sûr sur Apple Podcasts"),
    (["video"], "aucune vidéo sûre sur YouTube"),
    (["chaine"], "aucune chaîne sûre sur YouTube"),
    (["livre"], "aucun livre sûr chez Leslibraires.fr"),
    (["livre", "podcast"], "aucun livre sûr chez Leslibraires.fr"),  # le premier type couvert et cherché
    (["spectacle"], "aucune billetterie sûre trouvée"),  # PR 5 : une raison commune, aucun site nommé (F8)
    (["bd"], fm.HORS_PERIMETRE),  # la bande dessinée reste hors du champ (plan PR 4, remarque 24)
])
def test_restes_donne_une_raison_par_type_couvert_et_garde_l_ancienne_pour_les_autres(types, attendu):
    recos = [{"id": "r-1", "title": "Pause", "types": types, "links": [], "status": "validated"}]

    assert fm.restes(SimpleNamespace(outcomes=[]), recos, cherchees={(t, "r-1") for t in types}) == [
        f"• Pause ({'/'.join(types)}) — {attendu}"]


@pytest.mark.parametrize("types,attendu", [
    (["podcast"], "non cherché cette fois : source indisponible, ou refus de moins de 30 jours"),
    (["livre"], fm.NON_CHERCHEE),
    (["spectacle"], fm.NON_CHERCHEE),
    (["bd"], fm.HORS_PERIMETRE),
])
def test_restes_ne_dit_pas_aucun_sur_une_carte_que_la_passe_n_a_pas_cherchee(types, attendu):
    """R3 : « aucun podcast sûr » promet une recherche ; une carte passée sur une panne ou un précédent n'en a pas eu."""
    recos = [{"id": "r-1", "title": "Pause", "types": types, "links": [], "status": "validated"}]

    assert fm.restes(SimpleNamespace(outcomes=[]), recos, cherchees={(t, "r-2") for t in types}) == [
        f"• Pause ({'/'.join(types)}) — {attendu}"]


@pytest.mark.parametrize("cherchees,attendu", [
    ({("video", "r-1")}, "aucune vidéo sûre sur YouTube"),
    ({("chaine", "r-1")}, "non cherché cette fois : source indisponible, ou refus de moins de 30 jours"),
])
def test_restes_donne_la_raison_du_type_vraiment_cherche_sur_une_carte_de_deux_types(cherchees, attendu):
    """Revue du tour 2 (14/12) : une carte podcast et vidéo cherchée par YouTube seul recevait « aucun podcast sûr »,
    la raison de son premier type couvert ; une recherche d'un type qu'elle n'a pas ne compte pas."""
    recos = [{"id": "r-1", "title": "Pause", "types": ["podcast", "video"], "links": [], "status": "validated"}]

    assert fm.restes(SimpleNamespace(outcomes=[]), recos, cherchees=cherchees) == [
        f"• Pause (podcast/video) — {attendu}"]


def test_le_message_garde_la_raison_des_cartes_cherchees_avant_une_panne_et_n_en_donne_pas_aux_autres():
    recos = [{"id": "r-1", "title": "Cherché", "types": ["podcast"], "links": [], "status": "validated"},
             {"id": "r-2", "title": "Jamais vu", "types": ["video"], "links": [], "status": "validated"}]
    passe = fm.Passe("Podcasts et YouTube", "lien(s)", panne="PanneDeSource: YouTube : quota épuisé",
                     cherchees=frozenset({("podcast", "r-1")}))
    plan = SimpleNamespace(items_created=[], items_reused=[], mentions_created=[])

    texte = fm.message("S6", SimpleNamespace(linked=[], outcomes=[]), plan, recos, [passe])

    assert "• Cherché (podcast) — aucun podcast sûr sur Apple Podcasts" in texte
    assert ("• Jamais vu (video) — non cherché cette fois : source indisponible, ou refus de moins de 30 jours"
            in texte)


def test_restes_laisse_la_raison_d_un_verdict_connu_meme_pour_un_podcast():
    verdict = SimpleNamespace(reco_id="r-1", links=[], reason="ambiguous")
    recos = [{"id": "r-1", "title": "Pause", "types": ["podcast"], "links": [], "status": "validated"}]

    assert fm.restes(SimpleNamespace(outcomes=[verdict]), recos) == ["• Pause (podcast) — ambiguous"]


def test_la_passe_livres_des_sorties_lance_la_seule_source_livres_sans_precedent(monkeypatch):
    """Plan PR 4 § 5 : la relance quotidienne cherche chaque jour, sans lire ni écrire de précédent. Mutation : oublier
    `precedents=False`, ou passer toutes les sources (la chaîne les joue déjà par « sources »)."""
    monkeypatch.undo()  # rend la vraie `liens_livres`, que le décor commun (conftest) remplace par une passe vide
    vus = {}
    monkeypatch.setattr(sources_liens, "run", lambda **kw: vus.update(kw) or SimpleNamespace(servies=set()))

    fp.liens_livres("src", {"r-1"})

    assert vus["sources"] == [sources_liens.LIVRES] and vus["precedents"] is False and vus["apply"] is True
    assert vus["source"] == "src" and vus["ids"] == {"r-1"}


@pytest.mark.parametrize("rejetes,cherchees,attendu", [
    (["https://www.leslibraires.fr/livre/1-x"], set(), "lien de libraire rejeté : à choisir à la main"),
    (["https://www.libraires-ensemble.com/livre/1/x"], set(), "lien de libraire rejeté : à choisir à la main"),
    (["https://www.youtube.com/watch?v=abc"], set(), fm.NON_CHERCHEE),  # un autre rejet ne dit pas « libraire »
    ([], set(), fm.NON_CHERCHEE),
    (["https://www.leslibraires.fr/livre/1-x"], {("livre", "r-1")}, "aucun livre sûr chez Leslibraires.fr"),
])
def test_restes_dit_la_raison_vraie_d_un_livre_que_le_rejet_d_un_libraire_a_ecarte(rejetes, cherchees, attendu):
    """Plan PR 4, règle 6 : la carte écartée n'est pas « non cherchée cette fois » (la source n'est pas en panne) ; elle
    attend un choix à la main. Mutation : retirer la branche `raison_du_rejet` de `restes` (le premier cas), ou la
    tester sans la famille (le troisième)."""
    recos = [{"id": "r-1", "title": "Oscar", "types": ["livre"], "links": [], "linksRejected": rejetes,
              "status": "validated"}]

    assert fm.restes(SimpleNamespace(outcomes=[]), recos, cherchees=cherchees) == [f"• Oscar (livre) — {attendu}"]


@pytest.mark.parametrize("liens,rejetes,attendu", [
    ([], ["https://www.ticketac.com/spectacles/marine-1.html"], "lien de billetterie rejeté : à choisir à la main"),
    ([], ["https://www.youtube.com/watch?v=abcdefghijk"], fm.NON_CHERCHEE),  # une captation rejetée ne dit pas « billetterie »
    ([{"url": "https://www.theatre-officiel.example/marine", "kind": "official"}], [], None),  # un lien officiel : aucune ligne
])
def test_restes_dit_la_raison_vraie_d_un_spectacle_dont_la_billetterie_est_rejetee(liens, rejetes, attendu):
    """PR 5, T3b (« LIEN A ») : même règle que les livres, par `raison_du_rejet`. Voisin : le test des livres ci-dessus,
    fixé sur le type `livre`. Mutation : `raison_du_rejet` rend toujours « » (le premier cas) ; ne tester que le lien
    (le second) ; lister une carte qui a un lien (le troisième)."""
    recos = [{"id": "r-1", "title": "Marine", "types": ["spectacle"], "links": liens, "linksRejected": rejetes,
              "status": "validated"}]

    assert fm.restes(SimpleNamespace(outcomes=[]), recos) == ([] if attendu is None else [f"• Marine (spectacle) — {attendu}"])
