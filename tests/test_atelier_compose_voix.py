"""CMP-VOIX : le service `voix` du compose, l'étape de la voix du tour (PR-VOIX, tranche C2 ; plan du 14/12/2026, § 3).
Séparé de `test_atelier_compose.py`, au plafond des 500 lignes (F9) ; il en reprend les fixtures et les lecteurs. `voix` est dans `ETAPES` et
`PYTHON` de ce fichier : les gardes communes (entrée, verrous, garde d'écriture, image, profil `outils`) la couvrent déjà. Ici, ce qui la
distingue de `etape`, son modèle : aucun réseau, un contenu éditorial en lecture seule, une mémoire bornée, un interrupteur qui ne vient que de
`env/chaine.env`. Attendus en dur (F6)."""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
import yaml

from test_atelier_compose import (
    COMPOSE,
    ENV,
    RA,
    VERROU_V1,
    carte,
    env,
    fichiers_env,
    noms_du_modele,
    sans_commentaires,
    services,
)

RACINE = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def doc() -> dict[str, Any]:
    return yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))


def test_cmp_voix_le_service_a_l_entree_l_utilisateur_et_le_fichier_d_environnement_de_l_etape(doc: dict[str, Any]) -> None:
    voix, etape = services(doc)["voix"], services(doc)["etape"]
    for cle in ("entrypoint", "user", "working_dir", "profiles"):
        assert voix[cle] == etape[cle], cle
    assert fichiers_env(doc, "voix") == fichiers_env(doc, "etape") == [RA + "/env/chaine.env"]
    assert voix["image"] == "reco-v2-voix:${RECO_V2_VERSION:?}"  # une image à part : torch ne grossit pas celle de la chaîne


def test_cmp_voix_aucun_reseau_une_memoire_bornee_et_le_modele_lu_dans_le_cache(doc: dict[str, Any]) -> None:
    """Sans réseau, `HF_HUB_OFFLINE=1` évite qu'une bibliothèque attende en vain une réponse ; le `swap` est borné avec la mémoire."""
    s = services(doc)["voix"]
    assert s["network_mode"] == "none"
    assert (s["mem_limit"], s["memswap_limit"], s["pids_limit"], s["cpus"]) == ("3500m", "3500m", 512, 3)
    e = env(doc, "voix")
    assert (e["HF_HUB_OFFLINE"], e["OMP_NUM_THREADS"]) == ("1", "3")  # autant de fils que de coeurs permis
    assert carte(doc, "voix")["/cache"] == ("${RECO_V2_CACHE:?}", False)


def test_cmp_voix_l_editorial_est_en_lecture_seule_et_le_service_ne_monte_que_ce_qu_il_lit_ou_ecrit(doc: dict[str, Any]) -> None:
    c = carte(doc, "voix")
    assert c["/app/src/content"] == (RA + "/editorial", True)  # il lit les fiches, n'y écrit jamais
    assert c["/app/tools/output"] == (RA + "/output", False)  # `output/voix` et le son effacé sous `output/audio`
    assert sorted(c) == sorted(["/app/src/content", "/app/tools/output", "/cache", "/verrous", VERROU_V1])  # ni vignettes, ni publication, ni clone de la V1
    assert "RECO_V1_CONTENU" not in env(doc, "voix")


def test_cmp_voix_les_variables_de_l_etape_qui_manquent_ne_sont_lues_par_aucun_module_de_la_voix(doc: dict[str, Any]) -> None:
    """Revue de PR-VOIX, constat 7. Les variables que `etape` reçoit et pas `voix` (liste en dur) sont lues chacune par un seul module
    (`publication`, `domain.registre_oeuvres`, `reprise_v1`) ; le chemin de la voix, importé dans un interprète neuf, n'en charge aucun.
    Le jour où il en charge un, ce test rougit : la variable se pose alors sur le service."""
    assert sorted(set(env(doc, "etape")) - set(env(doc, "voix"))) == ["RECO_PUBLICATION_PAR_GIT", "RECO_REGISTRE_IDS", "RECO_V1_CONTENU"]
    code = ("import sys; sys.path[:0] = [sys.argv[1]]\n"
            "import voix_tour, voix_apprendre, voix_modele, voix, review_voix, brouillons_episode, transcribe\n"
            "print(sorted(m for m in ('publication', 'domain.registre_oeuvres', 'reprise_v1') if m in sys.modules))")
    sortie = subprocess.run([sys.executable, "-I", "-c", code, str(RACINE / "tools")], capture_output=True, text=True, timeout=60, check=False)
    assert (sortie.returncode, sortie.stdout.strip()) == (0, "[]"), sortie.stderr


def test_cmp_voix_l_interrupteur_ne_vient_que_du_fichier_d_environnement_jamais_d_une_valeur_par_defaut_du_compose(doc: dict[str, Any]) -> None:
    """`${RECO_VOIX:-0}` poserait 0 à l'insu d'Étienne ; une valeur dans `environment` l'emporterait sur `env/chaine.env`."""
    assert "RECO_VOIX" not in sans_commentaires(COMPOSE.read_text(encoding="utf-8"))  # ni `${RECO_VOIX:-0}`, ni une valeur posée
    assert [n for n in services(doc) if "RECO_VOIX" in env(doc, n)] == []
    assert "RECO_VOIX" in noms_du_modele(ENV / "chaine.exemple")  # le nom est dans le modèle, seule voie pour le poser


def test_cmp_voix_la_memoire_des_autres_etapes_n_est_pas_changee_par_celle_de_la_voix(doc: dict[str, Any]) -> None:
    """Les limites de `voix` sont à elle seule : la garde de `etape` ne se trouve pas copiée par mégarde sur ses voisines."""
    assert [n for n, s in services(doc).items() if "mem_limit" in s and re.fullmatch(r"3500m", str(s["mem_limit"]))] == ["voix"]
