"""Tests de `tools/ecrire_oeuvre.py` — la commande qui écrit l'œuvre (PR-MC-outils-2, 2a).

`02` § 8 de la documentation de la V2 [D O2 A] : la fiche (`items/`) est
propriétaire des champs d'œuvre, chaque carte (`recos/`) en est un miroir. La
commande applique des CHANGEMENTS à la fiche, puis aux cartes de l'œuvre : la
fiche réunit ce que toutes ses cartes lui ont apporté. Une graphie remplacée
devient un autre nom de l'œuvre (R-ID-4). Le « test des écrivains » des champs
d'œuvre est en fin de fichier.

Tout vit dans `tmp_path` : `common.ITEMS_DIR`, `MENTIONS_DIR` et `RECOS_DIR` y sont redirigés.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import ecrire_oeuvre as eo
from ecrire_oeuvre import Liste
from requalifier_mention import ABSENT, VerrouAbsent
from review_lock import acquire_pipeline_lock

SOURCE = "demo-source"


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    import common

    content = tmp_path / "content"
    for sub in ("items", "mentions", "recos"):
        (content / sub / SOURCE).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "ITEMS_DIR", content / "items")
    monkeypatch.setattr(common, "MENTIONS_DIR", content / "mentions")
    monkeypatch.setattr(common, "RECOS_DIR", content / "recos")
    return content


def ecrire(p: Path, doc: dict) -> Path:
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return p


def lire(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def fiche(content: Path, iid: str = "abc12345", **plus) -> Path:
    return ecrire(content / "items" / SOURCE / f"{iid}.json", {
        "id": iid, "schemaVersion": 1, "title": "Mr. Nobody", "creator": "Jaco Van Dormael",
        "types": ["film"], "externalIds": {"tmdb": 31011, "tmdbType": "movie", "openlibrary": "OL1W"}, **plus})


def carte(content: Path, rid: str, *, iid: str | None = "abc12345", guid: str = "g1", **plus) -> Path:
    """Une carte et, si `iid`, sa mention (une carte publiée) ; le fichier ne porte pas l'id."""
    if iid is not None:
        ecrire(content / "mentions" / SOURCE / f"{rid}.json", {
            "id": rid, "itemId": iid, "kind": "reco", "status": "validated", "schemaVersion": 1,
            "sourceRef": {"sourceId": SOURCE, "episodeGuid": guid}})
    return ecrire(content / "recos" / SOURCE / f"{rid.split('-')[-1]}.json", {
        "id": rid, "sourceId": SOURCE, "episodeGuid": guid, "title": "Mr. Nobody",
        "creator": "Jaco Van Dormael", "types": ["film"], "kind": "reco", "status": "validated",
        "externalIds": {"tmdb": "31011", "tmdbType": "movie"}, **plus})


# ===== la variable et le verrou ================================================

def test_actif_ne_vaut_que_pour_1():
    assert eo.actif({eo.VARIABLE: "1"})
    assert not eo.actif({eo.VARIABLE: "0"})
    assert not eo.actif({})


def test_sans_verrou_rien_n_est_ecrit(corpus):
    p_f = fiche(corpus)
    avant = p_f.read_text(encoding="utf-8")
    with pytest.raises(VerrouAbsent, match="Écriture de l’œuvre refusée"):
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody"}, source_id=SOURCE)
    assert p_f.read_text(encoding="utf-8") == avant


# ===== les changements d'une carte corrigée ======================================

def test_champs_corriges_compare_chaque_identifiant_et_chaque_surcharge_a_part():
    disque = {"title": "T", "externalIds": {"tmdb": "1", "isbn": "x"}, "creator": "C", "linkOverrides": {"A": "https://a/"}}
    form = {"title": "T", "externalIds": {"tmdb": "2", "imdb": "tt1"}, "linkOverrides": {"B": "https://b/"}}
    assert eo.champs_corriges(disque, form) == {
        "creator": ABSENT, "externalIds.imdb": "tt1", "externalIds.isbn": ABSENT, "externalIds.tmdb": "2",
        "linkOverrides.A": ABSENT, "linkOverrides.B": "https://b/"}


