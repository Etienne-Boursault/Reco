"""La date de sortie annoncée traverse la commande de l'œuvre et le rattachement (R4 B, 27/11/2026 ;
R4a-T3, 7/12/2026 ; « Q1 A », 7/12 : sur une carte déjà en ligne, la date passe par l'œuvre).

Table d'états (F10), chaque ligne a son test : la date de la carte est absente, présente, ou différente
de celle de la fiche et de celle d'une autre carte ; la fiche est existante ou neuve ; la correction est
faite à la relecture (`ecrire_carte`), défaite (« ↩ Annuler »), ou apportée par la finalisation
(`champs_de_fiche`, `neuves_a_aligner`). `year` suit la date par la règle d'`annee_qui_suit_la_date`,
jouée aussi sur `appliquer_sortie` (F2). F17 : une date refusée est vue avant toute écriture.
"""
# ruff: noqa: F811 (les fixtures `corpus` et `depot` viennent des fichiers d'aides)
from __future__ import annotations

from datetime import UTC, datetime

import pytest

import ecrire_oeuvre as eo
import rattachement_relecture as rr
from requalifier_mention import ABSENT
from review_edit_sortie import appliquer_sortie
from review_lock import acquire_pipeline_lock
from test_ecrire_oeuvre import SOURCE, carte, corpus, fiche, lire  # noqa: F401
from test_rattachement_relecture import (
    carte as carte_ep,
)
from test_rattachement_relecture import (
    commiter,
    depot,  # noqa: F401  (fixture)
    finaliser,
    mention,
)
from test_rattachement_relecture import (
    fiche as fiche_ep,
)

DATE = "2026-12-20"


# ===== la commande : relecture, « ↩ Annuler », refus ============================

def test_la_date_d_une_carte_en_ligne_va_sur_la_fiche_et_ses_soeurs(corpus):
    p_f, p_1, p_2 = fiche(corpus), carte(corpus, "ubm-1"), carte(corpus, "ubm-2")
    reco = {**lire(p_1), "releaseDate": DATE, "year": 2026}
    with acquire_pipeline_lock():
        ecriture = eo.ecrire_carte(p_1, reco, source_id=SOURCE)
    assert ecriture.champs == ("releaseDate", "year") and ecriture.cartes_ecrites == (str(p_2),)
    assert (lire(p_f)["releaseDate"], lire(p_f)["year"]) == (lire(p_2)["releaseDate"], lire(p_2)["year"]) == (DATE, 2026)
    assert "releaseDate" not in lire(p_1)  # la carte corrigée reste à l'appelant


def test_annuler_defait_la_date_et_l_annee_sur_la_fiche_et_les_soeurs(corpus):
    p_f, p_1, p_2 = fiche(corpus), carte(corpus, "ubm-1"), carte(corpus, "ubm-2")
    avant = eo.instantane_de_carte(SOURCE, "ubm-1")
    with acquire_pipeline_lock():
        ecriture = eo.ecrire_carte(p_1, {**lire(p_1), "releaseDate": DATE, "year": 2026}, source_id=SOURCE)
        assert eo.retablir_oeuvre(avant, ecriture.apres)
    assert all("releaseDate" not in lire(p) and "year" not in lire(p) for p in (p_f, p_2))


def test_retirer_la_date_la_retire_partout_sans_toucher_a_year(corpus):
    p_f = fiche(corpus, releaseDate=DATE, year=2026)
    p_1, p_2 = carte(corpus, "ubm-1", releaseDate=DATE, year=2026), carte(corpus, "ubm-2", releaseDate=DATE, year=2026)
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"releaseDate": ABSENT}, source_id=SOURCE)
    assert all("releaseDate" not in lire(p) and lire(p)["year"] == 2026 for p in (p_f, p_1, p_2))


@pytest.mark.parametrize("date", ["2026-02-30", "demain", "20261207", 20261207, "2026-12-20\n"])
def test_une_date_refusee_est_vue_avant_toute_ecriture(corpus, date):
    chemins = [fiche(corpus), carte(corpus, "ubm-1"), carte(corpus, "ubm-2")]
    avant = [p.read_bytes() for p in chemins]
    with acquire_pipeline_lock(), pytest.raises(ValueError, match="date de sortie refusée"):
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody", "releaseDate": date}, source_id=SOURCE)
    assert [p.read_bytes() for p in chemins] == avant  # le titre, valide, n'est pas écrit non plus


