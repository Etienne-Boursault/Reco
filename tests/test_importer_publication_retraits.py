"""T1-B5 (PR-IMPORT, partie B, tour 1) : une fusion ou une suppression faite au poste et importée efface aussi la fiche de la
V2 à l'étape des identifiants, sans rien noter au journal (PRIMP-D26) ; le `consolider` suivant ne voit alors ni événement
ni arrêt. La table de l'étape est au journal du plan, « ## Corrections T1, lot L3 ».
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import common
import importer_publication as ip
import registre_chaine
from domain.registre_oeuvres import cles_de_fiche
from test_importer_publication import SRC, plan

Z, A = "aaaa0001", "aaaa0002"


@pytest.fixture
def scene(tmp_path, monkeypatch, role_pipeline) -> Path:
    contenu = tmp_path / "content"
    for sous in ("items", "mentions"):
        (contenu / sous / SRC).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", contenu)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    return contenu


def _fiche(contenu: Path, iid: str) -> dict:
    fiche = {"id": iid, "schemaVersion": 1, "title": f"titre {iid}", "types": ["film"]}
    (contenu / "items" / SRC / f"{iid}.json").write_text(json.dumps(fiche), encoding="utf-8")
    return fiche


def _registre(contenu: Path, *ids: str) -> Path:
    entrees = {i: {"etat": "vivant", "cles": [list(c) for c in cles_de_fiche(_fiche(contenu, i))]} for i in ids}
    r = contenu / "registre-oeuvres.json"
    r.write_text(json.dumps({"schemaVersion": 1, "source": SRC, "ids": entrees, "jusqua": 0}), encoding="utf-8")
    return r


def _redirection(contenu: Path) -> None:
    """La redirection Z → A que l'étape des champs a importée (C9)."""
    (contenu / "redirections-oeuvres.json").write_text(json.dumps({f"/{SRC}/oeuvre/{Z}": f"/{SRC}/oeuvre/{A}"}), encoding="utf-8")


def _etape(contenu: Path, *evenements: dict) -> dict:
    p = plan(evenements=[{"rang": n, **e} for n, e in enumerate(evenements)])
    return ip.rejouer_identifiants(p, contenu=contenu, source=SRC, journal=common.OUTPUT_DIR / "publication" / "evenements-identifiants.jsonl")


def _fiches(contenu: Path) -> list[str]:
    return sorted(p.stem for p in (contenu / "items" / SRC).glob("*.json"))


def _journal() -> Path:
    return common.OUTPUT_DIR / "publication" / "evenements-identifiants.jsonl"


def test_t1_b5_une_fusion_importee_efface_la_fiche_et_le_consolider_suivant_ne_voit_rien(scene):
    r = _registre(scene, Z, A)
    _redirection(scene)
    res = _etape(scene, {"type": "fusionner", "id": Z, "vers": A})
    assert (res["rejoues"], _fiches(scene), _journal().exists()) == (["fusionner " + Z], [A], False)  # PRIMP-D26 : rien au journal
    assert json.loads(r.read_text(encoding="utf-8"))["ids"][Z]["etat"] == "fusionne"
    assert registre_chaine.consolider(SRC) == 0 and not _journal().exists()


def test_t1_b5_une_suppression_importee_efface_la_fiche_et_le_consolider_suivant_ne_voit_rien(scene):
    r = _registre(scene, Z, A)
    res = _etape(scene, {"type": "supprimer", "id": Z})
    assert (res["rejoues"], _fiches(scene)) == (["supprimer " + Z], [A])
    assert json.loads(r.read_text(encoding="utf-8"))["ids"][Z]["etat"] == "supprime"
    assert registre_chaine.consolider(SRC) == 0 and not _journal().exists()


def test_t1_b5_la_reprise_apres_l_effacement_est_sans_effet(scene):
    _registre(scene, Z, A)
    _redirection(scene)
    _etape(scene, {"type": "fusionner", "id": Z, "vers": A})
    assert _etape(scene, {"type": "fusionner", "id": Z, "vers": A}) == {"rejoues": [], "dejaFaits": [Z]}
    assert (_fiches(scene), registre_chaine.consolider(SRC)) == ([A], 0)


def test_t1_b5_une_fiche_effacee_plus_tot_dans_le_plan_ne_gene_pas_la_fusion_suivante(scene):
    """z → a puis a → b : au moment de la seconde, a est la perdante, b existe ; au moment de la première, a existait."""
    _registre(scene, Z, A, "aaaa0003")
    (scene / "redirections-oeuvres.json").write_text(json.dumps({f"/{SRC}/oeuvre/{Z}": f"/{SRC}/oeuvre/aaaa0003", f"/{SRC}/oeuvre/{A}": f"/{SRC}/oeuvre/aaaa0003"}), encoding="utf-8")
    _etape(scene, {"type": "fusionner", "id": Z, "vers": A}, {"type": "fusionner", "id": A, "vers": "aaaa0003"})
    assert (_fiches(scene), registre_chaine.consolider(SRC)) == (["aaaa0003"], 0)


@pytest.mark.parametrize("cas", ["citee", "gardee-absente"])
def test_t1_b5_une_fiche_encore_citee_ou_sans_gardee_refuse_nommement_avant_toute_ecriture(scene, cas):
    # Une première fiche (B) se retirerait sans problème : sans jugement préalable de tout le plan, elle serait déjà effacée (F17).
    r = _registre(scene, Z, A, "aaaa0003")
    _redirection(scene)
    if cas == "citee":
        (scene / "mentions" / SRC / "m1.json").write_text(json.dumps({"id": "m1", "itemId": Z}), encoding="utf-8")
    else:
        (scene / "items" / SRC / f"{A}.json").unlink()
    avant = (r.read_bytes(), (scene / "redirections-oeuvres.json").read_bytes(), _fiches(scene), sorted((scene / "mentions" / SRC).glob("*.json")))
    with pytest.raises(ip.Arret, match=r"encore citée|gardée est introuvable"):
        _etape(scene, {"type": "supprimer", "id": "aaaa0003"}, {"type": "fusionner", "id": Z, "vers": A})
    assert (r.read_bytes(), (scene / "redirections-oeuvres.json").read_bytes(), _fiches(scene), sorted((scene / "mentions" / SRC).glob("*.json"))) == avant
