"""TOUR-10 à TOUR-13, TOUR-15 à TOUR-17, TOUR-19, TOUR-21 à TOUR-23 : le tour de la V2, `deploy/venus-v2/tour-v2.sh` joué en entier
(PR-ATELIER, plan du 25/11/2026, tranche C1b ; table T-TOUR, § 3.2 ; ATELIER-D13, D14 ; N-1, N-2, N-6). La relecture arrêtée
(T4, T12, T15), la liste des étapes, les durées et le journal, les attentes et leurs alertes, N-2. Les phases 1 et 2 et les codes :
`test_atelier_tour.py`. Le banc et ses réglages par défaut : `atelier_tour_banc.py`. Attendus en dur (F6).
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from atelier_tour_banc import (
    A_BORD_CLICS,
    A_EXTRAIRE,
    A_FINALISER,
    A_LIENS,
    A_LIRE,
    A_RAPPROCHER,
    A_SORTIES,
    A_TRANSCRIRE,
    A_VOIX,
    CONSOLIDER,
    DETECTER,
    EXTRAIRE,
    FINALISER,
    GRAPHIES,
    LIENS,
    LIRE,
    PREPARER,
    RAPPROCHER,
    RECONCILIER,
    RECOVER,
    RECUPERER,
    SONDE_V1,
    START,
    STOP,
    TRANSCRIRE,
    TREIZE_H,
    TROIS,
    VEILLER,
    VERSER,
    Tour,
    nouveau_tour,
)


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    return nouveau_tour(tmp_path)


# --- TOUR-22 et TOUR-23 : une transcription qui échoue sans fin (N-2) -----------------------------------------------

def test_tour22_une_transcription_qui_echoue_laisse_les_etapes_suivantes_tourner_et_compte_l_echec(tour: Tour) -> None:
    r = tour.lancer()  # `a-transcrire` annonce toujours 3 épisodes
    assert r.returncode == 0
    assert EXTRAIRE in tour.lancements() and VEILLER in tour.lancements()
    assert "transcrire T16 aucun épisode de moins : le tour continue" in tour.decisions()
    assert tour.etat("attente.json")["transcription"]["tours"] == 1
    tour.lancer()
    assert tour.etat("attente.json")["transcription"]["tours"] == 2


def test_tour22_une_reussite_remet_le_compte_a_zero(tour: Tour) -> None:
    tour.lancer()
    tour.regle(A_TRANSCRIRE, 0, sorties=("3 épisode(s) à transcrire.", "2 épisode(s) à transcrire."))
    tour.lancer()
    assert "transcription" not in tour.etat("attente.json")


def test_tour22_un_nombre_illisible_compte_comme_un_echec_et_le_dit(tour: Tour) -> None:
    tour.regle(A_TRANSCRIRE, 0, sorties=("des épisodes",))
    tour.lancer()
    assert any(d.startswith("transcrire T16 nombre d'épisodes illisible") for d in tour.decisions())
    assert tour.etat("attente.json")["transcription"]["tours"] == 1


def test_tour22_si_la_v1_prend_le_verrou_pendant_la_transcription_le_tour_finit_sans_juger(tour: Tour) -> None:
    tour.regle(A_TRANSCRIRE, 0, 75, sorties=(TROIS,))
    r = tour.lancer()
    assert (r.returncode, tour.alertes()) == (0, [])
    assert tour.lancements()[-1] == A_TRANSCRIRE
    assert not (tour.racine / "output/tour/attente.json").exists()


def test_tour22_une_sonde_qui_tombe_en_panne_apres_la_transcription_alerte(tour: Tour) -> None:
    tour.regle(A_TRANSCRIRE, 0, 2, sorties=(TROIS,))
    r = tour.lancer()
    assert r.returncode == 5 and tour.alertes() == ["sonde en panne : transcrire (code 2)"]


def test_tour23_au_sixieme_echec_de_suite_une_alerte_une_seule(tour: Tour) -> None:
    for n in range(1, 8):
        tour.lancer()
        assert len(tour.alertes()) == (0 if n < 6 else 1)
    assert tour.alertes() == ["la transcription n'avance pas depuis 0 h 00 : 3 épisode(s) restent à transcrire"]


# --- PR-BANDEAUX, B4 : la lecture des bandeaux et le rapprochement, tout en dernier (R-1, R-2, R-18) ---------------------------

COUPEE_LIRE = ("lire-bandeaux coupée par sa borne (code 124) : sa durée compte dans sa marge, "
               "elle repart quand sa marge tient avant la V1")
ECRAN = (TRANSCRIRE, EXTRAIRE, LIENS, FINALISER, PREPARER, VERSER, VEILLER, LIRE, RAPPROCHER)


def test_bandeaux_les_deux_etapes_de_l_ecran_passent_tout_en_dernier_la_lecture_ouverte_et_le_rapprochement_relecture_arretee(tour: Tour) -> None:
    assert tour.lancer().returncode == 0
    appels = tour.appels()
    assert appels[-13:] == [VEILLER, A_LIRE, SONDE_V1, LIRE, A_RAPPROCHER, SONDE_V1, STOP, RAPPROCHER, START, A_SORTIES, A_VOIX, SONDE_V1, GRAPHIES]  # la lecture : ni arrêt ni relance
    rangs = [appels.index(e) for e in ECRAN]
    assert rangs == sorted(rangs)


def test_bandeaux_une_etape_qui_laisse_un_fichier_a_reprendre_et_rend_0_laisse_le_tour_continuer_vers_le_rapprochement(tour: Tour) -> None:
    """F-3 (tour 1) : la doublure laisse ce qu'un échec passager laisse (le fichier `a-reprendre`, une ligne de journal) et rend 0,
    le code de l'étape réelle (`test_lire_bandeaux.py`, la ligne de commande) ; le tour ne finit pas, le rapprochement suit. Le tour ne
    lit pas ce fichier : sa forme est gardée par `test_lire_bandeaux.py`, pas ici (F-a, tour 2)."""
    fichier = "output/bandeaux/un-bon-moment/yt-a.json"
    tour.regle(LIRE, 0, sorties=("Bandeaux de yt-a : a-reprendre (429 Too Many Requests)",),
               ecrit={fichier: '{"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429 Too Many Requests"}\n'})
    r = tour.lancer()
    assert r.returncode == 0 and tour.alertes() == []
    assert EXTRAIRE in tour.lancements() and VEILLER in tour.lancements() and tour.lancements()[-5:] == [RAPPROCHER, A_SORTIES, A_VOIX, SONDE_V1, GRAPHIES]
    assert not any(d.startswith("lire-bandeaux T16") for d in tour.decisions())  # pas de T16 : un épisode par tour, trois essais au plus


def test_bandeaux_une_lecture_coupee_par_sa_borne_laisse_tourner_l_extraction_les_liens_la_finalisation_et_la_veille(tour: Tour) -> None:
    """R-1 : la borne coupe la lecture après une extraction faite dans le tour (`a-extraire` annonce du travail et `extraire` rend 0) ;
    l'audio, les liens, la finalisation, la publication et la veille ont tourné avant elle, le rapprochement ne tourne pas ce tour-ci."""
    tour.regle(LIRE, 124)
    r = tour.lancer()
    assert r.returncode == 5 and tour.alertes() == [COUPEE_LIRE]
    assert "lire-bandeaux T14 coupée par sa borne (code 124) : fin du tour" in tour.decisions()
    lancements = tour.lancements()
    assert [e for e in (EXTRAIRE, LIENS, FINALISER, PREPARER, VERSER, VEILLER, LIRE) if e in lancements] == [
        EXTRAIRE, LIENS, FINALISER, PREPARER, VERSER, VEILLER, LIRE]
    assert lancements[-1] == LIRE and A_RAPPROCHER not in lancements and RAPPROCHER not in lancements
    assert tour.etat("durees.json")["lire-bandeaux"] and "extraire T17 fait" in tour.decisions()