def test_la_fiche_refuse_aussi_une_date_qu_elle_a_deja_mal_formee(corpus):
    p_f = fiche(corpus, releaseDate="2026-02-30")
    carte(corpus, "ubm-1")
    avant = p_f.read_bytes()
    with acquire_pipeline_lock(), pytest.raises(ValueError, match="refusée"):
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody"}, source_id=SOURCE)
    assert p_f.read_bytes() == avant


def test_une_carte_revalidee_reprend_la_date_de_sa_fiche_ou_la_perd(corpus):
    fiche(corpus, releaseDate=DATE)
    carte(corpus, "ubm-1")
    reco = {"id": "ubm-1", "releaseDate": "2026-01-01"}
    eo.aligner_sur_fiche(SOURCE, reco)
    assert reco["releaseDate"] == DATE
    fiche(corpus)  # une fiche sans date
    eo.aligner_sur_fiche(SOURCE, reco)
    assert "releaseDate" not in reco


def test_champs_corriges_compte_la_date_comme_un_champ_d_oeuvre():
    assert eo.champs_corriges({"releaseDate": "2026-12-01"}, {"releaseDate": DATE}) == {"releaseDate": DATE}
    assert eo.champs_corriges({"releaseDate": DATE}, {}) == {"releaseDate": ABSENT}
    assert eo.champs_corriges({"releaseDate": DATE}, {"releaseDate": DATE}) == {}


# ===== `year` suit la date : une règle, deux appelants (F2) ======================

# (année avant, date avant, date nouvelle, année après) : l'année suit si elle manque ou venait de l'ancienne date.
SUIT = [(None, None, DATE, 2026), (2025, "2025-03-01", DATE, 2026), (2019, "2025-03-01", DATE, 2019),
        (2019, None, DATE, 2019), (2026, "2026-01-01", "2026-12-20", 2026)]


@pytest.mark.parametrize(("annee", "avant", "apres", "attendu"), SUIT)
def test_l_annee_suit_la_date_par_la_meme_regle_a_la_relecture_et_au_rattachement(
        monkeypatch, annee, avant, apres, attendu):
    for nom in ("RECO_LIENS_REGLES", "RECO_OEUVRE_RELECTURE", "RECO_RATTACHEMENT"):
        monkeypatch.setenv(nom, "1")
    reco = {"id": "r1", "types": ["album"], "year": annee, "releaseDate": avant}
    reco = {k: v for k, v in reco.items() if v is not None}
    assert appliquer_sortie(reco, {"releaseDate": [apres]}, datetime(2026, 11, 27, tzinfo=UTC)) is None
    suivie = eo.annee_qui_suit_la_date(annee, avant, apres)
    assert reco["year"] == attendu == (annee if suivie is None else suivie)


# ===== la finalisation : une carte qui rejoint une fiche ========================

def test_une_carte_datee_donne_sa_date_et_son_annee_a_la_fiche_et_a_ses_soeurs(depot):
    p_f = fiche_ep(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = carte_ep(depot, "ubm-1", guid="g1")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate=DATE)
    plan = finaliser()
    assert not plan.refused
    assert [(lire(p)["releaseDate"], lire(p)["year"]) for p in (p_f, p_1, p_9)] == [(DATE, 2026)] * 3


def test_une_carte_sans_date_prend_celle_de_la_fiche(depot):
    p_f = fiche_ep(depot, "aaaa0001")
    p_f.write_text(p_f.read_text(encoding="utf-8").replace('"types"', f'"releaseDate": "{DATE}", "types"'), encoding="utf-8")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9")
    assert not finaliser().refused
    assert lire(p_9)["releaseDate"] == lire(p_f)["releaseDate"] == DATE


def test_la_date_de_la_carte_l_emporte_sur_celle_de_la_fiche_mais_pas_sur_une_autre_annee(depot):
    p_f = fiche_ep(depot, "aaaa0001")
    p_f.write_text(p_f.read_text(encoding="utf-8").replace('"types"', '"releaseDate": "2025-03-01", "year": 2019, "types"'),
                   encoding="utf-8")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate=DATE)
    assert not finaliser().refused
    assert (lire(p_f)["releaseDate"], lire(p_9)["releaseDate"]) == (DATE, DATE) and lire(p_f)["year"] == 2019


