"""L'étape `rapprocher` : ce qu'elle écrit dans la marque, ce qu'elle envoie, et ce qu'elle ne rejoue jamais, même après un
geste d'Étienne sur la page de relecture (chaque geste est joué par le code réel de ses routes).

Décision d'Étienne du 1/12/2026, « R1 A » (19 h 47) : l'audio et l'écran vont en parallèle. Le dépôt est un dossier
temporaire, le client du modèle un double (`_reecoute_fakes`), l'horloge est injectée ; les attendus sont écrits en dur.

Mutations vues rouges : un bandeau fondu non écrit `couvert` ; un bandeau déjà vu laissé dans son groupe ; une carte
créée non retenue dans la marque ; `en-cours` non écrit avant l'appel ; le guid laissé dans les liens cherchés ; la
sonde qui compte un épisode relu ; `--guid` qui ne refuse pas un épisode relu.
"""
from __future__ import annotations

import json
import urllib.parse

import pytest

import common
import rapprochement_bandeaux as rap
import review_undo
from _rapprochement_fakes import (
    T0,
    TITRE,
    URL,
    entree,
    etat_chaine,
    marquer,
    octets,
    passer,
    plus,
    sonde,
    vus,
)
from _reecoute_fakes import (
    CITATION_FOLAMOUR,
    CITATION_RUMOURS,
    FOLAMOUR,
    GAULLE,
    GUID,
    RUMOURS,
    SOURCE,
    Client,
    _bandeaux,
    _carte,
    _fiches,
    _reco,
    _transcription,
    monter_depot,
)
from test_review_server import (  # noqa: F401 — la fixture vide les caches
    _clear_review_server_caches,
    _FakeHandler,
)

depot = pytest.fixture(monter_depot)

MESSAGE_FOLAMOUR = (f"🖥️ {TITRE} : réécoute autour des bandeaux de l'écran + 1 carte(s) retrouvée(s) à l'audio grâce à "
                    f"l'écran\n{URL}/ep?guid={GUID}")


def un_client():
    """Folamour et Rumours dans un seul appel (fenêtres qui se chevauchent), Gaulle dans un autre, où l'audio ne dit rien."""
    return Client([_reco("Rumours", CITATION_RUMOURS, dit="Rumors"), _reco("Docteur Folamour", CITATION_FOLAMOUR)], [])


def premier_passage():
    _bandeaux(FOLAMOUR, RUMOURS, GAULLE)
    rap.inscrire(SOURCE, GUID)
    state, client = etat_chaine(), un_client()
    code, messages = passer(client, state)
    assert (code, len(client.appels), len(messages)) == (0, 2, 1)
    return state


# ===== l'écriture de la marque et le message ===================================
def test_un_bandeau_libre_donne_une_carte_une_marque_creee_et_un_message(depot):
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)
    state, client = etat_chaine(), Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)])

    code, messages = passer(client, state)

    assert (code, len(client.appels), messages) == (0, 1, [MESSAGE_FOLAMOUR])
    assert vus() == {"DOCTEUR FOLAMOUR 7": ("creee", 1)}
    assert entree(FOLAMOUR)["carte"] == "ds-0001"
    assert [f["title"] for f in _fiches().values()] == ["Docteur Folamour"]


def test_un_bandeau_sans_oeuvre_a_l_audio_est_note_vide_et_le_message_le_dit(depot):
    _bandeaux(GAULLE)
    rap.inscrire(SOURCE, GUID)

    code, messages = passer(Client([]), etat_chaine())

    assert (code, vus()) == (0, {"LA BATAILLE DE GAULLE": ("vide", 1)})
    attendu = (f"🖥️ {TITRE} : réécoute autour des bandeaux de l'écran (1 bandeau(x) de l'écran sans œuvre à "
               f"l'audio)\n{URL}/ep?guid={GUID}")
    assert messages == [attendu]


