"""La source YouTube de la passe groupée : la clé, les pannes, l'identifiant de chaîne (T3 de la PR « liens à la source »).

Test neuf : `test_sources_liens.py` éprouve la passe avec des sources doublures, et `test_youtube_videos.py` le module sans
reco ni environnement ; ici, la vraie source `YouTube` de `sources_liens.SOURCES` tourne sur des cartes d'un dossier
temporaire, avec une fausse session et une clé posée dans l'environnement. Aucun appel réseau, et jamais la vraie clé.
"""
from __future__ import annotations

import copy
from datetime import UTC, datetime

import pytest
import requests

import enrich_tmdb
import sources_liens as sl
import wikidata_matching as wm
from _liens_fakes import YT_CHAINES as CHAINES
from _liens_fakes import YT_GOOGLE_DEV as GOOGLE_DEV
from _liens_fakes import YT_RECHERCHE as RECHERCHE
from _liens_fakes import YT_TITRE_AVION as TITRE_AVION
from _liens_fakes import FausseSession, ecrire_reco, lire
from _liens_fakes import fixture_youtube as _fixture
from _liens_fakes import liste_youtube as _liste
from _liens_fakes import panne_youtube as _panne
from _liens_fakes import reponse_youtube as _ok

CLE = "cle-de-test-AIzaSyXXXX"
INOXTAG_ID = "UCL9aTJb0ur4sovxcppAopEw"
JOUR = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)
YOUTUBE = next(s for s in sl.SOURCES if s.nom == "YouTube")


class Serie(FausseSession):
    """Rend les réponses d'une adresse l'une après l'autre."""

    def get(self, url, params=None, headers=None, timeout=None):
        self.appels.append({"url": url, "params": params or {}, "headers": headers or {}})
        return self.pages[url].pop(0)


