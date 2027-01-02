"""L'identifiant de chaîne YouTube suit son lien (R1 de la PR « liens à la source », mesure du 14/12/2026), et l'ISBN
d'un livre suit son lien Leslibraires.fr (T4 de la PR « liens des livres », fin du fichier : même règle, mêmes doublures).

La passe YouTube pose ensemble `externalIds.youtubeChannelId` et le lien de la chaîne. Un lien rejeté pendant les passes
(fusion), ou purgé à la finalisation, ne doit pas laisser l'identifiant, sans les règles de liens et avec elles. Voisin :
`test_liens_avant_relecture.py`, au plafond des 500 lignes (F9) : ses doublures de fusion et de purge sont reprises ici.
Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import json

import pytest

import common
import liens_avant_relecture as lar
import liens_brouillon as lb
from ids_suivent_liens import ids_sans_lien, ids_sans_lien_retire

SOURCE = "demo"


def L(label, url, kind="streaming"):
    return {"ethics": "neutral", "kind": kind, "label": label, "url": url}


DEEZER = L("Deezer", "https://www.deezer.com/track/1")
APPLE = L("Apple Music", "https://music.apple.com/x")
CHAINE = L("YouTube — chaîne", "https://www.youtube.com/@lechefotaku", kind="official")
CHAINE_PAR_ID = L("YouTube — chaîne", "https://www.youtube.com/channel/UC5sbGkJ_Fuzn_NCxFfX0zLw", kind="official")
ID_CHAINE = {"youtubeChannelId": "UC5sbGkJ_Fuzn_NCxFfX0zLw"}


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    for name, sub in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, name, tmp_path / sub)
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)
    return tmp_path / "recos" / SOURCE


def _reco(dossier, rid, links, rejetes, externes):
    doc = {"id": rid, "episodeGuid": "yt-1", "sourceId": SOURCE, "title": f"Titre {rid}", "creator": "Artiste",
           "types": ["musique"], "status": "validated", "links": list(links), "linksRejected": rejetes,
           "externalIds": externes}
    path = dossier / f"{rid}.json"
    path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return path


def _lire(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _fusions():
    """La fusion sans les règles, puis avec : même appel, même rendu (la reco, ou `None`)."""
    def avec_regles(copie, instantane, reel):
        return lb.fusionner_selon_regles(SOURCE, "r1", {"id": "r1", **copie}, {"id": "r1", **instantane},
                                         {"id": "r1", **reel}).doc
    return [lar.fusionner, avec_regles]


@pytest.mark.parametrize("fusion", _fusions(), ids=["sans-regles", "avec-regles"])
def test_fusion_ne_porte_pas_l_id_d_une_chaine_dont_le_lien_est_rejete_et_le_porte_sinon(fusion):
    copie = {"links": [CHAINE, APPLE], "externalIds": ID_CHAINE}

    rejete = fusion(copie, {"links": []}, {"links": [], "linksRejected": [CHAINE["url"]]})
    gardee = fusion(copie, {"links": []}, {"links": []})

    assert [x["url"] for x in rejete["links"]] == [APPLE["url"]] and "youtubeChannelId" not in (
        rejete.get("externalIds") or {})
    assert gardee["externalIds"] == ID_CHAINE
    # un autre lien de chaîne gardé (par identifiant) garde l'identifiant
    autre = fusion({"links": [CHAINE, CHAINE_PAR_ID], "externalIds": ID_CHAINE}, {"links": []},
                   {"links": [], "linksRejected": [CHAINE["url"]]})
    assert autre["externalIds"] == ID_CHAINE
    # rien que la chaîne rejetée : rien à écrire
    assert fusion({"links": [CHAINE], "externalIds": ID_CHAINE}, {"links": []},
                  {"links": [], "linksRejected": [CHAINE["url"]]}) is None


@pytest.mark.parametrize("regles", [False, True], ids=["sans-regles", "avec-regles"])
def test_la_purge_retire_l_id_de_chaine_avec_le_dernier_lien_de_chaine_retire_et_pas_pour_un_autre_lien(
        corpus, regles):
    rejetee = _reco(corpus, "r-1", [DEEZER, CHAINE], [CHAINE["url"]], ID_CHAINE)
    # posé à la main, sans lien de chaîne : la purge d'Apple n'y touche pas
    autre_lien = _reco(corpus, "r-2", [APPLE], [APPLE["url"]], ID_CHAINE)
    reste_une_chaine = _reco(corpus, "r-3", [CHAINE, CHAINE_PAR_ID], [CHAINE["url"]], ID_CHAINE)

    lar.purger_rejetes(SOURCE, {"r-1", "r-2", "r-3"}, regles=regles)

    assert [x["url"] for x in _lire(rejetee)["links"]] == [DEEZER["url"]]
    assert "youtubeChannelId" not in _lire(rejetee).get("externalIds", {})
    assert _lire(autre_lien)["externalIds"] == ID_CHAINE
    assert _lire(reste_une_chaine)["externalIds"] == ID_CHAINE  # une chaîne reste : l'identifiant aussi


AUTRE_CHAINE = L("YouTube — chaîne", "https://www.youtube.com/@vraiechaine", kind="official")


@pytest.mark.parametrize("fusion", _fusions(), ids=["sans-regles", "avec-regles"])
def test_fusion_ne_met_pas_l_id_a_cote_d_une_autre_chaine_quand_la_sienne_est_rejetee(fusion):
    """Revue tour 2 (14/12) : la chaîne de la passe rejetée, l'éditeur en ajoute une autre ; l'identifiant de la
    chaîne rejetée ne doit pas venir à côté (le contexte de la carte en ferait la même chaîne)."""
    copie = {"links": [CHAINE, APPLE], "externalIds": ID_CHAINE}
    reel = {"links": [AUTRE_CHAINE], "linksRejected": [CHAINE["url"]]}

    sortie = fusion(copie, {"links": []}, reel)

    assert [x["url"] for x in sortie["links"]] == [APPLE["url"], AUTRE_CHAINE["url"]]
    assert "youtubeChannelId" not in (sortie.get("externalIds") or {})


@pytest.mark.parametrize("regles", [False, True], ids=["sans-regles", "avec-regles"])
def test_la_purge_retire_l_id_quand_sa_chaine_part_meme_si_une_autre_chaine_reste(corpus, regles):
    """Revue tour 2 (14/12) : l'identifiant est celui de la seule poignée de la carte avant la purge ; elle partie,
    il part, même si une autre chaîne reste. Deux poignées avant la purge : on ne sait pas laquelle est la sienne,
    il part dès qu'une chaîne est purgée (perdre un identifiant plutôt qu'en garder un faux)."""
    sienne_rejetee = _reco(corpus, "r-4", [CHAINE, AUTRE_CHAINE], [CHAINE["url"]], ID_CHAINE)
    deux_poignees = _reco(corpus, "r-5", [CHAINE, AUTRE_CHAINE], [AUTRE_CHAINE["url"]], ID_CHAINE)
    seule_poignee_autre_lien = _reco(corpus, "r-6", [CHAINE, DEEZER], [DEEZER["url"]], ID_CHAINE)

    lar.purger_rejetes(SOURCE, {"r-4", "r-5", "r-6"}, regles=regles)

    assert [x["url"] for x in _lire(sienne_rejetee)["links"]] == [AUTRE_CHAINE["url"]]
    assert "youtubeChannelId" not in _lire(sienne_rejetee).get("externalIds", {})
    assert "youtubeChannelId" not in _lire(deux_poignees).get("externalIds", {})
    assert _lire(seule_poignee_autre_lien)["externalIds"] == ID_CHAINE


REJET_PAR_ID = "https://www.youtube.com/channel/UC5sbGkJ_Fuzn_NCxFfX0zLw?si=x"  # la chaîne de l'identifiant, rejetée


@pytest.mark.parametrize("regles", [False, True], ids=["sans-regles", "avec-regles"])
def test_la_purge_garde_l_id_quand_le_rejet_nomme_sa_chaine_par_l_id(corpus, regles):
    """Revue, dernier tour (14/12) : l'éditeur a rejeté `/channel/<id>` ; c'est l'identifiant qui étend ce rejet aux
    autres formes de la chaîne (P3). Retiré avec le lien purgé, il laissait une passe suivante reposer la poignée
    (matrice de l'éditeur, cas youtube, I-3). Il reste, et la recherche ne le prend pas pour contexte."""
    par_id = _reco(corpus, "r-7", [DEEZER, CHAINE_PAR_ID], [REJET_PAR_ID, CHAINE_PAR_ID["url"]], ID_CHAINE)

    lar.purger_rejetes(SOURCE, {"r-7"}, regles=regles)

    assert [x["url"] for x in _lire(par_id)["links"]] == [DEEZER["url"]]
    assert _lire(par_id)["externalIds"] == ID_CHAINE


def test_avec_les_regles_la_poignee_reposee_apres_la_purge_sort_encore(corpus):
    poignee = _reco(corpus, "r-8", [DEEZER, CHAINE], [REJET_PAR_ID], ID_CHAINE)

    lar.purger_rejetes(SOURCE, {"r-8"}, regles=True)
    doc = _lire(poignee)
    doc["links"].append(CHAINE)  # une passe la repose à la tentative suivante
    poignee.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    lar.purger_rejetes(SOURCE, {"r-8"}, regles=True)

    assert [x["url"] for x in _lire(poignee)["links"]] == [DEEZER["url"]]


# ===== T4 de la PR « liens des livres » (14/12/2026) : l'ISBN suit son lien Leslibraires.fr =====================
# Même règle (`ids_suivent_liens`), mêmes doublures : la fusion et la purge, sans les règles et avec elles.
LIBRAIRE = L("Leslibraires.fr", "https://www.leslibraires.fr/livre/483883-oscar-et-la-dame-en-rose", kind="buy")
BABELIO = L("Babelio", "https://www.babelio.com/livres/Schmitt-Oscar-et-la-dame-en-rose/1", kind="official")
ISBN = {"isbn": "9782226135025"}
# « ISBN-MULTI A » (14/12/2026) : la liste des ISBN que la source Livres écrit avec `isbn` ; les deux vont et partent ensemble.
LISTE = {"isbns": "9782226135025 9782253009993"}
ISBN_ET_LISTE = {**ISBN, **LISTE}
#: `isbn` seul (cartes de la PR 4), puis `isbn` et `isbns` (PR 4b)
EXTERNES_ISBN = pytest.mark.parametrize("externes", [ISBN, ISBN_ET_LISTE], ids=["isbn", "isbn-et-isbns"])


@EXTERNES_ISBN
@pytest.mark.parametrize("fusion", _fusions(), ids=["sans-regles", "avec-regles"])
def test_fusion_ne_porte_l_isbn_que_si_le_lien_leslibraires_pose_est_garde(fusion, externes):
    copie = {"links": [LIBRAIRE, APPLE], "externalIds": externes}
    # Mutation : retirer la condition `_leslibraires(...)` d'`ids_sans_lien` (l'ISBN passe toujours) : rouge sur les 3 dernières lignes ;
    # retirer `isbns` de `CLES_ISBN` : la liste reste sans son `isbn` (rouge avec « isbn-et-isbns »).
    assert fusion(copie, {"links": []}, {"links": []})["externalIds"] == externes
    rejete = fusion(copie, {"links": []}, {"links": [], "linksRejected": [LIBRAIRE["url"]]})
    assert [x["url"] for x in rejete["links"]] == [APPLE["url"]] and not (rejete.get("externalIds") or {})
    # rien que le lien rejeté : rien à écrire
    assert fusion({"links": [LIBRAIRE], "externalIds": externes}, {"links": []},
                  {"links": [], "linksRejected": [LIBRAIRE["url"]]}) is None
    # aucun lien Leslibraires posé : l'ISBN de l'instantané, que l'éditeur a retiré de la carte, ne revient pas
    retire = fusion({"links": [APPLE], "externalIds": externes}, {"links": [], "externalIds": externes}, {"links": []})
    assert not (retire.get("externalIds") or {})
    # un autre ISBN déjà sur la carte réelle n'est jamais remplacé, lien gardé ou non
    deja = fusion(copie, {"links": []}, {"links": [], "externalIds": {"isbn": "9780306406157"}})
    assert deja["externalIds"] == {"isbn": "9780306406157"}


@pytest.mark.parametrize("fusion", _fusions(), ids=["sans-regles", "avec-regles"])
@pytest.mark.parametrize("reel", [{"isbn": "9780306406157"}, {"isbns": "9780306406157"}, {"isbn": ""}],
                         ids=["isbn-de-l-editeur", "liste-seule", "isbn-vide"])
def test_fusion_ne_prend_ni_isbn_ni_liste_de_la_copie_quand_la_carte_reelle_en_porte_un(fusion, reel):
    """Une carte réelle qui porte `isbn` ou `isbns` (même vide) : aucun des deux ne vient de la copie, qui avait les
    deux et un lien Leslibraires gardé. Un test par appelant de `meme_oeuvre.ids_de_la_copie`. Mutation : retirer
    `CLES_ISBN` du bloc de `ids_de_la_copie` : l'autre clé vient de la copie, rouge sur les trois cas."""
    copie = {"links": [LIBRAIRE], "externalIds": {**ISBN_ET_LISTE, "imdb": "tt1"}}

    fusionnee = fusion(copie, {"links": []}, {"links": [], "externalIds": reel})

    assert fusionnee["externalIds"] == {**reel, "imdb": "tt1"}


@EXTERNES_ISBN
@pytest.mark.parametrize("regles", [False, True], ids=["sans-regles", "avec-regles"])
def test_la_purge_retire_l_isbn_avec_le_dernier_lien_de_libraire_retire_et_pas_pour_un_autre_lien(corpus, regles, externes):
    # Mutation : retirer `not any(famille(a) == "libraire" …)` d'`ids_sans_lien_retire` : rouge sur r-10 ;
    # retirer `_leslibraires(retires)` : rouge sur r-11 ; retirer `isbns` de `CLES_ISBN` : la liste reste sur r-9.
    seul = _reco(corpus, "r-9", [DEEZER, LIBRAIRE], [LIBRAIRE["url"]], {**externes, "imdb": "tt1"})
    autre_libraire = _reco(corpus, "r-10", [LIBRAIRE, BABELIO], [LIBRAIRE["url"]], externes)
    # ISBN posé avant toute recherche, aucun lien de libraire retiré : il reste
    sans_lien = _reco(corpus, "r-11", [DEEZER], [DEEZER["url"]], externes)

    lar.purger_rejetes(SOURCE, {"r-9", "r-10", "r-11"}, regles=regles)

    assert [x["url"] for x in _lire(seul)["links"]] == [DEEZER["url"]] and _lire(seul)["externalIds"] == {"imdb": "tt1"}
    assert [x["url"] for x in _lire(autre_libraire)["links"]] == [BABELIO["url"]]
    assert _lire(autre_libraire)["externalIds"] == externes
    assert _lire(sans_lien)["externalIds"] == externes


@pytest.mark.parametrize("retire, restant, isbn_reste", [
    ("https://leslibraires.fr/livre/1", [], False),  # sans `www.` : même hôte
    ("https://www.leslibraires.fr/livre/1", ["https://www.babelio.com/x"], True),  # un libraire reste
    ("https://www.leslibraires.fr/livre/1", ["https://www.deezer.com/track/1"], False),  # Deezer n'est pas un libraire
    ("https://www.deezer.com/track/1", [], True),  # aucun lien de libraire retiré
    (None, [], True),  # une entrée sans adresse n'en est pas un
])
@pytest.mark.parametrize("externes", [ISBN, ISBN_ET_LISTE, LISTE], ids=["isbn", "isbn-et-isbns", "liste-seule"])
def test_ids_sans_lien_retire_table(retire, restant, isbn_reste, externes):
    avec = ids_sans_lien_retire(dict(externes), [{"url": retire}], restant)
    assert avec == (externes if isbn_reste else {})  # les deux clés restent, ou partent ensemble
    assert ids_sans_lien_retire({"imdb": "tt1"}, [{"url": retire}], restant) == {"imdb": "tt1"}  # pas d'ISBN : rien ne change


def test_ids_sans_lien_ne_touche_que_l_isbn_la_liste_et_la_chaine() -> None:
    ext = {**ISBN_ET_LISTE, "imdb": "tt1", **ID_CHAINE}
    assert ids_sans_lien(ext, [LIBRAIRE["url"], CHAINE["url"]], [LIBRAIRE["url"], CHAINE["url"]]) == ext
    assert ids_sans_lien(ext, [LIBRAIRE["url"], CHAINE["url"]], []) == {"imdb": "tt1"}
