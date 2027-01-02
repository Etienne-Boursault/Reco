"""`tools/liens_oeuvre.py` : la fusion des liens d'une œuvre comme la construction la fait (plan 2c-3, § 7.1).

Les cas communs (`nettoyer`, `fusionOeuvre`) se jouent dans `test_liens_cas.py`.
Ici :
- l'idempotence (point du ménage de 2c-1) : une fusion qui reprend sa propre
  sortie comme liens de la fiche rend les mêmes liens, contradictions,
  retraits, attributs et libellés divergents, et la même suspension. Les
  compteurs ne se comparent pas : `formes_reecrites` se vide (la fiche porte
  déjà la forme fixe), `formes_equivalentes` et `libelles_reecrits` augmentent
  (les formes et libellés bruts des cartes s'ajoutent à ceux de la fiche),
  `ou_regarder_avances` tombe à 0, `doublons` peut bouger ;
- le test croisé : sur le corpus d'exemple, Python rend la fixture
  `tests/fixtures/liens/reunion.json` (écrite par `scripts/reunion-liens.ts`),
  œuvre pour œuvre et champ pour champ, sur les mêmes œuvres ; sa sérialisation
  donne l'empreinte du TS ; l'idempotence vaut aussi pour chaque œuvre. Sur les
  vraies données : `donnees-reelles/test_croises.py` ;
- les chemins de `cartes_prises` qu'aucun cas commun n'atteint.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

import _oeuvre_en_memoire as oem
import liens_oeuvre as lo
from _croise_liens import (
    calcul_reunion,
    differences_idempotence,
    differences_reunion,
    differences_serialisation,
    gardes,
)

RACINE = Path(__file__).resolve().parents[1]
CAS = json.loads((RACINE / "tests/fixtures/liens/cas.json").read_text(encoding="utf-8"))["fusionOeuvre"]
CONTENU = RACINE / "tests/fixtures/corpus-exemple"


@pytest.mark.parametrize("cas", [c for c in CAS if oem.calculer(c["entree"]).reunie is not None],
                         ids=lambda c: c["nom"])
def test_l_idempotence_de_la_fusion_de_l_oeuvre(cas: dict[str, Any]) -> None:
    premiere = oem.calculer(cas["entree"]).reunie
    e = {**cas["entree"], "fiche": {**cas["entree"]["fiche"], "links": premiere.fusion.liens}}
    assert gardes(oem.calculer(e).reunie) == gardes(premiere)


def _mention(rid: str, **x: Any) -> dict[str, Any]:
    return {"id": rid, "itemId": "f1", "status": "validated", "episodeGuid": "e1", "sourceId": "s", **x}


def test_cartes_prises_une_mention_en_double_ne_compte_qu_une_fois() -> None:
    """`indexer` du TS : le premier fichier l'emporte."""
    cartes = {"a": {"id": "a", "status": "validated"}}
    assert lo.cartes_prises([_mention("a"), _mention("a", status="discarded")], cartes, "f1") == [("a", cartes["a"])]
    assert lo.cartes_prises([_mention("a", status="discarded"), _mention("a")], cartes, "f1") == []


def test_cartes_prises_le_premier_fichier_d_un_identifiant_l_emporte_meme_incomplet() -> None:
    """Revue 1 de 2c-3a : `indexer` garde le premier fichier par chemin, quel que soit son contenu ; une
    copie suivante, complète, ne fait pas prendre la carte. Le dédoublonnage précède le filtre par œuvre."""
    cartes = {"b": {"id": "b", "status": "validated", "links": None}}
    assert lo.cartes_prises([_mention("a"), _mention("b", sourceId=None), _mention("b")], cartes, "f1") == []
    assert lo.cartes_prises([_mention("b", itemId="f2"), _mention("b")], cartes, "f1") == []
    assert lo.cartes_prises([_mention("b", itemId="f2"), _mention("b")], cartes, "f2") == [
        ("b", {"id": "b", "status": "validated"})]


