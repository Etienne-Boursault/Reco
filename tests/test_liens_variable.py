"""La lecture de `RECO_LIENS_REGLES` et de `tools/.env` (C9 et D8 du plan 2c-2, O2-7).

`_environnement()` et `ENV_OUTILS` passent de `publication` à `common`, tels
quels : la garde PUB27 (`exiger_perimetre`) et `liens_avant_relecture.actif()`
lisent le même fichier de la même façon. `actif()` ne se replie jamais en
silence sur l'environnement seul : une erreur de lecture de `tools/.env` fait
lever (D8). En 2c-2a, aucun code de la chaîne n'appelle encore `actif()`.
"""
from __future__ import annotations

import pytest

import common
import liens_avant_relecture as lar
import publication


@pytest.fixture
def env_outils(tmp_path, monkeypatch):
    """`tools/.env` remplacé par un fichier du dossier temporaire ; rend son chemin."""
    chemin = tmp_path / "outils.env"
    monkeypatch.setattr(common, "ENV_OUTILS", chemin)
    return chemin


# --- C9 : la lecture, telle qu'elle était dans `publication` ----------------------------

def test_c9_environnement_lit_le_fichier_puis_l_environnement(env_outils, monkeypatch):
    env_outils.write_text("RECO_A=fichier\nRECO_B=fichier\nRECO_VIDE\n", encoding="utf-8")
    monkeypatch.setenv("RECO_B", "environnement")
    lu = common._environnement()
    assert lu["RECO_A"] == "fichier"
    assert lu["RECO_B"] == "environnement"  # l'environnement l'emporte sur le fichier
    assert "RECO_VIDE" not in lu  # une clé sans valeur n'est pas une valeur


def test_c9_un_dossier_a_la_place_de_tools_env_ne_donne_rien(env_outils, monkeypatch):
    env_outils.mkdir()
    monkeypatch.delenv("RECO_A", raising=False)
    lu = common._environnement()
    assert "RECO_A" not in lu
    assert lu == dict(common.os.environ)


def test_c9_publication_n_a_plus_son_fichier_d_environnement():
    assert not hasattr(publication, "ENV_OUTILS")
    assert not hasattr(publication, "_environnement")
    # La valeur par défaut, que la fixture automatique du `conftest` remplace dans chaque test.
    assert 'ENV_OUTILS: Path = TOOLS_DIR / ".env"' in (common.TOOLS_DIR / "common.py").read_text(encoding="utf-8")


def test_pub27_la_variable_des_liens_n_est_pas_hors_episode(env_outils):
    """Les règles des liens n'écrivent que le brouillon de l'épisode : la garde PUB27 ne les refuse pas."""
    assert lar.VARIABLE not in publication.OUTILS_HORS_EPISODE
    env_outils.write_text(f"{lar.VARIABLE}=1\n", encoding="utf-8")
    publication.exiger_perimetre()


# --- O2-7 : la variable, coupée par défaut et dans les tests -----------------------------

@pytest.mark.parametrize(("valeur", "attendu"), [
    ("1", True), (" 1", False), ("1 ", False), ("0", False), ("", False), ("true", False), (None, False)])
def test_o2_7_actif_par_l_environnement(env_outils, monkeypatch, valeur, attendu):
    if valeur is None:
        monkeypatch.delenv(lar.VARIABLE, raising=False)
    else:
        monkeypatch.setenv(lar.VARIABLE, valeur)
    assert lar.actif() is attendu


def test_o2_7_actif_par_tools_env_dont_dotenv_enleve_les_blancs(env_outils, monkeypatch):
    monkeypatch.delenv(lar.VARIABLE, raising=False)
    env_outils.write_text(f"{lar.VARIABLE}= 1 \n", encoding="utf-8")
    assert lar.actif() is True
    env_outils.write_text(f"{lar.VARIABLE}=0\n", encoding="utf-8")
    assert lar.actif() is False


def test_o2_7_actif_lit_l_environnement_donne():
    assert lar.actif({lar.VARIABLE: "1"}) is True
    assert lar.actif({lar.VARIABLE: "0"}) is False
    assert lar.actif({}) is False


def test_o2_7_actif_est_faux_dans_les_tests():
    """La fixture automatique du `conftest` retire la variable et remplace `tools/.env`."""
    assert lar.VARIABLE == "RECO_LIENS_REGLES"
    assert lar.actif() is False


# --- D8 : pas de repli silencieux ----------------------------------------------------------

def test_d8_actif_leve_si_tools_env_est_illisible(env_outils, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    env_outils.write_bytes(b"RECO_LIENS_REGLES=\xff\xfe\n")
    with pytest.raises(ValueError):
        lar.actif()

    def illisible(*_a, **_k):
        raise OSError("lecture impossible")

    import dotenv
    monkeypatch.setattr(dotenv, "dotenv_values", illisible)
    with pytest.raises(OSError, match="lecture impossible"):
        lar.actif()