@pytest.fixture(autouse=True)
def cle_de_test(monkeypatch):
    monkeypatch.setattr(enrich_tmdb, "load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("RECO_YOUTUBE_CLE", CLE)
    monkeypatch.setenv("TMDB_API_KEY", "autre-cle-tmdb")


def carte(rid, titre, types, createur="Inoxtag", **plus):
    return {"id": rid, "title": titre, "creator": createur, "types": types, "status": "validated", "links": [], **plus}


def jouer(tmp_path, session, source="src"):
    return sl.run(root=tmp_path / "recos", session=session, source=source, apply=True, sources=[YOUTUBE],
                  precedent=tmp_path / "precedents.json", maintenant=lambda: JOUR)


def test_la_cle_est_lue_dans_recoyoutube_cle_et_posee_dans_l_en_tete(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", TITRE_AVION, ["video"]))
    session = Serie({RECHERCHE: [_ok(_fixture("recherche_video"))]})

    rapport = jouer(tmp_path, session)

    assert session.appels[0]["headers"] == {"X-Goog-Api-Key": CLE}  # pas `TMDB_API_KEY`
    assert rapport.liens_poses == 1
    assert [x["url"] for x in lire(tmp_path / "recos" / "src" / "v-1.json")["links"]] == [
        "https://www.youtube.com/watch?v=2wJuFzwBWkI"]


def test_sans_cle_la_source_s_arrete_et_la_panne_le_dit_sans_chemin_d_hote(tmp_path, monkeypatch):
    monkeypatch.delenv("RECO_YOUTUBE_CLE")
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", TITRE_AVION, ["video"]))
    ecrire_reco(tmp_path / "recos", "src", carte("v-2", "Cube", ["video"]))
    session = Serie({})

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(tmp_path, session)

    assert str(exc.value) == "YouTube : clé absente ; 0 lien(s) posé(s) avant"
    assert session.appels == []


def test_quota_epuise_apres_un_lien_la_source_s_arrete_et_le_lien_pose_est_garde(tmp_path):
    for rid, titre in (("v-1", TITRE_AVION), ("v-2", "Cube"), ("v-3", "Tribute")):
        ecrire_reco(tmp_path / "recos", "src", carte(rid, titre, ["video"]))
    session = Serie({RECHERCHE: [_ok(_fixture("recherche_video")), _panne("quotaExceeded"), _ok(_liste([]))]})

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(tmp_path, session)

    assert str(exc.value) == "YouTube : quota épuisé ; 1 lien(s) posé(s) avant"
    assert len(session.appels) == 2  # la troisième carte n'est pas cherchée : la source est arrêtée
    assert lire(tmp_path / "recos" / "src" / "v-1.json")["links"][0]["url"].endswith("2wJuFzwBWkI")
    assert lire(tmp_path / "recos" / "src" / "v-2.json")["links"] == []
    fichier = tmp_path / "precedents.json"  # une panne n'est pas un refus : rien n'est retenu pour v-2 ni v-3
    assert not fichier.exists() or "v-2" not in fichier.read_text(encoding="utf-8")


def test_une_carte_deja_pourvue_par_youtu_be_n_est_pas_visee_et_ne_compte_pas(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", "Cube", ["video"], links=[{"url": "https://youtu.be/abcdefghijk"}]))
    session = Serie({})

    rapport = jouer(tmp_path, session)

    assert session.appels == [] and rapport.vues == 0 and rapport.cas == []


def test_une_video_sans_createur_est_visee_puis_refusee_sous_une_raison_comptee(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", "Tribute", ["video"], createur=None))
    session = Serie({})

    rapport = jouer(tmp_path, session)

    assert session.appels == [] and rapport.vues == 1
    assert [c.raison for c in rapport.cas] == ["no-creator-to-verify"]


def test_une_chaine_trouvee_recoit_son_lien_et_son_identifiant_sans_perdre_les_autres_externes(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("c-1", "Google for Developers", ["chaine"], createur=None,
                                                 externalIds={"tmdb": 7}))
    pages = {RECHERCHE: [_ok(_liste([{"id": {"channelId": GOOGLE_DEV}, "snippet": {
        "channelId": GOOGLE_DEV, "title": "Google for Developers", "channelTitle": "Google for Developers"}}]))],
        CHAINES: [_ok(_fixture("chaine_par_id"))]}

    rapport = jouer(tmp_path, Serie(pages))

    ecrit = lire(tmp_path / "recos" / "src" / "c-1.json")
    assert rapport.liens_poses == 1 and rapport.ecrites == 1
    assert [x["url"] for x in ecrit["links"]] == ["https://www.youtube.com/@googledevelopers"]
    assert ecrit["externalIds"] == {"tmdb": 7, "youtubeChannelId": GOOGLE_DEV}
    assert "externalIds.youtubeChannelId" in ecrit["enrichedAt"]


def test_une_chaine_dont_l_identifiant_est_connu_est_demandee_sans_recherche_et_garde_son_identifiant(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("c-1", "Google for Developers", ["chaine"], createur=None,
                                                 externalIds={"youtubeChannelId": GOOGLE_DEV}))
    session = Serie({CHAINES: [_ok(_fixture("chaine_par_id"))]})

    rapport = jouer(tmp_path, session)

    assert [a["url"] for a in session.appels] == [CHAINES] and rapport.liens_poses == 1
    assert lire(tmp_path / "recos" / "src" / "c-1.json")["externalIds"] == {"youtubeChannelId": GOOGLE_DEV}


def test_un_identifiant_illisible_est_refuse_et_n_est_pas_ecrase(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("c-1", "Google for Developers", ["chaine"], createur=None,
                                                 externalIds={"youtubeChannelId": "n'importe quoi"}))
    session = Serie({})

    rapport = jouer(tmp_path, session)

    assert session.appels == [] and rapport.liens_poses == 0
    assert lire(tmp_path / "recos" / "src" / "c-1.json")["externalIds"] == {"youtubeChannelId": "n'importe quoi"}


def test_une_video_trouvee_n_ecrit_aucun_identifiant_de_chaine(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", TITRE_AVION, ["video"]))

    jouer(tmp_path, Serie({RECHERCHE: [_ok(_fixture("recherche_video"))]}))

    assert "externalIds" not in lire(tmp_path / "recos" / "src" / "v-1.json")


@pytest.mark.parametrize("externes", [None, {}, {"tmdb": 3}, {"youtubeChannelId": None}, {"youtubeChannelId": ""}])
def test_l_identifiant_manquant_s_ecrit(externes):
    reco = {"id": "c-1", "externalIds": copy.deepcopy(externes)} if externes is not None else {"id": "c-1"}
    assert sl._ecrire_chaine(reco, wm.Resolution((), wm.RAISON_OK, qid=GOOGLE_DEV)) is True
    assert reco["externalIds"] == {**(externes or {}), "youtubeChannelId": GOOGLE_DEV}


@pytest.mark.parametrize("externes", [{"youtubeChannelId": "UC" + "b" * 22}, {"youtubeChannelId": GOOGLE_DEV},
                                      {"youtubeChannelId": 12}, "texte", ["liste"]])
def test_un_identifiant_present_n_est_jamais_remplace(externes):
    reco = {"id": "c-1", "externalIds": copy.deepcopy(externes)}
    assert sl._ecrire_chaine(reco, wm.Resolution((), wm.RAISON_OK, qid=GOOGLE_DEV)) is False
    assert reco == {"id": "c-1", "externalIds": externes}


def test_sans_identifiant_trouve_rien_n_est_ecrit():
    reco = {"id": "c-1"}
    assert sl._ecrire_chaine(reco, wm.Resolution((), wm.RAISON_OK)) is False
    assert reco == {"id": "c-1"}


def test_une_coupure_reseau_arrete_la_source(tmp_path):
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", "Cube", ["video"]))

    with pytest.raises(sl.PanneDeSource, match="YouTube : coupure réseau ; 0 lien"):
        jouer(tmp_path, FausseSession({RECHERCHE: requests.ConnectionError("coupé")}))


def test_le_chemin_de_l_hote_de_cle_api_ne_sort_pas_dans_la_panne(tmp_path, monkeypatch):
    monkeypatch.delenv("RECO_YOUTUBE_CLE")
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", "Cube", ["video"]))
    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(tmp_path, Serie({}))
    assert "venus" not in str(exc.value) and "tools/.env" not in str(exc.value)


def test_cle_api_lit_la_variable_demandee_et_la_nomme_quand_elle_manque(monkeypatch):
    monkeypatch.delenv("RECO_YOUTUBE_CLE")
    with pytest.raises(RuntimeError, match="RECO_YOUTUBE_CLE absent"):
        enrich_tmdb.cle_api("RECO_YOUTUBE_CLE")
    monkeypatch.setenv("RECO_YOUTUBE_CLE", "x")
    assert enrich_tmdb.cle_api("RECO_YOUTUBE_CLE") == "x"
    assert enrich_tmdb.cle_api() == "autre-cle-tmdb"  # le défaut reste la clé TMDB



@pytest.mark.parametrize(("citation", "q", "lien"), [
    ("Le live à Montreux, qu'on trouve sur YouTube", "Run Boy Run Woodkid live", "00000000001"),
    ("Le livre de Woodkid", "Run Boy Run Woodkid", "00000000000")])  # « livre » n'est pas « live » : le clip reste
def test_la_citation_de_la_carte_dit_live_la_passe_cherche_et_exige_le_live(tmp_path, citation, q, lien):
    """« LIVE A » (16/12/2026) : « Run Boy Run » de Woodkid, clip en premier résultat, live de Montreux en second."""
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", "Run Boy Run", ["video"], createur="Woodkid", quote=citation))
    titres = ["Woodkid - Run Boy Run (Official Video)", "Woodkid - Run Boy Run (Live at Montreux Jazz Festival)"]
    items = [{"id": {"videoId": f"{i:011d}"}, "snippet": {"channelId": INOXTAG_ID, "title": t, "channelTitle": "Woodkid"}}
             for i, t in enumerate(titres[:1] if "livre" in citation else titres)]
    session = Serie({RECHERCHE: [_ok(_liste(items))]})

    jouer(tmp_path, session)

    assert session.appels[0]["params"]["q"] == q
    assert [x["url"] for x in lire(tmp_path / "recos" / "src" / "v-1.json")["links"]] == [
        f"https://www.youtube.com/watch?v={lien}"]


def test_le_titre_de_la_carte_qui_dit_live_ne_met_pas_la_passe_en_mode_live(tmp_path):
    """Revue du 16/12 : la citation « Écoutez Live Forever » nomme l'œuvre, elle ne parle pas d'un direct."""
    ecrire_reco(tmp_path / "recos", "src", carte("v-1", "Live Forever", ["video"], createur="Oasis",
                                                  quote="Écoutez Live Forever, c'est mon préféré"))
    items = [{"id": {"videoId": "00000000000"},
              "snippet": {"channelId": INOXTAG_ID, "title": "Oasis - Live Forever (Official Video)", "channelTitle": "Oasis"}}]
    session = Serie({RECHERCHE: [_ok(_liste(items))]})

    jouer(tmp_path, session)

    assert session.appels[0]["params"]["q"] == "Live Forever Oasis"
    assert [x["url"] for x in lire(tmp_path / "recos" / "src" / "v-1.json")["links"]] == [
        "https://www.youtube.com/watch?v=00000000000"]