def test_l_annee_de_la_fiche_posee_a_la_main_s_impose_a_la_carte_datee_dont_la_review_a_pose_l_annee_de_la_date(depot):
    """Revue de R4a, tour 1 (RV1-3, 7/12) : la fiche dit 2020 sans date ; le brouillon, daté 2027-03-01, a reçu 2027 de `appliquer_sortie`."""
    p_f = fiche_ep(depot, "aaaa0001")
    p_f.write_text(p_f.read_text(encoding="utf-8").replace('"types"', '"year": 2020, "types"'), encoding="utf-8")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate="2027-03-01", year=2027)
    assert not finaliser().refused
    assert [(lire(p)["releaseDate"], lire(p)["year"]) for p in (p_f, p_9)] == [("2027-03-01", 2020)] * 2


def test_une_annee_posee_a_la_main_sur_une_carte_s_impose_a_la_fiche_sans_annee_et_a_toutes_les_cartes(depot):
    """Revue de R4a, tour 2 (RV2-4, scénario c, 7/12) : la fiche n'a ni année ni date, la carte porte 2019 à la main."""
    p_f = fiche_ep(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = carte_ep(depot, "ubm-1", guid="g1")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate="2027-03-01", year=2019)
    assert not finaliser().refused
    assert [(lire(p)["releaseDate"], lire(p)["year"]) for p in (p_f, p_1, p_9)] == [("2027-03-01", 2019)] * 3


def test_l_annee_de_la_fiche_s_impose_a_la_carte_meme_quand_la_date_ne_change_nulle_part(depot):
    """Revue de R4a, tour 2 (RV2-3, scénario b, 7/12) : fiche 2020 datée 2027-03-01, carte de même date d'année 2027."""
    p_f = fiche_ep(depot, "aaaa0001")
    p_f.write_text(p_f.read_text(encoding="utf-8").replace(
        '"types"', '"releaseDate": "2027-03-01", "year": 2020, "types"'), encoding="utf-8")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate="2027-03-01", year=2027)
    assert not finaliser().refused
    assert [(lire(p)["releaseDate"], lire(p)["year"]) for p in (p_f, p_9)] == [("2027-03-01", 2020)] * 2


# F10 (revue de R4a, tour 2, 7/12) : la table d'états de l'année que vise une date, pour `champs_de_fiche`.
# L'année présente est celle de la fiche, sinon la première des cartes ; elle suit la date seulement si elle manque
# ou venait de l'ancienne date de la fiche ; toutes les copies s'y alignent dès qu'une date est en jeu, qu'elle change ou non.
# Une seule carte ici : deux cartes d'années différentes sans année de fiche sont un conflit (D2, `CONFLITS_ANNEE` ci-dessous).
# (année de la fiche, date de la fiche, année de la carte, année écrite : None si rien à écrire)
ANNEE = [
    (None, None, None, 2026),       # rien de présent : l'année de la date
    (2020, None, 2026, 2020),       # la fiche l'emporte sur l'année que la carte a reçue de sa date
    (2025, "2025-03-01", 2025, 2026),  # venue de l'ancienne date : suit la nouvelle
    (2020, DATE, 2026, 2020),       # même date partout, années différentes : la fiche (RV2-3)
    (None, None, 2019, 2019),       # fiche sans année : celle de la carte, posée à la main (RV2-4)
    (None, DATE, None, 2026),       # même date partout, aucune année : l'année de la date (RV2-3)
    (2026, DATE, 2026, None),       # tout est déjà d'accord : rien à écrire
    (2020, None, None, 2020),       # la carte sans année prend celle de la fiche
    (None, "2025-03-01", 2019, 2019),  # une année de carte qui n'est pas celle de l'ancienne date reste
    (None, "2025-03-01", 2025, 2026),  # venue de l'ancienne date de la fiche : suit
]


