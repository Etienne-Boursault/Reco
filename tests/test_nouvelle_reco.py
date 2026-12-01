"""Tests de `tools/nouvelle_reco.py` : l'allocation d'une carte, et la réécoute des bandeaux branchée dans la chaîne.

Décisions d'Étienne du 1/12/2026 (14 h 38 : l'audio et l'écran en parallèle ; 14 h 47 : comparés par leurs plages ;
15 h 48 : « pas d'oeuvre au bandeau sans l'audio ») : un bandeau sans carte ne fait plus une carte du texte lu à l'écran,
mais d'une œuvre que le modèle retrouve à l'audio autour de lui. Les attendus sont écrits en dur ; aucune API, aucun
réseau : le client du modèle est une doublure (`_reecoute_fakes.Client`), la chaîne (`tne.extraire`) tourne avec un
extracteur doublure. La règle elle-même (fenêtres, choix, secours) est testée dans `test_reecoute_bandeaux*.py`.

Mutations vues rouges (F6), sur le code de `nouvelle_reco.py` et de la chaîne :
- `os.link` remplacé par `os.replace` : le fichier existant est remplacé, `test_un_fichier_pris_entre_temps_...` ;
- numéro calculé sur l'`id` seul, ou sur le nom seul : `test_un_fichier_illisible_...` et `test_un_nom_plus_grand_...` ;
- la réécoute appelée interrupteur coupé : `test_interrupteur_coupe_...` ; fichier non `lu` : `test_fichier_pas_lu_...` ;
- appel placé avant le calage : `test_les_cartes_se_creent_apres_le_calage` ;
- exception laissée remonter : `test_une_exception_laisse_l_episode_extrait_...` ;
- compte des cartes remplacé par celui des appels, ou des groupes : `test_le_message_compte_les_cartes_...` ;
- carte faite du texte de l'écran à la place de la réécoute, ou réécoute rejouée au second passage :
  `test_les_cartes_retrouvees_...` et `test_un_second_passage_...` ;
- modèle ou secours de la chaîne non transmis : `test_la_chaine_passe_son_client_...`.
"""
from __future__ import annotations

import contextlib
import json
import os
from types import SimpleNamespace

import pytest

import bandeaux_v1
import common
import nouvelle_reco as nr
import reecoute_bandeaux
import traiter_nouveaux_episodes as tne
from _reecoute_fakes import Client, Introuvable, _reco

SOURCE = "demo-source"
GUID = "yt-a"
TRANSCRIPTION = ("[00:10:25] une phrase\n[00:10:30] la phrase de mortel\n[00:10:35] la suite\n"
                 "[00:24:50] on parle d'un film\n[00:25:00] Fiascorama est une série de courts métrages\n"
                 "[00:41:30] et puis un autre\n[00:41:40] le film Hippocrate m'a marqué\n")
CITATION_FIASCORAMA = "Fiascorama est une série de courts métrages"
CITATION_HIPPOCRATE = "le film Hippocrate m'a marqué"


def _b(debut: int, titre: str, fin: int | None = None) -> dict:
    return {"debut": debut, "fin": debut + 2 if fin is None else fin, "titre": titre, "acces": "AU CINÉMA"}


# Mortel : fondu dans la carte de l'audio (631 s) ; deux « Fiascorama » : un seul groupe, un appel ; « XX » : aucune
# ligne de transcription dans sa fenêtre, donc aucun appel ; « HIPPOCRATE » : un second appel.
LUS = [_b(631, "MORTEL"), _b(1500, "FIASCORAMA"), _b(1600, "FIASCORAMA"), _b(2000, "XX"), _b(2500, "HIPPOCRATE")]


