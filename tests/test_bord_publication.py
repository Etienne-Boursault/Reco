"""Ce que le `/bord` lit des registres du publieur : `tools/bord_publication.py` (BV-4a, T5, plan § 2, F1, F4, F6).

Les registres sont ceux de `tests/fixtures/bord/registres-publieur.json`, écrits par le vrai code du publieur
(`tests/publieur/registresBord.test.ts`, qui en garde la fraîcheur) avec les conclusions que le publieur en tire
(`attendu`). Le scénario : 41 confirmé et `deja-publies.json` écrit à ce moment (jusqua 41) ; 42 refusé puis repris et
confirmé (la dernière ligne de l'envoi fait foi, PR07v-D45) ; 43 `deja-applique` ; 44 refusé seul ; 45 une remise
abandonnée. Les exports 42 et 43 sont au-delà de `jusqua` : le cache est périmé et se complète par eux.
Aucun fichier du publieur n'est écrit à la main ici : les variantes (registre cassé, ligne en cours d'écriture) partent
d'une copie de la fixture.
"""
from __future__ import annotations

import base64
import gzip
import json
import logging
from pathlib import Path
from typing import Any

import pytest

import bord_episode
import bord_publication
import common
from bord_publication import lire_publication

FIXTURE = json.loads((Path(__file__).resolve().parent / "fixtures" / "bord" / "registres-publieur.json").read_text(encoding="utf-8"))
ATTENDU = FIXTURE["attendu"]


def materialiser(dossier: Path) -> Path:
    """Le dossier du publieur de la fixture : `deja-publies.json`, `registre/publications.jsonl`, `exports/<n>.export.gz`."""
    (dossier / "registre").mkdir(parents=True)
    (dossier / "exports").mkdir()
    (dossier / "deja-publies.json").write_bytes(FIXTURE["deja-publies.json"].encode("utf-8"))
    (dossier / "registre" / "publications.jsonl").write_bytes(FIXTURE["publications.jsonl"].encode("utf-8"))
    for numero, b64 in FIXTURE["exports"].items():
        (dossier / "exports" / f"{numero}.export.gz").write_bytes(base64.b64decode(b64))
    return dossier


@pytest.fixture
def dossier(tmp_path: Path) -> Path:
    return materialiser(tmp_path / "publication")


def export_de(numero: int, guids: list[str]) -> bytes:
    """Un export dans la forme que le publieur écrit : gzip de lignes `table<TAB>json`, la table `episodes` portant le guid."""
    lignes = "".join(f"episodes\t{json.dumps({'guid': g, 'sourceId': 'un'}, separators=(',', ':'))}\n" for g in guids)
    return gzip.compress(("sources\t{\"id\":\"un\"}\n" + lignes).encode("utf-8"))


# --- Ce que le publieur conclut ----------------------------------------------------------------------------------

def test_les_conclusions_de_python_sont_celles_du_publieur(dossier: Path) -> None:
    pub = lire_publication(dossier)
    assert sorted(pub.publies) == ATTENDU["publies"]
    assert pub.non_confirmes == tuple(ATTENDU["nonConfirmees"])


def test_le_cache_est_perime_et_les_exports_des_publications_confirmees_le_completent(dossier: Path) -> None:
    cache = json.loads(FIXTURE["deja-publies.json"])
    assert cache["jusqua"] == 41 and "yt-v6" not in cache["guids"] and "yt-v7" not in cache["guids"]
    assert {"yt-v6", "yt-v7"} <= lire_publication(dossier).publies


def test_la_derniere_ligne_d_un_envoi_fait_foi_refuse_puis_applique_est_confirme(dossier: Path) -> None:
    pub = lire_publication(dossier)
    assert 42 not in {n["numero"] for n in pub.non_confirmes}
    # L'heure d'un épisode publié au n° 42 est celle de la ligne confirmante, pas celle du refus (08:00).
    assert pub.heures["yt-v6"] == "2026-12-03T08:30:00.000Z"


def test_un_refuse_n_est_pas_une_confirmation_et_son_export_n_est_pas_lu(dossier: Path) -> None:
    # Le n° 44 est refusé, sans export : le compter confirmé ferait lire un export absent, donc rendrait `None`.
    pub = lire_publication(dossier)
    assert pub.publies is not None
    assert [(n["numero"], n["resultat"]) for n in pub.non_confirmes] == [(44, "refuse"), (45, "abandonnee")]