def test_bandeaux_une_lecture_en_exception_finit_le_tour_apres_la_veille_et_alerte(tour: Tour) -> None:
    """E1 (tour 1) : le code 1 de l'étape (exception) finit le tour (T14) ; `lire_bandeaux` a compté l'essai avant, donc l'épisode ne
    bloque la lecture que trois tours (`test_lire_bandeaux.py`, E1). Depuis B4 rien d'autre n'en dépend : tout a tourné avant."""
    tour.regle(LIRE, 1)
    r = tour.lancer()
    assert r.returncode == 5 and tour.alertes() == ["lire-bandeaux en échec (code 1)"]
    assert "lire-bandeaux T14 en échec (code 1) : fin du tour" in tour.decisions()
    assert VEILLER in tour.lancements() and RAPPROCHER not in tour.lancements() and A_RAPPROCHER not in tour.lancements()


def test_bandeaux_sans_episode_a_lire_la_sonde_passe_l_etape(tour: Tour) -> None:
    tour.regle(A_LIRE, 1)
    assert tour.lancer().returncode == 0
    assert LIRE not in tour.lancements() and "lire-bandeaux T5 rien à faire" in tour.decisions()
    assert EXTRAIRE in tour.lancements() and RAPPROCHER in tour.lancements()


def test_bandeaux_rapprocher_rend_75_le_verrou_est_tenu_le_tour_finit_sans_alerte_ni_ping(tour: Tour) -> None:
    """T13 : 75 est le verrou de la chaîne tenu (`rapprochement_bandeaux.executer`), rien d'écrit ; ni alerte, ni code 5."""
    tour.regle(RAPPROCHER, 75)
    r = tour.lancer(RECO_V2_PING="http://ping.test/x")
    assert (r.returncode, tour.alertes()) == (0, [])
    assert "rapprocher T13 verrou pris (étape, code 75) : fin du tour" in tour.decisions()
    assert tour.appels()[-2:] == [RAPPROCHER, START]  # la relecture est relancée
    assert tour.journal("curl") == []


