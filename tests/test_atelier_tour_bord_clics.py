"""L'étape `bord-clics` du tour de la V2, l'application des clics « retirer ce lien » du /bord (BV-4b-1, T4 ; décision « Q-B4b-1 A »,
9/12/2026 ; plan v2 de BV-4b, § 2). La place : après `recuperer` et avant `detecter` ; relecture arrêtée (l'étape écrit des cartes sous le
verrou de la chaîne) mais seulement si la sonde `a-bord-clics` (le Python de l'étape, sur le fichier du service `bord`) trouve un clic que l'étape
écrirait : revue de BV-4b-1, tour 1, constats 2 et 8 (un `grep` de l'hôte, sur un chemin fixe, arrêtait la relecture à chaque tour dès qu'un
`retirer-lien` figurait au fichier, même interrupteur coupé ou clic déjà appliqué). Le banc rend 1 à la sonde par défaut (aucun clic à appliquer) ;
un test de l'étape la règle à 0. La décision de la sonde (interrupteur, clic appliqué ou en attente, remises illisibles) se teste en Python :
`tests/test_bord_clics_tour.py`.
Les codes de `bord_clics_tour.py` : 0 (fait, rien, ou clic en attente), 1 (écriture en panne : panne, alerte, fin du tour), 75 (verrou tenu,
relecture en marche ou garde refusée : fin du tour sans alerte). Le banc : `atelier_tour_banc.py`. Attendus en dur (F6).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from atelier_tour_banc import (
    A_BORD_CLICS,
    A_TRANSCRIRE,
    BORD_CLICS,
    DETECTER,
    GRAPHIES,
    RECUPERER,
    SONDE_V1,
    START,
    STOP,
    Tour,
    nouveau_tour,
)

PING = {"RECO_V2_PING": "http://ping.test/x"}
RETIRER = {"id": "309d1ebf73a64bae", "type": "retirer-lien", "cible": "https://mort.example.org/a"}


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def remettre(tour: Tour, *clics: dict[str, str]) -> None:
    """Un clic remis que la sonde `a-bord-clics` trouve à appliquer (le banc la règle à 0, son code « du travail »)."""
    (tour.racine / "output/bord").mkdir(parents=True, exist_ok=True)
    (tour.racine / "output/bord/remises.json").write_text(json.dumps(list(clics)), encoding="utf-8", newline="\n")
    tour.regle(A_BORD_CLICS, 0)


def test_bord_clics_un_clic_retirer_remis_tourne_apres_recuperer_et_avant_detecter_relecture_arretee(tour: Tour) -> None:
    remettre(tour, RETIRER)
    assert tour.lancer(**PING).returncode == 0
    lancements = tour.lancements()
    i = lancements.index(BORD_CLICS)
    assert lancements[i + 1:i + 3] == [SONDE_V1, DETECTER]  # juste avant `detecter` (la sonde de la V1 passe entre les deux)
    appels = tour.appels()
    i = appels.index(BORD_CLICS)
    assert appels[i - 1:i + 2] == [STOP, BORD_CLICS, START]  # la relecture est arrêtée pour lui seul
    assert "bord-clics T17 fait" in tour.decisions() and len(tour.journal("curl")) == 1  # le ping part : le tour est allé jusqu'au bout


def test_bord_clics_sans_clic_a_appliquer_l_etape_est_passee_sans_arreter_la_relecture(tour: Tour) -> None:
    """La sonde rend 1 (le défaut du banc) : interrupteur coupé, clic déjà appliqué, en attente ou d'un autre type, ou remises illisibles."""
    for _ in range(2):
        assert tour.lancer(**PING).returncode == 0
    assert BORD_CLICS not in tour.lancements() and tour.lancements().count(A_BORD_CLICS) == 1  # la sonde joue au dernier tour, l'étape jamais
    assert tour.decisions().count("bord-clics T5 rien à faire") == 2
    assert tour.appels().count(STOP) == 4  # consolider, extraire, finaliser, rapprocher : pas de cinquième arrêt pour `bord-clics`


def test_bord_clics_constat_2_des_remises_au_clic_deja_applique_n_arretent_pas_la_relecture_a_chaque_tour(tour: Tour) -> None:
    """Le fichier porte un `retirer-lien` (ce que le `grep` de l'hôte prenait pour du travail), la sonde dit qu'il n'y a rien à appliquer."""
    (tour.racine / "output/bord").mkdir(parents=True)
    (tour.racine / "output/bord/remises.json").write_text(json.dumps([RETIRER]), encoding="utf-8", newline="\n")
    for _ in range(2):
        assert tour.lancer(**PING).returncode == 0
    assert BORD_CLICS not in tour.lancements() and tour.appels().count(STOP) == 4


def test_bord_clics_une_sonde_en_panne_alerte_et_finit_le_tour(tour: Tour) -> None:
    tour.regle(A_BORD_CLICS, 2)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == ["sonde en panne : bord-clics (code 2)"]
    assert BORD_CLICS not in tour.lancements() and DETECTER not in tour.lancements()


def test_bord_clics_un_75_le_verrou_est_tenu_le_tour_finit_sans_alerte_ni_ping_et_le_tour_suivant_reprend(tour: Tour) -> None:
    remettre(tour, RETIRER)
    tour.regle(BORD_CLICS, 75)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes(), tour.journal("curl")) == (0, [], [])
    assert "bord-clics T13 verrou pris (étape, code 75) : fin du tour" in tour.decisions()
    assert DETECTER not in tour.lancements() and tour.appels()[-2:] == [BORD_CLICS, START]  # la relecture est relancée
    assert json.loads((tour.racine / "output/bord/remises.json").read_text(encoding="utf-8")) == [RETIRER]  # le clic reste remis


