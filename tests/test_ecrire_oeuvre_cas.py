"""Les cas de `tools/ecrire_oeuvre.py` relevés à la seconde revue de 2a
(PR-MC-outils-2) : `tmdb` sur chaque copie, l'ordre des liens ajoutés, un
attribut retiré, l'index et la réécriture de même taille, l'annulation.

Les aides et le corpus viennent de `test_ecrire_oeuvre.py`.
"""
# ruff: noqa: F811 (les fixtures `corpus` et `oeuvre` viennent du fichier d'aides)
from __future__ import annotations

import json
import os

import pytest

import ecrire_oeuvre as eo
from ecrire_oeuvre import Liste
from requalifier_mention import ABSENT
from review_lock import acquire_pipeline_lock
from test_ecrire_oeuvre import (  # noqa: F401 (corpus : la fixture)
    SOURCE,
    carte,
    corpus,
    ecrire,
    fiche,
    lire,
)

PAGE = "https://www.themoviedb.org/tv/60715/watch?locale=FR"


def test_tmdb_suit_chaque_copie_meme_quand_la_carte_corrigee_n_en_avait_pas(corpus):
    """La fiche a un `tmdb` (une série) que la carte n'a pas : y poser un film
    retire de la fiche le type et la page de la série."""
    p_f = fiche(corpus, externalIds={"tmdb": 60715, "tmdbType": "tv", "watchPage": PAGE})
    p_1 = carte(corpus, "ubm-1", externalIds={})
    p_2 = carte(corpus, "ubm-2", externalIds={"tmdb": "60715", "tmdbType": "tv"})
    corrigee = {**lire(p_1), "externalIds": {"tmdb": "12345"}}
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    assert lire(p_f)["externalIds"] == {"tmdb": 12345}
    assert lire(p_2)["externalIds"] == {"tmdb": "12345"}
    assert corrigee["externalIds"] == {"tmdb": "12345"}


def test_tmdb_inchange_ou_un_type_pose_avec_lui_ne_retirent_rien(corpus):
    p_f = fiche(corpus, externalIds={"tmdb": 60715, "tmdbType": "tv", "watchPage": "https://www.justwatch.com/x"})
    carte(corpus, "ubm-1", externalIds={"tmdb": "60715"})
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"externalIds.tmdb": "60715"}, source_id=SOURCE)
        assert lire(p_f)["externalIds"]["tmdbType"] == "tv"
        eo.ecrire_oeuvre("abc12345", {"externalIds.tmdb": "1", "externalIds.tmdbType": "movie"}, source_id=SOURCE)
    # La page d'un autre site reste ; le type posé avec le numéro aussi.
    assert lire(p_f)["externalIds"] == {"tmdb": 1, "tmdbType": "movie", "watchPage": "https://www.justwatch.com/x"}


def test_retirer_tmdb_retire_aussi_son_type_et_sa_page(corpus):
    p_f = fiche(corpus, externalIds={"tmdb": 60715, "tmdbType": "tv", "watchPage": PAGE})
    carte(corpus, "ubm-1")
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"externalIds.tmdb": ABSENT}, source_id=SOURCE)
    assert "externalIds" not in lire(p_f)


def test_les_liens_ajoutes_gardent_leur_ordre_partout(corpus):
    x = {"label": "X", "url": "https://x.example/"}
    a, b = {"label": "A", "url": "https://a.example/"}, {"label": "B", "url": "https://b.example/"}
    p_f = fiche(corpus, customLinks=[x])
    p_1, p_2 = carte(corpus, "ubm-1", customLinks=[x]), carte(corpus, "ubm-2", customLinks=[x])
    corrigee = {**lire(p_1), "customLinks": [x, a, b]}
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    assert lire(p_f)["customLinks"] == lire(p_2)["customLinks"] == [x, a, b]


def test_un_attribut_retire_sur_la_carte_l_est_partout_les_autres_attributs_restent(corpus):
    logo = {"label": "Site", "url": "https://a.example/", "logoUrl": "https://a.example/l.png"}
    p_f = fiche(corpus, customLinks=[{**logo, "kind": "official"}])
    p_1, p_2 = carte(corpus, "ubm-1", customLinks=[logo]), carte(corpus, "ubm-2", customLinks=[logo])
    corrigee = {**lire(p_1), "customLinks": [{"label": "Site", "url": "https://a.example/"}]}
    assert eo.champs_corriges(lire(p_1), corrigee)["customLinks"].effaces == (("https://a.example/", ("logoUrl",)),)
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    assert lire(p_f)["customLinks"] == [{"label": "Site", "url": "https://a.example/", "kind": "official"}]
    assert lire(p_2)["customLinks"] == [{"label": "Site", "url": "https://a.example/"}]


