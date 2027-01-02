"""L'avis à lecture unique de l'écran « Publier » (PR-07b-R1, tranche R1.7a, 23/11 ; plan PR-07b-R § 3.6, PR07bR-D6, constat C-4).

Lecture unique, expiration, séparation par session, bornes, et la cible de la redirection de `conclure`. L'horloge est
injectée (F15) ; les attendus sont en dur (F6). Le parcours par les routes : `test_review_publier_303.py`.
"""
from __future__ import annotations

import logging

import pytest

from client_publieur import Reponse
from review_avis_publier import (
    BLOQUANTS_MAX,
    DUREE_AVIS,
    MAX_DETAIL,
    MAX_SESSIONS,
    MAX_TEXTE,
    BoiteAvis,
    conclure,
)

A, B = "jeton-a", "jeton-b"
AVIS = Reponse("suite", "BLOQUE-X levé")
SHA256_DE_A = "02f8a199e0ab177775384372b60aa6a55b07acc3f46976cde73717a2b6c96511"


class Temps:
    t = 1000.0

    def __call__(self) -> float:
        return self.t


class Reponses:
    """Le gestionnaire réduit à ce que `conclure` appelle."""

    def __init__(self) -> None:
        self.envois: list[tuple[int, dict]] = []

    def _send(self, code: int, corps: str = "", headers: dict | None = None) -> None:
        self.envois.append((code, headers or {}))


@pytest.fixture
def temps() -> Temps:
    return Temps()


@pytest.fixture
def boite(temps) -> BoiteAvis:
    return BoiteAvis(temps)


def test_les_bornes_sont_celles_du_plan():
    assert (DUREE_AVIS, MAX_SESSIONS, MAX_TEXTE, BLOQUANTS_MAX, MAX_DETAIL) == (120, 64, 2000, 20, 500)


def test_une_boite_vide_ne_rend_rien(boite):
    assert boite.lire(A) == {}


def test_la_lecture_rend_l_avis_et_l_efface(boite):
    boite.deposer(A, AVIS, ("un détail",))

    assert boite.lire(A) == {"avis": AVIS, "details": ("un détail",)}
    assert boite.lire(A) == {}


def test_l_avis_d_une_session_n_est_jamais_lu_par_une_autre(boite):
    boite.deposer(A, AVIS)

    assert boite.lire(B) == {}
    assert boite.lire(A)["avis"] == AVIS  # la lecture de B ne l'a pas consommé


def test_chaque_session_a_son_avis(boite):
    boite.deposer(A, AVIS)
    boite.deposer(B, Reponse("erreur", "autre"))

    assert boite.lire(A)["avis"].texte == "BLOQUE-X levé"
    assert boite.lire(B)["avis"].texte == "autre"


def test_la_cle_est_l_empreinte_du_jeton_jamais_le_jeton(boite):
    boite.deposer(A, AVIS)

    assert list(boite._avis) == [SHA256_DE_A]


def test_un_second_avis_remplace_le_premier(boite):
    boite.deposer(A, AVIS)
    boite.deposer(A, Reponse("attendre", "le dernier"))

    assert len(boite._avis) == 1
    assert boite.lire(A)["avis"].texte == "le dernier"


@pytest.mark.parametrize(("ecoule", "vu"), [(0, True), (119.999, True), (120, False), (500, False), (-0.001, False)],
                         ids=["aussitot", "juste-avant", "a-2-minutes", "bien-apres", "horloge-reculee"])
def test_l_avis_expire_en_2_minutes(ecoule, vu, boite, temps):
    boite.deposer(A, AVIS)
    temps.t += ecoule

    assert bool(boite.lire(A)) is vu
    assert boite._avis == {}  # lu ou expiré, il ne reste pas


def test_au_dela_de_64_sessions_la_plus_ancienne_sort(boite):
    for i in range(65):
        boite.deposer(f"jeton-{i}", AVIS)

    assert len(boite._avis) == 64
    assert boite.lire("jeton-0") == {}
    assert boite.lire("jeton-1")["avis"] == AVIS and boite.lire("jeton-64")["avis"] == AVIS


def test_un_nouveau_depot_rajeunit_la_session(boite):
    for i in range(64):
        boite.deposer(f"jeton-{i}", AVIS)
    boite.deposer("jeton-0", AVIS)
    boite.deposer("jeton-64", AVIS)

    assert boite.lire("jeton-0")["avis"] == AVIS
    assert boite.lire("jeton-1") == {}


def test_le_texte_est_borne_et_le_corps_n_est_pas_garde(boite):
    boite.deposer(A, Reponse("erreur", "x" * 2001, {"grand": "corps"}))

    assert boite.lire(A)["avis"] == Reponse("erreur", "x" * 2000)


def test_vingt_details_passent_sans_mention(boite):
    boite.deposer(A, AVIS, [f"d{i}" for i in range(20)])

    details = boite.lire(A)["details"]
    assert len(details) == 20 and details[-1] == "d19"


def test_au_dela_de_vingt_details_le_reste_est_compte(boite):
    boite.deposer(A, AVIS, [f"d{i}" for i in range(23)])

    details = boite.lire(A)["details"]
    assert len(details) == 21 and details[19] == "d19" and details[20] == "et 3 de plus"


def test_chaque_detail_est_borne(boite):
    boite.deposer(A, AVIS, ("y" * 501,))

    assert boite.lire(A)["details"] == ("y" * 500,)


def test_conclure_depose_et_redirige_vers_la_vue(boite):
    h = Reponses()

    conclure(h, boite, A, AVIS, "42-a9e5504dfc1b")

    assert h.envois == [(303, {"Location": "/publier?vue=42-a9e5504dfc1b"})]
    assert boite.lire(A)["avis"] == AVIS


def test_conclure_sans_vue_redirige_vers_l_actualisation(boite):
    h = Reponses()

    conclure(h, boite, A, AVIS)

    assert h.envois == [(303, {"Location": "/publier?actualise=1"})]


def test_conclure_transmet_les_details(boite):
    conclure(Reponses(), boite, A, AVIS, details=("un bloquant",))

    assert boite.lire(A)["details"] == ("un bloquant",)


@pytest.mark.parametrize("vue", ["", "//ailleurs.example", "https://ailleurs.example", "../x", "42-ZZZ", "42-a9e5504dfc1b\r\nSet-Cookie: x=1",
                                 "42-a9e5504dfc1b\n", "42-a9e5504dfc1b&actualise=1"],
                         ids=["vide", "double-barre", "absolue", "chemin", "hors-forme", "entete", "fin-de-ligne", "parametre"])
def test_conclure_ne_construit_jamais_une_cible_hors_de_la_forme(vue, boite, caplog):
    h = Reponses()

    with caplog.at_level(logging.DEBUG):
        conclure(h, boite, A, AVIS, vue)

    assert h.envois == [(303, {"Location": "/publier?actualise=1"})]
    assert boite.lire(A)["avis"] == AVIS  # l'action a eu lieu : son avis reste dit
    assert "hors de sa forme" in caplog.text  # F4 : le repli se journalise
    if vue:
        assert vue not in caplog.text  # une entrée non contrôlée ne va pas au journal