def test_l_ordre_seul_des_types_ou_des_liens_n_est_pas_un_changement():
    """Le formulaire renvoie les types dans son ordre à lui : corriger autre chose
    ne doit pas changer le type principal de l'œuvre (son icône sur le site)."""
    wp = [{"label": "A", "url": "https://a/"}, {"label": "B", "url": "https://b/"}]
    disque = {"types": ["album", "musique"], "watchProviders": [*wp, "pas un lien"]}
    assert eo.champs_corriges(disque, {"types": ["musique", "album"], "watchProviders": wp[::-1]}) == {}


def test_les_listes_donnent_ce_qui_entre_et_ce_qui_sort():
    disque = {"types": ["album"], "customLinks": [{"label": "Site", "url": "https://a/"}, {"label": "X", "url": "https://x/"}]}
    form = {"types": ["album", "artiste"], "customLinks": [{"label": "Site officiel", "url": "https://a/"}]}
    assert eo.champs_corriges(disque, form) == {
        "types": Liste(("artiste",), ()),
        "customLinks": Liste(({"label": "Site officiel", "url": "https://a/"},), ("https://x/",))}


def test_changer_tmdb_ne_donne_que_ce_changement_la_commande_suit_chaque_copie():
    ids = {"tmdb": "31011", "tmdbType": "movie", "watchPage": "https://www.themoviedb.org/movie/31011/watch?locale=FR"}
    assert eo.champs_corriges({"externalIds": ids}, {"externalIds": {**ids, "tmdb": "1399"}}) == {
        "externalIds.tmdb": "1399"}


# ===== la commande ============================================================

def test_un_titre_corrige_va_sur_la_fiche_et_sur_toutes_ses_cartes_les_anciens_deviennent_d_autres_noms(corpus):
    p_f = fiche(corpus)
    p_1, p_2 = carte(corpus, "ubm-1"), carte(corpus, "ubm-2", guid="g2", title="Mister Nobody (2009)")
    p_autre = carte(corpus, "ubm-3", iid="zzz99999")
    autre_avant = p_autre.read_text(encoding="utf-8")
    with acquire_pipeline_lock():
        e = eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody"}, source_id=SOURCE, sauf=p_1)
    f = lire(p_f)
    assert f["title"] == "Mister Nobody"
    # R-ID-4 : le titre de la fiche ET celui d'une carte qui en différait restent d'autres noms.
    assert f["aliases"] == ["Mr. Nobody", "Mister Nobody (2009)"]
    assert e.fiche_ecrite and e.cartes_ecrites == (str(p_2),)
    assert lire(p_2)["title"] == "Mister Nobody"
    assert lire(p_1)["title"] == "Mr. Nobody", "la carte corrigée, c'est l'appelant qui l'écrit"
    assert p_autre.read_text(encoding="utf-8") == autre_avant
    # Le format des fiches : clés triées, deux espaces, fin de ligne (ADR 0009).
    assert p_f.read_text(encoding="utf-8") == json.dumps(f, ensure_ascii=False, indent=2, sort_keys=True) + "\n"


def test_revenir_a_un_ancien_nom_ne_le_garde_pas_en_double(corpus):
    p_f = fiche(corpus, aliases=["Mister Nobody", "Mr. Nobody"])
    carte(corpus, "ubm-1")
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody"}, source_id=SOURCE)
    assert lire(p_f)["aliases"] == ["Mr. Nobody"]


def test_les_changements_passent_d_une_forme_a_l_autre_sans_rien_perdre(corpus):
    p_f = fiche(corpus)
    p_1 = carte(corpus, "ubm-1")
    lien = {"label": "Site", "url": "https://mrnobody.example/", "logoUrl": "https://mrnobody.example/l.png"}
    diffuseur = {"label": "Arte", "url": "https://www.arte.tv/fr/videos/1", "ethics": "indie"}
    champs = {
        "creator": ABSENT,
        "types": Liste(("serie",)),
        "year": 2009,
        "externalIds.tmdb": "31012",
        "externalIds.tmdbType": ABSENT,
        "customLinks": Liste((lien,)),
        "watchProviders": Liste((diffuseur,)),
        "linkOverrides.JustWatch": "https://www.justwatch.com/fr/film/mr-nobody",
    }
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", champs, source_id=SOURCE)
    f, c = lire(p_f), lire(p_1)
    assert "creator" not in f and "creator" not in c
    assert f["types"] == c["types"] == ["film", "serie"]
    assert f["year"] == c["year"] == 2009
    # `tmdb` est un nombre sur la fiche, du texte sur la carte ; une clé que la carte ignore reste.
    assert f["externalIds"] == {"tmdb": 31012, "openlibrary": "OL1W"}
    assert c["externalIds"] == {"tmdb": "31012"}
    assert f["customLinks"] == c["customLinks"] == [lien]
    assert f["watchProviders"] == [{"name": "Arte", "url": "https://www.arte.tv/fr/videos/1", "ethics": "indie"}]
    assert c["watchProviders"] == [diffuseur]
    assert f["linkOverrides"] == c["linkOverrides"] == {"JustWatch": "https://www.justwatch.com/fr/film/mr-nobody"}


