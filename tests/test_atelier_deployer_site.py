"""Les dossiers d'écriture du site dans `deploy/venus-v2/deployer-v2.sh` (DEP-6, revue de `site-output`, constat 1) ; même banc que
`tests/test_atelier_deployer.py` (`atelier_deployer_banc.py`), à part pour que ce fichier reste sous 500 lignes. Demande Linux (vrai `flock`)."""
from __future__ import annotations

import os
from pathlib import Path

import pytest

from atelier_deployer_banc import Depot, nouveau_depot
from atelier_tour_banc import MIDI

SORTIES_DU_SITE = ("audience", "clicks", "reports", "bord-site")  # les quatre dossiers de `output/` que le compose monte dans le site


@pytest.fixture
def depot(tmp_path: Path) -> Depot:
    d = nouveau_depot(tmp_path)
    d.base["RECO_HORAIRE_MAINTENANT"] = MIDI  # 80 min avant le prochain tour de la V1 : la marge de 25 min tient
    return d


def test_dep6_les_quatre_dossiers_d_ecriture_du_site_existent_avant_le_up_et_apres_le_deploiement(depot: Depot) -> None:
    """Un dossier d'hôte absent est créé par Docker au nom de root, et le site (utilisateur 1000) ne pourrait plus y écrire (déjà vu
    pour `data/site`). Le déploiement les crée donc avant `docker compose up -d`."""
    assert not (depot.racine / "output").exists()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    assert depot.dossiers_au_up() == [f"{d} oui" for d in SORTIES_DU_SITE]  # existants à l'appel de `up`, pas seulement après
    # rien d'autre que ces quatre-là et `tour`, que crée `gardes_hote` (jamais `stats` ni `meta` : Docker les créerait au nom de root)
    assert sorted(p.name for p in (depot.racine / "output").iterdir()) == sorted([*SORTIES_DU_SITE, "tour"])


def test_dep6_des_dossiers_deja_la_gardent_leur_contenu_et_un_dossier_impossible_a_creer_refuse_5_sans_lancer_compose(depot: Depot) -> None:
    (depot.racine / "output/clicks").mkdir(parents=True)
    (depot.racine / "output/clicks/jour.json").write_text("[]\n", encoding="utf-8", newline="\n")
    assert depot.lancer(depot.commit_a).returncode == 0
    assert (depot.racine / "output/clicks/jour.json").read_text(encoding="utf-8") == "[]\n"
    (depot.racine / "output/audience").rmdir()
    (depot.racine / "output/audience").write_text("un fichier là où il faut un dossier\n", encoding="utf-8", newline="\n")  # mkdir -p y échoue
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_b)
    assert r.returncode == 5
    assert f"les dossiers d'écriture du site n'ont pas pu être créés sous {depot.racine}/output : " in r.stderr
    assert "hote/courant et .env n'ont pas changé" in r.stderr and f"relancer deployer-v2.sh {depot.commit_b}" in r.stderr
    assert depot.appels() == depot.construction(depot.commit_b, "racine B")  # les trois constructions, aucun `compose up`
    assert depot.dossiers_au_up() == []
    assert depot.env_texte() == avant and (depot.racine / "hote/courant").readlink() == Path(depot.commit_a[:12])


@pytest.mark.parametrize("dossier", SORTIES_DU_SITE)
def test_dep6_un_dossier_qui_existe_mais_n_appartient_pas_a_l_utilisateur_du_site_refuse_5_avant_le_up(depot: Depot, dossier: str) -> None:
    """`mkdir -p` ne change rien à un dossier déjà là, par exemple créé au nom de root par un ancien `up` de Docker : le site (1000:1000) y aurait EACCES
    et le déploiement se dirait réussi. Le banc pose l'uid attendu à celui de l'essai (RECO_V2_UID_SITE) ; ici il en attend un autre."""
    (depot.racine / "output" / dossier).mkdir(parents=True)
    avant = depot.env_texte()
    autre = str(os.getuid() + 1)
    r = depot.lancer(depot.commit_a, RECO_V2_UID_SITE=autre)
    assert r.returncode == 5, (r.stdout, r.stderr)
    assert f"{depot.racine}/output/{dossier} appartient à l'utilisateur {os.getuid()} et non à {autre}" in r.stderr
    assert f"chown -R {autre} {depot.racine}/output/{dossier}" in r.stderr and "hote/courant et .env n'ont pas changé" in r.stderr
    assert depot.appels() == depot.construction(depot.commit_a) and depot.dossiers_au_up() == []  # les trois constructions, aucun `compose up`
    assert depot.env_texte() == avant and (depot.racine / "hote/courant").readlink() == Path("ancienne")


def test_dep6_le_proprietaire_attendu_est_celui_du_site_tous_les_dossiers_etant_a_lui_le_deploiement_passe(depot: Depot) -> None:
    r = depot.lancer(depot.commit_a, RECO_V2_UID_SITE=str(os.getuid()))
    assert (r.returncode, r.stderr.count("appartient")) == (0, 0), r.stderr
