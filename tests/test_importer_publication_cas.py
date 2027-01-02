"""L'écrivain de la récupération, les cas de chaque ligne de la table IP1 à IP19 que les tests du plan (§ 7.9) ne
jouent pas seuls : les formes de date et de `tmdb`, chaque arrêt d'un verdict, les reprises, les liens `diffuseur`,
la règle de `tmdb` d'`ecrire_oeuvre` qui rendrait une autre valeur (IP19), une panne de lecture (PR-07v-6, tranche 1 ;
la table au journal du plan, § 25.1.0). Attendus écrits à la main (F6).
"""
from __future__ import annotations

import pytest

import importer_publication as ip
from depot_oeuvres import LectureEnPanne
from importer_publication_donnees import date_stockee, instant, ligne_oeuvre
from test_importer_publication import SRC, construire_corpus, ecrire, imp, lien, lire, octets, plan


@pytest.fixture
def corpus(tmp_path, monkeypatch, role_pipeline):
    return construire_corpus(tmp_path, monkeypatch)


def creer(table: str, cle: str, ligne: dict) -> dict:
    return {"table": table, "cle": cle, "ligne": "C9", "quoi": "creer", "creer": ligne, "marquer": False}


def test_les_formes_d_une_date_et_de_tmdb():
    assert [instant(x) for x in ("2021-02-14", "2021-02-14T10:00:00Z", "2021-02-14T10:00:00.250Z", 3)] == \
        ["2021-02-14T00:00:00.000Z", "2021-02-14T10:00:00.000Z", "2021-02-14T10:00:00.250Z", 3]
    assert [date_stockee(x) for x in ("2021-02-14T00:00:00.000Z", "2021-02-14T10:00:00.000Z")] == ["2021-02-14", "2021-02-14T10:00:00.000Z"]
    assert ligne_oeuvre({"id": "a", "title": "A", "types": ["film"], "externalIds": {"tmdb": "12", "imdb": "tt1", "allocine": "9"}}) == \
        {"id": "a", "title": "A", "types": ["film"], "externalIds": {"tmdb": 12, "imdb": "tt1"}}


