"""GAR-1 à GAR-10 : la garde d'écriture de la V2, `tools/garde_ecriture.py` (PR-ATELIER, plan du 25/11/2026, T-GARDE).

Les dossiers gardés (`common.CONTENT_DIR`, `common.OUTPUT_DIR`, `vignettes_episodes.DOSSIER`) et les verrous de
`review_lock` sont placés sous `tmp_path`. La preuve du tour est injectée (GAR-5), ou réelle : GAR-2b, GAR-6 et GAR-9
demandent Linux (`atelier_linux`), un vrai `flock`, et pour GAR-9 `node` ; ils prennent les verrous par `entree.sh`
quand c'est possible, pour que les chemins de L1 et L3 soient ceux de l'entrée (F2).
"""
from __future__ import annotations

import contextlib
import json
import logging
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

import common
import garde_ecriture as ge
import importer_publication as ip
import review_lock
import vignettes_episodes
from atelier_linux import exiger_linux
from test_atelier_entree import ENTREE, L1, L2, L3, libre, tenu
from test_importer_publication import SRC, construire_corpus, ecrire, imp, octets, plan

RACINE = Path(__file__).resolve().parents[1]
ECRIVAIN = RACINE / "src" / "publieur" / "ecrivainPython.ts"
SOUS_VERROU = RACINE / "scripts" / "publieur-sous-verrou.ts"
REMEDE = "lancer l'outil par outil-v2.sh, qui le fait tourner dans un tour de la chaîne"
G4 = "G4 : RECO_TOUR_VERROU=1 sans les verrous hérités d'entree.sh"
G5 = "G5 : ni la relecture, ni un tour de la chaîne"
# Le Python que lancent GAR-6 et GAR-9 : la garde à la prise du verrou de la chaîne, et ce qu'elle décide.
JUGER = ("import sys; sys.path[:0] = [sys.argv[1]]; import garde_ecriture as g\n"
         "try:\n    g.exiger(None); print('passe')\nexcept g.EcritureRefusee as e:\n    print('refus', e)")


