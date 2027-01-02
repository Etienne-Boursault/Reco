"""La réunion à blanc (`tools/reunion_a_blanc.py`, PRIMP-D5, IMP-T13, plan `plans/pr-import.md` § 4.5, A7a, 24/11/2026).

Le provisoire est écrit par les aides de `_reunion_corpus` (les dossiers de `common`, pointés sur lui le temps de
l'écrire), puis `common` est pointé, sous ses deux noms, vers un leurre qui donnerait un autre verdict : le verdict ne
doit venir que du `--contenu` donné.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pytest
import tools.common

import _reunion_corpus as rc
import common
import liens_journaux
import liens_reunion
import publication
import reunion_a_blanc
from _reunion_corpus import DZ, SOURCE, L

A1, A2 = DZ + "album/1", DZ + "album/2"
SP = "https://open.spotify.com/album/x"
FIXTURE = Path(__file__).resolve().parent / "fixtures" / "amorcage" / "reunion-a-blanc.json"


def _pointer(monkeypatch: pytest.MonkeyPatch, racine: Path) -> None:
    for module in (common, tools.common):
        for nom, sous in (("ITEMS_DIR", "items"), ("MENTIONS_DIR", "mentions"), ("RECOS_DIR", "recos"),
                          ("OUTPUT_DIR", "output")):
            monkeypatch.setattr(module, nom, racine / sous)
        monkeypatch.setattr(module, "CONTENT_DIR", racine)


def _corpus(monkeypatch: pytest.MonkeyPatch, racine: Path, *, leurre: bool) -> None:
    """f1 à réunir (A1 et SP de deux cartes, SP rejeté par la seconde), f2 aux liens illisibles, f3 aux libellés
    divergents ; le leurre a f1 déjà réunie, f2 et f3 lisibles et d'accord : il ne changerait rien."""
    _pointer(monkeypatch, racine)
    rc.fiche("f1", links=[L(A1)] if leurre else None)
    rc.oeuvre("ubm-1", links=[L(A1), L(SP, "Spotify")])
    rc.oeuvre("ubm-2", links=[L(A1), L(SP, "Spotify")], rejets=[SP])  # la purge l'écrirait
    rc.fiche("f2", links=[] if leurre else {"pas": "une liste"})
    rc.oeuvre("ubm-3", "f2", links=[])
    rc.fiche("f3", links=[L(A2)] if leurre else None)
    rc.oeuvre("ubm-4", "f3", links=[L(A2)])
    rc.oeuvre("ubm-5", "f3", links=[L(A2, "Deezer" if leurre else "Autre")])


class _GitQuiLeve:
    def suivis(self, _chemins: Any) -> Any:
        raise publication.ErreurGit("Git interrogé par la réunion à blanc")


def _arbre(racine: Path) -> dict[str, bytes | None]:
    return {str(p.relative_to(racine)): (p.read_bytes() if p.is_file() else None) for p in sorted(racine.rglob("*"))}


