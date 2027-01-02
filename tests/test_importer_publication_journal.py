"""B1c (PR-IMPORT, PRIMP-D26, 24/11/2026) : l'étape 5 de l'écrivain de la récupération lit le registre par
`registre_fichier.lire`, donc après le rejeu des lignes du journal de la V2 au-delà de `jusqua`, et le réécrit avec
`jusqua` = les lignes qu'il reflète ; les événements de la publication importée ne vont jamais au journal de la V2.
La table IM-0 à IM-10 est au journal du plan, « ## B1c ».
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import common
import importer_publication as ip
from domain import journal_identifiants
from test_importer_publication import SRC, ecrire, lire, plan
from test_importer_publication_registre import EN_SERVICE, lancer, rejouer
from test_registre_oeuvres import Depot

LE = "2026-11-24T10:00:00.000Z"
VIVANTE_B = {"etat": "vivant", "cles": [["b", ""]]}


def _registre(contenu: Path, ids: dict, jusqua: object = 0) -> Path:
    """Écrit sur une seule ligne, pour qu'une réécriture (`indent=1`) se voie en octets."""
    r = contenu / "registre-oeuvres.json"
    doc = {"schemaVersion": 1, "source": SRC, "ids": ids, **({} if jusqua is None else {"jusqua": jusqua})}
    r.write_bytes((json.dumps(doc, ensure_ascii=False) + "\n").encode("utf-8"))
    return r


def _journal(contenu: Path, *evenements: dict) -> Path:
    """Le journal de la V2, écrit par le vrai `noter`."""
    j = contenu / "journal.jsonl"
    for e in evenements:
        journal_identifiants.noter(e, le=LE, chemin=j)
    return j


def _octets(*chemins: Path) -> list[bytes | None]:
    return [c.read_bytes() if c.exists() else None for c in chemins]


# ===== IM-8 : `jusqua < J`, les lignes du journal rejouées avant la publication ===================

def test_im8_une_scission_du_journal_est_rejouee_avant_la_fusion_de_la_publication(tmp_path):
    """Le cas qui donnait un état faux : le registre lu seul voyait `a` déjà fusionnée vers `b` (ID0, « déjà fait »), puis
    la lecture suivante rejouait la scission par-dessus : `a` vivante, alors que la publication, venue après, la fusionne."""
    r = _registre(tmp_path, {"a": {"etat": "fusionne", "vers": "b", "cles": [["a", ""]]}, "b": VIVANTE_B})
    j = _journal(tmp_path, {"type": "scinder", "id": "a", "depuis": "b"})
    journal_avant = j.read_bytes()
    res = rejouer(plan(evenements=[{"rang": 0, "type": "fusionner", "id": "a", "vers": "b"}]), r)
    assert res == {"rejoues": ["fusionner a"], "dejaFaits": []}
    doc = lire(r)
    assert (doc["ids"]["a"], doc["jusqua"]) == ({"etat": "fusionne", "cles": [["a", ""]], "vers": "b"}, 1)
    assert j.read_bytes() == journal_avant  # PRIMP-D26 : rien de la publication au journal de la V2


def test_im8_jusqua_rattrape_le_journal_meme_quand_la_publication_ne_change_rien(tmp_path):
    r = _registre(tmp_path, {"a": {"etat": "vivant", "cles": [["a", ""]]}})
    j = _journal(tmp_path, {"type": "emettre", "id": "b", "cles": [["b", ""]]}, {"type": "supprimer", "id": "b"})
    res = rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "a", "cles": [["a", ""]]}]), r)
    assert res == {"rejoues": [], "dejaFaits": ["a"]}
    doc = lire(r)
    assert (doc["ids"]["b"]["etat"], doc["jusqua"]) == ("supprime", 2)
    assert len(j.read_bytes().splitlines()) == 2


# ===== IM-6, IM-7 : le registre à jour ===========================================================

def test_im6_un_registre_a_jour_que_la_publication_ne_change_pas_n_est_pas_reecrit(tmp_path):
    # La ligne 1 rejouée arrêterait (une entrée supprimée émise de nouveau) : `j = J`, elle ne l'est pas.
    r = _registre(tmp_path, {"a": {"etat": "supprime", "cles": [["a", ""]]}}, jusqua=1)
    _journal(tmp_path, {"type": "emettre", "id": "a", "cles": [["a", ""]]})
    avant = r.read_bytes()
    assert rejouer(plan(evenements=[{"rang": 0, "type": "supprimer", "id": "a"}]), r) == {"rejoues": [], "dejaFaits": ["a"]}
    assert r.read_bytes() == avant


def test_im7_un_registre_a_jour_que_la_publication_change_garde_jusqua(tmp_path):
    r = _registre(tmp_path, {"a": {"etat": "vivant", "cles": [["a", ""]]}}, jusqua=1)
    j = _journal(tmp_path, {"type": "emettre", "id": "a", "cles": [["a", ""]]})
    journal_avant = j.read_bytes()
    assert rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "c", "cles": [["c", ""]]}]), r)["rejoues"] == ["emettre c"]
    doc = lire(r)
    assert (sorted(doc["ids"]), doc["jusqua"]) == (["a", "c"], 1)  # jamais J + n : la publication ne va pas au journal
    assert j.read_bytes() == journal_avant


