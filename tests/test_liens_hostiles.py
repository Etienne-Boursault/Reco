"""Règle C (`05`, 3 novembre) côté Python : des valeurs hostiles, champ par champ, dans les lectures des liens (F5).

POURQUOI CE FICHIER EXISTE (registre C-1, `capitalisation-constats.md`, F5, M4 du 15/11)
-----------------------------------------------------------------------------------------
Huit fois en revue, une entrée du corpus mal formée a fait lever ou bloquer au
lieu d'être signalée (`enrichedAt`, adresse non textuelle, `links`, `sourceRef`,
`label`, `youtubeChannelId`…), et une neuvième à la revue de M1 : des octets
hors UTF-8 dans un `packed-refs`. Le TS a sa table (`HOSTILES` de
`tests/catalog/hostiles.ts`, sortie de `robustesse.test.ts` par PR-03a,
PR03-D32 du 15/11, pour être lue aussi par les tests du constructeur) ; le
Python n'avait que des tests au cas.

Ici, la même table, plus deux formes d'octets hors UTF-8 (`OCTETS` : dans un
fichier, l'octet brut ; en mémoire, le `str` de substitution que donne
`surrogateescape`, et un `bytes`), passée dans chaque champ lu par
`liens_brouillon.lire_carte`, `lire_entrees`, `sans_entrees_sans_cle`,
`contexte_de_carte`, `liens_oeuvre.nettoyer`, `liens_lus_de_fiche`,
`identifiant_de_chaine`, `cartes_prises`, `fusion_de_l_oeuvre` (ses compteurs
d'illisibles) et `liens_reunion._perte` (la garde des liens de la fiche). Attendu :
aucune exception, et la donnée signalée (motif, compte d'entrées ignorées ou
d'attributs illisibles) ou écartée, selon la règle de chaque fonction.

La table du TS n'est pas recopiée à l'aveugle (F2) : `test_la_table_est_celle_du_ts`
relit la ligne `HOSTILES` du fichier TS.
"""
from __future__ import annotations

import ast
import copy
import json
import re
from pathlib import Path
from typing import Any

import pytest

import liens_brouillon as lb
import liens_fusion as lf
import liens_oeuvre as lo
import liens_reunion as lre

RACINE = Path(__file__).resolve().parents[1]
HOSTILES_TS: list[Any] = [3, "texte", "", [], [1, None, "x"], {}, {"a": {"b": 1}}, None, True]
#: Octets hors UTF-8 en mémoire : `b"\xff".decode("utf-8", "surrogateescape")`, une adresse qui en porte, des `bytes`.
OCTETS: list[Any] = ["\udcff", "https://\udcff.example/x", b"\xff\xfe"]
HOSTILES = HOSTILES_TS + OCTETS
#: Ce que `json` sait écrire (les `bytes` passent par le fichier brut, `test_lire_carte_octets_bruts`).
EN_JSON = [v for v in HOSTILES if not isinstance(v, bytes)]
CHAMPS_CARTE = ("id", "status", "title", "links", "externalIds", "linksRejected", "enrichedAt")
CHAMPS_LIEN = ("url", "label", "kind", "ethics", "region", "logoUrl")
FORMES = {"links": list, "externalIds": dict, "enrichedAt": dict}
#: Écrit en dur (F6) : pour chaque valeur, une fois la carte nettoyée (`[]`, `{}` et `None` disparaissent, `None`
#: sort d'une liste : R-V2), les liens illisibles de `links` et les rejets illisibles de `linksRejected`.
FUSION_ILLISIBLES = dict(zip(map(repr, HOSTILES), [(1, 1), (1, 1), (1, 1), (0, 0), (2, 1), (0, 0), (1, 1), (0, 0),
                                                   (1, 1), (1, 1), (1, 1), (1, 1)], strict=True))


def carte() -> dict[str, Any]:
    return {"id": "ubm-1", "status": "validated", "title": "T",
            "links": [{"label": "YouTube", "url": "https://www.youtube.com/@a", "kind": "social", "ethics": "neutral",
                       "region": "FR", "logoUrl": "https://exemple.org/logo.png"}],
            "externalIds": {"youtubeChannelId": "UC1"}, "linksRejected": ["https://www.youtube.com/@b"],
            "enrichedAt": {"links": "2026-11-01"}}


def texte(v: object) -> bool:
    return isinstance(v, str) and v != ""


