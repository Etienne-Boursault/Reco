"""Les spectacles, source de la passe groupée (T3b de la PR 5 des liens, plan `pr-liens-spectacles.md` § 5 et § 8).

Le vrai `Ticketac` (T1) tourne sur ses fixtures, servies par une fausse session ; l'horloge et la pause sont injectées
(F15) ; le disque est réel (`tmp_path`). Voisin : `test_sources_livres.py`, qui joue la source Livres sur sa session ; il
n'a ni le compte des cartes muettes de suite ni l'arrêt sur un 403. Ticketmaster (T2) n'existe pas : les lignes E4, E5,
E8, E9 et E10 du § 5 n'ont pas de test ici, et E7 est le refus de Ticketac seul (E6). Table d'états : E1 et E2 dans
`test_sources_liens.py` (visée) et ici (source réelle) ; E3, E5 à E7 : `test_une_carte_*` ; E11 et E12 : les tests
d'arrêt ; E13 : le contrôle d'avant l'écriture (F17). Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import json
import logging
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from functools import partial
from pathlib import Path

import pytest

import billets_ticketac as bt
import sources_liens as sl
from _liens_fakes import FausseReponse, FausseSession, ecrire_reco, lire
from wikidata_matching import RAISON_OK, Lien, Resolution

FX = Path(__file__).resolve().parents[1] / "fixtures" / "liens" / "ticketac"
B = "https://www.ticketac.com"
FICHE = f"{B}/spectacles/marine-leonardi"
JOUR = datetime(2026, 12, 16, 12, 0, tzinfo=UTC)
SPECTACLES = next(s for s in sl.SOURCES if s.nom == "Spectacles")
MARINE = (FX / "fiche_marine.html").read_bytes().decode("utf-8").replace(
    '"startDate": "",\n "endDate": "",', '"startDate": "2026-12-17T20:00:00+01:00",\n "endDate": "2026-12-17T22:00:00+01:00",')
assert "2026-12-17" in MARINE
SANS_EVENEMENT = "<html><title>Ticketac</title></html>"


class Monde(FausseSession):
    """Ticketac : l'autocomplétion rend la fiche que le créateur nomme (« panne », « bloque », « illisible »), sinon celle
    de Marine Leonardi ; une page peut être une liste de réponses consommées dans l'ordre."""

    def __init__(self, **fiches):
        super().__init__({FICHE: FausseReponse(MARINE), f"{B}/spectacles/panne": FausseReponse("", 500),
                          f"{B}/spectacles/bloque": FausseReponse("", 403),
                          f"{B}/spectacles/illisible": FausseReponse(SANS_EVENEMENT)})
        self.pages.update(fiches)

    def get(self, url, params=None, headers=None, timeout=None):
        if url.startswith(f"{B}/recherche/autocomplete"):
            mot = next((m for m in ("panne", "bloque", "illisible") if m in url), "")
            adresse = f"/spectacles/{mot}" if mot else "/spectacles/marine-leonardi"
            self.pages[url] = FausseReponse(
                f'<div data-search-suggestions><div data-search-suggestion-type="spectacle">'
                f'<div data-href="{adresse}" data-search-suggestion></div></div></div>')
        return super().get(url, params, headers, timeout)

    def nb(self, morceau: str = "") -> int:
        return sum(morceau in a["url"] for a in self.appels)


@pytest.fixture(autouse=True)
def horloge(monkeypatch):
    monkeypatch.setattr(sl.billets_ticketac, "Ticketac", partial(bt.Ticketac, aujourdhui=lambda: date(2026, 12, 16), pause=0))


def carte(rid="s-1", titre="Mauvaise Graine", createur="Marine Leonardi", **plus):
    return {"id": rid, "title": titre, "creator": createur, "types": ["spectacle"], "status": "validated", "links": [],
            **plus}


def jouer(tmp_path, monde, *, quand=JOUR):
    return sl.run(root=tmp_path / "recos", session=monde, source="src", apply=True, sources=[SPECTACLES],
                  precedent=tmp_path / "precedents.json", maintenant=lambda: quand)


