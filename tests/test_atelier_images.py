"""CMP-9 et CMP-11 : les images de la V2, `deploy/venus-v2/Dockerfile.chaine`, `Dockerfile.node` et `Dockerfile.voix`, et l'image de la base
(PR-ATELIER, plan du 25/11/2026, tranche B1b ; ATELIER-D9).

Un test statique : il lit les Dockerfile comme du texte, sans lancer Docker (aucune image n'est construite ni tirée).
Ce qu'il ne dit pas : que la construction réussit, que l'empreinte de Node existe chez l'éditeur (elle se passe à la
construction, `--build-arg NODE_EMPREINTE=…`, et n'est écrite nulle part dans le dépôt : B1b n'a rien téléchargé pour la
lire), que le binaire de Node tourne sur la Debian de l'image de la V1 (H16, vérifié à I1).
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

RACINE = Path(__file__).resolve().parents[1]
DEPLOY = RACINE / "deploy/venus-v2"
CHAINE = DEPLOY / "Dockerfile.chaine"
VOIX = DEPLOY / "Dockerfile.voix"
NODE = DEPLOY / "Dockerfile.node"
COMPOSE = DEPLOY / "compose.yml"
BDD_TEST = RACINE / "scripts/bdd-test.sh"
DOCKERIGNORE = RACINE / ".dockerignore"

# Une seule valeur de Node, lue aux deux Dockerfile : le tag écrit, l'empreinte passée par `ARG` (sans valeur par défaut :
# une construction sans elle échoue sur « node:…@ » au lieu de tirer un Node non épinglé), ou écrite en toutes lettres.
REF_NODE = re.compile(r"node:24\.11\.1-slim@(sha256:[0-9a-f]{64}|\$\{NODE_EMPREINTE\})")


def instructions(chemin: Path) -> list[tuple[str, str]]:
    """Les instructions du fichier : commentaires retirés, lignes continuées par `\\` réunies."""
    sortie: list[tuple[str, str]] = []
    courante = ""
    for ligne in chemin.read_text(encoding="utf-8").splitlines():
        s = ligne.strip()
        if s.startswith("#") or (not s and not courante):
            continue
        if s.endswith("\\"):
            courante += s[:-1] + " "
            continue
        mot, _, reste = (courante + s).strip().partition(" ")
        sortie.append((mot.upper(), reste.strip()))
        courante = ""
    return sortie


def lire(chemin: Path) -> tuple[list[str], dict[str, dict[str, Any]]]:
    """(les `ARG` d'avant le premier `FROM`, les étages par nom : leur image de départ et leurs instructions)."""
    globaux: list[str] = []
    etages: dict[str, dict[str, Any]] = {}
    courant: dict[str, Any] | None = None
    for mot, reste in instructions(chemin):
        if mot == "FROM":
            ref, _, nom = reste.partition(" AS ")
            courant = {"depart": ref.strip(), "instr": []}
            etages[nom.strip()] = courant
        elif courant is None:
            assert mot == "ARG", (mot, reste)
            globaux.append(reste)
        else:
            courant["instr"].append((mot, reste))
    return globaux, etages


def lignes(etage: dict[str, Any], mot: str) -> list[str]:
    return [reste for m, reste in etage["instr"] if m == mot]


@pytest.fixture(scope="module")
def chaine() -> tuple[list[str], dict[str, dict[str, Any]]]:
    return lire(CHAINE)


@pytest.fixture(scope="module")
def voix() -> tuple[list[str], dict[str, dict[str, Any]]]:
    return lire(VOIX)


@pytest.fixture(scope="module")
def node() -> tuple[list[str], dict[str, dict[str, Any]]]:
    return lire(NODE)


def test_cmp9_la_base_a_l_image_et_l_empreinte_de_bdd_test() -> None:
    script = BDD_TEST.read_text(encoding="utf-8")
    empreinte = re.search(r"^EMPREINTE=(sha256:[0-9a-f]{64})$", script, re.MULTILINE)
    image = re.search(r'^IMAGE="(mariadb:[0-9.]+)@\$EMPREINTE"$', script, re.MULTILINE)
    assert empreinte and image  # lues dans le script, jamais recopiées ici (F2)
    base = yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))["services"]["base"]
    assert base["image"] == f"{image.group(1)}@{empreinte.group(1)}"


