"""`chercher-liens` avec `RECO_LIENS_REGLES=1`, de bout en bout (plan 2c-2, § 7.2 et § 7.7 D).

Les règles d'une carte sont gardées par `test_liens_brouillon.py` ; ici, ce
qu'en fait l'étape : la règle C sur l'instantané et la copie, la seconde
lecture de D2, l'état des journaux lu une fois par épisode, la reprise, le
bilan de chaque épisode (D10) et son message. Les passes sont des doublures.
"""
from __future__ import annotations

import json

import pytest

import common
import liens_avant_relecture as lar
import liens_brouillon as lb
import liens_journaux as lj
import music_links_report as rep

SOURCE = "demo"
GUID = "yt-1"
RECHERCHE = "https://www.deezer.com/search/trois"
DIRECT = "https://www.deezer.com/album/3"
TMDB_SLUG = "https://www.themoviedb.org/movie/123-film-un"


def L(label, url):
    return {"label": label, "url": url}


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    for name, sub in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, name, tmp_path / sub)
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    for guid in (GUID, "yt-2"):
        (tmp_path / "episodes" / SOURCE / f"{guid}.json").write_text(
            json.dumps({"sourceId": SOURCE, "guid": guid, "title": f"Épisode {guid}"}), encoding="utf-8")
    monkeypatch.setenv(lar.VARIABLE, "1")
    return tmp_path / "recos" / SOURCE


def _reco(dossier, rid, guid=GUID, links=(), **champs):
    doc = {"id": rid, "episodeGuid": guid, "sourceId": SOURCE, "title": f"Titre {rid}", "status": "draft",
           "links": links if isinstance(links, str) else list(links), **champs}
    path = dossier / f"{rid}.json"
    path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return path


def _lire(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _urls(path):
    return [link["url"] for link in _lire(path)["links"]]


def passe(modifs):
    """Doublure : `modifs[id](doc)` sur la copie de chaque reco visée."""
    def p(source_id, ids):
        for path in common.recos_dir_for(source_id).glob("*.json"):
            doc = _lire(path)
            if doc["id"] in ids and doc["id"] in modifs:
                modifs[doc["id"]](doc)
                path.write_text(json.dumps(doc), encoding="utf-8")
    return p


def ajoute(*liens):
    return lambda doc: doc.__setitem__("links", [*doc["links"], *liens])


def chercher(passes, state=None, guids=(GUID,)):
    state = {"extracted": list(guids)} if state is None else state
    inbox = []
    assert lar.chercher(SOURCE, inbox.append, state, passes=passes) == 0
    return inbox, state


def _journal(nom):
    chemin = lj.dossier() / nom
    return [] if not chemin.exists() else [json.loads(x) for x in chemin.read_bytes().splitlines() if x]


# --- Le chemin nominal ---------------------------------------------------------------------

def test_r_l2_et_r_l5_ecrivent_le_brouillon_les_journaux_et_le_message(corpus):
    r1 = _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    inbox, state = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT), L("TMDB", TMDB_SLUG))}))])
    assert _urls(r1) == [DIRECT, "https://www.themoviedb.org/movie/123"]
    assert state[lar.ETAT] == [GUID]
    assert [l["url"] for l in _journal(lj.RETRAITS)] == [RECHERCHE]
    assert [l["avant"] for l in _journal(lj.ADRESSES)] == [TMDB_SLUG]
    assert inbox == [("🔗 « Épisode yt-1 » : 2 lien(s) trouvé(s) avant la relecture.\n"
                      "R-L5 : 1 adresse(s) réécrite(s) en forme fixe, à vérifier dans un navigateur : r-1 "
                      f"`{TMDB_SLUG}` → `https://www.themoviedb.org/movie/123`\n"
                      "R-L2 : 1 recherche(s) retirée(s) devant un lien direct : r-1")]


def test_sans_signalement_le_message_est_celui_d_aujourd_hui(corpus):
    _reco(corpus, "r-1")
    _reco(corpus, "r-2")
    inbox, _ = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))])
    assert inbox == [("🔗 « Épisode yt-1 » : 1 lien(s) trouvé(s) avant la relecture ; 1 reco(s) encore sans "
                      "lien, à compléter pendant la relecture.")]