def precedents(tmp_path) -> dict:
    chemin = tmp_path / "precedents.json"
    return json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else {}


def lue(tmp_path, rid="s-1") -> dict:
    return lire(tmp_path / "recos" / "src" / f"{rid}.json")


def test_une_fiche_juste_pose_le_lien_ticketac_sans_precedent(tmp_path):
    """E5 sans Ticketmaster. Mutation : retirer la source Spectacles de `SOURCES`, ou `kind` autre que `buy`."""
    ecrire_reco(tmp_path / "recos", "src", carte())

    rapport = jouer(tmp_path, Monde())

    assert rapport.servies == {"s-1"} and rapport.liens_poses == 1 and rapport.cherchees == {("spectacle", "s-1")}
    assert [(x["url"], x["kind"], x["label"]) for x in lue(tmp_path)["links"]] == [(FICHE, "buy", "Ticketac")]
    assert precedents(tmp_path) == {}


def test_un_refus_de_ticketac_est_retenu_30_jours_et_la_carte_est_dite_cherchee(tmp_path):
    """E6 et E7 (Ticketac seul fait foi). Mutation : ne pas retenir le refus (la carte est cherchée le lendemain), ne
    pas la compter cherchée, ou retenir plus de 30 jours."""
    ecrire_reco(tmp_path / "recos", "src", carte(titre="Un autre spectacle"))

    rapport = jouer(tmp_path, Monde())

    assert rapport.cherchees == {("spectacle", "s-1")} and lue(tmp_path)["links"] == []
    assert [e["raison"] for e in precedents(tmp_path).values()] == ["page-mismatch"]
    lendemain = Monde()
    jouer(tmp_path, lendemain, quand=JOUR + timedelta(days=1))
    assert lendemain.appels == []
    plus_tard = Monde()
    jouer(tmp_path, plus_tard, quand=JOUR + timedelta(days=31))
    assert plus_tard.nb() > 0


def test_une_carte_sans_createur_est_refusee_sans_requete_et_retenue(tmp_path):
    """E3 (« SANS-CREATEUR A »). Mutation : chercher quand même, ou ne pas retenir le refus."""
    ecrire_reco(tmp_path / "recos", "src", carte(createur=None))
    monde = Monde()

    rapport = jouer(tmp_path, monde)

    assert monde.appels == [] and rapport.cherchees == {("spectacle", "s-1")}
    assert [e["raison"] for e in precedents(tmp_path).values()] == ["no-creator-to-verify"]


def test_une_reponse_illisible_n_est_ni_retenue_ni_comptee_cherchee_et_ne_compte_pas_comme_muette(tmp_path):
    """Un site qui répond (page sans événement) n'est pas muet : deux pannes, l'illisible, deux pannes ne font pas trois
    de suite. Mutation : l'illisible compté muet (la source s'arrête) ; retenu ou compté cherché."""
    for i, createur in enumerate(["Compagnie Panne", "Compagnie Panne", "Compagnie Illisible", "Compagnie Panne",
                                  "Compagnie Panne"], 1):
        ecrire_reco(tmp_path / "recos", "src", carte(f"s-{i}", createur=createur))

    rapport = jouer(tmp_path, Monde())

    assert rapport.cherchees == set() and precedents(tmp_path) == {}


def test_trois_cartes_de_suite_sans_reponse_arretent_la_source_et_les_suivantes_ne_sont_pas_demandees(tmp_path):
    """E11 : `http-error` au troisième, comme `livres_isbn.MUETTES_AVANT_ARRET`. Mutation : retirer le compteur (la
    quatrième carte est demandée), ou ne pas le remettre à zéro après une réponse."""
    for i in (1, 2, 3):
        ecrire_reco(tmp_path / "recos", "src", carte(f"s-{i}", createur="Compagnie Panne"))
    ecrire_reco(tmp_path / "recos", "src", carte("s-4"))
    monde = Monde()

    with pytest.raises(sl.PanneDeSource) as panne:
        jouer(tmp_path, monde)

    assert str(panne.value) == "Spectacles : Ticketac : réponse 500 ; 0 lien(s) posé(s) avant"
    assert monde.nb("/spectacles/marine-leonardi") == 0 and panne.value.cherchees == frozenset()
    assert precedents(tmp_path) == {} and lue(tmp_path, "s-4")["links"] == []