def test_la_carte_creee_retire_l_episode_des_liens_cherches_et_pas_un_bandeau_vide(depot):
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)
    sans_carte, avec_carte = etat_chaine(), etat_chaine()

    passer(Client([]), sans_carte)
    marque = rap.chemin(SOURCE, GUID)
    marque.unlink()
    rap.inscrire(SOURCE, GUID)
    passer(Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)]), avec_carte)

    assert (sans_carte["liensCherches"], avec_carte["liensCherches"]) == ([GUID], [])


def test_un_bandeau_fondu_dans_une_carte_de_l_audio_s_ecrit_couvert_sans_appel_ni_message(depot):
    _carte("0001", "ds-0001", "Docteur Folamour", "00:14:42")
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)
    state, client = etat_chaine(), Client()
    assert sonde(state) == 0

    code, messages = passer(client, state)

    assert (code, client.appels, messages) == (0, [], [])
    assert vus() == {"DOCTEUR FOLAMOUR 7": ("couvert", 0)}
    assert sonde(state) == 3


def test_un_bandeau_de_bruit_s_ecrit_couvert_sans_appel_et_la_sonde_se_tait(depot):
    _bandeaux({"debut": 100, "fin": 102, "titre": "TV", "acces": "VOD"})
    rap.inscrire(SOURCE, GUID)
    state, client = etat_chaine(), Client()
    assert sonde(state) == 0

    passer(client, state)

    assert (client.appels, vus()) == ([], {"TV": ("couvert", 0)})
    assert sonde(state) == 3


def test_un_bandeau_deja_vu_est_retire_de_son_groupe_et_un_groupe_vide_n_est_pas_demande(depot):
    _transcription("".join(f"[{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}] ligne {s}\n" for s in range(900, 3200, 10)))
    premier = {"debut": 1000, "fin": 1002, "titre": "FIASCORAMA", "acces": "TV"}
    second = {"debut": 3000, "fin": 3002, "titre": "FIASCORAMA", "acces": "TV"}
    seul = {"debut": 2000, "fin": 2002, "titre": "POINT LIMITE", "acces": "TV"}
    _bandeaux(premier, seul, second)
    marquer((premier, "vide", 1, T0), (seul, "refusees", 1, T0))
    client = Client([])

    passer(client, etat_chaine())

    assert len(client.appels) == 1
    contenu = client.appels[0]["messages"][0]["content"]
    assert "00:50:00" in contenu and "[00:16:50] ligne 1010" not in contenu and "POINT LIMITE" not in contenu
    assert [(entree(b)["etat"], entree(b)["essais"]) for b in (premier, second, seul)] == [
        ("vide", 1), ("vide", 1), ("refusees", 1)]


def test_l_interrupteur_coupe_l_etape_ne_fait_rien_et_la_sonde_rend_3(depot, monkeypatch):
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)
    avant, client = octets(), Client()
    monkeypatch.delenv("RECO_BANDEAUX")

    code, messages = passer(client, etat_chaine())

    assert (code, client.appels, messages, octets(), sonde(etat_chaine())) == (0, [], [], avant, 3)


# ===== rien ne se rejoue =======================================================
def test_le_second_passage_ne_fait_aucun_appel_n_envoie_rien_et_laisse_la_marque_a_l_octet(depot):
    state = premier_passage()
    avant, client = octets(), Client()

    code, messages = passer(client, state, plus(5))

    assert (code, client.appels, messages, octets(), sonde(state, plus(5))) == (0, [], [], avant, 3)


def post(route: str, **champs) -> None:
    h = _FakeHandler(SOURCE, route, urllib.parse.urlencode(champs).encode())
    h.do_POST()
    assert h._status in (200, 303), (route, h._status, h.wfile.getvalue()[:300])


def supprimer_la_carte_de_folamour():
    post("/delete-reco", id="ds-0001")
    assert "0001.json" not in _fiches()


def fusionner_rumours_dans_folamour():
    post("/merge-recos", guid=GUID, cluster_ids="ds-0001,ds-0002", keep_id="ds-0001", action="merge")
    assert "0001.json" in _fiches() and "0002.json" not in _fiches()


