"""TOUR-26 : chaque alerte « une fois par motif » du tour repart après la fin de l'incident (PR-ATELIER, revue 1 de la partie C,
T1-1 ; ATELIER-D14, D15 ; F10). Pour chaque motif : un incident, son alerte ; sa fin ; un second incident, une seconde alerte.
Avant la correction, seuls les motifs que `tour-v2.sh` levait à la main repartaient ; les autres (la V1 qui attend, la
récupération qui attend, la relecture trouvée arrêtée, Docker muet, l'heure illisible, le verrou du tour, la transcription
jamais possible, la relecture non arrêtée) se taisaient pour toujours. Le banc : `atelier_tour_banc.py`. Attendus en dur (F6).
La table des motifs, de leur pose et de leur levée : le journal de la revue 1 de la partie C, lot A (T1-1).
"""
from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest

from atelier_tour_banc import A_TRANSCRIRE, SONDE_V1, TREIZE_H, TROIS, Tour, l2_tenu, nouveau_tour

DEUX = "2 épisode(s) à transcrire."


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


def six_tours(tour: Tour, **plus: str) -> None:
    for _ in range(6):
        tour.lancer(**plus)


def v1_attend(tour: Tour) -> None:
    tour.regle(SONDE_V1, 0)
    six_tours(tour)


def v1_n_attend_plus(tour: Tour) -> None:
    tour.regle(SONDE_V1, 1)
    tour.lancer()


def recuperation_attend(tour: Tour) -> None:
    tour.blocage()
    tour.regle(SONDE_V1, 75)  # la V1 tourne : chaque tour finit tôt, et le compte se tient en fin de tour
    six_tours(tour)


def recuperation_finie(tour: Tour) -> None:
    (tour.racine / "publication/RECUPERATION-EN-ATTENTE").unlink()
    tour.lancer()


def transcription_n_avance_pas(tour: Tour) -> None:
    tour.regles[A_TRANSCRIRE] = {"sorties": [TROIS]}  # `a-transcrire` annonce toujours 3 épisodes
    six_tours(tour)


def transcription_avance(tour: Tour) -> None:
    tour.regle(A_TRANSCRIRE, 0, sorties=(TROIS, DEUX))
    tour.lancer()


def relecture_arretee(tour: Tour) -> None:
    tour.lancer(FAUX_SORTIE_compose_ps="")


def relecture_en_marche(tour: Tour) -> None:
    tour.lancer()


def docker_muet(tour: Tour) -> None:
    tour.lancer(FAUX_compose_ps="125")


def heure_illisible(tour: Tour) -> None:
    tour.lancer(RECO_HORAIRE_MAINTENANT="pas une heure")


def verrou_du_tour_illisible(tour: Tour) -> None:
    (tour.racine / "verrous/tour.lock").unlink(missing_ok=True)  # le tour d'avant l'a créé
    (tour.racine / "verrous/tour.lock").mkdir()
    tour.lancer()


def verrou_du_tour_lisible(tour: Tour) -> None:
    (tour.racine / "verrous/tour.lock").rmdir()
    tour.lancer()


def flock_en_erreur(tour: Tour) -> None:
    (tour.d / "bin/flock").write_text("#!/bin/sh\nexit 1\n", encoding="utf-8", newline="\n")
    (tour.d / "bin/flock").chmod(0o755)
    tour.lancer()


def flock_en_marche(tour: Tour) -> None:
    (tour.d / "bin/flock").unlink()
    tour.lancer()


def transcription_jamais_possible(tour: Tour) -> None:
    (tour.racine / "output/tour/durees.json").write_text('{"transcrire": [4500]}', encoding="utf-8", newline="\n")
    tour.lancer(RECO_HORAIRE_MAINTENANT=TREIZE_H)


def transcription_possible(tour: Tour) -> None:
    (tour.racine / "output/tour/durees.json").write_text('{"transcrire": [600]}', encoding="utf-8", newline="\n")
    tour.lancer(RECO_HORAIRE_MAINTENANT=TREIZE_H)


def relecture_non_arretee(tour: Tour) -> None:
    tour.lancer(FAUX_compose_stop="1")


def sonde_de_la_v1_en_panne(tour: Tour) -> None:
    tour.regle(SONDE_V1, 2)
    tour.lancer()


