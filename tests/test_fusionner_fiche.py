"""La commande `tools/fusionner_fiche.py`, qu'appelle le lot 7 : elle passe par
`registre_oeuvres.fusionner_fiche` (R-ID-5, R-ID-8), refuse sans rien écrire, et
exige ses deux arguments."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import fusionner_fiche as commande

SOURCE = "s"


def _fiche(dossier: Path, identifiant: str) -> Path:
    chemin = dossier / "items" / SOURCE / f"{identifiant}.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"id": identifiant, "title": identifiant}), encoding="utf-8")
    return chemin


def _mention(dossier: Path, item_id: str) -> None:
    chemin = dossier / "mentions" / SOURCE / "m-1.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"id": "m-1", "itemId": item_id}), encoding="utf-8")


def test_fusionne_par_le_registre_redirection_puis_suppression(tmp_path: Path, capsys):
    perdante = _fiche(tmp_path, "aaaa0002")
    _fiche(tmp_path, "aaaa0001")
    _mention(tmp_path, "aaaa0001")
    assert commande.main([str(perdante), "--vers", "aaaa0001"]) == 0
    assert not perdante.exists()
    table = json.loads((tmp_path / "redirections-oeuvres.json").read_text(encoding="utf-8"))
    assert table == {f"/{SOURCE}/oeuvre/aaaa0002": f"/{SOURCE}/oeuvre/aaaa0001"}
    assert "aaaa0002 fusionnée dans aaaa0001" in capsys.readouterr().out


@pytest.mark.parametrize("cas, attendu", [
    ("citee", "R-ID-5"),
    ("absente", "aucune fusion ne l'a redirigée"),  # FU-2 ; absente et redirigée, c'est une relance (FU-3)
    ("gardee_absente", "introuvable"),
])
def test_refuse_sans_rien_ecrire(tmp_path: Path, capsys, cas: str, attendu: str):
    perdante = _fiche(tmp_path, "aaaa0002")
    if cas != "gardee_absente":
        _fiche(tmp_path, "aaaa0001")
    if cas == "citee":
        _mention(tmp_path, "aaaa0002")
    if cas == "absente":
        perdante.unlink()
    assert commande.main([str(perdante), "--vers", "aaaa0001"]) == 1
    assert attendu in capsys.readouterr().out
    assert perdante.exists() == (cas != "absente")
    assert not (tmp_path / "redirections-oeuvres.json").exists()


@pytest.mark.parametrize("args", [[], ["--vers", "a", "--vers", "b"]])
def test_une_fiche_gardee_par_perdante(tmp_path: Path, args: list[str]):
    with pytest.raises(SystemExit) as fin:
        commande.main([str(tmp_path / "x.json"), *args])
    assert fin.value.code == 2


def test_simuler_rend_refus_et_table_sans_rien_ecrire(tmp_path: Path, capsys):
    """Deux fusions : la table cumule et raccourcit la chaîne ; une perdante citée n'est pas
    un refus de la simulation (le lot repointe ses citations avant), une gardée absente en est un."""
    perdante = _fiche(tmp_path, "aaaa0002")
    autre = _fiche(tmp_path, "aaaa0003")
    _fiche(tmp_path, "aaaa0001")
    _mention(tmp_path, "aaaa0002")
    table = tmp_path / "redirections-oeuvres.json"
    table.write_text(json.dumps({f"/{SOURCE}/oeuvre/vieux": f"/{SOURCE}/oeuvre/aaaa0002"}), encoding="utf-8")
    avant = table.read_text(encoding="utf-8")
    args = [str(perdante), str(autre), str(tmp_path / "hors" / "x.json"), "--vers", "aaaa0001", "--vers", "absente", "--vers", "aaaa0001", "--simuler"]
    assert commande.main(args) == 0
    rendu = json.loads(capsys.readouterr().out)
    assert rendu["refus"][0].startswith("aaaa0003 → absente : ")
    assert rendu["refus"][0].count("aaaa0003 → absente") == 1
    assert rendu["refus"][1].endswith("x.json n'existe pas")
    assert len(rendu["refus"]) == 2
    assert rendu["tables"] == {str(table): {
        f"/{SOURCE}/oeuvre/aaaa0002": f"/{SOURCE}/oeuvre/aaaa0001",
        f"/{SOURCE}/oeuvre/aaaa0003": f"/{SOURCE}/oeuvre/absente",
        f"/{SOURCE}/oeuvre/vieux": f"/{SOURCE}/oeuvre/aaaa0001",
    }}
    assert table.read_text(encoding="utf-8") == avant
    assert perdante.exists() and autre.exists()
