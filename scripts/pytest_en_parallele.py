#!/usr/bin/env python3
"""La suite Python de l'avant-fusion, quatre lancements de pytest à la fois (2/1/2027).

Un seul pytest n'occupe qu'un cœur et prend 46 min sur le PC de test ; quatre y mettent 15 min, avec les
mêmes 17 523 tests et la même couverture au total. Les tests écrivent dans le dépôt (`tools/output`, `coverage.json`) :
chaque lancement a donc sa copie du commit, et aucun n'en voit un autre.

Rien ne peut manquer sans se voir : chaque fichier suivi `test_*.py` est nommé dans un groupe et un seul, et
un groupe n'est vert que si pytest sort en 0 (un fichier absent sort en 4, un groupe sans test en 5).
`coverage.json` est écrit à la racine, comme par `--cov-report=json`.

Usage, depuis un dépôt propre (c'est HEAD qui est joué) : python scripts/pytest_en_parallele.py
"""
from __future__ import annotations

import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

COPIES = 4
GROUPES = 16
#: Le dossier d'un passage, suivi du numéro de son processus. Court, comme `t0` dans `jouer` : Linux refuse une
#: socket dont le chemin passe 107 caractères (`tests/test_client_publieur_socket.py`).
PREFIXE = "reco-py-"
#: Les vraies données, hors de la suite ordinaire : `collect_ignore` de `tests/conftest.py` les saute, mais
#: pytest les jouerait si on les nommait.
HORS_SUITE = "tests/donnees-reelles/"
#: Plus d'une minute chacun (mesure du 2/1/2027), du plus long au plus court : lancés seuls, et les premiers.
#: Une liste en retard ne coûte que du temps : un fichier absent d'ici entre dans un groupe.
LONGS = tuple(f"tests/test_{nom}.py" for nom in (
    "atelier_tour_etapes", "atelier_tour_alertes", "atelier_tour_bord_clics", "atelier_tour_borne",
    "atelier_tour_voix", "atelier_tour", "atelier_passages", "atelier_tour_graphies",
    "sauvegarde_restaurer_remettre", "sauvegarde_restaurer_c1", "sauvegarde_instantane_script_fin",
    "sauvegarde_restaurer", "atelier_v1_arretee_hote",
))


def grouper(tailles: dict[str, int], nombre: int = GROUPES) -> list[list[str]]:
    """Chaque fichier de la suite dans un groupe et un seul ; les longs seuls, en tête."""
    suite = {f: t for f, t in tailles.items() if not f.startswith(HORS_SUITE)}
    longs = [[f] for f in LONGS if f in suite]
    courts: list[list[str]] = [[] for _ in range(nombre)]
    poids = [0] * nombre
    for fichier in sorted(set(suite) - set(LONGS), key=lambda f: (-suite[f], f)):
        i = poids.index(min(poids))
        courts[i].append(fichier)
        poids[i] += suite[fichier]
    return longs + [sorted(g) for g in courts if g]


def fichiers_de_test(racine: Path) -> dict[str, int]:
    """Les fichiers de test suivis par git, avec leur taille."""
    sortie = subprocess.run(["git", "ls-files", "-z", "tests"], cwd=racine, check=True,
                            capture_output=True, text=True, encoding="utf-8").stdout
    return {f: (racine / f).stat().st_size for f in sortie.split("\0")
            if Path(f).name.startswith("test_") and f.endswith(".py")}


def copier(racine: Path, copie: Path) -> None:
    """Une copie de HEAD, qui partage les objets git et `node_modules` du dépôt."""
    subprocess.run(["git", "-c", "advice.detachedHead=false", "clone", "-q", "--shared", str(racine), str(copie)],
                   check=True)
    if (racine / "node_modules").is_dir():
        (copie / "node_modules").symlink_to(racine / "node_modules", target_is_directory=True)


def jouer(groupe: list[str], copie: Path, donnees: Path) -> tuple[int, str]:
    """Un lancement de pytest sur un groupe : son code et sa sortie."""
    temporaire = copie.with_name(copie.name.replace("copie", "t"))
    temporaire.mkdir(exist_ok=True)
    fait = subprocess.run(
        [sys.executable, "-m", "pytest", *groupe, "--tb=short", "-p", "no:cacheprovider", "--cov=tools",
         "--cov=deploy/venus-v2", "--cov-branch", "--cov-report=", "--cov-fail-under=0"],
        cwd=copie, env={**os.environ, "COVERAGE_FILE": str(donnees), "TMPDIR": str(temporaire)},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
        check=False)
    return fait.returncode, fait.stdout


