"""
R2T1-2 (revue 07b-R2, tour 1, 24/11 ; décision PR07bR-2.T1-a) : la page du 5e échec porte une seule phrase fixe sur l'alerte, la
même octet pour octet quel que soit l'état de l'alerte (partie, en cours, déjà partie, perdue, incertaine, jamais lancée), pour qu'un
visiteur sans mot de passe n'apprenne rien de cet état. L'état se lit sur les pages d'une session (PR07bR-2.3a-a).
"""
# ruff: noqa: F811 (les fixtures importées sont demandées par leur nom)
from __future__ import annotations

import pytest

import review_publier
from review_alerte_connexion import NON_PARTIE, PART
from test_review_alerte_connexion import ATTENDRE, FAIT, REFUS, Banc
from test_review_publier_actions import PHRASE, agir, session  # noqa: F401 (la fixture `session`)
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    _tls_de_la_doublure,
    connecter,
    ecoute,
    ecran,
    horloge,
    socket_tls,
)


def _jamais_lancee() -> Banc:
    return Banc([FAIT])


def _en_cours() -> Banc:
    b = Banc([FAIT], lancer=False)
    b.alerte.fermer()
    return b


def _deja_partie() -> Banc:
    b = Banc([FAIT])
    b.alerte.fermer()
    return b


def _perdue() -> Banc:
    b = Banc([REFUS])
    b.alerte.fermer()
    b.t += 300  # la suivante relance : `fermer()` dit « part », alors que la dernière est perdue
    return b


def _incertaine() -> Banc:
    b = Banc([ATTENDRE])
    b.appeler = lambda route, corps: (_ for _ in ()).throw(OSError("panne"))
    b.alerte._appeler = b.appeler
    b.alerte.fermer()
    b.t += 100  # moins de 15 min : la suivante dit « peut-être déjà partie »
    return b


def _lanceur_en_panne() -> Banc:
    b = Banc([FAIT])
    b.lanceur = lambda tache: (_ for _ in ()).throw(RuntimeError("plus de mémoire"))
    b.alerte._lanceur = b.lanceur
    return b


ETATS = [_jamais_lancee, _en_cours, _deja_partie, _perdue, _incertaine, _lanceur_en_panne]


def test_la_page_du_5e_echec_est_la_meme_octet_pour_octet_quel_que_soit_l_etat(ecoute, monkeypatch):
    textes, pages = [], []
    for i, etat in enumerate(ETATS):
        b = etat()
        monkeypatch.setattr(review_publier, "alerte", b.alerte)
        r = [connecter(adresse=f"192.168.77.{10 + i}", mot="faux") for _ in range(5)][-1]
        assert r.statut == 429 and PHRASE in r.corps
        pages.append(r.corps)
        textes.append(b.alerte.constat()[0])

    assert len(set(pages)) == 1  # l'horloge est figée : aucun horodatage ne diffère
    assert {"aucune", "perdue", "incertaine"} <= set(textes)  # les états vus étaient bien distincts
    assert "peuvent déclencher une alerte" in pages[0] and "salon" not in pages[0]


def test_fermer_est_appelee_pour_son_effet_et_son_texte_n_est_pas_dit(ecoute, monkeypatch):
    vus: list[int] = []
    monkeypatch.setattr(review_publier, "alerte", type("A", (), {"fermer": lambda self: vus.append(1) or PART + NON_PARTIE})())
    r = [connecter(mot="faux") for _ in range(5)][-1]

    assert vus == [1] and PHRASE in r.corps and PART.strip() not in r.corps and "n’est pas partie" not in r.corps


@pytest.mark.parametrize("etat", ETATS, ids=lambda f: f.__name__)
def test_le_5e_echec_d_une_action_dit_la_meme_phrase(etat, ecoute, session, monkeypatch):
    monkeypatch.setattr(review_publier, "alerte", etat().alerte)
    r = [agir("retablir", session, mot="faux") for _ in range(5)][-1]

    assert r.statut == 429 and PHRASE in r.corps and "salon" not in r.corps
