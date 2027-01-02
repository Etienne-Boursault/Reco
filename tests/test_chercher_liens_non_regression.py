"""Sans `RECO_LIENS_REGLES`, `chercher-liens` ne change pas (O2-7, plan 2c-2, § 6.4 B).

Deux gardes :
- la sortie du scénario figé (`tests/scenario_chercher_liens.py`) égale la
  fixture écrite sur le code de cc9959f1
  (`tests/fixtures/liens/chercher_liens_main.json`), octet pour octet ;
- la chaîne, sans la variable, ne charge aucun module des règles des liens et
  n'écrit aucun journal.
"""
from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import textwrap
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from scenario_chercher_liens import jouer

RACINE = Path(__file__).resolve().parents[1]
CHEMIN_FIXTURE = RACINE / "tests/fixtures/liens/chercher_liens_main.json"
FIXTURE = json.loads(CHEMIN_FIXTURE.read_text(encoding="utf-8"))


def _textes(valeur: Any) -> Iterator[str]:
    """Chaque texte d'une valeur JSON décodée, clés comprises."""
    if isinstance(valeur, str):
        yield valeur
    elif isinstance(valeur, dict):
        for cle, v in valeur.items():
            yield cle
            yield from _textes(v)
    elif isinstance(valeur, list):
        for v in valeur:
            yield from _textes(v)


def test_le_controle_des_chemins_lit_les_valeurs_decodees(tmp_path):
    """Revue 1 de 2c-2a : sous Windows, `json.dumps` double les barres obliques inverses,
    et chercher le chemin dans le texte JSON ne le trouvait jamais."""
    sortie = {"fichiers": {"a": [str(tmp_path / "recos" / "x.json")]}}
    assert any(str(tmp_path) in t for t in _textes(sortie))


def test_o2_7_sans_la_variable_la_sortie_est_celle_de_main(tmp_path):
    assert FIXTURE["commit"].startswith("cc9959f1"), (
        "la fixture est la preuve figée de la sortie de main à cc9959f1 : elle ne se régénère pas")
    sortie = jouer(tmp_path)
    assert [t for t in _textes(sortie) if str(tmp_path) in t] == []
    assert sortie == FIXTURE["sortie"]


# --- Le générateur refuse un arbre qui n'est pas celui du commit -------------------------

def _generateur():
    spec = importlib.util.spec_from_file_location(
        "engendrer_chercher_liens_main", RACINE / "tests/fixtures/liens/engendrer_chercher_liens_main.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("etat", ["?? tools/nouveau.py\n", " M tools/common.py\n",
                                  " M tests/scenario_chercher_liens.py\n", "?? tests/scenario_chercher_liens.py\n"])
def test_le_generateur_refuse_un_arbre_qui_n_est_pas_celui_de_head(monkeypatch, capsys, tmp_path, etat):
    generateur = _generateur()
    monkeypatch.setattr(generateur, "SORTIE", tmp_path / "fixture.json")  # jamais la vraie fixture

    def git(*args):
        sortie = etat if args[0] == "status" else "cc9959f1\n"
        return subprocess.CompletedProcess(["git", *args], 0, sortie, "")

    monkeypatch.setattr(generateur, "_git", git)
    assert generateur.main() == 1
    assert "fixture non écrite" in capsys.readouterr().err
    assert not (tmp_path / "fixture.json").exists()


def test_a4_le_generateur_ne_refait_pas_la_preuve_figee_hors_de_cc9959f1(monkeypatch, capsys, tmp_path):
    """Ménage de 2c-2a (A4) : sur un arbre propre mais un autre commit, la commande de l'en-tête réécrivait la
    preuve avec `commit` = HEAD, et le test B rougissait ensuite."""
    generateur = _generateur()
    monkeypatch.setattr(generateur, "SORTIE", tmp_path / "fixture.json")  # jamais la vraie fixture
    sortie = {"status": "", "rev-parse": "85777d85\n"}
    monkeypatch.setattr(generateur, "_git", lambda *a: subprocess.CompletedProcess(["git", *a], 0, sortie[a[0]], ""))
    assert generateur.main() == 1
    assert "fixture non écrite" in capsys.readouterr().err
    assert not (tmp_path / "fixture.json").exists()


# --- La chaîne sans la variable ----------------------------------------------------------

_SCRIPT = textwrap.dedent("""
    import json, os, sys
    from pathlib import Path
    os.environ.pop("RECO_LIENS_REGLES", None)
    import common
    racine = Path(sys.argv[1])
    common.ENV_OUTILS = racine / "absent.env"
    for nom, sous in (("RECOS_DIR", "recos"), ("EPISODES_DIR", "episodes"),
                      ("SOURCES_DIR", "sources"), ("OUTPUT_DIR", "output")):
        setattr(common, nom, racine / sous)
    (racine / "recos" / "demo").mkdir(parents=True)
    (racine / "episodes" / "demo").mkdir(parents=True)
    (racine / "episodes" / "demo" / "yt-1.json").write_text(
        json.dumps({"sourceId": "demo", "guid": "yt-1", "title": "Un"}), encoding="utf-8")
    (racine / "recos" / "demo" / "0001.json").write_text(json.dumps(
        {"id": "ubm-1", "episodeGuid": "yt-1", "status": "draft", "title": "Album", "links": [
            {"label": "Deezer", "url": "https://www.deezer.com/search/album"}]}), encoding="utf-8")
    import traiter_nouveaux_episodes
    import liens_avant_relecture as lar

    def passe(source_id, ids):
        p = common.recos_dir_for(source_id) / "ubm-1.json"
        doc = json.loads(p.read_text(encoding="utf-8"))
        doc["links"].append({"label": "Deezer", "url": "https://www.deezer.com/album/1"})
        p.write_text(json.dumps(doc), encoding="utf-8")

    messages = []
    state = {"extracted": ["yt-1"]}
    lar.chercher("demo", messages.append, state, passes=[("musique", passe)])
    charges = sorted(m for m in ("liens_regles", "liens_fusion", "liens_journaux", "liens_brouillon", "liens_oeuvre")
                     if m in sys.modules)
    journaux = sorted(p.relative_to(racine).as_posix() for p in racine.rglob("liens") if p.is_dir())
    print(json.dumps({"charges": charges, "journaux": journaux, "cherches": state["liensCherches"],
                      "messages": messages}, ensure_ascii=False))
""")


def test_o2_7_la_chaine_ne_charge_aucun_module_des_regles(tmp_path):
    env = {k: v for k, v in os.environ.items() if k != "RECO_LIENS_REGLES"}
    env.update(PYTHONIOENCODING="utf-8", PYTHONPATH=str(RACINE / "tools"))
    fait = subprocess.run([sys.executable, "-c", _SCRIPT, str(tmp_path)], capture_output=True, text=True,
                          encoding="utf-8", cwd=RACINE, env=env, check=True)
    rendu = json.loads(fait.stdout.strip().splitlines()[-1])
    assert rendu["cherches"] == ["yt-1"]
    assert rendu["messages"] == ["🔗 « Un » : 1 lien(s) trouvé(s) avant la relecture."]
    assert rendu["charges"] == []
    assert rendu["journaux"] == []
    assert (tmp_path / "recos" / "demo" / "0001.json").is_file()  # le sous-processus écrit sous tmp_path