def renommer_la_carte_sans_ressemblance():
    post("/edit", id="ds-0001", title="The Good, the Bad and the Ugly", types="film")
    assert _fiches()["0001.json"]["title"] == "The Good, the Bad and the Ugly"


def ecarter_la_carte_de_folamour():
    post("/save", id="ds-0001", action="discard")
    assert _fiches()["0001.json"]["status"] == "discarded"


def creer_par_le_bouton_puis_supprimer():
    post("/add-bandeau", guid=GUID, rang="2", debut="1603")
    assert _fiches()["0003.json"]["extractors"] == ["bandeau"]
    post("/delete-reco", id="ds-0003")
    assert "0003.json" not in _fiches()


@pytest.mark.parametrize("geste", [supprimer_la_carte_de_folamour, fusionner_rumours_dans_folamour,
                                   renommer_la_carte_sans_ressemblance, ecarter_la_carte_de_folamour,
                                   creer_par_le_bouton_puis_supprimer], ids=lambda g: g.__name__)
def test_un_geste_d_etienne_sur_la_page_ne_relance_aucun_appel(depot, monkeypatch, tmp_path, geste):
    monkeypatch.setattr(review_undo, "_UNDO_ROOT", tmp_path / "review-undo")
    state = premier_passage()
    avant, client = octets(), Client()

    geste()
    code, messages = passer(client, state, plus(120))

    assert (code, client.appels, messages, octets(), sonde(state, plus(120))) == (0, [], [], avant, 3)


def test_la_carte_de_l_audio_supprimee_ne_fait_pas_revenir_le_bandeau_qu_elle_couvrait(depot, monkeypatch, tmp_path):
    monkeypatch.setattr(review_undo, "_UNDO_ROOT", tmp_path / "review-undo")
    _carte("0001", "ds-0001", "Docteur Folamour", "00:14:42")
    _carte("0002", "ds-0002", "Dune", "00:40:00")  # un brouillon reste : l'épisode n'est pas relu
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)
    state = etat_chaine()
    passer(Client(), state)
    avant, client = octets(), Client()

    post("/delete-reco", id="ds-0001")
    code, messages = passer(client, state, plus(120))

    assert (code, client.appels, messages, octets(), sonde(state, plus(120))) == (0, [], [], avant, 3)


def test_les_deux_bandeaux_d_un_groupe_sont_notes_et_aucun_ne_revient_apres_la_suppression_de_la_carte(
        depot, monkeypatch, tmp_path):
    monkeypatch.setattr(review_undo, "_UNDO_ROOT", tmp_path / "review-undo")
    second = {"debut": 1000, "fin": 1002, "titre": "DOCTEUR FOLAMOUR 7", "acces": "VOD"}
    _bandeaux(FOLAMOUR, second)
    rap.inscrire(SOURCE, GUID)
    state, client = etat_chaine(), Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)])
    passer(client, state)
    assert (len(client.appels), entree(FOLAMOUR)["carte"], entree(second)["carte"]) == (1, "ds-0001", "ds-0001")
    avant, suivant = octets(), Client()

    post("/delete-reco", id="ds-0001")
    code, messages = passer(suivant, state, plus(120))

    assert (code, suivant.appels, messages, octets(), sonde(state, plus(120))) == (0, [], [], avant, 3)


