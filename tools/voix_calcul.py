"""voix_calcul.py — qui parle autour d'un horodatage : le calcul de la méthode A de l'essai (PR-VOIX, tranche A, 15/12/2026).

Demande d'Étienne du 14/12/2026 (« il faut vérifier et si c'est bon, tu l'implémentes », VOIX-V2). Numpy seul : le modèle
(`plongeur`, des tranches vers des empreintes) et les k-moyennes (`kmeans`) sont passés par l'appelant, pour que le calcul se
teste en CI et à l'avant-fusion sans torch (remarque 12 du journal du plan). Aucun nom de personne ici : les centres des
animateurs viennent des références (`output/voix/references/`, tranche B). Corrigé le 15/12/2026 sur le code de l'essai, qui
fait foi (ses chiffres sont ceux qu'on a vérifiés) :
- les groupes d'invités se calculent **une fois par épisode** (`groupes_invites`), par k-moyennes sur des échantillons de tout
  l'épisode (une tranche toutes les 10 s, de 30 s à la durée moins 30 s), parmi ceux qui ressemblent le moins aux animateurs
  (sous le quantile 0,45) ; k = nombre de `guests`, au moins 1 ;
- la fenêtre de chaque carte va de t − 1 s à t + 10 s : la borne porte sur le **début** de chaque tranche de 1,5 s (au plus
  durée − 1,5 s, strictement avant t + 10), soit 15 tranches en plein épisode ;
- chaque groupe d'invités est un candidat distinct (G1, G2…) : gagnant et marge se comptent groupe par groupe ; ce n'est
  qu'à la fin que le gagnant `Gi` s'affiche « invité ». Les tranches des 8 premières comptent double ; la marge est l'écart du
  premier au second, rapporté au total pondéré.

Écart voulu à l'essai : à égalité du premier et du second, l'essai prend le premier de `argsort` avec une marge de 0 ; ici le
gagnant est `None` (la carte affichera « ne sait pas »). C'est un choix d'affichage, gardé par le coordinateur.
"""
from __future__ import annotations

from collections.abc import Callable, Sequence

import numpy as np

TRANCHE_S = 1.5
PAS_S = 0.75
AVANT_S = 1.0
APRES_S = 10.0
PAS_ECHANTILLONS_S = 10.0
BORD_ECHANTILLONS_S = 30.0
QUANTILE = 0.45
NB_TRANCHES_DOUBLES = 8
POIDS_DEBUT = 2
INVITE = "invité"  # étiquette commune des groupes d'invités : jamais un nom (réserve 3)


def _debuts(debut: float, fin: float, pas: float) -> list[tuple[float, float]]:
    """Les tranches (début, fin) dont le début est dans [debut, fin[ (comme `np.arange`)."""
    sortie, i = [], 0
    while debut + i * pas < fin:
        sortie.append((debut + i * pas, debut + i * pas + TRANCHE_S))
        i += 1
    return sortie


def tranches(t: int, duree: float) -> list[tuple[float, float]]:
    """Les tranches (début, fin) en secondes autour de `t` : leur début va de t − 1 s (0 au plus tôt) à t + 10 s exclu, et
    jamais au-delà de durée − 1,5 s, pour que la dernière tranche finisse avec l'épisode."""
    return _debuts(max(0.0, t - AVANT_S), min(duree - TRANCHE_S, t + APRES_S), PAS_S)


def echantillons(duree: float) -> list[tuple[float, float]]:
    """Une tranche toutes les 10 s, de 30 s à la durée moins 30 s : de quoi trouver les groupes d'invités de l'épisode."""
    return _debuts(BORD_ECHANTILLONS_S, duree - BORD_ECHANTILLONS_S, PAS_ECHANTILLONS_S)


def _unitaires(m: np.ndarray) -> np.ndarray:
    return m / np.linalg.norm(m, axis=1, keepdims=True)


def _centres(centres: dict[str, np.ndarray]) -> np.ndarray:
    if not centres:
        raise ValueError("voix : aucun centre d'animateur (références absentes)")  # F4 : jamais un défaut muet
    return _unitaires(np.array(list(centres.values()), dtype=float))


def vide(noms: Sequence[str]) -> dict:
    """Le résultat sans tranche : égalité à zéro, aucun gagnant."""
    zeros = dict.fromkeys([*noms, INVITE], 0)
    return {"tranches": 0, "votes": dict(zeros), "ponderes": dict(zeros), "gagnant": None, "marge": 0.0}


def groupes_invites(plongements: np.ndarray, centres: dict[str, np.ndarray], nb_invites: int,
                    kmeans: Callable[[np.ndarray, int], np.ndarray]) -> np.ndarray:
    """Les k centres d'invités de l'épisode, de norme 1 : `plongements` sont ceux de `echantillons(duree)`, `nb_invites` le
    nombre de `guests`. `kmeans(X, k)` est déterministe (l'appelant fixe sa graine). Moins de tranches éloignées que de
    groupes : `ValueError` (F4), jamais un k réduit en silence."""
    c = _centres(centres)
    p = _unitaires(np.asarray(plongements, dtype=float)) if len(plongements) else np.empty((0, c.shape[1]))
    hote = (p @ c.T).max(axis=1) if len(p) else np.empty(0)
    loin = p[hote < np.quantile(hote, QUANTILE)] if len(p) else p
    k = max(1, nb_invites)
    if len(loin) < k:
        raise ValueError(f"voix : {len(loin)} échantillons loin des animateurs pour {k} groupes d'invités")
    return _unitaires(np.asarray(kmeans(loin, k), dtype=float))


def voter(plongements: np.ndarray, centres: dict[str, np.ndarray], groupes: np.ndarray) -> dict:
    """Vote des tranches d'une carte : `plongements` (n, d), `centres` des animateurs, `groupes` d'invités de l'épisode.

    Chaque groupe est un candidat ; `votes` et `ponderes` gardent « invité » en somme, pour l'affichage. Un gagnant `None`
    dit une égalité du premier et du second, ou aucune tranche."""
    noms = list(centres)
    c = _centres(centres)
    if len(plongements) == 0:
        return vide(noms)
    p = _unitaires(np.asarray(plongements, dtype=float))
    etiquettes = [*noms, *[INVITE] * len(groupes)]
    if len(groupes):
        c = np.vstack([c, _unitaires(np.asarray(groupes, dtype=float))])
    choix = (p @ c.T).argmax(axis=1)
    poids = np.where(np.arange(len(p)) < NB_TRANCHES_DOUBLES, POIDS_DEBUT, 1)
    bruts = np.bincount(choix, minlength=len(c))
    ponderes = np.bincount(choix, weights=poids, minlength=len(c)).astype(int)
    res = vide(noms)
    res["tranches"] = len(p)
    for e, brut, pondere in zip(etiquettes, bruts, ponderes, strict=True):
        res["votes"][e] += int(brut)
        res["ponderes"][e] += int(pondere)
    ordre = np.argsort(-ponderes, kind="stable")
    premier, second = ponderes[ordre[0]], (ponderes[ordre[1]] if len(ordre) > 1 else 0)
    if premier > second:
        res["gagnant"], res["marge"] = etiquettes[ordre[0]], round(float((premier - second) / ponderes.sum()), 4)
    return res