@pytest.fixture
def depot(tmp_path, monkeypatch):
    """Un épisode `yt-a` transcrit, une source, une carte de l'audio (`0001.json`), l'interrupteur mis et le fichier lu."""
    monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")
    for nom, sous in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts"),
                      ("AUDIO_DIR", "output/audio")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    (tmp_path / "sources").mkdir()
    (tmp_path / "sources" / f"{SOURCE}.json").write_text(
        json.dumps({"id": SOURCE, "title": "Démo", "hosts": ["A"]}), encoding="utf-8")
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE / f"{GUID}.json").write_text(json.dumps({
        "sourceId": SOURCE, "guid": GUID, "title": "Titre yt-a", "transcriptStatus": "auto",
        "transcriptSource": "youtube"}), encoding="utf-8")
    transcription = common.transcript_path_for(SOURCE, GUID)
    transcription.parent.mkdir(parents=True)
    transcription.write_text(TRANSCRIPTION, encoding="utf-8")
    _fichier({"v": 1, "etat": "lu", "bandeaux": LUS})
    _carte("0001", "ds-0001", "Mortel", "00:10:30")
    return tmp_path


def _fichier(donnees) -> None:
    chemin = common.bandeaux_path_for(SOURCE, GUID)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(donnees), encoding="utf-8")


def _carte(nom: str, rid: str, titre: str, minutage: str, **champs):
    dossier = common.recos_dir_for(SOURCE)
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"{nom}.json"
    chemin.write_text(json.dumps({"id": rid, "sourceId": SOURCE, "episodeGuid": GUID, "title": titre,
                                  "timestamp": minutage, "status": "draft", **champs}), encoding="utf-8")
    return chemin


def _fiches() -> dict[str, dict]:
    return {p.name: json.loads(p.read_text(encoding="utf-8")) for p in sorted(common.recos_dir_for(SOURCE).glob("*.json"))}


# ===== l'allocation ==========================================================
def test_une_carte_neuve_prend_le_numero_suivant_avec_le_stub_de_add_reco(depot):
    new_id, chemin = nr.allouer(SOURCE, GUID)

    assert (new_id, chemin.name) == ("ds-0002", "0002.json")
    assert json.loads(chemin.read_text(encoding="utf-8")) == {
        "id": "ds-0002", "sourceId": SOURCE, "episodeGuid": GUID, "title": "Nouvelle reco",
        "types": ["autre"], "status": "draft", "extractors": ["manual"]}
    assert list(common.recos_dir_for(SOURCE).glob("*.tmp")) == []


def test_les_champs_priment_sur_le_stub(depot):
    _, chemin = nr.allouer(SOURCE, GUID, {"title": "Fiascorama", "extractors": ["bandeau"]})

    fiche = json.loads(chemin.read_text(encoding="utf-8"))
    assert (fiche["title"], fiche["extractors"], fiche["types"]) == ("Fiascorama", ["bandeau"], ["autre"])


def test_un_fichier_illisible_ne_fausse_pas_le_numero_et_reste_intact(depot):
    """3402.json est illisible, 3401 est lisible et plus grand que tout : la carte part en 3403, 3402 n'est pas touché."""
    _carte("3401", "ds-3401", "Autre", "00:00:01")
    illisible = common.recos_dir_for(SOURCE) / "3402.json"
    illisible.write_bytes(b"{pas du json \xff")
    avant = illisible.read_bytes()

    new_id, chemin = nr.allouer(SOURCE, GUID)

    assert (new_id, chemin.name) == ("ds-3403", "3403.json")
    assert illisible.read_bytes() == avant


def test_un_nom_plus_grand_que_l_id_compte(depot):
    """3405.json porte l'id 3401 : la carte part en 3406, pas en 3402."""
    _carte("3405", "ds-3401", "Décalée", "00:00:01")

    assert nr.allouer(SOURCE, GUID)[0] == "ds-3406"


def test_un_id_plus_grand_que_le_nom_compte(depot):
    _carte("0003", "ds-0009", "Décalée", "00:00:01")

    assert nr.allouer(SOURCE, GUID)[0] == "ds-0010"


