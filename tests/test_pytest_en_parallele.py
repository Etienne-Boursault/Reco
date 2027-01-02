"""La suite Python en quatre lancements (`scripts/pytest_en_parallele.py`) : aucun test ne manque, aucun rouge ne
passe pour vert, et la couverture réunie est celle de tous les lancements."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

RACINE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RACINE / "scripts"))

import pytest_en_parallele as pp

MODULE = "def signe(n):\n    if n < 0:\n        return 'moins'\n    return 'plus'\n"
NEGATIF = "from m import signe\n\ndef test_moins():\n    assert signe(-1) == 'moins'\n"
POSITIF = "from m import signe\n\ndef test_plus():\n    assert signe(1) == '{attendu}'\n"


def depot(dossier: Path, attendu: str = "plus") -> Path:
    """Un petit dépôt : un module, deux fichiers de test qui en couvrent chacun une branche."""
    fichiers = {"tools/m.py": MODULE, "deploy/venus-v2/vide.py": "", "tests/test_a.py": NEGATIF,
                "tests/test_b.py": POSITIF.format(attendu=attendu),
                "pyproject.toml": "[tool.pytest.ini_options]\npythonpath = ['tools']\n"
                                  "[tool.coverage.run]\nrelative_files = false\n"}
    for nom, texte in fichiers.items():
        (dossier / nom).parent.mkdir(parents=True, exist_ok=True)
        (dossier / nom).write_text(texte, encoding="utf-8", newline="\n")
    git = ["git", "-c", "user.name=essai", "-c", "user.email=essai@exemple.invalid"]
    for commande in (["init", "-q"], ["add", "."], ["commit", "-q", "-m", "essai"]):
        subprocess.run([*git, *commande], cwd=dossier, check=True)
    return dossier


def lancer(dossier: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(RACINE / "scripts" / "pytest_en_parallele.py")], cwd=dossier,
                          env={**os.environ, "PYTHONIOENCODING": "utf-8"}, capture_output=True, text=True,
                          encoding="utf-8", timeout=120, check=False)


def test_tout_vert_rend_0_et_reunit_la_couverture_des_deux_lancements(tmp_path):
    fait = lancer(depot(tmp_path))

    assert fait.returncode == 0, fait.stdout + fait.stderr
    assert "2 groupes verts sur 2, 2 fichiers de test." in fait.stdout
    rapport = json.loads((tmp_path / "coverage.json").read_text(encoding="utf-8"))
    module = {nom.replace("\\", "/"): f for nom, f in rapport["files"].items()}["tools/m.py"]
    # Chaque test ne couvre qu'une branche sur deux : 2 sur 2 prouve la réunion.
    assert (module["summary"]["covered_branches"], module["summary"]["missing_lines"]) == (2, 0)


def test_un_test_rouge_rend_1_et_montre_son_echec(tmp_path):
    fait = lancer(depot(tmp_path, attendu="autre"))

    assert fait.returncode == 1, fait.stdout + fait.stderr
    assert "1 groupes verts sur 2" in fait.stdout
    assert "FAILED tests/test_b.py::test_plus" in fait.stdout


def test_chaque_fichier_de_la_suite_est_dans_un_groupe_et_un_seul():
    suivis = subprocess.run(["git", "ls-files", "tests"], cwd=RACINE, check=True, capture_output=True,
                            text=True, encoding="utf-8").stdout.splitlines()
    attendus = [f for f in suivis if f.endswith(".py") and "/test_" in f and "donnees-reelles" not in f]

    groupes = pp.grouper(pp.fichiers_de_test(RACINE))

    assert len(attendus) > 500
    assert sorted(f for g in groupes for f in g) == sorted(attendus)


def test_les_longs_partent_seuls_et_les_premiers_et_les_vraies_donnees_restent_dehors():
    long = "tests/test_atelier_tour_etapes.py"

    groupes = pp.grouper({"tests/test_a.py": 9, "tests/test_b.py": 5, "tests/test_c.py": 4, long: 1,
                          "tests/donnees-reelles/test_d.py": 3}, nombre=2)

    assert groupes == [[long], ["tests/test_a.py"], ["tests/test_b.py", "tests/test_c.py"]]


def test_les_restes_d_un_passage_tue_s_effacent_pas_ceux_d_un_passage_en_cours(tmp_path):
    processus, memoire = tmp_path / "proc", tmp_path / "shm"
    (processus / "12").mkdir(parents=True)
    for nom in ("reco-pytest-12-abc", "reco-pytest-13-def/copie0", "pytest-cible-13"):
        (memoire / nom).mkdir(parents=True)

    pp.effacer_restes(memoire, processus)

    assert sorted(d.name for d in memoire.iterdir()) == ["pytest-cible-13", "reco-pytest-12-abc"]


@pytest.mark.skipif(sys.platform == "win32", reason="un lien symbolique demande des droits sous Windows")
def test_un_dossier_temporaire_derriere_un_lien_ne_perd_pas_la_couverture(tmp_path, monkeypatch):
    """Le cas de macOS, où `/var` est un lien : coverage note le vrai chemin, pas celui du lien."""
    (tmp_path / "vrai").mkdir()
    (tmp_path / "lien").symlink_to(tmp_path / "vrai", target_is_directory=True)
    racine = depot(tmp_path / "depot")
    monkeypatch.chdir(racine)
    dossier_temporaire = pp.tempfile.TemporaryDirectory
    monkeypatch.setattr(pp.tempfile, "TemporaryDirectory",
                        lambda prefix, dir: dossier_temporaire(prefix=prefix, dir=tmp_path / "lien"))

    assert pp.main() == 0
    assert "tools/m.py" in json.loads((racine / "coverage.json").read_text(encoding="utf-8"))["files"]


@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")
def test_un_lancement_qui_leve_ou_sort_sans_test_ne_compte_pas_comme_vert(monkeypatch, tmp_path):
    def jouer(groupe, copie, donnees):
        if groupe == ["leve"]:
            raise OSError("pytest introuvable")
        return (5, "no tests ran") if groupe == ["vide"] else (0, "1 passed")

    monkeypatch.setattr(pp, "jouer", jouer)

    # Une seule copie : son ouvrier meurt sur « leve », et « jamais » n'est pas joué du tout.
    assert pp.jouer_tout([["vert"], ["vide"], ["leve"], ["jamais"]], [tmp_path], tmp_path) == 3