# ===== IM-0 à IM-5 : les refus de `lire`, en code 2 ; IM-9 : la publication contredit l'état rejoué, code 1 ======

@pytest.mark.parametrize("cas, attendu", [
    ("amorce", r"AMORCAGE\.json.*restaurer registre et journal"),
    ("sans-jusqua", "jusqua absent ou hors forme"),
    ("jusqua-trop-loin", r"jusqua 2 au-delà du journal \(lignes : 1\)"),
    ("ligne-contredite", r"journal\.jsonl, ligne 1 : fusionner a : supprimé : conflit"),
], ids=["IM-0", "IM-4c", "IM-4g", "IM-5"])
def test_im0_a_im5_un_refus_de_lire_est_un_code_2_et_rien_n_est_ecrit(tmp_path, cas, attendu):
    j = _journal(tmp_path, {"type": "fusionner", "id": "a", "vers": "b"})
    ids = {"a": {"etat": "supprime" if cas == "ligne-contredite" else "vivant", "cles": [["a", ""]]}, "b": VIVANTE_B}
    r = tmp_path / "registre-oeuvres.json"
    if cas == "amorce":
        (tmp_path / "AMORCAGE.json").write_text("{}", encoding="utf-8")
    else:
        _registre(tmp_path, ids, jusqua={"sans-jusqua": None, "jusqua-trop-loin": 2}.get(cas, 0))
    avant = _octets(r, j)
    with pytest.raises(ip.PlanIllisible, match=attendu):
        rejouer(plan(evenements=[{"rang": 0, "type": "supprimer", "id": "b"}]), r)
    assert _octets(r, j) == avant


def test_t1_b10_la_recuperation_lit_le_registre_sans_reco_registre_ids(tmp_path):
    """RF-3 garde l'émission seule : la récupération n'émet rien, son importeur lit le registre sans la variable."""
    r = _registre(tmp_path, {"a": {"etat": "vivant", "cles": [["a", ""]]}})
    res = rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "c", "cles": [["c", ""]]}]), r, environ={})
    assert res == {"rejoues": ["emettre c"], "dejaFaits": []}
    assert sorted(lire(r)["ids"]) == ["a", "c"]


def test_im1_sans_registre_un_contenu_suivi_par_git_est_le_registre_absent_d_aujourd_hui(tmp_path):
    d = Depot(tmp_path / "depot")
    d.fiche("aaaa0001", "Une œuvre")
    d.commit("une fiche")
    contenu = d.racine / "src" / "content"
    with pytest.raises(ip.PlanIllisible, match=r"registre absent \(registre-oeuvres\.json\) : PR-IMPORT l’écrit ; rien n’est rejoué"):
        ip.rejouer_identifiants(plan(evenements=[{"rang": 0, "type": "supprimer", "id": "b"}]), contenu=contenu, source=SRC,
                                journal=tmp_path / "journal.jsonl", depot=d.racine, environ=EN_SERVICE)
    assert not (contenu / "registre-oeuvres.json").exists()


def test_im9_une_publication_qui_contredit_l_etat_apres_le_rejeu_arrete_en_code_1(tmp_path):
    r = _registre(tmp_path, {"a": {"etat": "vivant", "cles": [["a", ""]]}, "b": VIVANTE_B, "c": {"etat": "vivant", "cles": [["c", ""]]}})
    j = _journal(tmp_path, {"type": "fusionner", "id": "a", "vers": "b"})
    avant = _octets(r, j)
    with pytest.raises(ip.Arret, match="fusionner a"):
        rejouer(plan(evenements=[{"rang": 0, "type": "fusionner", "id": "a", "vers": "c"}]), r)
    assert _octets(r, j) == avant


# ===== IM-10 et la ligne de commande : le journal est celui que `noter` écrit sous `--sortie-chaine` ======

def test_main_lit_le_journal_que_noter_ecrit_sous_la_sortie_de_la_chaine(tmp_path, capsys, monkeypatch):
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    sortie = tmp_path / "output"
    monkeypatch.setattr(common, "OUTPUT_DIR", sortie)
    journal_identifiants.noter({"type": "emettre", "id": "b", "cles": [["b", ""]]}, le=LE)  # le chemin par défaut
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "ailleurs")  # c'est `--sortie-chaine` qui décide
    r = _registre(tmp_path, {})
    p = ecrire(tmp_path / "42.json", plan(evenements=[{"rang": 0, "type": "emettre", "id": "c", "cles": [["c", ""]]}]))
    base = ["--etape", "identifiants", "--plan", str(p), "--contenu", str(tmp_path), "--source", SRC]
    code, s = lancer(capsys, *base, "--registre", str(r), "--sortie-chaine", str(sortie))
    assert (code, s["texte"]) == (0, "publication n° 42 : 1 événement d’identifiant rejoué, 0 déjà fait")
    doc = lire(r)
    assert (sorted(doc["ids"]), doc["jusqua"]) == (["b", "c"], 1)
    avant = r.read_bytes()
    code, s = lancer(capsys, *base, "--registre", str(r))
    assert (code, s["fait"]) == (2, False) and "--sortie-chaine" in s["texte"]
    code, s = lancer(capsys, *base, "--registre", str(tmp_path / "registre.json"), "--sortie-chaine", str(sortie))
    assert (code, s["fait"]) == (2, False) and "registre-oeuvres.json" in s["texte"]
    assert r.read_bytes() == avant
