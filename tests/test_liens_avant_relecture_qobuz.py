"""La notification d'avant la relecture dit les adresses Qobuz étrangères que la passe musique a posées.

PR 6b, tour 1, constat 4 (26/12/2026) : c'est la passe d'avant la relecture, pas la finalisation, qui pose presque toutes
ces adresses ; la ligne « Qobuz : N adresses étrangères posées » y paraît par la même fonction que la finalisation
(`finalisation_message.ligne_etrangeres`, F2). Fichier à part : `tests/test_liens_avant_relecture.py` atteint déjà
le plafond de 500 lignes ; il en fournit les fixtures et les doublures. Le cas des règles actives est dans
`tests/test_chercher_liens_regles.py`.
"""
from __future__ import annotations

import liens_avant_relecture as lar
import music_links_report as rep
from test_liens_avant_relecture import (  # noqa: F401
    APPLE,
    GUID,
    SOURCE,
    _episode,
    _reco,
    corpus,
    passe_ajoute,
)


def passe_rapporte(passe, rapport):
    """Doublure de la passe musique : fait `passe`, puis rend le rapport de `music_links_report` (comme `run`)."""
    def rapportee(source_id, ids):
        passe(source_id, ids)
        return rapport
    return rapportee


def _etrangeres(*details):
    rapport = rep.Report()
    rapport.qobuz_etrangeres += [rep.AdresseEtrangere(f"r-{i}", f"Titre r-{i}", f"https://www.qobuz.com/gb-en/album/a/id{i}", d)
                                 for i, d in enumerate(details, start=1)]
    return rapport


def test_chercher_dit_les_adresses_etrangeres_que_la_passe_musique_a_posees(corpus, tmp_path):  # noqa: F811
    """F8 : trois cartes touchées, deux adresses étrangères. Mutation : ne pas lire `qobuz_etrangeres` du rapport."""
    _episode(tmp_path, GUID)
    for rid in ("r-1", "r-2", "r-3"):
        _reco(corpus, rid)
    inbox: list[str] = []
    rapport = _etrangeres("titre de la page française différent", "page française non lue : refus")

    lar.chercher(SOURCE, inbox.append, {"extracted": [GUID]}, passes=[("musique", passe_rapporte(passe_ajoute(APPLE), rapport))])

    assert inbox == [("🔗 « Épisode yt-1 » : 3 lien(s) trouvé(s) avant la relecture.\n"
                      "Qobuz : 2 adresses étrangères posées : page française non lue : refus (1), "
                      "titre de la page française différent (1).")]


def test_chercher_sans_adresse_etrangere_le_message_est_celui_d_avant(corpus, tmp_path):  # noqa: F811
    _episode(tmp_path, GUID)
    _reco(corpus, "r-1")
    inbox: list[str] = []

    lar.chercher(SOURCE, inbox.append, {"extracted": [GUID]}, passes=[("musique", passe_rapporte(passe_ajoute(APPLE), _etrangeres()))])

    assert inbox == ["🔗 « Épisode yt-1 » : 1 lien(s) trouvé(s) avant la relecture."]