def test_une_reponse_remet_le_compte_des_cartes_muettes_a_zero(tmp_path):
    """Deux muettes, une qui répond, deux muettes : pas d'arrêt, et le lien de la carte juste est posé."""
    for i, createur in enumerate(["Compagnie Panne", "Compagnie Panne", "Marine Leonardi", "Compagnie Panne",
                                  "Compagnie Panne"], 1):
        ecrire_reco(tmp_path / "recos", "src", carte(f"s-{i}", createur=createur))

    rapport = jouer(tmp_path, Monde())

    assert rapport.liens_poses == 1 and [x["url"] for x in lue(tmp_path, "s-3")["links"]] == [FICHE]


def test_un_403_arrete_la_source_tout_de_suite_et_le_texte_compte_les_liens_deja_poses(tmp_path):
    """E12 et F8 (le compte, 2 liens, diffère du nombre de cartes vues, 3). Mutation : arrêter pour la carte seulement
    (il en faut alors trois), ou compter les cartes vues."""
    ecrire_reco(tmp_path / "recos", "src", carte("s-1"))
    ecrire_reco(tmp_path / "recos", "src", carte("s-2"))
    ecrire_reco(tmp_path / "recos", "src", carte("s-3", createur="Compagnie Bloque"))
    ecrire_reco(tmp_path / "recos", "src", carte("s-4"))
    monde = Monde()

    with pytest.raises(sl.PanneDeSource) as panne:
        jouer(tmp_path, monde)

    assert str(panne.value) == "Spectacles : Ticketac : réponse 403 ; 2 lien(s) posé(s) avant"
    assert panne.value.cherchees == {("spectacle", "s-1"), ("spectacle", "s-2")}
    assert lue(tmp_path, "s-4")["links"] == [] and monde.nb("/spectacles/bloque") == 1


def test_l_arret_sur_un_403_ne_survit_pas_au_passage_suivant(tmp_path):
    """Un `Ticketac` par passage (`preparer`). Mutation : un client gardé au niveau du module (le second passage ne
    demande rien)."""
    ecrire_reco(tmp_path / "recos", "src", carte("s-1", createur="Compagnie Bloque"))
    with pytest.raises(sl.PanneDeSource):
        jouer(tmp_path, Monde())
    ecrire_reco(tmp_path / "recos", "src", carte("s-1"))

    rapport = jouer(tmp_path, Monde())

    assert rapport.liens_poses == 1


@pytest.mark.parametrize("plus", [
    {"links": [{"url": FICHE, "kind": "buy", "label": "Ticketac"}]},
    {"links": [{"url": "https://www.youtube.com/watch?v=abcdefghijk", "kind": "streaming"}]},
    {"linksRejected": [FICHE]},
])
def test_une_carte_deja_servie_ou_dont_la_billetterie_est_rejetee_n_est_pas_cherchee(tmp_path, plus):
    """E1 et E2 sur la source réelle : un billet, une captation en ligne, un rejet. Mutation : retirer la famille de
    la source (visée par l'hôte : le deuxième cas), ou le contrôle du rejet (le troisième)."""
    ecrire_reco(tmp_path / "recos", "src", carte(**plus))
    monde = Monde()

    jouer(tmp_path, monde)

    assert monde.appels == []