def jouer_tout(groupes: list[list[str]], copies: list[Path], donnees: Path) -> int:
    """Joue chaque groupe, un par copie à la fois ; rend le nombre de groupes qui ne sont pas verts."""
    file: queue.SimpleQueue[tuple[int, list[str]]] = queue.SimpleQueue()
    for numero, groupe in enumerate(groupes):
        file.put((numero, groupe))
    verts: set[int] = set()

    def ouvrier(copie: Path) -> None:
        while True:
            try:
                numero, groupe = file.get_nowait()
            except queue.Empty:  # plus rien à jouer : la fin normale d'un ouvrier
                return
            debut = time.monotonic()
            code, sortie = jouer(groupe, copie, donnees / f"couverture.{numero}")
            nom = groupe[0] if len(groupe) == 1 else f"{groupe[0]} et {len(groupe) - 1} autres"
            dernier = (sortie.strip().splitlines() or ["aucune sortie"])[-1]
            print(f"code {code}, {time.monotonic() - debut:.0f} s, {nom} : {dernier}", flush=True)
            if code == 0:
                verts.add(numero)
            else:
                print(sortie, flush=True)

    ouvriers = [threading.Thread(target=ouvrier, args=(c,)) for c in copies]
    for o in ouvriers:
        o.start()
    for o in ouvriers:
        o.join()
    # Compté sur les verts : un ouvrier mort d'une exception laisse son groupe non vert, jamais oublié.
    return len(groupes) - len(verts)


def reunir(racine: Path, copies: list[Path], donnees: Path) -> None:
    """Réunit les couvertures, ramène leurs chemins au dépôt, écrit `coverage.json` et affiche le tableau."""
    reglages = donnees / "pyproject.toml"
    chemins = ", ".join(f"'{c}'" for c in (racine, *copies))
    reglages.write_text((racine / "pyproject.toml").read_text(encoding="utf-8")
                        + f"\n[tool.coverage.paths]\ndepot = [{chemins}]\n", encoding="utf-8")
    env = {**os.environ, "COVERAGE_FILE": str(donnees / "total")}
    for commande in (["combine", "-q", *map(str, sorted(donnees.glob("couverture.*")))],
                     ["json", "-q", "--fail-under=0", "-o", str(racine / "coverage.json")],
                     ["report", "--fail-under=0"]):
        subprocess.run([sys.executable, "-m", "coverage", commande[0], f"--rcfile={reglages}", *commande[1:]],
                       cwd=racine, env=env, check=True)


def effacer_restes(memoire: Path, processus: Path = Path("/proc")) -> None:
    """Efface les copies d'un passage tué : rien ne les retire à sa mort, et elles occupent la mémoire vive."""
    for reste in memoire.glob(f"{PREFIXE}*-*"):
        numero = reste.name.removeprefix(PREFIXE).split("-")[0]
        if not (processus / numero).exists():
            print(f"Restes d'un passage tué effacés : {reste}", flush=True)
            shutil.rmtree(reste)


def main() -> int:
    racine = Path(subprocess.run(["git", "rev-parse", "--show-toplevel"], check=True, capture_output=True,
                                 text=True, encoding="utf-8").stdout.strip())
    groupes = grouper(fichiers_de_test(racine))
    # Le SSD du PC de test est usé : les copies vivent en mémoire, dans un dossier au nom tiré au sort.
    memoire = Path("/dev/shm")  # noqa: S108
    if memoire.is_dir():
        effacer_restes(memoire)
    with tempfile.TemporaryDirectory(prefix=f"{PREFIXE}{os.getpid()}-",
                                     dir=memoire if memoire.is_dir() else None) as cree:
        dossier = Path(cree).resolve()  # sous macOS, le dossier temporaire est un lien ; coverage note le vrai chemin
        copies = [dossier / f"copie{i}" for i in range(COPIES)]
        for copie in copies:
            copier(racine, copie)
        donnees = dossier / "couverture"
        donnees.mkdir()
        rouges = jouer_tout(groupes, copies, donnees)
        reunir(racine, copies, donnees)
    print(f"{len(groupes) - rouges} groupes verts sur {len(groupes)}, {sum(map(len, groupes))} fichiers de test.")
    return 1 if rouges else 0


if __name__ == "__main__":
    sys.exit(main())