def test_bandeaux_un_client_en_panne_rend_0_le_tour_finit_normalement_et_le_ping_part(tour: Tour) -> None:
    """R-2 : le client en panne est dit une fois par l'étape (`_report_once`) puis rend 0 : ni alerte du tour, ni fin anticipée."""
    tour.regle(RAPPROCHER, 0, sorties=("Rapprochement des bandeaux : client en panne, l'épisode attend une heure",))
    r = tour.lancer(RECO_V2_PING="http://ping.test/x")
    assert (r.returncode, tour.alertes()) == (0, [])
    assert tour.decisions()[-5:] == ["rapprocher T17 fait", "sorties T5 rien à faire", "voix T5 rien à faire", "graphies T17 fait", "tour T18 fin du tour"]
    assert len(tour.journal("curl")) == 1 and tour.appels()[-6:] == [RAPPROCHER, START, A_SORTIES, A_VOIX, SONDE_V1, GRAPHIES]


def test_bandeaux_une_vraie_panne_de_rapprocher_est_un_t14_alerte_sans_ping(tour: Tour) -> None:
    """Le 1 de l'étape est une exception ou une marque refusée ; il vaut aussi pour un client en panne qui suit, dans le même passage,
    un épisode en vraie panne (B2a : l'alerte du premier ne se perd pas) : le tour ne lit que le code."""
    tour.regle(RAPPROCHER, 1)
    r = tour.lancer(RECO_V2_PING="http://ping.test/x")
    assert r.returncode == 5 and tour.alertes() == ["rapprocher en échec (code 1)"]
    assert "rapprocher T14 en échec (code 1) : fin du tour" in tour.decisions()
    assert len(tour.journal("curl")) == 1 and tour.appels()[-2:] == [RAPPROCHER, START]  # l'alerte seule, pas de ping ; la relecture est relancée


@pytest.mark.parametrize("code, attendu", [(1, "rapprocher T5 rien à faire"), (2, None)], ids=["rien", "panne"])
def test_bandeaux_la_sonde_a_rapprocher_passe_ou_arrete_l_etape(tour: Tour, code: int, attendu: str | None) -> None:
    tour.regle(A_RAPPROCHER, code)
    r = tour.lancer()
    assert RAPPROCHER not in tour.lancements() and A_RAPPROCHER in tour.lancements()
    if attendu:
        assert r.returncode == 0 and attendu in tour.decisions() and tour.lancements()[-2:] == [SONDE_V1, GRAPHIES]
    else:
        assert r.returncode == 5 and tour.alertes() == ["sonde en panne : rapprocher (code 2)"] and tour.lancements()[-1] == A_RAPPROCHER


# --- TOUR-25 : une alerte repart quand sa panne a cessé (D15) ---------------------------------------------------------

