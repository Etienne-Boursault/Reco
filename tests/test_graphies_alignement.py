"""Le registre des graphies est alimenté après l'alignement des fiches, et seulement si la finalisation réussit
(R6, revue, tour 1, RV1-3 et RV1-4 ; décision R6 A d'Étienne, 2026-11-27).

`noter_episode` passait avant les requalifications et l'alignement : une finalisation refusée ensuite comptait déjà ses
corrections, et il comparait le brouillon à la carte d'avant l'alignement, alors que `rattraper` lit la carte d'après.
Depuis RV3-1 (tour 3), la chaîne appelle `publier_episode.noter_graphies` après l'inscription de l'épisode (`test_graphies_chaine.py`) :
ici on la joue après `finaliser()`, sur les cartes que l'alignement vient de relire.
Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py`.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

import graphies
import publier_episode
import rattachement_relecture as rr
from test_rattachement_relecture import (  # noqa: F401
    GUID,
    SOURCE,
    carte,
    commiter,
    depot,
    ecrire,
    fiche,
    finaliser,
    lire,
)
from test_rattachement_reprise import panne_d_ecriture


def _brouillon(carte_finale: dict, **champs) -> None:
    """Le brouillon de la carte tel que l'extraction l'avait gardé, avant la relecture."""
    graphies.garder_brouillon(SOURCE, {**carte_finale, "status": "draft", **champs})


def test_une_finalisation_qui_echoue_ne_touche_pas_au_registre(depot, monkeypatch):
    fiche(depot, "aaaa0001", titre="Autre", createur=None)
    commiter(depot)
    p_8 = carte(depot, "ubm-8", titre="Dune", createur=None, rattachement={"oeuvre": rr.NOUVELLE})
    carte(depot, "ubm-9", titre="DUNE", createur=None, types=("film", "livre"), rattachement={"oeuvre": rr.NOUVELLE})
    _brouillon(lire(p_8), title="Dunne")
    panne_d_ecriture(monkeypatch)
    assert finaliser().refused
    assert graphies.charger() == []  # l'épisode n'est pas finalisé : ses corrections ne sont pas comptées


def test_une_carte_alignee_sur_sa_fiche_apprend_la_graphie_de_la_fiche(depot):
    p_f = fiche(depot, "aaaa0001")
    ecrire(p_f, {**lire(p_f), "aliases": ["Mr Nobodi"]})  # un autre nom de la fiche : la carte prend son titre à l'alignement
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Mr Nobodi", createur=None, rattachement={"oeuvre": "aaaa0001"})
    _brouillon(lire(p_9))
    assert not finaliser().refused
    publier_episode.noter_graphies(SOURCE, GUID)  # ce que la chaîne fait une fois l'épisode inscrit finalisé
    assert lire(p_9)["title"] == "Mr. Nobody"  # la carte a pris le titre de la fiche
    assert [(e["fausse"], e["juste"]) for e in graphies.charger()] == [("Nobodi", "Nobody")]