def test_les_adresses_etrangeres_de_la_passe_musique_se_disent_a_la_fin_du_bilan_de_leur_episode(corpus):
    """Constat 4 du tour 1, avec les règles : la ligne vient après celles du bilan, et seulement pour l'épisode dont la passe
    l'a posée. Mutation : une liste commune à tous les épisodes (la ligne reparaît sous `yt-2`)."""
    _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    _reco(corpus, "r-2", guid="yt-2")
    rapport = rep.Report()
    rapport.qobuz_etrangeres.append(rep.AdresseEtrangere("r-1", "Titre r-1", "https://www.qobuz.com/gb-en/album/a/id1", "redirigée vers gb-en"))
    musique = passe({"r-1": ajoute(L("Deezer", DIRECT)), "r-2": ajoute(L("Deezer", DIRECT))})
    appels: list[str] = []

    def passe_qobuz(source_id, ids):
        musique(source_id, ids)
        appels.append(",".join(sorted(ids)))
        return rapport if "r-1" in ids else None

    inbox, _ = chercher([("musique", passe_qobuz)], guids=(GUID, "yt-2"))

    assert appels == ["r-1", "r-2"]
    assert inbox[0].endswith("R-L2 : 1 recherche(s) retirée(s) devant un lien direct : r-1\n"
                             "Qobuz : 1 adresse étrangère posée : redirigée vers gb-en (1).")
    assert inbox[1] == "🔗 « Épisode yt-2 » : 1 lien(s) trouvé(s) avant la relecture."


def test_l_idempotence_un_second_passage_n_ecrit_rien(corpus):
    r1 = _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    passes = [("musique", passe({"r-1": ajoute(L("Deezer", DIRECT), L("TMDB", TMDB_SLUG))}))]
    chercher(passes)
    avant = (r1.read_bytes(), _journal(lj.RETRAITS), _journal(lj.ADRESSES))
    inbox, _ = chercher(passes)
    assert (r1.read_bytes(), _journal(lj.RETRAITS), _journal(lj.ADRESSES)) == avant
    assert inbox == ["🔗 « Épisode yt-1 » : 0 lien(s) trouvé(s) avant la relecture."]


def test_d10_chaque_episode_a_son_bilan(corpus):
    _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    _reco(corpus, "r-2", guid="yt-2")
    inbox, state = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT)),
                                                 "r-2": ajoute(L("Deezer", DIRECT))}))], guids=(GUID, "yt-2"))
    assert state[lar.ETAT] == [GUID, "yt-2"]
    assert inbox[0].endswith("R-L2 : 1 recherche(s) retirée(s) devant un lien direct : r-1")
    assert inbox[1] == "🔗 « Épisode yt-2 » : 1 lien(s) trouvé(s) avant la relecture."


def test_ecart_17_youtu_be_trouve_entre_tel_quel(corpus):
    r1 = _reco(corpus, "r-1")
    chercher([("plateformes", passe({"r-1": ajoute(L("YouTube", "https://youtu.be/abc"))}))])
    assert _urls(r1) == ["https://youtu.be/abc"] and _journal(lj.ADRESSES) == []


# --- La règle C ----------------------------------------------------------------------------

ILLISIBLES = [("dossier", None), ("json", b"{pas du json"), ("utf8", b'{"id": "\xff"}'), ("liste", b"[1]"),
              ("id_vide", b'{"id": "", "episodeGuid": "yt-1"}'), ("id_nombre", b'{"id": 3, "episodeGuid": "yt-1"}')]


def _illisible(dossier, nom, contenu):
    path = dossier / f"zz-{nom}.json"
    if contenu is None:
        path.mkdir()
    else:
        path.write_bytes(contenu)
    return path


def test_regle_c_un_episode_sans_brouillon_lisible_est_dit_au_message_et_marque(corpus):
    """§ 7.2, étape 0 (revue 1 de 2c-2b) : sans quoi la sonde rendait « 0 épisode », et personne n'était prévenu."""
    (corpus / "0001.json").write_text('{"id": "r-1", "episodeGuid": "yt-1"', encoding="utf-8")  # JSON tronqué
    _reco(corpus, "r-2", guid="yt-2")
    state = {"extracted": [GUID, "yt-2"]}
    assert [ep["guid"] for _p, ep in lar.sonde(SOURCE, state)] == [GUID, "yt-2"]
    inbox, state = chercher([], state=state)
    assert state[lar.ETAT] == [GUID, "yt-2"]
    assert inbox[0] == ("🔗 « Épisode yt-1 » : 0 lien(s) trouvé(s) avant la relecture.\n1 fichier(s) de recos "
                        "illisible(s) dans la source, sauté(s) ; un brouillon de cet épisode n'y sera plus cherché : "
                        "`0001.json`")