# ===== les liens ===============================================================
@pytest.mark.parametrize("rejete", [False, True])
def test_la_carte_du_passage_suivant_recoit_ses_liens_et_un_lien_rejete_ne_revient_pas(depot, rejete):
    import liens_avant_relecture as lien

    url = "https://exemple.test/docteur-folamour"
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)
    state = etat_chaine()
    assert lien.a_chercher(SOURCE, state) == []
    passer(Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)]), state)
    if rejete:
        chemin = depot / "recos" / SOURCE / "0001.json"
        fiche = json.loads(chemin.read_text(encoding="utf-8"))
        chemin.write_text(json.dumps({**fiche, "linksRejected": [url]}), encoding="utf-8")

    def fausse_passe(source_id, ids):
        for rid in ids:
            chemin = common.recos_dir_for(source_id) / f"{rid}.json"  # la copie de travail des passes
            fiche = json.loads(chemin.read_text(encoding="utf-8"))
            chemin.write_text(json.dumps({**fiche, "links": [{"url": url, "label": "fiche"}]}), encoding="utf-8")

    assert [e["guid"] for _, e in lien.a_chercher(SOURCE, state)] == [GUID]
    notes: list[str] = []
    lien.chercher(SOURCE, notes.append, state, passes=[("fausse", fausse_passe)])

    assert [lien_["url"] for lien_ in _fiches()["0001.json"].get("links", [])] == ([] if rejete else [url])
    assert state["liensCherches"] == [GUID] and len(notes) == 1


# ===== `--guid` ================================================================
def test_guid_inscrit_l_episode_extrait_puis_le_rapproche(depot):
    _bandeaux(FOLAMOUR)
    state, client = etat_chaine(), Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)])
    assert not rap.inscrit(SOURCE, GUID) and sonde(state) == 3

    code, messages = passer(client, state, guid=GUID)

    assert (code, len(client.appels), messages) == (0, 1, [MESSAGE_FOLAMOUR])
    assert rap.inscrit(SOURCE, GUID) and vus() == {"DOCTEUR FOLAMOUR 7": ("creee", 1)}


def test_guid_refuse_l_interrupteur_coupe_et_le_dit(depot, monkeypatch, caplog):
    _bandeaux(FOLAMOUR)
    monkeypatch.delenv("RECO_BANDEAUX")
    client = Client()

    code, _ = passer(client, etat_chaine(), guid=GUID)

    assert (code, client.appels, rap.inscrit(SOURCE, GUID)) == (1, [], False)
    assert f"rapprocher --guid {GUID} refusé : RECO_BANDEAUX n'est pas mis à 1" in caplog.text


@pytest.mark.parametrize("etat, raison", [
    ({"finalized": [GUID]}, "il est déjà finalisé ou publié"),
    ({"published": [GUID]}, "il est déjà finalisé ou publié"),
    ({"extracted": []}, "il n'est pas encore extrait"),
])
def test_guid_refuse_un_episode_finalise_publie_ou_pas_extrait_sans_l_inscrire(depot, caplog, etat, raison):
    _bandeaux(FOLAMOUR)
    client = Client()

    code, _ = passer(client, etat_chaine(**etat), guid=GUID)

    assert (code, client.appels, rap.inscrit(SOURCE, GUID)) == (1, [], False)
    assert f"rapprocher --guid {GUID} refusé : {raison}" in caplog.text


def test_guid_refuse_un_episode_relu_et_un_guid_inconnu(depot, caplog):
    _carte("0001", "ds-0001", "Dune", "00:40:00", status="validated")
    _bandeaux(FOLAMOUR)
    client = Client()

    assert passer(client, etat_chaine(), guid=GUID)[0] == 1
    assert passer(client, etat_chaine(), guid="yt-inconnu")[0] == 1

    assert (client.appels, rap.inscrit(SOURCE, GUID)) == ([], False)
    assert "il est relu de bout en bout" in caplog.text and "épisode inconnu" in caplog.text


def test_la_lecture_a_la_main_apres_l_extraction_la_sonde_rend_3_puis_0_puis_les_cartes_sont_creees(depot):
    rap.inscrire(SOURCE, GUID)  # extrait et inscrit, mais le fichier de bandeaux n'est pas encore lu
    state = etat_chaine()
    assert sonde(state) == 3

    _bandeaux(FOLAMOUR)  # `lire-bandeaux --guid` vient de l'écrire
    assert sonde(state) == 0
    code, messages = passer(Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)]), state)

    assert (code, messages, sonde(state)) == (0, [MESSAGE_FOLAMOUR], 3)
