"""Tests de `tools/voix.py` : interrupteur, fichiers, calcul des cartes, table d'affichage (PR-VOIX, tranche A, 15/12/2026).

Plan § 3 (table d'affichage) et § 5. Sans modèle : un `plongeur` factice. Attendus écrits en dur. Aucune horloge.
Test voisin cherché avant d'en écrire un : `test_bandeaux_v2.py` (même interrupteur, même fichier à états) ; il ne pouvait pas
l'étendre : ses fixtures montent une chaîne de bandeaux, et ce fichier-ci n'a ni épisode ni état de chaîne.
"""
from __future__ import annotations

import copy
import json

import numpy as np
import pytest

import common
import voix
import voix_calcul as vc

MIS = {"RECO_VOIX": "1"}
CENTRES = {"Kyan": np.array([1.0, 0.0]), "Navo": np.array([0.0, 1.0])}


@pytest.fixture
def sortie(tmp_path, monkeypatch):
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path)
    return tmp_path


def _doc(**cartes) -> dict:
    return {"v": 1, "etat": "fait", "essais": 1, "raison": None, "references": None, "cartes": cartes}


def _entree(gagnant, marge=0.9, secondes=65, votes=None, tranches=23) -> dict:
    return {"horodatage": "00:01:05", "secondes": secondes, "tranches": tranches, "gagnant": gagnant, "marge": marge,
            "votes": votes or {"Kyan": 17, "Navo": 3, vc.INVITE: 3}, "ponderes": {"Kyan": 25, "Navo": 3, vc.INVITE: 3}}


def _carte(**champs) -> dict:
    return {"id": "r1", "timestamp": "0:01:05", "quote": "Un livre formidable.", **champs}


def test_l_interrupteur_ne_se_met_qu_avec_un_1() -> None:
    assert voix.actif(MIS)
    assert not voix.actif({}) and not voix.actif({"RECO_VOIX": "0"}) and not voix.actif({"RECO_VOIX": "true"})


def test_le_fichier_s_ecrit_en_lf_et_se_relit(sortie) -> None:
    doc = _doc(r1=_entree("Kyan"))
    voix.ecrire("src", "guid/1", doc)
    p = voix.chemin("src", "guid/1")
    assert p == sortie / "voix" / "src" / "guid-1.json"
    octets = p.read_bytes()
    assert b"\r" not in octets and octets.endswith(b"\n")  # F13
    assert voix.lire("src", "guid/1") == doc
    assert voix.lire("src", "autre") is None


@pytest.mark.parametrize("contenu", [b"{pas du json", b"[]", b'{"v": 1, "etat": "xx", "essais": 0, "cartes": {}}',
                                     b'{"v": 2, "etat": "fait", "essais": 0, "cartes": {}}',
                                     b'{"v": 1, "etat": "fait", "essais": true, "cartes": {}}',
                                     b'{"v": 1, "etat": "fait", "essais": 0}', b"\xe9"])
def test_un_fichier_illisible_leve_avec_son_chemin(sortie, contenu) -> None:
    p = voix.chemin("src", "g")
    p.parent.mkdir(parents=True)
    p.write_bytes(contenu)
    with pytest.raises(voix.FichierVoixIllisible, match=r"g\.json"):
        voix.lire("src", "g")


def test_une_forme_fausse_n_est_pas_ecrite(sortie) -> None:
    with pytest.raises(voix.FichierVoixIllisible):
        voix.ecrire("src", "g", {**_doc(), "etat": "fini"})
    assert not voix.chemin("src", "g").exists()


@pytest.mark.parametrize("abime", [
    lambda e: e.pop("votes"), lambda e: e.pop("secondes"), lambda e: e.update(extra=1),
    lambda e: e.update(gagnant="Zoé"), lambda e: e.update(gagnant=3), lambda e: e.update(votes={"Kyan": "17"}),
    lambda e: e.update(votes=[]), lambda e: e.update(ponderes={"Kyan": True}), lambda e: e.update(tranches=True),
    lambda e: e.update(tranches="23"), lambda e: e.update(marge=None), lambda e: e.update(marge=True),
    lambda e: e.update(secondes="65"),
])
def test_une_entree_de_carte_mal_formee_n_est_ni_ecrite_ni_lue(sortie, abime) -> None:
    entree = _entree("Kyan")
    abime(entree)
    with pytest.raises(voix.FichierVoixIllisible):
        voix.ecrire("src", "g", _doc(r1=entree))
    assert not voix.chemin("src", "g").exists()
    p = voix.chemin("src", "g")
    p.parent.mkdir(parents=True)
    p.write_text(json.dumps(_doc(r1=entree)), encoding="utf-8")
    with pytest.raises(voix.FichierVoixIllisible, match=r"g\.json"):
        voix.lire("src", "g")


def test_les_entrees_sans_gagnant_ni_horodatage_sont_valides(sortie) -> None:
    doc = _doc(r1={**_entree(None, marge=0.0), "secondes": None, "horodatage": None}, r2=_entree(vc.INVITE))
    voix.ecrire("src", "g", doc)
    assert voix.lire("src", "g") == doc


