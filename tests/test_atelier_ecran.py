"""L'écran « Publier » sur son seul nom, et le fichier de ses sessions (PR-ATELIER, tranche D3, 25/11 ;
décisions ATELIER-D17 pour S-10, ATELIER-D18 pour S-7, AT-Q3 A : le nom de l'écran est une valeur de
l'installation, jamais écrite dans le dépôt).

Les requêtes passent par `Handler.do_GET` et `do_POST`, comme le serveur les joue (la doublure et les fixtures sont
celles de `test_review_publier_garde.py`). « Servi » se lit au 401 de `/publier` sans session, « refusé » au 404.
Les noms sont ceux du plan : `ecran.test` et `192.0.2.10` (RFC 5737) pour l'écran, `relecture.test` pour la relecture,
port `4443`.

- HOT-1 : avec `RECO_ECRAN_HOTE`, `/publier` n'est servi que sur cet hôte (nom ou adresse).
- HOT-2 : sur l'hôte de l'écran, `/` et les pages de relecture rendent 404, `/sante` 200.
- HOT-3 : sans la variable (absente ou vide), le comportement d'avant.
- HOT-4 : `Host` comparé sans le port et sans la casse ; un `Host` absent rend 404.
- SES-1 : `RECO_PUBLICATION_SESSIONS` désigne le fichier des sessions ; sans elle, l'ancien chemin.
"""
from __future__ import annotations

import logging
import re
import urllib.parse
from pathlib import Path

import pytest

import review_hors_relecture
import review_routes
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    HOTE,
    MOT_DE_PASSE,
    _tls_de_la_doublure,
    connecter,
    ecran,
    horloge,
    requete,
    socket_tls,
)

ECRAN = "ecran.test"
ADRESSE_ECRAN = "192.0.2.10"
PORT = ":4443"
INDEX = "INDEX-DE-TEST"


@pytest.fixture(autouse=True)
def _index(monkeypatch):
    monkeypatch.setattr(review_routes, "_render_index", lambda source_id: INDEX)


def statut(chemin: str, hote: str | None, methode: str = "GET") -> int:
    return requete(methode, chemin, entetes={"Host": hote}).statut


@pytest.mark.parametrize("variable, hote", [(ECRAN, ECRAN + PORT), (ADRESSE_ECRAN, ADRESSE_ECRAN + PORT)])
def test_hot1_publier_n_est_servi_que_sur_l_hote_de_l_ecran(monkeypatch, variable, hote):
    monkeypatch.setenv("RECO_ECRAN_HOTE", variable)
    assert statut("/publier", hote) == 401
    assert statut("/publier/connexion", hote) == 200
    assert statut("/publier", HOTE + PORT) == 404
    assert statut("/publier/connexion", HOTE + PORT) == 404


def test_hot1_un_post_sur_la_relecture_est_refuse_lui_aussi(monkeypatch):
    monkeypatch.setenv("RECO_ECRAN_HOTE", ECRAN)
    assert statut("/publier/connexion", HOTE + PORT, "POST") == 404


def test_hot2_sur_l_ecran_la_relecture_est_close_et_la_sante_ouverte(monkeypatch):
    monkeypatch.setenv("RECO_ECRAN_HOTE", ECRAN)
    for chemin in ("/", "/doutes", "/tableau"):
        assert statut(chemin, ECRAN + PORT) == 404, chemin
    assert statut("/edit", ECRAN + PORT, "POST") == 404
    assert statut("/sante", ECRAN + PORT) == 200
    # la relecture, elle, reste servie sur son nom
    assert requete("GET", "/", entetes={"Host": HOTE + PORT}).corps == INDEX
    assert statut("/sante", HOTE + PORT) == 200


def test_hot1_le_cookie_de_l_ecran_n_a_pas_de_domain(monkeypatch):
    """H7 : sans `Domain`, le cookie ne va qu'à son hôte, ce qui sépare l'écran de la relecture."""
    monkeypatch.setenv("RECO_ECRAN_HOTE", ECRAN)
    corps = urllib.parse.urlencode({"mot_de_passe": MOT_DE_PASSE}).encode()
    bon = requete("POST", "/publier/connexion", corps, entetes={"Host": ECRAN, "Origin": "https://" + ECRAN})
    assert bon.statut == 303
    attributs = [a.strip().lower() for a in bon.envoyes["Set-Cookie"].split(";")]
    assert not any(a.startswith("domain") for a in attributs)


@pytest.mark.parametrize("variable", [None, ""])
def test_hot3_sans_la_variable_le_comportement_d_avant(monkeypatch, variable):
    monkeypatch.delenv("RECO_ECRAN_HOTE", raising=False)
    if variable is not None:
        monkeypatch.setenv("RECO_ECRAN_HOTE", variable)
    for hote in (HOTE + PORT, ECRAN + PORT, None):
        assert statut("/publier", hote) == 401, hote
        assert requete("GET", "/", entetes={"Host": hote}).corps == INDEX, hote


@pytest.mark.parametrize("hote", ["ECRAN.TEST:4443", "Ecran.Test", "ecran.test:9999", ECRAN])
def test_hot4_le_host_se_compare_sans_le_port_et_sans_la_casse(monkeypatch, hote):
    monkeypatch.setenv("RECO_ECRAN_HOTE", ECRAN)
    assert statut("/publier", hote) == 401


