"""L'étape `voix` du tour de la V2 (PR-VOIX, tranche C2 ; plan du 14/12/2026, § 3, table d'états de l'étape ; journal du plan, remarques 7 et 8).
Elle suit `sorties` et précède `graphies` (une panne de `graphies` peut durer 30 jours). Les codes de `voix_tour.py` : 0 fait, 4 une note
(alerte « voix : lecture ratée » une fois, le tour va jusqu'au ping), 75 verrou tenu, tout autre code une panne, le 3 d'`entree.sh` compris
(verrou de la V1 absent : ce n'est pas un épisode sauté). Image absente : une note et une alerte, jamais une panne. Même forme que
`test_atelier_tour_graphies.py` (le voisin étendu : la note d'une étape par un code propre) et `test_atelier_tour_sorties.py` (une étape placée
avant `graphies`). Le banc : `atelier_tour_banc.py`. Attendus en dur (F6).
"""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_tour_banc import (
    A_SORTIES,
    A_VOIX,
    GRAPHIES,
    IMAGE_VOIX,
    SONDE_V1,
    VOIX,
    Tour,
    nouveau_tour,
)

PING = {"RECO_V2_PING": "http://ping.test/x"}
NOTE = "voix : lecture ratée (code 4)"
IMAGE_ABSENTE = "voix : image absente, redéployer (l'interrupteur RECO_VOIX est à 1, l'image reco-v2-voix n'est pas construite)"
SANS_IMAGE = {"FAUX_image": "1"}  # `docker image inspect` rend 1 : l'image n'existe pas


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def test_voix_un_travail_tourne_apres_sorties_et_avant_graphies_l_image_est_vue_avant_la_marge_et_la_relecture_reste_ouverte(tour: Tour) -> None:
    tour.regle(A_VOIX, 0)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes()) == (0, [])
    # sonde, puis l'image, puis la sonde de la V1 (T9), l'étape dans le service `voix` (premier mot de la commande), puis `graphies` ; ni arrêt ni relance
    assert tour.appels()[-7:] == [A_SORTIES, A_VOIX, IMAGE_VOIX, SONDE_V1, VOIX, SONDE_V1, GRAPHIES]
    assert "voix T17 fait" in tour.decisions() and len(tour.journal("curl")) == 1  # le ping part : le tour est allé jusqu'au bout


def test_voix_la_sonde_qui_repond_rien_passe_l_etape_sans_chercher_l_image(tour: Tour) -> None:
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes()) == (0, [])
    assert "voix T5 rien à faire" in tour.decisions() and VOIX not in tour.lancements()
    assert [a for a in tour.appels() if a.startswith("image ")] == []  # interrupteur coupé : aucune image n'est cherchée


def test_voix_une_sonde_en_panne_arrete_le_tour_avant_l_etape_et_alerte(tour: Tour) -> None:
    tour.regle(A_VOIX, 2)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == ["sonde en panne : voix (code 2)"]
    assert VOIX not in tour.lancements() and GRAPHIES not in tour.lancements()


def test_voix_un_4_est_une_note_une_alerte_une_fois_et_le_tour_va_jusqu_au_ping(tour: Tour) -> None:
    """`voix_tour.py` rend 4 quand un épisode est sauté (fichier illisible, références ou modèle absents) : rien d'irréversible, `graphies` tourne."""
    tour.regle(A_VOIX, 0)
    tour.regle(VOIX, 4)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes()) == (0, [NOTE])
    assert "voix T14 lecture ratée (code 4) : noté, le tour continue" in tour.decisions()
    assert len(tour.journal("curl")) == 2 and tour.decisions()[-1] == "tour T18 fin du tour"  # l'alerte, puis le ping
    assert tour.lancements()[-1] == GRAPHIES and tour.lancements()[-3] == VOIX
    assert tour.lancer(**PING).returncode == 0 and tour.alertes() == [NOTE]  # le tour suivant se tait : une fois par motif


@pytest.mark.parametrize("code", [1, 2, 3, 5], ids=["brut", "exception", "entree-sh", "autre"])
def test_voix_tout_autre_code_est_une_panne_le_3_d_entree_sh_compris(tour: Tour, code: int) -> None:
    """Le 3 d'`entree.sh` (verrou de la V1 absent ou monté de travers) n'est pas un épisode sauté : alerte « en échec », fin du tour, pas de `graphies` ni de ping."""
    tour.regle(A_VOIX, 0)
    tour.regle(VOIX, code)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == [f"voix en échec (code {code})"]
    assert f"voix T14 en échec (code {code}) : fin du tour" in tour.decisions()
    assert GRAPHIES not in tour.lancements() and len(tour.journal("curl")) == 1  # l'alerte seule, pas de ping


def test_voix_un_75_le_verrou_est_tenu_le_tour_finit_sans_alerte_ni_ping(tour: Tour) -> None:
    tour.regle(A_VOIX, 0)
    tour.regle(VOIX, 75)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes(), tour.journal("curl")) == (0, [], [])
    assert "voix T13 verrou pris (étape, code 75) : fin du tour" in tour.decisions() and GRAPHIES not in tour.lancements()


def test_voix_une_image_absente_est_une_note_une_alerte_une_fois_et_graphies_tourne(tour: Tour) -> None:
    """L'interrupteur `RECO_VOIX` est mis sans redéploiement : `docker compose run` échouerait (code 1, une panne qui finirait le tour avant `graphies`)."""
    tour.regle(A_VOIX, 0)
    r = tour.lancer(**PING, **SANS_IMAGE)
    assert (r.returncode, tour.alertes()) == (0, [IMAGE_ABSENTE])
    assert "voix T8 image reco-v2-voix absente : noté, le tour continue" in tour.decisions()
    assert VOIX not in tour.lancements() and tour.lancements()[-1] == GRAPHIES and len(tour.journal("curl")) == 2  # l'alerte, puis le ping
    assert tour.lancer(**PING, **SANS_IMAGE).returncode == 0 and tour.alertes() == [IMAGE_ABSENTE]  # une fois par motif


def test_voix_une_image_redevenue_presente_leve_l_alerte_et_une_nouvelle_absence_alerte_de_nouveau(tour: Tour) -> None:
    tour.regle(A_VOIX, 0)
    tour.lancer(**PING, **SANS_IMAGE)
    assert tour.lancer(**PING).returncode == 0 and VOIX in tour.lancements()  # l'image est là : l'étape tourne
    tour.lancer(**PING, **SANS_IMAGE)
    assert tour.alertes() == [IMAGE_ABSENTE, IMAGE_ABSENTE]
