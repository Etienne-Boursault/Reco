"""La relecture montre les bandeaux lus à l'écran que aucune carte ne couvre, et crée la carte d'un clic,
seulement avec l'interrupteur `RECO_BANDEAUX=1`.

Demande d'Étienne du 30/11/2026 : « les bandeaux est un excellent détecteur des oeuvres [...] que moi, ensuite,
peux valider comme reco ou citation ». Adapté de la V2 ; décision du 1/12/2026 : interrupteur coupé, la page n'a ni
liste ni bouton (même avec un fichier `lu`), et la route refuse.

Mutations vues rouges (F6) : l'appariement qui ignore les cartes écartées ; la liste qui n'échappe pas le titre ;
la route qui prend le titre ou le minutage du formulaire au lieu du fichier ; la route qui ne contrôle pas le rang
(`int()` seul, rang négatif lu depuis la fin) ; le champ `transcriptSource` retiré ; le refus d'un bandeau déjà couvert
retiré ; la route sans la garde d'origine ; l'interrupteur ignoré par le rendu ; l'interrupteur ignoré par la route ;
la garde du fournisseur de `_legacy_entry_for` retirée.
"""
from __future__ import annotations

import json
import logging
import urllib.parse

import pytest

import common
import extract_recos
import review_render_page as rp
from _html_helpers import find_form, parse, text_of
from review_bandeaux_v1 import render_panel
from test_review_server import (  # noqa: F401 — fixtures réutilisées
    _clear_review_server_caches,
    _FakeHandler,
    fake_source,
)

GUID = "ep-001"
# « Mortel » (ubm-001) est à 00:10:30 : ce bandeau est déjà couvert ; l'autre ne l'est pas.
COUVERT = {"debut": 631, "fin": 634, "titre": "Mortel", "acces": "DISPONIBLE SUR TV"}
LIBRE = {"debut": 1500, "fin": 1503, "titre": "Fiascorama", "acces": "AU CINÉMA"}
LU = {"v": 1, "etat": "lu", "bandeaux": [COUVERT, LIBRE]}
LIBRE_CORPS = "guid=ep-001&rang=1&debut=1500"  # ce que le formulaire de la ligne « Fiascorama » envoie
# `src/content.config.ts`, `extractionHistory[].llmProvider` : z.enum(['anthropic', 'openai']).
FOURNISSEURS_ADMIS = {"anthropic", "openai"}


@pytest.fixture
def depot(request, monkeypatch, tmp_path):
    """`fake_source`, un dossier `output` à part (le fichier des bandeaux s'écrit avec `ecrire`) et l'interrupteur mis."""
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    return request.getfixturevalue("fake_source")


def ecrire(source: str, contenu, guid: str = GUID) -> None:
    chemin = common.bandeaux_path_for(source, guid)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu), encoding="utf-8")


def page(source: str, guid: str = GUID) -> str:
    return rp.render_episode(source, guid)


def post(source: str, corps: str, route: str = "/add-bandeau") -> _FakeHandler:
    h = _FakeHandler(source, route, corps.encode())
    h.do_POST()
    return h


def fichiers_recos(source: str) -> set[str]:
    return {p.name for p in common.recos_dir_for(source).glob("*.json")}


def lignes(html: str) -> list:
    return parse(html).select(".bandeau-ligne")


def verifier_refus(source: str, h: _FakeHandler, avant: set[str], message: str) -> None:
    assert h._status == 303
    lieu = h._sent_headers["Location"]
    assert lieu.startswith("/ep?guid=ep-001") and "kind=error" in lieu
    assert message in urllib.parse.unquote(lieu)
    assert fichiers_recos(source) == avant  # rien créé


# ===== L'interrupteur ========================================================
@pytest.mark.parametrize("valeur", [None, "", "0", "oui", "true", "2"])
def test_interrupteur_coupe_ni_liste_ni_bouton_meme_avec_un_fichier_lu(depot, monkeypatch, valeur):
    ecrire(depot, LU)
    if valeur is None:
        monkeypatch.delenv("RECO_BANDEAUX")
    else:
        monkeypatch.setenv("RECO_BANDEAUX", valeur)
    html = page(depot)
    assert lignes(html) == []
    assert parse(html).select_one(".bandeaux-ecran, .bandeaux-etat") is None
    assert find_form(parse(html), "/add-bandeau") is None
    assert "Fiascorama" not in html and "Créer la carte" not in html