@pytest.fixture(autouse=True)
def isole(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """La garde éteinte, aucun rôle, les dossiers gardés et les verrous de la chaîne sous `tmp_path`."""
    for nom in ("RECO_GARDE_ECRITURE", "RECO_TOUR_VERROU", "RECO_ENTREE_VERROUS"):
        monkeypatch.delenv(nom, raising=False)
    for module, nom, sous in ((common, "CONTENT_DIR", "content"), (common, "OUTPUT_DIR", "output"),
                              (vignettes_episodes, "DOSSIER", "vignettes")):
        (tmp_path / sous).mkdir()
        monkeypatch.setattr(module, nom, tmp_path / sous)
    monkeypatch.setattr(review_lock, "_ROLES_TENUS", set())
    monkeypatch.setattr(review_lock, "_LOCK_DIR", tmp_path / "verrous-chaine")
    for nom, fichier in (("_SERVER_LOCK_PATH", ".review_server.lock"), ("_PIPELINE_LOCK_PATH", ".review_pipeline.lock"),
                         ("_SERVER_PID_PATH", ".review_server.pid"), ("_PIPELINE_PID_PATH", ".review_pipeline.pid")):
        monkeypatch.setattr(review_lock, nom, tmp_path / "verrous-chaine" / fichier)
    ge._tour_prouve.cache_clear()
    yield tmp_path
    ge._tour_prouve.cache_clear()


def active(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")


def fichiers(dossier: Path) -> list[str]:
    return sorted(p.relative_to(dossier).as_posix() for p in dossier.rglob("*"))


# ===== GAR-1 : sans la variable, rien ne change (G0, les deux copies de la règle : `common` et la garde) =====

@pytest.mark.parametrize("valeur", [None, "0", "", "oui", " 1"])
def test_gar1_sans_la_garde_l_ecriture_et_la_prise_du_verrou_passent(isole, monkeypatch, valeur):
    if valeur is not None:
        monkeypatch.setenv("RECO_GARDE_ECRITURE", valeur)
    common.atomic_write_text(isole / "content" / "recos" / "a.json", "{}\n")
    assert common.write_json_if_changed(isole / "output" / "b.json", {"b": 1})
    with review_lock.acquire_pipeline_lock():
        assert review_lock.role_tenu() == "pipeline"
    assert fichiers(isole / "content") == ["recos", "recos/a.json"] and fichiers(isole / "output") == ["b.json"]


@pytest.mark.parametrize("valeur", [None, "0"])
def test_gar1_sous_python_moins_m_common_ecrit_sans_charger_la_garde(tmp_path, valeur):
    # `python -m tools.…` ne met pas `tools/` dans le chemin : `common` n'y trouverait pas la garde, d'où sa copie de G0
    # (mutations M1a et M1c, vues vertes par le seul GAR-1 le 25/11, l'import réussissant sous pytest).
    env = {k: x for k, x in os.environ.items() if k not in ("RECO_GARDE_ECRITURE", "PYTHONPATH")}
    if valeur is not None:
        env["RECO_GARDE_ECRITURE"] = valeur
    cible = tmp_path / "a.txt"
    # Revue 2 : depuis T1-3, la garde se charge sans erreur sous `-m` ; seul son absence de `sys.modules` dit que G0
    # (la copie de `common`) l'a laissée de côté (M1a et M1c, vues vertes le 25/11 sans cette dernière ligne).
    code = ("import sys, pathlib, tools.common as c; c.atomic_write_text(pathlib.Path(sys.argv[1]), 'x'); "
            "print(any(n.endswith('garde_ecriture') for n in sys.modules))")
    r = subprocess.run([sys.executable, "-B", "-c", code, str(cible)], cwd=RACINE, env=env, capture_output=True,
                       text=True, timeout=60, check=False)
    assert r.returncode == 0, r.stderr
    assert cible.read_text(encoding="utf-8") == "x"
    assert r.stdout.strip().splitlines()[-1] == "False"


def test_gar1_sous_python_moins_m_la_garde_active_se_charge_et_juge(tmp_path):
    # Revue 1, T1-3 : sous `RECO_GARDE_ECRITURE=1`, `common` importait `garde_ecriture` en nu, introuvable quand `tools/`
    # n'est pas dans le chemin (`ModuleNotFoundError`, même pour un chemin hors des dossiers gardés).
    env = {k: x for k, x in os.environ.items() if k not in ("RECO_TOUR_VERROU", "PYTHONPATH")} | {"RECO_GARDE_ECRITURE": "1"}
    code = ("import sys, pathlib, tools.common as c\n"
            "try:\n    c.atomic_write_text(pathlib.Path(sys.argv[1]), 'x'); print('passe')\n"
            "except Exception as e:\n    print(type(e).__name__)")

    def lancer(cible: Path) -> str:
        r = subprocess.run([sys.executable, "-B", "-c", code, str(cible)], cwd=RACINE, env=env, capture_output=True,
                           text=True, timeout=60, check=False)
        assert r.returncode == 0, r.stderr
        return r.stdout.strip().splitlines()[-1]

    assert lancer(tmp_path / "a.txt") == "passe" and (tmp_path / "a.txt").read_text(encoding="utf-8") == "x"
    gardee = RACINE / "src" / "content" / "zz-garde-t1-3" / "a.txt"
    assert not gardee.parent.exists(), "dossier d'essai resté d'un passage précédent"
    try:
        assert lancer(gardee) == "EcritureRefusee" and not gardee.parent.exists()
    finally:  # revue 2 : une garde qui laisserait passer n'écrit pas durablement dans l'arbre réel
        shutil.rmtree(gardee.parent, ignore_errors=True)


# ===== GAR-2 : seuls les dossiers gardés sont jugés (G1), celui des vignettes compris =====

def test_gar2_hors_des_dossiers_gardes_l_ecriture_passe(isole, monkeypatch):
    active(monkeypatch)
    common.atomic_write_text(isole / "ailleurs" / "x.txt", "x")
    assert (isole / "ailleurs" / "x.txt").read_text(encoding="utf-8") == "x"


@pytest.mark.parametrize("dossier", ["content", "output", "vignettes"])
def test_gar2_sous_chaque_dossier_garde_l_ecriture_est_jugee(isole, monkeypatch, dossier):
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee):
        common.atomic_write_text(isole / dossier / "un" / "x.json", "x")
    assert fichiers(isole / dossier) == []


def test_gar2b_un_lien_qui_mene_dans_un_dossier_garde_est_juge_par_son_chemin_reel(isole, monkeypatch):
    exiger_linux()
    (isole / "lien").symlink_to(isole / "content", target_is_directory=True)
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee, match=r"« content/x\.json »"):
        common.atomic_write_text(isole / "lien" / "x.json", "x")
    assert fichiers(isole / "content") == []