def test_cartes_prises_un_identifiant_vide_ou_qui_n_est_pas_un_texte_n_est_pas_lu() -> None:
    """`sans-id` du TS : la mention est ignorée, et ne masque pas une autre."""
    cartes = {"": {"id": "", "status": "validated"}, "b": {"id": "b", "status": "validated"}}
    assert lo.cartes_prises([_mention(""), {**_mention("b"), "id": 1}, _mention("b")], cartes, "f1") == [("b", cartes["b"])]


def test_f1_un_identifiant_de_chaine_numerique_vaut_le_meme_nombre_entier_ou_flottant() -> None:
    """Ménage de 2c-3a (F1) : `1` et `1.0` sont un seul nombre en TS (`stable`) ; `"1"` et `1` restent deux valeurs."""
    assert lo.identifiant_de_chaine({}, [{"youtubeChannelId": 1}, {"youtubeChannelId": 1.0}]) == 1
    assert lo.identifiant_de_chaine({}, [{"youtubeChannelId": 1.5}, {"youtubeChannelId": 1.5}]) == 1.5
    assert lo.identifiant_de_chaine({}, [{"youtubeChannelId": "1"}, {"youtubeChannelId": 1}]) is None


def test_nettoyer_ne_modifie_pas_la_donnee_recue() -> None:
    d = {"a": None, "b": [None, {"c": ""}], "linkOverrides": {"x": ""}}
    avant = json.dumps(d)
    assert lo.nettoyer(d) == {"b": [{"c": ""}]}
    assert json.dumps(d) == avant


# --- Le test croisé sur le corpus (plan 2c-3, § 7.1) -----------------------------------------
# Le calcul et les comparaisons : `_croise_liens.py`, aussi joué sur les vraies données.

def _fixture() -> dict[str, Any]:
    return json.loads((RACINE / "tests/fixtures/liens/reunion.json").read_text(encoding="utf-8"))


def test_croise_python_rend_la_reunion_de_la_construction_sur_chaque_oeuvre_du_corpus() -> None:
    """Un corpus d'exemple changé fait rougir ce test : relancer node scripts/reunion-liens.ts."""
    fixture = _fixture()
    assert len(fixture["oeuvres"]) == 15
    assert differences_reunion(fixture, calcul_reunion(CONTENU)) == []


def test_croise_la_serialisation_python_donne_l_empreinte_du_ts_sur_les_oeuvres_detaillees() -> None:
    fixture = _fixture()
    assert sum("liens" in l for l in fixture["oeuvres"]) == 15
    assert differences_serialisation(fixture) == []


def test_l_idempotence_sur_chaque_oeuvre_du_corpus() -> None:
    calcul = calcul_reunion(CONTENU)
    assert len(calcul) == 15
    assert differences_idempotence(calcul) == []


# --- D21 : le contrôle des liens de la fiche (mineure 7 de la relecture 1) --------------------

VALIDE = {"url": "https://www.deezer.com/album/1", "label": "Deezer", "kind": "streaming", "ethics": "neutral",
          "logoUrl": "https://a.fr/logo.png", "region": "FR"}


def test_d21_des_liens_valides_passent_tels_quels() -> None:
    assert lo.controler_liens_de_fiche([VALIDE, {"url": "https://a.fr", "label": ""}]) == [
        VALIDE, {"url": "https://a.fr", "label": ""}]


@pytest.mark.parametrize(("lien", "motif"), [
    ({**VALIDE, "url": "pas une url"}, "adresse"),
    ({**VALIDE, "logoUrl": "logo.png"}, "logoUrl"),
    ({**VALIDE, "statut": "ok"}, "clé inconnue"),
    ({**VALIDE, "kind": "video"}, "perdu à la lecture"),
    ({"url": "https://a.fr"}, "perdu à la lecture"),
    ("https://a.fr", "pas un objet"),
])
def test_d21_un_lien_que_le_schema_refuserait_fait_lever(lien: Any, motif: str) -> None:
    with pytest.raises(ValueError, match=motif):
        lo.controler_liens_de_fiche([VALIDE, lien])