def test_bord_clics_un_1_alerte_et_finit_le_tour_sans_les_etapes_suivantes(tour: Tour) -> None:
    remettre(tour, RETIRER)
    tour.regle(BORD_CLICS, 1)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == ["bord-clics en échec (code 1)"]
    assert "bord-clics T14 en échec (code 1) : fin du tour" in tour.decisions()
    assert DETECTER not in tour.lancements() and GRAPHIES not in tour.lancements()
    assert tour.appels()[-2:] == [BORD_CLICS, START]


def test_bord_clics_l_etape_ne_passe_pas_avant_la_recuperation_et_la_suit_dans_le_journal(tour: Tour) -> None:
    remettre(tour, RETIRER)
    tour.blocage()  # `recuperer` n'est pas « rien à faire » : il tourne, et `bord-clics` vient après lui
    tour.lancer()
    lancements = tour.lancements()
    assert lancements.index(RECUPERER) < lancements.index(BORD_CLICS) < lancements.index(DETECTER)
    assert A_TRANSCRIRE in tour.appels()  # le tour est allé plus loin


def _passage_note(tour: Tour) -> dict[str, list[str]]:
    lignes = (tour.racine / "output/tour/passages.jsonl").read_text(encoding="utf-8").splitlines()
    return json.loads(lignes[-1])


def test_bord_clics_constat_5_un_75_n_est_pas_un_passage_ou_l_etape_a_juge(tour: Tour) -> None:
    """Revue de BV-4b-1, tour 1, constat 5 : l'alerte « sans suite » de `bord_envoi` compte les passages où `bord-clics` a tourné ; un 75 n'a rien jugé."""
    remettre(tour, RETIRER)
    tour.regle(BORD_CLICS, 75)
    tour.lancer(**PING)
    passage = _passage_note(tour)
    assert "bord-clics" not in passage["lancees"] and passage["echecs"] == []  # ni lancée (rien jugé) ni échec (aucune alerte)


def test_bord_clics_constat_5_un_passage_qui_a_juge_reste_note_lancee(tour: Tour) -> None:
    remettre(tour, RETIRER)
    tour.lancer(**PING)
    assert "bord-clics" in _passage_note(tour)["lancees"]


def test_bord_clics_constat_7_remises_illisibles_un_3_est_une_note_une_alerte_une_fois_et_le_tour_va_jusqu_au_ping(tour: Tour) -> None:
    """Revue de BV-4b-1, tour 2, constat 7 : la sonde (code 0 pour des remises illisibles) lance l'étape, qui rend 3 ; comme `graphies`, une note, une alerte
    par motif, et le tour continue. Le grep de l'hôte alertait ; la sonde Python avait rendu `[]` en silence."""
    remettre(tour, RETIRER)
    tour.regle(BORD_CLICS, 3)
    r = tour.lancer(**PING)
    assert (r.returncode, tour.alertes()) == (0, ["bord-clics : lecture ratée (code 3)"])
    assert "bord-clics T14 lecture ratée (code 3) : noté, le tour continue" in tour.decisions()
    assert DETECTER in tour.lancements() and len(tour.journal("curl")) == 2  # l'alerte, puis le ping
    assert tour.lancer(**PING).returncode == 0 and tour.alertes() == ["bord-clics : lecture ratée (code 3)"]  # une fois par motif


def test_bord_clics_constat_7_la_sonde_qui_ne_trouve_plus_rien_leve_l_alerte_de_lecture_ratee(tour: Tour) -> None:
    remettre(tour, RETIRER)
    tour.regle(BORD_CLICS, 3)
    tour.lancer(**PING)
    assert tour.alertes() == ["bord-clics : lecture ratée (code 3)"]
    tour.regle(A_BORD_CLICS, 1)  # les remises sont redevenues lisibles et sans clic à juger
    tour.lancer(**PING)
    tour.regle(A_BORD_CLICS, 0)
    tour.regle(BORD_CLICS, 3)
    tour.lancer(**PING)
    assert tour.alertes().count("bord-clics : lecture ratée (code 3)") == 2  # l'alerte avait été levée : elle repart


def test_bord_clics_constat_7_une_etape_qui_rend_0_apres_un_3_leve_l_alerte_de_lecture_ratee(tour: Tour) -> None:
    """BV-4b-1, mutation P144 : le succès de l'étape (branche `fait`) lève aussi l'alerte « lecture ratée » ; le 3 suivant l'alerte de nouveau."""
    remettre(tour, RETIRER)
    tour.regle(BORD_CLICS, 3)
    tour.lancer(**PING)
    assert tour.alertes() == ["bord-clics : lecture ratée (code 3)"]
    tour.regle(BORD_CLICS, 0)  # les remises se lisent de nouveau : l'étape va au bout (sonde à 0 : un clic reste à juger)
    tour.lancer(**PING)
    assert "bord-clics T17 fait" in tour.decisions()
    tour.regle(BORD_CLICS, 3)
    tour.lancer(**PING)
    assert tour.alertes().count("bord-clics : lecture ratée (code 3)") == 2  # l'alerte avait été levée par le succès : elle repart


def test_bord_clics_constat_7_un_2_de_l_etape_reste_une_panne(tour: Tour) -> None:
    remettre(tour, RETIRER)
    tour.regle(BORD_CLICS, 2)
    r = tour.lancer(**PING)
    assert r.returncode == 5 and tour.alertes() == ["bord-clics en échec (code 2)"]