def test_la_fiche_garde_ce_que_ses_autres_cartes_lui_ont_apporte(corpus):
    """Corriger un diffuseur, ou ajouter un type, sur une carte ne retire de la
    fiche ni les autres diffuseurs, ni les autres types (`02` § 2.1)."""
    wp_fiche = [{"name": f"P{i}", "url": f"https://p{i}.example/", "ethics": "avoid"} for i in range(3)]
    p_f = fiche(corpus, types=["album", "musique"], watchProviders=wp_fiche)
    p_1 = carte(corpus, "ubm-1", types=["album"], watchProviders=[{"label": "P0", "url": "https://p0.example/"}])
    p_2 = carte(corpus, "ubm-2", types=["musique"])
    corrigee = {**lire(p_1), "types": ["album", "artiste"],
                "watchProviders": [{"label": "P zéro", "url": "https://p0.example/"}]}
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    f = lire(p_f)
    assert f["types"] == ["album", "musique", "artiste"]
    assert [w["url"] for w in f["watchProviders"]] == [w["url"] for w in wp_fiche]
    assert f["watchProviders"][0] == {"name": "P zéro", "url": "https://p0.example/", "ethics": "avoid"}
    assert lire(p_2)["types"] == ["musique", "artiste"]
    assert lire(p_2)["watchProviders"] == [{"label": "P zéro", "url": "https://p0.example/"}]


def test_un_type_deja_present_n_est_pas_ajoute_deux_fois_et_un_titre_inchange_ne_cree_aucun_nom(corpus):
    p_f = fiche(corpus, types=["film", "serie"])
    p_1 = carte(corpus, "ubm-1", types=["serie"])
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"types": Liste(("film",)), "title": "Mr. Nobody"}, source_id=SOURCE)
    assert lire(p_f)["types"] == ["film", "serie"] and "aliases" not in lire(p_f)
    assert lire(p_1)["types"] == ["serie", "film"]


def test_retirer_une_entree_l_enleve_des_deux_cotes_et_une_liste_vide_disparait(corpus):
    p_f = fiche(corpus, customLinks=[{"label": "Site", "url": "https://a.example/"}], externalIds={"tmdb": 1})
    p_1 = carte(corpus, "ubm-1", customLinks=[{"label": "Site", "url": "https://a.example/"}])
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"customLinks": Liste((), ("https://a.example/",)),
                                      "externalIds.tmdb": ABSENT}, source_id=SOURCE)
    assert "customLinks" not in lire(p_f) and "externalIds" not in lire(p_f)
    # Retirer `tmdb` emporte aussi son `tmdbType`, sur chaque copie qui l'avait.
    assert "customLinks" not in lire(p_1) and "externalIds" not in lire(p_1)


@pytest.mark.parametrize("champs, message", [
    ({"title": "  "}, "titre vide"),
    ({"types": Liste(("pas-un-type",))}, "type inconnu"),
    ({"types": Liste((), ("film",))}, "au moins un type"),
    ({"types": ["film"]}, "un changement de liste est attendu"),
    ({"year": 1066}, "année hors bornes"),
    ({"externalIds.tmdb": "abc"}, "tmdb invalide"),
    ({"externalIds.tmdb": "031011"}, "tmdb invalide"),
    ({"watchProviders": Liste(({"label": "X"},))}, "diffuseur sans libellé ou sans adresse"),
    ({"customLinks": Liste(({"url": "https://a/"},))}, "lien personnel sans libellé"),
    ({"linkOverrides.A": 3}, "surcharge invalide"),
    ({"aliases": ["x"]}, "champ hors de l’œuvre"),
    ({"title": ABSENT}, "ne se retire pas"),
    ({"creator": 3}, "créateur invalide"),
])
def test_une_valeur_refusee_n_ecrit_rien(corpus, champs, message):
    p_f, p_1 = fiche(corpus), carte(corpus, "ubm-1")
    avant = (p_f.read_text(encoding="utf-8"), p_1.read_text(encoding="utf-8"))
    with acquire_pipeline_lock(), pytest.raises(ValueError, match=message):
        eo.ecrire_oeuvre("abc12345", champs, source_id=SOURCE)
    assert (p_f.read_text(encoding="utf-8"), p_1.read_text(encoding="utf-8")) == avant