@pytest.mark.parametrize("commande, mauvais, bon", [(A_EXTRAIRE, 2, 0), (A_EXTRAIRE, 2, 1), (SONDE_V1, 2, 1), (CONSOLIDER, 1, 0), (EXTRAIRE, 124, 0),
                                                  (RAPPROCHER, 1, 0), (A_RAPPROCHER, 2, 1)],
                         ids=["sonde-puis-travail", "sonde-puis-rien", "sonde-v1", "etape", "etape-coupee", "rapprocher", "sonde-rapprocher"])
def test_tour25_une_alerte_n_est_envoyee_qu_une_fois_par_panne_et_repart_apres_un_tour_sans_incident(tour: Tour, commande: str, mauvais: int, bon: int) -> None:
    for code in (mauvais, mauvais, bon, mauvais):
        tour.regle(commande, code)
        tour.lancer()
    assert len(tour.alertes()) == 2


def test_tour25_la_relecture_non_relancee_repart_de_meme(tour: Tour) -> None:
    for start in ("1", "1", "0", "1"):
        tour.lancer(FAUX_compose_start=start)
    assert tour.alertes() == ["relecture non relancée (code 1)"] * 2


def test_tour25_un_head_illisible_repart_de_meme(tour: Tour) -> None:
    for git in ("128", "128", "0", "128"):
        tour.lancer(FAUX_git=git)
    assert len(tour.alertes()) == 2


def test_tour25_un_verrou_de_la_v1_faux_repart_de_meme(tour: Tour) -> None:
    verrou = tour.d / "verrou-v1"
    for dossier in (True, True, False, True):
        if verrou.is_dir():
            verrou.rmdir()
        else:
            verrou.unlink(missing_ok=True)
        if dossier:
            verrou.mkdir()
        else:
            verrou.write_text("", encoding="utf-8")
        tour.lancer()
    assert len(tour.alertes()) == 2


# --- TOUR-10, TOUR-15, TOUR-16, TOUR-21 : la relecture (T4, T12, T15 ; N-1) -----------------------------------------

@pytest.mark.parametrize("cible", [CONSOLIDER, RECONCILIER, RECUPERER, EXTRAIRE, FINALISER], ids=["consolider", "reconcilier", "recuperer", "extraire", "finaliser"])
@pytest.mark.parametrize("code", [0, 1])
def test_tour10_les_cinq_etapes_qui_ecrivent_tournent_relecture_arretee_meme_en_echec(tour: Tour, cible: str, code: int) -> None:
    (tour.racine / "output/reconciliation/dernier-commit").write_text("zzz\n", encoding="utf-8", newline="\n")
    tour.blocage()
    tour.regle(cible, code)
    tour.lancer()
    appels = tour.appels()
    i = appels.index(cible)
    assert appels[i - 1:i + 2] == [STOP, cible, START]


def test_tour10_chercher_liens_tourne_relecture_ouverte(tour: Tour) -> None:
    tour.lancer()
    appels = tour.appels()
    i = appels.index(LIENS)
    assert appels[i - 1] == SONDE_V1 and appels[i + 1] == A_FINALISER
    assert appels.count(STOP) == 4 and appels.count(START) == 4  # consolider, extraire, finaliser, rapprocher


def test_tour15_une_relecture_trouvee_arretee_est_relancee_une_alerte_puis_les_etapes(tour: Tour) -> None:
    r = tour.lancer(FAUX_SORTIE_compose_ps="")
    assert r.returncode == 0
    assert tour.appels()[:3] == ["compose ps --status running -q review", START, SONDE_V1]
    assert tour.alertes() == ["relecture trouvée arrêtée, relancée"]
    assert tour.decisions()[0] == "tour T4 relecture trouvée arrêtée : relancée"


def test_tour15_si_le_start_echoue_alerte_code_5_et_aucune_etape(tour: Tour) -> None:
    r = tour.lancer(FAUX_SORTIE_compose_ps="", FAUX_compose_start="1")
    assert r.returncode == 5 and tour.alertes() == ["relecture non relancée (code 1)"]
    assert tour.appels() == ["compose ps --status running -q review", START]


def test_tour15_docker_qui_ne_repond_pas_alerte_une_fois_et_finit_sans_etape(tour: Tour) -> None:
    for _ in range(2):
        r = tour.lancer(FAUX_compose_ps="125")
        assert r.returncode == 5 and tour.lancements() == []
    assert tour.alertes() == ["Docker ne répond pas (relecture)"]


