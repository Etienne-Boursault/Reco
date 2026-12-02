"""Tests de `tools/bord_resume.py` : le résumé que la chaîne envoie au site (décision du 2026-12-01).

Le fichier témoin `tests/fixtures/bord/resume-exemple.json` est le contrat : le résumé construit ici, depuis
des fichiers d'essai, lui est identique, et `tests/bord/test_resume_recu.test.ts` fait accepter ce même
témoin par le validateur du site. Les lectures lourdes de l'ancien `/bord` (chaîne, GitHub, coûts,
contenu) sont remplacées par leurs sorties documentées ; les fichiers que le résumé lit lui-même
(`sorties.json`, posts enregistrés, cases cochées, état des sorties annoncées, recos) sont de vrais fichiers.
"""
from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

import bord_afaire
import bord_chaine
import bord_contenu
import bord_github
import bord_reseaux
import bord_resume
import bord_systeme
import commentaire_youtube
import common
import review_render
import review_render_page
import sorties_annoncees

SOURCE = "un-bon-moment"
MAINTENANT = datetime(2026, 12, 4, 10, 30, tzinfo=UTC)
TEMOIN = json.loads((Path(__file__).parent / "fixtures" / "bord" / "resume-exemple.json")
                    .read_text(encoding="utf-8"))
PR = {"numero": 123, "titre": "Épisode S6-E11", "branche": "contenu/yt-exemple67890", "groupe": "episodes",
      "date": "2026-12-03T09:00:00+00:00", "adresse": "https://github.com/exemple/depot/pull/123"}
PR_SORTIES = {"numero": 125, "titre": "Sorties de décembre", "branche": "contenu/sorties-2026-12",
              "groupe": "sorties", "date": "2026-12-03T09:30:00+00:00",
              "adresse": "https://github.com/exemple/depot/pull/125"}
GITHUB = {"etat": "ok", "lu": "2026-12-04T10:20:00+00:00", "donnees": {
    "depot": "exemple/depot", "fusionnees": [], "pannes": {}, "jeton": None,
    "ouvertes": {"episodes": [PR], "sorties": [PR_SORTIES], "coupee": False},
    "ci": {"conclusion": "success", "date": "2026-12-04T09:00:00+00:00",
           "adresse": "https://github.com/exemple/depot/actions/runs/1"},
    "deploiement": {"conclusion": "success", "date": "2026-12-04T09:10:00+00:00", "adresse": None}}}
CONTENU = {
    "liens": {"date": "2026-11-30", "age": 4, "ancien": False, "morts": 3, "nouveaux": 2, "inconnus": 1,
              "vivants": 1890, "liste": [
                  {"url": "https://exemple.invalid/film/mort", "reponse": "404", "recos": ["reco-exemple-1"]},
                  {"url": "http://exemple.invalid/ancien-lien", "reponse": "410",
                   "recos": ["reco-exemple-2"]}]},
    "graphies": {"total": 42, "ecartees": 1, "plus_vues": [
        {"fausse": "Exemple Faux", "juste": "Exemple Juste", "vu": 7}]},
    "sorties": None}
SYSTEME = {
    "couts": {"semaine": {"appels": 120, "par_modele": {}, "cout": {
        "known": {"USD": "3.141593"}, "unknownCostCalls": 2, "pricingCoverage": 0.9}}, "precedente": None},
    "modeles": {"extraction": {"nom": "modele-exemple", "source": "mesure", "date": "2026-12-03T06:40:00+00:00"},
                "secours": {"nom": None, "source": "env"}},
    "image": "reco-atelier:2026-10-02-av18"}
ETAPES = [
    {"cle": "detecte", "libelle": "Détecté", "etat": "fait", "heure": None, "source": "fiche"},
    {"cle": "transcrit", "libelle": "Transcrit", "etat": "fait", "heure": "2026-12-04T06:12:00+00:00",
     "source": "fiche"},
    {"cle": "extrait", "libelle": "Extrait", "etat": "fait", "heure": "2026-12-04T06:40:00+00:00",
     "source": "état"},
    {"cle": "finalise", "libelle": "Finalisé", "etat": "a_venir", "heure": None, "source": "état"},
    {"cle": "publie", "libelle": "Publié", "etat": "inconnu", "heure": None, "source": "inconnu"}]
