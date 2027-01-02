"""Les trois outils de fusion passent par `registre_operations` (plan PR-IMPORT, tranche B2b-2, 24/11/2026).

Table de chaque outil (ce qu'il appelle, ce qui se passe s'il est coupé) : journal du plan, « ## B2b-2 ». Un seul
`consolider` par lancement, toutes les perdantes du lot annoncées (B2b-1 bis) ; le remède écrit au journal de
l'outil, `fusionner_fiche.py` sur les mêmes paires, se lance dans l'état qu'il décrit (F8).
"""
from __future__ import annotations

import json
import logging
import shlex
from pathlib import Path

import pytest

import common
import fusion_items_doublons as fid
import fusionner_doublons_cures as fdc
import fusionner_fiche
import registre_chaine
import review_lock
from domain import journal_identifiants
from domain import registre_fichier as rf
from domain import registre_operations as op

SOURCE = "s"
# Deux groupes de doublons : `aaa1` garde `bbb1` (même TMDB, plus citée), `aaa2` garde `bbb2` et `ccc2`.
FICHES = {"aaa1": ("Dune", 1), "bbb1": ("Dune", 1), "aaa2": ("Heat", 2), "bbb2": ("Heat", 2), "ccc2": ("Heat", 2)}
GROUPES = (fdc.Groupe(survivant="aaa1", perdants=("bbb1",), titre="Dune", raison="test"),
           fdc.Groupe(survivant="aaa2", perdants=("bbb2", "ccc2"), titre="Heat", raison="test"))


@pytest.fixture
def contenu(tmp_path, monkeypatch) -> Path:
    content = tmp_path / "depot" / "src" / "content"
    for sub in ("items", "mentions"):
        (content / sub / SOURCE).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "ITEMS_DIR", content / "items")
    monkeypatch.setattr(common, "MENTIONS_DIR", content / "mentions")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    ids = {}
    for iid, (titre, tmdb) in FICHES.items():
        doc = {"id": iid, "title": titre, "creator": "Untel", "types": ["film"],
               "externalIds": {"tmdb": tmdb, "tmdbType": "movie"}}
        (content / "items" / SOURCE / f"{iid}.json").write_text(json.dumps(doc), encoding="utf-8")
        ids[iid] = {"etat": "vivant", "cles": [[titre.lower(), ""]]}
    for mid, iid in (("m1", "aaa1"), ("m2", "aaa1"), ("m3", "bbb1"), ("m4", "aaa2"), ("m5", "aaa2"), ("m6", "ccc2")):
        (content / "mentions" / SOURCE / f"{mid}.json").write_text(
            json.dumps({"id": mid, "itemId": iid, "status": "validated"}), encoding="utf-8")
    (content / rf.NOM).write_text(json.dumps({"schemaVersion": 1, "source": SOURCE, "ids": ids, "jusqua": 0}),
                                  encoding="utf-8")
    return content


def _journal() -> list[dict]:
    chemin = journal_identifiants.chemin_par_defaut()
    if not chemin.exists():
        return []
    return [{k: v for k, v in json.loads(ligne).items() if k != "le"} for ligne in chemin.read_text(encoding="utf-8").splitlines()]


def _passe_tmdb(content: Path) -> dict:
    return fid.executer(content / "items", content / "mentions", apply=True)


def _passe_curee(content: Path) -> dict:
    return fdc.executer(GROUPES, apply=True)


ATTENDU = [{"type": "fusionner", "id": "bbb1", "vers": "aaa1"}, {"type": "fusionner", "id": "bbb2", "vers": "aaa2"},
           {"type": "fusionner", "id": "ccc2", "vers": "aaa2"}]