# ===== GAR-2c : `output/bord` s'écrit sans preuve du tour, rien d'autre (G1b ; BV-4a, T7, constat R-2 du 8/12/2026) =====

def test_gar2c_sous_output_bord_l_ecriture_passe_sans_preuve_ni_role(isole, monkeypatch):
    active(monkeypatch)
    common.atomic_write_text(isole / "output" / "bord" / "envoi.json", "{}")
    assert common.write_json_if_changed(isole / "output" / "bord" / "sous" / "distant.json", {"a": 1})
    assert fichiers(isole / "output") == ["bord", "bord/envoi.json", "bord/sous", "bord/sous/distant.json"]


@pytest.mark.parametrize("chemin", ["bord-x/a.json", "bordx", "bord/../autre/a.json", "pipeline/a.json", "a.json"])
def test_gar2c_un_chemin_voisin_ou_qui_sort_de_output_bord_reste_juge(isole, monkeypatch, chemin):
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee, match=G5):
        common.atomic_write_text(isole / "output" / chemin, "x")
    assert fichiers(isole / "output") == []


def test_gar2c_la_prise_du_verrou_de_la_chaine_reste_refusee_pour_le_bord(isole, monkeypatch):
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee, match=G5):
        ge.exiger(None)


def test_gar2c_un_lien_de_output_bord_qui_sort_est_juge_par_son_chemin_reel(isole, monkeypatch):
    exiger_linux()
    (isole / "output" / "bord").mkdir()
    (isole / "output" / "bord" / "lien").symlink_to(isole / "content", target_is_directory=True)
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee, match=r"« content/x\.json »"):
        common.atomic_write_text(isole / "output" / "bord" / "lien" / "x.json", "x")
    assert fichiers(isole / "content") == []


# ===== GAR-3 : sans rôle ni variable, refus avant tout fichier (G5, F17) =====

def test_gar3_sans_role_ni_tour_refus_et_aucun_fichier_ni_dossier_ni_temporaire(isole, monkeypatch):
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee, match=G5):
        common.atomic_write_text(isole / "content" / "recos" / "a.json", "{}\n")
    assert fichiers(isole / "content") == []


# ===== GAR-4 : seul le rôle `server` est exempté (G2) ; `pipeline` et `force` sans preuve sont refusés (G5) =====

def test_gar4_la_relecture_qui_tient_son_verrou_ecrit(isole, monkeypatch):
    active(monkeypatch)
    with review_lock.acquire_server_lock():
        common.atomic_write_text(isole / "content" / "a.json", "a")
    assert (isole / "content" / "a.json").read_text(encoding="utf-8") == "a"


@pytest.mark.parametrize("role", ["pipeline", "force"])
def test_gar4_un_role_de_la_chaine_sans_preuve_est_refuse(isole, monkeypatch, role):
    active(monkeypatch)
    review_lock._ROLES_TENUS.add(role)
    with pytest.raises(ge.EcritureRefusee, match=G5):
        common.atomic_write_text(isole / "content" / "a.json", "a")
    assert fichiers(isole / "content") == []


@pytest.mark.parametrize("force", [True, False])
def test_gar4b_la_prise_du_verrou_sans_preuve_refuse_avant_de_le_prendre(isole, monkeypatch, force):
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee) as refus, review_lock.acquire_pipeline_lock(force=force):
        pass
    assert isinstance(refus.value, review_lock.LockBusy)
    assert not (isole / "verrous-chaine").exists() and review_lock.role_tenu() is None