@pytest.mark.parametrize(("annee_fiche", "date_fiche", "annee_carte", "attendu"), ANNEE)
def test_l_annee_que_vise_la_date_selon_la_table_d_etats(annee_fiche, date_fiche, annee_carte, attendu):
    f = {"title": "X", "creator": "C", "types": ["film"],
         **({"year": annee_fiche} if annee_fiche else {}), **({"releaseDate": date_fiche} if date_fiche else {})}
    c = {"id": "ubm-9", "title": "X", "creator": "C", "types": ["film"], "releaseDate": DATE,
         **({"year": annee_carte} if annee_carte else {})}
    champs, conflits = rr.champs_de_fiche(f, [c])
    assert conflits == [] and champs.get("year") == attendu


# D2 (dernier tour de revue de R4a, 7/12) : quand la fiche n'a pas d'année et qu'une date est en jeu, deux cartes qui portent
# deux années différentes sont un conflit (refus, rien d'écrit, l'éditeur tranche) ; une seule année présente, ou aucune : pas de conflit.
# (année de la fiche, années des cartes, ce que dit le conflit ; None : pas de conflit)
CONFLITS_ANNEE = [
    (None, [2020, 2027], "plusieurs cartes retiennent une année différente, « 2020 » (ubm-1), « 2027 » (ubm-2)"),
    (None, [2019, 2019, 2020], "plusieurs cartes retiennent une année différente, « 2019 » (ubm-1, ubm-2), « 2020 » (ubm-3)"),
    (None, [2025, 2026], "plusieurs cartes retiennent une année différente, « 2025 » (ubm-1), « 2026 » (ubm-2)"),  # 2025 laissée par une date retirée
    (None, [2019, 2019], None),     # la même année deux fois
    (None, [None, 2019], None),     # une seule année présente : elle l'emporte
    (None, [None, None], None),     # aucune : l'année de la date
    (2020, [2019, 2027], None),     # la fiche a une année : elle l'emporte, rien à départager
]


@pytest.mark.parametrize(("annee_fiche", "annees", "attendu"), CONFLITS_ANNEE)
def test_deux_cartes_deux_annees_sans_annee_de_fiche_sont_un_conflit_nomme(annee_fiche, annees, attendu):
    f = {"title": "X", "creator": "C", "types": ["film"], **({"year": annee_fiche} if annee_fiche else {})}
    cartes = [{"id": f"ubm-{i}", "title": "X", "creator": "C", "types": ["film"], "releaseDate": DATE,
               **({"year": a} if a else {})} for i, a in enumerate(annees, 1)]
    _, conflits = rr.champs_de_fiche(f, cartes)
    assert conflits == ([attendu] if attendu else [])


def test_deux_cartes_deux_annees_refusent_l_episode_pour_une_fiche_existante_sans_annee(depot):
    """D2 : le cas où la date retirée a laissé 2025 sur une carte, et où une autre carte a l'année de sa date."""
    p_f = fiche_ep(depot, "aaaa0001")
    commiter(depot)
    p_8, p_9 = carte_ep(depot, "ubm-8", year=2025), carte_ep(depot, "ubm-9", releaseDate=DATE, year=2026)
    avant = [p.read_bytes() for p in (p_f, p_8, p_9)]
    plan = finaliser()
    assert plan.refused and "plusieurs cartes retiennent une année différente, « 2025 » (ubm-8), « 2026 » (ubm-9)" in plan.errors[0]
    assert [p.read_bytes() for p in (p_f, p_8, p_9)] == avant


def test_deux_cartes_deux_annees_ne_refusent_pas_une_fiche_existante_qui_a_une_annee(depot):
    p_f = fiche_ep(depot, "aaaa0001")
    p_f.write_text(p_f.read_text(encoding="utf-8").replace('"types"', '"year": 2020, "types"'), encoding="utf-8")
    commiter(depot)
    p_8, p_9 = carte_ep(depot, "ubm-8", releaseDate=DATE, year=2019), carte_ep(depot, "ubm-9", releaseDate=DATE, year=2027)
    assert not finaliser().refused
    assert [(lire(p)["releaseDate"], lire(p)["year"]) for p in (p_f, p_8, p_9)] == [(DATE, 2020)] * 3


