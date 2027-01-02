"""L'image `reco-v2-voix` dans `deploy/venus-v2/deployer-v2.sh` (DEP-VOIX, PR-VOIX, tranche C2 ; plan du 14/12/2026, § 3) ; même banc que
`tests/test_atelier_deployer.py` (`atelier_deployer_banc.py`), à part pour que ce fichier reste sous 500 lignes. Demande Linux (vrai `flock`).
Écart au plan, décidé en C2 : l'empreinte `RECO_V2_PYTHON_VOIX_EMPREINTE` n'est exigée que si `RECO_VOIX=1`, pour qu'une installation sans la voix
ne la porte pas. L'interrupteur se lit dans `env/chaine.env` de la racine, comme le compose le lit. Attendus en dur (F6)."""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_deployer_banc import EMPREINTE_VOIX, Depot, construction_voix, nouveau_depot
from atelier_tour_banc import MIDI
from test_atelier_deployer import rien_fait


@pytest.fixture
def depot(tmp_path: Path) -> Depot:
    d = nouveau_depot(tmp_path)
    d.base["RECO_HORAIRE_MAINTENANT"] = MIDI  # 80 min avant le prochain tour de la V1 : la marge de 25 min tient
    d.ecrire_chaine("RECO_BANDEAUX=0\nRECO_VOIX=1\n")
    d.ecrire_env(RECO_V2_PYTHON_VOIX_EMPREINTE=EMPREINTE_VOIX)
    return d


def builds(d: Depot) -> list[str]:
    return [a for a in d.appels() if a.startswith("build ")]


def effaces(d: Depot) -> list[str]:
    return [a.split(" [")[0] for a in d.appels() if a.startswith("image rm ")]


def test_dep_voix_l_interrupteur_a_1_construit_une_quatrieme_image_apres_les_trois_autres_avec_son_empreinte(depot: Depot) -> None:
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    attendu = [*depot.construction(depot.commit_a), *construction_voix(depot.commit_a)]
    assert [a for a in depot.appels() if a.startswith(("build ", "contexte "))] == attendu


@pytest.mark.parametrize("chaine", ["RECO_VOIX=0\n", "RECO_VOIX=\n", "RECO_VOIX=10\n", "# RECO_VOIX=1\n", "RECO_BANDEAUX=1\n"],
                         ids=["zero", "vide", "dix", "commentaire", "absente"])
def test_dep_voix_seul_un_1_exact_construit_l_image(depot: Depot, chaine: str) -> None:
    depot.ecrire_chaine(chaine)
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    assert len(builds(depot)) == 3 and not any("reco-v2-voix" in a for a in depot.appels())  # ni image, ni nettoyage


def test_dep_voix_sans_fichier_chaine_env_l_image_n_est_pas_construite_et_le_deploiement_passe(depot: Depot) -> None:
    (depot.racine / "env/chaine.env").unlink()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    assert len(builds(depot)) == 3


def test_dep_voix_l_interrupteur_a_1_sans_empreinte_refuse_3_en_la_nommant_avant_toute_ecriture(depot: Depot) -> None:
    depot.ecrire_env(RECO_V2_PYTHON_VOIX_EMPREINTE="")
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and "refus, RECO_V2_PYTHON_VOIX_EMPREINTE manque" in r.stderr
    rien_fait(depot, avant)


def test_dep_voix_l_interrupteur_coupe_n_exige_pas_l_empreinte(depot: Depot) -> None:
    depot.ecrire_chaine("RECO_VOIX=0\n")
    depot.ecrire_env(RECO_V2_PYTHON_VOIX_EMPREINTE="")
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr


def test_dep_voix_l_empreinte_peut_venir_de_l_environnement_plutot_que_de_l_env(depot: Depot) -> None:
    depot.ecrire_env(RECO_V2_PYTHON_VOIX_EMPREINTE="")
    r = depot.lancer(depot.commit_a, RECO_V2_PYTHON_VOIX_EMPREINTE="sha256:autre")
    assert r.returncode == 0, r.stderr
    assert "--build-arg PYTHON_VOIX_EMPREINTE=sha256:autre -t reco-v2-voix:" in builds(depot)[3]


def test_dep_voix_une_construction_en_echec_rend_5_sans_changer_l_env(depot: Depot) -> None:
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, FAUX_ECHEC="PYTHON_VOIX_EMPREINTE=" + EMPREINTE_VOIX)
    assert r.returncode == 5 and "la construction de l'image reco-v2-voix:" in r.stderr
    assert depot.env_texte() == avant and (depot.racine / "hote/courant").readlink() == Path("ancienne")


def test_dep_voix_les_images_plus_vieilles_que_la_precedente_s_effacent_la_nouvelle_et_la_precedente_restent(depot: Depot) -> None:
    """Retour arrière : la version en service avant ce déploiement (« ancienne ») garde son image ; les autres, 3,5 Go chacune, partent."""
    r = depot.lancer(depot.commit_a, FAUX_IMAGES=f"ancienne {depot.commit_a[:12]} tres-vieille avant-derniere")
    assert r.returncode == 0, r.stderr
    assert effaces(depot) == ["image rm reco-v2-voix:tres-vieille", "image rm reco-v2-voix:avant-derniere"]
    assert depot.appels().index(next(a for a in depot.appels() if a.startswith("image rm "))) > depot.appels().index(
        next(a for a in depot.appels() if a.startswith("compose up")))  # après le `up` : rien n'est effacé d'un déploiement qui échouerait


def test_dep_voix_un_redeploiement_du_meme_commit_n_efface_aucune_image(depot: Depot) -> None:
    """« ancienne » = la nouvelle : la vraie précédente serait perdue. Un `.env` déjà à ce commit ne doit rien effacer."""
    depot.ecrire_env(RECO_V2_PYTHON_VOIX_EMPREINTE=EMPREINTE_VOIX, RECO_V2_VERSION=depot.commit_a[:12])
    r = depot.lancer(depot.commit_a, FAUX_IMAGES=f"{depot.commit_a[:12]} autre")
    assert r.returncode == 0, r.stderr
    assert effaces(depot) == []


def test_dep_voix_une_image_qui_ne_s_efface_pas_n_arrete_pas_le_deploiement_et_le_dit(depot: Depot) -> None:
    r = depot.lancer(depot.commit_a, FAUX_IMAGES="vieille", FAUX_ECHEC="reco-v2-voix:vieille")
    assert r.returncode == 0, r.stderr
    assert "l'ancienne image reco-v2-voix:vieille n'a pas pu être effacée : à effacer à la main" in r.stderr
    assert f"{depot.commit_a[:12]} en service" in r.stdout


def test_dep_voix_sans_l_interrupteur_aucune_image_n_est_listee_ni_effacee(depot: Depot) -> None:
    depot.ecrire_chaine("RECO_VOIX=0\n")
    r = depot.lancer(depot.commit_a, FAUX_IMAGES="vieille")
    assert r.returncode == 0, r.stderr
    assert not any(a.startswith("image ") for a in depot.appels())