CHAINE = {
    "episode": {"guid": "yt-exemple12345", "titre": "S6-E12 : un épisode d'exemple avec une invitée fictive",
                "date": "2026-12-04T05:00:00+00:00"},
    "etapes": ETAPES, "erreurs": ["⚠️ message qui ne part jamais"], "etat_lu": True, "fiches_illisibles": 0,
    "attente_bandeaux": None, "etapes_en_echec": ["finaliser"], "en_cours": None,
    "passages": [
        {"debut": "2026-12-04T10:00:03+00:00", "fin": "2026-12-04T10:04:41+00:00",
         "lancees": ["rapprocher", "rappel-dimanche"], "echecs": []},
        {"debut": "2026-12-04T08:00:02+00:00", "fin": "2026-12-04T08:02:10+00:00",
         "lancees": [], "echecs": ["liens"]}]}
EP12 = {"guid": "yt-exemple12345", "title": TEMOIN["episode"]["titre"], "season": 6, "number": 12}
EP11 = {"guid": "yt-exemple67890", "season": 6, "number": 11}
PUBLIES = {
    "yt-exemple12345": {"instagram": "https://www.instagram.com/unebonnere.co/p/EXEMPLE123/",
                        "titres": 3, "date": "2026-12-04"},
    "yt-exemple67890": {"instagram": "https://www.instagram.com/unebonnere.co/p/EXEMPLE456/",
                        "threads": "https://www.threads.com/@unebonnere.co/post/EXEMPLE456",
                        "titres": 5, "oeuvres": 2, "date": "2026-11-27"}}


def _json(chemin: Path, donnees) -> None:
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(donnees), encoding="utf-8")


def _donnees_playlists(dossier: Path, *, deezer=None, spotify=None, senscritique=None) -> None:
    """Les trois fichiers de `tools/data/`, avec les identifiants fictifs du témoin (la forme des vrais)."""
    _json(dossier / "playlists_spotify.json", {"playlists": spotify or {
        "Saison 6": {"id": "EXEMPLEspotify123", "titres": []}, "Saison 5": {"id": "EXEMPLEspotify555"}}})
    _json(dossier / "playlists_deezer.json", {"playlists": deezer or {
        "Toutes les recos musicales": {"id": 1000000002, "titres": []},
        "Saison 6": {"id": 1000000001, "titres": []}}})
    _json(dossier / "senscritique.json", {"listes": senscritique or {
        "film": {"id": 1000001, "url": "https://www.senscritique.com/liste/les_films_exemple/1000001"},
        "serie": {"id": 1000002, "url": "https://www.senscritique.com/liste/les_series_exemple/1000002"},
        "livre": {"id": 1000003, "url": "https://www.senscritique.com/liste/les_livres_exemple/1000003"}}})