@pytest.mark.parametrize("passe", [_passe_tmdb, _passe_curee], ids=["tmdb", "curee"])
def test_un_seul_consolider_par_lancement_annonce_tout_le_lot(contenu, monkeypatch, passe):
    appels, vrai = [], registre_chaine.consolider
    monkeypatch.setattr(registre_chaine, "consolider",
                        lambda source, annonces=(): (appels.append((source, sorted(annonces))), vrai(source, annonces))[1])
    passe(contenu)
    assert appels == [(SOURCE, ["bbb1", "bbb2", "ccc2"])]
    assert sorted(_journal(), key=lambda e: e["id"]) == ATTENDU
    assert sorted(p.stem for p in (contenu / "items" / SOURCE).glob("*.json")) == ["aaa1", "aaa2"]
    cites = {json.loads(p.read_text(encoding="utf-8"))["itemId"] for p in (contenu / "mentions" / SOURCE).glob("*.json")}
    assert cites == {"aaa1", "aaa2"}


def test_les_paliers_2_et_3_ecartent_les_perdantes_deja_au_lot(contenu):
    """Elles restent sur le disque jusqu'à la fin (B2b-2) : sans l'écart, même titre et même créateur, le palier 2 ou 3
    les reprendrait, et les fusionnerait deux fois."""
    rapport = fid.executer(contenu / "items", contenu / "mentions", apply=True, palier2=True, palier3=True)
    assert (rapport["fusions"], rapport["items_supprimes"]) == (2, 3)
    assert sorted(_journal(), key=lambda e: e["id"]) == ATTENDU


@pytest.mark.parametrize("passe", [_passe_tmdb, _passe_curee], ids=["tmdb", "curee"])
def test_le_remede_ecrit_au_journal_de_l_outil_termine_un_consolider_arrete(contenu, monkeypatch, caplog, passe):
    """FU-7 : les fiches sont faites, la relance de l'outil ne voit plus les perdantes ; la commande écrite au journal
    avant la fin, lancée une fois l'arrêt réparé, note chaque fusion."""
    doc = json.loads((contenu / rf.NOM).read_text(encoding="utf-8"))
    (contenu / rf.NOM).write_text(json.dumps({**doc, "jusqua": 3}), encoding="utf-8")  # au-delà du journal : arrêt
    with caplog.at_level(logging.INFO), pytest.raises(RuntimeError, match="relancer"):
        passe(contenu)
    assert _journal() == [] and not (contenu / "items" / SOURCE / "bbb1.json").exists()
    commande = next(r.getMessage().split(" : ", 1)[1] for r in caplog.records if "fusionner_fiche.py" in r.getMessage())
    (contenu / rf.NOM).write_text(json.dumps(doc), encoding="utf-8")  # l'arrêt réparé
    args = shlex.split(commande)
    assert args[:2] == ["python", "tools/fusionner_fiche.py"]
    assert fusionner_fiche.main(args[2:]) == 0
    assert sorted(_journal(), key=lambda e: e["id"]) == ATTENDU


def test_fusionner_fiche_tient_le_verrou_de_la_chaine(contenu, capsys):
    perdante = contenu / "items" / SOURCE / "bbb2.json"
    for i, titre in (("bbb1", "Dune 2"), ("ccc2", "Heat 3")):  # T1-B11 : deux vivantes de même clé arrêteraient `consolider`
        (contenu / "items" / SOURCE / f"{i}.json").write_text(
            json.dumps({"id": i, "title": titre, "creator": "Untel", "types": ["film"]}), encoding="utf-8")
    with review_lock.acquire_pipeline_lock():
        assert fusionner_fiche.main([str(perdante), "--vers", "aaa2"]) == 1
    assert "REFUS" in capsys.readouterr().out
    assert perdante.exists() and _journal() == []
    assert fusionner_fiche.main([str(perdante), "--vers", "aaa2"]) == 0
    assert _journal() == [{"type": "fusionner", "id": "bbb2", "vers": "aaa2"}]