# ===== GAR-5 : la preuve du tour, injectée : G4 sans elle, G3 avec, vérifiée une seule fois =====

def test_gar5_la_variable_du_tour_sans_la_preuve_est_refusee(isole, monkeypatch):
    active(monkeypatch)
    monkeypatch.setenv("RECO_TOUR_VERROU", "1")
    monkeypatch.setattr(ge, "preuve_du_tour", lambda: False)
    with pytest.raises(ge.EcritureRefusee, match=G4):
        common.atomic_write_text(isole / "content" / "a.json", "a")
    with pytest.raises(ge.EcritureRefusee, match=G4), review_lock.acquire_pipeline_lock():
        pass
    assert fichiers(isole / "content") == []


def test_gar5_la_preuve_tient_trois_ecritures_et_la_prise_passent_pour_une_verification(isole, monkeypatch):
    active(monkeypatch)
    monkeypatch.setenv("RECO_TOUR_VERROU", "1")
    appels: list[int] = []
    monkeypatch.setattr(ge, "preuve_du_tour", lambda: appels.append(1) or True)
    with review_lock.acquire_pipeline_lock():
        for nom in ("a", "b", "c"):
            common.atomic_write_text(isole / "content" / f"{nom}.json", nom)
    assert fichiers(isole / "content") == ["a.json", "b.json", "c.json"] and appels == [1]


def test_gar5_la_preuve_reelle_hors_d_entree_sh_ne_tient_pas_et_le_journal_dit_pourquoi(isole, monkeypatch, caplog):
    active(monkeypatch)
    monkeypatch.setenv("RECO_TOUR_VERROU", "1")
    monkeypatch.setenv("RECO_ENTREE_VERROUS", str(isole / "sans-verrous"))
    with caplog.at_level(logging.WARNING, logger="reco"), pytest.raises(ge.EcritureRefusee, match=G4):
        common.atomic_write_text(isole / "content" / "a.json", "a")
    assert "la preuve du tour ne tient pas" in caplog.text


# ===== GAR-6 : la preuve réelle, sous Linux =====

@pytest.fixture
def verrous(isole: Path) -> Path:
    """Les trois verrous d'`entree.sh` sous `isole`, libres, et un fichier autre."""
    exiger_linux("sh", "flock")
    for nom in (L1, L2, L3, "autre.lock"):
        (isole / nom).parent.mkdir(exist_ok=True)
        (isole / nom).touch()
    return isole


def juger(verrous: Path, *commande: str) -> str:
    env = {k: x for k, x in os.environ.items() if k != "RECO_TOUR_VERROU"}
    env |= {"RECO_GARDE_ECRITURE": "1", "RECO_ENTREE_VERROUS": str(verrous)}
    r = subprocess.run(list(commande), env=env, capture_output=True, text=True, timeout=60, check=False)
    assert r.returncode == 0, r.stdout + r.stderr
    # Le journal de la garde (`[WARNING]`, `[ERROR]`) précède le verdict : le verdict est la dernière ligne.
    lignes = r.stdout.strip().splitlines()
    assert lignes, r.stderr
    return lignes[-1]


def a_la_main(verrous: Path, sept: str) -> list[str]:
    """Un `sh` qui ouvre `sept` sur le descripteur 7 et L1 sur le 9, prend le 9, pose la variable et lance le juge."""
    script = ('exec 7>>"$1"; exec 9<"$2"; flock -n 9 || exit 9; export RECO_TOUR_VERROU=1; '
              'exec "$3" -c "$4" "$5"')
    return ["sh", "-c", script, "sh", str(verrous / sept), str(verrous / L1), sys.executable, JUGER,
            str(RACINE / "tools")]


def test_gar6_heritee_d_entree_sh_la_preuve_tient(verrous):
    with tenu(verrous / L2):
        assert juger(verrous, "sh", str(ENTREE), sys.executable, "-c", JUGER, str(RACINE / "tools")) == "passe"


def test_gar6_l3_tenu_par_un_autre_processus_non_herite_est_refuse(verrous):
    assert juger(verrous, *a_la_main(verrous, L3)) == "passe"  # le témoin : la même coquille, L3 libre, passe
    with tenu(verrous / L3):
        assert juger(verrous, *a_la_main(verrous, L3)).startswith(f"refus garde d'écriture : refus ({G4})")