def test_une_fiche_posee_puis_rejetee_par_l_editeur_n_est_pas_reposee_meme_un_mois_apres(tmp_path):
    """La relation `billet` du plan § 8 (« Matrice de l'éditeur »), en test direct : la matrice de l'éditeur, déjà à son
    budget de 20 s (de 20 à 21 s mesurées avant, de 24 à 29 s avec les 42 cas de plus), ne la porte pas (T4, 16/12/2026).
    Mutation : ignorer `famille_rejetee` dans `_une_source` (la fiche rejetée est cherchée et reposée)."""
    ecrire_reco(tmp_path / "recos", "src", carte())
    jouer(tmp_path, Monde())
    assert [x["url"] for x in lue(tmp_path)["links"]] == [FICHE]
    pose = lue(tmp_path)
    ecrire_reco(tmp_path / "recos", "src", {**pose, "links": [], "linksRejected": [FICHE]})  # le ✕ de la relecture
    monde = Monde()

    rapport = jouer(tmp_path, monde, quand=JOUR + timedelta(days=31))

    assert monde.appels == [] and rapport.liens_poses == 0
    assert lue(tmp_path)["links"] == [] and lue(tmp_path)["linksRejected"] == [FICHE]


def test_un_defaut_du_controle_d_avant_l_ecriture_rend_la_reponse_illisible_et_rien_n_est_ecrit(tmp_path, caplog):
    """E13 (F17) : la donnée est cassée juste avant l'étape irréversible (l'adresse trouvée gagne un paramètre), le vrai
    contrôle la refuse. Mutation : retirer `controler` de la source."""
    assert SPECTACLES.controler is sl._controler_spectacle

    def adresse_cassee(reco, res):
        return sl._controler_spectacle(reco, Resolution((Lien("ticketac", "buy", "neutral", "Ticketac",
                                                              res.liens[0].url + "?x=1"),), RAISON_OK))
    ecrire_reco(tmp_path / "recos", "src", carte())

    with caplog.at_level(logging.WARNING):
        rapport = sl.run(root=tmp_path / "recos", session=Monde(), source="src", apply=True,
                         sources=[replace(SPECTACLES, controler=adresse_cassee)],
                         precedent=tmp_path / "precedents.json", maintenant=lambda: JOUR)

    assert rapport.cherchees == set() and lue(tmp_path)["links"] == [] and precedents(tmp_path) == {}
    assert "lien non écrit (adresse hors d'une fiche ou d'une tournée Ticketac)" in caplog.text


@pytest.mark.parametrize("adresse,reco,defaut", [
    (FICHE + "?x=1", {}, "adresse hors d'une fiche ou d'une tournée Ticketac"),
    ("https://www.ticketmaster.fr/fr/manifestation/x", {}, "adresse hors d'une fiche ou d'une tournée Ticketac"),
    (f"{B}/artistes/marine-leonardi", {}, "adresse hors d'une fiche ou d'une tournée Ticketac"),
    (f"{B}/spectacles/avis", {}, "adresse hors d'une fiche ou d'une tournée Ticketac"),
    (FICHE, {"linksRejected": [FICHE]}, "adresse rejetée par l'éditeur"),
    (FICHE, {"links": [{"url": "https://www.youtube.com/watch?v=abcdefghijk", "kind": "streaming"}]},
     "la carte porte déjà une billetterie ou une captation"),
    (FICHE, {}, ""),
    (f"{B}/tournees/blandine-lehout", {}, ""),
])
def test_le_controle_rejoue_l_adresse_les_rejets_et_la_famille(adresse, reco, defaut):
    """Mutation : retirer l'un des trois contrôles de `_controler_spectacle` (un cas par contrôle devient vide)."""
    res = Resolution((Lien("ticketac", "buy", "neutral", "Ticketac", adresse),), RAISON_OK)

    assert sl._controler_spectacle({"types": ["spectacle"], "links": [], **reco}, res) == defaut


def test_aucune_raison_ne_nomme_ticketmaster_tant_qu_il_n_est_pas_branche():
    """F8 : la raison de reste et celle du rejet ne promettent pas un site absent. Mutation : une raison par site."""
    assert SPECTACLES.restes == {"spectacle": "aucune billetterie sûre trouvée"}
    assert SPECTACLES.rejet == "lien de billetterie rejeté : à choisir à la main" and SPECTACLES.famille == "billetterie"