def test_un_episode_sans_reco_n_est_pas_retenu_pour_un_fichier_illisible_qui_ne_le_nomme_pas(corpus):
    """Revue 2 de 2c-2b : yt-2 n'a aucune reco, et `0009.json` ne peut pas lui appartenir."""
    _reco(corpus, "r-1")
    (corpus / "0009.json").write_text("{", encoding="utf-8")
    assert [ep["guid"] for _p, ep in lar.sonde(SOURCE, {"extracted": [GUID, "yt-2"]})] == [GUID]


def test_un_episode_sans_reco_lisible_est_retenu_si_un_fichier_illisible_porte_son_guid(corpus):
    _reco(corpus, "r-1")
    (corpus / "0009.json").write_text('{"id": "r-2", "episodeGuid": "yt-2", "title": ', encoding="utf-8")
    (corpus / "0010.json").mkdir()  # illisible, et sans octets à lire
    assert [ep["guid"] for _p, ep in lar.sonde(SOURCE, {"extracted": [GUID, "yt-2"]})] == [GUID, "yt-2"]


def test_un_fichier_disparu_entre_la_liste_et_la_lecture_n_est_pas_signale(corpus, monkeypatch):
    _reco(corpus, "r-1")
    disparu = _reco(corpus, "r-9", guid="yt-2")
    vraie = lb.lire_carte
    monkeypatch.setattr(lb, "lire_carte", lambda path: lb.Lecture("absente") if path == disparu else vraie(path))
    assert [ep["guid"] for _p, ep in lar.sonde(SOURCE, {"extracted": [GUID, "yt-2"]})] == [GUID]


def test_un_fichier_devenu_illisible_pendant_l_etape_est_signale(corpus):
    _reco(corpus, "r-1")
    (corpus / "0009.json").write_text("{", encoding="utf-8")
    assert lar._chercher_episode(SOURCE, GUID, [], []).fichiers == ["0009.json"]


def test_un_episode_aux_recos_lisibles_toutes_relues_n_est_pas_retenu_pour_un_fichier_illisible(corpus):
    # Le fichier cassé porte le guid : sans « guid not in lus », l'épisode serait retenu (revue 4 de 2c-2b).
    (corpus / "0001.json").write_text('{"id": "r-9", "episodeGuid": "yt-2", ', encoding="utf-8")
    _reco(corpus, "r-2", guid="yt-2", status="validated")
    assert lar.sonde(SOURCE, {"extracted": ["yt-2"]}) == []


@pytest.mark.parametrize(("nom", "contenu"), ILLISIBLES, ids=[n for n, _c in ILLISIBLES])
def test_regle_c_un_fichier_illisible_de_la_source_est_saute_et_signale_a_chaque_episode(corpus, nom, contenu):
    _illisible(corpus, nom, contenu)
    _reco(corpus, "r-1")
    _reco(corpus, "r-2", guid="yt-2")
    inbox, state = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))], guids=(GUID, "yt-2"))
    assert state[lar.ETAT] == [GUID, "yt-2"]
    ligne = ("1 fichier(s) de recos illisible(s) dans la source, sauté(s) ; un brouillon de cet épisode n'y sera "
             f"plus cherché : `zz-{nom}.json`")
    assert [m.splitlines()[-1] for m in inbox] == [ligne, ligne]


@pytest.mark.parametrize(("nom", "contenu"), ILLISIBLES, ids=[n for n, _c in ILLISIBLES])
def test_regle_c_la_sonde_et_le_corpus_valide_sautent_un_fichier_illisible(corpus, caplog, nom, contenu):
    _illisible(corpus, nom, contenu)
    _reco(corpus, "r-1")
    _reco(corpus, "r-0", guid="yt-0", status="validated")
    _reco(corpus, "r-9", guid="yt-0", status="validated", links="x")
    assert [ep["guid"] for _p, ep in lar.a_chercher(SOURCE, {"extracted": [GUID]})] == [GUID]
    assert f"zz-{nom}.json" in caplog.text
    assert [d["id"] for d in lar._corpus_valide(SOURCE, regles=True)] == ["r-0"]