@pytest.mark.parametrize("contenu", ['{"id": "ds-pasunnombre"}', '{"id": 7}', '["liste"]', '{"id": "xx-0050"}'],
                         ids=["id-non-numerique", "id-non-texte", "pas-un-objet", "autre-prefixe"])
def test_un_id_inutilisable_ne_compte_pas(depot, contenu):
    (common.recos_dir_for(SOURCE) / "zzz.json").write_text(contenu, encoding="utf-8")

    assert nr.allouer(SOURCE, GUID)[0] == "ds-0002"


def test_un_fichier_pris_entre_temps_n_est_jamais_remplace_et_le_journal_le_dit(depot, monkeypatch, caplog):
    """Un autre écrivain a pris 0002.json entre le calcul du numéro et la création : on prend 0003."""
    pris = _carte("0002", "ds-0002", "Prise", "00:00:01")
    avant = pris.read_bytes()
    numeros = iter([1, 2])  # le calcul est périmé : le plus grand numéro vu est 1, alors que 0002 existe déjà
    monkeypatch.setattr(nr, "_plus_grand_numero", lambda *_a: next(numeros))

    with caplog.at_level("WARNING"):
        new_id, chemin = nr.allouer(SOURCE, GUID)

    assert (new_id, chemin.name) == ("ds-0003", "0003.json")
    assert pris.read_bytes() == avant
    assert "0002.json existe déjà" in caplog.text


def test_une_ecriture_qui_echoue_ne_laisse_ni_fichier_ni_reste(depot, monkeypatch):
    avant = set(_fiches())

    def boom(_fd):
        raise OSError("disque plein")

    monkeypatch.setattr(os, "fsync", boom)
    with pytest.raises(OSError, match="disque plein"):
        nr.allouer(SOURCE, GUID)

    assert set(_fiches()) == avant
    assert list(common.recos_dir_for(SOURCE).glob("*.tmp")) == []


# ===== la réécoute des bandeaux ==============================================
MODELE = "claude-opus-5-5"
SECOURS = "claude-sonnet-5-5"
UNE_CARTE = " + 1 carte(s) retrouvée(s) à l'audio grâce à l'écran"
DEUX_CARTES = " + 2 carte(s) retrouvée(s) à l'audio grâce à l'écran"


def _deux_oeuvres(*, avant=()):
    """Un appel pour « Fiascorama » (deux bandeaux, un groupe), un pour « Hippocrate » ; « XX » n'en fait aucun."""
    return Client(*avant, [_reco("Fiascorama", CITATION_FIASCORAMA)], [_reco("Hippocrate", CITATION_HIPPOCRATE)])


def _cartes(client, secours=None):
    return nr.cartes_des_bandeaux(SOURCE, GUID, client, MODELE, secours)


def _audio() -> bytes:
    return (common.recos_dir_for(SOURCE) / "0001.json").read_bytes()


def test_les_cartes_retrouvees_a_l_audio_sont_creees_une_par_groupe_sans_toucher_l_audio(depot):
    audio = _audio()
    client = _deux_oeuvres()

    suffixe = _cartes(client)

    assert suffixe == DEUX_CARTES
    assert len(client.appels) == 2  # « XX », sans ligne de transcription dans sa fenêtre, n'en fait aucun
    fiches = _fiches()
    assert list(fiches) == ["0001.json", "0002.json", "0003.json"]
    for nom, rid, titre, minutage, citation in (
            ("0002.json", "ds-0002", "Fiascorama", "00:25:00", CITATION_FIASCORAMA),
            ("0003.json", "ds-0003", "Hippocrate", "00:41:40", CITATION_HIPPOCRATE)):
        fiche = fiches[nom]
        assert (fiche["id"], fiche["title"], fiche["timestamp"], fiche["quote"]) == (rid, titre, minutage, citation)
        assert (fiche["status"], fiche["extractors"], fiche["transcriptSource"]) == ("draft", ["anthropic"], "youtube")
        assert fiche["extractionHistory"][0]["worker"] == "bandeau"
        assert fiche["extractionHistory"][0]["llmModel"] == MODELE
    assert _audio() == audio  # la carte de l'audio n'est jamais touchée