def attribut_valide(champ: str, v: object) -> bool:
    if champ == "kind":
        return isinstance(v, str) and v in lf.KINDS
    if champ == "ethics":
        return isinstance(v, str) and v in lf.ETHIQUES
    return texte(v)


def ignores_attendus(v: object) -> int:
    """`rejets_de` : rien pour l'absence, une entrée pour une valeur qui n'est pas une liste, sinon les non-textes."""
    if v is None:
        return 0
    return sum(not texte(x) for x in v) if isinstance(v, list) else 1


def sans_none(v: object) -> bool:
    if isinstance(v, dict):
        return all(sans_none(x) for x in v.values())
    if isinstance(v, list):
        return all(sans_none(x) for x in v)
    return v is not None


def test_la_table_est_celle_du_ts():
    source = (RACINE / "tests/catalog/hostiles.ts").read_text(encoding="utf-8")
    ligne = re.search(r"export const HOSTILES: unknown\[\] = (\[.*\]);", source)
    assert ligne is not None, "la table HOSTILES du TS a changé de forme : relire ce test"
    python = re.sub(r"([{,]\s*)([A-Za-z_]\w*)\s*:", r"\1'\2':", ligne[1])
    python = re.sub(r"\bnull\b", "None", re.sub(r"\btrue\b", "True", re.sub(r"\bfalse\b", "False", python)))
    # `json.dumps` des deux côtés : `==` tiendrait `True` pour `1` et `3` pour `3.0` (revue de M4).
    assert json.dumps(ast.literal_eval(python)) == json.dumps(HOSTILES_TS)


# --- liens_brouillon : la carte, ses champs, ses listes de liens ----------------------------------

@pytest.mark.parametrize("champ", CHAMPS_CARTE)
@pytest.mark.parametrize("valeur", EN_JSON, ids=repr)
def test_lire_carte_signale_le_champ_hostile(tmp_path, champ, valeur):
    doc = {**carte(), champ: valeur}
    path = tmp_path / "0001.json"
    path.write_text(json.dumps(doc, ensure_ascii=True), encoding="utf-8")
    lecture = lb.lire_carte(path)
    if champ == "id":
        assert lecture.etat == ("lue" if texte(valeur) else "illisible"), lecture
        assert (lecture.motif != "") is not texte(valeur)
        return
    assert lecture.etat == "lue" and lecture.doc == doc
    forme = FORMES.get(champ)
    mal_forme = forme is not None and valeur is not None and not isinstance(valeur, forme)
    assert lb.champs_illisibles(lecture.doc) == ([champ] if mal_forme else [])
    gardee, sans_cle = lb.sans_entrees_sans_cle(lecture.doc)
    assert sans_cle == (sum(not (isinstance(e, dict) and texte(e.get("url"))) for e in valeur)
                        if champ == "links" and isinstance(valeur, list) else 0)
    assert all(texte(e["url"]) for e in gardee["links"])


def test_lire_carte_octets_bruts(tmp_path):
    """Octets hors UTF-8 dans la valeur d'un champ : la carte est illisible, avec son motif (revue de M1).

    Un seul champ : le décodage porte sur tout le fichier, avant toute lecture de champ."""
    brut = json.dumps({**carte(), "title": "@@"}).encode("utf-8").replace(b'"@@"', b'"\xff\xfe"')
    path = tmp_path / "0001.json"
    path.write_bytes(brut)
    assert lb.lire_carte(path)[:2] == ("illisible", "UTF-8 invalide")


@pytest.mark.parametrize("contenu", [b"", b"\xef\xbb\xbf{\"id\": \"a\"}", b"3", b"null", b'"ubm-1"', b"\xff\xfe\x00"],
                         ids=repr)
def test_lire_carte_fichier_hostile(tmp_path, contenu):
    path = tmp_path / "0001.json"
    path.write_bytes(contenu)
    lecture = lb.lire_carte(path)
    assert lecture.etat == "illisible" and lecture.motif != "" and lecture.doc is None


