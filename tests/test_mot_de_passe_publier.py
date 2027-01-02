"""MDP-1 : `tools/mot_de_passe_publier.py`, l'outil qui fait la ligne du mot de passe de l'écran
« Publier » (PR-07b-2, tranche 2.1, 22/11 ; décision PR07b-D8).

Les saisies sont injectées à la place de `getpass` ; seul le premier cas paie `hashlib.scrypt`
(deux appels : la ligne, puis sa vérification).
"""
from __future__ import annotations

import pytest

import mot_de_passe_publier as outil
from review_session import MAX_CHAMP, VAR_MOT_DE_PASSE, verifier_mot_de_passe

DOUZE = "douze-signes"


def _saisies(*valeurs: str):
    restantes = list(valeurs)
    invites: list[str] = []

    def saisir(invite: str) -> str:
        invites.append(invite)
        return restantes.pop(0)

    return saisir, invites


def test_mdp1_deux_saisies_egales_de_12_signes_affichent_la_ligne_a_coller(capsys):
    saisir, invites = _saisies(DOUZE, DOUZE)
    assert outil.main(saisir) == 0
    assert len(invites) == 2
    sortie = capsys.readouterr().out
    assert sortie.startswith(f"{VAR_MOT_DE_PASSE}=scrypt:15:8:1:")
    assert "$" not in sortie, "Compose interpolerait un `$` du `.env` (D8)"
    nom, valeur = sortie.strip().split("=", 1)
    assert verifier_mot_de_passe(DOUZE, {nom: valeur}) is True


@pytest.mark.parametrize("premiere, seconde", [
    (DOUZE, DOUZE[:-1] + "x"),
    (DOUZE[:-1], DOUZE[:-1]),
])
def test_mdp1_deux_saisies_differentes_ou_de_11_signes_refusees_rien_affiche(capsys, premiere, seconde):
    saisir, _ = _saisies(premiere, seconde)
    assert outil.main(saisir) == 1
    sorties = capsys.readouterr()
    assert sorties.out == ""
    assert "refusé" in sorties.err
    assert premiere not in sorties.err and seconde not in sorties.err


def test_mdp1_un_mot_de_passe_que_la_connexion_refuserait_est_refuse_ici(capsys):
    # T1-4 : la borne est celle de la connexion (`MAX_CHAMP`, en octets UTF-8).
    trop_long = "é" * (MAX_CHAMP // 2) + "x"  # 1 025 octets
    saisir, _ = _saisies(trop_long, trop_long)
    assert outil.main(saisir) == 1
    sorties = capsys.readouterr()
    assert sorties.out == ""
    assert "refusé" in sorties.err and trop_long not in sorties.err

    juste = "é" * (MAX_CHAMP // 2)  # 1 024 octets : la connexion l'accepte
    saisir, _ = _saisies(juste, juste)
    assert outil.main(saisir) == 0