def test_deux_cartes_deux_dates_refusent_l_episode_avec_leur_message_sans_rien_ecrire(depot):
    p_f = fiche_ep(depot, "aaaa0001")
    commiter(depot)
    p_8, p_9 = carte_ep(depot, "ubm-8", releaseDate="2026-12-21"), carte_ep(depot, "ubm-9", releaseDate=DATE)
    avant = [p.read_bytes() for p in (p_f, p_8, p_9)]
    plan = finaliser()
    assert plan.refused and ("plusieurs cartes retiennent une date de sortie différente, « 2026-12-21 » (ubm-8), "
                             "« 2026-12-20 » (ubm-9)") in plan.errors[0]
    assert [p.read_bytes() for p in (p_f, p_8, p_9)] == avant


def test_deux_cartes_de_meme_date_ne_font_pas_de_conflit(depot):
    p_f = fiche_ep(depot, "aaaa0001")
    commiter(depot)
    carte_ep(depot, "ubm-8", releaseDate=DATE)
    carte_ep(depot, "ubm-9", releaseDate=DATE)
    assert not finaliser().refused and lire(p_f)["releaseDate"] == DATE


def test_une_date_refusee_a_la_finalisation_n_ecrit_rien(depot):
    p_f = fiche_ep(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate="2026-02-30")
    avant = [p.read_bytes() for p in (p_f, p_9)]
    plan = finaliser()
    assert plan.refused and "2026-02-30" in plan.errors[0]
    assert [p.read_bytes() for p in (p_f, p_9)] == avant and not list((depot / "mentions").rglob("ubm-9.json"))


def test_une_reprise_reecrit_la_date_et_l_annee_que_l_ecriture_notait():
    f = {"title": "X", "creator": "C", "types": ["film"], "releaseDate": DATE, "year": 2026}
    carte_ = {"id": "ubm-9", **f}
    note = rr.noter_reprise(dict(carte_), "x", {"releaseDate": DATE, "year": 2026})
    assert rr.champs_de_fiche(f, [carte_]) == ({}, [])
    assert rr.champs_de_fiche(f, [note]) == ({"releaseDate": DATE, "year": 2026}, [])


# ===== une fiche neuve que rejoignent d'autres cartes ===========================

def test_la_fiche_neuve_prend_la_premiere_date_presente_et_ses_cartes_s_alignent(depot):
    fiche_ep(depot, "aaaa0001")  # même clé : la voisine « nouvelle » emporte l'autre carte
    commiter(depot)
    p_8 = carte_ep(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE})
    p_9 = carte_ep(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate=DATE)
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1
    neuve = depot / "items" / SOURCE / f"{plan.items_created[0]}.json"
    assert [(lire(p)["releaseDate"], lire(p)["year"]) for p in (neuve, p_8, p_9)] == [(DATE, 2026)] * 3


def test_une_fiche_neuve_aux_annees_contraires_refuse_l_episode_sans_rien_ecrire(depot):
    """Dernier tour de revue de R4a (D2, 7/12) : deux brouillons de même date, l'un d'année 2020 à la main, l'autre
    2027 venue de sa date. Le scénario (a) du tour 2 les alignait sur 2020 en silence ; c'est un conflit, comme un titre."""
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")  # le registre exige un dépôt suivi
    commiter(depot)
    cartes = [carte_ep(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate="2027-03-01", year=2020),
              carte_ep(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate="2027-03-01", year=2027)]
    avant = [p.read_bytes() for p in cartes]
    plan = finaliser()
    assert plan.refused and "plusieurs cartes retiennent une année différente, « 2020 » (ubm-8), « 2027 » (ubm-9)" in plan.errors[0]
    assert "retiens la même valeur sur chacune à la relecture" in plan.errors[0]
    assert [p.read_bytes() for p in cartes] == avant
    assert sorted(p.name for p in (depot / "items" / SOURCE).iterdir()) == ["aaaa0002.json"]
    assert not list((depot / "mentions").rglob("ubm-*.json"))


def test_une_fiche_neuve_dont_les_cartes_ont_deux_annees_sans_date_en_jeu_n_a_pas_de_conflit(depot):
    """D2 : sans date en jeu, les années ne sont pas alignées : rien à départager."""
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")
    commiter(depot)
    cartes = [carte_ep(depot, "ubm-7", rattachement={"oeuvre": rr.NOUVELLE}, year=2019),
              carte_ep(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE}, year=2020)]
    assert not finaliser().refused
    assert [lire(p).get("year") for p in cartes] == [2019, 2020]