@pytest.fixture
def fichiers(tmp_path, monkeypatch):
    """Les fichiers que le résumé lit lui-même, dans un dossier temporaire."""
    bord = tmp_path / "bord"
    monkeypatch.setenv("RECO_BORD_DIR", str(bord))
    monkeypatch.setattr(common, "RECOS_DIR", tmp_path / "recos")
    monkeypatch.setattr(bord_reseaux, "_chemin_publies", lambda: tmp_path / "reseaux_publies.json")
    monkeypatch.setattr(sorties_annoncees, "etat_path", lambda: tmp_path / "sorties-annoncees.json")
    _json(tmp_path / "reseaux_publies.json", PUBLIES)
    monkeypatch.setattr(bord_resume, "_DATA", tmp_path / "data")
    _donnees_playlists(tmp_path / "data")
    _json(bord / "reseaux.json", {"yt-exemple67890": {"youtube": "2026-11-27T12:10:00+00:00"}})
    _json(bord / "sorties.json", {
        "genere": "2026-12-04T06:00:00+00:00", "jour": "2026-12-04", "interroges": 40, "echecs": 1,
        "illisibles": 0, "vus": {}, "liste": [
            {"id": "reco-exemple-4", "titre": "Une série sortie hier", "date": "2026-12-03",
             "detail": None, "origine": "tmdb"},
            {"id": "reco-exemple-3", "titre": "Un film qui sort bientôt", "date": "2026-12-09",
             "detail": None, "origine": "tmdb"},
            {"id": "reco-exemple-5", "titre": "Trop loin", "date": "2027-03-01", "detail": None,
             "origine": "annoncee"}]})
    _json(tmp_path / "sorties-annoncees.json", {"relancees": [f"{SOURCE}/reco-exemple-4"]})
    # Le premier lien mort est dans les `links` de sa reco, le second dans les `customLinks` de la sienne.
    # Le nom d'un fichier n'est pas l'id de la reco (comme `3401.json` porte `ubm-3401`) : l'id est dans le JSON.
    _json(tmp_path / "recos" / SOURCE / "3401.json", {
        "id": "reco-exemple-1", "title": "Un film d'exemple", "links": [{"url": "https://exemple.invalid/film/mort"}]})
    _json(tmp_path / "recos" / SOURCE / "3402.json", {
        "id": "reco-exemple-2", "title": "Une série d'exemple", "links": [], "customLinks": [{"url": "http://exemple.invalid/ancien-lien"}]})
    return tmp_path


@pytest.fixture
def lectures(fichiers, monkeypatch):
    """Les lectures lourdes de l'ancien `/bord`, remplacées par leurs sorties documentées."""
    monkeypatch.setattr(bord_github, "lire", lambda **kw: GITHUB)
    monkeypatch.setattr(bord_contenu, "lire", lambda source_id, **kw: CONTENU)
    monkeypatch.setattr(bord_systeme, "lire", lambda source_id, **kw: SYSTEME)
    monkeypatch.setattr(bord_chaine, "etat_chaine", lambda source_id, **kw: CHAINE)
    monkeypatch.setattr(review_render, "_load_groups", lambda s: ({}, {EP12["guid"]: EP12},
                                                                  {EP12["guid"]: [{"status": "draft"}] * 3}))
    monkeypatch.setattr(review_render_page, "_pipeline_state", lambda s: {"published": []})
    monkeypatch.setattr(bord_reseaux, "episodes_recents", lambda *a: [
        {"guid": "yt-exemple12345", "fusionne": True, "episode": EP12},
        {"guid": "yt-exemple67890", "fusionne": False, "episode": EP11}])
    monkeypatch.setattr(commentaire_youtube, "recos_publiees", lambda s, g: [])
    monkeypatch.setattr(commentaire_youtube, "texte",
                        lambda recos: "Les recos de l'épisode, avec leurs minutages (texte d'exemple).")
    return fichiers


def _construire(**kw) -> dict:
    return bord_resume.construire(SOURCE, maintenant=MAINTENANT, envoi=TEMOIN["envoi"],
                                  actions=TEMOIN["actions"], **kw)


# ---- Le contrat ----------------------------------------------------------------------------------
def test_le_resume_construit_est_identique_au_temoin(lectures):
    assert _construire() == TEMOIN


def test_le_resume_voyage_en_json_sans_perte(lectures):
    assert json.loads(json.dumps(_construire(), ensure_ascii=False)) == TEMOIN


# ---- Les liens des playlists (décision du 2026-12-02) --------------------------------------------
def _playlists() -> dict:
    return _construire()["reseaux"]["playlists"]


def test_la_saison_se_lit_du_code_du_titre_de_l_episode(lectures):
    playlists = _playlists()
    assert playlists["saison"] == "Saison 6"
    assert playlists["spotify"] == "https://open.spotify.com/playlist/EXEMPLEspotify123"
    assert playlists["deezer"] == "https://www.deezer.com/playlist/1000000001"


