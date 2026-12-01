"""Tests de `tools/nouvelle_reco.py` : l'allocation d'une carte, et les cartes des bandeaux créées à l'extraction.

Décisions d'Étienne du 1/12/2026 (14 h 38 : l'audio et l'écran en parallèle ; 14 h 47 : comparés par leurs plages) :
les bandeaux que l'audio n'a pas trouvés deviennent des cartes proposées, en attente de relecture, à l'extraction.
Les attendus sont écrits en dur ; aucune API, aucun réseau. La chaîne (`tne.extraire`) tourne avec un extracteur
doublure.

Mutations vues rouges (F6), à la main, sur le code de `nouvelle_reco.py` et de la chaîne :
- `os.link` remplacé par `os.replace` : le fichier existant est remplacé, `test_un_fichier_pris_entre_temps_...` ;
- numéro calculé sur l'`id` seul, ou sur le nom seul : `test_un_fichier_illisible_...` et `test_un_nom_plus_grand_...` ;
- `bandeaux_v1.actif` ignoré : `test_interrupteur_coupe_...` ; fichier non `lu` créé : `test_fichier_pas_lu_...` ;
- appel placé avant le calage : `test_les_cartes_se_creent_apres_le_calage` ;
- exception laissée remonter : `test_une_exception_laisse_l_episode_extrait_...` ;
- compte des cartes remplacé par celui des recos : `test_le_message_compte_les_cartes_...`.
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
import review_bandeaux
import traiter_nouveaux_episodes as tne

SOURCE = "demo-source"
GUID = "yt-a"
TRANSCRIPTION = "[00:10:25] une phrase\n[00:10:30] la phrase de mortel\n[00:10:35] la suite\n"


def _b(debut: int, titre: str, fin: int | None = None) -> dict:
    return {"debut": debut, "fin": debut + 2 if fin is None else fin, "titre": titre, "acces": "AU CINÉMA"}


# Mortel : fondu dans la carte de l'audio (631 s) ; deux « Fiascorama » : un seul groupe, une carte ; « XX » : du bruit ;
# « HIPPOCRATE » : une seconde carte.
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


# ===== les cartes des bandeaux ===============================================
def test_les_cartes_proposees_sont_creees_avec_les_champs_de_creer_la_carte(depot):
    audio = (common.recos_dir_for(SOURCE) / "0001.json").read_bytes()

    suffixe = nr.cartes_des_bandeaux(SOURCE, GUID)

    assert suffixe == " + 2 carte(s) des bandeaux de l'écran"
    fiches = _fiches()
    assert list(fiches) == ["0001.json", "0002.json", "0003.json"]
    base = {"sourceId": SOURCE, "episodeGuid": GUID, "types": ["autre"], "status": "draft",
            "transcriptSource": "youtube", "extractors": ["bandeau"]}
    assert fiches["0002.json"] == {**base, "id": "ds-0002", "title": "FIASCORAMA", "timestamp": "00:25:00"}
    assert fiches["0003.json"] == {**base, "id": "ds-0003", "title": "HIPPOCRATE", "timestamp": "00:41:40"}
    assert (common.recos_dir_for(SOURCE) / "0001.json").read_bytes() == audio  # la carte de l'audio n'est jamais touchée


def test_un_second_passage_ne_cree_rien(depot):
    """La carte créée se fond à 0 s avec son bandeau (la transcription s'arrête avant son minutage : plage = l'instant),
    le second « FIASCORAMA » devient son rappel."""
    nr.cartes_des_bandeaux(SOURCE, GUID)
    avant = {nom: (common.recos_dir_for(SOURCE) / nom).read_bytes() for nom in _fiches()}

    assert nr.cartes_des_bandeaux(SOURCE, GUID) == ""

    assert {nom: (common.recos_dir_for(SOURCE) / nom).read_bytes() for nom in _fiches()} == avant


def test_une_carte_ecartee_ou_de_bandeau_compte_pour_ne_pas_recreer(depot):
    """Une carte écartée par Étienne (statut `rejected`) garde son bandeau fondu : on ne la recrée pas."""
    _carte("0002", "ds-0002", "Fiascorama", "00:25:00", status="rejected", extractors=["bandeau"])

    assert nr.cartes_des_bandeaux(SOURCE, GUID) == " + 1 carte(s) des bandeaux de l'écran"
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Fiascorama", "HIPPOCRATE"]


def test_interrupteur_coupe_rien_n_est_cree_ni_lu(depot, monkeypatch):
    monkeypatch.delenv(bandeaux_v1.VARIABLE)
    monkeypatch.setattr(nr.lire_bandeaux, "bandeaux_lus", lambda *_a: pytest.fail("lu"))

    assert nr.cartes_des_bandeaux(SOURCE, GUID) == ""
    assert list(_fiches()) == ["0001.json"]


@pytest.mark.parametrize("etat", [None, {"v": 1, "etat": "sans", "raison": "pas de vidéo"},
                                  {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"},
                                  {"v": 1, "etat": "lu", "bandeaux": []}], ids=["absent", "sans", "a-reprendre", "vide"])
def test_fichier_pas_lu_ou_vide_rien_n_est_cree(depot, etat):
    if etat is None:
        common.bandeaux_path_for(SOURCE, GUID).unlink()
    else:
        _fichier(etat)

    assert nr.cartes_des_bandeaux(SOURCE, GUID) == ""
    assert list(_fiches()) == ["0001.json"]


def test_sans_transcription_le_journal_le_dit_et_les_cartes_se_creent(depot, caplog):
    common.transcript_path_for(SOURCE, GUID).unlink()

    with caplog.at_level("INFO"):
        suffixe = nr.cartes_des_bandeaux(SOURCE, GUID)

    assert suffixe == " + 2 carte(s) des bandeaux de l'écran"
    assert "transcription absente" in caplog.text


def test_une_fiche_illisible_est_ignoree_et_le_journal_la_nomme(depot, caplog):
    (common.recos_dir_for(SOURCE) / "9999.json").write_bytes(b"{pas du json")

    with caplog.at_level("WARNING"):
        suffixe = nr.cartes_des_bandeaux(SOURCE, GUID)

    assert suffixe == " + 2 carte(s) des bandeaux de l'écran"
    assert "9999.json" in caplog.text


def test_une_fiche_d_un_autre_episode_ou_hors_forme_ne_compte_pas(depot):
    """Les cartes d'un autre épisode (même titre que le bandeau) ne fondent rien, un fichier qui n'est pas une fiche non plus."""
    autre = _carte("0002", "ds-0002", "Fiascorama", "00:25:00")
    autre.write_text(json.dumps({**json.loads(autre.read_text(encoding="utf-8")), "episodeGuid": "yt-b"}), encoding="utf-8")
    (common.recos_dir_for(SOURCE) / "0003.json").write_text('["pas une fiche"]', encoding="utf-8")

    assert nr.cartes_des_bandeaux(SOURCE, GUID) == " + 2 carte(s) des bandeaux de l'écran"


def test_un_refus_de_la_copie_est_dit_avec_sa_cause(depot, monkeypatch, caplog):
    monkeypatch.setattr(review_bandeaux, "champs_carte", lambda *_a: (None, "Le bandeau a changé"))

    with caplog.at_level("ERROR"):
        suffixe = nr.cartes_des_bandeaux(SOURCE, GUID)

    assert suffixe == " (cartes des bandeaux de l'écran impossibles : Le bandeau a changé)"
    assert "Le bandeau a changé" in caplog.text
    assert list(_fiches()) == ["0001.json"]


def test_une_exception_dit_sa_cause_au_message_et_au_journal(depot, monkeypatch, caplog):
    def boom(*_a, **_k):
        raise OSError("disque plein")

    monkeypatch.setattr(nr, "allouer", boom)
    with caplog.at_level("ERROR"):
        suffixe = nr.cartes_des_bandeaux(SOURCE, GUID)

    assert suffixe == " (cartes des bandeaux de l'écran impossibles : disque plein)"
    assert "disque plein" in caplog.text


# ===== la chaîne ===============================================================
def _extraire(depot, extractor=lambda *a, **k: 7, **doublures) -> tuple[list[str], dict]:
    messages: list[str] = []
    state = tne.load_state(SOURCE)
    tne.extraire(SOURCE, messages.append, state, review_url="u", client_factory=lambda: "c", extractor=extractor,
                 lock=contextlib.nullcontext, model="m",
                 preciseur=doublures.pop("preciseur", lambda *_a, **_k: SimpleNamespace(precisees=[])), **doublures)
    return messages, state


def test_le_message_compte_les_cartes_des_bandeaux_et_non_les_recos(depot):
    messages, state = _extraire(depot)

    assert messages == ["✅ Titre yt-a : 7 reco(s) à valider + 2 carte(s) des bandeaux de l'écran.\nu/ep?guid=yt-a"]
    assert state["extracted"] == [GUID]


def test_interrupteur_coupe_le_message_est_celui_d_avant(depot, monkeypatch):
    monkeypatch.delenv(bandeaux_v1.VARIABLE)

    messages, _ = _extraire(depot)

    assert messages == ["✅ Titre yt-a : 7 reco(s) à valider.\nu/ep?guid=yt-a"]
    assert list(_fiches()) == ["0001.json"]


def test_les_cartes_se_creent_apres_le_calage(depot):
    """Le calage lit les cartes de l'audio : les cartes des bandeaux, au minutage de l'écran, ne doivent pas encore y être."""
    vus: list[list[str]] = []

    def caleur(source_id, guid, *, apply):
        vus.append(list(_fiches()))
        return SimpleNamespace(noms=[], minutages=[])

    _extraire(depot, caleur=caleur)

    assert vus == [["0001.json"]]
    assert list(_fiches()) == ["0001.json", "0002.json", "0003.json"]


def test_une_exception_laisse_l_episode_extrait_et_le_message_dit_pourquoi(depot, monkeypatch):
    def boom(*_a, **_k):
        raise OSError("disque plein")

    monkeypatch.setattr(nr, "allouer", boom)

    messages, state = _extraire(depot)

    assert state["extracted"] == [GUID]
    assert messages == [("✅ Titre yt-a : 7 reco(s) à valider (cartes des bandeaux de l'écran impossibles : "
                         "disque plein).\nu/ep?guid=yt-a")]