@pytest.mark.parametrize("contenu", [
    {"v": 1, "etat": "sans", "raison": "minutages d'Acast"},
    {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"},
    {"v": 1, "etat": "lu", "bandeaux": []},
])
def test_interrupteur_coupe_aucun_etat_du_fichier_n_est_dit(depot, monkeypatch, contenu):
    ecrire(depot, contenu)
    monkeypatch.delenv("RECO_BANDEAUX")
    assert parse(page(depot)).select_one(".bandeaux-ecran, .bandeaux-etat") is None


def test_interrupteur_coupe_la_route_refuse_et_ne_cree_rien(depot, monkeypatch):
    ecrire(depot, LU)
    monkeypatch.delenv("RECO_BANDEAUX")
    avant = fichiers_recos(depot)
    verifier_refus(depot, post(depot, LIBRE_CORPS), avant, "bandeaux de l'écran ne sont pas activés")


def test_interrupteur_coupe_un_episode_inconnu_renvoie_quand_meme_a_l_accueil(depot, monkeypatch):
    monkeypatch.delenv("RECO_BANDEAUX")
    h = post(depot, "guid=ep-999&rang=1&debut=1500")
    assert h._status == 303 and h._sent_headers["Location"] == "/"


# ===== La liste ==============================================================
def test_la_liste_ne_montre_que_le_bandeau_sans_carte(depot):
    ecrire(depot, LU)
    rangs = lignes(page(depot))
    assert len(rangs) == 1
    texte = text_of(rangs[0])
    assert "Fiascorama" in texte and "AU CINÉMA" in texte and "00:25:00" in texte
    assert "Mortel" not in texte


def test_le_minutage_est_un_lien_vers_ce_moment_de_la_video(depot):
    ecrire(depot, LU)
    lien = lignes(page(depot))[0].select_one("a.tc")
    assert "start=1500" in lien["href"] and lien["target"] == "ytplayer"


def test_la_liste_est_en_tete_de_l_episode_avant_les_cartes(depot):
    ecrire(depot, LU)
    html = page(depot)
    assert 0 < html.index('class="bandeaux-ecran"') < html.index('<div class="focus" data-focus>')


def test_chaque_ligne_a_un_bouton_qui_n_envoie_que_le_guid_le_rang_et_le_debut_de_controle(depot):
    ecrire(depot, LU)
    forme = lignes(page(depot))[0].find("form")
    assert forme["method"] == "post" and forme["action"] == "/add-bandeau"
    champs = {i["name"]: i["value"] for i in forme.find_all("input")}
    # Le rang dans le fichier, pas dans la liste montrée ; le début n'est qu'un contrôle.
    assert champs == {"guid": GUID, "rang": "1", "debut": "1500"}
    assert "Créer la carte" in text_of(forme)


def test_tous_couverts_la_liste_est_vide(depot):
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [COUVERT]})
    html = page(depot)
    assert lignes(html) == []
    assert "Aucun bandeau lu" not in html


def test_lu_sans_aucun_bandeau_le_dit(depot):
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": []})
    assert "Aucun bandeau lu sur cet épisode" in page(depot)  # durée inconnue : on garde l'affichage


ABSENTE = object()


@pytest.mark.parametrize("duree, dit", [
    (600, False), (3599, False), (3600, True), (5040, True), (ABSENTE, True),
    # Le JSON donne aussi la durée vide ou en texte ; la page ne doit pas planter.
    (None, True), ("5400", True), ("1800", False), ("abc", True),
])
def test_f4_aucun_bandeau_lu_ne_s_affiche_que_pour_un_episode_d_une_heure_ou_plus(depot, duree, dit):
    """D3, l'alerte d'une maquette changée n'a de sens que sur un épisode qui devrait en avoir ; la durée est
    celle de la vidéo (`youtubeDuration`), lue comme ailleurs dans la relecture ; inconnue, le message reste."""
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": []})
    ep = {"youtubeUrl": "https://www.youtube.com/watch?v=abc", **({} if duree is ABSENTE else {"youtubeDuration": duree})}

    html = render_panel(depot, GUID, ep, [])

    assert ("Aucun bandeau lu sur cet épisode" in html) is dit