def test_toutes_les_recos_musicales_ne_dependent_pas_de_la_saison(lectures, monkeypatch):
    monkeypatch.setitem(EP12, "title", "Un titre sans code de saison")
    playlists = _playlists()
    assert playlists["deezerTout"] == "https://www.deezer.com/playlist/1000000002"
    assert playlists["senscritique"]["film"] and playlists["senscritique"]["bd"] is None


def test_un_titre_sans_code_n_a_pas_de_saison_ni_de_lien_de_saison(lectures, monkeypatch):
    monkeypatch.setitem(EP12, "title", "Un titre sans code de saison")
    assert {k: v for k, v in _playlists().items() if k in ("saison", "spotify", "deezer")} == {
        "saison": None, "spotify": None, "deezer": None}


def test_une_saison_absente_des_fichiers_n_a_pas_de_lien(lectures, monkeypatch):
    monkeypatch.setitem(EP12, "title", "S9-E01 : une saison à venir")
    playlists = _playlists()
    assert (playlists["saison"], playlists["spotify"], playlists["deezer"]) == ("Saison 9", None, None)
    assert playlists["deezerTout"] and playlists["senscritique"]["serie"]


def test_une_table_illisible_rend_les_playlists_entieres_null_et_le_dit(lectures, caplog):
    (lectures / "data" / "playlists_deezer.json").write_text("{abîmé", encoding="utf-8")
    (lectures / "data" / "senscritique.json").unlink()
    with caplog.at_level("WARNING"):
        resume = _construire()
    assert resume["reseaux"]["playlists"] is None  # « inconnu » pour le site, pas des liens null qui diraient « aucune »
    assert resume["reseaux"]["episodes"] == TEMOIN["reseaux"]["episodes"]  # les épisodes ne sont pas emportés
    assert "playlists_deezer.json illisible" in caplog.text and "senscritique.json illisible" in caplog.text


@pytest.mark.parametrize("fichier", ["playlists_spotify.json", "playlists_deezer.json", "senscritique.json"])
def test_chacune_des_trois_tables_illisibles_suffit(lectures, fichier):
    (lectures / "data" / fichier).write_text("{abîmé", encoding="utf-8")
    assert _construire()["reseaux"]["playlists"] is None


def test_une_table_qui_n_est_pas_un_objet_est_illisible(lectures):
    _json(lectures / "data" / "senscritique.json", {"listes": ["pas", "une", "table"]})
    assert _construire()["reseaux"]["playlists"] is None


@pytest.mark.parametrize("liste", [{"film": "pas un objet"}, {"film": {"url": 3}}])
def test_une_entree_de_mauvaise_forme_vaut_null(lectures, liste):
    _json(lectures / "data" / "senscritique.json", {"listes": liste})
    assert _playlists()["senscritique"]["film"] is None


def test_une_adresse_hors_de_sa_plateforme_vaut_null(lectures):
    _donnees_playlists(lectures / "data", spotify={"Saison 6": {"id": "a b"}},
                       senscritique={"film": {"url": "https://exemple.invalid/liste/1"},
                                     "serie": {"url": "http://www.senscritique.com/liste/x/2"},
                                     "livre": {"url": "https://www.senscritique.com/liste/x/3"}})
    playlists = _playlists()
    assert playlists["spotify"] is None
    assert playlists["senscritique"] == {"film": None, "serie": None,
                                         "livre": "https://www.senscritique.com/liste/x/3", "bd": None}


