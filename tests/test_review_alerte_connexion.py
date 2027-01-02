"""L'alerte des connexions, hors de la requête (PR-07b-7, corrections du tour 1, 23/11 ; décision PR07b-7.T1-a, T1-1).

Une ligne de test par ligne de la table : envoi réussi ; « attendre » puis réussi ; « attendre » jusqu'aux 15 min ; erreur ;
une seconde fermeture pendant que la première alerte est en cours ; une seconde fermeture moins de 15 min après, depuis une
autre adresse (celle-ci par la garde, dans `test_review_publier_actions.py`). Le lanceur est synchrone ou capturé, l'horloge
et la pause sont injectées : aucun fil réel, aucune durée réelle (F15). Attendus en dur (F6).

R1.8 (23/11 ; D-1, PR07bR-D8, D16) : la table Z du plan § 3.7, en fin de fichier : seul un refus retentable se retente, et un
résultat incertain est dit « non confirmé », jamais « n’est pas partie » (F8).
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest

import client_publieur
from client_publieur import Reponse
from review_alerte_connexion import A_DIRE, DEJA, EN_COURS, PART, Alerte
from review_render_publier import rendre_ecran

T0 = 1_800_000_000.0
ECOUTE = Path(__file__).parent / "fixtures" / "ecoute"
FAIT = client_publieur._juger("/signaler", 200, (ECOUTE / "signaler-fait.json").read_bytes(), "un")
REFUS = client_publieur._juger("/signaler", 200, (ECOUTE / "signaler-salon-refus.json").read_bytes(), "un")
ATTENDRE = client_publieur._juger("/signaler", 409, b'{"erreur":"occupe"}', "un")  # retentable (Z2)
ERREUR = Reponse("erreur", client_publieur.ACCORD)


def _refus(erreur: str, statut: int) -> Reponse:
    return client_publieur._juger("/signaler", statut, json.dumps({"erreur": erreur}).encode(), "un")


class Banc:
    """Un `Alerte` sans fil : les appels notés, les réponses dans l'ordre (la dernière se répète), l'heure qui avance à chaque pause."""

    def __init__(self, reponses: list[Reponse], lancer: bool = True) -> None:
        self.t = T0
        self.reponses = reponses
        self.appels: list[tuple[str, dict]] = []
        self.pauses: list[float] = []
        self.taches: list = []
        self.lancer = lancer
        self.alerte = Alerte(self.appeler, lambda: self.t, pause=self.pause, lanceur=self.lanceur)

    def appeler(self, route: str, corps: dict) -> Reponse:
        self.appels.append((route, corps))
        return self.reponses.pop(0) if len(self.reponses) > 1 else self.reponses[0]

    def pause(self, s: float) -> None:
        self.pauses.append(s)
        self.t += s

    def lanceur(self, tache) -> None:
        self.taches.append(tache)
        if self.lancer:
            tache()


def test_un_envoi_reussi_ne_laisse_rien_de_perdu():
    b = Banc([FAIT])

    assert b.alerte.fermer() == PART
    assert b.appels == [("/signaler", {"cause": "connexion"})] and b.pauses == []
    assert b.alerte.etat() == "aucune"


def test_attendre_puis_reussi_au_nouvel_essai_une_minute_plus_tard():
    b = Banc([ATTENDRE, FAIT])

    b.alerte.fermer()

    assert len(b.appels) == 2 and b.pauses == [60.0] and b.alerte.etat() == "aucune"


def test_attendre_jusqu_aux_quinze_minutes_est_un_echec_final_dit(caplog):
    b = Banc([ATTENDRE])

    with caplog.at_level(logging.ERROR):
        b.alerte.fermer()

    assert len(b.appels) == 16 and b.pauses == [60.0] * 15  # de 0 à 900 s, toutes les 60 s
    assert b.t == T0 + 900 and b.alerte.etat() == "perdue"
    assert "alerte des connexions non envoyée" in caplog.text


@pytest.mark.parametrize("reponse", [ERREUR, REFUS, _refus("lancement", 500), _refus("publication-coupee", 503)],
                         ids=["erreur", "refus", "lancement", "coupee"])
def test_une_erreur_ou_un_refus_ne_se_retente_pas(reponse, caplog):
    b = Banc([reponse])

    with caplog.at_level(logging.ERROR):
        b.alerte.fermer()

    assert len(b.appels) == 1 and b.pauses == [] and b.alerte.etat() == "perdue"
    assert "alerte des connexions non envoyée" in caplog.text


def test_une_exception_du_fil_est_journalisee_et_libere_l_alerte(caplog):
    b = Banc([FAIT])
    b.appeler = lambda route, corps: (_ for _ in ()).throw(OSError("panne"))
    b.alerte._appeler = b.appeler

    with caplog.at_level(logging.ERROR):
        b.alerte.fermer()

    assert b.alerte.etat() == "incertaine" and "OSError" in caplog.text  # F10 : levée après l'appel, on ne sait pas si elle est partie
    b.t += 899
    assert b.alerte.fermer() == " Une alerte est peut-être déjà partie vers le salon (non confirmée)."
    b.alerte._appeler = lambda route, corps: FAIT
    b.t += 1
    assert b.alerte.fermer() == PART and b.alerte.etat() == "aucune"  # plus « en cours » : la suivante part


def test_une_seconde_fermeture_pendant_que_la_premiere_alerte_est_en_cours_n_en_lance_pas():
    b = Banc([FAIT], lancer=False)

    assert b.alerte.fermer() == PART
    b.t += 1000  # même plus de 15 min après : la première est toujours en cours
    assert b.alerte.fermer() == EN_COURS
    assert len(b.taches) == 1 and b.appels == []
    b.taches[0]()  # la première finit : un seul appel
    assert len(b.appels) == 1


def test_une_seconde_fermeture_moins_de_quinze_minutes_apres_n_en_lance_pas_puis_une_autre_part():
    b = Banc([FAIT])

    assert b.alerte.fermer() == PART
    b.t += 899
    assert b.alerte.fermer() == DEJA and len(b.appels) == 1
    b.t += 1  # 900 s après le début : une nouvelle alerte
    assert b.alerte.fermer() == PART and len(b.appels) == 2


def test_le_lanceur_reel_lance_un_fil_a_part():
    import threading

    vus: list[str] = []
    fini = threading.Event()

    def appeler(route: str, corps: dict) -> Reponse:
        vus.append(threading.current_thread().name)
        fini.set()
        return FAIT

    Alerte(appeler, lambda: T0).fermer()

    assert fini.wait(10) and vus == ["alerte-connexion"]


# --- Revue de 07b-7, tour 2 : faibles T2-1 à T2-3 -----------------------------------------------

def test_t2_1_apres_un_echec_final_une_fermeture_plus_tard_relance_et_dit_part():
    b = Banc([REFUS])

    assert b.alerte.fermer() == PART and b.alerte.etat() == "perdue"
    b.t += 300  # 5 min : bien moins que 15, mais la précédente n'est pas partie
    assert b.alerte.fermer() == PART and len(b.appels) == 2


def test_t2_1_apres_une_alerte_partie_la_fenetre_de_quinze_minutes_reste():
    b = Banc([FAIT])

    b.alerte.fermer()
    b.t += 300
    assert b.alerte.fermer() == DEJA and len(b.appels) == 1


def test_t2_2_un_lanceur_qui_leve_relache_l_etat_journalise_et_ne_promet_pas_l_alerte(caplog):
    b = Banc([FAIT])

    def casse(tache) -> None:
        raise RuntimeError("can't start new thread")

    b.alerte._lanceur = casse
    with caplog.at_level(logging.ERROR):
        texte = b.alerte.fermer()

    assert texte == " La dernière alerte des connexions n’est pas partie : vérifie le salon des signalements et le journal de la relecture."
    assert "RuntimeError" in caplog.text and b.alerte.etat() == "perdue" and b.appels == []
    b.alerte._lanceur = b.lanceur  # la suivante n'est ni « en cours » ni « déjà partie » : elle part
    assert b.alerte.fermer() == PART and len(b.appels) == 1


def test_t2_3_l_alerte_mesure_sur_une_horloge_qui_ne_recule_pas(monkeypatch):
    import time

    import review_publier

    assert review_publier.horloge_alerte is time.monotonic
    monkeypatch.setattr(review_publier, "horloge", lambda: 111.0)
    monkeypatch.setattr(review_publier, "horloge_alerte", lambda: 222.0)

    assert review_publier.nouvelle_alerte()._horloge() == 222.0


# --- R1.8 (23/11 ; D-1, PR07bR-D8, D16) : la table Z du plan § 3.7, un appel compté par cas -------

REFUSEE = Reponse("attendre", "l’écoute ne répond pas : elle redémarre, ou elle est arrêtée", retentable=True)
COUPEE = Reponse("attendre", client_publieur.RELIRE)  # ce que rend `appeler` sur une connexion coupée ou sa borne
RETENTABLES = [_refus("occupe", 409), _refus("verrou", 503), REFUSEE]
SALON_INCERTAIN = client_publieur._juger("/signaler", 200, (ECOUTE / "signaler-salon-incertain.json").read_bytes(), "un")  # R2.3b, S5
INCERTAINS = [_refus("borne", 504), _refus("fils", 500), client_publieur._juger("/signaler", 200, b"pas du json", "un"), COUPEE, SALON_INCERTAIN]
PEUT_ETRE = " Une alerte est peut-être déjà partie vers le salon (non confirmée)."
FAIT_ETAT_ILLISIBLE = client_publieur._juger("/signaler", 200, json.dumps({
    "v": 1, "commande": "signaler", "code": 0, "issue": "fait", "texte": "alerte connexion écrite dans alertes.jsonl",
    "apres": {"illisible": "état illisible"}}).encode(), "un")


@pytest.mark.parametrize("reponse", RETENTABLES, ids=["occupe", "verrou", "refusee"])
def test_z2_un_refus_retentable_se_retente_puis_reussit(reponse):
    b = Banc([reponse, FAIT])

    b.alerte.fermer()

    assert len(b.appels) == 2 and b.pauses == [60.0] and b.alerte.etat() == "aucune"


def test_z2_pendant_les_essais_l_etat_reste_celui_d_avant():
    b = Banc([_refus("borne", 504), _refus("occupe", 409), FAIT])
    b.alerte.fermer()
    b.t += 900
    vus: list[str] = []
    pause = b.pause
    b.alerte._pause = lambda s: (vus.append(b.alerte.etat()), pause(s))

    b.alerte.fermer()

    assert vus == ["incertaine"] and b.alerte.etat() == "aucune"


@pytest.mark.parametrize("reponse", RETENTABLES, ids=["occupe", "verrou", "refusee"])
def test_z3_un_refus_retentable_au_dela_de_quinze_minutes_est_perdu_et_relance_la_suivante(reponse):
    b = Banc([reponse])

    b.alerte.fermer()

    assert len(b.appels) == 16 and b.alerte.etat() == "perdue"
    b.reponses = [FAIT]
    assert b.alerte.fermer() == PART and len(b.appels) == 17  # `_debut` à `None` : la suivante part tout de suite


@pytest.mark.parametrize("reponse", INCERTAINS, ids=["borne", "fils", "illisible", "coupee", "salon-borne"])
def test_z4_un_resultat_incertain_n_est_jamais_rejoue_ni_dit_perdu(reponse, caplog):
    b = Banc([reponse, FAIT])

    with caplog.at_level(logging.ERROR):
        assert b.alerte.fermer() == PART

    assert len(b.appels) == 1 and b.pauses == [] and b.alerte.etat() == "incertaine"
    assert "alerte des connexions non confirmée" in caplog.text and "non envoyée" not in caplog.text
    b.t += 899  # `_debut` gardé : pas de second message sous 15 min, et le texte ne dit pas qu'elle est partie
    assert b.alerte.fermer() == PEUT_ETRE and len(b.appels) == 1
    b.t += 1
    assert b.alerte.fermer() == PART and len(b.appels) == 2 and b.alerte.etat() == "aucune"


def test_z4_un_resultat_incertain_apres_un_essai_retentable_arrete_les_essais():
    b = Banc([_refus("occupe", 409), _refus("borne", 504), FAIT])

    b.alerte.fermer()

    assert len(b.appels) == 2 and b.pauses == [60.0] and b.alerte.etat() == "incertaine"


def test_z4_pendant_un_nouvel_envoi_le_texte_dit_en_cours():
    b = Banc([_refus("borne", 504)])
    b.alerte.fermer()
    b.t += 900
    b.lancer = False

    assert b.alerte.fermer() == PART and b.alerte.fermer() == EN_COURS


def test_d5_en_cours_d_envoi_ne_dit_pas_partie_et_partie_ne_dit_pas_en_cours():
    """D-5 (F8) : tant que l'envoi n'a pas fini, rien ne dit qu'il est parti ; les deux textes sont écrits en dur (F6)."""
    b = Banc([FAIT], lancer=False)
    b.alerte.fermer()

    assert b.alerte.fermer() == " Une alerte est en cours d’envoi vers le salon."
    b.taches[0]()
    assert b.alerte.fermer() == " Une alerte vient déjà de partir vers le salon (une au plus par 15 min)."