def test_une_reecriture_de_meme_taille_dans_le_meme_battement_est_vue(corpus):
    fiche(corpus)
    carte(corpus, "ubm-1")
    carte(corpus, "ubm-2", iid="abc99999")
    p = corpus / "mentions" / SOURCE / "ubm-2.json"
    assert eo.impact(SOURCE, "ubm-1").cartes == 1
    st = p.stat()
    p.write_text(p.read_text(encoding="utf-8").replace("abc99999", "abc12345"), encoding="utf-8")
    os.utime(p, ns=(st.st_atime_ns, st.st_mtime_ns))
    assert p.stat().st_size == st.st_size and p.stat().st_mtime_ns == st.st_mtime_ns
    assert eo.impact(SOURCE, "ubm-1").cartes == 2


def test_l_instantane_d_apres_est_celui_de_l_ecriture(corpus):
    fiche(corpus)
    p_1 = carte(corpus, "ubm-1")
    carte(corpus, "ubm-2")
    corrigee = {**lire(p_1), "title": "Mister Nobody"}
    with acquire_pipeline_lock():
        e = eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    ecrire(p_1, corrigee)
    assert json.loads(json.dumps(e.apres)) == eo.instantane_de_carte(SOURCE, "ubm-1")


def test_annuler_laisse_une_carte_arrivee_entre_les_deux_instantanes(corpus):
    fiche(corpus)
    carte(corpus, "ubm-1")
    avant = eo.instantane_de_carte(SOURCE, "ubm-1")
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody"}, source_id=SOURCE)
        p_3 = carte(corpus, "ubm-3")
        ecrire(p_3, {**lire(p_3), "title": "Mister Nobody"})
        apres = eo.instantane_de_carte(SOURCE, "ubm-1")
        eo.retablir_oeuvre(avant, apres)
    assert lire(p_3)["title"] == "Mister Nobody"


def test_la_carte_a_retablir_garde_les_champs_d_oeuvre_courants_sauf_ce_que_la_correction_a_change():
    snapshot = {"id": "ubm-1", "status": "draft", "title": "A", "year": 2000, "types": ["film"]}
    courante = {"id": "ubm-1", "status": "validated", "title": "B", "year": 2010, "types": ["film", "serie"]}
    # Une décision (« Valider ») : les champs d'œuvre restent ceux d'aujourd'hui.
    assert eo.carte_a_retablir(snapshot, courante, None, None) == {
        "id": "ubm-1", "status": "draft", "title": "B", "year": 2010, "types": ["film", "serie"]}
    # Une correction du titre A→B : défaite ; l'année, changée depuis par une autre carte, reste.
    avant, apres = {"title": "A", "year": 2000, "types": ["film"]}, {"title": "B", "year": 2000, "types": ["film"]}
    assert eo.carte_a_retablir(snapshot, courante, avant, apres) == {
        "id": "ubm-1", "status": "draft", "title": "A", "year": 2010, "types": ["film", "serie"]}
    # Retirée depuis : le champ reste absent.
    assert "year" not in eo.carte_a_retablir(snapshot, {"id": "ubm-1"}, avant, apres)


def test_un_changement_de_liste_garde_ses_attributs_effaces_au_controle(corpus):
    p_f = fiche(corpus, watchProviders=[{"name": "P", "url": "https://p.example/", "region": "FR"}])
    carte(corpus, "ubm-1")
    changement = Liste(({"label": "P", "url": "https://p.example/"},), (), (("https://p.example/", ("region",)),))
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"watchProviders": changement}, source_id=SOURCE)
    assert lire(p_f)["watchProviders"] == [{"name": "P", "url": "https://p.example/"}]


# ===== `isbns` suit `isbn` (« ISBN-MULTI A », 14/12/2026) ===========================
# Voisin : `test_tmdb_suit_chaque_copie_…`, la même règle de suite pour `tmdb` ; ce fichier-ci a la place des cas.
A, B, C, D = "9782070360024", "9782253007029", "9782017101017", "9782843860010"
LISTE = {"isbn": A, "isbns": f"{A} {B} {C}"}
# Un `isbn` changé : (nouvelle valeur, `isbns` attendu partout) ; D est hors de la liste, ABSENT retire l'`isbn`.
SUITES = [(B, f"{B} {A} {C}"), (D, None), (ABSENT, None), (A, f"{A} {B} {C}")]