def test_tour16_un_start_en_echec_apres_extraire_alerte_et_arrete_les_etapes(tour: Tour) -> None:
    r = tour.lancer(FAUX_compose_start="0,1")  # le premier `start` est celui de `consolider`
    assert r.returncode == 5 and tour.alertes() == ["relecture non relancée (code 1)"]
    assert tour.lancements()[-1] == EXTRAIRE
    assert tour.appels()[-1] == START and A_LIENS not in tour.lancements()
    assert tour.decisions()[-1] == "extraire T15 relecture non relancée (code 1) : fin du tour"


def test_tour16_un_stop_en_echec_avant_extraire_ne_lance_pas_l_etape(tour: Tour) -> None:
    r = tour.lancer(FAUX_compose_stop="0,1")
    assert r.returncode == 5 and tour.alertes() == ["relecture non arrêtée (code 1) : extraire non lancée"]
    assert EXTRAIRE not in tour.lancements() and tour.appels()[-1] == STOP


def test_tour16_une_etape_en_echec_et_un_start_en_echec_donnent_deux_alertes(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 1)
    r = tour.lancer(FAUX_compose_start="1")
    assert r.returncode == 5
    assert tour.alertes() == ["consolider en échec (code 1)", "relecture non relancée (code 1)"]


def test_tour21_relecture_absente_aucun_appel_a_la_relecture_et_aucune_alerte(tour: Tour) -> None:
    (tour.racine / "output/reconciliation/dernier-commit").write_text("zzz\n", encoding="utf-8", newline="\n")
    tour.blocage()
    r = tour.lancer(RECO_V2_RELECTURE="absente", FAUX_SORTIE_compose_ps="", FAUX_compose_stop="1", FAUX_compose_start="1")
    assert (r.returncode, tour.alertes()) == (0, [])
    assert not any(a.startswith("compose ps") or a in (STOP, START) for a in tour.appels())
    assert RECONCILIER in tour.lancements() and RECUPERER in tour.lancements() and VEILLER in tour.lancements()


def test_t22_relecture_absente_dans_le_seul_env_de_la_racine_le_tour_la_lit_comme_le_deploiement(tour: Tour) -> None:
    """N-1 (« `.env` de la V2 gagne RECO_V2_RELECTURE ») ; revue 2, T2-2 : un seul lecteur (`relecture_geree`), l'environnement
    d'abord, puis `.env`. Avant, le tour ne lisait que l'environnement et relançait une relecture que le déploiement n'avait pas créée."""
    (tour.racine / ".env").write_text("RECO_V2_RELECTURE=absente\r\n", encoding="utf-8", newline="\n")
    r = tour.lancer(FAUX_SORTIE_compose_ps="", FAUX_compose_start="1")
    assert (r.returncode, tour.alertes()) == (0, [])
    assert not any(a.startswith("compose ps") or a in (STOP, START) for a in tour.appels())
    r = tour.lancer(RECO_V2_RELECTURE="lancee")  # l'environnement l'emporte sur `.env`
    assert STOP in tour.appels() and START in tour.appels()


# --- TOUR-11, TOUR-12, TOUR-19 : la liste des étapes, les durées, le journal -----------------------------------------

def test_tour11_l_ordre_complet_des_etapes_et_ce_qui_ne_se_lance_que_sous_condition(tour: Tour) -> None:
    (tour.racine / "output/reconciliation/dernier-commit").write_text("zzz\n", encoding="utf-8", newline="\n")
    (tour.racine / "output/tour/recover.json").unlink()
    tour.blocage()
    assert tour.lancer().returncode == 0
    assert tour.lancements() == [
        SONDE_V1, CONSOLIDER, SONDE_V1, RECONCILIER, SONDE_V1, RECUPERER, A_BORD_CLICS, SONDE_V1, DETECTER,
        A_TRANSCRIRE, SONDE_V1, TRANSCRIRE, A_TRANSCRIRE,
        A_EXTRAIRE, SONDE_V1, EXTRAIRE, A_LIENS, SONDE_V1, LIENS, A_FINALISER, SONDE_V1, FINALISER,
        SONDE_V1, PREPARER, SONDE_V1, VERSER, SONDE_V1, RECOVER, SONDE_V1, VEILLER,
        A_LIRE, SONDE_V1, LIRE, A_RAPPROCHER, SONDE_V1, RAPPROCHER, A_SORTIES, A_VOIX, SONDE_V1, GRAPHIES]  # BV-4b-1 : la sonde de bord-clics (code 1, rien à appliquer : le tour continue), B4 : l'écran, R4b-T4 : sorties (sonde « rien »), PR-VOIX C2 : voix (sonde « rien »), R6 : les graphies
    assert (tour.racine / "output/reconciliation/dernier-commit").read_text(encoding="utf-8") == "aaa\n"
    assert tour.etat("recover.json") == {"semaine": "2026-W48"}
    (tour.racine / "publication/RECUPERATION-EN-ATTENTE").unlink()
    tour.lancer()  # le deuxième tour : HEAD déjà réconcilié, aucun blocage, la semaine déjà faite
    assert RECONCILIER not in tour.lancements() and RECUPERER not in tour.lancements() and RECOVER not in tour.lancements()
    assert not any(re.search(r"\b(publier|commenter)\b", a) for a in tour.appels())