# ---- Une partie illisible vaut `null`, jamais une liste vide -------------------------------------
def test_sans_aucune_donnee_chaque_partie_illisible_est_null(lectures, monkeypatch):
    for fichier in (lectures / "bord" / "sorties.json", lectures / "bord" / "reseaux.json",
                    lectures / "reseaux_publies.json"):
        fichier.write_text("{abîmé", encoding="utf-8")
    monkeypatch.setattr(bord_github, "lire", lambda **kw: {"etat": "inconnu", "donnees": None, "lu": None})
    monkeypatch.setattr(bord_contenu, "lire", lambda source_id, **kw: {"sorties": None, "graphies": None,
                                                                       "liens": None})
    monkeypatch.setattr(bord_chaine, "etat_chaine", lambda source_id, **kw: {**CHAINE, "episode": None,
                                                                             "passages": None})
    monkeypatch.setattr(review_render, "_load_groups", lambda s: 1 / 0)
    monkeypatch.setattr(bord_systeme, "lire", lambda s, **kw: {**SYSTEME, "couts": {"semaine": None,
                                                                                   "precedente": None}})
    resume = bord_resume.construire(SOURCE, maintenant=MAINTENANT)
    assert {k: v for k, v in resume.items() if k not in ("version", "genere", "systeme")} == {
        bloc: None for bloc in ("passages", "episode", "reseaux", "afaire", "liensMorts", "sorties",
                                "graphies", "envoi", "actions")}
    assert resume["systeme"]["github"] == {"etat": "inconnu", "lu": None, "ci": None, "deploiement": None}
    assert resume["systeme"]["couts"] == {"semaine": None, "precedente": None}


def test_un_bloc_qui_leve_ne_fait_tomber_que_lui(lectures, monkeypatch):
    monkeypatch.setattr(bord_systeme, "lire", lambda s, **kw: 1 / 0)
    resume = _construire()
    assert resume["systeme"] is None and resume["passages"] == TEMOIN["passages"]


def test_un_episode_inconnu_n_est_jamais_dit_sans_rien_a_faire(lectures, monkeypatch):
    """Les posts illisibles rendent `reseaux` null ET la ligne « réseaux : inconnu » dans `afaire`."""
    (lectures / "reseaux_publies.json").write_text("{abîmé", encoding="utf-8")
    resume = _construire()
    assert resume["reseaux"] is None
    assert {"réseaux : inconnu"} <= {i["texte"] for i in resume["afaire"]["liste"] if i["inconnu"]}


# ---- Les listes bornées gardent leur total (F25) -------------------------------------------------
def test_les_listes_sont_coupees_avec_leur_total(lectures, monkeypatch):
    chaine = {**CHAINE, "etapes_en_echec": [f"etape{n}" for n in range(30)],
              "passages": [{"debut": f"2026-12-04T0{n}:00:00+00:00", "fin": f"2026-12-04T0{n}:01:00+00:00",
                            "lancees": [], "echecs": []} for n in range(8)]}
    monkeypatch.setattr(bord_chaine, "etat_chaine", lambda source_id, **kw: chaine)
    groups = {f"yt-{n}": [{"status": "draft"}] for n in range(40)}
    episodes = {g: {"guid": g, "season": 6, "number": n} for n, g in enumerate(groups)}
    monkeypatch.setattr(review_render, "_load_groups", lambda s: ({}, episodes, groups))
    resume = _construire()
    assert len(resume["episode"]["enEchec"]["liste"]) == 20 and resume["episode"]["enEchec"]["total"] == 30
    assert len(resume["passages"]["liste"]) == 5
    assert len(resume["afaire"]["liste"]) == 30 and resume["afaire"]["total"] == 44  # 40 relectures et 4 autres lignes


def test_les_etapes_d_un_passage_sont_coupees_a_la_borne_du_contrat(lectures, monkeypatch):
    """Le contrat du site n'a pas de champ pour le total : 40 noms au plus, la coupe est celle du site."""
    noms = [f"etape{n}" for n in range(45)]
    chaine = {**CHAINE, "passages": [{"debut": "2026-12-04T10:00:00+00:00", "fin": "2026-12-04T10:01:00+00:00",
                                      "lancees": noms, "echecs": noms}]}
    monkeypatch.setattr(bord_chaine, "etat_chaine", lambda source_id, **kw: chaine)
    passage = _construire()["passages"]["liste"][0]
    assert len(passage["lancees"]) == 40 and len(passage["echecs"]) == 40


def test_la_ligne_des_signalements_n_est_jamais_envoyee(lectures):
    texte = json.dumps(_construire(), ensure_ascii=False)
    assert "signalement" not in texte