def test_un_second_passage_ne_fait_aucun_appel_et_ne_cree_rien(depot):
    """Les cartes créées se fondent avec leurs bandeaux : plus rien à créer, donc aucun appel de plus."""
    _cartes(_deux_oeuvres())
    avant = {nom: (common.recos_dir_for(SOURCE) / nom).read_bytes() for nom in _fiches()}
    client = Client()

    assert _cartes(client) == ""

    assert client.appels == []
    assert {nom: (common.recos_dir_for(SOURCE) / nom).read_bytes() for nom in _fiches()} == avant


def test_une_carte_ecartee_ou_de_bandeau_compte_pour_ne_pas_recreer(depot):
    """Une carte écartée par Étienne (statut `rejected`) garde son bandeau fondu : pas d'appel pour lui, pas de recréation."""
    _carte("0002", "ds-0002", "Fiascorama", "00:25:00", status="rejected", extractors=["bandeau"])
    client = Client([_reco("Hippocrate", CITATION_HIPPOCRATE)])

    assert _cartes(client) == UNE_CARTE
    assert len(client.appels) == 1
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Fiascorama", "Hippocrate"]


def test_interrupteur_coupe_aucun_appel_rien_n_est_cree_ni_lu(depot, monkeypatch):
    monkeypatch.delenv(bandeaux_v1.VARIABLE)
    monkeypatch.setattr(reecoute_bandeaux.lire_bandeaux, "bandeaux_lus", lambda *_a: pytest.fail("lu"))
    client = _deux_oeuvres()

    assert _cartes(client) == ""
    assert client.appels == []
    assert list(_fiches()) == ["0001.json"]