def test_une_carte_qui_perdrait_tous_ses_types_arrete_tout(corpus):
    p_f = fiche(corpus, types=["album", "musique"])
    carte(corpus, "ubm-1", types=["album", "musique"])
    p_2 = carte(corpus, "ubm-2", types=["album"])
    avant = p_f.read_text(encoding="utf-8")
    with acquire_pipeline_lock(), pytest.raises(ValueError, match="ubm-2 n'aurait plus aucun type"):
        eo.ecrire_oeuvre("abc12345", {"types": Liste((), ("album",))}, source_id=SOURCE)
    assert p_f.read_text(encoding="utf-8") == avant and lire(p_2)["types"] == ["album"]


def test_une_fiche_absente_ou_d_un_autre_identifiant_n_ecrit_rien(corpus):
    p_1 = carte(corpus, "ubm-1")
    avant = p_1.read_text(encoding="utf-8")
    with acquire_pipeline_lock():
        with pytest.raises(LookupError, match="fiche abc12345 absente"):
            eo.ecrire_oeuvre("abc12345", {"title": "X"}, source_id=SOURCE)
        ecrire(corpus / "items" / SOURCE / "abc12345.json", {"id": "autre", "title": "X", "types": ["film"]})
        with pytest.raises(ValueError, match="porte un autre identifiant"):
            eo.ecrire_oeuvre("abc12345", {"title": "Y"}, source_id=SOURCE)
    assert p_1.read_text(encoding="utf-8") == avant


@pytest.mark.parametrize("casser, message", [
    (lambda c: (c / "items" / SOURCE / "abc12345.json").write_text("{", encoding="utf-8"), "fiche abc12345 illisible"),
    (lambda c: (c / "mentions" / SOURCE / "ubm-1.json").write_text("{", encoding="utf-8"), "mention illisible"),
    (lambda c: (c / "recos" / SOURCE / "1.json").write_text("{", encoding="utf-8"), "carte illisible"),
    # Une fiche déjà hors du schéma (un `schemaVersion` faux) : la commande ne l'écrit pas.
    (lambda c: fiche(c, schemaVersion="un"), "fiche abc12345 refusée"),
])
def test_une_copie_illisible_ou_hors_du_schema_arrete_tout_avant_d_ecrire(corpus, casser, message):
    fiche(corpus)
    p_1 = carte(corpus, "ubm-1")
    p_2 = carte(corpus, "ubm-2")
    casser(corpus)
    avant = p_2.read_text(encoding="utf-8")
    with acquire_pipeline_lock(), pytest.raises(ValueError, match=message):
        eo.ecrire_oeuvre("abc12345", {"year": 2009}, source_id=SOURCE)
    assert p_2.read_text(encoding="utf-8") == avant
    assert p_1.exists()


class _DepotFragile(eo.DepotJson):
    """Le dépôt JSON, dont l'écriture d'une carte ou de la fiche échoue."""

    def __init__(self, casse: str):
        object.__setattr__(self, "casse", casse)

    def ecrire_fiche(self, source_id, item_id, doc):
        if self.casse == "fiche":
            raise OSError("disque plein")
        return super().ecrire_fiche(source_id, item_id, doc)

    def ecrire_carte(self, chemin, doc):
        raise OSError("disque plein")