# ---- Les sorties : fenêtre, ordre, relance -------------------------------------------------------
def test_une_sortie_du_jour_compte_parmi_les_sorties_a_venir(lectures):
    """Aujourd'hui (`jours == 0`) passe devant les sorties passées, pas derrière elles."""
    fichier = lectures / "bord" / "sorties.json"
    brut = json.loads(fichier.read_text(encoding="utf-8"))
    brut["liste"] = [
        {"id": "hier", "titre": "Hier", "date": "2026-12-03", "detail": None, "origine": "tmdb"},
        {"id": "aujourdhui", "titre": "Aujourd'hui", "date": "2026-12-04", "detail": None, "origine": "tmdb"},
        {"id": "demain", "titre": "Demain", "date": "2026-12-05", "detail": None, "origine": "tmdb"}]
    _json(fichier, brut)
    assert [s["id"] for s in _construire()["sorties"]["liste"]] == ["aujourdhui", "demain", "hier"]


def test_les_sorties_hors_fenetre_ou_mal_formees_ne_se_perdent_pas_en_silence(lectures):
    fichier = lectures / "bord" / "sorties.json"
    donnees = json.loads(fichier.read_text(encoding="utf-8"))
    donnees["liste"] += [{"id": "x"}, "pas un objet", {"id": "y", "titre": "t", "date": "2026-02-30"}]
    fichier.write_text(json.dumps(donnees), encoding="utf-8")
    sorties = _construire()["sorties"]
    assert [s["id"] for s in sorties["liste"]] == ["reco-exemple-3", "reco-exemple-4"]
    assert sorties["total"] == 2 and sorties["illisibles"] == 3  # les trois entrées abîmées sont comptées


def test_un_etat_des_relances_illisible_laisse_la_relance_inconnue(lectures):
    (lectures / "sorties-annoncees.json").write_text("{abîmé", encoding="utf-8")
    assert {s["relancee"] for s in _construire()["sorties"]["liste"]} == {None}


# ---- Le commentaire YouTube n'est lu que s'il reste à poster -------------------------------------
def test_le_commentaire_n_est_lu_que_pour_un_episode_dont_le_youtube_reste_a_faire(lectures, monkeypatch):
    lus = []
    monkeypatch.setattr(commentaire_youtube, "recos_publiees", lambda s, g: lus.append(g) or [])
    _construire()
    assert lus == ["yt-exemple12345"]


def test_un_commentaire_illisible_est_null(lectures, monkeypatch):
    monkeypatch.setattr(commentaire_youtube, "recos_publiees", lambda s, g: 1 / 0)
    assert _construire()["reseaux"]["episodes"][0]["commentaire"] is None


# ---- Ni infrastructure, ni message, ni lien douteux ----------------------------------------------
def test_aucune_infrastructure_ne_sort_du_resume(lectures, monkeypatch):
    chaine = {**CHAINE, "erreurs": ["⚠️ /home/serveur/depot a échoué sur 203.0.113.7"],
              "attente_bandeaux": "fichier /home/serveur/depot/x.json illisible",
              "passages": [{"debut": "2026-12-04T10:00:00+00:00", "fin": "2026-12-04T10:01:00+00:00",
                            "lancees": ["Étape /home/x"], "echecs": ["reco-atelier:2026-10-02-av18"]}]}
    monkeypatch.setattr(bord_chaine, "etat_chaine", lambda source_id, **kw: chaine)
    contenu = {**CONTENU, "liens": {**CONTENU["liens"], "liste": [
        {"url": "https://exemple.invalid/x", "reponse": "erreur sur serveur.local", "recos": []}]}}
    monkeypatch.setattr(bord_contenu, "lire", lambda source_id, **kw: contenu)
    texte = json.dumps(_construire(), ensure_ascii=False)
    for interdit in ("/home/", "reco-atelier:", ".local", "203.0.113", "a échoué"):
        assert interdit not in texte, interdit
    assert _construire()["episode"]["attenteBandeaux"] == "cause non affichable"


