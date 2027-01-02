"""Le journal des événements d'identifiant (plan PR-07v § 4.3.2 et § 7.3 ; PR07v-D13, D32 ; R-ID-9).

EVT-V5, côté Python : `journal_identifiants.noter` écrit une ligne JSON canonique, LF, forcée ;
le TypeScript lit les mêmes octets (`tests/publieur/retraits.test.ts`, sur la même fixture, F1).
ETATT-1, côté Python : l'état de la chaîne écrit par `save_state` au chemin de `state_path`, que le
TypeScript lit (`tests/publieur/etatDeTravail.test.ts`). Les fixtures de
`tests/fixtures/publieur/` sont écrites à la main, jamais par le code testé (F6), et extraites
sans conversion de fin de ligne (`.gitattributes`, F13) : PR07v-D95, D89.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import common
import traiter_nouveaux_episodes as chaine
from domain import journal_identifiants as journal

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "publieur"
EVENEMENTS = [
    ({"type": "emettre", "id": "matrix", "cles": [["tmdb", "603"]]}, "2026-11-19T10:00:00.000Z"),
    ({"type": "fusionner", "id": "matrix-2", "vers": "matrix"}, "2026-11-19T10:00:01.000Z"),
    ({"type": "scinder", "id": "animatrix", "depuis": "matrix"}, "2026-11-19T10:00:02.000Z"),
    ({"type": "supprimer", "id": "vieux-film"}, "2026-11-19T10:00:03.000Z"),
]


def test_evt_v5_noter_ecrit_les_octets_de_la_fixture(tmp_path: Path) -> None:
    chemin = tmp_path / "publication" / "evenements-identifiants.jsonl"
    for evenement, le in EVENEMENTS:
        journal.noter(evenement, le=le, chemin=chemin)
    assert chemin.read_bytes() == (FIXTURES / "evenements-identifiants.jsonl").read_bytes()


def test_evt_v5_chaque_ligne_est_forcee_sur_le_disque(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    forces: list[int] = []
    vrai = journal.os.fsync
    monkeypatch.setattr(journal.os, "fsync", lambda fd: (forces.append(fd), vrai(fd)))
    journal.noter(EVENEMENTS[3][0], le=EVENEMENTS[3][1], chemin=tmp_path / "j.jsonl")
    assert len(forces) == 1


def test_noter_le_chemin_par_defaut_est_sous_la_sortie_de_la_chaine(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "out")
    journal.noter(EVENEMENTS[3][0], le=EVENEMENTS[3][1])
    assert (tmp_path / "out" / "publication" / "evenements-identifiants.jsonl").read_bytes().endswith(b'"type":"supprimer"}\n')


def test_noter_l_heure_par_defaut_est_un_instant_utc_a_la_milliseconde(tmp_path: Path) -> None:
    chemin = tmp_path / "j.jsonl"
    journal.noter(EVENEMENTS[3][0], chemin=chemin)
    assert journal._INSTANT.fullmatch(chemin.read_text(encoding="utf-8").split('"le":"')[1].split('"')[0])


@pytest.mark.parametrize("evenement", [
    {"type": "renommer", "id": "matrix"},
    {"type": "supprimer", "id": "matrix", "vers": "x"},
    {"type": "supprimer"},
    {"type": "supprimer", "id": "Matrix"},
    {"type": "fusionner", "id": "matrix", "vers": "MATRIX"},
    {"type": "emettre", "id": "matrix", "cles": []},
    {"type": "emettre", "id": "matrix", "cles": [["tmdb"]]},
    {"type": "emettre", "id": "matrix", "cles": [["tmdb", 603]]},
    {"type": "scinder", "id": "matrix"},
], ids=lambda e: repr(e))
def test_noter_refuse_un_evenement_hors_de_sa_forme_sans_rien_ecrire(tmp_path: Path, evenement: dict) -> None:
    chemin = tmp_path / "j.jsonl"
    with pytest.raises(ValueError):
        journal.noter(evenement, le=EVENEMENTS[0][1], chemin=chemin)
    assert not chemin.exists()


def test_noter_refuse_une_heure_hors_de_sa_forme(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="instant"):
        journal.noter(EVENEMENTS[3][0], le="2026-11-19T10:00:00Z", chemin=tmp_path / "j.jsonl")


CAS = json.loads((FIXTURES / "identifiants-cas.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("cas", CAS, ids=lambda c: c["cas"])
def test_r_2_la_table_partagee_noter_accepte_et_refuse_ce_que_lit_le_typescript(tmp_path: Path, cas: dict) -> None:
    """R-2 (D100, F1) : la même table que `retraits.test.ts` joue sur `LIGNE_IDENTIFIANT`."""
    chemin = tmp_path / "j.jsonl"
    evenement = {k: v for k, v in cas["ligne"].items() if k != "le"}
    if cas["accepte"]:
        journal.noter(evenement, le=cas["ligne"]["le"], chemin=chemin)
        assert json.loads(chemin.read_text(encoding="utf-8")) == cas["ligne"]
    else:
        with pytest.raises(ValueError):
            journal.noter(evenement, le=cas["ligne"]["le"], chemin=chemin)
        assert not chemin.exists()


def test_d70_noter_refuse_d_ajouter_apres_une_ligne_pas_finie(tmp_path: Path) -> None:
    chemin = tmp_path / "j.jsonl"
    chemin.write_bytes(b'{"id":"a","le":"2026-11-19T10:00:00.000Z","type":"supp')
    with pytest.raises(ValueError, match="pas finie"):
        journal.noter(EVENEMENTS[3][0], le=EVENEMENTS[3][1], chemin=chemin)
    assert chemin.read_bytes().endswith(b'"type":"supp')


def test_reste_2_noter_n_obeit_pas_a_l_interrupteur(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """D32 : coupée, la publication n'empêche pas d'écrire un événement d'identifiant."""
    monkeypatch.setenv("RECO_PUBLICATION", "0")
    chemin = tmp_path / "j.jsonl"
    journal.noter(EVENEMENTS[3][0], le=EVENEMENTS[3][1], chemin=chemin)
    assert chemin.exists()
    assert "RECO_PUBLICATION" not in Path(journal.__file__).read_text(encoding="utf-8")


def test_etatt_1_save_state_ecrit_au_chemin_de_state_path_l_etat_que_lit_le_typescript(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "out")
    chaine.save_state("un", {
        "extracted": ["e1", "e5"], "finalized": ["e5", "e6"], "published": ["e1"],
        "lastErrors": {"e7": "transcription en échec"}, "liensAjoutesParPasses": {},
    })
    ecrit = (tmp_path / "out" / "pipeline" / "un.json").read_bytes()
    # `save_state` écrit en mode texte : CRLF sous Windows, LF sur venus ; le TypeScript lit les deux.
    assert ecrit.replace(b"\r\n", b"\n") == (FIXTURES / "pipeline-un.json").read_bytes()
    assert chaine.state_path("un") == tmp_path / "out" / "pipeline" / "un.json"