def test_une_carte_qui_echoue_apres_la_fiche_est_une_correction_partielle(corpus):
    fiche(corpus)
    carte(corpus, "ubm-1")
    with acquire_pipeline_lock():
        with pytest.raises(eo.CorrectionPartielle, match=r"carte 1\.json non écrite : disque plein"):
            eo.ecrire_oeuvre("abc12345", {"year": 2009}, source_id=SOURCE, depot=_DepotFragile("carte"))
        # Rien d'écrit avant l'échec : une erreur ordinaire, pas une correction partielle.
        with pytest.raises(OSError) as erreur:
            eo.ecrire_oeuvre("abc12345", {"year": 2010}, source_id=SOURCE, depot=_DepotFragile("fiche"))
        assert not isinstance(erreur.value, eo.CorrectionPartielle)
        fiche(corpus, year=2010)
        with pytest.raises(OSError) as erreur:
            eo.ecrire_oeuvre("abc12345", {"year": 2010}, source_id=SOURCE, depot=_DepotFragile("carte"))
        assert not isinstance(erreur.value, eo.CorrectionPartielle)


def test_rejouer_la_commande_n_ecrit_plus_rien(corpus):
    fiche(corpus)
    carte(corpus, "ubm-1")
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody"}, source_id=SOURCE)
        e = eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody"}, source_id=SOURCE)
    assert not e.fiche_ecrite and e.cartes_ecrites == ()


def test_l_index_ne_relit_qu_un_fichier_change(corpus, monkeypatch):
    import common
    import depot_oeuvres

    # Les fichiers du test viennent d'être écrits : ils ne sont pas « récents » ici.
    monkeypatch.setattr(depot_oeuvres, "RECENT_NS", 0)
    fiche(corpus)
    carte(corpus, "ubm-1")
    carte(corpus, "ubm-2", iid="zzz99999")
    p_m2 = corpus / "mentions" / SOURCE / "ubm-2.json"
    assert eo.impact(SOURCE, "ubm-1").cartes == 1
    lus: list[str] = []
    lire_json = common.read_json
    monkeypatch.setattr(common, "read_json", lambda p: lus.append(Path(p).name) or lire_json(p))
    ecrire(p_m2, {**lire(p_m2), "itemId": "abc12345", "status": "validated "})
    assert eo.impact(SOURCE, "ubm-1") == eo.Impact("abc12345", 2, 1)
    # La mention changée est relue ; les cartes, inchangées, viennent de l'index.
    assert "ubm-2.json" in lus and "1.json" not in lus and "2.json" not in lus
    # Un fichier qui n'est pas du JSON est ignoré ; une mention disparue sort de l'index.
    (p_m2.parent / "notes.txt").write_text("rien", encoding="utf-8")
    p_m2.unlink()
    assert eo.impact(SOURCE, "ubm-1") == eo.Impact("abc12345", 1, 1)


# ===== la carte corrigée à la relecture ========================================

def test_une_carte_publiee_corrigee_ecrit_sa_fiche_et_les_autres_cartes(corpus):
    p_f = fiche(corpus)
    p_1, p_2 = carte(corpus, "ubm-1"), carte(corpus, "ubm-2")
    corrigee = {**lire(p_1), "title": "Mister Nobody", "recommendedBy": "Kyan"}
    with acquire_pipeline_lock():
        e = eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    assert e is not None and e.champs == ("title",)
    assert lire(p_f)["title"] == lire(p_2)["title"] == "Mister Nobody"
    assert lire(p_1)["title"] == "Mr. Nobody", "la carte elle-même reste à l'appelant"


def test_la_carte_corrigee_recoit_les_retraits_que_la_commande_ajoute(corpus):
    p_f = fiche(corpus)
    p_1, p_2 = carte(corpus, "ubm-1"), carte(corpus, "ubm-2")
    corrigee = {**lire(p_1), "externalIds": {"tmdb": "1399", "tmdbType": "movie"}}
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    assert corrigee["externalIds"] == {"tmdb": "1399"}
    assert lire(p_2)["externalIds"] == {"tmdb": "1399"}
    assert lire(p_f)["externalIds"] == {"tmdb": 1399, "openlibrary": "OL1W"}


def test_une_carte_en_brouillon_ou_sans_correction_d_oeuvre_n_ecrit_rien(corpus):
    p_f = fiche(corpus)
    p_b = carte(corpus, "ubm-5", iid=None, status="draft")
    p_1 = carte(corpus, "ubm-1")
    avant = p_f.read_text(encoding="utf-8")
    with acquire_pipeline_lock():
        assert eo.ecrire_carte(p_b, {**lire(p_b), "title": "Autre"}, source_id=SOURCE) is None
        assert eo.ecrire_carte(p_1, {**lire(p_1), "recommendedBy": "Navo"}, source_id=SOURCE) is None
    assert p_f.read_text(encoding="utf-8") == avant