def test_d21_une_valeur_qui_n_est_pas_une_liste_fait_lever() -> None:
    with pytest.raises(ValueError, match="une liste"):
        lo.controler_liens_de_fiche({"url": "https://a.fr", "label": "A"})


# --- E7 (PRIMP-D6, 24/11/2026) : `etat` et `verifieLe` sur les liens de la fiche ----------------

V = "2026-11-20T10:00:00.000Z"


def test_imp_t10_etat_et_verifie_le_sont_admis_sur_un_lien_de_la_fiche() -> None:
    liens = [{**VALIDE, "etat": e, "verifieLe": V} for e in ("non-verifie", "ok", "mort", "douteux")]
    assert lo.controler_liens_de_fiche(liens) == liens


@pytest.mark.parametrize(("etat", "motif"), [
    ({"etat": "bon"}, "etat hors de sa liste"),
    ({"etat": "ok", "verifieLe": "2026-13-01T10:00:00.000Z"}, "verifieLe n'est pas un instant"),
    ({"etat": "ok", "verifieLe": "2026-11-20"}, "verifieLe n'est pas un instant"),
    ({"etat": "ok", "verifieLe": 1}, "verifieLe n'est pas un instant"),
])
def test_imp_t10_un_etat_ou_une_date_hors_forme_font_lever(etat: dict[str, Any], motif: str) -> None:
    with pytest.raises(ValueError, match=motif):
        lo.controler_liens_de_fiche([{**VALIDE, **etat}])


DZ1 = "https://www.deezer.com/album/1"


def test_imp_t11_reporter_etat_par_la_cle_et_la_region() -> None:
    avant = [{"url": "https://www.deezer.com/fr/album/1", "label": "Deezer", "etat": "ok", "verifieLe": V},
             {"url": DZ1, "label": "Deezer", "region": "FR", "etat": "mort", "verifieLe": V},
             {"url": "https://a.fr/retire", "label": "A", "etat": "douteux", "verifieLe": V}]
    copie = json.loads(json.dumps(avant))
    apres = [{"url": DZ1, "label": "Deezer"},  # même clé, autre forme
             {"url": DZ1, "label": "Deezer", "region": "BE"},  # une autre région
             {"url": "https://a.fr/neuf", "label": "N", "etat": "ok"}]  # neuf : l'état ne vient que d'avant
    assert lo.reporter_etat(avant, apres, {}) == [
        {"url": DZ1, "label": "Deezer", "etat": "ok", "verifieLe": V},
        {"url": DZ1, "label": "Deezer", "region": "BE"},
        {"url": "https://a.fr/neuf", "label": "N"}]
    assert avant == copie and apres[2] == {"url": "https://a.fr/neuf", "label": "N", "etat": "ok"}
    assert lo.reporter_etat(avant, [{"url": DZ1, "label": "D", "region": "FR"}], {}) == [
        {"url": DZ1, "label": "D", "region": "FR", "etat": "mort", "verifieLe": V}]
    deux = [{"url": DZ1, "label": "D", "etat": "ok"}, {"url": "https://www.deezer.com/fr/album/1", "label": "D",
                                                       "etat": "mort"}]
    assert lo.reporter_etat(deux, [{"url": DZ1, "label": "D"}], {}) == [{"url": DZ1, "label": "D", "etat": "ok"}]
    # N2-1 : un `non-verifie` d'`apres` reste sans pareil (adresse réécrite), et l'emporte sur l'état d'avant
    assert lo.reporter_etat([], [{"url": DZ1, "label": "D", "etat": "non-verifie"}], {}) == [
        {"url": DZ1, "label": "D", "etat": "non-verifie"}]
    assert lo.reporter_etat(deux, [{"url": DZ1, "label": "D", "etat": "non-verifie"}], {}) == [
        {"url": DZ1, "label": "D", "etat": "non-verifie"}]