def test_gar6_le_descripteur_7_ouvert_sur_un_autre_fichier_est_refuse(verrous):
    assert juger(verrous, *a_la_main(verrous, "autre.lock")).startswith(f"refus garde d'écriture : refus ({G4})")


PREUVE_PUIS_L3 = ("import sys, fcntl; sys.path[:0] = [sys.argv[1]]; import garde_ecriture as g\n"
                  "print(g.preuve_du_tour())\n"
                  "with open(sys.argv[2], 'rb') as f:\n"
                  "    try:\n        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB); print('L3 libre')\n"
                  "    except BlockingIOError:\n        print('L3 gardé')")


def preuve_puis_l3(verrous: Path, neuf: str, tenir_sept: bool = False) -> list[str]:
    """Un `sh` ouvre L3 sur le 7 (libre, ou tenu par lui si `tenir_sept`) et `neuf` sur le 9 ; le Python rend la preuve,
    puis dit si L3 est resté pris."""
    script = 'exec 7>>"$1"; ' + ("flock -n 7; " if tenir_sept else "") + 'exec 9<"$2"; exec "$3" -c "$4" "$5" "$1"'
    env = {k: x for k, x in os.environ.items() if k != "RECO_TOUR_VERROU"} | {"RECO_ENTREE_VERROUS": str(verrous)}
    r = subprocess.run(["sh", "-c", script, "sh", str(verrous / L3), str(verrous / neuf), sys.executable, PREUVE_PUIS_L3,
                        str(RACINE / "tools")], env=env, capture_output=True, text=True, timeout=60, check=False)
    assert r.returncode == 0, r.stdout + r.stderr
    return r.stdout.strip().splitlines()[-2:]


def test_gar6_une_preuve_refusee_ne_garde_pas_l3_sur_un_9_d_un_autre_fichier(verrous):
    # Revue 1, T1-12 : `flock` sur 7 se prenait avant de juger le 9 ; le refus laissait L3 au processus refusé.
    assert preuve_puis_l3(verrous, "autre.lock") == ["False", "L3 libre"]


def test_gar6_une_preuve_refusee_rend_le_l3_qu_elle_a_pris_quand_le_flock_du_9_echoue(verrous):
    with tenu(verrous / L1):  # le 9 ouvert sur le bon fichier, mais pris par un autre : le `flock` du 9 échoue
        assert preuve_puis_l3(verrous, L1) == ["False", "L3 libre"]


def test_gar6_une_preuve_refusee_ne_rend_pas_le_l3_qu_elle_a_herite(verrous):
    with tenu(verrous / L1):  # L3 déjà tenu par la coquille (le cas d'`entree.sh`) : la preuve ne le lui retire pas
        assert preuve_puis_l3(verrous, L1, tenir_sept=True) == ["False", "L3 gardé"]


# ===== GAR-7 : `write_json_if_changed` passe aussi par la garde =====

def test_gar7_write_json_if_changed_est_refuse_sans_rien_ecrire(isole, monkeypatch):
    active(monkeypatch)
    with pytest.raises(ge.EcritureRefusee, match=G5):
        common.write_json_if_changed(isole / "content" / "a.json", {"a": 1})
    assert fichiers(isole / "content") == []


# ===== GAR-8 : le message, écrit en dur : le chemin relatif ou la prise du verrou, la ligne, le remède =====

def test_gar8_le_message_de_refus_et_son_journal(isole, monkeypatch, caplog):
    active(monkeypatch)
    attendu = f"garde d'écriture : refus ({G5}) pour « content/recos/un/a.json » ; {REMEDE}"
    with caplog.at_level(logging.ERROR, logger="reco"), pytest.raises(ge.EcritureRefusee) as refus:
        common.atomic_write_text(isole / "content" / "recos" / "un" / "a.json", "CONTENU-QUI-NE-SORT-PAS")
    assert str(refus.value) == attendu and attendu in caplog.messages and "CONTENU" not in caplog.text
    monkeypatch.setenv("RECO_TOUR_VERROU", "1")
    monkeypatch.setattr(ge, "preuve_du_tour", lambda: False)
    with pytest.raises(ge.EcritureRefusee) as refus, review_lock.acquire_pipeline_lock():
        pass
    assert str(refus.value) == f"garde d'écriture : refus ({G4}) pour « prise du verrou de la chaîne » ; {REMEDE}"


