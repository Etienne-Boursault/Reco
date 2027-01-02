"""Lint statique des fichiers Docker (P3.18, ADR 0037).

Tests autonomes — ne lancent pas `docker build`. Validations :
 - Dockerfile à deux étapes Python (healthcheck, expose, entrypoint).
 - Aucune partie « site » ni donnée de podcast dans l'image (« SD-Q2 A », 1/1/2027).
 - .dockerignore exclut secrets, caches et données.
 - docker-compose.yml structure (services, healthcheck, profile pipeline).
 - entrypoint.sh routes attendues.
 - .env.example couvre les variables Phase 2.
"""

from __future__ import annotations

import os
import posixpath
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def _read(name: str) -> str:
    p = ROOT / name
    if not p.exists():
        pytest.fail(f"Fichier manquant : {name}")
    return p.read_text(encoding="utf-8")


# ---------------------------------------------------------------------------
# Dockerfile
# ---------------------------------------------------------------------------
def test_dockerfile_multistage():
    """2 étapes Python ; plus d'étape Node (« SD-Q2 A », 1/1/2027)."""
    dockerfile = _read("Dockerfile")
    bases = re.findall(r"^FROM\s+(\S+)", dockerfile, re.MULTILINE)
    assert all(base.startswith("python:") for base in bases), f"bases trouvées : {bases}"
    stages = re.findall(r"^FROM\s+\S+\s+AS\s+(\S+)", dockerfile, re.MULTILINE)
    assert stages == ["python-builder", "runtime"], f"étapes trouvées : {stages}"


def test_dockerfile_runtime_is_slim():
    """L'image runtime utilise python:3.12-slim (pas full)."""
    dockerfile = _read("Dockerfile")
    # Cherche le FROM ... AS runtime
    m = re.search(r"^FROM\s+(\S+)\s+AS\s+runtime", dockerfile, re.MULTILINE)
    assert m, "stage runtime introuvable"
    assert "slim" in m.group(1), f"runtime devrait être slim ; trouvé : {m.group(1)}"


def test_dockerfile_healthcheck_present():
    dockerfile = _read("Dockerfile")
    assert "HEALTHCHECK" in dockerfile, "HEALTHCHECK requis pour orchestration"


def test_dockerfile_expose_review_port():
    dockerfile = _read("Dockerfile")
    assert re.search(r"^EXPOSE\b.*\b8000\b", dockerfile, re.MULTILINE), \
        "EXPOSE 8000 requis (review_server)"


def test_dockerfile_entrypoint_and_cmd():
    dockerfile = _read("Dockerfile")
    assert "ENTRYPOINT" in dockerfile
    assert "CMD" in dockerfile


def test_dockerfile_no_secret_copy():
    """Aucun COPY ne doit embarquer .env / tools/.env."""
    dockerfile = _read("Dockerfile")
    for line in dockerfile.splitlines():
        stripped = line.strip()
        if stripped.startswith("COPY"):
            assert ".env" not in stripped or "example" in stripped.lower(), \
                f"COPY suspect (secret ?) : {stripped}"


def test_dockerfile_copies_venv_from_builder():
    assert "--from=python-builder" in _read("Dockerfile")


def _sources_copiees(dockerfile: str):
    """Les sources de chaque COPY ou ADD, ramenées à un chemin relatif au dépôt."""
    for ligne in dockerfile.replace("\\\n", " ").splitlines():
        mots = ligne.split()
        if mots[:1] not in (["COPY"], ["ADD"]):
            continue
        for source in [m for m in mots[1:] if not m.startswith("--")][:-1]:
            chemin = posixpath.normpath(source)
            if chemin == "/app" or chemin.startswith("/app/"):
                chemin = posixpath.relpath(chemin, "/app")
            yield chemin


def test_dockerfile_aucun_copy_ne_prend_les_donnees_ni_le_site():
    """« SD-Q2 A » (1/1/2027) : ni les fiches, ni les vignettes, ni `dist`, même
    par un dossier parent (`.`, `src`, `public`) ou un joker."""
    sources = list(_sources_copiees(_read("Dockerfile")))
    assert "tools" in sources, f"analyse des COPY en défaut : {sources}"
    for source in sources:
        assert "*" not in source, f"joker dans un COPY : {source}"
        for interdit in ("src/content", "public/vignettes", "dist"):
            assert not (
                source in (".", interdit)
                or interdit.startswith(source + "/")
                or source.startswith(interdit + "/")
            ), f"COPY {source} prend {interdit}"


def test_dockerfile_cree_le_dossier_des_fiches_pour_le_volume():
    """Le compose monte `src/content` : le dossier vide appartient à `reco`."""
    runtime = _read("Dockerfile").split("AS runtime", 1)[1].replace("\\\n", " ")
    run = next(ligne for ligne in runtime.splitlines() if ligne.startswith("RUN") and "mkdir -p" in ligne)
    assert "src/content" in run.split("mkdir -p", 1)[1].split("&&", 1)[0].split()
    assert "src/content" in run.split("chown -R reco:reco", 1)[1].split()