@pytest.mark.parametrize("contenu,attendu", [
    ({"v": 1, "etat": "sans", "raison": "minutages d'Acast"}, "minutages d'Acast"),
    ({"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"}, "réseau coupé"),
])
def test_un_fichier_sans_ou_a_reprendre_donne_sa_raison_sans_liste(depot, contenu, attendu):
    ecrire(depot, contenu)
    html = page(depot)
    assert attendu in text_of(parse(html).select_one(".bandeaux-etat"))
    assert lignes(html) == []


@pytest.mark.parametrize("contenu", [None, "{pas du json", {"v": 2, "etat": "lu", "bandeaux": []}])
def test_fichier_absent_illisible_ou_hors_forme_n_ajoute_rien(depot, contenu, caplog):
    if contenu is not None:
        ecrire(depot, contenu)
    with caplog.at_level(logging.WARNING):
        html = page(depot)
    assert parse(html).select_one(".bandeaux-ecran, .bandeaux-etat") is None
    assert ("Bandeaux de ep-001" in caplog.text) is (contenu is not None)  # `bandeaux_lus` le journalise déjà


def test_un_titre_hostile_est_echappe_partout(depot):
    mechant = {"debut": 1500, "fin": 1503, "titre": '<script>alert("x")</script> "a" \'b\'', "acces": 'DISPONIBLE "<b>"'}
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [mechant]})
    html = page(depot)
    assert "<script>alert" not in html and "<b>\"" not in html
    assert "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;" in html
    ligne = lignes(html)[0]
    assert ligne.find("script") is None and "alert(" in text_of(ligne)  # du texte, jamais une balise


# ===== La route ===============================================================
def test_creer_la_carte_prend_tout_du_fichier(depot):
    ecrire(depot, LU)
    h = post(depot, f"{LIBRE_CORPS}&titre=Pirate&timestamp=00:00:01&title=Pirate")
    assert h._status == 303
    lieu = h._sent_headers["Location"]
    assert lieu.startswith("/ep?guid=ep-001") and "&edit=ds-0001&" in lieu and "kind=info" in lieu
    nouvelles = [r for r in map(common.read_json, (common.recos_dir_for(depot)).glob("*.json"))
                 if r.get("extractors") == ["bandeau"]]
    assert len(nouvelles) == 1
    carte = nouvelles[0]
    assert carte["title"] == "Fiascorama" and carte["timestamp"] == "00:25:00"
    assert carte["transcriptSource"] == "youtube" and carte["extractors"] == ["bandeau"]
    assert carte["status"] == "draft" and carte["types"] == ["autre"]
    assert carte["episodeGuid"] == GUID and carte["sourceId"] == depot


def test_la_carte_ajoutee_a_la_main_reste_la_meme(depot):
    h = post(depot, "guid=ep-001", "/add-reco")
    assert h._status == 303
    nouvelle = next(common.read_json(p) for p in common.recos_dir_for(depot).glob("*.json")
                    if common.read_json(p)["title"] == "Nouvelle reco")
    assert nouvelle["extractors"] == ["manual"] and "timestamp" not in nouvelle and "transcriptSource" not in nouvelle


@pytest.mark.parametrize("corps", [
    "guid=ep-001", "guid=ep-001&rang=", "guid=ep-001&rang=%20",
    "guid=ep-001&rang=abc", "guid=ep-001&rang=-1", "guid=ep-001&rang=1.5", "guid=ep-001&rang=1e0",
    "guid=ep-001&rang=%C2%B2", "guid=ep-001&rang=%D9%A1", "guid=ep-001&rang=0x1", "guid=ep-001&rang=2&debut=1500",
    "guid=ep-001&rang=99999999999999999999&debut=1500",
])
def test_un_rang_absent_non_entier_ou_hors_liste_est_refuse(depot, corps):
    ecrire(depot, LU)
    avant = fichiers_recos(depot)
    h = post(depot, corps)
    verifier_refus(depot, h, avant, "bandeau")