def test_deja_applique_est_une_confirmation_et_donne_son_heure(dossier: Path) -> None:
    assert lire_publication(dossier).heures["yt-v7"] == "2026-12-04T09:00:00.000Z"


def test_l_heure_est_celle_de_la_plus_ancienne_publication_de_la_suite_qui_contient_l_episode(dossier: Path) -> None:
    heures = lire_publication(dossier).heures
    assert heures["e1"] == "2026-12-01T09:00:00.000Z" and heures["yt-v5"] == "2026-12-01T09:00:00.000Z"
    assert heures["yt-v6"] == "2026-12-03T08:30:00.000Z"


def test_un_episode_non_publie_n_a_pas_d_heure(dossier: Path) -> None:
    heures = lire_publication(dossier).heures
    assert heures.get("yt-v99") is None and "yt-v99" not in heures


# --- Absent : vide ----------------------------------------------------------------------------------------------

def test_aucun_registre_n_est_pas_un_registre_illisible(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        for d in (tmp_path / "rien", tmp_path):
            pub = lire_publication(d)
            assert pub.publies == frozenset() and pub.non_confirmes == () and dict(pub.heures) == {}
    assert caplog.text == ""


def test_le_cache_seul_donne_ses_guids_sans_publications(dossier: Path) -> None:
    (dossier / "registre" / "publications.jsonl").unlink()
    assert lire_publication(dossier).publies == frozenset(json.loads(FIXTURE["deja-publies.json"])["guids"])


# --- Illisible : None, et le journal le dit (F4) -----------------------------------------------------------------

@pytest.mark.parametrize("contenu", ["{pas du json", "[]", '{"v":2,"source":"un","jusqua":1,"guids":[]}',
                                     '{"v":1,"source":"un","jusqua":-1,"guids":[]}', '{"v":1,"source":"un","jusqua":1,"guids":[3]}',
                                     '{"v":1,"source":"un","jusqua":1,"guids":[],"en-trop":1}', ""])
def test_un_cache_illisible_donne_none_et_non_un_ensemble_vide(dossier: Path, contenu: str, caplog: pytest.LogCaptureFixture) -> None:
    (dossier / "deja-publies.json").write_text(contenu, encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        pub = lire_publication(dossier)
    assert pub.publies is None and dict(pub.heures) == {}
    assert "deja-publies.json" in caplog.text
    assert pub.non_confirmes == tuple(ATTENDU["nonConfirmees"])  # l'autre registre se lit tout seul


@pytest.mark.parametrize("ligne", ["pas du json", "[1]", '{"resultat":"applique","numero":43,"le":"2026-12-04T09:00:00.000Z"}',
                                   '{"envoiId":"E1","resultat":"Applique","numero":43,"le":"x"}',
                                   '{"envoiId":"E1","resultat":"applique","numero":"43","le":"x"}',
                                   '{"envoiId":"E1","resultat":"applique","numero":43}'])
def test_un_registre_de_publications_illisible_donne_none_pour_tout_ce_qui_en_depend(dossier: Path, ligne: str, caplog: pytest.LogCaptureFixture) -> None:
    chemin = dossier / "registre" / "publications.jsonl"
    chemin.write_bytes(chemin.read_bytes() + (ligne + "\n").encode("utf-8"))
    with caplog.at_level(logging.WARNING):
        pub = lire_publication(dossier)
    assert pub.publies is None and pub.non_confirmes is None and dict(pub.heures) == {}
    assert "publications.jsonl" in caplog.text


def test_un_registre_de_publications_en_octets_invalides_donne_none(dossier: Path, caplog: pytest.LogCaptureFixture) -> None:
    (dossier / "registre" / "publications.jsonl").write_bytes(b"\xff\xfe\n")
    with caplog.at_level(logging.WARNING):
        pub = lire_publication(dossier)
    assert pub.publies is None and pub.non_confirmes is None
    assert "publications.jsonl" in caplog.text


@pytest.mark.parametrize("octets", [None, b"pas du gzip", gzip.compress(b"episodes\tpas du json\n"), gzip.compress(b"episodes\t{\"titre\":1}\n")])
def test_l_export_d_une_publication_confirmee_au_dela_du_cache_manque_ou_est_illisible_donne_none(
        dossier: Path, octets: bytes | None, caplog: pytest.LogCaptureFixture) -> None:
    chemin = dossier / "exports" / "43.export.gz"
    chemin.unlink() if octets is None else chemin.write_bytes(octets)
    with caplog.at_level(logging.WARNING):
        pub = lire_publication(dossier)
    assert pub.publies is None
    assert "43" in caplog.text


def test_un_export_qui_gonfle_au_dela_de_la_borne_est_illisible(dossier: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    monkeypatch.setattr(bord_publication, "EXPORT_DECOMPRESSE_MAX", 20)
    with caplog.at_level(logging.WARNING):
        assert lire_publication(dossier).publies is None
    assert "borne" in caplog.text


def test_un_export_tronque_est_illisible_et_non_lu_a_moitie(dossier: Path, caplog: pytest.LogCaptureFixture) -> None:
    # Mutations de BV-4a, P30 (survivante) : sans le contrôle de fin du flux, un export coupé en route (copie interrompue) se
    # décompresse sans erreur et donne ses guids lus jusque-là. Ici seule la queue du gzip manque (CRC et taille, 8 octets) :
    # les lignes sont toutes là, mais rien ne prouve que le fichier est entier.
    chemin = dossier / "exports" / "43.export.gz"
    chemin.write_bytes(chemin.read_bytes()[:-8])
    with caplog.at_level(logging.WARNING):
        assert lire_publication(dossier).publies is None
    assert "43" in caplog.text and "tronqué" in caplog.text


def test_un_export_hors_cache_n_est_lu_que_pour_les_confirmees_au_dela_de_jusqua(dossier: Path) -> None:
    # Un export de numéro ≤ jusqua (le 41) n'est pas relu pour les guids : cassé, il ne change rien à `publies`.
    (dossier / "exports" / "41.export.gz").write_bytes(b"pas du gzip")
    assert "yt-v7" in lire_publication(dossier).publies


# --- Les envois non confirmés : seuls ceux d'après la dernière publication confirmée -------------------------------

def test_un_vieil_abandon_ou_refus_d_avant_la_derniere_confirmation_n_est_plus_a_faire(dossier: Path) -> None:
    # Revue de BV-4a, tour 1, constat 4 : un envoi abandonné (n° 40) ou refusé (n° 43, autre envoi que celui, confirmé, du même
    # numéro) reste au registre pour toujours ; compté non confirmé, il alertait « publication en échec » à jamais. Une publication
    # confirmée de numéro supérieur ou égal le dépasse : le publieur est repassé derrière lui. Le 44 (refusé) et le 45 (abandonné) de
    # la fixture, d'après la dernière confirmation (43), restent.
    chemin = dossier / "registre" / "publications.jsonl"
    vieux = [{"envoiId": "Exxxxxxxxxxxxxxxxxxx0A", "le": "2026-11-30T08:00:00.000Z", "numero": 40, "resultat": "abandonnee"},
             {"envoiId": "Exxxxxxxxxxxxxxxxxxx0B", "le": "2026-12-04T08:00:00.000Z", "numero": 43, "resultat": "refuse"}]
    chemin.write_bytes(chemin.read_bytes() + "".join(json.dumps(ligne) + "\n" for ligne in vieux).encode("utf-8"))
    pub = lire_publication(dossier)
    assert [(n["numero"], n["resultat"]) for n in pub.non_confirmes] == [(44, "refuse"), (45, "abandonnee")]


def test_sans_aucune_confirmation_tous_les_envois_non_confirmes_restent(dossier: Path) -> None:
    chemin = dossier / "registre" / "publications.jsonl"
    lignes = [ligne for ligne in chemin.read_text(encoding="utf-8").splitlines() if json.loads(ligne)["resultat"] in ("refuse", "abandonnee")]
    chemin.write_text("".join(ligne + "\n" for ligne in lignes), encoding="utf-8")
    (dossier / "deja-publies.json").write_text(json.dumps({"guids": [], "jusqua": 0, "source": "un", "v": 1}), encoding="utf-8")
    pub = lire_publication(dossier)
    assert [(n["numero"], n["resultat"]) for n in pub.non_confirmes] == [(42, "refuse"), (44, "refuse"), (45, "abandonnee")]


# --- La ligne en cours d'écriture (D13, D70) ----------------------------------------------------------------------

def test_une_derniere_ligne_sans_fin_de_ligne_est_en_cours_d_ecriture_et_n_est_pas_lue(dossier: Path) -> None:
    chemin = dossier / "registre" / "publications.jsonl"
    complete = json.dumps({"envoiId": "Exxxxxxxxxxxxxxxxxxx5A", "le": "2026-12-05T08:30:00.000Z", "numero": 44, "resultat": "applique"})
    entier = chemin.read_bytes()
    chemin.write_bytes(entier + complete.encode("utf-8"))  # une ligne complète, mais sans LF
    pub = lire_publication(dossier)
    assert pub.non_confirmes == tuple(ATTENDU["nonConfirmees"])  # le 44 reste refusé : la ligne n'est pas finie
    chemin.write_bytes(entier + b'{"envoiId":"E')  # un bout de JSON
    assert lire_publication(dossier).publies is not None  # un bout non fini n'est pas « illisible »


# --- Les heures : lues dans les exports, à la demande --------------------------------------------------------------

def test_un_export_illisible_pour_une_heure_donne_une_heure_inconnue_et_le_dit(dossier: Path, caplog: pytest.LogCaptureFixture) -> None:
    # Le cache couvre tout (jusqua 43) : `publies` se lit sans export ; l'heure de yt-v6 exige celui du 42, ici cassé.
    (dossier / "deja-publies.json").write_text(json.dumps({"guids": ATTENDU["publies"], "jusqua": 43, "source": "un", "v": 1}), encoding="utf-8")
    (dossier / "exports" / "42.export.gz").write_bytes(b"pas du gzip")
    pub = lire_publication(dossier)
    assert pub.publies == frozenset(ATTENDU["publies"])
    with caplog.at_level(logging.WARNING):
        assert pub.heures.get("yt-v6") is None
    assert "42" in caplog.text


def test_raccourci_au_plus_n_exports_lus_par_guid_au_dela_l_heure_est_inconnue_et_le_journal_le_dit(
        dossier: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    monkeypatch.setattr(bord_publication, "EXPORTS_LUS_MAX", 2)
    pub = lire_publication(dossier)
    with caplog.at_level(logging.WARNING):
        assert pub.heures.get("yt-v5") is None  # dans 41, 42 et 43 : il faudrait lire les trois
    assert "plafond" in caplog.text
    assert pub.heures["yt-v7"] == "2026-12-04T09:00:00.000Z"  # le 43 le contient, le 42 non : deux lectures suffisent


def test_les_heures_se_comportent_comme_un_mapping(dossier: Path) -> None:
    heures = lire_publication(dossier).heures
    assert "e1" in heures and len(heures) == len(ATTENDU["publies"]) and set(heures) == set(ATTENDU["publies"])
    assert (heures or {}).get("e1") == "2026-12-01T09:00:00.000Z"


# --- De bout en bout : le registre écrit par le publieur, puis `bord_publication`, puis `bord_episode` -----------------

SOURCE = "un-bon-moment"


@pytest.fixture
def corpus(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(common, "EPISODES_DIR", tmp_path / "episodes")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.delenv("RECO_METRICS_DB", raising=False)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    return tmp_path


def episode_du_bord(corpus: Path, guid: str, dossier: Path, **plus: Any) -> dict[str, Any]:
    donnees = {"guid": guid, "date": "2026-12-04", "transcriptStatus": "auto", "title": guid}
    (corpus / "episodes" / SOURCE / f"{common.slugify(guid)}.json").write_text(json.dumps(donnees), encoding="utf-8")
    pub = lire_publication(dossier)
    arguments: dict[str, Any] = {"publies": pub.publies, "heures_publication": pub.heures, **plus}
    bloc = bord_episode.lire_episode(SOURCE, charger_groupes=lambda source_id: ({}, {}, {}),
                                     db_path=corpus / "output" / "telemetry" / "absente.sqlite", **arguments)
    assert bloc is not None
    return {e["cle"]: e for e in bloc["etapes"]}


def test_de_bout_en_bout_un_episode_publie_au_n_42_est_vu_publie_avec_l_heure_de_la_confirmation(corpus: Path, dossier: Path) -> None:
    publiee = episode_du_bord(corpus, "yt-v6", dossier)["publiee"]
    assert publiee == {"cle": "publiee", "libelle": "Publié", "etat": "fait", "heure": "2026-12-03T08:30:00+00:00"}


def test_de_bout_en_bout_un_episode_absent_des_registres_n_est_pas_publie(corpus: Path, dossier: Path) -> None:
    assert episode_du_bord(corpus, "yt-v99", dossier)["publiee"]["etat"] == "a_venir"


def test_de_bout_en_bout_un_registre_illisible_dit_inconnu_et_non_pas_publie(corpus: Path, dossier: Path) -> None:
    (dossier / "deja-publies.json").write_text("{casse", encoding="utf-8")
    assert episode_du_bord(corpus, "yt-v99", dossier)["publiee"] == {"cle": "publiee", "libelle": "Publié", "etat": "inconnu", "heure": None}