def test_cmp11_l_etage_chaine_part_de_l_image_de_la_v1_copie_tout_l_arbre_et_verifie_pip(
        chaine: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    globaux, etages = chaine
    assert "BASE" in globaux  # sans valeur par défaut : une construction sans base échoue
    assert etages["chaine"]["depart"] == "${BASE}"
    copies = [c.split() for c in lignes(etages["chaine"], "COPY")]
    # tout l'arbre, pas `tools/` seul : le code lit `src/lib/catalog/` (liens_regles.py) et `entree.sh` vit sous `deploy/`
    assert copies == [[".", "/app"]]
    assert (RACINE / "src/lib/catalog").is_dir() and (DEPLOY / "entree.sh").is_file()
    run = "\n".join(lignes(etages["chaine"], "RUN"))
    assert "pip install -r /app/tools/requirements.txt" in run
    assert "pip check" in run
    # sans /ecoute, la socket de l'écoute ne peut pas être créée (volume nommé) ; sans /v1 au nom de 1000, git refuse le
    # clone de la V1 monté dessus (« dubious ownership », amorçage en production, 26/11/2026)
    assert "mkdir /ecoute /v1 && chown 1000:1000 /ecoute /v1" in run
    assert lignes(etages["chaine"], "USER") == ["root", "1000:1000"]
    assert lignes(etages["chaine"], "WORKDIR") == ["/app/tools"]


def test_cmp11_bandeaux_l_etage_chaine_installe_tesseract_en_root_avant_le_code_et_publieur_en_herite(
        chaine: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    # PR-BANDEAUX, B3b : sans `tesseract-ocr-fra`, la lecture des bandeaux échoue sur « fra » ; sans `rm -rf /var/lib/apt/lists`,
    # l'image grossit de l'index ; en `USER 1000`, `apt-get` est refusé.
    _, etages = chaine
    instr = etages["chaine"]["instr"]
    apt = next(i for i, (m, r) in enumerate(instr) if m == "RUN" and "apt-get install" in r)
    reste = instr[apt][1]
    assert "--no-install-recommends" in reste and "rm -rf /var/lib/apt/lists/*" in reste
    assert {"tesseract-ocr", "tesseract-ocr-fra", "tesseract-ocr-eng"} <= set(reste.split())
    assert [m for m, _ in instr[:apt]] == ["USER"] and instr[0][1] == "root"
    assert ("COPY", ". /app") in instr[apt:]  # avant la copie du code : la couche survit aux commits
    assert not any(m == "RUN" and "apt-get" in r for m, r in etages["publieur"]["instr"])  # il hérite, il n'installe pas


def test_cmp11_obscura_l_archive_epinglee_est_verifiee_avant_d_etre_ouverte_et_installee_avant_le_code(
        chaine: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    # PR 6b, T4 (26/12/2026) : le navigateur des pages Qobuz. Sans `sha256sum -c`, l'image prendrait pour bon tout ce que
    # GitHub sert à cette adresse ; sans la somme en dur, la vérification ne vérifierait rien ; après `COPY . /app`, la
    # couche serait refaite à chaque commit ; sans `RECO_OBSCURA`, le code ne trouve pas le binaire hors du PATH.
    _, etages = chaine
    instr = etages["chaine"]["instr"]
    pose = next(i for i, (m, r) in enumerate(instr) if m == "RUN" and "obscura" in r)
    run = instr[pose][1]
    assert "https://github.com/h4ckf0r0day/obscura/releases/download/v0.2.6/obscura-x86_64-linux.tar.gz" in run
    assert "eed986e478c5ec5439f531f2d7fb6b0e36a356f1df7a6c44a8e8fd4f2486bd76" in run
    assert "sha256sum -c" in run
    assert run.index("sha256sum -c") < run.index("tar ")  # on vérifie l'archive avant de l'ouvrir
    assert re.search(r"test -x /opt/obscura/obscura(\s|$)", run) and "test -x /opt/obscura/obscura-worker" in run
    assert "--stealth" not in run and "stealth" not in run  # jamais la variante qui se déguise
    assert ("COPY", ". /app") in instr[pose:]  # avant la copie du code
    assert instr.index(("USER", "root")) < pose  # en root : `/opt` n'est pas au nom de 1000
    assert ("ENV", "RECO_OBSCURA=/opt/obscura/obscura") in instr


def test_cmp11_le_contexte_de_construction_garde_ce_que_l_image_copie() -> None:
    ignores = {x.strip().strip("/") for x in DOCKERIGNORE.read_text(encoding="utf-8").splitlines()}
    exige = ("deploy", "src", "src/lib", "src/lib/catalog", "tools", "scripts", "package.json", "package-lock.json", "server.mjs")
    assert [p for p in exige if p in ignores] == []


def test_cmp11_l_etage_publieur_part_de_chaine_et_y_copie_node_et_ses_dependances(
        chaine: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    _, etages = chaine
    assert etages["publieur"]["depart"] == "chaine"  # le même Python, le même `tools/` ; pas une image `node:` sans Python
    noeud = next(n for n, e in etages.items() if REF_NODE.fullmatch(e["depart"]))
    assert noeud not in ("chaine", "publieur")
    assert [c.split() for c in lignes(etages["publieur"], "COPY")] == [
        [f"--from={noeud}", "/usr/local/bin/node", "/usr/local/bin/node"],
        [f"--from={noeud}", "/app/node_modules", "/app/node_modules"],
    ]
    run = "\n".join(lignes(etages[noeud], "RUN"))
    assert "npm ci --omit=dev" in run  # PR07v-D5 : sans les dépendances de développement
    assert lignes(etages[noeud], "COPY") == ["package.json package-lock.json ./"]
    assert (RACINE / "package-lock.json").is_file()


def test_cmp11_le_dockerfile_node_a_construction_service_et_essais(
        node: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    _, etages = node
    assert {"construction", "service", "essais"} <= set(etages)
    assert "npm run build" in "\n".join(lignes(etages["construction"], "RUN"))
    service = etages["service"]
    assert "npm ci --omit=dev" in "\n".join(lignes(service, "RUN"))
    assert "--from=construction /app/dist ./dist" in lignes(service, "COPY")
    # le `site` du compose n'a pas de `command` : c'est le `CMD` de l'image qui lance le serveur
    assert lignes(service, "CMD") == ['["node", "./server.mjs"]']
    assert (RACINE / "server.mjs").is_file()
    assert lignes(service, "USER") == ["1000:1000"]
    essais = "\n".join(lignes(etages["essais"], "RUN"))
    assert "npm ci --no-audit" in essais and "--omit" not in essais  # avec les dépendances de développement


def test_cmp11_t1_5_la_construction_refuse_de_construire_sans_site_url(
        node: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    # `astro.config.mjs` ne l'exige que sous NODE_ENV=production ou CI=true, que cet étage ne pose pas : sans ce refus,
    # un `SITE_URL` vide donnerait des liens absolus sur `https://reco.example`, sans erreur.
    _, etages = node
    assert [r for r in lignes(etages["construction"], "RUN") if "npm run build" in r] == ['test -n "$SITE_URL" && npm run build']


def test_cmp11_node_a_une_seule_valeur_lue_aux_deux_dockerfile(
        chaine: tuple[list[str], dict[str, dict[str, Any]]], node: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    refs = []
    for globaux, etages in (chaine, node):
        departs = [e["depart"] for e in etages.values() if e["depart"].startswith("node:")]
        assert departs, "un Dockerfile sans image Node"
        for d in departs:
            assert REF_NODE.fullmatch(d), d  # le tag et l'empreinte, jamais `node:24-slim` seul
        refs += departs
        if any("NODE_EMPREINTE" in d for d in departs):
            assert "NODE_EMPREINTE" in globaux  # déclarée sans valeur : `=…` est une empreinte écrite à la main, ailleurs
    assert len(set(refs)) == 1, refs


def test_le_site_ecrit_sa_version_apres_le_build_et_refuse_une_version_mal_formee(node: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    # 31/12/2026 : `buildIdDe` (`routes.mjs`) lit `dist/client/version.txt`, que seul le déploiement de l'hébergeur écrivait ; sur venus le
    # buildId restait vide. L'argument vient après le build : une nouvelle version ne refait pas le build d'un code inchangé.
    instr = node[1]["construction"]["instr"]
    build = instr.index(("RUN", 'test -n "$SITE_URL" && npm run build'))
    assert instr[build + 1:] == [
        ("ARG", "VERSION"),
        ("RUN", "printf '%s\\n' \"$VERSION\" | grep -Ex '[0-9a-f]{12}' > dist/client/version.txt")]


def test_voix_l_image_part_d_un_python_3_12_epingle_par_une_empreinte_donnee_a_la_construction(
        voix: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    # PR-VOIX, tranche B (plan § 3) : torch 2.5.1 n'a pas de paquet pour le Python 3.14 de la V1. L'empreinte est un `ARG` sans
    # valeur : une construction sans elle échoue au lieu de tirer un Python non épinglé, et rien n'est écrit dans le dépôt.
    globaux, etages = voix
    assert globaux == ["PYTHON_VOIX_EMPREINTE"]
    assert list(etages) == ["voix"]
    assert etages["voix"]["depart"] == "python:3.12-slim@${PYTHON_VOIX_EMPREINTE}"


def test_voix_chaque_dockerfile_ne_lit_que_ses_propres_arguments_de_construction(
        chaine: tuple[list[str], dict[str, dict[str, Any]]], voix: tuple[list[str], dict[str, dict[str, Any]]],
        node: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    # Revue de PR-VOIX, constat 2 : BuildKit développe le `FROM` de chaque étage, même d'un étage que la cible n'utilise pas.
    # Un étage `voix` dans `Dockerfile.chaine` faisait échouer `chaine` et `publieur` sans `PYTHON_VOIX_EMPREINTE` (`FROM
    # python:3.12-slim@`), et `voix` sans `BASE` (`FROM` vide) : aucun `FROM` ne lit l'argument d'un autre Dockerfile.
    departs_chaine = [e["depart"] for e in chaine[1].values()]
    assert not [d for d in departs_chaine if "VOIX" in d or d.startswith("python:")] and "voix" not in chaine[1]
    assert "PYTHON_VOIX_EMPREINTE" not in chaine[0]
    assert not [d for d in (e["depart"] for e in voix[1].values()) if "BASE" in d or "NODE_EMPREINTE" in d]
    assert "BASE" not in voix[0] and "NODE_EMPREINTE" not in voix[0]
    assert not [d for d in (e["depart"] for e in node[1].values()) if "VOIX" in d or "BASE" in d]


def test_voix_les_dependances_s_installent_avant_la_copie_du_code_et_les_env_sont_ceux_de_la_chaine(
        voix: tuple[list[str], dict[str, dict[str, Any]]]) -> None:
    # PR-VOIX, remarque 4 du journal : `COPY . /app` d'abord refairait les 2 Go de torch à chaque commit.
    _, etages = voix
    instr = etages["voix"]["instr"]
    pip = next(i for i, (m, r) in enumerate(instr) if m == "RUN" and "pip install" in r)
    copie = next(i for i, (m, r) in enumerate(instr) if (m, r) == ("COPY", ". /app"))
    assert pip < copie
    assert [r for m, r in instr[:pip] if m == "COPY"] == ["tools/requirements.txt tools/requirements-voix.txt /tmp/req/"]
    assert "-r /tmp/req/requirements.txt -r /tmp/req/requirements-voix.txt" in instr[pip][1]
    assert "--extra-index-url https://download.pytorch.org/whl/cpu" in instr[pip][1]  # torch sans CUDA ; hors du fichier, que pip-audit lit
    assert "pip check" in instr[pip][1]
    env = dict(p.split("=", 1) for ligne in lignes(etages["voix"], "ENV") for p in ligne.split())
    assert env == {"PYTHONPATH": "/app:/app/tools", "HOME": "/cache", "XDG_CACHE_HOME": "/cache", "HF_HOME": "/cache/huggingface"}
    assert lignes(etages["voix"], "USER") == ["1000:1000"] and lignes(etages["voix"], "WORKDIR") == ["/app/tools"]


def test_voix_requirements_voix_epingle_chaque_version_et_ne_porte_pas_l_index_de_torch() -> None:
    lignes_req = [ligne.split("#")[0].strip() for ligne in (RACINE / "tools/requirements-voix.txt").read_text(encoding="utf-8").splitlines()]
    assert [x for x in lignes_req if x] == ["torch==2.5.1", "torchaudio==2.5.1", "speechbrain==1.0.3", "scikit-learn==1.10.0"]


def test_voix_l_audit_des_dependances_lit_aussi_requirements_voix() -> None:
    flux = yaml.safe_load((RACINE / ".github/workflows/security.yml").read_text(encoding="utf-8"))
    assert "tools/requirements-voix.txt" in flux[True]["pull_request"]["paths"]  # `on:` se lit `True` en YAML 1.1
    etapes = flux["jobs"]["pip-audit"]["steps"]
    assert "pip-audit -r tools/requirements-voix.txt --strict" in [e.get("run") for e in etapes]
    assert next(e for e in etapes if "setup-python" in e.get("uses", ""))["with"]["cache-dependency-path"].split() == [
        "tools/requirements.txt", "tools/requirements-voix.txt"]
