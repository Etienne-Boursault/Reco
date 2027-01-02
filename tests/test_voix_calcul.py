"""Tests de `tools/voix_calcul.py` : fenêtre, échantillons, groupes d'invités, vote par candidat (PR-VOIX, tranche A, 15/12/2026).

Sans le vrai modèle : des empreintes factices, des centres écrits en dur. Attendus écrits à la main, d'après le code de
l'essai (qui fait foi) : fenêtre de t − 1 s à t + 10 s sur le début des tranches, groupes d'invités par épisode, un candidat
par groupe. Test voisin cherché avant d'en écrire un : aucun (le module est nouveau).
"""
from __future__ import annotations

import numpy as np
import pytest

import voix_calcul as vc

KYAN, NAVO = (1.0, 0.0), (0.0, 1.0)
CENTRES = {"Kyan": np.array(KYAN), "Navo": np.array(NAVO)}
UN_GROUPE = np.array([[-1.0, -1.0]])


def _moyenne(x: np.ndarray, k: int) -> np.ndarray:
    """k-moyennes factice : k fois la moyenne des lignes reçues, non normalisée."""
    return np.tile(3 * x.mean(axis=0), (k, 1))


def test_la_fenetre_borne_le_debut_des_tranches_comme_l_essai() -> None:
    plein = vc.tranches(100, 3600)  # np.arange(99, 110, 0,75) : 15 tranches, la fin d'une tranche passe t + 10
    assert len(plein) == 15
    assert plein[0] == (99.0, 100.5) and plein[-1] == (109.5, 111.0)
    debut = vc.tranches(0, 3600)  # pas de tranche avant l'épisode
    assert len(debut) == 14 and debut[0] == (0.0, 1.5)
    fin = vc.tranches(65, 70.0)  # le début de la dernière tranche est au plus à durée − 1,5 s, borne exclue
    assert len(fin) == 6 and fin[-1] == (67.75, 69.25)
    assert vc.tranches(2000, 1000) == []


def test_les_echantillons_de_l_episode_vont_de_30_s_a_la_duree_moins_30_s() -> None:
    ech = vc.echantillons(3600)
    assert len(ech) == 354 and ech[0] == (30.0, 31.5) and ech[-1] == (3560.0, 3561.5)
    assert vc.echantillons(100) == [(30.0, 31.5), (40.0, 41.5), (50.0, 51.5), (60.0, 61.5)]
    assert vc.echantillons(60) == []


def test_les_groupes_d_invites_viennent_du_quantile_et_du_k_de_l_essai() -> None:
    angles = np.radians(np.arange(20) * 3.0)  # la ressemblance au seul centre baisse d'échantillon en échantillon
    p = np.column_stack([np.cos(angles), np.sin(angles)])
    appels = []

    def espion(x: np.ndarray, k: int) -> np.ndarray:
        appels.append((len(x), k))
        return _moyenne(x, k)

    centre = {"Kyan": np.array(KYAN)}
    groupes = vc.groupes_invites(p, centre, 0, espion)
    assert appels == [(9, 1)]  # 9 échantillons sous le quantile 0,45 (11 avec 0,55) ; k au moins 1 pour 0 invité
    assert groupes.shape == (1, 2) and np.allclose(np.linalg.norm(groupes, axis=1), 1.0)  # centres ramenés à la norme 1
    assert vc.groupes_invites(p, centre, 2, espion).shape == (2, 2) and appels[-1] == (9, 2)


def test_moins_d_echantillons_loin_que_de_groupes_leve_sans_repli_muet() -> None:
    p = np.array([KYAN] * 5)  # tous sur le centre : aucun échantillon sous le quantile
    with pytest.raises(ValueError, match="0 échantillons loin des animateurs pour 1 groupes"):
        vc.groupes_invites(p, CENTRES, 1, _moyenne)
    with pytest.raises(ValueError, match="pour 3 groupes"):
        vc.groupes_invites(np.array([KYAN] * 8 + [(-1.0, -1.0)]), CENTRES, 3, _moyenne)
    with pytest.raises(ValueError, match="0 échantillons"):
        vc.groupes_invites(np.empty((0, 2)), CENTRES, 1, _moyenne)