@pytest.mark.parametrize("champ", CHAMPS_LIEN)
@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_lire_entrees_ecarte_ou_signale_le_lien_hostile(champ, valeur):
    doc = carte()
    doc["links"][0][champ] = valeur
    [entree] = lb.lire_entrees(doc["links"], {})
    url_lisible = champ != "url" or texte(valeur)
    assert (entree.cle is None) is not url_lisible
    if entree.cle is not None:
        assert entree.cle[1] == (valeur if champ == "region" and isinstance(valeur, str) else
                                 "" if champ == "region" else "FR")
    lisible = url_lisible and (champ != "label" or isinstance(valeur, str))
    assert (entree.lien is None) is not lisible
    if entree.lien is not None and champ in ("kind", "ethics", "region", "logoUrl"):
        valide = attribut_valide(champ, valeur)
        assert (champ in entree.lien) is valide
        assert lf.lire_lien(entree.brut).attributs_illisibles == int(not valide and valeur is not None)
    gardee, sans_cle = lb.sans_entrees_sans_cle(doc)
    assert sans_cle == int(not url_lisible) and len(gardee["links"]) == int(url_lisible)


@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_lire_entrees_d_une_liste_hostile(valeur):
    entrees = lb.lire_entrees(valeur, {})
    assert len(entrees) == (len(valeur) if isinstance(valeur, list) else 0)
    assert all(e.cle is None and e.lien is None for e in entrees)
    entrees = lb.lire_entrees([valeur], {})
    assert len(entrees) == 1 and entrees[0].cle is None and entrees[0].lien is None


@pytest.mark.parametrize("champ", ["linksRejected", "externalIds", "links"])
@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_contexte_de_carte_compte_les_rejets_ignores(champ, valeur):
    doc = {**carte(), champ: valeur}
    c = lb.contexte_de_carte(doc, doc, doc)
    assert c.ignores == (ignores_attendus(valeur) if champ == "linksRejected" else 0)
    assert c.ctx["youtubeChannelId"] in ("UC1", None)
    assert lb.rejet_de_carte(doc)("https://www.youtube.com/@b") is (champ != "linksRejected")


@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_contexte_de_carte_compte_chaque_rejet_hostile(valeur):
    """Chaque valeur de la table, seule dans `linksRejected` : une entrée ignorée, sauf un texte non vide (revue de M4)."""
    doc = {**carte(), "linksRejected": [valeur]}
    assert lb.contexte_de_carte(doc, doc, doc).ignores == int(not texte(valeur))


@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_contexte_de_carte_identifiant_hostile(valeur):
    doc = {**carte(), "externalIds": {"youtubeChannelId": valeur}}
    assert lb.contexte_de_carte(doc, doc, doc).ctx["youtubeChannelId"] == (valeur if isinstance(valeur, str) else None)


# --- liens_oeuvre : la fiche, ses liens, les cartes prises -----------------------------------------

@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_nettoyer_et_liens_lus_d_une_fiche_hostile(valeur):
    avant = copy.deepcopy(valeur)
    nette = lo.nettoyer(valeur)
    assert valeur == avant
    # `None` dit que la donnée disparaît (R-V2 : l'absence, la liste vide) ; sinon aucun `None` ne reste dedans.
    assert (nette is None) is (valeur is None or valeur == []) and (nette is None or sans_none(nette))
    assert lo.liens_lus_de_fiche(valeur) == [] and lo.liens_lus_de_fiche(nette) == []
    # Attendu en dur (F6) : aucune valeur de la table n'est un lien lisible, ni ne contient un lien lisible.
    assert lo.liens_lus_de_fiche({"links": valeur}) == []


@pytest.mark.parametrize("champ", CHAMPS_LIEN)
@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_liens_lus_de_fiche_ecarte_le_lien_hostile(champ, valeur):
    fiche = {"id": "i1", "links": carte()["links"]}
    fiche["links"][0][champ] = valeur
    avant = copy.deepcopy(fiche)
    nette = lo.nettoyer(fiche)
    assert fiche == avant and sans_none(nette)
    for lus in (lo.liens_lus_de_fiche(fiche), lo.liens_lus_de_fiche(nette)):
        assert all(texte(x["url"]) and isinstance(x["label"], str) for x in lus)
        garde = (champ != "url" or texte(valeur)) and (champ != "label" or isinstance(valeur, str))
        assert len(lus) == int(garde)
        if lus and champ in ("kind", "ethics", "region", "logoUrl"):
            assert (champ in lus[0]) is attribut_valide(champ, valeur)