@pytest.mark.parametrize("corps, message", [
    ("guid=ep-001&rang=1", "Début de bandeau absent ou invalide"),
    ("guid=ep-001&rang=1&debut=", "Début de bandeau absent ou invalide"),
    ("guid=ep-001&rang=1&debut=-1500", "Début de bandeau absent ou invalide"),
    ("guid=ep-001&rang=1&debut=1500.0", "Début de bandeau absent ou invalide"),
    ("guid=ep-001&rang=1&debut=631", "n'est plus celui de la page"),  # le début d'un autre bandeau : la liste a changé
    ("guid=ep-001&rang=1&debut=1501", "n'est plus celui de la page"),
])
def test_f1_le_debut_du_formulaire_doit_etre_celui_du_bandeau_de_ce_rang(depot, corps, message):
    """Le fichier a pu être relu entre l'affichage et le clic ; sans ce contrôle la carte aurait un autre titre."""
    ecrire(depot, LU)
    avant = fichiers_recos(depot)
    verifier_refus(depot, post(depot, corps), avant, message)


def test_f1_apres_une_relecture_qui_change_la_liste_le_clic_d_une_page_perimee_est_refuse(depot):
    ecrire(depot, LU)
    page_vue = lignes(page(depot))[0].find("form")  # le bandeau « Fiascorama », rang 1, début 1500
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [COUVERT, {**LIBRE, "debut": 1400, "fin": 1403, "titre": "Karma"}, LIBRE]})  # relu : un autre au rang 1
    avant = fichiers_recos(depot)
    corps = "&".join(f"{i['name']}={i['value']}" for i in page_vue.find_all("input"))

    verifier_refus(depot, post(depot, corps), avant, "n'est plus celui de la page")


@pytest.mark.parametrize("contenu,message", [
    (None, "Pas de bandeaux lus"),
    ({"v": 1, "etat": "sans", "raison": "pas de vidéo"}, "Pas de bandeaux lus"),
    ({"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau"}, "Pas de bandeaux lus"),
    ("{pas du json", "Pas de bandeaux lus"),
    ({"v": 3, "etat": "lu", "bandeaux": [LIBRE]}, "Pas de bandeaux lus"),
])
def test_un_fichier_absent_sans_a_reprendre_ou_hors_forme_est_refuse(depot, contenu, message):
    if contenu is not None:
        ecrire(depot, contenu)
    avant = fichiers_recos(depot)
    h = post(depot, "guid=ep-001&rang=0&debut=631")
    verifier_refus(depot, h, avant, message)


def test_un_bandeau_deja_couvert_est_refuse(depot):
    ecrire(depot, LU)
    with common.transcript_path_for(depot, GUID).open("a", encoding="utf-8") as f:
        f.write("[00:25:00] Voici Fiascorama.\n")  # la phrase de la carte créée plus bas est dans la transcription
    avant = fichiers_recos(depot)
    h = post(depot, "guid=ep-001&rang=0&debut=631")  # « Mortel » a déjà sa carte
    verifier_refus(depot, h, avant, "déjà une carte")
    post(depot, LIBRE_CORPS)
    cree = fichiers_recos(depot)
    assert len(cree - avant) == 1
    h = post(depot, LIBRE_CORPS)  # un second clic, sur une page périmée
    verifier_refus(depot, h, cree, "déjà une carte")


@pytest.mark.parametrize("corps", ["guid=ep-999&rang=0&debut=631", "guid=&rang=0&debut=631", "guid=bad+guid&rang=0&debut=631", "rang=0&debut=631"])
def test_un_episode_inconnu_ou_un_guid_invalide_renvoie_a_l_accueil(depot, corps):
    ecrire(depot, LU)
    ecrire(depot, LU, "ep-999")
    avant = fichiers_recos(depot)
    h = post(depot, corps)
    assert h._status == 303 and h._sent_headers["Location"] == "/"
    assert fichiers_recos(depot) == avant