def test_regle_c_une_carte_aux_champs_illisibles_n_est_ni_passee_ni_ecrite(corpus):
    r1 = _reco(corpus, "r-1", links="x")
    r2 = _reco(corpus, "r-2")
    avant = r1.read_bytes()
    vus = []

    def regarde(_source_id, ids):
        vus.append(set(ids))

    inbox, state = chercher([("regarde", regarde), ("musique", passe({"r-2": ajoute(L("Deezer", DIRECT))}))])
    assert vus == [{"r-2"}] and r1.read_bytes() == avant and _urls(r2) == [DIRECT]
    assert state[lar.ETAT] == [GUID]  # elle n'est plus recherchée
    assert inbox[0].endswith("Carte(s) non traitée(s), illisible ou champ illisible, à compléter pendant la "
                             "relecture : r-1 (`links`)")


@pytest.mark.parametrize("champ", [{"links": {"a": 1}}, {"externalIds": "x"}, {"enrichedAt": [1]}])
def test_regle_c_un_reel_aux_champs_illisibles_n_est_pas_ecrit(corpus, champ):
    r1 = _reco(corpus, "r-1")
    ecrit = []

    def humain(_source_id, _ids):
        r1.write_text(json.dumps({**_lire(r1), **champ}), encoding="utf-8")
        ecrit.append(r1.read_bytes())

    inbox, _ = chercher([("humain", humain), ("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))])
    assert r1.read_bytes() == ecrit[0]  # rien n'a été écrit par l'étape (revue 5 de 2c-2b : les octets)
    assert inbox[0].endswith(f"r-1 (`{next(iter(champ))}`)")


@pytest.mark.parametrize("abime", ["illisible", "absente"])
def test_regle_c_une_copie_illisible_ou_absente_n_enrichit_pas_la_carte(corpus, abime):
    r1 = _reco(corpus, "r-1")

    def casse(source_id, _ids):
        copie = common.recos_dir_for(source_id) / "r-1.json"
        if abime == "absente":
            copie.unlink()
        else:
            copie.write_bytes(b"{")

    inbox, _ = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))})), ("casse", casse)])
    assert _lire(r1)["links"] == []
    assert inbox[0].endswith("Carte(s) non enrichie(s), copie illisible : r-1")


def test_regle_c_les_rejets_de_la_meme_oeuvre_se_comparent_par_cle(corpus):
    _reco(corpus, "r-0", guid="yt-0", status="validated", title="Fleabag", types=["serie"], creator="Artiste",
          links=[L("Deezer", "https://www.deezer.com/album/4")])
    r1 = _reco(corpus, "r-1", title="Fleabag", types=["serie"], creator="Artiste", linksRejected=["https://www.deezer.com/fr/album/4"])
    vus = []
    chercher([("regarde", lambda s, ids: vus.append(_lire(common.recos_dir_for(s) / "r-1.json")["links"]))])
    assert vus == [[]] and _lire(r1)["links"] == []


def test_regle_c_un_lien_du_corpus_a_l_adresse_non_textuelle_est_ecarte_et_signale(corpus):
    """Revue 4 de 2c-2b : `liens_meme_oeuvre` levait, et l'épisode n'était jamais cherché."""
    qobuz = L("Qobuz", "https://www.qobuz.com/fr-fr/album/fleabag/1")
    _reco(corpus, "r-0", guid="yt-0", status="validated", title="Fleabag", types=["serie"], creator="Artiste",
          links=[{"label": "Deezer", "url": ["https://www.deezer.com/album/4"]}, qobuz],
          externalIds={"tmdb": "42", "tmdbType": "tv"})
    r1 = _reco(corpus, "r-1", title="Fleabag", types=["serie"], creator="Artiste",
               links=[L("Deezer", DIRECT), {"label": "Deezer", "url": 4}])
    inbox, state = chercher([])
    assert state[lar.ETAT] == [GUID] and _lire(r1)["links"][-1] == qobuz
    assert _lire(r1)["externalIds"] == {"tmdb": "42", "tmdbType": "tv"}  # TEST-LIENS A : la fiche de l'œuvre connue
    assert "1 lien(s) trouvé(s) illisible(s), écarté(s)." in inbox[0].splitlines()


MAUVAIS = {"label": "Deezer", "url": ["https://www.deezer.com/album/4"]}


@pytest.mark.parametrize(("titre", "types"), [("Happy End", ["podcast"]), ("", ["album"])],
                         ids=["groupe_incompatible", "titre_vide"])
