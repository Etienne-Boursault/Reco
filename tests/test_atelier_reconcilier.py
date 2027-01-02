"""REC-1 et REC-2 : la réconciliation lancée à la main, `deploy/venus-v2/reconcilier-v2.sh` (PR-ATELIER, plan du 25/11/2026, tranche
C3a ; § 3.4, lignes « réconciliation » et « confirmation » ; § 3.5, P5 ; ATELIER-D3, D6, D13, PRIMP-D31). Le banc du tour
(`atelier_tour_banc.py` : faux `docker`, `git`, `curl`, `python3`, l'heure par `RECO_HORAIRE_MAINTENANT`, vrais `flock`) joue le
script en entier. La fonction commune `reconcilier_lancer` a ses tests à part (`test_atelier_commun_reconcilier.py`, CMN-10).
Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

from pathlib import Path

import pytest

from atelier_tour_banc import (
    RECONCILIER,
    SONDE_V1,
    START,
    STOP,
    Tour,
    l2_tenu,
    nouveau_tour,
)
from test_atelier_commun import CRONTAB_V1, HOTE

SCRIPT = HOTE / "reconcilier-v2.sh"
VENDREDI_11H05 = "2026-11-27T11:05:00+01:00"  # dans la fenêtre du vendredi de la V1 (*/10 11-16)
TROIS_H_47 = "2026-11-24T03:47:00+01:00"  # un mardi ; la V1 repasse à 4 h 05, dans 18 min : 20 min de marge ne tiennent pas, 15 oui
CONFIRMER = "etape-publieur node scripts/publieur-sous-verrou.ts --python tools/reconcilier_confirmer.py --source un-bon-moment"
CONFIRMER_V2_V1 = ("confirmer", "oeuvre-v2", "oeuvre-v1")


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    t = nouveau_tour(tmp_path)
    t.base["FAUX_HEAD"] = "bbb"  # le clone de la V1 a avancé : le dernier réconcilié est « aaa »
    return t


def lancer(tour: Tour, *args: str, **plus: str):
    return tour.lancer(*args, script=SCRIPT, **plus)


def dernier_commit(tour: Tour) -> str:
    return (tour.racine / "output/reconciliation/dernier-commit").read_text(encoding="utf-8")


# --- REC-1 : la réconciliation ------------------------------------------------------------------------------------

def test_rec1_arreter_la_relecture_lancer_sous_le_publieur_la_relancer_puis_noter_le_commit(tour: Tour) -> None:
    r = lancer(tour)
    assert (r.returncode, tour.appels()) == (0, [STOP, RECONCILIER, START])
    assert dernier_commit(tour) == "bbb\n"
    assert tour.journal("git") == ["-C " + str(tour.d / "clone-v1") + " rev-parse HEAD"]
    assert list(tour.etat("durees.json")) == ["reconcilier"]


def test_rec1_la_reconciliation_tourne_avec_un_t_et_sans_sonde_de_la_v1(tour: Tour) -> None:
    tour.regle(SONDE_V1, 0)  # la V1 aurait un épisode à transcrire : ni la réconciliation ni la confirmation ne le regardent
    lancer(tour)
    assert any(a.startswith("compose run --rm -T --name ") for a in tour.journal())
    assert SONDE_V1 not in tour.appels()


def test_rec1_en_echec_le_commit_n_est_pas_note_et_la_relecture_repart(tour: Tour) -> None:
    tour.regle(RECONCILIER, 1)
    r = lancer(tour)
    assert (r.returncode, tour.appels()) == (1, [STOP, RECONCILIER, START])
    assert dernier_commit(tour) == "aaa\n"
    assert not (tour.racine / "output/tour/durees.json").exists()


def test_rec1_un_verrou_pris_dans_le_conteneur_rend_75_sans_noter_le_commit(tour: Tour) -> None:
    tour.regle(RECONCILIER, 75)
    r = lancer(tour)
    assert (r.returncode, tour.appels()) == (75, [STOP, RECONCILIER, START])
    assert dernier_commit(tour) == "aaa\n"


def test_rec1_une_relecture_non_arretee_ne_lance_rien(tour: Tour) -> None:
    r = lancer(tour, FAUX_compose_stop="1")
    assert r.returncode == 5 and "relecture non arrêtée (code 1) : reconcilier non lancée" in r.stderr
    assert (tour.appels(), dernier_commit(tour)) == ([STOP], "aaa\n")


def test_rec1_une_relecture_non_relancee_alerte_une_fois_et_rend_5_mais_le_succes_est_note(tour: Tour) -> None:
    for _ in range(2):
        r = lancer(tour, FAUX_compose_start="1")
    assert r.returncode == 5 and "relecture non relancée (code 1)" in r.stderr
    assert tour.alertes() == ["relecture non relancée (code 1)"]
    assert dernier_commit(tour) == "bbb\n"


def test_rec1_un_head_illisible_refuse_sans_rien_lancer(tour: Tour) -> None:
    r = lancer(tour, FAUX_git="128")
    assert r.returncode == 3 and "le HEAD du clone de la V1 est illisible (code 128)" in r.stderr
    assert (tour.appels(), dernier_commit(tour)) == ([], "aaa\n")


def test_rec1_la_relecture_absente_n_est_ni_arretee_ni_relancee(tour: Tour) -> None:
    r = lancer(tour, RECO_V2_RELECTURE="absente")
    assert (r.returncode, tour.appels()) == (0, [RECONCILIER])


@pytest.mark.parametrize("args", [(), ("confirmer", "oeuvre-v2", "oeuvre-v1")], ids=["reconcilier", "confirmer"])
def test_t23_une_crontab_de_la_v1_changee_refuse_3_sans_aucun_appel(tour: Tour, args: tuple[str, ...]) -> None:
    (tour.d / "crontab").write_text(CRONTAB_V1.replace("5 */2 * * *", "35 */2 * * *"), encoding="utf-8", newline="\n")
    r = lancer(tour, *args)
    assert r.returncode == 3 and "la crontab de la V1 n'est plus celle que l'horaire connaît" in r.stderr
    assert (tour.appels(), dernier_commit(tour)) == ([], "aaa\n")


def test_t22_la_relecture_absente_dans_le_seul_env_de_la_racine_suffit(tour: Tour) -> None:
    (tour.racine / ".env").write_text("RECO_V2_RELECTURE=absente\n", encoding="utf-8", newline="\n")
    assert (lancer(tour).returncode, tour.appels()) == (0, [RECONCILIER])


# --- les gardes du § 3.4, pour les deux commandes -------------------------------------------------------------------

DEUX = pytest.mark.parametrize("args", [(), CONFIRMER_V2_V1], ids=["reconcilier", "confirmer"])


@DEUX
def test_rec_dans_une_fenetre_de_la_v1_refus_sans_aucun_appel(tour: Tour, args: tuple[str, ...]) -> None:
    r = lancer(tour, *args, RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.returncode == 3 and "fenêtre de la V1" in r.stderr
    assert tour.appels() == []


@DEUX
def test_rec_une_heure_illisible_refuse_comme_une_fenetre(tour: Tour, args: tuple[str, ...]) -> None:
    r = lancer(tour, *args, RECO_HORAIRE_MAINTENANT="pas une heure")
    assert r.returncode == 3 and "RECO_HORAIRE_MAINTENANT illisible" in r.stderr
    assert "refus, l'heure est illisible : on ne sait pas si une fenêtre de la V1 est ouverte" in r.stderr  # le refus de la fenêtre, pas celui de la marge
    assert tour.appels() == []


@DEUX
def test_rec_un_tour_qui_tourne_tient_l2_refus_75_sans_aucun_appel(tour: Tour, args: tuple[str, ...]) -> None:
    with l2_tenu(tour):
        r = lancer(tour, *args)
    assert r.returncode == 75 and "un tour tourne" in r.stderr
    assert tour.appels() == []


def test_rec_la_marge_est_de_10_min_pour_la_reconciliation_et_de_5_pour_la_confirmation(tour: Tour) -> None:
    r = lancer(tour, RECO_HORAIRE_MAINTENANT=TROIS_H_47)
    assert r.returncode == 3 and "trop près de la V1 : reconcilier (marge 20 min, prochain tour de la V1 à 04:05)" in r.stderr
    assert tour.appels() == []
    r = lancer(tour, *CONFIRMER_V2_V1, RECO_HORAIRE_MAINTENANT=TROIS_H_47)
    assert (r.returncode, len(tour.appels())) == (0, 3)


# --- REC-2 : la confirmation --------------------------------------------------------------------------------------------

def test_rec2_la_confirmation_arrete_la_relecture_et_tourne_avec_un_terminal(tour: Tour) -> None:
    r = lancer(tour, *CONFIRMER_V2_V1)
    assert r.returncode == 0
    assert tour.appels() == [STOP, f"compose run --rm {CONFIRMER} oeuvre-v2 oeuvre-v1", START]
    assert not any(" -T " in a for a in tour.journal())
    assert dernier_commit(tour) == "aaa\n" and not (tour.racine / "output/tour/durees.json").exists()


def test_rec2_une_confirmation_en_echec_rend_son_code_et_la_relecture_repart(tour: Tour) -> None:
    tour.regle(f"{CONFIRMER} oeuvre-v2 oeuvre-v1", 1)
    r = lancer(tour, *CONFIRMER_V2_V1)
    assert r.returncode == 1 and tour.appels()[-1] == START


def test_rec2_les_arguments_passent_tels_quels_sans_aucune_coquille_de_plus(tour: Tour) -> None:
    piege = tour.d / "piege"
    r = lancer(tour, "confirmer", f"$(touch {piege})", f"une;autre `touch {piege}` *")  # le `*` serait développé en noms de fichiers
    assert r.returncode == 0
    assert not piege.exists()
    assert tour.appels()[1] == f"compose run --rm {CONFIRMER} $(touch {piege}) une;autre `touch {piege}` *"


@pytest.mark.parametrize("args", [("x",), ("--source", "x"), ("confirmer",), ("confirmer", "v"), ("confirmer", "a", "b", "c"),
                                  ("confirmer", "--source", "v"), ("confirmer", "v", "-i")],
                         ids=["inconnu", "option", "sans-identifiant", "un-seul", "trois", "option-en-tete", "option-en-fin"])
def test_rec2_un_usage_faux_se_dit_et_ne_lance_rien(tour: Tour, args: tuple[str, ...]) -> None:
    r = lancer(tour, *args)
    assert r.returncode == 2 and "usage : reconcilier-v2.sh" in r.stderr
    assert tour.appels() == []
