"""Le bloc `episode` du résumé du `/bord` : `tools/bord_episode.py` (BV-4a, T4, plan § 2, R-5, R-17).

Les fiches et l'état de la chaîne sont écrits dans des dossiers d'essai (`common.EPISODES_DIR`, `common.OUTPUT_DIR`) ;
la base de télémétrie a son vrai schéma (`telemetry.store.Store`) ; les groupes de relecture sont ceux de la forme de
`review_render.load_groups`, passés par `charger_groupes`. « Publié » vient du seul argument `publies` (les guids de
`deja-publies.json`) : T5 le lira dans le registre du publieur, avec sa fixture écrite par le TS (F1) ; ici, aucun
fichier du publieur n'est lu, donc aucune forme écrite à la main.
La forme du bloc est comparée aux clés de `tests/fixtures/bord/resume-exemple.json` (écrit par le site) ; T9 la passera
à `validerResume`.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from pathlib import Path
from typing import Any

import pytest

import bord_episode
import common
from bord_episode import lire_episode
from telemetry.store import Store

SOURCE = "un-bon-moment"
RACINE = Path(__file__).resolve().parent
EXEMPLE = json.loads((RACINE / "fixtures" / "bord" / "resume-exemple.json").read_text(encoding="utf-8"))["episode"]


@pytest.fixture
def corpus(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(common, "EPISODES_DIR", tmp_path / "episodes")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.delenv("RECO_METRICS_DB", raising=False)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    return tmp_path


def fiche(tmp: Path, guid: str, date: str, statut: str = "auto", titre: str | None = None, **plus: Any) -> None:
    donnees = {"guid": guid, "date": date, "transcriptStatus": statut, "title": titre or guid, **plus}
    # Le nom que lui donne `fetch_youtube_episodes` : `slugify(guid).json`.
    (tmp / "episodes" / SOURCE / f"{common.slugify(guid)}.json").write_text(json.dumps(donnees), encoding="utf-8")


def etat(tmp: Path, **champs: Any) -> None:
    chemin = tmp / "output" / "pipeline" / f"{SOURCE}.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"extracted": [], "finalized": [], "published": [], "lastErrors": {}, **champs}),
                      encoding="utf-8")


def base(tmp: Path, lignes: list[tuple[str, str, str, str]]) -> Path:
    """La vraie base de télémétrie (schéma de `telemetry.schema`) avec des tentatives (guid, étape, statut, fin)."""
    chemin = tmp / "output" / "telemetry" / "reco_metrics.sqlite"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    Store(chemin).close()
    conn = sqlite3.connect(chemin)
    for i, (guid, stage, statut, fin) in enumerate(lignes):
        conn.execute("INSERT INTO stage_attempts (id, workflow_run_id, source_id, episode_guid, stage, intent, status,"
                     " started_at, ended_at) VALUES (?, 'r', ?, ?, ?, 'normal', ?, '2026-12-01T00:00:00.000+00:00', ?)",
                     (f"a{i}", SOURCE, guid, stage, statut, fin))
    conn.commit()
    conn.close()
    return chemin


def groupes(par_guid: dict[str, list[str]]):
    """Un `charger_groupes` : `{guid: [statuts des recos]}` dans la forme de `review_render.load_groups`."""
    def charger(source_id: str):
        return ({}, {}, {g: [{"id": f"{g}-{i}", "status": s} for i, s in enumerate(ss)] for g, ss in par_guid.items()})
    return charger


def etapes(bloc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {e["cle"]: e for e in bloc["etapes"]}


def lire(tmp: Path, **plus: Any) -> dict[str, Any] | None:
    plus.setdefault("publies", [])
    plus.setdefault("charger_groupes", groupes({}))
    plus.setdefault("db_path", tmp / "output" / "telemetry" / "reco_metrics.sqlite")
    return lire_episode(SOURCE, **plus)


# --- La forme ---------------------------------------------------------------------------------------------------

def test_la_forme_du_bloc_est_celle_du_temoin_du_site(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04T05:00:00+00:00", titre="S6-E12 : un titre")
    etat(corpus)
    bloc = lire(corpus)
    assert set(bloc) == set(EXEMPLE)
    assert set(bloc["etapes"][0]) == set(EXEMPLE["etapes"][0])
    assert set(bloc["enEchec"]) == set(EXEMPLE["enEchec"])
    assert [e["cle"] for e in bloc["etapes"]] == ["detectee", "transcrite", "extraite", "finalisee", "relue", "publiee"]
    assert bloc["guid"] == "yt-A" and bloc["titre"] == "S6-E12 : un titre" and bloc["date"] == "2026-12-04T05:00:00+00:00"


def test_un_jour_seul_vaut_minuit_utc_et_une_date_sans_fuseau_est_nulle(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    assert lire(corpus)["date"] == "2026-12-04T00:00:00+00:00"
    fiche(corpus, "yt-B", "2026-12-05T10:00:00", titre="b")
    assert lire(corpus)["date"] is None  # yt-B est le plus récent : sa date sans fuseau, le site la refuserait


def test_aucune_fiche_donne_aucun_episode(corpus: Path) -> None:
    assert lire(corpus) is None


# --- Quel épisode -----------------------------------------------------------------------------------------------

def test_l_episode_est_le_plus_recent_pas_encore_publie(corpus: Path) -> None:
    fiche(corpus, "yt-Ancien", "2026-11-01")
    fiche(corpus, "yt-Recent", "2026-11-26")
    fiche(corpus, "yt-Publie", "2026-11-25")
    assert lire(corpus, publies=["yt-Publie"])["guid"] == "yt-Recent"


def test_un_vieil_episode_non_publie_n_est_pas_en_cours_et_on_montre_le_dernier_publie(corpus: Path) -> None:
    fiche(corpus, "yt-Ancien", "2026-11-01")
    fiche(corpus, "yt-Publie", "2026-11-25")
    assert lire(corpus, publies=["yt-Publie"])["guid"] == "yt-Publie"


def test_publie_se_lit_dans_les_guids_publies_jamais_dans_state_published(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus, published=["yt-A"])  # la V2 ne remplit pas ce champ : il ne dit rien
    assert etapes(lire(corpus, publies=[]))["publiee"]["etat"] == "a_venir"
    etat(corpus, published=[])
    assert etapes(lire(corpus, publies=["yt-A"], heures_publication={"yt-A": "2026-12-05T08:00:00+00:00"}))["publiee"] == {
        "cle": "publiee", "libelle": "Publié", "etat": "fait", "heure": "2026-12-05T08:00:00+00:00"}


def test_registre_du_publieur_illisible_publiee_est_inconnue_et_dit_au_journal(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    with caplog.at_level(logging.WARNING):
        bloc = lire(corpus, publies=None)
    assert etapes(bloc)["publiee"] == {"cle": "publiee", "libelle": "Publié", "etat": "inconnu", "heure": None}
    assert "publi" in caplog.text


def test_registre_illisible_montre_le_plus_recent_sans_dire_s_il_est_publie_et_le_dit(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    # Revue de BV-4a, tour 1, constat 12 : `publies=None` ne dit pas quel épisode est en cours. Le choix « le plus récent non publié »
    # n'a pas de sens sans registre ; le bloc montre le plus récent, que le journal dit n'être pas su publié ou non, et `publiee`
    # reste « inconnu » même pour un épisode qu'un registre lisible aurait dit publié.
    fiche(corpus, "yt-Ancien", "2026-11-01")
    fiche(corpus, "yt-Recent", "2026-11-26")
    fiche(corpus, "yt-Publie", "2026-11-25")
    assert lire(corpus, publies=["yt-Recent", "yt-Publie"])["guid"] == "yt-Recent"  # même fiche, mais ici on sait
    with caplog.at_level(logging.WARNING):
        bloc = lire(corpus, publies=None)
    assert bloc["guid"] == "yt-Recent"
    assert etapes(bloc)["publiee"]["etat"] == "inconnu"
    assert "le plus récent" in caplog.text and "publié ou non" in caplog.text


def test_registre_illisible_n_est_pas_un_registre_vide_pour_le_choix_de_l_episode(corpus: Path) -> None:
    # Un registre vide (`[]`) dit « rien de publié » : le plus récent non publié. Illisible (`None`) : on ne sait pas, et le dernier
    # publié n'est pas connu non plus, donc aucune fiche n'est écartée pour être « plus ancienne que le dernier publié ».
    fiche(corpus, "yt-Ancien", "2026-11-01")
    fiche(corpus, "yt-Recent", "2026-11-26")
    assert lire(corpus, publies=[])["guid"] == "yt-Recent"
    assert lire(corpus, publies=None)["guid"] == "yt-Recent"
    assert lire(corpus, publies=["yt-Recent"])["guid"] == "yt-Recent"
    assert lire(corpus, publies=["yt-Ancien"])["guid"] == "yt-Recent"


# --- Guid sale --------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("guid", ["yt-\x00A", "yt-a\nb", "yt-a\x7f", "yt-\x1fa", "yt-" + "x" * 118, "yt-a" + "😀" * 60])
def test_un_guid_a_caractere_de_controle_ou_trop_long_ecarte_l_episode(corpus: Path, guid: str, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, guid, "2026-12-04")
    with caplog.at_level(logging.WARNING):
        assert lire(corpus) is None
    assert "guid" in caplog.text


def test_un_guid_de_120_unites_passe(corpus: Path) -> None:
    guid = "yt-" + "x" * 117
    fiche(corpus, guid, "2026-12-04")
    assert lire(corpus)["guid"] == guid


# --- Étapes et télémétrie ---------------------------------------------------------------------------------------

def test_les_heures_sont_celles_de_la_derniere_tentative_reussie(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus, extracted=["yt-A"])
    base(corpus, [("yt-A", "transcribe", "succeeded", "2026-12-04T06:12:00.123+00:00"),
                  ("yt-A", "extract", "failed", "2026-12-04T06:30:00.000+00:00"),
                  ("yt-A", "extract", "succeeded", "2026-12-04T06:40:00.500+00:00"),
                  ("yt-A", "extract", "succeeded", "2026-12-04T06:35:00.000+00:00"),
                  ("yt-B", "finalize", "succeeded", "2026-12-04T09:00:00.000+00:00")])
    e = etapes(lire(corpus))
    assert e["transcrite"] == {"cle": "transcrite", "libelle": "Transcrit", "etat": "fait", "heure": "2026-12-04T06:12:00+00:00"}
    assert e["extraite"]["heure"] == "2026-12-04T06:40:00+00:00" and e["extraite"]["etat"] == "fait"
    assert e["finalisee"] == {"cle": "finalisee", "libelle": "Finalisé", "etat": "a_venir", "heure": None}
    assert e["detectee"] == {"cle": "detectee", "libelle": "Détecté", "etat": "fait", "heure": None}


def test_une_etape_non_faite_est_a_venir_et_non_l_inverse(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04", statut="missing")
    etat(corpus)
    base(corpus, [])
    e = etapes(lire(corpus))
    assert [e[c]["etat"] for c in ("detectee", "transcrite", "extraite", "finalisee", "relue", "publiee")] == [
        "fait", "a_venir", "a_venir", "a_venir", "a_venir", "a_venir"]


def test_telemetrie_absente_et_etat_lu_les_etapes_sans_autre_source_sont_inconnues(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    with caplog.at_level(logging.WARNING):
        bloc = lire(corpus)  # ni état ni base
    e = etapes(bloc)
    assert (e["extraite"]["etat"], e["extraite"]["heure"]) == ("inconnu", None)
    assert (e["finalisee"]["etat"], e["finalisee"]["heure"]) == ("inconnu", None)
    assert e["detectee"]["etat"] == "fait" and e["transcrite"]["etat"] == "fait"  # la fiche le dit
    assert bloc["etatLu"] is False
    assert "télémétrie" in caplog.text


def test_telemetrie_absente_mais_etat_lu_l_etat_dit_fait_sans_heure(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus, extracted=["yt-A"], finalized=["yt-A"])
    e = etapes(lire(corpus))
    assert (e["extraite"]["etat"], e["extraite"]["heure"]) == ("fait", None)
    assert (e["finalisee"]["etat"], e["finalisee"]["heure"]) == ("fait", None)


# Revue de BV-4a, dernier tour, constat 2 : « à venir » n'est dit que si TOUTES les sources qui pourraient prouver l'étape ont été
# lues. Table en dur (F10) : (étape, état de la chaîne, mesures, d'où vient la preuve, attendu). Pour `transcrite`, seules la fiche et
# les mesures peuvent prouver (l'état n'a pas de liste de transcriptions) : un état illisible n'y change rien.
_TELEMETRIE = {"transcrite": ("transcribe", None), "extraite": ("extract", "extracted"), "finalisee": ("finalize", "finalized")}
CAS_SOURCES = [
    ("extraite", "lu", "lues", "etat", "fait"),
    ("extraite", "lu", "lues", "mesure", "fait"),
    ("extraite", "lu", "lues", "aucune", "a_venir"),
    ("extraite", "lu", "illisibles", "etat", "fait"),
    ("extraite", "lu", "illisibles", "aucune", "inconnu"),
    ("extraite", "illisible", "lues", "mesure", "fait"),
    ("extraite", "illisible", "lues", "aucune", "inconnu"),
    ("extraite", "illisible", "illisibles", "aucune", "inconnu"),
    ("finalisee", "lu", "lues", "aucune", "a_venir"),
    ("finalisee", "lu", "illisibles", "aucune", "inconnu"),
    ("finalisee", "illisible", "lues", "aucune", "inconnu"),
    ("finalisee", "illisible", "lues", "mesure", "fait"),
    ("transcrite", "lu", "lues", "aucune", "a_venir"),
    ("transcrite", "lu", "illisibles", "aucune", "inconnu"),
    ("transcrite", "illisible", "lues", "aucune", "a_venir"),
    ("transcrite", "illisible", "lues", "mesure", "fait"),
    ("transcrite", "illisible", "illisibles", "aucune", "inconnu"),
]


@pytest.mark.parametrize(("cle", "etat_chaine", "mesures", "preuve", "attendu"), CAS_SOURCES)
def test_a_venir_n_est_dit_que_si_toutes_les_sources_de_la_preuve_ont_ete_lues(
        corpus: Path, cle: str, etat_chaine: str, mesures: str, preuve: str, attendu: str) -> None:
    stage, liste = _TELEMETRIE[cle]
    fiche(corpus, "yt-A", "2026-12-04", statut="missing")  # la fiche ne prouve pas la transcription
    if etat_chaine == "lu":
        etat(corpus, **({liste: ["yt-A"]} if preuve == "etat" and liste else {}))
    chemin = corpus / "output" / "telemetry" / "reco_metrics.sqlite"  # absent : « illisible »
    if mesures == "lues":
        chemin = base(corpus, [("yt-A", stage, "succeeded", "2026-12-04T06:40:00+00:00")] if preuve == "mesure" else [])
    assert etapes(lire(corpus, db_path=chemin))[cle]["etat"] == attendu


def test_la_base_de_telemetrie_s_ouvre_avec_le_delai_de_bord_systeme(corpus: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Revue de BV-4a, tour 1, constat 11 : `sqlite3.connect` sans délai attend 5 s une base verrouillée par le tour ; l'ouverture de
    # `bord_systeme` attend 1 s. Une règle, une fonction (F2) : le délai est celui de `bord_systeme._ouvrir`, valeur en dur ici.
    import bord_systeme
    fiche(corpus, "yt-A", "2026-12-04")
    chemin = base(corpus, [("yt-A", "extract", "succeeded", "2026-12-04T06:40:00.500+00:00")])
    delais: list[Any] = []
    vrai = sqlite3.connect

    def espion(*args: Any, **kwargs: Any) -> sqlite3.Connection:
        delais.append(kwargs.get("timeout"))
        return vrai(*args, **kwargs)

    monkeypatch.setattr(sqlite3, "connect", espion)
    assert etapes(lire(corpus))["extraite"]["heure"] == "2026-12-04T06:40:00+00:00"
    bord_systeme._ouvrir(chemin).close()
    assert delais == [1, 1]


def test_une_base_illisible_n_est_pas_une_base_vide(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    chemin = corpus / "output" / "telemetry" / "reco_metrics.sqlite"
    chemin.parent.mkdir(parents=True)
    chemin.write_bytes(b"ce n'est pas une base sqlite" * 50)
    with caplog.at_level(logging.WARNING):
        e = etapes(lire(corpus))
    assert e["extraite"]["etat"] == "inconnu" and e["extraite"]["heure"] is None
    assert "télémétrie" in caplog.text


# --- etatLu, état illisible, enEchec ----------------------------------------------------------------------------

def test_etat_lu_dit_si_le_fichier_d_etat_a_pu_etre_lu(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    assert lire(corpus)["etatLu"] is False  # absent
    etat(corpus)
    assert lire(corpus)["etatLu"] is True
    chemin = corpus / "output" / "pipeline" / f"{SOURCE}.json"
    for abime in ("{pas du json", "[1, 2]"):
        chemin.write_text(abime, encoding="utf-8")
        with caplog.at_level(logging.WARNING):
            bloc = lire(corpus)
        assert bloc["etatLu"] is False and bloc["enEchec"] == {"liste": [], "total": 0}
    assert "état" in caplog.text


def test_en_echec_ne_garde_que_le_nom_de_l_etape_des_erreurs_de_cet_episode(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus, lastErrors={"transcription:yt-A": "⚠️ /home/x a échoué", "extraction:yt-A": "m", "finalisation:yt-B": "autre épisode",
                             "extraction:client": "global", "veille-modeles": "global"})
    assert lire(corpus)["enEchec"] == {"liste": ["extraction", "transcription"], "total": 2}


def test_une_cle_hors_motif_est_ecartee_de_la_liste_mais_comptee_dans_le_total(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus, lastErrors={"extraction:yt-A": "m", "Extraction Mal Formée:yt-A": "m", "a" * 41 + ":yt-A": "m", ":yt-A": "m"})
    bloc = lire(corpus)["enEchec"]
    assert bloc == {"liste": ["extraction"], "total": 4}


def test_en_echec_garde_20_noms_au_plus_et_le_total_les_compte_tous(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus, lastErrors={f"etape{i:02d}:yt-A": "m" for i in range(25)})
    bloc = lire(corpus)["enEchec"]
    assert len(bloc["liste"]) == 20 and bloc["total"] == 25 and bloc["liste"] == sorted(bloc["liste"])


def test_last_errors_qui_n_est_pas_un_objet_ne_donne_aucune_erreur_et_se_dit(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus, lastErrors=["pas", "un", "objet"])
    with caplog.at_level(logging.WARNING):
        assert lire(corpus)["enEchec"] == {"liste": [], "total": 0}
    assert "lastErrors" in caplog.text


# --- relue ------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize(("recos", "attendu"), [
    (["validated", "validated", "discarded"], "fait"),
    (["validated", "draft"], "a_venir"),
    (["draft"], "a_venir"),
    ([], "a_venir"),
])
def test_relue_selon_les_recos_a_relire_de_l_episode(corpus: Path, recos: list[str], attendu: str) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    bloc = lire(corpus, charger_groupes=groupes({"yt-A": recos, "yt-B": ["draft"]}))
    assert etapes(bloc)["relue"]["etat"] == attendu


def test_relecture_qui_ne_se_lit_pas_relue_est_inconnue_et_les_autres_etapes_restent(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")

    def casse(source_id: str):
        raise ValueError("reco illisible")
    with caplog.at_level(logging.WARNING):
        bloc = lire(corpus, charger_groupes=casse)
    assert etapes(bloc)["relue"] == {"cle": "relue", "libelle": "Relu", "etat": "inconnu", "heure": None}
    assert etapes(bloc)["detectee"]["etat"] == "fait"
    assert "relecture" in caplog.text


def test_le_nom_public_des_groupes_de_relecture_est_celui_de_review_render() -> None:
    import review_render
    assert review_render.load_groups is review_render._load_groups


# --- fichesIllisibles -------------------------------------------------------------------------------------------

def test_les_fiches_illisibles_se_comptent_et_ne_font_pas_perdre_les_autres(corpus: Path, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    dossier = corpus / "episodes" / SOURCE
    (dossier / "yt-casse.json").write_text("{pas du json", encoding="utf-8")
    (dossier / "yt-liste.json").write_text("[1]", encoding="utf-8")
    (dossier / "yt-sans-guid.json").write_text(json.dumps({"guid": "autre"}), encoding="utf-8")
    (dossier / "autre-source.json").write_text("{pas du json", encoding="utf-8")  # pas une fiche YouTube : hors compte
    with caplog.at_level(logging.WARNING):
        bloc = lire(corpus)
    assert bloc["guid"] == "yt-A" and bloc["fichesIllisibles"] == 3
    assert "illisible" in caplog.text


# --- attenteBandeaux et titre -----------------------------------------------------------------------------------

def test_l_attente_des_bandeaux_passe_par_propre_et_se_coupe_a_300(corpus: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    fiche(corpus, "yt-A", "2026-12-04")
    etat(corpus)
    vus: list[Any] = []

    def attente(source_id: str, episode: dict[str, Any], state: dict[str, Any] | None) -> str | None:
        vus.append((source_id, episode["guid"], state is not None))
        return cause[0]
    monkeypatch.setattr(bord_episode.bandeaux_v2, "attente", attente)
    cause = ["fichier absent"]
    assert lire(corpus)["attenteBandeaux"] == "fichier absent" and vus == [(SOURCE, "yt-A", True)]
    cause[0] = "échec : /home/etienne/x.mp4 introuvable"
    assert lire(corpus)["attenteBandeaux"] == "cause non affichable"
    cause[0] = "é" * 400
    assert lire(corpus)["attenteBandeaux"] == "é" * 300
    cause[0] = None
    assert lire(corpus)["attenteBandeaux"] is None


def test_une_attente_qui_leve_dit_inconnu_et_se_journalise(corpus: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    fiche(corpus, "yt-A", "2026-12-04")

    def leve(*_a: Any, **_k: Any) -> str:
        raise OSError("disque")
    monkeypatch.setattr(bord_episode.bandeaux_v2, "attente", leve)
    with caplog.at_level(logging.WARNING):
        assert lire(corpus)["attenteBandeaux"] == "inconnu"
    assert "bandeaux" in caplog.text


def test_le_titre_du_corpus_est_coupe_a_200_unites_utf_16_et_jamais_filtre(corpus: Path) -> None:
    fiche(corpus, "yt-A", "2026-12-04", titre="😀" * 150)
    assert lire(corpus)["titre"] == "😀" * 100
    fiche(corpus, "yt-B", "2026-12-05", titre="Épisode sur /home/ et 192.168.1.5")
    assert lire(corpus)["titre"] == "Épisode sur /home/ et 192.168.1.5"