def test_tour11_une_reconciliation_en_echec_ne_note_pas_le_commit_et_une_nouvelle_semaine_relance_recover(tour: Tour) -> None:
    tour.regle(RECONCILIER, 1)
    tour.base["FAUX_HEAD"] = "bbb"
    assert tour.lancer().returncode == 5
    assert (tour.racine / "output/reconciliation/dernier-commit").read_text(encoding="utf-8") == "aaa\n"
    tour.regles.pop(RECONCILIER)
    tour.lancer(RECO_HORAIRE_MAINTENANT="2026-12-02T12:45:00+01:00")  # la semaine suivante
    assert RECONCILIER in tour.lancements() and RECOVER in tour.lancements()
    assert tour.etat("recover.json") == {"semaine": "2026-W49"}
    assert tour.journal("git") == ["-C " + str(tour.d / "clone-v1") + " rev-parse HEAD"] * 2


def test_tour11_un_head_illisible_alerte_et_passe_la_reconciliation_sans_finir_le_tour(tour: Tour) -> None:
    r = tour.lancer(FAUX_git="128")
    assert r.returncode == 0 and tour.alertes() == ["HEAD du clone de la V1 illisible (code 128) : réconciliation passée"]
    assert RECONCILIER not in tour.lancements() and VEILLER in tour.lancements()


def test_tour12_les_durees_s_ecrivent_par_etape_et_gardent_les_vingt_dernieres(tour: Tour) -> None:
    (tour.racine / "output/tour/durees.json").write_text(json.dumps({"consolider": list(range(101, 121))}), encoding="utf-8", newline="\n")
    tour.lancer()
    durees = tour.etat("durees.json")
    assert len(durees["consolider"]) == 20 and durees["consolider"][:2] == [102, 103] and 101 not in durees["consolider"]
    assert sorted(durees) == ["chercher-liens", "consolider", "detecter", "extraire", "finaliser", "graphies", "lire-bandeaux", "preparer",
                              "rapprocher", "transcrire", "veiller-modeles", "verser-publication"]
    assert all(len(v) == 1 and isinstance(v[0], int) for k, v in durees.items() if k != "consolider")


def test_tour12_une_etape_en_echec_ne_note_pas_de_duree(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 1)
    tour.lancer()
    assert not (tour.racine / "output/tour/durees.json").exists()


def test_tour19_le_journal_porte_une_ligne_par_decision(tour: Tour) -> None:
    tour.lancer()
    assert tour.decisions() == [
        "consolider T17 fait", "reconcilier T5 rien à faire", "recuperer T5 rien à faire", "bord-clics T5 rien à faire", "detecter T17 fait",
        "transcrire T17 fait", "transcrire T16 aucun épisode de moins : le tour continue",
        "extraire T17 fait", "chercher-liens T17 fait", "finaliser T17 fait", "preparer T17 fait",
        "verser-publication T17 fait", "recover T5 rien à faire", "veiller-modeles T17 fait",
        "lire-bandeaux T17 fait", "rapprocher T17 fait", "sorties T5 rien à faire", "voix T5 rien à faire", "graphies T17 fait", "tour T18 fin du tour"]


