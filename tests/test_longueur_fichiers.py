"""Aucun fichier de code du dépôt ne dépasse 500 lignes (famille F9).

POURQUOI CE FICHIER EXISTE (registre C-1, `capitalisation-constats.md`, F9, M4 du 15/11)
-----------------------------------------------------------------------------------------
La consigne des 500 lignes du `CLAUDE.md` a été rappelée à la main sept fois
en revue ou en plan (occurrences a à g du registre) : ruff n'a pas de règle de
longueur de fichier (`PLC0302` n'existe pas dans ruff 0.16.0). Ce test la rend
automatique.

- Un fichier nouveau, ou un fichier ancien redescendu sous la barre, ne passe
  pas 500 lignes.
- Les fichiers déjà au-dessus le 15/11 sont figés dans `PLAFONDS` avec leur
  taille de ce jour : ils ne peuvent que baisser. Quand l'un d'eux baisse, son
  plafond se baisse dans la même PR (le test le demande) ; quand il repasse
  sous 500 lignes ou disparaît, sa ligne s'efface.
- Le périmètre est le dépôt tel que Git le voit (revue de M4) : les fichiers
  suivis et les fichiers nouveaux, sans ceux qu'écarte `.gitignore`
  (`git ls-files --cached --others --exclude-standard`). Hors d'un dépôt Git
  (ou sans `git`), le repli lit le disque, sans les dossiers produits
  (`DOSSIERS_IGNORES`, `CHEMINS_IGNORES`).
- Seul le code compte (`est_code`) : les extensions de `EXTENSIONS`, les
  fichiers de `NOMS` et les scripts sans extension qui commencent par `#!`.
  Les données (`*.json`, images, polices, textes) et la documentation
  (`*.md`) ne comptent pas ; les générateurs `.py` de `tests/fixtures/`, si.
- Les lignes se comptent en octets (`bytes.splitlines`), comme `wc -l` à la
  dernière ligne près, pour ne dépendre ni de l'encodage ni des fins de ligne.
"""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

RACINE = Path(__file__).resolve().parents[1]
SEUIL = 500
EXTENSIONS = frozenset({".py", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".astro", ".sh", ".css", ".ps1", ".html",
                        ".yml", ".yaml", ".toml"})
NOMS = frozenset({"Dockerfile", "Makefile", "Caddyfile"})
DOSSIERS_IGNORES = frozenset({".git", "__pycache__", "node_modules", ".pytest_cache", "dist", "coverage"})
CHEMINS_IGNORES = frozenset({"tools/.venv", "tools/output"})

#: Les fichiers au-dessus de 500 lignes le 15/11 (M4), et leur taille ce jour-là.
PLAFONDS: dict[str, int] = {
    "src/components/ReportForm.astro": 519,
    "src/components/SearchPalette.astro": 610,
    "src/components/SourceCatalog.astro": 869,
    "tests/cache/test_builder.py": 613,
    "tests/catalog/normaliser.test.ts": 545,
    "tests/dataset_fixes/test_corriger_attributions_erronees.py": 533,
    "tests/dataset_fixes/test_fix_duplicate_links.py": 507,
    "tests/dataset_fixes/test_fix_reco_anomalies.py": 509,
    "tests/episode/test_page_episode_cov.test.ts": 516,
    "tests/reports/test_reports_branches_cov.test.ts": 614,
    "tests/test_enrich_tmdb_main.py": 505,
    "tests/test_eval_local_llm.py": 525,
    "tests/test_extract_recos.py": 1111,
    "tests/test_fetch_episodes.py": 559,
    "tests/test_fusion_items_doublons.py": 666,
    "tests/test_match_audit_cli_runner.py": 510,
    "tests/test_migration_reco_parser.py": 974,
    "tests/test_migration_service.py": 743,
    "tests/test_migrations_runner.py": 608,
    "tests/test_poll_rss.py": 702,
    "tests/test_reco_dedup.py": 1403,
    "tests/test_refresh_enrichment.py": 1189,
    "tests/test_review_doubts.py": 743,
    "tests/test_review_edit.py": 871,
    "tests/test_review_guests.py": 841,
    "tests/test_review_routes_edge.py": 501,
    "tests/test_review_server.py": 4123,
    "tests/test_transcribe.py": 636,
    "tests/test_traiter_nouveaux_episodes.py": 1085,
    "tests/utils/test_schemas_cov.test.ts": 904,
    "tests/work/test_page_oeuvre_cov.test.ts": 718,
    "tools/cache/builder.py": 624,
    "tools/corrections_reco_anomalies.py": 1365,
    "tools/domain/registre_oeuvres.py": 620,
    "tools/enrich_creators.py": 1057,
    "tools/extract_recos.py": 1023,
    "tools/fusion_items_doublons.py": 601,
    "tools/fusionner_doublons_cures.py": 568,
    "tools/match_audit/cli_runner.py": 530,
    "tools/poll_rss.py": 531,
    "tools/reco_dedup_merge.py": 517,
    "tools/refresh_enrichment.py": 619,
    "tools/repository/migration/reco_parser.py": 508,
    "tools/review_client_keyboard.js": 622,
    "tools/review_doubts.py": 561,
    "tools/traiter_nouveaux_episodes.py": 705,
}


def lignes(chemin: Path) -> int:
    return len(chemin.read_bytes().splitlines())