def test_les_huit_premieres_tranches_comptent_double_et_changent_le_gagnant() -> None:
    p = np.array([NAVO] * 8 + [KYAN] * 9)
    res = vc.voter(p, CENTRES, UN_GROUPE)
    assert res["tranches"] == 17
    assert res["votes"] == {"Kyan": 9, "Navo": 8, vc.INVITE: 0}  # en brut, Kyan gagnerait
    assert res["ponderes"] == {"Kyan": 9, "Navo": 16, vc.INVITE: 0}
    assert (res["gagnant"], res["marge"]) == ("Navo", 0.28)  # (16 - 9) / 25


def test_un_groupe_d_invites_gagne_et_s_affiche_invite() -> None:
    p = np.array([(-1.0, -1.0)] * 4 + [KYAN] * 6 + [NAVO] * 2)
    res = vc.voter(p, CENTRES, UN_GROUPE)
    assert res["votes"] == {"Kyan": 6, "Navo": 2, vc.INVITE: 4}
    assert res["ponderes"] == {"Kyan": 10, "Navo": 2, vc.INVITE: 8}  # les 8 premières : 4 invité, 4 Kyan
    assert (res["gagnant"], res["marge"]) == ("Kyan", 0.1)  # (10 - 8) / 20


def test_deux_groupes_d_invites_sont_deux_candidats_pour_le_gagnant_et_la_marge() -> None:
    centres = {"Kyan": np.array([1.0, 0, 0]), "Navo": np.array([0, 1.0, 0])}
    g1, g2 = [0, 0, 1.0], [0, 0, -1.0]
    groupes = np.array([g1, g2])
    res = vc.voter(np.array([[1.0, 0, 0]] * 4 + [g1] * 3 + [g2] * 3), centres, groupes)
    assert res["votes"] == {"Kyan": 4, "Navo": 0, vc.INVITE: 6}
    assert res["ponderes"] == {"Kyan": 8, "Navo": 0, vc.INVITE: 10}  # G1 : 6, G2 : 4 ; additionnés, ils battraient Kyan
    assert (res["gagnant"], res["marge"]) == ("Kyan", 0.1111)  # (8 - 6) / 18
    seul = vc.voter(np.array([g1] * 5 + [[1.0, 0, 0]] * 2), centres, groupes)
    assert (seul["gagnant"], seul["marge"]) == (vc.INVITE, 0.4286)  # (10 - 4) / 14


def test_une_egalite_ou_aucune_tranche_ne_donne_pas_de_gagnant() -> None:
    egalite = vc.voter(np.array([KYAN, KYAN, NAVO, NAVO]), CENTRES, UN_GROUPE)
    assert (egalite["gagnant"], egalite["marge"]) == (None, 0.0)  # écart voulu à l'essai, qui prend le premier de `argsort`
    assert egalite["ponderes"] == {"Kyan": 4, "Navo": 4, vc.INVITE: 0}
    rien = vc.voter(np.empty((0, 2)), CENTRES, UN_GROUPE)
    assert rien == {"tranches": 0, "votes": {"Kyan": 0, "Navo": 0, vc.INVITE: 0},
                    "ponderes": {"Kyan": 0, "Navo": 0, vc.INVITE: 0}, "gagnant": None, "marge": 0.0}


def test_sans_centre_d_animateur_le_calcul_leve() -> None:
    with pytest.raises(ValueError, match="références absentes"):
        vc.voter(np.array([KYAN]), {}, UN_GROUPE)
    with pytest.raises(ValueError, match="références absentes"):
        vc.groupes_invites(np.array([KYAN]), {}, 1, _moyenne)
