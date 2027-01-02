"""L'écrivain des données de travail de la récupération (plan PR-07v § 4.6.4, étapes 3 et 5 ; § 7.9 ; PR-07v-6).

`tools/importer_publication.py` applique un plan d'import (`imports/<n>.json`, écrit par `src/publieur/recuperer.ts`)
champ par champ, en comparant avant d'écrire : une valeur déjà à l'après n'est pas réécrite, une valeur qui n'est ni
l'avant ni l'après arrête tout, avant la première écriture. Les tables de l'application et des identifiants (IP1 à
IP19, ID0 à ID5) sont au journal du plan, § 25.1.0. Les attendus sont écrits à la main (F6) ; la fixture du plan est
celle qu'écrit le TypeScript (F1, `tests/publieur/planImportFixture.test.ts`). Le registre et la ligne de commande :
`tests/test_importer_publication_registre.py`.
"""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

import importer_publication as ip

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "publieur"
VECTEURS = Path(__file__).resolve().parents[1] / "src" / "lib" / "catalog" / "vecteurs-canonique.json"
SRC = "un"
L0 = {"url": "https://exemple.fr/1", "label": "L0"}
L1 = {"url": "https://exemple.fr/2", "label": "L1"}


def ecrire(p: Path, doc: dict) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes((json.dumps(doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    return p


def lire(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


@pytest.fixture
def corpus(tmp_path, monkeypatch, role_pipeline):
    return construire_corpus(tmp_path, monkeypatch)


def construire_corpus(tmp_path: Path, monkeypatch) -> Path:
    """Le corpus de L(0) de `tests/catalog/lignesFixture.ts`, pour les entités que jouent les tests, sous `tmp_path`."""
    import common
    c = tmp_path / "content"
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    for nom, sous in (("ITEMS_DIR", "items"), ("MENTIONS_DIR", "mentions"), ("RECOS_DIR", "recos")):
        monkeypatch.setattr(common, nom, c / sous)
    ecrire(c / "sources" / f"{SRC}.json", {"id": SRC, "title": "Un", "tagline": "Avant", "lang": "fr"})
    for g in ("e1", "e2"):
        ecrire(c / "episodes" / SRC / f"{g}.json", {"guid": g, "sourceId": SRC, "title": f"Épisode {g}", "date": "2021-02-14",
                                                     "audioUrl": "https://exemple.fr/a.mp3"})
    ecrire(c / "items" / SRC / "a.json", {"id": "a", "schemaVersion": 1, "title": "Œuvre a", "types": ["film"],
                                          "aliases": ["A"], "links": [L0, L1]})
    for i in ("b", "c"):
        ecrire(c / "items" / SRC / f"{i}.json", {"id": i, "schemaVersion": 1, "title": f"Œuvre {i}", "types": ["film"]})
    for cid, iid, g in (("c1", "a", "e1"), ("c2", "b", "e2")):
        ecrire(c / "mentions" / SRC / f"{cid}.json", {"id": cid, "schemaVersion": 1, "itemId": iid, "kind": "reco",
                                                      "status": "validated", "sourceRef": {"sourceId": SRC, "episodeGuid": g}})
        ecrire(c / "recos" / SRC / f"{cid}.json", {"id": cid, "sourceId": SRC, "episodeGuid": g, "title": f"Œuvre {iid}",
                                                   "types": ["film"], "kind": "reco", "status": "validated"})
    ecrire(c / "redirections-oeuvres.json", {f"/{SRC}/oeuvre/vieille": f"/{SRC}/oeuvre/a"})
    return c


def plan(*verdicts: dict, evenements: list | None = None) -> dict:
    return {"v": 1, "numero": 42, "envoiId": "E" * 21 + "A", "lotSha256": "0" * 64, "type": "lot", "motif": "publication",
            "classe": "J3", "genre": "conflit-retraits", "verdicts": list(verdicts), "evenements": evenements or [], "basculent": []}


def imp(table: str, cle: str, *champs: dict, ligne: str = "C1", marquer: bool = False) -> dict:
    return {"table": table, "cle": cle, "ligne": ligne, "quoi": "importer", "champs": list(champs), "dejaFaits": [], "marquer": marquer}


def lien(oeuvre: str, liste: str, rang: int, url: str, **plus) -> dict:
    return {"id": ip.cle_lien(oeuvre, liste, url, plus.get("region")), "oeuvreId": oeuvre, "liste": liste, "rang": rang, "url": url, **plus}


def octets(c: Path) -> dict[str, bytes]:
    return {p.relative_to(c).as_posix(): p.read_bytes() for p in sorted(c.rglob("*")) if p.is_file()}


# ===== F2 : la clé d'un lien, la règle du TS rejouée sur ses vecteurs ============================

def test_cle_lien_redonne_les_vecteurs_k01_et_k02_du_typescript():
    cas = [v for v in json.loads(VECTEURS.read_text(encoding="utf-8")) if v["genre"] == "cle"]
    assert [v["id"] for v in cas] == ["K01", "K02"]
    for v in cas:
        e = json.loads(v["entree"])
        assert ip.cle_lien(e["oeuvreId"], e["liste"], e["url"], e.get("region")) == v["cle"]


# ===== IMP-P5 (F1) : le plan du TS, lu et appliqué ===============================================

def test_imp_p5_le_plan_ecrit_par_le_ts_se_lit_et_s_applique_liens_a_retirer_compris(corpus):
    p = ip.lire_plan(FIXTURES / "plan-import.json")
    r = ip.appliquer(p, contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["title"] == "Œuvre B corrigée"
    assert lire(corpus / "items" / SRC / "b.json")["year"] == 1999
    assert lire(corpus / "recos" / SRC / "c2.json")["title"] == "Œuvre B corrigée"  # le miroir
    assert lire(corpus / "items" / SRC / "a.json")["links"] == [L0, {"url": "https://exemple.fr/3", "label": "L1"}]
    assert lire(corpus / "mentions" / SRC / "c1.json")["quote"] == lire(corpus / "recos" / SRC / "c1.json")["quote"] == "Une phrase."
    assert sorted(r["ecrits"]) == ["citations c1 quote", "oeuvres b title", "oeuvres b year"]
    assert r["retires"] == ["liens bcd9ff2bed790be1"] and r["crees"] == ["liens 14a0ecb777adda61"]
    avant = octets(corpus)
    r2 = ip.appliquer(p, contenu=corpus, source=SRC)
    assert octets(corpus) == avant
    assert r2["ecrits"] == r2["crees"] == r2["retires"] == []
    assert sorted(r2["dejaFaits"]) == ["citations c1 quote", "liens 14a0ecb777adda61", "liens bcd9ff2bed790be1 introuvable (C5c)", "oeuvres b title",
                                       "oeuvres b year"]


@pytest.mark.parametrize("defaut", ["renomme", "en-trop", "v2", "verdicts", "evenements"])
def test_imp_p5_un_plan_hors_de_sa_forme_est_refuse(tmp_path, defaut):
    p = lire(FIXTURES / "plan-import.json")
    if defaut == "renomme":
        p["verdict"] = p.pop("verdicts")
    elif defaut == "en-trop":
        p["autre"] = 1
    elif defaut == "v2":
        p["v"] = 2
    elif defaut == "verdicts":
        p["verdicts"][0].pop("quoi")
    else:
        p["evenements"] = [{"rang": 0, "type": "fusionner", "id": "x"}]
    with pytest.raises(ip.PlanIllisible, match=r"imports/42\.json"):
        ip.lire_plan(ecrire(tmp_path / "imports" / "42.json", p))


# ===== IMP-P1 : chaque table, champ par champ =====================================================

def test_imp_p1_les_champs_d_oeuvre_vont_par_ecrire_oeuvre_sur_la_fiche_et_ses_miroirs(corpus):
    ids = {"tmdb": 31011, "tmdbType": "movie"}
    r = ip.appliquer(plan(imp("oeuvres", "a", {"champ": "creator", "apres": "Jaco"}, {"champ": "types", "avant": ["film"], "apres": ["film", "serie"]},
                              {"champ": "externalIds", "apres": ids}, {"champ": "linkOverrides", "apres": {"Deezer": "https://exemple.fr/d"}})),
                     contenu=corpus, source=SRC)
    f, carte = lire(corpus / "items" / SRC / "a.json"), lire(corpus / "recos" / SRC / "c1.json")
    assert (f["creator"], f["types"], f["externalIds"], f["linkOverrides"]) == ("Jaco", ["film", "serie"], ids, {"Deezer": "https://exemple.fr/d"})
    assert (carte["creator"], carte["types"], carte["externalIds"]) == ("Jaco", ["film", "serie"], {"tmdb": "31011", "tmdbType": "movie"})
    assert f["aliases"] == ["A"] and len(r["ecrits"]) == 4


def test_imp_p1_citation_episode_source_et_redirection(corpus):
    r = ip.appliquer(plan(
        imp("citations", "c1", {"champ": "kind", "avant": "reco", "apres": "citation"}, {"champ": "guestWork", "apres": True},
            {"champ": "note", "apres": "N"}, {"champ": "timestamp", "apres": "00:01:02"}),
        imp("episodes", "e1", {"champ": "title", "avant": "Épisode e1", "apres": "Un"}, {"champ": "date", "avant": "2021-02-14T00:00:00.000Z",
                                                                                          "apres": "2021-03-01T00:00:00.000Z"}),
        imp("sources", SRC, {"champ": "tagline", "avant": "Avant", "apres": "Après"}),
        imp("redirections", "vieille", {"champ": "vers", "avant": "a", "apres": "b"}),
        {"table": "redirections", "cle": "autre", "ligne": "C9", "quoi": "creer", "creer": {"de": "autre", "vers": "c"}, "marquer": False},
    ), contenu=corpus, source=SRC)
    m, carte = lire(corpus / "mentions" / SRC / "c1.json"), lire(corpus / "recos" / SRC / "c1.json")
    assert (m["kind"], m["guestWork"], m["note"], m["sourceRef"]["timestamp"]) == ("citation", True, "N", "00:01:02")
    assert (carte["kind"], carte["guestWork"], carte["note"], carte["timestamp"]) == ("citation", True, "N", "00:01:02")
    e = lire(corpus / "episodes" / SRC / "e1.json")
    assert (e["title"], e["date"], e["audioUrl"]) == ("Un", "2021-03-01", "https://exemple.fr/a.mp3")
    assert lire(corpus / "sources" / f"{SRC}.json") == {"id": SRC, "title": "Un", "tagline": "Après", "lang": "fr"}
    assert lire(corpus / "redirections-oeuvres.json") == {f"/{SRC}/oeuvre/autre": f"/{SRC}/oeuvre/c", f"/{SRC}/oeuvre/vieille": f"/{SRC}/oeuvre/b"}
    assert len(r["ecrits"]) == 8 and r["crees"] == ["redirections autre"]


def test_imp_p1_un_lien_change_de_libelle_et_de_rang(corpus):
    """Le lien 2 monte au rang 0 avec un autre libellé ; le lien 1 descend au rang 1 (C1 sur ses deux rangs)."""
    l0, l1 = lien("a", "lien", 0, L0["url"]), lien("a", "lien", 1, L1["url"])
    ip.appliquer(plan(imp("liens", l0["id"], {"champ": "rang", "avant": 0, "apres": 1}),
                      imp("liens", l1["id"], {"champ": "rang", "avant": 1, "apres": 0}, {"champ": "label", "avant": "L1", "apres": "Deux"},
                          {"champ": "kind", "apres": "info"})), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "a.json")["links"] == [{**L1, "label": "Deux", "kind": "info"}, L0]


# ===== IMP-P2 : ni l'avant ni l'après, arrêt, rien d'écrit ========================================

@pytest.mark.parametrize("verdict", [
    imp("oeuvres", "b", {"champ": "title", "avant": "Autre", "apres": "Neuf"}),
    imp("citations", "c1", {"champ": "quote", "avant": "Q", "apres": "R"}),
    imp("episodes", "e1", {"champ": "date", "avant": "2020-01-01T00:00:00.000Z", "apres": "2021-03-01T00:00:00.000Z"}),
    imp("redirections", "vieille", {"champ": "vers", "avant": "c", "apres": "b"}),
], ids=["oeuvre", "citation", "episode", "redirection"])
def test_imp_p2_une_valeur_ni_avant_ni_apres_arrete_avant_toute_ecriture(corpus, verdict):
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match="ni l’avant ni l’après"):
        ip.appliquer(plan(imp("oeuvres", "a", {"champ": "title", "avant": "Œuvre a", "apres": "Écrite d'abord ?"}), verdict),
                     contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_imp_p2_c8_ecrit_l_apres_quelle_que_soit_la_valeur_actuelle(corpus):
    r = ip.appliquer(plan(imp("oeuvres", "b", {"champ": "title", "apres": "Neuf", "avantActuel": True}, ligne="C8")), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "b.json")["title"] == "Neuf" and r["ecrits"] == ["oeuvres b title"]


def test_imp_p2_c8_tel_que_le_ts_l_ecrit_un_episode_une_citation_et_un_lien_deja_a_leurs_cles_de_ligne(corpus):
    """R-1 : `conflit.ts` émet toutes les clés de A (sauf celle de la table), chacune en `avantActuel` ; `sourceId`,
    `itemId`, `episodeGuid`, `oeuvreId`, `liste` et `url` n'ont pas d'écrivain, mais ils valent déjà l'après : rien."""
    import traiter_nouveaux_episodes as tne
    p = ip.lire_plan(FIXTURES / "plan-import-c8.json")
    assert [(v["ligne"], v["table"]) for v in p["verdicts"]] == [("C8", "episodes"), ("C8", "liens"), ("C8", "citations")]
    ecrire(corpus / "episodes" / SRC / "e5.json", {"guid": "e5", "sourceId": SRC, "title": "Autre", "date": "2021-02-14"})
    ecrire(corpus / "items" / SRC / "a.json", {**lire(corpus / "items" / SRC / "a.json"), "links": [L0, L1, {"url": "https://exemple.fr/9", "label": "Autre"}]})
    ecrire(corpus / "mentions" / SRC / "c5.json", {"id": "c5", "schemaVersion": 1, "itemId": "b", "kind": "reco", "status": "draft",
                                                   "sourceRef": {"sourceId": SRC, "episodeGuid": "e5"}})
    ecrire(corpus / "recos" / SRC / "c5.json", {"id": "c5", "sourceId": SRC, "episodeGuid": "e5", "title": "Œuvre b", "types": ["film"],
                                                "kind": "reco", "status": "draft"})
    r = ip.appliquer(p, contenu=corpus, source=SRC)
    assert lire(corpus / "episodes" / SRC / "e5.json")["title"] == "Cinq"
    assert lire(corpus / "items" / SRC / "a.json")["links"][2] == {"url": "https://exemple.fr/9", "label": "L2"}
    assert (lire(corpus / "mentions" / SRC / "c5.json")["quote"], lire(corpus / "mentions" / SRC / "c5.json")["status"]) == ("Q5", "validated")
    assert lire(corpus / "recos" / SRC / "c5.json")["quote"] == "Q5"
    assert sorted(r["ecrits"]) == ["citations c5 quote", "citations c5 status", "episodes e5 title", "liens 85cb0764019795b8 label"]
    assert sorted(x for x in r["dejaFaits"] if x.startswith("episodes")) == ["episodes e5 date", "episodes e5 sourceId"]
    assert sorted(x for x in r["dejaFaits"] if x.startswith("citations")) == ["citations c5 episodeGuid", "citations c5 itemId", "citations c5 kind",
                                                                                 "citations c5 sourceId"]
    assert sorted(x for x in r["dejaFaits"] if x.startswith("liens")) == [f"liens 85cb0764019795b8 {c}" for c in ("liste", "oeuvreId", "rang", "url")]
    assert r["marques"] == ["e5"] and tne.load_state(SRC)["finalized"] == ["e5"]


def test_imp_p2_c8_un_champ_sans_ecrivain_qui_differe_de_l_apres_arrete_toujours(corpus):
    """IP6 : jugé d'abord, puis arrêté s'il faudrait l'écrire : `sourceId` d'un épisode, `itemId` d'une citation."""
    avant = octets(corpus)
    for v, message in ((imp("episodes", "e2", {"champ": "sourceId", "apres": "autre", "avantActuel": True}, ligne="C8"), "episodes e2 sourceId : sans écrivain"),
                       (imp("citations", "c2", {"champ": "itemId", "apres": "a", "avantActuel": True}, ligne="C8"), "citations c2 itemId : sans écrivain")):
        with pytest.raises(ip.Arret, match=message):
            ip.appliquer(plan(v), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


# ===== IMP-P6 : créer depuis la ligne publique, marquer finalisé ==================================

def creer(table: str, cle: str, ligne: dict, marquer: bool = False, c: str = "C9") -> dict:
    return {"table": table, "cle": cle, "ligne": c, "quoi": "creer", "creer": ligne, "marquer": marquer}


def test_imp_p6_une_oeuvre_ses_liens_un_episode_et_une_citation_crees_depuis_leurs_lignes(corpus):
    import traiter_nouveaux_episodes as tne
    o = {"id": "neuve", "title": "Neuve", "types": ["livre"], "year": 2001, "externalIds": {"isbn": "123"}}
    e = {"guid": "e9", "sourceId": SRC, "title": "Neuf", "date": "2022-01-02T00:00:00.000Z", "vignettes": {"mq": {"nom": "x", "sha256": "1" * 64}}}
    c = {"id": "un-0009", "itemId": "neuve", "sourceId": SRC, "episodeGuid": "e9", "kind": "reco", "status": "validated", "quote": "Q",
         "timestamp": "00:00:09", "guestWork": True}
    p1, p2 = lien("neuve", "perso", 0, "https://exemple.fr/p", label="P"), lien("neuve", "lien", 0, "https://exemple.fr/l", label="L")
    r = ip.appliquer(plan(creer("episodes", "e9", e, marquer=True), creer("oeuvres", "neuve", o), creer("liens", p1["id"], p1),
                          creer("liens", p2["id"], p2), creer("citations", "un-0009", c)), contenu=corpus, source=SRC)
    fiche = lire(corpus / "items" / SRC / "neuve.json")
    assert fiche == {"id": "neuve", "schemaVersion": 1, "title": "Neuve", "types": ["livre"], "year": 2001, "externalIds": {"isbn": "123"},
                     "links": [{"url": "https://exemple.fr/l", "label": "L"}], "customLinks": [{"url": "https://exemple.fr/p", "label": "P"}]}
    assert lire(corpus / "episodes" / SRC / "e9.json") == {"guid": "e9", "sourceId": SRC, "title": "Neuf", "date": "2022-01-02"}
    assert lire(corpus / "mentions" / SRC / "un-0009.json") == {"id": "un-0009", "schemaVersion": 1, "itemId": "neuve", "kind": "reco", "status": "validated",
                                                          "quote": "Q", "guestWork": True,
                                                          "sourceRef": {"sourceId": SRC, "episodeGuid": "e9", "timestamp": "00:00:09"}}
    carte = lire(corpus / "recos" / SRC / "0009.json")
    assert (carte["title"], carte["types"], carte["year"], carte["externalIds"], carte["timestamp"]) == ("Neuve", ["livre"], 2001, {"isbn": "123"}, "00:00:09")
    etat = tne.load_state(SRC)
    assert (etat["finalized"], etat["published"]) == (["e9"], [])
    assert r["marques"] == ["e9"] and r["derives"] == ["episodes e9 vignettes"] and len(r["crees"]) == 5
    avant = octets(corpus)
    assert ip.appliquer(plan(creer("episodes", "e9", e, marquer=True), creer("oeuvres", "neuve", o), creer("liens", p1["id"], p1),
                             creer("citations", "un-0009", c)), contenu=corpus, source=SRC)["crees"] == []
    assert octets(corpus) == avant


def test_sig_d8_le_signalement_calcule_ne_s_ecrit_jamais_et_la_reprise_ne_s_arrete_pas(corpus):
    """SIG-D8 : `creatorFlag` (posé, changé, retiré, ou sur une œuvre neuve) est noté, jamais écrit ; le reste l'est."""
    ancien = {"situation": "s0", "source": "https://exemple.fr/s", "severity": "accusation"}
    neuf = {**ancien, "situation": "s1"}
    o = {"id": "neuve", "title": "Neuve", "types": ["livre"], "creatorFlag": neuf}
    p = plan(imp("oeuvres", "a", {"champ": "creatorFlag", "apres": neuf}, {"champ": "title", "avant": "Œuvre a", "apres": "A"}),
             imp("oeuvres", "b", {"champ": "creatorFlag", "avant": ancien, "apres": neuf}),
             imp("oeuvres", "c", {"champ": "creatorFlag", "avant": ancien}), creer("oeuvres", "neuve", o))
    c_avant = (corpus / "items" / SRC / "c.json").read_bytes()
    r = ip.appliquer(p, contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "neuve.json") == {"id": "neuve", "schemaVersion": 1, "title": "Neuve", "types": ["livre"]}
    assert lire(corpus / "items" / SRC / "a.json")["title"] == "A" and "creatorFlag" not in lire(corpus / "items" / SRC / "a.json")
    assert (corpus / "items" / SRC / "c.json").read_bytes() == c_avant
    assert (r["ecrits"], r["crees"]) == (["oeuvres a title"], ["oeuvres neuve"])
    assert sorted(r["derives"]) == [f"oeuvres {i} creatorFlag" for i in ("a", "b", "c", "neuve")]
    avant = octets(corpus)
    r2 = ip.appliquer(p, contenu=corpus, source=SRC)
    assert octets(corpus) == avant and r2["ecrits"] == r2["crees"] == []
    assert sorted(r2["dejaFaits"]) == ["oeuvres a title", "oeuvres neuve"]
    # Seul ce champ est ignoré : une fiche déjà là qui diffère aussi par un autre arrête toujours.
    with pytest.raises(ip.Arret, match="oeuvres neuve : déjà dans les données, autrement"):
        ip.appliquer(plan(creer("oeuvres", "neuve", {**o, "title": "Autre"})), contenu=corpus, source=SRC)


def test_imp_p6_un_episode_present_non_public_c8_est_marque_finalise_une_fois(corpus):
    import traiter_nouveaux_episodes as tne
    v = imp("episodes", "e2", {"champ": "title", "apres": "Deux", "avantActuel": True}, ligne="C8", marquer=True)
    assert ip.appliquer(plan(v), contenu=corpus, source=SRC)["marques"] == ["e2"]
    assert ip.appliquer(plan(v), contenu=corpus, source=SRC)["marques"] == []
    assert tne.load_state(SRC)["finalized"] == ["e2"]


def test_imp_p6_une_entite_a_creer_deja_la_autrement_arrete(corpus):
    with pytest.raises(ip.Arret, match="oeuvres b : déjà dans les données, autrement"):
        ip.appliquer(plan(creer("oeuvres", "b", {"id": "b", "title": "Autre", "types": ["film"]})), contenu=corpus, source=SRC)


# ===== IMP-P7 : retirer un lien (DV-07v-5 B) ======================================================

def test_imp_p7_un_lien_perso_retire_de_la_fiche_et_des_cartes_les_autres_dans_leur_ordre(corpus):
    perso = [{"url": f"https://exemple.fr/p{i}", "label": f"P{i}"} for i in range(3)]
    fiche = lire(corpus / "items" / SRC / "a.json")
    ecrire(corpus / "items" / SRC / "a.json", {**fiche, "customLinks": [{**perso[0], "etat": "ok"}, {**perso[1], "verifieLe": "2026-11-01"}, perso[2]]})
    ecrire(corpus / "recos" / SRC / "c1.json", {**lire(corpus / "recos" / SRC / "c1.json"), "customLinks": perso})
    v = {"table": "liens", "cle": "", "ligne": "C5c", "quoi": "retirer-lien", "avant": lien("a", "perso", 1, perso[1]["url"], label="P1")}
    v["cle"] = v["avant"]["id"]
    r = ip.appliquer(plan(v), contenu=corpus, source=SRC)
    assert lire(corpus / "items" / SRC / "a.json")["customLinks"] == [{**perso[0], "etat": "ok"}, perso[2]]
    assert lire(corpus / "recos" / SRC / "c1.json")["customLinks"] == [perso[0], perso[2]]
    assert r["retires"] == [f"liens {v['cle']}"]
    avant = octets(corpus)
    assert ip.appliquer(plan(v), contenu=corpus, source=SRC)["retires"] == [] and octets(corpus) == avant


def test_imp_p7_un_lien_autre_que_l_avant_arrete_sans_rien_ecrire(corpus):
    autre = copy.deepcopy(lien("a", "lien", 1, L1["url"], label="Autre"))
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match=f"liens {autre['id']}"):
        ip.appliquer(plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"}),
                          {"table": "liens", "cle": autre["id"], "ligne": "C5c", "quoi": "retirer-lien", "avant": autre}), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


# ===== H7, H14, les dérivés et les verdicts qui ne s'écrivent pas =================================

@pytest.mark.parametrize("verdict, message", [
    (imp("citations", "c1", {"champ": "itemId", "avant": "a", "apres": "b"}), "citations c1 itemId : sans écrivain"),
    (imp("sources", SRC, {"champ": "theme", "apres": {"colors": {}}}), "sources un theme : sans écrivain"),
    (creer("sources", "deux", {"id": "deux", "title": "Deux"}), "sources deux : sans écrivain"),
    (imp("oeuvres", "zz", {"champ": "title", "avant": "x", "apres": "y"}), "oeuvres zz : absente des données"),
    ({"table": "oeuvres", "cle": "a", "ligne": "C2", "quoi": "conflit", "champs": ["title"]}, "oeuvres a : verdict C2"),
], ids=["itemId", "theme", "source-neuve", "absente", "conflit"])
def test_h7_un_champ_sans_ecrivain_ou_un_verdict_qui_ne_s_ecrit_pas_arrete(corpus, verdict, message):
    avant = octets(corpus)
    with pytest.raises(ip.Arret, match=message):
        ip.appliquer(plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"}), verdict), contenu=corpus, source=SRC)
    assert octets(corpus) == avant


def test_h14_deux_liens_des_donnees_sous_la_meme_cle_arretent(corpus):
    ecrire(corpus / "items" / SRC / "a.json", {**lire(corpus / "items" / SRC / "a.json"), "links": [L0, L0]})
    l0 = lien("a", "lien", 0, L0["url"])
    with pytest.raises(ip.Arret, match=f"liens {l0['id']} : deux liens des données"):
        ip.appliquer(plan(imp("liens", l0["id"], {"champ": "label", "avant": "L0", "apres": "Z"})), contenu=corpus, source=SRC)


def test_les_verdicts_sans_ecriture_et_les_vignettes_ne_touchent_rien(corpus):
    avant = octets(corpus)
    r = ip.appliquer(plan({"table": "oeuvres", "cle": "d", "ligne": "C5a", "quoi": "evenement"},
                          {"table": "oeuvres", "cle": "d", "ligne": "C5b", "quoi": "sans-effet", "horsCorriger": False},
                          {"table": "oeuvres", "cle": "a", "ligne": "C6", "quoi": "rien"},
                          imp("episodes", "e1", {"champ": "vignettes", "apres": {"mq": {"nom": "x", "sha256": "1" * 64}}})), contenu=corpus, source=SRC)
    assert octets(corpus) == avant and r["derives"] == ["episodes e1 vignettes"] and r["ecrits"] == []
