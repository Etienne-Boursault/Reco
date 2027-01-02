"""IMP-T14, la forme (A4) : `registre_fichier --ecrire` (PRIMP-D10, plan PR-IMPORT, 24/11/2026).

Le registre tiré de l'historique Git d'un commit de la V1 (`deriver`) est écrit
dans `<contenu>/registre-oeuvres.json`, en LF, avec `jusqua: 0`. La sortie du
scénario F8 est la fixture `tests/fixtures/amorcage/registre-oeuvres.json`, que
lit `lireRegistre` (`tests/catalog/schemaEnvoi.test.ts`, F1) : elle se compare en
octets (F13) et se réécrit par `RECO_FIXTURES_ECRIRE=1` (le test échoue alors).
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

import domain.registre_fichier as rf
from domain import journal_identifiants
from test_importer_publication_registre import cas_transitions, registre_de_transition
from test_registre_oeuvres import Depot, _f8

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "amorcage" / "registre-oeuvres.json"


@pytest.fixture
def depot(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Depot:
    # Les dates du registre sont celles des commits : figées, pour une fixture stable.
    monkeypatch.setenv("GIT_COMMITTER_DATE", "2026-11-20T10:00:00+00:00")
    monkeypatch.setenv("GIT_AUTHOR_DATE", "2026-11-20T10:00:00+00:00")
    return Depot(tmp_path / "depot")


def _ecrire(d: Depot, contenu: Path, *plus: str, commit: str | None = None) -> int:
    sha = commit or d.git("rev-parse", "HEAD").strip()
    return rf.main(["--ecrire", "--depot", str(d.racine), "--source", "s", "--commit", sha, "--contenu", str(contenu), *plus])


def test_le_registre_du_commit_est_ecrit_avec_jusqua_et_lu_par_le_ts(
        depot: Depot, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    _f8(depot)
    assert _ecrire(depot, tmp_path) == 0
    octets = (tmp_path / "registre-oeuvres.json").read_bytes()
    doc = json.loads(octets)
    assert doc["jusqua"] == 0
    assert sorted(e["etat"] for e in doc["ids"].values()) == ["fusionne", "supprime", "vivant"]
    assert (doc["ids"]["aaaa0001"]["etat"], doc["ids"]["aaaa0002"]["vers"]) == ("vivant", "aaaa0001")
    assert b"\r" not in octets
    assert json.loads(capsys.readouterr().out) == {"vivants": 1, "fusionnes": 1, "supprimes": 1, "retires": 2}
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE.parent.mkdir(exist_ok=True)
        FIXTURE.write_bytes(octets)
        pytest.fail("fixture réécrite : relancer sans la variable")
    assert FIXTURE.read_bytes() == octets


def test_un_registre_deja_la_n_est_jamais_ecrase(depot: Depot, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    _f8(depot)
    (tmp_path / "registre-oeuvres.json").write_bytes(b"vie de la V2\n")
    assert _ecrire(depot, tmp_path) == 1
    assert (tmp_path / "registre-oeuvres.json").read_bytes() == b"vie de la V2\n"
    assert "existe déjà" in capsys.readouterr().err


def test_une_redirection_depuis_une_fiche_vivante_arrete_sans_rien_ecrire(
        depot: Depot, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    depot.fiche("aaaa0001", "Le Garde", "Auteur")
    depot.fiche("aaaa0003", "La Vivante", "Autre")
    depot.rediriger("aaaa0003", "aaaa0001")
    depot.commit()
    assert _ecrire(depot, tmp_path) == 1
    assert not (tmp_path / "registre-oeuvres.json").exists()
    assert "aaaa0003" in capsys.readouterr().err


def test_un_clone_superficiel_arrete_un_commit_abrege_ou_un_contenu_absent_est_un_usage(
        depot: Depot, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _f8(depot)
    assert _ecrire(depot, tmp_path, commit="HEAD") == 2
    assert _ecrire(depot, tmp_path / "absent") == 2
    assert _ecrire(depot, tmp_path, commit="0" * 40) == 2  # Git refuse un commit inconnu

    def superficiel(*_a: object, **_k: object) -> None:
        raise rf.ClonePartiel("clone superficiel")
    monkeypatch.setattr(rf, "deriver", superficiel)
    assert _ecrire(depot, tmp_path) == 1
    assert not (tmp_path / "registre-oeuvres.json").exists()


# ===== IMP-T14, la lecture (B1a) : RF-0 à RF-7 (plan § 4.2 ; la table complète au journal, « ## B1a ») =====

EN_SERVICE = {"RECO_REGISTRE_IDS": "1"}
LE = "2026-11-24T10:00:00.000Z"


def _r(contenu: Path, ids: dict, jusqua: object = 0, source: str = "s") -> bytes:
    """Le registre en service, écrit à la main (F6) ; rend ses octets, pour vérifier que la lecture n'écrit rien."""
    doc = {"schemaVersion": 1, "source": source, "ids": ids, **({} if jusqua is None else {"jusqua": jusqua})}
    (contenu / rf.NOM).write_bytes((json.dumps(doc, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))
    return (contenu / rf.NOM).read_bytes()


def _j(journal: Path, *evenements: dict) -> Path:
    """Le journal, écrit par le vrai `noter` (la forme que lit le TS)."""
    for e in evenements:
        journal_identifiants.noter(e, le=LE, chemin=journal)
    return journal


def _lire(tmp_path: Path, journal: Path | None = None, environ: dict | None = None) -> rf.Lecture | None:
    return rf.lire(tmp_path, journal or tmp_path / "journal.jsonl", "s", depot=tmp_path, environ=EN_SERVICE if environ is None else environ)


VIVANT_A = {"etat": "vivant", "cles": [["a", ""]]}


def test_rf0_un_contenu_amorce_sans_registre_arrete(tmp_path: Path) -> None:
    (tmp_path / "AMORCAGE.json").write_text("{}", encoding="utf-8")
    with pytest.raises(rf.Arret, match=r"AMORCAGE\.json.*restaurer registre et journal du même instantané"):
        _lire(tmp_path)


def test_rf1_sans_registre_ni_amorcage_un_contenu_suivi_par_git_garde_l_historique(depot: Depot, tmp_path: Path) -> None:
    _f8(depot)
    contenu = depot.racine / "src" / "content"
    assert rf.lire(contenu, tmp_path / "journal.jsonl", "s", depot=depot.racine, environ={}) is None


def test_rf2_sans_registre_un_contenu_hors_de_git_arrete(depot: Depot, tmp_path: Path) -> None:
    _f8(depot)
    (depot.racine / "monte").mkdir()  # dans le dépôt, mais non suivi : un montage
    for contenu in (depot.racine / "monte", tmp_path / "ailleurs"):
        contenu.mkdir(exist_ok=True)
        with pytest.raises(rf.Arret, match="registre faux, amorcer d’abord"):
            rf.lire(contenu, tmp_path / "journal.jsonl", "s", depot=depot.racine, environ=EN_SERVICE)


def test_rf3_un_registre_present_hors_service_arrete(tmp_path: Path) -> None:
    _r(tmp_path, {"a": VIVANT_A})
    for environ in ({}, {"RECO_REGISTRE_IDS": "0"}):
        with pytest.raises(rf.Arret, match="RECO_REGISTRE_IDS"):
            _lire(tmp_path, environ=environ)


@pytest.mark.parametrize(("cas", "attendu"), [
    ("j-au-dela", r"jusqua 2 au-delà du journal \(lignes : 1\)"),
    ("ligne-hors-schema", "ligne 1 hors du schéma"),
    ("ligne-coupee", "ligne 2 coupée"),
    ("autre-source", "autre source"),
    ("jusqua-absent", "jusqua absent ou hors forme"),
    ("jusqua-booleen", "jusqua absent ou hors forme"),
    ("registre-illisible", "registre illisible"),
    ("le-hors-forme", "ligne 1 hors du schéma"),
    ("ligne-pas-objet", "ligne 1 hors du schéma"),
])
def test_rf4_un_registre_ou_un_journal_faux_arrete_sans_rien_ecrire(tmp_path: Path, cas: str, attendu: str) -> None:
    journal = _j(tmp_path / "journal.jsonl", {"type": "emettre", "id": "a", "cles": [["a", ""]]})
    octets = _r(tmp_path, {"a": VIVANT_A}, jusqua={"j-au-dela": 2, "jusqua-absent": None, "jusqua-booleen": True}.get(cas, 1),
                source="autre" if cas == "autre-source" else "s")
    if cas == "registre-illisible":
        octets = b"{pas du json"
        (tmp_path / rf.NOM).write_bytes(octets)
    if cas == "ligne-hors-schema":  # une ligne d'un autre type, avant `j` : toutes les lignes sont jugées
        journal.write_bytes(b'{"id":"a","le":"' + LE.encode() + b'","type":"secret-perso"}\n')
    if cas == "ligne-coupee":  # la dernière, sans LF : une écriture coupée
        journal.write_bytes(journal.read_bytes() + b'{"id":"b","le":"' + LE.encode() + b'","type":"supprimer"}')
    if cas == "le-hors-forme":  # un 30 février : la règle d'`instantIso`
        journal.write_bytes(b'{"id":"a","le":"2026-02-30T10:00:00.000Z","type":"supprimer"}\n')
    if cas == "ligne-pas-objet":
        journal.write_bytes(b'["secret-perso"]\n')
    journal_avant = journal.read_bytes()
    with pytest.raises(rf.Arret, match=attendu) as exc:
        _lire(tmp_path, journal)
    assert "secret-perso" not in str(exc.value)  # jamais le contenu d'une ligne
    assert "restaurer registre et journal du même instantané" in str(exc.value)
    assert ((tmp_path / rf.NOM).read_bytes(), journal.read_bytes()) == (octets, journal_avant)


def test_rf4_un_journal_illisible_arrete_un_journal_absent_n_a_aucune_ligne(tmp_path: Path) -> None:
    (tmp_path / "journal.jsonl").mkdir()  # un dossier à la place du fichier : la lecture lève
    _r(tmp_path, {"a": VIVANT_A}, jusqua=1)
    with pytest.raises(rf.Arret, match=r"journal\.jsonl illisible .*restaurer registre et journal du même instantané"):
        _lire(tmp_path, tmp_path / "journal.jsonl")
    with pytest.raises(rf.Arret, match=r"jusqua 1 au-delà du journal \(lignes : 0\)"):
        _lire(tmp_path, tmp_path / "absent.jsonl")


def test_rf5_les_lignes_au_dela_de_jusqua_sont_rejouees_en_memoire(tmp_path: Path) -> None:
    journal = _j(tmp_path / "journal.jsonl", {"type": "emettre", "id": "a", "cles": [["a", ""]]},
                 {"type": "fusionner", "id": "b", "vers": "a"}, {"type": "supprimer", "id": "c"})
    # `c` est déjà supprimé : sa ligne rejouée est sans effet sur un état atteint
    octets = _r(tmp_path, {"a": VIVANT_A, "b": {"etat": "vivant", "cles": [["b", ""]]}, "c": {"etat": "supprime", "cles": []}}, jusqua=1)
    lu = _lire(tmp_path, journal)
    assert lu is not None
    assert lu.registre.en_json()["ids"] == {"a": VIVANT_A, "b": {"etat": "fusionne", "cles": [["b", ""]], "vers": "a"},
                                            "c": {"etat": "supprime", "cles": []}}
    assert (lu.entete, lu.rejouees) == ({"jusqua": 3}, 2)
    assert (tmp_path / rf.NOM).read_bytes() == octets  # rien d'écrit


def test_rf6_un_rejeu_qui_contredit_le_registre_arrete(tmp_path: Path) -> None:
    journal = _j(tmp_path / "journal.jsonl", {"type": "emettre", "id": "a", "cles": [["a", ""]]}, {"type": "fusionner", "id": "s", "vers": "a"})
    octets = _r(tmp_path, {"a": VIVANT_A, "s": {"etat": "supprime", "cles": []}}, jusqua=1)
    with pytest.raises(rf.Arret, match=r"journal.jsonl, ligne 2 : fusionner s : supprimé : conflit \(P-03\)"):
        _lire(tmp_path, journal)
    assert (tmp_path / rf.NOM).read_bytes() == octets


def test_rf7_un_registre_a_jour_n_est_pas_rejoue(tmp_path: Path) -> None:
    # La ligne 1 rejouée sur ce registre arrêterait (une entrée supprimée émise de nouveau) : elle ne l'est pas, `j = J`.
    journal = _j(tmp_path / "journal.jsonl", {"type": "emettre", "id": "a", "cles": [["a", ""]]})
    _r(tmp_path, {"a": {"etat": "supprime", "cles": [["a", ""]]}}, jusqua=1)
    lu = _lire(tmp_path, journal)
    assert lu is not None
    assert (lu.registre.en_json()["ids"], lu.entete, lu.rejouees) == ({"a": {"etat": "supprime", "cles": [["a", ""]]}}, {"jusqua": 1}, 0)


def test_rf7_sans_journal_un_registre_amorce_se_lit_tel_quel(tmp_path: Path) -> None:
    _r(tmp_path, {"a": VIVANT_A})
    lu = _lire(tmp_path)
    assert lu is not None and (lu.registre.en_json()["ids"], lu.entete, lu.rejouees) == ({"a": VIVANT_A}, {"jusqua": 0}, 0)


@pytest.mark.parametrize("cas", cas_transitions(), ids=lambda c: f"{c['evenement']}-x-{c['x']}-y-{c['y']}")
def test_rf5_rf6_le_rejeu_de_la_lecture_joue_la_table_de_transitions_du_typescript(tmp_path: Path, cas: dict) -> None:
    """F1, F2 : `rejouer` joué depuis son nouveau module, par la lecture, sur `vecteurs-transitions.json`."""
    e = {"type": cas["evenement"], "id": "x", **{"emettre": {"cles": [["k", ""]]}, "fusionner": {"vers": "y"},
                                                 "scinder": {"depuis": "y"}, "supprimer": {}}[cas["evenement"]]}
    journal = _j(tmp_path / "journal.jsonl", e)
    ids = registre_de_transition(cas["x"], cas["y"])
    _r(tmp_path, ids)
    if cas["py"] == "conflit":
        with pytest.raises(rf.Arret, match=r"journal.jsonl, ligne 1 : .*(conflit|autre entité|entrée retirée n’est pas émise)"):
            _lire(tmp_path, journal)
        return
    lu = _lire(tmp_path, journal)
    assert lu is not None and lu.rejouees == 1
    assert (lu.registre.en_json() != rf.lire_document(tmp_path / rf.NOM, "s")[0].en_json()) == (cas["py"] == "ecrit")