@pytest.mark.parametrize("champ", CHAMPS_CARTE)
@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_nettoyer_et_fusion_d_une_carte_hostile(champ, valeur):
    doc = {**carte(), champ: valeur}
    avant = copy.deepcopy(doc)
    nette = lo.nettoyer(doc)
    assert doc == avant and sans_none(nette)
    fusion = lo.fusion_de_l_oeuvre("i1", lo.liens_lus_de_fiche({"links": carte()["links"]}),
                                   lo.identifiant_de_chaine(nette.get("externalIds"), []), [("ubm-1", nette)]).fusion
    assert all(texte(x["url"]) for x in fusion.liens)
    liens, rejets = FUSION_ILLISIBLES[repr(valeur)]
    assert (fusion.illisibles, fusion.rejets_illisibles, fusion.attributs_illisibles) == (
        liens if champ == "links" else 0, rejets if champ == "linksRejected" else 0, 0)


@pytest.mark.parametrize("champ", CHAMPS_LIEN)
@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_fusion_compte_le_lien_hostile_d_une_carte(champ, valeur):
    """Un lien illisible compte dans `illisibles`, un attribut illisible dans `attributs_illisibles` (revue de M4)."""
    doc = carte()
    doc["links"][0][champ] = valeur
    fusion = lo.fusion_de_l_oeuvre("i1", [], None, [("ubm-1", lo.nettoyer(doc))]).fusion
    lisible = (champ != "url" or texte(valeur)) and (champ != "label" or isinstance(valeur, str))
    # `nettoyer` retire `None`, `[]` et `{}` (R-V2) : l'attribut est alors absent, pas illisible.
    attribut = (champ in ("kind", "ethics", "region", "logoUrl") and valeur not in (None, [], {})
                and not attribut_valide(champ, valeur))
    assert (fusion.illisibles, fusion.attributs_illisibles, len(fusion.liens)) == (
        int(not lisible), int(lisible and attribut), int(lisible))


@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_identifiant_de_chaine_hostile(valeur):
    attendu = valeur if isinstance(valeur, (str, int, float)) and not isinstance(valeur, bool) else None
    ext = {"youtubeChannelId": valeur}
    assert lo.identifiant_de_chaine(ext, []) == attendu
    assert lo.identifiant_de_chaine(None, [ext, ext]) == attendu
    assert lo.identifiant_de_chaine(valeur, [valeur]) is None


@pytest.mark.parametrize("champ", ["id", "itemId", "episodeGuid", "sourceId", "status"])
@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_cartes_prises_ecarte_la_mention_hostile(champ, valeur):
    mention = {"id": "ubm-1", "itemId": "i1", "episodeGuid": "e1", "sourceId": "s", "status": "validated", champ: valeur}
    prises = lo.cartes_prises([mention], {"ubm-1": carte(), "autre": carte()}, "i1")
    prise = champ in ("episodeGuid", "sourceId") and isinstance(valeur, str)
    assert [rid for rid, _ in prises] == (["ubm-1"] if prise else [])
    assert len(lo.mentions_uniques([mention])) == int(champ != "id" or texte(valeur))


@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_cartes_prises_ecarte_la_carte_hostile(valeur):
    mention = {"id": "ubm-1", "itemId": "i1", "episodeGuid": "e1", "sourceId": "s", "status": "validated"}
    assert lo.cartes_prises([mention], {"ubm-1": valeur}, "i1") == []
    assert lo.cartes_prises([mention], {"ubm-1": {**carte(), "status": valeur}}, "i1") == []


# --- liens_reunion : la garde des liens de la fiche (D22), lue avant `nettoyer` ----------------------

@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_perte_d_un_element_hostile_des_liens_de_la_fiche(valeur):
    """Aucune valeur de la table n'est un lien : chacune est une perte, sans exception (revue de M4)."""
    assert lre._perte(valeur) is True
    assert lre._perte({**carte()["links"][0], "autre": valeur}) is True  # clé inconnue du schéma


@pytest.mark.parametrize("champ", CHAMPS_LIEN)
@pytest.mark.parametrize("valeur", HOSTILES, ids=repr)
def test_perte_d_un_champ_hostile_d_un_lien_de_la_fiche(champ, valeur):
    lien = {**carte()["links"][0], champ: valeur}
    lisible = (champ != "url" or texte(valeur)) and (champ != "label" or isinstance(valeur, str))
    attribut = champ in ("kind", "ethics", "region", "logoUrl") and valeur is not None and not attribut_valide(
        champ, valeur)
    assert lre._perte(lien) is (not lisible or attribut)