def test_z1_bis_fait_avec_un_etat_illisible_est_une_alerte_partie():
    """Ce qui manquait à la table (F10) : l'alerte est partie, seul l'état relu après elle est illisible."""
    assert FAIT_ETAT_ILLISIBLE.conduite == "erreur"
    b = Banc([FAIT_ETAT_ILLISIBLE])

    b.alerte.fermer()

    assert len(b.appels) == 1 and b.alerte.etat() == "aucune"
    b.t += 899
    assert b.alerte.fermer() == DEJA and len(b.appels) == 1


@pytest.mark.parametrize(("etat", "present", "absent"), [
    ("aucune", None, "dernière alerte des connexions"),
    ("perdue", "La dernière alerte des connexions n’est pas partie : vérifie le salon des signalements et le journal de la relecture.",
     "n’est pas confirmée"),
    ("incertaine", ("La dernière alerte des connexions n’est pas confirmée : elle a peut-être été reçue. Vérifie le salon des "
                    "signalements et le journal de la relecture."), "n’est pas partie"),
], ids=["aucune", "perdue", "incertaine"])
def test_les_trois_etats_rendus(etat, present, absent):
    page, lisible = rendre_ecran(None, alerte=A_DIRE.get(etat, ""))

    assert lisible and absent not in page and (present is None or present in page)