def test_une_fiche_neuve_prend_l_annee_a_la_main_d_une_seconde_carte_quand_la_premiere_n_en_a_pas(depot):
    """RV2-2 : la première carte n'a ni date ni année, la seconde 2019 à la main et une date ; `avec_la_carte` aurait
    donné l'année de la date (2027) à la fiche neuve, et la carte 2019 serait restée seule."""
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")
    commiter(depot)
    cartes = [carte_ep(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE}),
              carte_ep(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate="2027-03-01", year=2019)]
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1
    neuve = depot / "items" / SOURCE / f"{plan.items_created[0]}.json"
    assert [(lire(p)["releaseDate"], lire(p)["year"]) for p in (neuve, *cartes)] == [("2027-03-01", 2019)] * 3


def test_une_fiche_neuve_aux_dates_contraires_refuse_l_episode_comme_une_fiche_existante_sans_rien_ecrire(depot):
    """Correction après remise (7/12) : même sortie qu'une fiche existante, pas de date perdue en silence (F4)."""
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")  # le registre exige un dépôt suivi
    commiter(depot)
    p_8 = carte_ep(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate="2026-12-21")
    p_9 = carte_ep(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate=DATE)
    avant = [p.read_bytes() for p in (p_8, p_9)]
    plan = finaliser()
    assert plan.refused and ("plusieurs cartes retiennent une date de sortie différente, « 2026-12-21 » (ubm-8), "
                             "« 2026-12-20 » (ubm-9)") in plan.errors[0]
    assert "retiens la même valeur sur chacune à la relecture" in plan.errors[0]
    assert [p.read_bytes() for p in (p_8, p_9)] == avant
    assert sorted(p.name for p in (depot / "items" / SOURCE).iterdir()) == ["aaaa0002.json"]
    assert not list((depot / "mentions").rglob("ubm-*.json"))


def test_une_fiche_neuve_a_deux_cartes_de_meme_date_et_une_sans_date_n_a_pas_de_conflit(depot):
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")
    commiter(depot)
    cartes = [carte_ep(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate=DATE),
              carte_ep(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate=DATE),
              carte_ep(depot, "ubm-7", rattachement={"oeuvre": rr.NOUVELLE})]
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1
    assert [lire(p)["releaseDate"] for p in cartes] == [DATE] * 3


def test_la_fiche_neuve_garde_la_date_de_la_premiere_carte_meme_sans_annee(depot):
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")  # le registre exige un dépôt suivi
    commiter(depot)
    p_8 = carte_ep(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE}, releaseDate=DATE)
    p_9 = carte_ep(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE})
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1
    neuve = depot / "items" / SOURCE / f"{plan.items_created[0]}.json"
    assert [lire(p)["releaseDate"] for p in (neuve, p_8, p_9)] == [DATE] * 3


def test_sans_le_rattachement_la_date_reste_sur_la_carte_et_la_fiche_existante_n_est_pas_touchee(depot, monkeypatch):
    monkeypatch.delenv(rr.VARIABLE)
    p_f = fiche_ep(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate=DATE)
    assert not finaliser().refused
    assert "releaseDate" not in lire(p_f) and lire(p_9)["releaseDate"] == DATE


def test_sans_le_rattachement_la_date_d_une_seconde_carte_de_meme_cle_absente_de_la_fiche_neuve_est_signalee(depot, monkeypatch):
    """Revue de R4a, tour 1 (RV1-6, 7/12 ; F4) puis tour 2 (RV2-8) : sans rattachement, la première carte emporte la fiche
    neuve ; la date de la seconde ne l'atteint pas, et cela se signale (ce que lit l'éditeur) au lieu de se perdre.
    La carte garde sa date."""
    monkeypatch.delenv(rr.VARIABLE)
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")  # le registre exige un dépôt suivi
    commiter(depot)
    p_8 = carte_ep(depot, "ubm-8")
    p_9 = carte_ep(depot, "ubm-9", releaseDate=DATE)
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1
    assert "releaseDate" not in lire(depot / "items" / SOURCE / f"{plan.items_created[0]}.json") and lire(p_9)["releaseDate"] == DATE
    assert len(plan.signalements) == 1 and plan.signalements[0].startswith("ubm-9 : ") and DATE in plan.signalements[0]
    assert "absente de la fiche" in plan.signalements[0] and "releaseDate" not in lire(p_8)


