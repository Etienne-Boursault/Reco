"""La garde de l'écran « Publier » selon l'adresse du client et le sel du mot de passe (PR-07b-R2,
tranche R2.4, 24/11 ; constats S-5, S-9, L-11 ; décision PR07bR-D11 ; table T-ACCES du plan).

- AC1 : écran fermé, 404 quelle que soit l'adresse (`03` § 5, PR07b-D4).
- AC2 : écran ouvert, adresse non admise, 403 pour toute méthode, avant le HTTPS, la configuration,
  le corps et la session.
- AC3 : adresse admise, la suite de la garde joue comme avant.
- S-5 : un nouveau mot de passe, donc un nouveau sel, ferme les sessions d'avant.

Les plages de documentation (`203.0.113.0/24`, `2001:db8::/32`) comptent comme privées pour
`ipaddress` : les adresses publiques des tests sont donc de vraies adresses globales, sans trafic.
"""
# ruff: noqa: F811 (la fixture `ecoute`, importée de la garde, est demandée par son nom)
from __future__ import annotations

import base64

import pytest

import review_handler_base
import review_publier
import review_session
from review_handler_base import adresse_admise
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    ADRESSE,
    _tls_de_la_doublure,
    avec_cookie,
    connecter,
    ecoute,
    ecran,
    horloge,
    jeton_de,
    requete,
    socket_tls,
)

NON_ADMISES = ["8.8.8.8", "2606:4700:4700::1111", "100.64.0.1", "pas-une-adresse", ""]
AUTRE_LIGNE = (f"{review_session.PREFIXE}{base64.b64encode(b'fedcba9876543210').decode()}:"
               f"{base64.b64encode(bytes(32)).decode()}")


@pytest.mark.parametrize(("client", "lan", "attendu"), [
    ("127.0.0.1", False, True),
    ("::1", False, True),
    ("127.0.0.1", True, True),
    ("192.168.77.1", True, True),
    ("192.168.77.1", False, False),
    ("8.8.8.8", True, False),
    ("100.64.0.1", True, False),
    ("pas-une-adresse", True, False),
    ("", True, False),
])
def test_adresse_admise_la_table(monkeypatch, client, lan, attendu):
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", lan)
    assert adresse_admise(client) is attendu


@pytest.mark.parametrize("adresse", NON_ADMISES)
@pytest.mark.parametrize("chemin", ["/publier", "/publier/connexion", "/publier/inconnue"])
def test_ac2_get_depuis_une_adresse_non_admise_403(adresse, chemin):
    r = requete("GET", chemin, adresse=adresse)

    assert r.statut == 403
    assert "mot_de_passe" not in r.corps


@pytest.mark.parametrize("adresse", NON_ADMISES)
def test_ac2_un_cookie_valide_ne_donne_rien_depuis_une_adresse_non_admise(adresse, ecoute):
    jeton = jeton_de(connecter())
    ecoute.appels.clear()

    r = requete("GET", "/publier", adresse=adresse, **avec_cookie(jeton))

    assert r.statut == 403
    assert ecoute.appels == []


def test_ac2_post_refuse_sans_lire_le_corps():
    r = requete("POST", "/publier/connexion", b"mot_de_passe=x", adresse="8.8.8.8")

    assert r.statut == 403
    assert r.rfile.tell() == 0


@pytest.mark.parametrize("options", [{"tls": False}, {}], ids=["sans-https", "sans-mot-de-passe"])
def test_ac2_joue_avant_le_https_et_la_configuration(monkeypatch, options):
    if not options:
        monkeypatch.delenv(review_session.VAR_MOT_DE_PASSE)

    assert requete("GET", "/publier", adresse="8.8.8.8", **options).statut == 403


@pytest.mark.parametrize(("methode", "chemin"), [("GET", "/publier"), ("POST", "/publier/connexion")])
def test_ac1_ecran_ferme_et_adresse_publique_404(monkeypatch, methode, chemin):
    monkeypatch.delenv(review_publier.VAR_UI)

    assert requete(methode, chemin, adresse="8.8.8.8").statut == 404


def test_ac2_adresse_privee_hors_du_mode_lan_403_au_get(monkeypatch):
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", False)

    assert requete("GET", "/publier/connexion", adresse=ADRESSE).statut == 403


@pytest.mark.parametrize(("adresse", "lan"), [("127.0.0.1", False), ("::1", False), (ADRESSE, True)])
def test_ac3_adresse_admise_la_garde_continue(monkeypatch, adresse, lan):
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", lan)

    assert requete("GET", "/publier/connexion", adresse=adresse).statut == 200


def test_s5_un_nouveau_mot_de_passe_ferme_la_session_d_avant(monkeypatch, tmp_path):
    jeton = jeton_de(connecter())
    assert requete("GET", "/publier", **avec_cookie(jeton)).statut == 200

    monkeypatch.setenv(review_session.VAR_MOT_DE_PASSE, AUTRE_LIGNE)

    assert requete("GET", "/publier", **avec_cookie(jeton)).statut == 401
    assert (tmp_path / "publier" / "sessions.json").read_text(encoding="utf-8").strip() == "{}"
