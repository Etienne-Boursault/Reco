"""Le nettoyage des textes du résumé du `/bord` : `tools/bord_propre.py` (BV-4a, T1, plan § 2, R-5, R-8, R-19).

F1 : `tests/fixtures/bord/cas-infra.json` est écrit par le vrai `validerResume` du site (`tests/bord/casInfra.test.ts`,
qui le garde frais). L'invariant : tout texte que `propre` laisse passer, le site l'accepte (« propre ⊂ site »).
Les attendus des coupes et des cas voulus sont écrits en dur (F6), jamais calculés par `bord_propre`.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

import bord_propre
from bord_propre import propre, titre

FIXTURE = Path(__file__).parent / "fixtures" / "bord" / "cas-infra.json"
DONNEES: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))
MAXI: int = DONNEES["maxi"]
REPLI = "ligne non affichable"


def unites(texte: str) -> int:
    """La longueur en unités UTF-16, celle que compte `v.length` du site."""
    return len(texte.encode("utf-16-le", "surrogatepass")) // 2


def test_la_fixture_est_celle_du_site() -> None:
    assert DONNEES["champ"] == "reseaux.playlists.saison"
    assert MAXI == 40


def test_un_motif_de_plus_au_site_fait_rougir_ce_test() -> None:
    """R-19 : les 11 motifs du site, plus le 12e voulu (`reco-atelier:`) ; un motif du site à ajouter ici."""
    assert DONNEES["motifsDuSite"] == 11
    assert len(bord_propre._INFRA) == DONNEES["motifsDuSite"] + 1


@pytest.mark.parametrize("cas", DONNEES["cas"], ids=lambda c: c["nom"])
def test_propre_ne_laisse_passer_que_ce_que_le_site_accepte(cas: dict[str, Any]) -> None:
    rendu = propre(cas["texte"], MAXI, REPLI)
    if cas["verdict"] == "infra":
        assert rendu == REPLI
    if cas["verdict"] == "longueur":
        # Coupé, jamais refusé : le résultat tient dans le champ et n'a pas de moitié de paire.
        assert rendu is not None and rendu != REPLI
        assert unites(rendu) <= MAXI
    (rendu or "").encode("utf-8")  # une moitié de paire ne s'encode pas : la coupe n'en laisse aucune


@pytest.mark.parametrize("cas", [c for c in DONNEES["cas"] if c.get("neutre")], ids=lambda c: c["nom"])
def test_un_texte_propre_reste_tel_quel(cas: dict[str, Any]) -> None:
    assert propre(cas["texte"], MAXI, REPLI) == cas["texte"]
    assert titre(cas["texte"], MAXI) == cas["texte"]


@pytest.mark.parametrize("coupe", DONNEES["coupes"], ids=lambda c: c["nom"])
def test_la_coupe_se_fait_en_unites_utf16_sans_couper_une_paire(coupe: dict[str, Any]) -> None:
    assert titre(coupe["texte"], coupe["maxi"]) == coupe["attendu"]
    assert propre(coupe["texte"], coupe["maxi"], REPLI) == (coupe["attendu"] or REPLI)


def test_150_emoji_font_300_unites_et_se_coupent_a_200() -> None:
    """Exemple du plan § 2 : à 200 unités, il reste 100 emoji, pas 150."""
    assert titre("\U0001F600" * 150, 200) == "\U0001F600" * 100
    assert propre("\U0001F600" * 150, 200, REPLI) == "\U0001F600" * 100


def test_le_titre_n_est_jamais_filtre_mais_le_texte_propre_oui() -> None:
    assert titre("Studio.local", 200) == "Studio.local"
    assert titre("1.2.3.4", 200) == "1.2.3.4"
    assert propre("Studio.local", 200, REPLI) == REPLI
    assert propre("1.2.3.4", 200) is None


def test_le_nom_d_image_de_la_chaine_est_remplace_meme_si_le_site_l_accepte() -> None:
    """12e motif voulu (R-19) : `reco-atelier:` est le nom des images de la chaîne."""
    assert propre("reco-atelier:latest", 100, REPLI) == REPLI


def test_le_filtre_joue_sur_le_texte_coupe_celui_que_le_site_lira() -> None:
    texte = "a" * 38 + " /home/x"
    assert propre(texte, 44, REPLI) == "a" * 38 + " /home"  # « /home » sans barre finale : pas encore un chemin
    assert propre(texte, 45, REPLI) == REPLI


@pytest.mark.parametrize("valeur", [None, "", 12, ["a"], b"abc"])
def test_ce_qui_n_est_pas_un_texte_non_vide_vaut_le_repli(valeur: Any) -> None:
    assert titre(valeur, 10) is None
    assert propre(valeur, 10) is None
    assert propre(valeur, 10, REPLI) == REPLI


def test_une_moitie_de_paire_isolee_ne_fait_pas_tomber_la_coupe() -> None:
    """Texte venu de Whisper ou d'un fichier mal décodé : un substitut seul reste une unité, sans exception."""
    assert titre("a\ud800b", 3) == "a\ud800b"
    assert titre("a\ud800b", 2) == "a\ud800"  # le haut isolé n'est pas suivi d'un bas : ce n'est pas une paire
    assert titre("a\U0001F600", 2) == "a"  # une vraie paire à cheval sur la limite : ôtée en entier
    assert titre("a\U0001F600", 0) is None