# ===== GAR-9 : la preuve traverse la chaîne du publieur (H15), sous Linux =====

def test_gar9_la_preuve_traverse_node_et_le_lanceur_de_l_ecrivain(verrous):
    # T1-1 : `ecrivainPython.ts` importe `astro/zod` ; sans `node_modules/astro` (pytest passe avant `npm ci`), saut ou échec.
    exiger_linux("sh", "flock", "node", dossiers=(RACINE / "node_modules" / "astro",))
    # T1-9 (consigne C-1 du CLAUDE.md) : le `node` est celui que ce test a trouvé, en chemin absolu, pas celui que `sh` trouverait.
    node = shutil.which("node")
    assert node is not None
    lanceur = ("import { pathToFileURL } from 'node:url';\n"
               "const [ecrivain, python, juger, tools] = process.argv.slice(1);\n"
               "const { lancerPython } = await import(pathToFileURL(ecrivain).href);\n"
               "const p = lancerPython(python, ['-c', juger, tools], { cwd: tools, env: process.env });\n"
               "process.stdout.write(p.stdout + p.stderr); process.exit(p.status ?? 9);")
    with tenu(verrous / L2):
        sortie = juger(verrous, "sh", str(ENTREE), node, "--input-type=module", "-e", lanceur, str(ECRIVAIN),
                       sys.executable, JUGER, str(RACINE / "tools"))
    assert sortie == "passe"


def test_gar9b_la_preuve_traverse_publieur_sous_verrou_et_son_flock(verrous, tmp_path, monkeypatch):
    # C2a, T1-4 : `publieur-sous-verrou.ts` lance son fils par `spawnSync` : sans les descripteurs 7 et 9 passés, le Python
    # sous `flock` rend « refus ». La chaîne : entree.sh, Node, flock, env, python3 (la réconciliation, `--python`).
    exiger_linux("sh", "flock", "node", "python3", dossiers=(RACINE / "node_modules" / "astro",))
    node = shutil.which("node")
    assert node is not None
    publication = tmp_path / "publication"
    publication.mkdir()
    monkeypatch.setenv("RECO_PUBLICATION_DOSSIER", str(publication))
    juge = tmp_path / "juger.py"
    juge.write_text(JUGER, encoding="utf-8")
    with tenu(verrous / L2):
        sortie = juger(verrous, "sh", str(ENTREE), node, str(SOUS_VERROU), "--python", str(juge), str(RACINE / "tools"))
    assert sortie == "passe"


# ===== GAR-10: l'écrivain du publieur, hors d'un tour, rend 4 sans rien écrire ni prendre de verrou =====

