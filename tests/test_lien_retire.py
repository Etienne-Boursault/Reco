"""`tools/lien_retire.py` : retirer un lien d'une œuvre (BV-4b-1, T1, 9/12/2026 ; constats 3 et 9 du plan).

Les cas de `tests/fixtures/liens/retrait.json` sont joués ici (Python rend les cartes attendues) et par
`tests/catalog/retraitLien.test.ts` (la construction du site, avec ces cartes, ne rend plus le lien) : les
deux moitiés lisent le même fichier, écrit à la main (F1, F6).
"""
from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from lien_retire import etat_de_l_oeuvre, retirer_lien

CAS: list[dict[str, Any]] = json.loads(
    (Path(__file__).resolve().parents[1] / "tests/fixtures/liens/retrait.json").read_text(encoding="utf-8"))["cas"]


@pytest.mark.parametrize("cas", CAS, ids=[c["nom"] for c in CAS])
def test_cas_commun(cas: dict[str, Any]) -> None:
    e = copy.deepcopy(cas["entree"])
    avant = copy.deepcopy(e)
    r = retirer_lien(e["fiche"]["id"], cas["url"], [(c["id"], c) for c in e["cartes"]], e["fiche"])
    assert r.trouve
    # Seules les cartes attendues sont à réécrire ; la fiche ne l'est jamais.
    assert set(r.cartes) == set(cas["attendu"]["cartes"])
    for rid, attendu in cas["attendu"]["cartes"].items():
        ecrite = r.cartes[rid]
        assert {k: ecrite[k] for k in ("links", "linksRejected")} == attendu
        # Le reste de la carte est celui de la carte lue.
        origine = next(c for c in avant["cartes"] if c["id"] == rid)
        assert {k: v for k, v in ecrite.items() if k not in attendu} == {k: v for k, v in origine.items() if k not in attendu}
    assert e == avant  # rien n'est modifié sur place


def test_une_adresse_qui_n_est_nulle_part_ne_trouve_rien() -> None:
    carte = {"id": "a", "links": [{"label": "Deezer", "url": "https://www.deezer.com/album/4"}]}
    r = retirer_lien("f1", "https://www.deezer.com/album/9", [("a", carte)], {"id": "f1"})
    assert not r.trouve and r.cartes == {}


def test_une_adresse_vide_ne_trouve_rien() -> None:
    assert not retirer_lien("f1", "", [("a", {"links": []})]).trouve


def test_fiche_seule_deja_rejetee_par_la_premiere_carte_n_ecrit_rien() -> None:
    fiche = {"id": "f1", "links": [{"label": "Deezer", "url": "https://www.deezer.com/album/4"}]}
    carte = {"id": "a", "linksRejected": ["https://www.deezer.com/album/4"]}
    r = retirer_lien("f1", "https://www.deezer.com/album/4", [("a", carte)], fiche)
    assert r.trouve and r.cartes == {}


LIBRAIRE = {"label": "Leslibraires.fr", "url": "https://www.leslibraires.fr/livre/483883-oscar-et-la-dame-en-rose"}
BABELIO = {"label": "Babelio", "url": "https://www.babelio.com/livres/Schmitt-Oscar-et-la-dame-en-rose/1"}
DEEZER = {"label": "Deezer", "url": "https://www.deezer.com/album/4"}


@pytest.mark.parametrize("liens, retire, isbn_reste", [
    ([LIBRAIRE, DEEZER], LIBRAIRE, False),  # aucun libraire ne reste : l'ISBN part avec son lien
    ([LIBRAIRE, BABELIO], LIBRAIRE, True),  # un autre libraire reste
    ([LIBRAIRE, DEEZER], DEEZER, True),  # aucun lien de libraire retiré : l'ISBN reste
])
@pytest.mark.parametrize("isbns", [{}, {"isbns": "9782226135025 9782253009993"}], ids=["isbn", "isbn-et-isbns"])
def test_l_isbn_suit_son_lien_au_retrait(liens, retire, isbn_reste, isbns) -> None:
    """T4 (14/12/2026) ; « ISBN-MULTI A » (14/12/2026) : `isbns` part et reste avec `isbn`. Mutation : retirer l'appel
    d'`ids_sans_lien_retire` dans `retirer_lien` : rouge sur la première ligne ; retirer `isbns` de `CLES_ISBN` : la
    liste reste sur la première ligne."""
    externes = {"isbn": "9782226135025", **isbns, "imdb": "tt1"}
    carte = {"id": "a", "links": liens, "externalIds": externes}
    ecrite = retirer_lien("f1", retire["url"], [("a", carte)]).cartes["a"]
    assert ecrite["externalIds"] == (externes if isbn_reste else {"imdb": "tt1"})
    assert ecrite["linksRejected"] == [retire["url"]]


def test_un_rejet_deja_la_n_est_pas_ecrit_deux_fois() -> None:
    carte = {"id": "a", "links": [{"label": "Deezer", "url": "https://www.deezer.com/album/4"}],
             "linksRejected": ["https://www.deezer.com/album/4"]}
    r = retirer_lien("f1", "https://www.deezer.com/album/4", [("a", carte)])
    assert r.cartes["a"]["links"] == [] and r.cartes["a"]["linksRejected"] == ["https://www.deezer.com/album/4"]


def test_un_lien_que_seule_la_fiche_porte_est_porte_par_l_oeuvre() -> None:
    """P12 (constat 11) : l'état de l'œuvre compte les liens de la fiche, pas seulement ceux des cartes prises."""
    fiche = {"id": "f1", "links": [{"label": "Deezer", "url": "https://www.deezer.com/album/4"}]}
    etat = etat_de_l_oeuvre("f1", [("a", {"id": "a", "links": []})], fiche)
    assert etat.porte("https://www.deezer.com/album/4") and not etat.porte("https://www.deezer.com/album/9")


def test_des_rejets_illisibles_refusent_sans_rien_rendre() -> None:
    carte = {"id": "a", "links": [{"label": "Deezer", "url": "https://www.deezer.com/album/4"}],
             "linksRejected": "https://www.deezer.com/album/4"}
    with pytest.raises(ValueError, match="linksRejected"):
        retirer_lien("f1", "https://www.deezer.com/album/4", [("a", carte)])
