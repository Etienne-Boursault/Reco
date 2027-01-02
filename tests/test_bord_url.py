"""L'adresse d'envoi du résumé du `/bord` : `tools/bord_url.py` (BV-4a, T1, plan § 3 C2, § 5, Q5 A, R-18).

Ni horloge ni réseau : l'environnement est un dictionnaire passé à `adresse_envoi`. Les adresses sont des
exemples (`example.org`, `127.0.0.1`, plages de documentation).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from bord_url import AdresseBordRefusee, adresse_envoi

URL, ESSAI = "RECO_BORD_URL", "RECO_BORD_ESSAI_HTTP"


@pytest.mark.parametrize(("env", "attendu"), [
    ({URL: "https://example.org"}, "https://example.org"),
    ({URL: "https://example.org/"}, "https://example.org"),
    ({URL: "  https://example.org:8443 "}, "https://example.org:8443"),
    ({URL: "HTTPS://Example.ORG"}, "https://example.org"),
    ({URL: "https://192.0.2.7"}, "https://192.0.2.7"),  # https : n'importe quel hôte, sans la variable d'essai
    ({URL: "https://example.org", ESSAI: "1"}, "https://example.org"),
    ({URL: "http://127.0.0.1:4321", ESSAI: "1"}, "http://127.0.0.1:4321"),
    ({URL: "http://localhost:4321", ESSAI: "1"}, "http://localhost:4321"),
    ({URL: "http://127.1.2.3", ESSAI: "1"}, "http://127.1.2.3"),
    ({URL: "http://[::1]:4321", ESSAI: "1"}, "http://[::1]:4321"),
])
def test_une_adresse_permise_est_rendue_sans_chemin(env: dict[str, str], attendu: str) -> None:
    assert adresse_envoi(env) == attendu


@pytest.mark.parametrize("env", [
    {},
    {URL: ""},
    {URL: "   "},
])
def test_une_variable_absente_ou_vide_leve_sans_defaut_muet(env: dict[str, str]) -> None:
    with pytest.raises(AdresseBordRefusee, match="RECO_BORD_URL est absente ou vide"):
        adresse_envoi(env)


@pytest.mark.parametrize("brute", [
    "example.org",  # sans schéma
    "//example.org",
    "ftp://example.org",
    "file:///etc/passwd",
    "https://",
    "https://example.org:notaport",
    "https://example.org:99999",
    "https://example.org/api/bord",  # le chemin est ajouté par l'appelant
    "https://example.org?x=1",
    "https://example.org#ancre",
    "https://example.org bis",
    "https://exam\nple.org",
    "https://example.org\x00",
])
def test_une_adresse_mal_formee_est_refusee(brute: str) -> None:
    with pytest.raises(AdresseBordRefusee):
        adresse_envoi({URL: brute, ESSAI: "1"})


def test_un_identifiant_dans_l_adresse_est_refuse_sans_etre_cite() -> None:
    with pytest.raises(AdresseBordRefusee, match="identifiant") as erreur:
        adresse_envoi({URL: "https://utilisateur:motdepasse@example.org"})
    assert "motdepasse" not in str(erreur.value)
    assert "utilisateur" not in str(erreur.value)


@pytest.mark.parametrize("essai", [None, "", "0", "true", "TRUE", "yes", " 1", "1 ", "11", "01"])
def test_http_sur_la_boucle_locale_sans_la_variable_exacte_est_refuse(essai: str | None) -> None:
    env = {URL: "http://127.0.0.1:4321"}
    if essai is not None:
        env[ESSAI] = essai
    with pytest.raises(AdresseBordRefusee, match="RECO_BORD_ESSAI_HTTP=1"):
        adresse_envoi(env)


# F2 : la même table que le publieur (`tests/publieur/configuration.test.ts`), qui a sa propre règle en TypeScript.
HOTES = json.loads((Path(__file__).parent / "fixtures" / "boucle-locale.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("hote", HOTES["locaux"])
def test_http_vers_la_boucle_locale_est_permis_sous_la_variable(hote: str) -> None:
    assert adresse_envoi({URL: f"http://{hote}:4321", ESSAI: "1"}) == f"http://{hote}:4321"


@pytest.mark.parametrize("hote", [
    *HOTES["distants"],
    "2130706433",  # 127.0.0.1 écrit en entier : pas lu comme la boucle locale (`new URL` la reconnaît, d'où sa place hors de la table)
])
def test_http_vers_un_hote_non_local_est_refuse_meme_avec_la_variable(hote: str) -> None:
    with pytest.raises(AdresseBordRefusee, match="boucle locale"):
        adresse_envoi({URL: f"http://{hote}", ESSAI: "1"})


def test_le_message_ne_cite_pas_l_adresse_lue() -> None:
    with pytest.raises(AdresseBordRefusee) as erreur:
        adresse_envoi({URL: "http://example.org/secret-chemin", ESSAI: "1"})
    assert "secret-chemin" not in str(erreur.value)


def test_sans_dictionnaire_la_fonction_lit_l_environnement(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(URL, "https://example.org")
    monkeypatch.delenv(ESSAI, raising=False)
    assert adresse_envoi() == "https://example.org"
    monkeypatch.delenv(URL)
    with pytest.raises(AdresseBordRefusee):
        adresse_envoi()