def test_plus_rien_du_site_statique():
    """« SD-Q2 A » (1/1/2027) : ni port, ni argument, ni serveur, ni script du site."""
    for nom in ("Dockerfile", "docker-compose.yml", "docker/entrypoint.sh"):
        contenu = _read(nom)
        for trace in ("4321", "SITE_URL", "npm ", "reco-site", "http.server", "/app/dist", "./dist"):
            assert trace not in contenu, f"{nom} porte encore « {trace.strip()} »"
    assert not (ROOT / "docker" / "build-static.sh").exists()


def test_dockerfile_le_runtime_porte_le_catalogue_des_regles_des_liens():
    """Plan 2c-2, § 6.1 (report de la revue 1 de 2c-1) : `liens_regles.py` lit ses
    JSON à l'import, dans `src/lib/catalog/` ; sans eux, la chaîne du conteneur
    ne pourrait pas charger les règles des liens."""
    lus = re.findall(r'_CATALOGUE / "([\w.-]+\.json)"', _read("tools/liens_regles.py"))
    assert lus == ["regles-liens.json", "libelles-valides.json"]
    runtime = _read("Dockerfile").split("AS runtime", 1)[1]
    copies = [ligne.split()[1:] for ligne in runtime.splitlines() if ligne.startswith("COPY ")]
    for nom in lus:
        assert any(f"src/lib/catalog/{nom}" in c[:-1] and c[-1] == "./src/lib/catalog/" for c in copies), nom


# ---------------------------------------------------------------------------
# .dockerignore
# ---------------------------------------------------------------------------
def test_dockerignore_excludes_secrets_and_caches():
    content = _read(".dockerignore")
    must_exclude = [
        ".env",
        "tools/.env",
        "node_modules",
        "dist",
        ".git",
        ".venv",
        "tools/.venv",
        "__pycache__",
    ]
    for needle in must_exclude:
        assert needle in content, f".dockerignore devrait exclure : {needle}"


def test_dockerignore_exclut_les_donnees_du_podcast():
    """« SD-Q2 A » (1/1/2027) : les images au contexte racine ne les embarquent pas."""
    lignes = _read(".dockerignore").splitlines()
    for chemin in ("src/content", "public/vignettes", "tools/data", "audit"):
        assert chemin in lignes, f".dockerignore devrait exclure : {chemin}"


def test_dockerignore_keeps_env_example():
    content = _read(".dockerignore")
    assert "!.env.example" in content, "garder .env.example (template public)"


# ---------------------------------------------------------------------------
# docker-compose.yml
# ---------------------------------------------------------------------------
def test_compose_services():
    services = _read("docker-compose.yml").split("\nservices:\n", 1)[1]
    assert re.findall(r"^  ([\w-]+):\s*$", services, re.MULTILINE) == ["reco-review", "reco-pipeline"]


def test_compose_pipeline_is_profile_opt_in():
    """reco-pipeline ne doit pas démarrer par défaut (profile)."""
    content = _read("docker-compose.yml")
    # Cherche le bloc reco-pipeline jusqu'au prochain service ou EOF
    m = re.search(r"^  reco-pipeline:\s*\n((?:  .+\n?|\s*\n)*)", content, re.MULTILINE)
    assert m, "bloc reco-pipeline introuvable"
    assert "profiles:" in m.group(1), "reco-pipeline doit avoir profiles: [pipeline]"


def test_compose_review_has_healthcheck():
    content = _read("docker-compose.yml")
    m = re.search(r"^  reco-review:\s*\n((?:  .+\n?|\s*\n)*?)(?=^  \S|\Z)",
                  content, re.MULTILINE)
    assert m, "bloc reco-review introuvable"
    assert "healthcheck:" in m.group(1)


def test_compose_ports_mapping():
    content = _read("docker-compose.yml")
    assert '"8000:8000"' in content, "port review_server 8000 doit être mappé"


def test_compose_volumes_persist_caches():
    """`tools/data` n'est plus dans l'image (.dockerignore) : les deux services le montent."""
    content = _read("docker-compose.yml")
    for volume in (
        "./tools/output:/app/tools/output",
        "./src/content:/app/src/content",
        "./tools/data:/app/tools/data:ro",
    ):
        assert content.count(f"- {volume}\n") == 2, volume


# ---------------------------------------------------------------------------
# entrypoint.sh
# ---------------------------------------------------------------------------
def test_entrypoint_routes():
    content = _read("docker/entrypoint.sh")
    for route in ("review)", "pipeline)", "shell"):
        assert route in content, f"route entrypoint manquante : {route}"