@pytest.mark.parametrize("verdict, message", [
    ({"table": "oeuvres", "cle": "a", "ligne": "C5c", "quoi": "retirer-lien", "avant": {}}, "oeuvres a : retirer-lien hors de la table des liens"),
    (imp("citations", "c7", {"champ": "quote", "apres": "Q"}), "citations c7 : absente des données"),
    (imp("citations", "c1", {"champ": "kind", "avant": "reco", "apres": "autre"}), "citations c1 kind : kind invalide"),
    (imp("episodes", "e7", {"champ": "title", "apres": "T"}), "episodes e7 : absente des données"),
    (imp("episodes", "a/b", {"champ": "title", "apres": "T"}), "GUID hors de son format"),
    (imp("redirections", "nulle", {"champ": "vers", "avant": "a", "apres": "b"}), "redirections nulle : absente des données"),
    (creer("oeuvres", "neuve", {"id": "neuve", "title": "N", "types": ["inconnu"]}), "oeuvres neuve : la fiche neuve serait refusée"),
    (creer("citations", "un-0009", {"id": "un-0009", "itemId": "zz", "sourceId": SRC, "episodeGuid": "e1", "kind": "reco", "status": "validated"}),
     "citations un-0009 : son œuvre zz n’est ni dans les données"),
    (imp("liens", "0" * 16, {"champ": "label", "avant": "x", "apres": "y"}), "liens 0000000000000000 : absent des données"),
    (creer("liens", "x", lien("zz", "lien", 0, "https://exemple.fr/z", label="Z")), "oeuvres zz : absente des données, ses liens"),
    (imp("liens", lien("a", "lien", 0, "https://exemple.fr/1")["id"], {"champ": "url", "avant": "https://exemple.fr/1", "apres": "https://exemple.fr/9"}),
     "url : sans écrivain"),
    (imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b"}), "oeuvres b : title : ce champ ne se retire pas"),
], ids=["retirer-hors-liens", "citation-absente", "kind-invalide", "episode-absent", "guid", "redirection-absente", "fiche-refusee",
        "citation-sans-oeuvre", "lien-absent", "liens-sans-oeuvre", "url", "titre-retire"])
def test_chaque_arret_d_un_verdict_n_ecrit_rien(corpus, verdict, message):
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match=message):
        ip.appliquer(plan(imp("oeuvres", "c", {"champ": "title", "avant": "Œuvre c", "apres": "C"}), verdict), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_les_types_se_comparent_sans_leur_ordre(corpus):
    """La fiche a `serie, film`, la ligne publiée `film, serie` : le même champ, comme pour `ecrire_oeuvre`."""
    ecrire(corpus / "items" / SRC / "b.json", {**lire(corpus / "items" / SRC / "b.json"), "types": ["serie", "film"]})
    r = ip.appliquer(plan(imp("oeuvres", "b", {"champ": "types", "avant": ["film", "serie"], "apres": ["film", "livre", "serie"]})),
                     contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["types"] == ["serie", "film", "livre"] and r["ecrits"] == ["oeuvres b types"]


def test_ip19_une_fiche_simulee_qui_ne_redonne_pas_l_apres_arrete_avant_toute_ecriture(corpus, monkeypatch):
    """Le filet d'IP19 : ce que `ecrire_oeuvre(simuler=True)` obtiendrait est comparé à la ligne publiée d'après."""
    import types

    import ecrire_oeuvre
    monkeypatch.setattr(ecrire_oeuvre, "ecrire_oeuvre", lambda *_a, **_k: types.SimpleNamespace(apres={"fiche": {"id": "b", "title": "Autre", "types": ["film"]}}))
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match="oeuvres b title : l’écriture ne donnerait pas la valeur publiée"):
        ip.appliquer(plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"})), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_une_panne_de_lecture_pendant_la_simulation_remonte_telle_quelle(corpus, monkeypatch):
    import ecrire_oeuvre

    def panne(*_a, **_k):
        raise LectureEnPanne("fiche b illisible : disque")
    monkeypatch.setattr(ecrire_oeuvre, "ecrire_oeuvre", panne)
    with pytest.raises(LectureEnPanne, match="disque"):
        ip.appliquer(plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"})), contenu=corpus, source=SRC)


def test_les_rangs_et_les_adresses_que_ecrire_oeuvre_ne_sait_pas_ecrire_arretent(corpus):
    perso = [{"url": "https://exemple.fr/p", "label": "P0"}, {"url": "https://exemple.fr/p", "label": "P1", "region": "BE"}]
    ecrire(corpus / "items" / SRC / "c.json", {**lire(corpus / "items" / SRC / "c.json"), "customLinks": perso})
    p0, p1 = lien("c", "perso", 0, perso[0]["url"], label="P0"), lien("c", "perso", 1, perso[1]["url"], label="P1", region="BE")
    with pytest.raises(ip.Arret, match="le rang 0 d’un lien perso ne s’obtient pas"):
        ip.appliquer(plan(imp("liens", p1["id"], {"champ": "rang", "avant": 1, "apres": 0}),
                          imp("liens", p0["id"], {"champ": "rang", "avant": 0, "apres": 1})), contenu=corpus, source=SRC)
    with pytest.raises(ip.Arret, match="partage son adresse avec un lien gardé"):
        ip.appliquer(plan({"table": "liens", "cle": p0["id"], "ligne": "C5c", "quoi": "retirer-lien", "avant": p0}), contenu=corpus, source=SRC)


def test_un_diffuseur_change_de_nom_et_perd_son_ethique_sur_la_fiche_et_la_carte(corpus):
    n = {"url": "https://exemple.fr/n", "ethics": "avoid"}
    ecrire(corpus / "items" / SRC / "b.json", {**lire(corpus / "items" / SRC / "b.json"), "watchProviders": [{"name": "Netflix", **n}]})
    ecrire(corpus / "recos" / SRC / "c2.json", {**lire(corpus / "recos" / SRC / "c2.json"), "watchProviders": [{"label": "Netflix", **n}]})
    d = lien("b", "diffuseur", 0, n["url"])
    l0 = lien("a", "lien", 0, "https://exemple.fr/1")
    r = ip.appliquer(plan(imp("liens", d["id"], {"champ": "name", "avant": "Netflix", "apres": "Netflix FR"}, {"champ": "ethics", "avant": "avoid"}),
                          imp("liens", l0["id"], {"champ": "label", "avant": "X", "apres": "L0"})), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["watchProviders"] == [{"name": "Netflix FR", "url": n["url"]}]
    assert lire(corpus / "recos" / SRC / "c2.json")["watchProviders"] == [{"label": "Netflix FR", "url": n["url"]}]
    assert r["dejaFaits"] == [f"liens {l0['id']} label"] and len(r["ecrits"]) == 2


def test_les_reprises_d_une_redirection_d_un_lien_et_d_une_citation_creee(corpus):
    neuf = lien("a", "lien", 1, "https://exemple.fr/2", label="L1")
    c = {"id": "un-0009", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"}
    p = plan(imp("redirections", "vieille", {"champ": "vers", "avant": "b", "apres": "a"}), creer("redirections", "vieille", {"de": "vieille", "vers": "a"}),
             creer("liens", neuf["id"], neuf), creer("citations", "un-0009", c))
    r = ip.appliquer(p, contenu=corpus, source=SRC)
    assert r["crees"] == ["citations un-0009"] and len(r["dejaFaits"]) == 3
    (corpus / "recos" / SRC / "0009.json").unlink()  # un arrêt entre la mention et la carte
    mention = (corpus / "mentions" / SRC / "un-0009.json").read_bytes()
    ip.appliquer(p, contenu=corpus, source=SRC)
    assert lire(corpus / "recos" / SRC / "0009.json")["title"] == "Œuvre b" and (corpus / "mentions" / SRC / "un-0009.json").read_bytes() == mention


def test_un_episode_cree_sans_date_ni_vignettes_et_un_champ_d_episode_ote(corpus):
    ecrire(corpus / "episodes" / SRC / "notes.json", {"commentaire": "un fichier sans GUID"})
    r = ip.appliquer(plan(creer("episodes", "e8", {"guid": "e8", "sourceId": SRC, "title": "Huit"}),
                          imp("episodes", "e2", {"champ": "title", "avant": "Épisode e2"}),
                          imp("citations", "c2", {"champ": "status", "avant": "validated", "apres": "draft"})), contenu=corpus, source=SRC)
    assert lire(corpus / "episodes" / SRC / "e8.json") == {"guid": "e8", "sourceId": SRC, "title": "Huit"}
    assert "title" not in lire(corpus / "episodes" / SRC / "e2.json")
    assert lire(corpus / "mentions" / SRC / "c2.json")["status"] == lire(corpus / "recos" / SRC / "c2.json")["status"] == "draft"
    assert r["derives"] == [] and r["crees"] == ["episodes e8"]
    p2 = plan(creer("episodes", "e8", {"guid": "e8", "sourceId": SRC, "title": "Huit"}))
    assert ip.appliquer(p2, contenu=corpus, source=SRC)["dejaFaits"] == ["episodes e8"]


def test_un_lien_d_une_oeuvre_absente_de_venus_retire_par_le_poste_ne_change_rien(corpus):
    """C5e : l'œuvre n'est pas dans les données de travail, son lien non plus : rien à retirer."""
    z = lien("zz", "lien", 0, "https://exemple.fr/z", label="Z")
    avant = octets(corpus)
    r = ip.appliquer(plan({"table": "liens", "cle": z["id"], "ligne": "C5e", "quoi": "retirer-lien", "avant": z}), contenu=corpus, source=SRC)
    assert octets(corpus) == avant and r["retires"] == []
    assert r["dejaFaits"] == [f"liens {z['id']} introuvable : œuvre zz absente (C5e)"]  # T2-6 : IP14, le résumé le dit aussi


def test_r2_la_carte_d_une_citation_creee_porte_le_nom_du_corpus_et_la_chaine_ne_reattribue_pas_son_index(corpus):
    """R-2 : la carte porte le nom du corpus (`0124.json`), comme l'écrivent l'extraction et `allouer` ; `_plus_grand_numero`
    lit le nom ET l'`id`, mais une carte `un-0124.json` illisible laisserait l'index 124 libre, et la prochaine extraction
    écrirait `0124.json` pour le même identifiant."""
    import extract_recos
    c = {"id": "un-0124", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"}
    ip.appliquer(plan(creer("citations", "un-0124", c)), contenu=corpus, source=SRC)
    assert lire(corpus / "recos" / SRC / "0124.json")["id"] == "un-0124" and not (corpus / "recos" / SRC / "un-0124.json").exists()
    assert extract_recos._next_reco_index(SRC) == 125


def test_r2_un_identifiant_hors_de_la_forme_du_corpus_ou_un_nom_pris_par_une_autre_carte_arrete(corpus):
    ecrire(corpus / "recos" / SRC / "0050.json", {"id": "un-0049", "sourceId": SRC, "episodeGuid": "e1", "title": "Autre", "types": ["film"]})
    avant = octets(corpus)
    base = {"itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"}
    for cle, message in (("zz9", "citations zz9 : identifiant hors de la forme « un-NNNN »"), ("un-124", "citations un-124 : identifiant hors de la forme « un-NNNN »"),
                         ("un-00124", "citations un-00124 : identifiant hors de la forme « un-NNNN »"), ("un-0050", "citations un-0050 : le fichier 0050.json porte déjà")):
        with pytest.raises(ip.Arret, match=message):
            ip.appliquer(plan(creer("citations", cle, {"id": cle, **base})), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_t2_1_une_citation_creee_la_ou_une_carte_brouillon_existe_sans_mention_la_fusionne_et_garde_ses_champs(corpus):
    """DV-07v-3 A : « une entité présente mais non publique reçoit ses champs publics sans perdre les autres ». Le TS dit « absente »
    (`modele.citations` ne porte que les citations à mention) et envoie `creer` ; la carte brouillon garde son champ de travail."""
    ecrire(corpus / "recos" / SRC / "0009.json", {"id": "un-0009", "sourceId": SRC, "episodeGuid": "e1", "title": "Brouillon", "types": ["film"],
                                                   "kind": "reco", "status": "draft", "reviewedByHuman": True, "workerNote": "à garder"})
    c = {"id": "un-0009", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"}
    r = ip.appliquer(plan(creer("citations", "un-0009", c)), contenu=corpus, source=SRC)
    carte = lire(corpus / "recos" / SRC / "0009.json")
    assert (carte["workerNote"], carte["reviewedByHuman"], carte["status"], carte["episodeGuid"], carte["title"]) == ("à garder", True, "validated", "e2", "Œuvre b")
    assert lire(corpus / "mentions" / SRC / "un-0009.json")["itemId"] == "b" and r["crees"] == ["citations un-0009"]
    assert sorted(p.name for p in (corpus / "recos" / SRC).glob("*.json")) == ["0009.json", "c1.json", "c2.json"]


BROUILLON = {"id": "un-0009", "sourceId": SRC, "episodeGuid": "e1", "title": "Brouillon", "types": ["film"], "kind": "reco", "status": "draft",
             "workerNote": "à garder"}
LIGNE_0009 = {"id": "un-0009", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"}


def test_t3_1_la_reprise_d_une_citation_dont_la_carte_est_restee_le_brouillon_repare_la_carte_et_la_dit_creee(corpus):
    """IP11b, D224 : la mention est écrite, la carte est encore le brouillon (arrêt entre les deux) : rejouer fusionne la carte."""
    chemin = corpus / "recos" / SRC / "0009.json"
    ecrire(chemin, BROUILLON)
    p = plan(creer("citations", "un-0009", LIGNE_0009))
    ip.appliquer(p, contenu=corpus, source=SRC)
    fusionnee = lire(chemin)
    ecrire(chemin, BROUILLON)  # la première passe s'est arrêtée avant la carte
    r = ip.appliquer(p, contenu=corpus, source=SRC)
    assert lire(chemin) == fusionnee and lire(chemin)["status"] == "validated" and lire(chemin)["workerNote"] == "à garder"
    assert r["crees"] == ["citations un-0009"] and r["dejaFaits"] == []
    assert ip.appliquer(p, contenu=corpus, source=SRC)["dejaFaits"] == ["citations un-0009"]  # la carte fusionnée : rien à refaire


def test_t3_2_une_carte_brouillon_fusionnee_perd_ses_champs_publics_que_la_ligne_n_a_pas(corpus):
    """D224 : du brouillon, seuls les champs non publics restent ; `quote`, `note`, `timestamp` que la ligne n'a pas sont retirés."""
    chemin = corpus / "recos" / SRC / "0009.json"
    ecrire(chemin, {**BROUILLON, "quote": "ancienne", "note": "ancienne note", "timestamp": 12})
    ip.appliquer(plan(creer("citations", "un-0009", LIGNE_0009)), contenu=corpus, source=SRC)
    carte = lire(chemin)
    assert not {"quote", "note", "timestamp"} & carte.keys() and carte["workerNote"] == "à garder" and carte["episodeGuid"] == "e2"


def test_t2_1_la_carte_brouillon_sous_un_autre_nom_que_celui_du_corpus_arrete_sans_rien_ecrire(corpus):
    ecrire(corpus / "recos" / SRC / "brouillon.json", {"id": "un-0009", "sourceId": SRC, "episodeGuid": "e1", "title": "Brouillon", "types": ["film"], "workerNote": "x"})
    avant = octets(corpus)
    c = {"id": "un-0009", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"}
    with pytest.raises(ip.Arret, match=r"citations un-0009 : la carte brouillon\.json porte un autre nom que 0009\.json"):
        ip.appliquer(plan(creer("citations", "un-0009", c)), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_t2_2_une_citation_creee_et_le_titre_de_son_oeuvre_change_dans_le_meme_plan_la_carte_neuve_a_le_titre_d_apres(corpus):
    """R-8 (D218) : l'index mémorisé au jugement ne voit pas la mention ni la carte créées ; sans le premier `oublier`, `ecrire_oeuvre(b)`
    ne les compterait pas parmi les copies de `b` et la carte neuve garderait l'ancien titre."""
    c = {"id": "un-0009", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"}
    ip.appliquer(plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B neuve"}), creer("citations", "un-0009", c)), contenu=corpus, source=SRC)
    assert [lire(corpus / "recos" / SRC / n)["title"] for n in ("0009.json", "c2.json")] == ["B neuve", "B neuve"]


def test_r2_les_noms_de_reco_sont_ceux_que_la_chaine_d_extraction_utilise():
    import noms_fichiers
    assert (noms_fichiers.reco_filename(124), noms_fichiers.reco_id("un", 124)) == ("0124.json", "un-0124")
    assert [noms_fichiers.reco_index_of_id(i, "un") for i in ("un-0124", "un-0124x", "zz-0124", "un-", "un-0124.json", "un-124", "un-00124", "un-12345")] == \
        [124, None, None, None, None, None, None, 12345]  # T2-10 : `reco_id(préfixe, index)` est la seule forme
    assert [noms_fichiers.reco_stem_index(s) for s in ("0124", "12abc", "take-2", "manual-note")] == [124, 12, None, None]


def test_r5_un_episode_cree_est_nomme_comme_la_chaine_et_ne_prend_pas_la_place_d_un_autre(corpus):
    """R-5 : `noms_fichiers.episode_path` (`fetch_episodes`) : `ep-NNN.json` s'il a un numéro, sinon le GUID slugifié ; le repli de la
    chaîne quand le fichier visé porte un autre GUID ; un arrêt si ce nom aussi est pris."""
    dossier = corpus / "episodes" / SRC
    ecrire(dossier / "ep-007.json", {"guid": "autre", "sourceId": SRC, "title": "Pris"})
    ip.appliquer(plan(creer("episodes", "AbC_12", {"guid": "AbC_12", "sourceId": SRC, "title": "Youtube"}),
                      creer("episodes", "g5", {"guid": "g5", "sourceId": SRC, "title": "Cinq", "number": 5}),
                      creer("episodes", "g7", {"guid": "g7", "sourceId": SRC, "title": "Sept", "number": 7})), contenu=corpus, source=SRC)
    assert lire(dossier / "abc-12.json")["guid"] == "AbC_12" and not (dossier / "AbC_12.json").exists()
    assert lire(dossier / "ep-005.json")["guid"] == "g5"
    assert lire(dossier / "g7.json")["guid"] == "g7" and lire(dossier / "ep-007.json")["guid"] == "autre"
    ecrire(dossier / "g8.json", {"guid": "autre8", "sourceId": SRC})
    ecrire(dossier / "ep-008.json", {"guid": "autre9", "sourceId": SRC})
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match=r"episodes g8 : le fichier g8\.json porte déjà un autre épisode"):
        ip.appliquer(plan(creer("episodes", "g8", {"guid": "g8", "sourceId": SRC, "title": "Huit", "number": 8})), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_f9_une_date_qui_n_existe_pas_reste_brute_comme_instant_iso_du_typescript():
    assert [instant(x) for x in ("2021-02-30", "2021-02-29T10:00:00Z", "2021-13-01", "0999-01-01", "2021-02-14T24:00:00.000Z", "2020-02-29", "2021-02-14T10:00:60Z")] == \
        ["2021-02-30", "2021-02-29T10:00:00Z", "2021-13-01", "0999-01-01", "2021-02-14T24:00:00.000Z", "2020-02-29T00:00:00.000Z", "2021-02-14T10:00:60Z"]


def test_f2_la_fiche_neuve_est_controlee_avec_ses_liens_et_la_mention_neuve_aussi(corpus):
    """F17-W3 : « chaque document neuf construit et contrôlé » : la fiche après réception de ses liens, la mention neuve."""
    avant = octets(corpus)
    neuve = {"id": "neuve", "title": "Neuve", "types": ["livre"]}
    mauvais = lien("neuve", "lien", 0, "pas une adresse", label="L")
    with pytest.raises(ip.Arret, match="oeuvres neuve : la fiche neuve serait refusée : lien refusé par le schéma, adresse invalide"):
        ip.appliquer(plan(creer("oeuvres", "neuve", neuve), creer("liens", mauvais["id"], mauvais)), contenu=corpus, source=SRC)
    c = {"id": "un-0010", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "autre", "status": "validated"}
    with pytest.raises(ip.Arret, match="citations un-0010 : la mention neuve serait refusée"):
        ip.appliquer(plan(creer("citations", "un-0010", c)), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_r8_les_index_des_cartes_ne_se_relisent_pas_a_chaque_citation_et_une_carte_ecrite_avant_est_revue(corpus, monkeypatch):
    """F12 : un plan de N citations et d'œuvres relisait tout le dossier N fois. Un index par phase (jugement, œuvres, citations) ;
    et la carte `c1`, écrite d'abord par `ecrire_oeuvre` (le titre de l'œuvre `a`), est relue fraîche par la phase des citations."""
    import depot_oeuvres
    vrai, appels = depot_oeuvres._indexer, []

    def compte(dossier, quoi, extraire):
        appels.append(quoi)
        return vrai(dossier, quoi, extraire)
    monkeypatch.setattr(depot_oeuvres, "_indexer", compte)
    ip.appliquer(plan(imp("oeuvres", "a", {"champ": "title", "avant": "Œuvre a", "apres": "A neuve"}), imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B neuve"}),
                      imp("citations", "c1", {"champ": "note", "apres": "N1"}), imp("citations", "c2", {"champ": "note", "apres": "N2"})), contenu=corpus, source=SRC)
    assert (appels.count("carte"), appels.count("mention")) == (3, 2)
    c1 = lire(corpus / "recos" / SRC / "c1.json")
    assert (c1["title"], c1["note"]) == ("A neuve", "N1") and lire(corpus / "recos" / SRC / "c2.json")["note"] == "N2"


def test_r2_une_source_sans_prefixe_de_reco_arrete_avant_toute_ecriture(corpus, monkeypatch):
    import common

    def sans_config(_source):
        raise FileNotFoundError("Pas de config pour la source « un »")
    monkeypatch.setattr(common, "reco_prefix", sans_config)
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match="citations un-0011 : la source un n’a pas de préfixe de reco"):
        ip.appliquer(plan(creer("citations", "un-0011", {"id": "un-0011", "itemId": "b", "sourceId": SRC, "episodeGuid": "e2", "kind": "reco", "status": "validated"})),
                     contenu=corpus, source=SRC)
    assert octets(corpus) == avant


# ===== Les listes de liens (R-3, R-4, F-3, F-5 de la revue 1 de PR-07v-6 ; IP13 à IP16, IP20) =======
# Le rang d'un lien est celui que publie `liensDe` (`catalogue.ts`) : liens illisibles écartés, doublons d'adresse et de
# région sautés (`sansDoublon`), rangé 0, 1, 2… dans ce qui reste.

def retirer(avant: dict, ligne: str = "C5c") -> dict:
    return {"table": "liens", "cle": avant["id"], "ligne": ligne, "quoi": "retirer-lien", "avant": avant}


def creer_lien(ligne: dict) -> dict:
    return {"table": "liens", "cle": ligne["id"], "ligne": "C9", "quoi": "creer", "creer": ligne, "marquer": False}


def fiche_avec(corpus, iid: str, **plus) -> None:
    ecrire(corpus / "items" / SRC / f"{iid}.json", {**lire(corpus / "items" / SRC / f"{iid}.json"), **plus})


L0 = {"url": "https://exemple.fr/1", "label": "L0"}
DOUBLON = {"url": "https://exemple.fr/1", "label": "Doublon de L0"}
L2 = {"url": "https://exemple.fr/2", "label": "L2"}
L3 = {"url": "https://exemple.fr/3", "label": "L3"}


def test_r3_le_retrait_d_un_lien_apres_un_doublon_se_juge_sur_son_rang_publie(corpus):
    """Brut : [L0, doublon de L0, L2] ; publié : [L0, L2], donc L2 est au rang 1, pas au rang 2."""
    fiche_avec(corpus, "a", links=[L0, DOUBLON, L2])
    l2 = lien("a", "lien", 1, L2["url"], label="L2")
    r = ip.appliquer(plan(retirer(l2)), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "a.json")["links"] == [L0, DOUBLON]
    assert r["retires"] == [f"liens {l2['id']}"]


def test_r3_les_entrees_illisibles_et_les_doublons_n_ont_pas_de_rang_publie():
    """`lues` (liensLus, diffuseursLus) puis `publiees` (sansDoublon) : un lien sans libellé, un diffuseur sans nom sont écartés."""
    from importer_publication_donnees import lues, publiees
    p1 = {"url": "https://exemple.fr/p1", "label": "P1", "kind": "inconnu", "etat": "ok"}
    assert lues("perso", [{"url": "https://exemple.fr/x"}, p1, None]) == [(1, {"url": "https://exemple.fr/p1", "label": "P1"})]
    assert lues("diffuseur", [{"name": "Sans adresse"}, {"name": "N", "url": "https://exemple.fr/n", "region": "BE", "ethics": "inconnue", "x": 1},
                              {"name": "M", "url": "https://exemple.fr/m", "region": 3, "ethics": "avoid"}]) ==         [(1, {"name": "N", "url": "https://exemple.fr/n", "region": "BE"}), (2, {"name": "M", "url": "https://exemple.fr/m", "ethics": "avoid"})]
    p = publiees("a", "lien", [{"url": "https://exemple.fr/x", "label": "X"}, {"url": "https://exemple.fr/x", "label": "Y"},
                               {"url": "https://exemple.fr/x", "label": "BE", "region": "BE"}, "pas un lien"])
    assert [(i, x["rang"], x["label"]) for i, x in p] == [(0, 0, "X"), (2, 1, "BE")]


def test_r3_un_diffuseur_retire_ou_importe_apres_un_doublon_se_juge_sur_son_rang_publie(corpus):
    """Deux diffuseurs de même adresse : le second est caché ; `Netflix` est au rang 1 publié."""
    a = {"name": "Prime", "url": "https://exemple.fr/p"}
    fiche_avec(corpus, "b", watchProviders=[a, {"name": "Cine+ via Prime", "url": a["url"]}, {"name": "Netflix", "url": "https://exemple.fr/n"}])
    ecrire(corpus / "recos" / SRC / "c2.json", {**lire(corpus / "recos" / SRC / "c2.json"),
                                                "watchProviders": [{"label": "Prime", "url": a["url"]}, {"label": "Netflix", "url": "https://exemple.fr/n"}]})
    n = lien("b", "diffuseur", 1, "https://exemple.fr/n", name="Netflix")
    r = ip.appliquer(plan(imp("liens", n["id"], {"champ": "rang", "avant": 1, "apres": 1}, {"champ": "ethics", "apres": "avoid"})), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["watchProviders"][2] == {"name": "Netflix", "url": "https://exemple.fr/n", "ethics": "avoid"}
    assert r["ecrits"] == [f"liens {n['id']} ethics"] and r["dejaFaits"] == [f"liens {n['id']} rang"]
    ip.appliquer(plan(retirer({**n, "ethics": "avoid"})), contenu=corpus, source=SRC)
    assert [x["name"] for x in lire(corpus / "items" / SRC / "b.json")["watchProviders"]] == ["Prime", "Cine+ via Prime"]


def test_r3_la_creation_d_un_lien_prend_son_rang_publie_parmi_les_liens_lisibles(corpus):
    fiche_avec(corpus, "a", links=[L0, DOUBLON, L2])
    ip.appliquer(plan(creer_lien(lien("a", "lien", 1, L3["url"], label="L3"))), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "a.json")["links"] == [L0, DOUBLON, L3, L2]
    ip.appliquer(plan(creer_lien(lien("a", "lien", 3, "https://exemple.fr/4", label="L4"))), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "a.json")["links"][-1] == {"url": "https://exemple.fr/4", "label": "L4"}


@pytest.mark.parametrize("verdict", [
    retirer(lien("a", "lien", 0, L0["url"], label="L0")),
    creer_lien(lien("a", "lien", 2, L0["url"], label="L0")),
    imp("liens", lien("a", "lien", 0, L0["url"])["id"], {"champ": "label", "avant": "L0", "apres": "Z"}),
], ids=["retrait", "creation", "import"])
def test_r3_h14_vaut_pour_un_retrait_une_creation_et_un_import(corpus, verdict):
    """IP16 : deux liens lisibles sous la même clé ; le retrait du premier ferait réapparaître le second."""
    fiche_avec(corpus, "a", links=[L0, DOUBLON, L2])
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match=f"liens {verdict['cle']} : deux liens des données sous la même clé"):
        ip.appliquer(plan(verdict), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_f3_le_dernier_lien_retire_ote_la_cle_links(corpus):
    fiche_avec(corpus, "b", links=[L3])
    ip.appliquer(plan(retirer(lien("b", "lien", 0, L3["url"], label="L3"))), contenu=corpus, source=SRC)
    assert "links" not in lire(corpus / "items" / SRC / "b.json")


def test_f5_un_lien_a_retirer_introuvable_est_dit_et_un_rang_qui_suit_un_retrait_n_est_pas_un_champ_ecrit(corpus):
    p = [{"url": f"https://exemple.fr/p{i}", "label": f"P{i}"} for i in range(3)]
    fiche_avec(corpus, "b", customLinks=p)
    ecrire(corpus / "recos" / SRC / "c2.json", {**lire(corpus / "recos" / SRC / "c2.json"), "customLinks": p})
    liens = [lien("b", "perso", i, x["url"], label=x["label"]) for i, x in enumerate(p)]
    absent = lien("b", "lien", 0, "https://exemple.fr/z", label="Z")
    r = ip.appliquer(plan(retirer(liens[0]), imp("liens", liens[1]["id"], {"champ": "rang", "avant": 1, "apres": 0}),
                          imp("liens", liens[2]["id"], {"champ": "rang", "avant": 2, "apres": 1}), retirer(absent)), contenu=corpus, source=SRC)
    assert [x["label"] for x in lire(corpus / "items" / SRC / "b.json")["customLinks"]] == ["P1", "P2"]
    assert r["ecrits"] == [] and r["retires"] == [f"liens {liens[0]['id']}"]
    assert sorted(r["derives"]) == sorted(f"liens {x['id']} rang" for x in liens[1:])
    assert r["dejaFaits"] == [f"liens {absent['id']} introuvable (C5c)"]
    assert ip.appliquer(plan(retirer(absent, "C5e")), contenu=corpus, source=SRC)["dejaFaits"] == [f"liens {absent['id']} introuvable (C5e)"]


def test_r4_un_tmdb_change_avec_son_type_garde_s_ecrit_et_un_type_absent_apres_s_ote(corpus):
    """R-4 : l'écrivain passe `tmdbType` et `watchPage` à leur valeur d'après ; la règle de `tmdb` ne retire que le reste."""
    page = "https://www.themoviedb.org/movie/1/watch"
    fiche_avec(corpus, "b", externalIds={"tmdb": 1, "tmdbType": "movie", "watchPage": page})
    r = ip.appliquer(plan(imp("oeuvres", "b", {"champ": "externalIds", "avant": {"tmdb": 1, "tmdbType": "movie", "watchPage": page},
                                                "apres": {"tmdb": 2, "tmdbType": "movie", "watchPage": page}})), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["externalIds"] == {"tmdb": 2, "tmdbType": "movie", "watchPage": page}
    assert r["ecrits"] == ["oeuvres b externalIds"]
    ip.appliquer(plan(imp("oeuvres", "b", {"champ": "externalIds", "avant": {"tmdb": 2, "tmdbType": "movie", "watchPage": page}, "apres": {"tmdb": 3}})),
                 contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["externalIds"] == {"tmdb": 3}


@pytest.mark.parametrize(("apres", "isbns"), [
    ("9782253007029", "9782253007029 9782070360024"),  # dans la liste : il passe en tête
    ("9782843860010", None),                          # hors de la liste : elle s'efface
])
def test_isbn_un_isbn_change_par_l_import_emporte_sa_liste_isbns(corpus, apres, isbns):
    """« ISBN-MULTI A » (14/12/2026) : `isbns` n'est pas publié, donc l'import ne le dit jamais ; la règle de suite de
    `ecrire_oeuvre` le fait suivre `isbn`, comme `tmdb` emporte `tmdbType` (R-4)."""
    ids = {"isbn": "9782070360024", "isbns": "9782070360024 9782253007029"}
    fiche_avec(corpus, "b", externalIds=ids)
    r = ip.appliquer(plan(imp("oeuvres", "b", {"champ": "externalIds", "avant": {"isbn": ids["isbn"]}, "apres": {"isbn": apres}})),
                     contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["externalIds"] == {"isbn": apres, **({"isbns": isbns} if isbns else {})}
    assert r["ecrits"] == ["oeuvres b externalIds"]


def test_imp_t12_la_recuperation_garde_etat_et_verifie_le_d_un_lien_reecrit_et_un_lien_neuf_n_en_a_pas(corpus):
    """E7 (PRIMP-D6, A5b, 24/11/2026) : la liste finale part des liens de la fiche, état compris, et `ecrire_oeuvre`, qui
    l'écrit en valeur, le reporte aussi ; L2 change de rang, L0 de libellé, L3 est créé."""
    V = "2026-11-20T10:00:00.000Z"
    fiche_avec(corpus, "a", links=[{**L0, "etat": "ok", "verifieLe": V}, {**L2, "etat": "mort", "verifieLe": V}])
    l0, l2, l3 = lien("a", "lien", 0, L0["url"]), lien("a", "lien", 1, L2["url"]), lien("a", "lien", 2, L3["url"], label="L3")
    ip.appliquer(plan(imp("liens", l0["id"], {"champ": "label", "avant": "L0", "apres": "Zéro"}, {"champ": "rang", "avant": 0, "apres": 1}),
                      imp("liens", l2["id"], {"champ": "rang", "avant": 1, "apres": 0}), creer_lien(l3)), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "a.json")["links"] == [
        {**L2, "etat": "mort", "verifieLe": V}, {**L0, "label": "Zéro", "etat": "ok", "verifieLe": V}, L3]


# Revue de R4a, tour 1 (RV1-2, 7/12/2026) : `releaseDate`, publiée sur les œuvres depuis T6, passe par l'écrivain comme `year`.
def test_imp_rv1_2_une_oeuvre_datee_deja_la_ne_s_ecrit_pas_et_n_arrete_pas(corpus):
    fiche_avec(corpus, "b", releaseDate="2027-03-01")
    avant = octets(corpus)
    r = ip.appliquer(plan(imp("oeuvres", "b", {"champ": "releaseDate", "avant": "2026-01-01", "apres": "2027-03-01"})), contenu=corpus, source=SRC)
    assert octets(corpus) == avant and r["ecrits"] == [] and r["dejaFaits"] == ["oeuvres b releaseDate"]


def test_imp_rv1_2_une_date_changee_s_ecrit_sur_la_fiche_et_sa_carte(corpus):
    fiche_avec(corpus, "b", releaseDate="2027-03-01")
    r = ip.appliquer(plan(imp("oeuvres", "b", {"champ": "releaseDate", "avant": "2027-03-01", "apres": "2027-06-15"})), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["releaseDate"] == lire(corpus / "recos" / SRC / "c2.json")["releaseDate"] == "2027-06-15"
    assert r["ecrits"] == ["oeuvres b releaseDate"]


def test_imp_rv1_2_une_oeuvre_datee_neuve_est_creee_avec_sa_date_puis_deja_la(corpus):
    o = {"id": "neuve", "title": "Neuve", "types": ["film"], "releaseDate": "2027-03-01"}
    ip.appliquer(plan(creer("oeuvres", "neuve", o)), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "neuve.json")["releaseDate"] == "2027-03-01"
    avant = octets(corpus)
    assert ip.appliquer(plan(creer("oeuvres", "neuve", o)), contenu=corpus, source=SRC)["crees"] == []
    assert octets(corpus) == avant
