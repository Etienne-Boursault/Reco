"""La relecture montre les bandeaux lus à l'écran que aucune carte ne couvre, et crée la carte d'un clic
(PR-BANDEAUX, B5a).

Demande d'Étienne du 30/11/2026 : « les bandeaux est un excellent détecteur des oeuvres [...] que moi, ensuite,
peux valider comme reco ou citation ».

Mutations vues rouges (F6) : l'appariement qui ignore les cartes écartées ; la liste qui n'échappe pas le titre ;
la route qui prend le titre ou le minutage du formulaire au lieu du fichier ; la route qui ne contrôle pas le rang
(`int()` seul, rang négatif lu depuis la fin) ; le champ `transcriptSource` retiré ; le refus d'un bandeau déjà couvert
retiré ; la route sans la garde d'origine.
"""
from __future__ import annotations

import json
import logging
import urllib.parse

import pytest

import common
import review_render_page as rp
from _html_helpers import find_form, parse, text_of
from review_bandeaux import render_panel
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


@pytest.fixture
def depot(request, monkeypatch, tmp_path):
    """`fake_source`, et un dossier `output` à part : le fichier des bandeaux s'écrit avec `ecrire`."""
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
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


def test_chaque_ligne_a_un_bouton_qui_n_envoie_que_le_guid_le_rang_et_le_debut_de_controle(depot):
    ecrire(depot, LU)
    forme = lignes(page(depot))[0].find("form")
    assert forme["method"] == "post" and forme["action"] == "/add-bandeau"
    champs = {i["name"]: i["value"] for i in forme.find_all("input")}
    # Le rang dans le fichier, pas dans la liste montrée ; le début n'est qu'un contrôle (F-1, tour 1).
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
    # E2-1 (tour 2) : le JSON donne aussi la durée vide ou en texte ; la page ne doit pas planter.
    (None, True), ("5400", True), ("1800", False), ("abc", True),
])
def test_f4_aucun_bandeau_lu_ne_s_affiche_que_pour_un_episode_d_une_heure_ou_plus(depot, duree, dit):
    """F-4 (tour 1) : D3, l'alerte d'une maquette changée n'a de sens que sur un épisode qui devrait en avoir ; la durée est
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
    """F-1 (tour 1) : le fichier a pu être relu entre l'affichage et le clic ; sans ce contrôle la carte aurait un autre titre."""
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


# ===== BANDEAUX A (28/12/2026) : les accès inconnus remontent dans la relecture ==============================
INCONNUS = {"inconnus": [{"debut": 5191, "texte": "HIIPS.//0CIOBREROSE.<b>"}], "inconnus_total": 3}


def _inconnus(html: str):
    return parse(html).select_one(".bandeaux-inconnus")


@pytest.mark.parametrize("interrupteur", ["1", ""], ids=["mis", "coupé"])
@pytest.mark.parametrize("bandeaux", [[COUVERT, LIBRE], [COUVERT], []], ids=["libre", "tous couverts", "aucun"])
def test_les_acces_inconnus_s_affichent_avec_leur_minutage_dans_tous_les_cas(depot, monkeypatch, bandeaux, interrupteur):
    """Interrupteur mis, la page passe par `review_bandeaux_v1` ; coupé, par `review_bandeaux`."""
    monkeypatch.setenv("RECO_BANDEAUX", interrupteur)
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": bandeaux, **INCONNUS})
    bloc = _inconnus(page(depot))
    texte = text_of(bloc)
    assert "HIIPS.//0CIOBREROSE.<b>" in texte  # échappé : le texte vient de l'écran
    assert "+ 2 autres" in texte  # F23 : la liste coupée dit ce qui reste
    assert "start=5191" in bloc.select_one("a.tc")["href"]


def test_une_ligne_a_revoir_montre_son_titre_et_dit_quand_un_nom_l_a_ecartee(depot):
    """Le titre dit de quelle œuvre il s'agit ; une ligne écrite sans lui se lit encore."""
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [], "inconnus_total": 3, "inconnus": [
        {"debut": 70, "titre": "KARMA <i>", "texte": "WWW.KARMA-LEFILM.FR", "personne": True},
        {"debut": 90, "titre": "MARÉE BASSE", "texte": "PRIX LIBRE"}, {"debut": 95, "texte": "SANS TITRE LU"}]})
    karma, maree, ancienne = (text_of(li) for li in _inconnus(page(depot)).select("li"))
    assert "KARMA <i>" in karma and "WWW.KARMA-LEFILM.FR" in karma
    assert "nom proche d'une personne de l'épisode" in karma
    assert "MARÉE BASSE" in maree and "PRIX LIBRE" in maree and "personne" not in maree
    assert "SANS TITRE LU" in ancienne and "None" not in ancienne


def test_sans_acces_inconnu_aucun_bloc(depot):
    ecrire(depot, LU)
    assert _inconnus(page(depot)) is None


def test_un_acces_inconnu_seul_ne_dit_pas_autres(depot):
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [], "inconnus": INCONNUS["inconnus"], "inconnus_total": 1})
    assert "autre" not in text_of(_inconnus(page(depot)))


def test_un_journal_des_acces_inconnus_illisible_se_dit_inconnu(depot):
    """F22 : un journal abîmé ne fait pas disparaître le bloc, qui dit « inconnu » au lieu de laisser croire à aucun."""
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [COUVERT, LIBRE], "inconnus": [{"debut": -1, "texte": "X"}],
                   "inconnus_total": 1})
    html = page(depot)
    assert "Le journal de l'épisode est illisible" in text_of(_inconnus(html))
    assert parse(html).select_one(".bandeaux-ecran") is not None  # les bandeaux restent lus