def test_un_groupe_que_rien_ne_retient_ne_compte_pas_ses_liens_illisibles(corpus, titre, types):
    """Revue 5 de 2c-2b : les entrées étaient comptées avant les garde-fous de `liens_meme_oeuvre`."""
    _reco(corpus, "r-0", guid="yt-0", status="validated", title=titre, types=types, creator="Artiste",
          links=[MAUVAIS])
    _reco(corpus, "r-1", title=titre, types=["album"], creator="Artiste", links=[L("Deezer", DIRECT)])
    inbox, _ = chercher([])
    assert "illisible" not in inbox[0]


def test_une_carte_du_corpus_ne_compte_ses_liens_illisibles_qu_une_fois_par_episode(corpus):
    _reco(corpus, "r-0", guid="yt-0", status="validated", title="Fleabag", types=["serie"], creator="Artiste",
          links=[MAUVAIS])
    for rid in ("r-1", "r-2"):
        _reco(corpus, rid, title="Fleabag", types=["serie"], creator="Artiste", links=[L("Deezer", DIRECT)])
    inbox, _ = chercher([])
    assert "1 lien(s) trouvé(s) illisible(s), écarté(s)." in inbox[0].splitlines()


# --- D2 : la seconde lecture -----------------------------------------------------------------

def _doublure_relire(monkeypatch, action):
    appels = []

    def relire(path):
        appels.append(path.name)
        if len(appels) == 2:
            action(path)
        return lb.lire_carte(path)

    monkeypatch.setattr(lb, "_relire", relire)
    return appels


def test_d2_la_carte_est_relue_avant_les_journaux(corpus, monkeypatch):
    r1 = _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])

    def humain(path):
        path.write_text(json.dumps({**_lire(path), "links": [L("Deezer", RECHERCHE), L("Site", "https://perso.fr")]}),
                        encoding="utf-8")

    appels = _doublure_relire(monkeypatch, humain)
    chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))])
    assert appels == ["r-1.json", "r-1.json"]  # recalcul sur la seconde lecture, sans troisième
    assert _urls(r1) == [DIRECT, "https://perso.fr"]
    assert len(_journal(lj.RETRAITS)) == 1


def test_d2_une_carte_supprimee_pendant_les_passes_est_sautee(corpus):
    r1 = _reco(corpus, "r-1")
    inbox, state = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))})),
                             ("suppression", lambda *_a: r1.unlink())])
    assert not r1.exists() and state[lar.ETAT] == [GUID]
    assert inbox == ["🔗 « Épisode yt-1 » : 0 lien(s) trouvé(s) avant la relecture."]


def test_d2_une_carte_supprimee_entre_le_calcul_et_la_seconde_lecture_n_ecrit_rien(corpus, monkeypatch):
    r1 = _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    _doublure_relire(monkeypatch, lambda path: path.unlink())
    inbox, _ = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))])
    assert not r1.exists() and not lj.dossier().exists()
    assert inbox == ["🔗 « Épisode yt-1 » : 0 lien(s) trouvé(s) avant la relecture."]


