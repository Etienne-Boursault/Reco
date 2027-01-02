"""Les deux règles d'auteur du dépôt jouées sur les mêmes cas (F2 : une règle, une fonction, ou une table qui les compare).

`boutique_matching.auteur_correspond` (livres, découpage symétrique sur la virgule) et `youtube_videos.est_l_auteur`
(chaînes de vidéo et interprètes de `billets_ticketac`, publique depuis la PR 5 ; nom entier ou nom de deux mots au
moins) répondent à deux questions voisines. Les attendus sont écrits
en dur, relevés une fois sur les vraies fonctions (14/12/2026) et relus à la main. Les deux écarts voulus sont marqués :
la fiche d'un livre à quatre mains nomme ses auteurs d'un bloc, alors qu'une chaîne YouTube d'un seul mot (« Navo ») est
une partie trop courte pour être sûre (revue du 14/12/2026). Mutation : rendre l'une des règles plus souple ou plus
stricte change une ligne de la table, rouge ici.
"""
from __future__ import annotations

import pytest

import youtube_videos
from boutique_matching import auteur_correspond

# (nom d'auteur côté source, créateur de la carte, règle des livres, règle de YouTube)
CAS = [
    ("Simon", "Simon & Garfunkel", False, False),
    ("Simon & Garfunkel", "Simon & Garfunkel", True, True),
    ("Kyan Khojandi", "Kyan Khojandi, Navo", True, True),
    ("Eric Emmanuel Schmitt", "Éric-Emmanuel Schmitt", True, True),
    ("Éric Schmitt", "Éric-Emmanuel Schmitt", False, False),
    ("Pierre Martin", "Éric-Emmanuel Schmitt", False, False),
    ("Pierre Martin", "Paul Martin", False, False),
    ("Yassir", "Yassir", True, True),  # un créateur d'un seul mot reste reconnu par son nom entier (interprète Ticketac)
    # écarts voulus : livre à quatre mains, nom d'un seul mot
    ("Navo", "Kyan Khojandi, Navo", True, False),
    ("Bruno Muschio, Kyan Khojandi", "Kyan Khojandi, Navo", True, False),
]


@pytest.mark.parametrize(("source", "createur", "livres", "youtube"), CAS)
def test_les_deux_regles_d_auteur_sur_les_memes_cas(source, createur, livres, youtube):
    assert auteur_correspond([source], createur) is livres
    assert youtube_videos.est_l_auteur(source, youtube_videos.noms_de_l_auteur(createur)) is youtube