def _trois_copies(corpus):
    """La fiche et deux cartes, chacune avec la liste « A B C » ; `isbn` = A."""
    p_f = fiche(corpus, externalIds={"tmdb": 31011, **LISTE})
    return p_f, carte(corpus, "ubm-1", externalIds={**LISTE}), carte(corpus, "ubm-2", externalIds={**LISTE})


@pytest.mark.parametrize(("nouveau", "isbns"), SUITES)
def test_isbns_suit_isbn_sur_chaque_copie_par_ecrire_oeuvre(corpus, nouveau, isbns):
    copies = _trois_copies(corpus)
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"externalIds.isbn": nouveau}, source_id=SOURCE)
    for p in copies:
        ids = lire(p).get("externalIds", {})
        assert ids.get("isbns") == isbns and ids.get("isbn") == (None if nouveau is ABSENT else nouveau)


@pytest.mark.parametrize(("nouveau", "isbns"), SUITES)
def test_isbns_suit_isbn_d_une_carte_corrigee_sur_chaque_copie_et_sur_elle(corpus, nouveau, isbns):
    p_f, p_1, p_2 = _trois_copies(corpus)
    corrigee = {**lire(p_1), "externalIds": {k: v for k, v in lire(p_1)["externalIds"].items() if k != "isbn"}}
    if nouveau is not ABSENT:
        corrigee["externalIds"]["isbn"] = nouveau
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    assert [lire(p).get("externalIds", {}).get("isbns") for p in (p_f, p_2)] == [isbns, isbns]
    assert corrigee.get("externalIds", {}).get("isbns") == isbns  # la carte corrigée, écrite par l'appelant


def test_un_isbn_inchange_ou_ecrit_avec_sa_liste_ne_touche_pas_la_liste(corpus):
    p_f, p_1, _ = _trois_copies(corpus)
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"externalIds.isbn": A, "title": "Mister Nobody"}, source_id=SOURCE)
        assert lire(p_f)["externalIds"]["isbns"] == f"{A} {B} {C}"
        eo.ecrire_oeuvre("abc12345", {"externalIds.isbn": D, "externalIds.isbns": f"{D} {A}"}, source_id=SOURCE)
    assert {k: lire(p_1)["externalIds"][k] for k in ("isbn", "isbns")} == {"isbn": D, "isbns": f"{D} {A}"}


def test_une_carte_corrigee_qui_ecrit_isbn_et_isbns_ensemble_garde_sa_liste(corpus):
    p_f, p_1, p_2 = _trois_copies(corpus)
    corrigee = {**lire(p_1), "externalIds": {"isbn": D, "isbns": f"{D} {A}"}}
    with acquire_pipeline_lock():
        eo.ecrire_carte(p_1, corrigee, source_id=SOURCE)
    assert [lire(p)["externalIds"]["isbns"] for p in (p_f, p_2)] == [f"{D} {A}"] * 2 and corrigee["externalIds"]["isbns"] == f"{D} {A}"


def test_une_carte_revalidee_garde_les_isbns_de_sa_fiche_ou_les_perd(corpus):
    fiche(corpus, externalIds={"isbn": B, "isbns": f"{B} {C}"})
    carte(corpus, "ubm-1")
    reco = {"id": "ubm-1", "externalIds": {"isbn": A, "isbns": f"{A} {B}"}}
    eo.aligner_sur_fiche(SOURCE, reco)
    assert reco["externalIds"] == {"isbn": B, "isbns": f"{B} {C}"}
    fiche(corpus, externalIds={"isbn": D})  # la fiche n'a plus de liste ; l'`isbn` de la carte est celui de la fiche
    reco = {"id": "ubm-1", "externalIds": {"isbn": A, "isbns": f"{A} {B}"}}
    eo.aligner_sur_fiche(SOURCE, reco)
    assert reco["externalIds"] == {"isbn": D}


@pytest.mark.parametrize("mal", [f"{A} {A}", f"{A}  {B}", f"{A} 9782070360025", 12, ""])
def test_un_isbns_mal_forme_est_vu_avant_toute_ecriture(corpus, mal):
    chemins = [*_trois_copies(corpus)]
    avant = [p.read_bytes() for p in chemins]
    with acquire_pipeline_lock(), pytest.raises(ValueError, match=r"isbns|invalide"):
        eo.ecrire_oeuvre("abc12345", {"title": "Mister Nobody", "externalIds.isbns": mal}, source_id=SOURCE)
    assert [p.read_bytes() for p in chemins] == avant  # le titre, valide, n'est pas écrit non plus