def test_l_image_du_conteneur_n_est_jamais_reprise(lectures):
    assert "reco-atelier" not in json.dumps(_construire())


@pytest.mark.parametrize("adresse", ["http://x.example/a", "javascript:alert(1)", "https://u:p@x.example/",
                                     "https://x.example/a b", None, 3])
def test_un_lien_qui_n_est_pas_https_est_laisse_de_cote(adresse):
    assert bord_resume._https(adresse) is None


def test_un_instant_sans_fuseau_est_inconnu_et_un_jour_vaut_minuit_utc():
    assert bord_resume._instant("2026-12-04T10:00:00") is None
    assert bord_resume._instant("pas une date") is None
    assert bord_resume._instant("2026-12-04") == "2026-12-04T00:00:00+00:00"
    assert bord_resume._instant("2026-12-04T11:00:00.250+01:00") == "2026-12-04T11:00:00+01:00"


def test_un_nom_d_etape_est_toujours_de_la_forme_du_contrat():
    assert bord_resume._nom_etape("Étape /home") == "tape-home"
    assert bord_resume._nom_etape("///") == "inconnu"
    assert len(bord_resume._nom_etape("a" * 100)) == 40


def test_bord_afaire_garde_son_type_note():
    """`note` du résumé se lit sur le type `Note` de `bord_afaire`, pas sur un texte."""
    assert issubclass(bord_afaire.Note, str)


# ---- Les vraies lectures de l'ancien `/bord`, sur des fichiers d'essai ---------------------------
@pytest.fixture
def reelles(fichiers, monkeypatch):
    """Dossiers temporaires pour les épisodes, l'état, le journal des passages et les liens morts."""
    monkeypatch.setattr(common, "EPISODES_DIR", fichiers / "episodes")
    monkeypatch.setattr(common, "OUTPUT_DIR", fichiers / "output")
    _json(fichiers / "episodes" / SOURCE / "yt-a.json",
          {"guid": "yt-a", "date": "2026-12-03", "transcriptStatus": "auto", "title": "Un épisode"})
    _json(fichiers / "output" / "pipeline" / f"{SOURCE}.json",
          {"extracted": ["yt-a"], "finalized": [], "published": [],
           "lastErrors": {"extraction:yt-a": "⚠️ échec dans /home/serveur/depot sur 203.0.113.7"}})
    bord = fichiers / "bord"
    (bord / "passages.jsonl").write_text(
        '{"debut":"2026-12-04T09:00:00+01:00","fin":"2026-12-04T09:03:00+01:00","lancees":["liens"],'
        '"echecs":["git-pull"]}\nligne coupée\n', encoding="utf-8")
    (bord / "en-cours").write_text("2026-12-04T10:25:00+00:00\n", encoding="utf-8")
    _json(bord / "liens.json", {"date": "2026-11-30", "morts": 1, "nouveaux": 1, "inconnus": 0, "vivants": 9,
                                "liste": [{"url": "https://exemple.invalid/mort", "reponse": "404",
                                           "recos": ["reco-exemple-1"]}]})
    monkeypatch.setattr(review_render, "_load_groups", lambda s: ({}, {}, {}))
    monkeypatch.setattr(review_render_page, "_pipeline_state", lambda s: {"published": []})
    monkeypatch.setattr(bord_reseaux, "episodes_recents", lambda *a: [])
    return fichiers


def test_les_vraies_lectures_nourrissent_le_resume(reelles):
    resume = bord_resume.construire(SOURCE, maintenant=MAINTENANT)
    assert resume["episode"]["guid"] == "yt-a" and resume["episode"]["date"] == "2026-12-03T00:00:00+00:00"
    assert resume["episode"]["enEchec"] == {"liste": ["extraction"], "total": 1}
    assert resume["passages"]["liste"] == [{"debut": "2026-12-04T09:00:00+01:00", "fin": "2026-12-04T09:03:00+01:00",
                                            "lancees": ["liens"], "echecs": ["git-pull"]}]
    assert resume["passages"]["dernierSansErreur"] is None  # le seul passage a échoué : jamais « tout va bien »
    assert resume["passages"]["enCours"] == "2026-12-04T10:25:00+00:00"
    assert resume["liensMorts"]["liste"][0]["recos"] == {
        "liste": [{"id": "reco-exemple-1", "titre": "Un film d'exemple"}], "total": 1}
    assert resume["systeme"]["github"] == {"etat": "inconnu", "lu": None, "ci": None, "deploiement": None}
    assert resume["systeme"]["couts"] == {"semaine": None, "precedente": None}
    texte = json.dumps(resume, ensure_ascii=False)
    assert all(interdit not in texte for interdit in ("/home/", "203.0.113", "reco-atelier", "échec dans"))