def test_tour19_le_journal_garde_les_5000_dernieres_lignes(tour: Tour) -> None:
    journal = tour.racine / "journaux/tour.log"
    journal.parent.mkdir()
    journal.write_text("".join(f"ancienne {i}\n" for i in range(5990)), encoding="utf-8", newline="\n")
    tour.lancer()
    lignes = journal.read_text(encoding="utf-8").splitlines()
    assert len(lignes) == 5000
    assert "ancienne 0" not in lignes and "ancienne 5989" in lignes
    assert re.fullmatch(r"\S+ tour T18 fin du tour", lignes[-1])


def test_tour19_un_tour_refuse_avant_l2_ecrit_aussi_au_journal_sans_le_borner(tour: Tour) -> None:
    (tour.d / "crontab").write_text("", encoding="utf-8")
    tour.lancer()
    assert len(tour.decisions()) == 1 and tour.decisions()[0].startswith("tour T0 crontab de la V1")


# --- TOUR-13, TOUR-17, TOUR-18 : les attentes et leurs alertes (T9, T8 ; D14, R-2) -------------------------------------

def test_tour13_six_tours_sous_le_blocage_une_seule_alerte_puis_la_levee_remet_le_compte_a_zero(tour: Tour) -> None:
    tour.blocage()
    tour.regle(SONDE_V1, 75)  # la V1 tourne : chaque tour finit tôt, sans lancer `recuperer`
    for n in range(1, 8):
        tour.lancer()
        assert len(tour.alertes()) == (0 if n < 6 else 1)
    assert tour.alertes() == ["la récupération (RECUPERATION-EN-ATTENTE) attend depuis 0 h 00"]
    (tour.racine / "publication/RECUPERATION-EN-ATTENTE").unlink()
    tour.lancer()
    assert "recuperation" not in tour.etat("attente.json")


def test_tour17_six_tours_de_suite_ou_la_v1_attend_une_transcription_une_seule_alerte(tour: Tour) -> None:
    for n in range(1, 8):
        tour.regle(SONDE_V1, 0)
        tour.lancer()
        assert len(tour.alertes()) == (0 if n < 6 else 1)
    assert tour.alertes() == ["la V1 attend une transcription depuis 0 h 00 : la V2 attend"]


def test_tour17_un_1_entre_deux_remet_le_compte_a_zero(tour: Tour) -> None:
    for code in (0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0):
        tour.regle(SONDE_V1, code)
        tour.lancer()
    assert tour.alertes() == [] and tour.etat("attente.json")["v1"]["tours"] == 5


def test_tour18_une_transcription_de_75_minutes_est_passee_une_fois_avec_une_alerte_puis_relancee(tour: Tour) -> None:
    """R-2 étendue (revue 2, T2-1) : la durée qui ne tient pas est oubliée par le refus, et `transcrire` repart au tour suivant."""
    (tour.racine / "output/tour/durees.json").write_text('{"transcrire": [4500, 1200]}', encoding="utf-8", newline="\n")
    assert tour.lancer(RECO_HORAIRE_MAINTENANT=TREIZE_H).returncode == 0
    assert tour.alertes() == [("transcrire ne tient plus avant la V1 : marge de 85 min, 70 ou plus : passée ce tour-ci, "
                               "sa plus longue durée est oubliée")]
    assert TRANSCRIRE not in tour.lancements() and A_TRANSCRIRE in tour.lancements()
    assert "transcrire T8 trop près de la V1 : transcrire (marge 85 min, prochain tour de la V1 à 14:05)" in tour.decisions()
    assert tour.etat("durees.json")["transcrire"] == [1200]
    assert tour.lancer(RECO_HORAIRE_MAINTENANT=TREIZE_H).returncode == 0
    assert TRANSCRIRE in tour.lancements() and len(tour.alertes()) == 1


def test_t21_une_etape_refusee_parce_que_la_v1_approche_n_alerte_pas_et_garde_ses_durees(tour: Tour) -> None:
    (tour.racine / "output/tour/durees.json").write_text('{"transcrire": [3540]}', encoding="utf-8", newline="\n")  # marge de 69 min
    assert tour.lancer(RECO_HORAIRE_MAINTENANT="2026-11-25T13:10:00+01:00").returncode == 0  # 55 min avant la V1
    assert "transcrire T8 trop près de la V1 : transcrire (marge 69 min, prochain tour de la V1 à 14:05)" in tour.decisions()
    assert tour.alertes() == [] and tour.etat("durees.json")["transcrire"] == [3540]