@pytest.mark.parametrize("guid", ["", "bad+guid"])
def test_un_guid_invalide_est_journalise_comme_tel_avant_toute_lecture_d_episode(depot, caplog, guid):
    """Le guid est validé par `_RE_GUID` avant de chercher l'épisode : le journal dit « invalide », pas seulement « inconnu »."""
    ecrire(depot, LU)
    with caplog.at_level(logging.WARNING):
        h = post(depot, f"guid={guid}&rang=1&debut=1500")
    assert h._sent_headers["Location"] == "/"
    assert "POST /add-bandeau : guid manquant ou invalide" in caplog.text


def test_la_route_garde_la_protection_des_formulaires(depot):
    ecrire(depot, LU)
    avant = fichiers_recos(depot)
    h = _FakeHandler(depot, "/add-bandeau", LIBRE_CORPS.encode())
    h.headers["Origin"] = "http://evil.example"
    h.do_POST()
    assert h._status == 403 and fichiers_recos(depot) == avant
    g = _FakeHandler(depot, "/add-bandeau?guid=ep-001&rang=1")
    g.do_GET()
    assert g._status == 404 and fichiers_recos(depot) == avant


# ===== Le chemin d'Étienne ===================================================
def test_de_la_liste_a_la_carte_puis_a_l_ecart(depot):
    ecrire(depot, LU)
    assert "Fiascorama" in text_of(lignes(page(depot))[0])

    h = post(depot, LIBRE_CORPS)
    nouvelle_id = h._sent_headers["Location"].split("edit=")[1].split("&")[0]
    assert lignes(page(depot)) == []  # la carte brouillon couvre le bandeau

    post(depot, f"id={nouvelle_id}&action=discard", "/save")
    carte = common.read_json(next(p for p in common.recos_dir_for(depot).glob("*.json")
                                  if common.read_json(p)["id"] == nouvelle_id))
    assert carte["status"] == "discarded"
    html = page(depot)
    assert lignes(html) == []  # créer puis écarter ne fait pas revenir la ligne
    assert find_form(parse(html), "/add-bandeau") is None


# ===== Une carte « bandeau » ré-extraite ====================================
@pytest.mark.parametrize("extracteurs, attendu", [
    (["bandeau"], ["anthropic", "anthropic"]),
    (["manual"], ["anthropic", "anthropic"]),
    (["openai"], ["openai", "anthropic"]),  # un fournisseur connu garde son nom
])
def test_une_carte_sans_historique_reextraite_a_un_fournisseur_que_le_schema_admet(extracteurs, attendu):
    """Une carte créée depuis un bandeau (ou à la main) n'a pas d'historique : `_merge_reco` en forge une entrée,
    dont le fournisseur est lu dans `extractors[0]`. « bandeau » écrit tel quel cassait la construction du site."""
    carte = {"id": "ds-0001", "title": "Fiascorama", "timestamp": "00:25:00", "transcriptSource": "youtube",
             "types": ["autre"], "status": "draft", "extractors": extracteurs}
    nouvelle = {"title": "Fiascorama", "type": "film", "timestamp": "00:25:10"}

    fusion = extract_recos._merge_reco(carte, nouvelle, "anthropic", "youtube", "large-v3", "claude-haiku-4-5",
                                       "main-cpu", file_mtime_iso="2026-12-01T10:00:00+00:00")

    fournisseurs = [e["llmProvider"] for e in fusion["extractionHistory"]]
    assert sorted(fournisseurs) == sorted(attendu)
    assert set(fournisseurs) <= FOURNISSEURS_ADMIS
    assert set(fusion["extractors"]) <= FOURNISSEURS_ADMIS


# ===== La lecture que la chaîne n'enverra plus ========================
YT = "yt-ep-001"
ABANDON = [
    pytest.param({"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429 yt-dlp"}, "429 yt-dlp", id="a-reprendre"),
    pytest.param("{pas du json", "illisible", id="abime"),
]
COMMANDE = ("pour la relancer, arrêter la page, puis lancer lire-bandeaux --guid yt-ep-001 puis rapprocher --guid "
            "yt-ep-001 (section « Relire un épisode » de deploy/venus/README.md).")