@pytest.mark.parametrize("etat", [None, {"v": 1, "etat": "sans", "raison": "pas de vidéo"},
                                  {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"},
                                  {"v": 1, "etat": "lu", "bandeaux": []}], ids=["absent", "sans", "a-reprendre", "vide"])
def test_fichier_pas_lu_ou_vide_aucun_appel_rien_n_est_cree(depot, etat):
    if etat is None:
        common.bandeaux_path_for(SOURCE, GUID).unlink()
    else:
        _fichier(etat)
    client = _deux_oeuvres()

    assert _cartes(client) == ""
    assert client.appels == []
    assert list(_fiches()) == ["0001.json"]


def test_sans_transcription_aucun_appel_aucune_carte_et_le_journal_le_dit(depot, caplog):
    """Sans texte autour des bandeaux, rien à réécouter : pas de carte faite du texte de l'écran à la place."""
    common.transcript_path_for(SOURCE, GUID).unlink()
    client = _deux_oeuvres()

    with caplog.at_level("INFO"):
        suffixe = _cartes(client)

    assert suffixe == ""
    assert client.appels == []
    assert list(_fiches()) == ["0001.json"]
    assert "sans_transcription (aucune ligne dans la fenêtre)" in caplog.text


def test_un_appel_en_echec_ne_cree_aucune_carte_dit_sa_cause_et_les_groupes_suivants_continuent(depot):
    audio = _audio()
    client = Client(RuntimeError("quota dépassé"), [_reco("Hippocrate", CITATION_HIPPOCRATE)])

    suffixe = _cartes(client)

    assert suffixe == UNE_CARTE + " (réécoute impossible pour 2 bandeau(x) de l'écran : quota dépassé)"  # « Fiascorama » : 2
    assert len(client.appels) == 2
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Hippocrate"]
    assert _audio() == audio


def test_deux_appels_en_echec_pour_la_meme_cause_la_disent_une_fois(depot):
    client = Client(RuntimeError("quota dépassé"), RuntimeError("quota dépassé"))

    assert _cartes(client) == " (réécoute impossible pour 3 bandeau(x) de l'écran : quota dépassé)"  # 2 + 1
    assert list(_fiches()) == ["0001.json"]


@pytest.mark.parametrize("premiere", [[], [_reco("Autre film", CITATION_FIASCORAMA)]], ids=["vide", "refusee"])
def test_un_bandeau_sans_oeuvre_a_l_audio_est_compte_a_part_et_n_a_pas_de_carte(depot, premiere):
    client = Client(premiere, [_reco("Hippocrate", CITATION_HIPPOCRATE)])

    suffixe = _cartes(client)

    assert suffixe == UNE_CARTE + " (2 bandeau(x) de l'écran sans œuvre à l'audio)"  # « Fiascorama » : 2 bandeaux
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Hippocrate"]


def test_la_promo_de_l_emission_ne_fait_aucun_appel(depot):
    """Le bandeau qui porte le titre de la source (ici « Démo ») n'est pas une œuvre : ni appel, ni carte, ni compte."""
    _fichier({"v": 1, "etat": "lu", "bandeaux": [_b(1500, "DEMO")]})
    client = _deux_oeuvres()

    assert _cartes(client) == ""
    assert client.appels == []
    assert list(_fiches()) == ["0001.json"]


def test_une_fiche_illisible_arrete_la_reecoute_avant_tout_appel_et_le_message_dit_laquelle(depot, caplog):
    """Une fiche illisible peut être la carte de l'audio d'un bandeau : le prendre pour libre ferait un doublon (F22)."""
    (common.recos_dir_for(SOURCE) / "9999.json").write_bytes(b"{pas du json")
    client = _deux_oeuvres()

    with caplog.at_level("ERROR"):
        suffixe = _cartes(client)

    assert suffixe.startswith(" (réécoute des bandeaux de l'écran impossible : fiche 9999.json illisible")
    assert client.appels == []
    assert sorted(f.name for f in common.recos_dir_for(SOURCE).glob("*.json")) == ["0001.json", "9999.json"]
    assert "fiche 9999.json illisible" in caplog.text


def test_une_transcription_illisible_n_est_pas_une_transcription_absente(depot):
    chemin = common.transcript_path_for(SOURCE, GUID)
    chemin.unlink()
    chemin.mkdir()  # le chemin existe mais ne se lit pas : ni absent ni vide
    client = _deux_oeuvres()

    suffixe = _cartes(client)

    assert suffixe.startswith(" (réécoute des bandeaux de l'écran impossible : transcription illisible")
    assert client.appels == [] and list(_fiches()) == ["0001.json"]


def test_une_panne_a_la_creation_d_un_groupe_n_arrete_ni_les_suivants_ni_le_compte(depot, monkeypatch):
    """Le registre des graphies échoue après l'écriture de la première carte : elle compte parmi les cartes retrouvées
    (2, pas 1) sans que la réécoute soit dite « impossible », et la seconde est créée et comptée."""
    import graphies
    appels = []

    def garder(source_id, carte):
        appels.append(carte["id"])
        if len(appels) == 1:
            raise OSError("disque plein")

    monkeypatch.setattr(graphies, "garder_brouillon", garder)

    suffixe = _cartes(_deux_oeuvres())

    assert suffixe == DEUX_CARTES + " (carte ds-0002 créée, mais disque plein)"
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Fiascorama", "Hippocrate"]


def test_une_fiche_d_un_autre_episode_ou_hors_forme_ne_compte_pas(depot):
    """Les cartes d'un autre épisode (même titre que le bandeau) ne fondent rien, un fichier qui n'est pas une fiche non plus."""
    autre = _carte("0002", "ds-0002", "Fiascorama", "00:25:00")
    autre.write_text(json.dumps({**json.loads(autre.read_text(encoding="utf-8")), "episodeGuid": "yt-b"}), encoding="utf-8")
    (common.recos_dir_for(SOURCE) / "0003.json").write_text('["pas une fiche"]', encoding="utf-8")

    assert _cartes(_deux_oeuvres()) == DEUX_CARTES


def test_une_exception_dit_sa_cause_au_message_et_au_journal(depot, monkeypatch, caplog):
    def boom(*_a, **_k):
        raise OSError("disque plein")

    monkeypatch.setattr(reecoute_bandeaux, "reecouter", boom)
    with caplog.at_level("ERROR"):
        suffixe = _cartes(_deux_oeuvres())

    assert suffixe == " (réécoute des bandeaux de l'écran impossible : disque plein)"
    assert "disque plein" in caplog.text
    assert list(_fiches()) == ["0001.json"]


# ===== la chaîne ===============================================================
def _extraire(depot, extractor=lambda *a, **k: 7, client=None, **doublures) -> tuple[list[str], dict]:
    messages: list[str] = []
    state = tne.load_state(SOURCE)
    client = client or Client()
    tne.extraire(SOURCE, messages.append, state, review_url="u", client_factory=lambda: client, extractor=extractor,
                 lock=contextlib.nullcontext, model=MODELE,
                 preciseur=doublures.pop("preciseur", lambda *_a, **_k: SimpleNamespace(precisees=[])), **doublures)
    return messages, state


def test_le_message_compte_les_cartes_retrouvees_et_non_les_recos(depot):
    messages, state = _extraire(depot, client=_deux_oeuvres())

    assert messages == ["✅ Titre yt-a : 7 reco(s) à valider" + DEUX_CARTES + ".\nu/ep?guid=yt-a"]
    assert state["extracted"] == [GUID]


def test_la_chaine_passe_son_client_son_modele_et_son_secours_a_la_reecoute(depot, monkeypatch):
    """Le premier appel va au modèle de la chaîne ; introuvable (404), le groupe se refait avec le secours de la chaîne."""
    monkeypatch.setenv("RECO_MODELE_SECOURS", SECOURS)
    client = _deux_oeuvres(avant=[Introuvable()])

    messages, _ = _extraire(depot, client=client)

    assert [appel["model"] for appel in client.appels] == [MODELE, SECOURS, MODELE]
    assert messages == ["✅ Titre yt-a : 7 reco(s) à valider" + DEUX_CARTES + ".\nu/ep?guid=yt-a"]


def test_interrupteur_coupe_le_message_est_celui_d_avant_et_aucun_appel(depot, monkeypatch):
    monkeypatch.delenv(bandeaux_v1.VARIABLE)
    client = _deux_oeuvres()

    messages, _ = _extraire(depot, client=client)

    assert messages == ["✅ Titre yt-a : 7 reco(s) à valider.\nu/ep?guid=yt-a"]
    assert client.appels == []
    assert list(_fiches()) == ["0001.json"]


def test_les_cartes_se_creent_apres_le_calage(depot):
    """Le calage lit les cartes de l'audio : les cartes retrouvées, au minutage de l'écran, ne doivent pas encore y être."""
    vus: list[list[str]] = []

    def caleur(source_id, guid, *, apply):
        vus.append(list(_fiches()))
        return SimpleNamespace(noms=[], minutages=[])

    _extraire(depot, caleur=caleur, client=_deux_oeuvres())

    assert vus == [["0001.json"]]
    assert list(_fiches()) == ["0001.json", "0002.json", "0003.json"]


def test_une_exception_laisse_l_episode_extrait_et_le_message_dit_pourquoi(depot, monkeypatch):
    def boom(*_a, **_k):
        raise OSError("disque plein")

    monkeypatch.setattr(reecoute_bandeaux, "reecouter", boom)

    messages, state = _extraire(depot, client=_deux_oeuvres())

    assert state["extracted"] == [GUID]
    assert messages == [("✅ Titre yt-a : 7 reco(s) à valider (réécoute des bandeaux de l'écran impossible : "
                         "disque plein).\nu/ep?guid=yt-a")]