def fichiers_vus_par_git(racine: Path) -> list[str] | None:
    """Les fichiers suivis et nouveaux, sans les ignorés ; `None` hors d'un dépôt Git ou sans `git`."""
    try:
        fait = subprocess.run(["git", "-C", str(racine), "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                              capture_output=True, check=False)
    except OSError:
        return None
    if fait.returncode != 0:
        return None
    return [x for x in fait.stdout.decode("utf-8", "surrogateescape").split("\0") if x]


def fichiers_du_disque(racine: Path) -> list[str]:
    """Le repli hors de Git : tout le dossier, sans les dossiers produits."""
    out = []
    for chemin in racine.rglob("*"):
        rel = chemin.relative_to(racine)
        if (not DOSSIERS_IGNORES.intersection(rel.parts)
                and not any(rel.as_posix().startswith(p + "/") for p in CHEMINS_IGNORES)):
            out.append(rel.as_posix())
    return out


def est_code(chemin: Path) -> bool:
    if chemin.suffix in EXTENSIONS or chemin.name in NOMS:
        return True
    if chemin.suffix != "":
        return False
    with chemin.open("rb") as f:
        return f.read(2) == b"#!"


def fichiers_de_code(racine: Path) -> dict[str, int]:
    """Chaque fichier de code du dépôt, par chemin relatif en `/`, et son nombre de lignes."""
    rels = fichiers_vus_par_git(racine)
    out: dict[str, int] = {}
    for rel in sorted(fichiers_du_disque(racine) if rels is None else rels):
        chemin = racine / rel
        if chemin.is_file() and est_code(chemin):  # un fichier suivi peut avoir été effacé du disque
            out[rel] = lignes(chemin)
    return out


def ecarts(tailles: dict[str, int], plafonds: dict[str, int], seuil: int = SEUIL) -> list[str]:
    """Ce qui manque à la règle, une ligne par fichier, avec la correction attendue."""
    out = []
    for rel, n in sorted(tailles.items()):
        plafond = plafonds.get(rel)
        if plafond is None and n > seuil:
            out.append(f"{rel} : {n} lignes, au-delà de {seuil} (sortir un module ou découper les tests)")
        elif plafond is not None and n > plafond:
            out.append(f"{rel} : {n} lignes, au-delà de son plafond figé de {plafond} (il ne peut que baisser)")
        elif plafond is not None and n <= seuil:
            out.append(f"{rel} : {n} lignes, repassé sous {seuil} : retirer sa ligne de PLAFONDS")
        elif plafond is not None and n < plafond:
            out.append(f"{rel} : {n} lignes, a baissé : ramener son plafond de {plafond} à {n}")
    out += [f"{rel} : n'existe plus, retirer sa ligne de PLAFONDS" for rel in sorted(set(plafonds) - set(tailles))]
    return out


def test_f9_aucun_fichier_de_code_ne_depasse_500_lignes_ni_son_plafond():
    assert ecarts(fichiers_de_code(RACINE), PLAFONDS) == []


def test_f9_la_regle_refuse_chaque_ecart():
    """Les quatre refus et le cas permis, sur des tailles inventées (la règle elle-même, sans le dépôt)."""
    plafonds = {"vieux.py": 600, "fondu.py": 600, "baisse.py": 600, "parti.py": 600}
    tailles = {"neuf.py": 501, "permis.py": 500, "vieux.py": 601, "fondu.py": 500, "baisse.py": 599}
    assert [e.split(" : ")[0] for e in ecarts(tailles, plafonds)] == [
        "baisse.py", "fondu.py", "neuf.py", "vieux.py", "parti.py"]


def ecrire(racine: Path, noms: list[str], contenu: bytes = b"x\n" * (SEUIL + 1)) -> None:
    for nom in noms:
        (racine / nom).parent.mkdir(parents=True, exist_ok=True)
        (racine / nom).write_bytes(contenu)


def test_f9_hors_git_tout_le_depot_compte_sauf_les_donnees(tmp_path):
    """Repli hors d'un dépôt Git : tout le dossier, code de la racine, de `deploy/`, `.github/` et générateurs de
    fixtures compris ; les données (`*.json`, `*.md`, images) et les dossiers produits non."""
    ecrire(tmp_path, ["Dockerfile", "server.mjs", "deploy/venus/compose.yml", ".github/workflows/ci.yml",
                      "tools/carrousel/page.html", "tests/fixtures/liens/engendrer.py", "src/page.astro",
                      "tests/fixtures/liens/cas.json", "docs/note.md", "public/logo.svg", "node_modules/x/index.js",
                      "tools/__pycache__/x.py", "tools/.venv/lib/x.py", "bin/sans_shebang"])
    ecrire(tmp_path, ["bin/reco"], b"#!/usr/bin/env node\n" * (SEUIL + 1))
    assert sorted(fichiers_de_code(tmp_path)) == [
        ".github/workflows/ci.yml", "Dockerfile", "bin/reco", "deploy/venus/compose.yml", "server.mjs",
        "src/page.astro", "tests/fixtures/liens/engendrer.py", "tools/carrousel/page.html"]


@pytest.mark.skipif(shutil.which("git") is None, reason="git absent : le repli sur le disque est testé à part")
def test_f9_dans_git_un_fichier_ignore_ne_compte_pas(tmp_path):
    """Les fichiers suivis et les fichiers nouveaux comptent ; un fichier que `.gitignore` écarte, non (revue de M4)."""
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    ecrire(tmp_path, [".gitignore"], b"scripts/brouillon.py\n")
    ecrire(tmp_path, ["tools/suivi.py", "scripts/neuf.py", "scripts/brouillon.py"])
    subprocess.run(["git", "-C", str(tmp_path), "add", "tools/suivi.py"], check=True)
    assert sorted(fichiers_de_code(tmp_path)) == ["scripts/neuf.py", "tools/suivi.py"]