@pytest.fixture
def leurre(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Le provisoire sous `tmp_path / "prov"` ; `common` sur le leurre, les journaux illisibles, Git qui lève."""
    _corpus(monkeypatch, tmp_path / "prov", leurre=False)
    _corpus(monkeypatch, tmp_path / "leurre", leurre=True)
    illisibles = tmp_path / "journaux"
    (illisibles / liens_journaux.RETRAITS).mkdir(parents=True)
    (illisibles / liens_journaux.ADRESSES).mkdir()
    monkeypatch.setattr(liens_journaux, "DOSSIER", illisibles)
    monkeypatch.setattr(publication, "PAR_GIT", True)
    monkeypatch.setattr(liens_reunion, "_git", _GitQuiLeve)
    monkeypatch.delenv("RECO_LIENS_REGLES", raising=False)
    return tmp_path / "prov"


def _lancer(capsys: pytest.CaptureFixture[str], *argv: str) -> tuple[int, Any, str]:
    code = reunion_a_blanc.main(list(argv))
    sortie = capsys.readouterr()
    return code, (json.loads(sortie.out) if sortie.out else None), sortie.err


def test_imp_t13_rien_d_ecrit_le_verdict_vient_du_seul_provisoire_sans_verrou(
        leurre: Path, capsys: pytest.CaptureFixture[str]) -> None:
    avant = _arbre(leurre.parent)
    code, doc, _err = _lancer(capsys, "--contenu", str(leurre), "--source", SOURCE)
    assert _arbre(leurre.parent) == avant
    assert code == 1
    assert doc == {
        "aEcrire": [{"fiche": "f1", "champs": ["links"]}],
        "aTrancher": [{"fiche": "f3", "cause": f"libellés divergents : `{A2}`"}],
        "aCorriger": [{"fiche": "f2", "cause": "liens de la fiche illisibles"}],
        "pannes": [],
    }


def test_imp_t13_la_sortie_lue_par_l_amorcage_est_la_fixture(
        leurre: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """F1 : la fixture que lit le TS (A7c) est écrite par ce code, comparée à l'octet (F13 : LF)."""
    assert reunion_a_blanc.main(["--contenu", str(leurre), "--source", SOURCE]) == 1
    octets = capsys.readouterr().out.encode("utf-8")
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE.write_bytes(octets)
        pytest.fail("fixture réécrite : relancer sans la variable")
    assert FIXTURE.read_bytes() == octets


def test_imp_t13_un_provisoire_que_la_reunion_ne_changerait_pas_rend_0(
        tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _corpus(monkeypatch, tmp_path / "prov", leurre=True)
    _pointer(monkeypatch, tmp_path / "vide")
    code, doc, _err = _lancer(capsys, "--contenu", str(tmp_path / "prov"), "--source", SOURCE)
    assert (code, doc) == (0, {"aEcrire": [], "aTrancher": [], "aCorriger": [], "pannes": []})


def test_imp_t13_une_fiche_illisible_sur_le_disque_est_une_panne_qui_rend_2(
        leurre: Path, capsys: pytest.CaptureFixture[str]) -> None:
    fiche = leurre / "items" / SOURCE / "f2.json"
    fiche.unlink()
    fiche.mkdir()  # lue comme un fichier : `OSError`, une panne de lecture
    code, doc, _err = _lancer(capsys, "--contenu", str(leurre), "--source", SOURCE)
    assert code == 2
    assert [p["fiche"] for p in doc["pannes"]] == ["f2"]


def test_t1_7_une_exception_imprevue_de_la_reunion_rend_2_et_nomme_sa_cause_sur_la_sortie_d_erreur(
        leurre: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch) -> None:
    def boum(*_a: Any, **_k: Any) -> None:
        raise KeyError("champ imprévu")
    monkeypatch.setattr(reunion_a_blanc, "reunir", boum)
    code = reunion_a_blanc.main(["--contenu", str(leurre), "--source", SOURCE])
    sortie = capsys.readouterr()
    assert code == 2
    assert "KeyError" in sortie.err and "champ imprévu" in sortie.err and sortie.out == ""


def test_imp_t13_une_option_manquante_un_contenu_absent_ou_une_source_hors_forme_rendent_2(
        leurre: Path, capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as sortie:  # argparse : code 2
        reunion_a_blanc.main(["--source", SOURCE])
    assert sortie.value.code == 2
    assert reunion_a_blanc.main(["--contenu", str(leurre / "absent"), "--source", SOURCE]) == 2
    assert reunion_a_blanc.main(["--contenu", str(leurre), "--source", "../demo"]) == 2
    assert capsys.readouterr().out == ""


def test_imp_t13_des_mentions_illisibles_rendent_2_sans_rien_ecrire_sur_la_sortie(
        leurre: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    from depot_oeuvres import DepotJson, LectureEnPanne

    for panne in (LectureEnPanne("mentions illisibles"), PermissionError("mentions illisibles")):
        def en_panne(*_a: Any, panne: Exception = panne) -> Any:
            raise panne
        monkeypatch.setattr(DepotJson, "mentions", en_panne)
        code, doc, err = _lancer(capsys, "--contenu", str(leurre), "--source", SOURCE)
        assert (code, doc) == (2, None)
        assert "mentions illisibles" in err