def sonde_de_la_v1_repond_oui(tour: Tour) -> None:
    tour.regle(SONDE_V1, 0)  # la sonde a répondu : la V1 a un épisode à transcrire (T9) ; ce n'est plus une panne
    tour.lancer()


def relecture_non_relancee(tour: Tour) -> None:
    tour.lancer(FAUX_compose_start="1")


def dans_une_fenetre_de_la_v1(tour: Tour) -> None:
    tour.lancer(RECO_HORAIRE_MAINTENANT="2026-11-27T11:05:00+01:00")  # un vendredi, dans la fenêtre : T2 finit le tour


def l2_pris_par_un_autre(tour: Tour) -> None:
    (tour.racine / "verrous/tour.lock").rmdir()  # le dossier de l'incident ; le faux autre tour recrée le fichier
    with l2_tenu(tour):
        tour.lancer()  # T3 : le tour s'arrête sans alerte


def l2_pris_apres_un_flock_en_erreur(tour: Tour) -> None:
    (tour.d / "bin/flock").unlink()  # le vrai `flock` revient ; le fichier du verrou existe déjà
    with l2_tenu(tour):
        tour.lancer()  # T3 : le tour s'arrête sans alerte


def plus_rien_a_transcrire(tour: Tour) -> None:
    tour.regle(A_TRANSCRIRE, 1, sorties=("0 épisode(s) à transcrire.",))
    tour.lancer()


CAS: list[tuple[str, str, Callable[[Tour], None], Callable[[Tour], None]]] = [
    # (id, début du message d'alerte, l'incident, sa fin) ; chaque fin est un tour qui finit avant T18 quand elle le peut
    ("v1-attend", "la V1 attend une transcription", v1_attend, v1_n_attend_plus),
    ("sonde-v1-en-panne", "sonde de la V1 en panne", sonde_de_la_v1_en_panne, sonde_de_la_v1_repond_oui),
    ("recuperation", "la récupération (RECUPERATION-EN-ATTENTE) attend", recuperation_attend, recuperation_finie),
    ("transcription-sans-avance", "la transcription n'avance pas", transcription_n_avance_pas, transcription_avance),
    ("relecture-arretee", "relecture trouvée arrêtée, relancée", relecture_arretee, relecture_en_marche),
    ("docker-muet", "Docker ne répond pas (relecture)", docker_muet, relecture_en_marche),
    ("transcription-sans-travail", "la transcription n'avance pas", transcription_n_avance_pas, plus_rien_a_transcrire),
    ("heure-illisible", "heure illisible", heure_illisible, relecture_en_marche),
    ("heure-illisible-puis-fenetre", "heure illisible", heure_illisible, dans_une_fenetre_de_la_v1),
    ("verrou-illisible", "verrou du tour impossible à ouvrir", verrou_du_tour_illisible, verrou_du_tour_lisible),
    ("verrou-illisible-puis-l2-pris", "verrou du tour impossible à ouvrir", verrou_du_tour_illisible, l2_pris_par_un_autre),
    ("flock-en-erreur", "flock du tour en erreur", flock_en_erreur, flock_en_marche),
    ("flock-en-erreur-puis-l2-pris", "flock du tour en erreur", flock_en_erreur, l2_pris_apres_un_flock_en_erreur),
    ("docker-muet-puis-relecture-arretee", "Docker ne répond pas (relecture)", docker_muet, relecture_arretee),
    ("transcrire-ne-tient-plus", "transcrire ne tient plus avant la V1", transcription_jamais_possible, transcription_possible),
    ("relecture-non-arretee", "relecture non arrêtée", relecture_non_arretee, transcription_avance),
    ("relecture-non-relancee", "relecture non relancée", relecture_non_relancee, transcription_avance),
]


@pytest.mark.parametrize("debut, incident, fin", [c[1:] for c in CAS], ids=[c[0] for c in CAS])
def test_tour26_une_alerte_repart_apres_la_fin_de_l_incident(tour: Tour, debut: str, incident: Callable[[Tour], None],
                                                              fin: Callable[[Tour], None]) -> None:
    incident(tour)
    assert sum(a.startswith(debut) for a in tour.alertes()) == 1
    fin(tour)
    assert sum(a.startswith(debut) for a in tour.alertes()) == 1  # la fin de l'incident n'alerte pas
    incident(tour)
    assert sum(a.startswith(debut) for a in tour.alertes()) == 2