def test_une_mention_sans_oeuvre_refuse_la_correction(corpus):
    fiche(corpus)
    p_1 = carte(corpus, "ubm-1")
    ecrire(corpus / "mentions" / SOURCE / "ubm-1.json", {"id": "ubm-1", "status": "validated"})
    with acquire_pipeline_lock(), pytest.raises(ValueError, match="sans œuvre"):
        eo.ecrire_carte(p_1, {**lire(p_1), "title": "X"}, source_id=SOURCE)


def test_l_impact_compte_les_cartes_trouvees_et_leurs_episodes(corpus):
    fiche(corpus)
    carte(corpus, "ubm-1")
    carte(corpus, "ubm-2")
    carte(corpus, "ubm-3", guid="g2")
    carte(corpus, "ubm-4", iid=None)
    # Une mention sans carte n'est pas comptée : aucune carte ne serait réécrite.
    ecrire(corpus / "mentions" / SOURCE / "ubm-9.json", {"id": "ubm-9", "itemId": "abc12345",
                                                         "sourceRef": {"episodeGuid": "g3"}})
    assert eo.impact(SOURCE, "ubm-1") == eo.Impact("abc12345", 3, 2)
    assert eo.impact(SOURCE, "ubm-4") is None


# ===== « ↩ Annuler » ============================================================

def test_annuler_ne_defait_que_ce_que_la_correction_a_change(corpus):
    p_f = fiche(corpus, aliases=["Monsieur Personne"])
    p_1, p_2 = carte(corpus, "ubm-1"), carte(corpus, "ubm-2")
    f_avant = lire(p_f)
    avant = eo.instantane_de_carte(SOURCE, "ubm-1")
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody", "year": 2009}, source_id=SOURCE)
        apres = eo.instantane_de_carte(SOURCE, "ubm-1")
        # Depuis, l'année de la fiche et de la carte 2 a encore changé : on n'y touche plus.
        eo.ecrire_oeuvre("abc12345", {"year": 2010}, source_id=SOURCE, sauf=p_1)
        assert eo.retablir_oeuvre(json.loads(json.dumps(avant)), json.loads(json.dumps(apres)))
    f = lire(p_f)
    assert f["title"] == f_avant["title"] and f["aliases"] == f_avant["aliases"]
    assert f["year"] == 2010 and lire(p_2)["year"] == 2010
    assert lire(p_1)["title"] == lire(p_2)["title"] == "Mr. Nobody"
    assert "year" not in lire(p_1)


def test_une_fiche_disparue_ou_un_brouillon_n_ont_pas_d_instantane(corpus):
    p_f = fiche(corpus)
    carte(corpus, "ubm-1")
    carte(corpus, "ubm-5", iid=None)
    instantane = eo.instantane_de_carte(SOURCE, "ubm-1")
    assert eo.instantane_de_carte(SOURCE, "ubm-5") is None
    p_f.unlink()
    assert eo.instantane_de_carte(SOURCE, "ubm-1") is None
    with acquire_pipeline_lock():
        assert eo.retablir_oeuvre(instantane, instantane) is None
    assert not p_f.exists()


def test_un_instantane_illisible_est_refuse(corpus):
    with acquire_pipeline_lock(), pytest.raises(ValueError, match="instantané d’œuvre illisible"):
        eo.retablir_oeuvre({"source": SOURCE, "id": "abc12345"}, {"fiche": {}, "cartes": {}})


# ===== aucune copie =============================================================

def test_relire_une_oeuvre_publiee_ne_cree_aucune_copie(corpus):
    """La preuve de `05` (PR-MC-outils-2) : corriger une carte publiée, même son
    titre, laisse une seule fiche, et toutes les cartes y restent rattachées."""
    fiche(corpus)
    p_1 = carte(corpus, "ubm-1")
    carte(corpus, "ubm-2")
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, {**lire(p_1), "title": "Mister Nobody", "creator": "J. Van Dormael"}, source_id=SOURCE)
    assert [p.name for p in (corpus / "items" / SOURCE).iterdir()] == ["abc12345.json"]
    assert {lire(p)["itemId"] for p in (corpus / "mentions" / SOURCE).iterdir()} == {"abc12345"}