def test_d2_une_seconde_lecture_illisible_n_ecrit_rien_et_se_signale(corpus, monkeypatch):
    r1 = _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    _doublure_relire(monkeypatch, lambda path: path.write_bytes(b"{"))
    inbox, _ = chercher([("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))])
    assert r1.read_bytes() == b"{" and not lj.dossier().exists()
    assert inbox[0].endswith("à compléter pendant la relecture : r-1 (illisible)")


def test_remarque_15_l_etat_des_journaux_est_lu_une_fois_par_episode(corpus, monkeypatch):
    _reco(corpus, "r-1", links=[L("TMDB", TMDB_SLUG)])
    _reco(corpus, "r-2", links=[L("Deezer", RECHERCHE)])
    lectures, etats = [], []
    vraie_lire, vraie_ajouter = lj.lire, lj.ajouter_adresses
    monkeypatch.setattr(lj, "lire", lambda journal: lectures.append(journal) or vraie_lire(journal))
    monkeypatch.setattr(lj, "ajouter_adresses", lambda lignes, etat=None: etats.append(set(etat.adresses))
                        or vraie_ajouter(lignes, etat=etat))
    chercher([("musique", passe({"r-1": ajoute(L("TMDB", "https://www.themoviedb.org/tv/9-serie")),
                                 "r-2": ajoute(L("TMDB", "https://www.themoviedb.org/tv/8-serie"))}))])
    assert sorted(lectures) == [lj.ADRESSES, lj.RETRAITS]
    assert etats[0] == set() and len(etats[1]) == 1  # la seconde carte voit la ligne de la première


# --- La reprise et les pannes ------------------------------------------------------------------

def test_reprise_apres_une_panne_du_brouillon_le_meme_jour_sans_ligne_doublee(corpus, monkeypatch):
    r1 = _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    passes = [("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))]
    vraie = lar.write_json_if_changed

    def en_panne(path, data):
        if path.parent == corpus:  # le brouillon seul, pas la copie de travail
            raise OSError("disque plein")
        return vraie(path, data)

    monkeypatch.setattr(lar, "write_json_if_changed", en_panne)
    inbox, state = chercher(passes)
    assert inbox == [] and state[lar.ETAT] == [] and _urls(r1) == [RECHERCHE]
    assert len(_journal(lj.RETRAITS)) == 1  # la ligne décrit ce qui n'a pas eu lieu
    monkeypatch.setattr(lar, "write_json_if_changed", vraie)
    chercher(passes, state=state)
    assert _urls(r1) == [DIRECT] and len(_journal(lj.RETRAITS)) == 1 and state[lar.ETAT] == [GUID]


def test_reprise_une_recherche_ajoutee_pendant_la_tentative_interrompue_compte_au_depart(corpus, monkeypatch):
    r1 = _reco(corpus, "r-1")

    def humain(_source_id, _ids):
        if not _lire(r1)["links"]:
            r1.write_text(json.dumps({**_lire(r1), "links": [L("Deezer", RECHERCHE)]}), encoding="utf-8")

    def en_panne(*_a, **_k):
        raise OSError("journal illisible")

    passes = [("humain", humain), ("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))]
    vraie = lj._ecrire
    monkeypatch.setattr(lj, "_ecrire", en_panne)
    _inbox, state = chercher(passes)
    assert _urls(r1) == [RECHERCHE] and state[lar.ETAT] == []  # rien d'écrit par l'étape, épisode non marqué
    monkeypatch.setattr(lj, "_ecrire", vraie)
    chercher(passes, state=state)
    assert _urls(r1) == [DIRECT] and [l["url"] for l in _journal(lj.RETRAITS)] == [RECHERCHE]


def test_une_panne_d_un_episode_n_empeche_pas_le_suivant(corpus, monkeypatch, caplog):
    _reco(corpus, "r-1")
    r2 = _reco(corpus, "r-2", guid="yt-2")
    vraie = lar._chercher_episode

    def parfois(source_id, guid, passes, illisibles, **autres):
        if guid == GUID:
            raise OSError("disque plein")
        return vraie(source_id, guid, passes, illisibles, **autres)

    monkeypatch.setattr(lar, "_chercher_episode", parfois)
    inbox, state = chercher([("musique", passe({"r-2": ajoute(L("Deezer", DIRECT))}))], guids=(GUID, "yt-2"))
    assert state[lar.ETAT] == ["yt-2"] and _urls(r2) == [DIRECT] and len(inbox) == 1
    assert "disque plein" in caplog.text


def test_d4_chercher_episode_avec_les_regles_rend_ajoutes_et_sans_lien(corpus):
    _reco(corpus, "r-1")
    _reco(corpus, "r-2")
    assert lar.chercher_episode(SOURCE, GUID, [("musique", passe({"r-1": ajoute(L("Deezer", DIRECT))}))],
                                regles=True) == (1, 1)
    assert lar.chercher_episode(SOURCE, "yt-9", [], regles=True) == (0, 0)


def test_r4_chercher_episode_choisit_la_voie_des_regles_et_ne_touche_que_les_cartes_de_ids(corpus):
    """B2b (R-4) : sans `regles`, la variable choisit la voie ; `ids` y borne les cartes comme dans l'autre voie.
    Mutation vue rouge : `ids` ignoré dans `_chercher_episode` (la carte de l'audio change)."""
    audio = _reco(corpus, "r-1", links=[L("Deezer", RECHERCHE)])
    neuve = _reco(corpus, "r-2", links=[L("Deezer", RECHERCHE)])
    avant = audio.read_bytes()
    tout = passe({"r-1": ajoute(L("Deezer", DIRECT)), "r-2": ajoute(L("Deezer", DIRECT))})

    assert lar.chercher_episode(SOURCE, GUID, [("musique", tout)], ids={"r-2"}) == (1, 0)

    assert _urls(neuve) == [DIRECT]  # R-L2 : la voie des règles a retiré la recherche
    assert audio.read_bytes() == avant
    assert lar.chercher_episode(SOURCE, GUID, [("musique", tout)], ids={"absente"}) == (0, 0)