def test_toutes_les_cartes_sont_calculees_sans_rien_changer_aux_cartes() -> None:
    cartes = [{"id": "a", "status": "draft", "timestamp": "0:01:05", "recommendedBy": "", "checked": []},
              {"id": "b", "status": "validated", "timestamp": "00:01:05", "recommendedBy": "Kyan"},
              {"id": "c", "status": "draft", "extractors": ["bandeau"], "timestamp": "pas une heure"},
              {"id": "d", "status": "draft", "timestamp": None}]
    avant = copy.deepcopy(cartes)
    appels = []

    def plongeur(tr):
        appels.append(tr)  # une tranche sur quatre est une autre voix : de quoi trouver un groupe d'invités
        return np.array([[-1.0, -1.0] if i % 4 == 3 else [1.0, 0.0] for i in range(len(tr))])

    res = voix.calculer(cartes, 1000, plongeur, CENTRES, 1, lambda x, k: x[:k])
    assert list(res) == ["a", "b", "c", "d"]
    assert cartes == avant  # aucun `recommendedBy` écrit, aucune case cochée
    assert [(res[i]["secondes"], res[i]["tranches"], res[i]["gagnant"]) for i in "abcd"] == [
        (65, 15, "Kyan"), (65, 15, "Kyan"), (None, 0, None), (None, 0, None)]
    assert res["a"]["horodatage"] == "0:01:05" and res["b"]["horodatage"] == "00:01:05"
    # un seul calcul des échantillons de l'épisode (94 tranches), puis la même fenêtre pour « 0:01:05 » et « 00:01:05 » ;
    # rien pour c et d
    assert [len(a) for a in appels] == [94, 15, 15] and appels[1] == appels[2]
    appels.clear()
    voix.calculer(cartes[2:], 1000, plongeur, CENTRES, 1, lambda x, k: x[:k])
    assert appels == []  # aucune carte à fenêtre : le modèle n'est pas appelé


@pytest.mark.parametrize(("fichier", "carte", "attendu"), [
    (None, _carte(), "Voix : pas encore calculée"),
    ({**_doc(), "etat": "a-reprendre"}, _carte(), "Voix : pas encore calculée"),
    ({**_doc(), "etat": "sans", "raison": "son absent"}, _carte(), "Voix : pas de suggestion (son absent)"),
    (_doc(), _carte(), "Voix : carte créée après le calcul"),
    (_doc(r1=_entree("Kyan")), _carte(timestamp="00:01:06"), "Voix : horodatage changé, pas de suggestion"),
    (_doc(r1=_entree("Kyan")), _carte(timestamp=None), "Voix : horodatage changé, pas de suggestion"),
    (_doc(r1=_entree("Kyan")), _carte(timestamp="0:01:05"), "Voix : Kyan (17 tranches sur 23)"),  # texte différent, même seconde
    (_doc(r1=_entree("Kyan")), _carte(quote="Tu connais ?"), "Voix : ne sait pas (la citation est une question)"),
    (_doc(r1=_entree("Kyan")), _carte(quote="« Tu connais ? »"), "Voix : ne sait pas (la citation est une question)"),
    (_doc(r1=_entree(vc.INVITE)), _carte(quote="Jenny le dit."), "Voix : ne sait pas (l'invité est nommé dans la citation)"),
    (_doc(r1=_entree(vc.INVITE)), _carte(quote="Voyez Letellier."), "Voix : ne sait pas (l'invité est nommé dans la citation)"),
    (_doc(r1=_entree(vc.INVITE)), _carte(quote="Jennyfer le dit."), "Voix : un invité"),  # mot entier seulement
    (_doc(r1=_entree("Kyan")), _carte(quote="Jenny le dit."), "Voix : Kyan (17 tranches sur 23)"),  # un animateur reste nommé
    (_doc(r1=_entree(None, marge=0.0)), _carte(), "Voix : ne sait pas"),
    (_doc(r1=_entree("Kyan", marge=0.0)), _carte(), "Voix : Kyan (17 tranches sur 23)"),
    (_doc(r1=_entree("Navo", marge=0.66, votes={"Navo": 12, "Kyan": 4})), _carte(), "Voix : Navo (12 tranches sur 23)"),
    (_doc(r1=_entree("Navo", marge=0.65)), _carte(), "Voix : un animateur"),  # « au-delà » : strictement
    (_doc(r1=_entree("Navo", marge=0.3)), _carte(), "Voix : un animateur"),
    (_doc(r1=_entree("Zoé", marge=0.99)), _carte(), "Voix : un animateur"),  # sans règle : jamais nommé
    (_doc(r1=_entree(vc.INVITE)), _carte(), "Voix : un invité"),
])
def test_la_table_d_affichage_ligne_par_ligne(fichier, carte, attendu) -> None:
    assert voix.suggestion(fichier, carte, ["Jenny Letellier"], env=MIS) == attendu


def test_interrupteur_coupe_rien_ne_s_affiche_quel_que_soit_le_fichier() -> None:
    assert voix.suggestion(_doc(r1=_entree("Kyan")), _carte(), env={}) is None
    assert voix.suggestion(None, _carte(), env={"RECO_VOIX": "0"}) is None


def test_la_marge_de_navo_se_regle_en_un_seul_endroit(monkeypatch) -> None:
    fichier = _doc(r1=_entree("Navo", marge=0.3, votes={"Navo": 12, "Kyan": 4}))
    monkeypatch.setitem(voix.MARGE_POUR_NOMMER, "Navo", 0.2)
    assert voix.suggestion(fichier, _carte(), env=MIS) == "Voix : Navo (12 tranches sur 23)"