def test_hot4_la_variable_se_compare_sans_la_casse(monkeypatch):
    monkeypatch.setenv("RECO_ECRAN_HOTE", "ECRAN.Test")
    assert statut("/publier", ECRAN + PORT) == 401


@pytest.mark.parametrize("hote", ["ecran.test.autre:4443", "xecran.test", "ecran.tes"])
def test_hot4_un_nom_voisin_n_est_pas_l_ecran(monkeypatch, hote):
    monkeypatch.setenv("RECO_ECRAN_HOTE", ECRAN)
    assert statut("/publier", hote) == 404
    assert requete("GET", "/", entetes={"Host": hote}).corps == INDEX  # un autre nom : la relecture


@pytest.mark.parametrize("hote", [None, "", "[ecran.test"])
def test_hot4_un_host_absent_ou_illisible_rend_404_partout_sauf_la_sante(monkeypatch, hote):
    monkeypatch.setenv("RECO_ECRAN_HOTE", ECRAN)
    assert statut("/publier", hote) == 404
    assert statut("/", hote) == 404
    assert statut("/sante", hote) == 200


@pytest.fixture
def signales(monkeypatch):
    """T1-6 : les valeurs déjà dites au journal sont gardées en mémoire ; un test repart de zéro."""
    monkeypatch.setattr(review_hors_relecture, "_signalees", set())


@pytest.mark.parametrize("valeur", ["ecran.test:4443", "ecran.test.", "[fd00::10]", "ecran test", "ecran.test/x"])
def test_hot5_une_valeur_qui_ne_peut_egaler_aucun_host_est_dite_une_fois_et_rien_ne_s_ouvre(monkeypatch, caplog, signales, valeur):
    """T1-6 (revue 1) : F4, un défaut ne reste pas muet. Le journal nomme la variable, jamais sa valeur."""
    monkeypatch.setenv("RECO_ECRAN_HOTE", valeur)
    caplog.set_level(logging.DEBUG)
    for hote in (ECRAN, ECRAN + PORT, valeur, HOTE):
        assert statut("/publier", hote) == 404, hote
    lignes = [m for m in caplog.messages if "RECO_ECRAN_HOTE" in m]
    assert len(lignes) == 1  # une seule fois, pas à chaque requête
    assert valeur not in caplog.text


@pytest.mark.parametrize("valeur", [ECRAN, "ECRAN.Test", " ecran.test ", ADRESSE_ECRAN, "fd00::10", "mon-ecran.exemple.test"])
def test_hot5_une_valeur_bien_ecrite_ne_dit_rien(monkeypatch, caplog, signales, valeur):
    monkeypatch.setenv("RECO_ECRAN_HOTE", valeur)
    caplog.set_level(logging.DEBUG)
    statut("/publier", valeur.strip())
    assert "RECO_ECRAN_HOTE" not in caplog.text


def test_hot2_aucune_page_de_l_ecran_ne_lie_hors_de_publier():
    """T1-1 (revue 1) : sur son nom, l'écran ne sert que `/publier…` ; un `href` ailleurs mènerait à un 404 (S-10)."""
    sources = sorted((Path(__file__).parent.parent / "tools").glob("review_render_publier*.py"))
    assert len(sources) >= 2  # le rendu de l'écran et celui du conflit : la garde ne vérifie pas le vide
    liens = [h for s in sources for h in re.findall(r'href=\\?"([^"\\]*)', s.read_text(encoding="utf-8"))]
    assert liens  # les pages ont bien des liens (retour à l'écran, historique)
    assert [h for h in liens if not h.startswith("/publier")] == []


def test_ses1_le_fichier_des_sessions_est_celui_de_la_variable(monkeypatch, tmp_path):
    voulu = tmp_path / "ecran" / "sessions.json"
    monkeypatch.setenv("RECO_PUBLICATION_SESSIONS", str(voulu))
    voulu.parent.mkdir()
    assert connecter().statut == 303
    assert voulu.is_file()
    assert not (tmp_path / "publier" / "sessions.json").exists()


@pytest.mark.parametrize("valeur", ["sessions.json", "./sessions.json", "ecran/sessions.json"])
def test_ses1_un_chemin_relatif_ferme_l_ecran_et_est_nomme_sans_sa_valeur(monkeypatch, caplog, tmp_path, valeur):
    """T1-7 (revue 1) : un chemin relatif se lirait dans `tools/`, hors du volume : les sessions seraient perdues au redémarrage.
    Comme un mot de passe mal configuré (A3) : 503 nommé et journalisé, sur toute route de l'écran, la page de connexion comprise."""
    monkeypatch.setenv("RECO_PUBLICATION_SESSIONS", valeur)
    caplog.set_level(logging.DEBUG)
    for chemin in ("/publier", "/publier/connexion"):
        r = requete("GET", chemin)
        assert r.statut == 503, chemin
        assert "RECO_PUBLICATION_SESSIONS" in r.corps and valeur not in r.corps, chemin
    assert connecter().statut == 503
    assert "RECO_PUBLICATION_SESSIONS" in caplog.text and valeur not in caplog.text
    assert not (tmp_path / valeur).exists()


def test_ses1_sans_la_variable_l_ancien_chemin(monkeypatch, tmp_path):
    monkeypatch.delenv("RECO_PUBLICATION_SESSIONS", raising=False)
    (tmp_path / "publier").mkdir()
    assert connecter().statut == 303
    assert (tmp_path / "publier" / "sessions.json").is_file()