@pytest.mark.skipif(shutil.which("sh") is None, reason="sh indisponible")
@pytest.mark.parametrize("route", ["serve", "build"])
def test_entrypoint_refuse_les_routes_du_site(route, tmp_path):
    """Une commande du site, restée dans un script, finit en erreur dite (« SD-Q2 A »)."""
    # Un faux `python` : si la route servait encore des fichiers, elle rendrait 0.
    faux = tmp_path / "python"
    faux.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    r = subprocess.run(
        [shutil.which("sh"), str(ROOT / "docker" / "entrypoint.sh"), route],
        env={**os.environ, "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}"},
        capture_output=True,
        timeout=30,
        check=False,
    )
    assert r.returncode == 2, (r.returncode, r.stdout, r.stderr)
    assert "ne sert plus le site" in r.stderr.decode("utf-8")


@pytest.mark.skipif(shutil.which("sh") is None, reason="sh indisponible")
@pytest.mark.parametrize(
    ("args", "source", "attendu"),
    [
        (["review"], None, None),
        (["review"], "", None),
        (["pipeline"], None, None),
        (["review"], "mon-podcast", "--source mon-podcast"),
        (["pipeline"], "mon-podcast", "--source mon-podcast"),
        (["pipeline", "autre"], None, "--source autre"),
    ],
)
def test_entrypoint_exige_la_source(args, source, attendu, tmp_path):
    """Sans source nommée, l'image ouvrait celle d'un podcast que le dépôt ne porte plus : galerie vide."""
    faux = tmp_path / "python"
    faux.write_text('#!/bin/sh\necho "python $*"\n', encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    env = {**os.environ, "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}"}
    env.pop("RECO_SOURCE", None)
    if source is not None:
        env["RECO_SOURCE"] = source
    r = subprocess.run(
        [shutil.which("sh"), str(ROOT / "docker" / "entrypoint.sh"), *args],
        env=env, capture_output=True, timeout=30, check=False,
    )
    sortie = r.stdout.decode("utf-8")
    if attendu is None:
        assert r.returncode != 0
        assert "RECO_SOURCE" in r.stderr.decode("utf-8")
        assert "python" not in sortie
    else:
        assert r.returncode == 0, r.stderr
        assert attendu in sortie


def test_compose_et_modele_n_imposent_aucune_source():
    """Le compose refuse de démarrer sans RECO_SOURCE, et le modèle la laisse à remplir."""
    compose = _read("docker-compose.yml")
    assert len(re.findall(r"\$\{RECO_SOURCE:\?[^}]+\}", compose)) == 3
    assert compose.count("${RECO_SOURCE") == 3
    assert re.search(r"^RECO_SOURCE=$", _read(".env.example"), re.MULTILINE)


def test_entrypoint_uses_review_launcher():
    """Le route 'review' doit passer par le launcher qui patche bind 0.0.0.0."""
    content = _read("docker/entrypoint.sh")
    assert "review_launcher.py" in content, \
        "review doit passer par docker/review_launcher.py (bind 0.0.0.0)"


def test_entrypoint_has_shebang_and_strict():
    content = _read("docker/entrypoint.sh")
    assert content.startswith("#!/usr/bin/env sh"), "shebang sh requis"
    assert "set -eu" in content, "set -eu requis (strict mode)"


# ---------------------------------------------------------------------------
# review_launcher.py
# ---------------------------------------------------------------------------
def test_review_launcher_patches_httpserver():
    content = _read("docker/review_launcher.py")
    assert "HTTPServer.__init__" in content
    assert "0.0.0.0" in content  # noqa: S104 — on VÉRIFIE la valeur, on ne binde pas
    # Import doit venir APRES le patch.
    patch_idx = content.find("HTTPServer.__init__ = ")
    import_idx = content.find("import review_server")
    assert patch_idx > 0 and import_idx > 0 and patch_idx < import_idx, \
        "le monkeypatch HTTPServer doit précéder `import review_server`"


# ---------------------------------------------------------------------------
# .env.example
# ---------------------------------------------------------------------------
def test_env_example_covers_phase2_vars():
    content = _read(".env.example")
    required = [
        "SITE_URL",
        "RECO_SOURCE",
        "REPORTS_SECRET",
        "REPORTS_IP_SALT",
        "TMDB_API_KEY",
        "SPOTIFY_CLIENT_ID",
        "SPOTIFY_CLIENT_SECRET",
    ]
    for var in required:
        assert re.search(rf"^{var}=", content, re.MULTILINE), \
            f"variable manquante dans .env.example : {var}"


def test_env_example_has_no_real_secrets():
    """Les valeurs après `=` doivent être vides ou des placeholders évidents."""
    content = _read(".env.example")
    for line in content.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            continue
        key, _, value = line.partition("=")
        # Tolère uniquement vide ou URL/valeur de doc explicite.
        if value and not value.startswith("http://localhost"):
            pytest.fail(f"valeur suspecte dans .env.example : {line}")


# ---------------------------------------------------------------------------
# Makefile
# ---------------------------------------------------------------------------
def test_makefile_targets():
    content = _read("Makefile")
    for target in ("build:", "up:", "down:", "pipeline:", "shell:"):
        assert target in content, f"cible Makefile manquante : {target}"