def test_sans_le_rattachement_une_fiche_neuve_deja_datee_dit_que_la_date_de_la_seconde_carte_est_differente(depot, monkeypatch):
    """RV2-8 : la fiche neuve porte déjà la date de la première carte ; la seconde en a une autre."""
    monkeypatch.delenv(rr.VARIABLE)
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")
    commiter(depot)
    carte_ep(depot, "ubm-8", releaseDate="2026-12-21")
    p_9 = carte_ep(depot, "ubm-9", releaseDate=DATE)
    plan = finaliser()
    assert not plan.refused and len(plan.signalements) == 1 and lire(p_9)["releaseDate"] == DATE
    assert plan.signalements[0].startswith("ubm-9 : ") and "différente de celle de la fiche" in plan.signalements[0]
    assert "2026-12-21" in plan.signalements[0]


def test_sans_le_rattachement_une_carte_ecartee_n_avertit_pas_de_sa_date(depot, monkeypatch):
    """RV2-8 : une carte écartée désigne souvent une autre œuvre ; son écart de date n'est pas à dire."""
    monkeypatch.delenv(rr.VARIABLE)
    fiche_ep(depot, "aaaa0002", titre="Autre chose", createur="Quelqu'un")
    commiter(depot)
    carte_ep(depot, "ubm-8")
    carte_ep(depot, "ubm-9", releaseDate=DATE, status="discarded")
    plan = finaliser()
    assert not plan.refused and plan.signalements == []


def test_sans_le_rattachement_la_date_d_une_carte_qui_rejoint_une_fiche_existante_sans_date_est_signalee(depot, monkeypatch):
    """RV2-9 : la carte datée rejoint une fiche existante ; la fiche n'est pas touchée, et l'écart se dit."""
    monkeypatch.delenv(rr.VARIABLE)
    p_f = fiche_ep(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte_ep(depot, "ubm-9", releaseDate=DATE)
    plan = finaliser()
    assert not plan.refused and "releaseDate" not in lire(p_f) and lire(p_9)["releaseDate"] == DATE
    assert len(plan.signalements) == 1 and plan.signalements[0].startswith("ubm-9 : ")
    assert "absente de la fiche aaaa0001" in plan.signalements[0]


def test_sans_le_rattachement_une_carte_de_meme_date_que_sa_fiche_existante_ne_signale_rien(depot, monkeypatch):
    monkeypatch.delenv(rr.VARIABLE)
    p_f = fiche_ep(depot, "aaaa0001")
    p_f.write_text(p_f.read_text(encoding="utf-8").replace('"types"', f'"releaseDate": "{DATE}", "types"'), encoding="utf-8")
    commiter(depot)
    carte_ep(depot, "ubm-9", releaseDate=DATE)
    plan = finaliser()
    assert not plan.refused and plan.signalements == []


def test_le_message_de_fin_d_episode_donne_aux_dates_leur_propre_titre():
    """Dernier tour de revue de R4a (D4, 7/12) : une date non portée n'est pas un identifiant ; chacune sous son titre."""
    from types import SimpleNamespace as NS

    from finalisation_message import message
    from rattachement_choix import date_non_portee

    identifiant = "« Mortel » rattachée à aaaa0001, qui a absorbé aaaa0002 (refusable à la relecture)"
    date = date_non_portee(NS(id="aaaa0001", release_date=DATE), {"id": "ubm-9"}, NS(release_date=None))
    rapport = NS(linked=[], outcomes=[])
    plan = NS(items_created=[], items_reused=["aaaa0001"], mentions_created=["ubm-1"], signalements=[identifiant, date])
    texte = message("Épisode", rapport, plan, [])
    assert f"Identifiants à vérifier :\n• {identifiant}\n" in texte and f"Dates à vérifier :\n• {date}" in texte
    assert texte.count("• ubm-9 : sa date de sortie") == 1 and "Identifiants à vérifier :\n• ubm-9" not in texte
    plan.signalements = [date]
    assert "Identifiants à vérifier" not in message("Épisode", rapport, plan, [])
    plan.signalements = [identifiant]
    assert "Dates à vérifier" not in message("Épisode", rapport, plan, [])