COMMANDE_FINALISE = ("pour la relancer, arrêter la page, puis lancer lire-bandeaux --guid yt-ep-001 (aucune carte ne lui "
                     "sera créée : il est finalisé) (section « Relire un épisode » de deploy/venus/README.md).")


def _episode_youtube(source: str) -> None:
    """Une fiche `yt-…` transcrite depuis YouTube, avec sa transcription."""
    fiche = {"guid": YT, "title": "Un épisode YouTube", "transcriptSource": "youtube", "transcriptStatus": "auto",
             "youtubeUrl": "https://www.youtube.com/watch?v=aaaaaaaaaaa"}
    (common.EPISODES_DIR / source / f"{YT}.json").write_text(json.dumps(fiche), encoding="utf-8")
    transcription = common.transcript_path_for(source, YT)
    transcription.parent.mkdir(parents=True, exist_ok=True)
    transcription.write_text("[00:00:01] bonjour\n", encoding="utf-8")


def _etat_chaine(source: str, **champs) -> None:
    chemin = common.OUTPUT_DIR / "pipeline" / f"{common.slugify(source)}.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"extracted": [], "finalized": [], "published": [], **champs}), encoding="utf-8")


def _panneau(source: str) -> str | None:
    bloc = parse(page(source, YT)).select_one(".bandeaux-etat")
    return None if bloc is None else text_of(bloc)


@pytest.mark.parametrize(("contenu", "raison"), ABANDON)
@pytest.mark.parametrize(("etat", "commande"), [
    ({"extracted": [YT]}, COMMANDE), ({"finalized": [YT]}, COMMANDE_FINALISE)], ids=["extrait-sans-inscription", "finalise"])
def test_un_episode_que_la_chaine_ne_suit_plus_dit_lecture_abandonnee_et_les_commandes_qu_elle_accepte(
        depot, contenu, raison, etat, commande):
    _episode_youtube(depot)
    _etat_chaine(depot, **etat)
    ecrire(depot, contenu, YT)
    texte = _panneau(depot)
    assert texte.startswith(f"Bandeaux lus à l'écran : lecture abandonnée ({raison}")
    assert texte.endswith(f") : {commande}")
    assert "à reprendre" not in texte


def test_un_fichier_absent_ne_dit_pas_lecture_abandonnee(depot):
    """Aucune tentative n'a laissé de trace (épisode d'avant la mise en service, transcription effacée) : la copie de
    la V2 ne dit rien, et la V1 non plus ; sinon le vrai cas, un épisode que la chaîne ne suit plus, se noie."""
    _episode_youtube(depot)
    _etat_chaine(depot, finalized=[YT])
    assert _panneau(depot) is None


@pytest.mark.parametrize("etat", [{}, {"extracted": [YT]}], ids=["pas-extrait", "extrait-et-inscrit"])
def test_tant_que_la_chaine_suit_l_episode_la_page_promet_la_reprise(depot, etat):
    import rapprochement_bandeaux
    _episode_youtube(depot)
    _etat_chaine(depot, **etat)
    if etat:
        rapprochement_bandeaux.inscrire(depot, YT)
    ecrire(depot, {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"}, YT)

    texte = _panneau(depot)

    assert "lecture à reprendre (réseau coupé)" in texte and "abandonnée" not in texte


def test_sans_etat_de_la_chaine_la_page_dit_le_suivi_inconnu_sans_rien_promettre(depot):
    """On ne sait pas si la chaîne suit l'épisode : la page n'affirme ni qu'elle l'a lâché ni qu'elle le reprendra."""
    _episode_youtube(depot)
    ecrire(depot, {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"}, YT)
    assert _panneau(depot) == "Bandeaux lus à l'écran : état de la chaîne illisible ou absent : suivi inconnu."


@pytest.mark.parametrize(("contenu", "raison"), ABANDON)
def test_interrupteur_coupe_toujours_rien(depot, monkeypatch, contenu, raison):
    _episode_youtube(depot)
    _etat_chaine(depot, finalized=[YT])
    ecrire(depot, contenu, YT)
    monkeypatch.delenv("RECO_BANDEAUX")
    assert parse(page(depot, YT)).select_one(".bandeaux-ecran, .bandeaux-etat") is None