# ---- Quel lien mort a un bouton (décision du 2026-12-01) -------------------------------------------------------
URL = "https://exemple.invalid/lien"


def _reco(fichiers: Path, id_: str, **champs) -> None:
    """Le fichier se nomme `fiche-<id>.json` : son nom n'est pas l'id de la reco."""
    _json(fichiers / "recos" / SOURCE / f"fiche-{id_}.json", {"id": id_, "title": id_, **champs})


def _table(fichiers: Path):
    return bord_contenu.recos_par_id(fichiers / "recos" / SOURCE)


def test_un_lien_des_links_d_une_reco_a_son_bouton_meme_si_une_autre_le_pose_a_la_main(fichiers):
    _reco(fichiers, "a", customLinks=[{"url": URL}])
    _reco(fichiers, "b", links=[{"url": URL}])
    assert bord_contenu.jugement_du_lien(_table(fichiers), URL, ["a", "b"]) == (True, None)


def test_un_lien_de_tmdb_n_a_pas_de_bouton_et_le_dit(fichiers):
    _reco(fichiers, "a", links=[], watchProviders=[{"url": URL}], customLinks=None)
    assert bord_contenu.jugement_du_lien(_table(fichiers), URL, ["a"]) == (False, "tmdb")


def test_un_lien_pose_a_la_main_n_a_pas_de_bouton_et_le_dit(fichiers):
    _reco(fichiers, "a", customLinks=[{"url": URL}], watchProviders=[{"url": URL}])
    assert bord_contenu.jugement_du_lien(_table(fichiers), URL, ["a"]) == (False, "a-la-main")


@pytest.mark.parametrize("ids", [["absente"], ["../a"], ["a", "absente"]])
def test_une_reco_illisible_ne_dit_ni_oui_ni_pourquoi(fichiers, ids):
    _reco(fichiers, "a", customLinks=[{"url": URL}])  # illisible : « inconnu », jamais « à la main » (F22)
    assert bord_contenu.jugement_du_lien(_table(fichiers), URL, ids) == (False, None)


def test_une_reco_illisible_n_empeche_pas_de_retirer_un_lien_vu_dans_une_autre(fichiers):
    _reco(fichiers, "a", links=[{"url": URL}])
    assert bord_contenu.jugement_du_lien(_table(fichiers), URL, ["absente", "a"]) == (True, None)


def test_une_adresse_que_aucune_reco_ne_porte_n_a_ni_bouton_ni_raison(fichiers):
    _reco(fichiers, "a", links=[{"url": "https://exemple.invalid/autre"}], customLinks="pas une liste")
    assert bord_contenu.jugement_du_lien(_table(fichiers), URL, ["a"]) == (False, None)


def test_la_table_des_recos_se_range_par_id_et_non_par_nom_de_fichier(fichiers):
    dossier = fichiers / "recos" / SOURCE
    (dossier / "0007.json").write_text("{abîmé", encoding="utf-8")  # sans id connu : il manque à la table (F22)
    _json(dossier / "0008.json", {"title": "sans id dans le fichier"})  # le nom en tient lieu
    _json(dossier / "0009.json", ["pas", "un", "objet"])
    table = bord_contenu.recos_par_id(dossier)
    assert table["reco-exemple-1"] == dossier / "3401.json" and table["0008"] == dossier / "0008.json"
    assert "3401" not in table and "0007" not in table and "0009" not in table