def test_fusionner_fiche_juge_tout_le_lot_avant_d_ecrire(contenu, capsys):
    """Avant, la première paire était fusionnée quand la seconde était refusée."""
    (contenu / "mentions" / SOURCE / "m6.json").unlink()
    bbb2, ccc2 = contenu / "items" / SOURCE / "bbb2.json", contenu / "items" / SOURCE / "ccc2.json"
    assert fusionner_fiche.main([str(bbb2), str(ccc2), "--vers", "aaa2", "--vers", "absente"]) == 1
    assert "REFUS" in capsys.readouterr().out
    assert bbb2.exists() and ccc2.exists() and _journal() == []


def test_t1_b7_un_lot_par_source_aucun_refus_apres_une_ecriture(contenu):
    """Les fiches se lisent sur toutes les sources (`rglob`, dont une fixture) : un seul lot levait `ValueError` après la
    réécriture des survivantes. Sans registre fichier : c'est la régression que voyait aussi l'ancien code."""
    (contenu / rf.NOM).unlink()
    for sub in ("items", "mentions"):
        (contenu / sub / "autre").mkdir()
    for iid in ("aaa9", "bbb9"):
        doc = {"id": iid, "title": "Alien", "creator": "Scott", "types": ["film"], "externalIds": {"tmdb": 9, "tmdbType": "movie"}}
        (contenu / "items" / "autre" / f"{iid}.json").write_text(json.dumps(doc), encoding="utf-8")
    rapport = _passe_tmdb(contenu)
    assert rapport["fusions"] == 3
    assert sorted(p.name for p in contenu.glob("items/*/*.json")) == ["aaa1.json", "aaa2.json", "aaa9.json"]


def test_t1_b8_consolider_refuse_quand_le_verrou_de_la_chaine_n_est_pas_tenu_meme_avec_force(contenu):
    import filelock
    autre = filelock.FileLock(str(review_lock._PIPELINE_LOCK_PATH))  # un autre processus tient le verrou
    with autre, review_lock.acquire_pipeline_lock(force=True):
        with pytest.raises(RuntimeError, match="verrou de la chaîne n'est pas tenu"):
            registre_chaine.consolider(SOURCE)
    assert _journal() == []


@pytest.mark.parametrize("panne", [ValueError("lot refusé"), RuntimeError("registre arrêté"), OSError("disque")])
@pytest.mark.parametrize("outil", ["tmdb", "curee"])
def test_t1_b13_un_refus_de_fusionner_est_nomme_code_1_sans_trace(contenu, monkeypatch, caplog, outil, panne):
    def refuse(_paires):
        raise panne
    monkeypatch.setattr(op, "fusionner_lots", refuse)
    monkeypatch.setattr(fdc, "GROUPES", GROUPES)
    with caplog.at_level(logging.ERROR):
        code = fid.main(["--apply"]) if outil == "tmdb" else fdc.main(["--apply"])
    assert code == 1 and f"REFUS : {panne}" in caplog.text


def test_l_ecriture_des_outils_et_du_registre_est_la_meme():
    assert fid.ecrire_doc is op.ecrire_doc and fdc.ecrire_doc is op.ecrire_doc


def test_t2_n4_fusionner_lots_juge_la_source_de_tous_les_lots_avant_la_premiere_ecriture(contenu):
    """Un lot d'une source tenue, puis un lot d'une source que le registre ne tient pas : le second était refusé après
    l'écriture du premier."""
    for sub in ("items", "mentions"):
        (contenu / sub / "etrangere").mkdir()
    for iid in ("xxx1", "xxx2"):
        doc = {"id": iid, "title": "Alien", "creator": "Scott", "types": ["film"]}
        (contenu / "items" / "etrangere" / f"{iid}.json").write_text(json.dumps(doc), encoding="utf-8")
    bbb2 = contenu / "items" / SOURCE / "bbb2.json"
    with pytest.raises(ValueError, match="rien n'est écrit"):
        op.fusionner_lots([(bbb2, "aaa2"), (contenu / "items" / "etrangere" / "xxx2.json", "xxx1")])
    assert bbb2.exists() and _journal() == []
