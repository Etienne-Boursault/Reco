"""CMP-LIENS : le service `liens` du compose, le contrôle hebdomadaire des liens morts (BV-4b-3, T4 de BV-4b-2 ; « Q-B4b-2 A », 9/12/2026).
Séparé de `test_atelier_compose.py`, qui touche le plafond des 500 lignes (F9) ; il en reprend les fixtures et les lecteurs du compose.
Les gardes communes à tous les services (variables obligatoires, image, verrou de la V1) y bouclent déjà sur `TOUS`, `liens` compris."""
from __future__ import annotations

import re
from typing import Any

import pytest
import yaml

from test_atelier_compose import (
    COMPOSE,
    ENV,
    LIENS,
    RA,
    TOUS,
    VERROU_V1,
    carte,
    env,
    noms_du_modele,
    services,
)


@pytest.fixture(scope="module")
def doc() -> dict[str, Any]:
    return yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))


def test_cmp_liens_le_service_n_a_ni_entree_ni_verrou_et_ne_se_lance_qu_a_la_demande(doc: dict[str, Any]) -> None:
    s = services(doc)[LIENS]
    assert s["profiles"] == ["outils"]
    assert s["command"] == ["sh", "/app/deploy/venus-v2/liens-conteneur.sh"] and "entrypoint" not in s  # pas `entree.sh` : ni L1, ni L2, ni L3
    assert (COMPOSE.parent / "liens-conteneur.sh").is_file()
    assert not {"/verrous", VERROU_V1} & set(carte(doc, LIENS))
    assert services(doc)[LIENS]["network_mode"] == "host"  # la sonde sort sur Internet


def test_cmp_liens_la_memoire_du_conteneur_est_bornee_sans_rien_a_construire(doc: dict[str, Any]) -> None:
    """PR-SANS-DONNEES, tranche 5 : la sonde seule tient dans 512 Mo (pic mesuré le 9/12/2026 : 152 Mo) ; le seul tmpfs est celui de l'état."""
    s = services(doc)[LIENS]
    assert (s["mem_limit"], s["memswap_limit"], s["pids_limit"]) == ("512m", "512m", 512)
    assert s["tmpfs"] == ["/etat:uid=1000,gid=1000,size=64m"]  # le conteneur tourne en 1000


def test_cmp_liens_les_dossiers_par_defaut_du_script_du_conteneur_sont_ceux_que_le_service_monte(doc: dict[str, Any]) -> None:
    """Mutation P102 (BV-4b-3) : aucun banc ne joue les valeurs par défaut `/app`, `/etat` et `tools/output/liens`, car il les pose toutes
    (`LIENS_APP`…). Elles sont lues dans le texte du script, comparées aux chemins en dur, puis au volume et au tmpfs que le service monte."""
    script = (COMPOSE.parent / "liens-conteneur.sh").read_text(encoding="utf-8")
    defauts = dict(re.findall(r"^(APP|ETAT|SORTIE)=\$\{LIENS_\w+:-([^}]*)\}$", script, re.MULTILINE))
    assert defauts == {"APP": "/app", "ETAT": "/etat", "SORTIE": "$APP/tools/output/liens"}
    assert "/app/tools/output/liens" in carte(doc, LIENS)  # le volume monté : ce que le /bord lira
    assert "/etat" in {t.split(":")[0] for t in services(doc)[LIENS]["tmpfs"]}


def test_cmp_liens_ne_monte_que_le_dossier_des_rapports_en_ecriture_et_le_corpus_en_lecture_seule(doc: dict[str, Any]) -> None:
    """Le corpus ne sert qu'à nommer la fiche d'un lien mort (`--recos`), que le /bord propose de retirer."""
    assert carte(doc, LIENS) == {"/app/tools/output/liens": (RA + "/output/liens", False), "/app/src/content": (RA + "/editorial", True)}


def test_cmp_liens_la_sonde_lit_le_site_en_service_ou_le_bord_le_joint_avec_son_adresse_publique(doc: dict[str, Any]) -> None:
    e = env(doc, LIENS)
    assert e == {"SITE_URL": "${RECO_V2_SITE_URL:-}", "HOME": "/tmp", "RECO_LIENS_SITE": "${RECO_V2_ADRESSE_SITE:?}"}


def test_cmp_adresse_du_site_est_un_seul_reglage_que_recoivent_les_cinq_services_qui_joignent_le_site(doc: dict[str, Any]) -> None:
    """Étape 8 de la bascule (1/1/2027) : l'adresse était écrite en dur, rien ne pouvait publier vers l'hébergeur. Un service oublié
    parlerait encore au site d'essai après la bascule, sans erreur."""
    noms = ("RECO_PUBLICATION_URL", "RECO_BORD_URL", "RECO_LIENS_SITE")
    recu = {n: [e[v] for v in noms if v in e] for n in TOUS if (e := env(doc, n)) and set(noms) & set(e)}
    assert recu == {n: ["${RECO_V2_ADRESSE_SITE:?}"] for n in ("etape-publieur", "publication", "ecoute", "bord", LIENS)}
    texte = COMPOSE.read_text(encoding="utf-8")
    assert re.findall(r"https?://\S*RECO_V2_PORT_SITE", texte) == []  # aucune adresse du site n'est recomposée à partir du port local


def test_cmp_liens_l_adresse_du_site_n_est_pas_obligatoire_pour_le_compose_entier() -> None:
    """Revue, tour 1, constat 2 : docker compose interpole tout le fichier, un `:?` ici ferait échouer le tour, le bord, la copie de nuit… dès que
    `RECO_V2_SITE_URL` manque dans `.env` (`deployer-v2.sh` l'accepte aussi de l'environnement). C'est `liens-conteneur.sh` qui la refuse (code 23)."""
    assert "RECO_V2_SITE_URL:?" not in COMPOSE.read_text(encoding="utf-8")


def test_cmp12_liens_qobuz_t3_les_deux_interrupteurs_de_qobuz_sont_dans_le_modele_de_la_chaine_sans_valeur_et_pas_dans_le_compose(
        doc: dict[str, Any]) -> None:
    # PR 6 des liens (16/12/2026) : ils s'allument par défaut (absents) ; le modèle ne porte que leur nom. Voisin : le test de
    # `RECO_YOUTUBE_CLE` (`test_atelier_compose.py`, au plafond des 500 lignes), qui vérifie une clé et non un interrupteur.
    voulus = ("RECO_QOBUZ", "RECO_MUSICBRAINZ", "RECO_QOBUZ_PAGES")  # PR 6b, T4 : la voie des pages Qobuz (Obscura)
    texte = (ENV / "chaine.exemple").read_text(encoding="utf-8")
    assert [v for v in voulus if v not in noms_du_modele(ENV / "chaine.exemple")] == []
    assert [v for v in voulus if f"{v}=\n" not in texte] == []
    assert [n for n in TOUS if set(voulus) & set(env(doc, n))] == []  # le compose l'emporterait sur le fichier de venus
    assert [v for v in voulus if v in noms_du_modele(ENV / "bord.exemple")] == []  # le bord ne lit pas les liens musicaux