def test_gar10_l_ecrivain_du_publieur_sans_preuve_rend_4_sans_rien_ecrire(isole, monkeypatch, capsys):
    contenu = construire_corpus(isole, monkeypatch)
    p = ecrire(isole / "imports" / "42.json", plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"})))
    avant = octets(isole)
    prises: list[str] = []
    monkeypatch.setattr(review_lock, "_try_acquire", lambda path, *, role: prises.append(role))
    active(monkeypatch)
    code = ip.main(["--etape", "champs", "--plan", str(p), "--contenu", str(contenu), "--source", SRC,
                    "--sortie-chaine", str(isole / "output")])
    r = json.loads(capsys.readouterr().out)
    assert (code, r["fait"]) == (4, False) and G5 in r["texte"] and "prise du verrou de la chaîne" in r["texte"]
    assert octets(isole) == avant and prises == []


# ===== GAR-11 : la preuve jouée dans ce processus même (25/11, avant la fusion de la partie A) =====
# Les GAR-6 et GAR-9 la jouent dans un sous-processus, que la mesure de couverture ne suit pas : `preuve_du_tour`
# restait à 70 % sous Linux. Ici, L3 et L1 sont ouverts sur 7 et 9 dans pytest, puis 7 et 9 rendus tels qu'ils étaient.

@contextlib.contextmanager
def sur_7_et_9(sept: Path, neuf: Path):
    import fcntl  # voir `tenu`
    loin = lambda fd: fcntl.fcntl(fd, fcntl.F_DUPFD, 50)  # au-dessus de 9, pour ne jamais en recouvrir un
    sauves: dict[int, int | None] = {}
    for fd in (7, 9):
        try:
            sauves[fd] = loin(fd)
        except OSError:
            sauves[fd] = None
    ouverts = [os.open(sept, os.O_WRONLY | os.O_APPEND), os.open(neuf, os.O_RDONLY)]
    deplaces = [loin(fd) for fd in ouverts]
    for fd in ouverts:
        os.close(fd)
    try:
        os.dup2(deplaces[0], 7)
        os.dup2(deplaces[1], 9)
        yield
    finally:
        for fd in deplaces:
            os.close(fd)
        for fd, sauve in sauves.items():
            if sauve is None:
                with contextlib.suppress(OSError):
                    os.close(fd)
            else:
                os.dup2(sauve, fd)
                os.close(sauve)


def test_gar11_deux_verrous_libres_sont_pris_et_gardes_par_la_preuve(verrous, monkeypatch):
    monkeypatch.setenv("RECO_ENTREE_VERROUS", str(verrous))
    with sur_7_et_9(verrous / L3, verrous / L1):
        assert ge.preuve_du_tour() is True
        assert (libre(verrous / L3), libre(verrous / L1)) == (False, False)  # pris, et gardés jusqu'à la fin du processus
    assert (libre(verrous / L3), libre(verrous / L1)) == (True, True)


def test_gar11_des_verrous_herites_deja_tenus_passent_et_restent_tenus(verrous, monkeypatch):
    import fcntl  # voir `tenu`
    monkeypatch.setenv("RECO_ENTREE_VERROUS", str(verrous))
    with sur_7_et_9(verrous / L3, verrous / L1):
        fcntl.flock(7, fcntl.LOCK_EX)  # comme `entree.sh` avant d'exécuter l'outil
        fcntl.flock(9, fcntl.LOCK_EX)
        assert ge.preuve_du_tour() is True
        assert (libre(verrous / L3), libre(verrous / L1)) == (False, False)


def test_gar11_l1_tenu_ailleurs_refuse_et_rend_l3_que_la_preuve_avait_pris(verrous, monkeypatch, caplog):
    monkeypatch.setenv("RECO_ENTREE_VERROUS", str(verrous))
    with sur_7_et_9(verrous / L3, verrous / L1), tenu(verrous / L1), caplog.at_level(logging.WARNING):
        assert ge.preuve_du_tour() is False
        assert libre(verrous / L3) is True  # T1-12 : rendu, sinon il bloquerait les autres étapes
    assert "la preuve du tour ne tient pas" in caplog.text


def test_gar11_un_7_ouvert_sur_un_autre_fichier_refuse_sans_rien_prendre(verrous, monkeypatch, caplog):
    monkeypatch.setenv("RECO_ENTREE_VERROUS", str(verrous))
    with sur_7_et_9(verrous / "autre.lock", verrous / L1), caplog.at_level(logging.WARNING):
        assert ge.preuve_du_tour() is False
        assert (libre(verrous / "autre.lock"), libre(verrous / L1)) == (True, True)
    assert "le descripteur 7 n'est pas ouvert sur" in caplog.text


def test_gar1_sans_les_outils_dans_le_chemin_common_les_y_ajoute_avant_la_garde(tmp_path, monkeypatch):
    # Revue 1, T1-3, joué dans ce processus (le test sous `-m` le joue dans un sous-processus, hors de la mesure).
    monkeypatch.setattr(sys, "path", [p for p in sys.path if p != str(common.TOOLS_DIR)])
    active(monkeypatch)
    common.atomic_write_text(tmp_path / "a.txt", "x")
    assert sys.path[-1] == str(common.TOOLS_DIR) and (tmp_path / "a.txt").read_text(encoding="utf-8") == "x"
