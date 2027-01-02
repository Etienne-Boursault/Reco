"""« Corriger » une carte sans mention : sa liste d'ISBN suit son `isbn` (« ISBN-MULTI A », 14/12/2026, revue de la PR 4b, tours 1 et 2).

Une carte sans mention (brouillon, validée pas encore finalisée, écartée) n'est pas vue par
`ecrire_oeuvre.ecrire_carte`, donc `_suivre_isbn` non plus ; sans la relecture active (`RECO_OEUVRE_RELECTURE`),
`ecrire_carte` ne joue pour aucune carte. Sans cette suite, la liste d'avant la correction restait sur la carte,
la remettait d'accord avec sa fiche à la finalisation, et `champs_isbn` réécrivait l'ancien ISBN partout.
Une carte avec mention, relecture active, suit dans `ecrire_carte` et seulement là.
Voisin : `tests/test_review_edit.py` (au plafond de longueur, d'où ce fichier).
"""
# ruff: noqa: F811 (les fixtures `corpus` et `oeuvre` viennent de `test_oeuvre_relecture`)
from __future__ import annotations

import json

import pytest

import ecrire_oeuvre as eo
from depot_oeuvres import LectureEnPanne
from review_edit import apply_edit
from review_lock import acquire_server_lock
from review_requalif import CorrectionRefusee
from test_oeuvre_relecture import (  # noqa: F401 (corpus, oeuvre : les fixtures)
    SOURCE,
    corpus,
    ecrire,
    lire,
    oeuvre,
    poser,
)

A, B, C, D = "9780306406157", "9780470059029", "9781861972712", "9781402894626"


def _brouillon(tmp_path, externals: dict, statut: str = "draft"):
    p = tmp_path / "r1.json"
    p.write_text(json.dumps({
        "id": "r1", "episodeGuid": "ep-1", "title": "Livre", "types": ["livre"],
        "status": statut, "externalIds": externals,
    }), encoding="utf-8")
    return p


def _ext(p) -> dict:
    return json.loads(p.read_text(encoding="utf-8")).get("externalIds") or {}


@pytest.mark.parametrize(("saisi", "attendu"), [
    (C, {"isbn": C}),                        # hors de la liste : elle ne décrit plus ce livre, elle part
    (B, {"isbn": B, "isbns": f"{B} {A}"}),   # dans la liste : il passe en tête, l'autre garde son rang
    ("", {}),                                # effacé : la liste part avec lui
    (A, {"isbn": A, "isbns": f"{A} {B}"}),   # inchangé : rien ne bouge
])
def test_la_liste_d_un_brouillon_suit_son_isbn_corrige(tmp_path, saisi, attendu):
    p = _brouillon(tmp_path, {"isbn": A, "isbns": f"{A} {B}"})
    ok, _ = apply_edit(p, {"title": ["Livre"], "types": ["livre"], "ext_isbn": [saisi]})
    assert ok is True
    assert _ext(p) == attendu


def test_un_isbn_refuse_laisse_la_liste(tmp_path):
    """Une valeur refusée (adresse non https) ne change pas l'`isbn` : la liste reste."""
    p = _brouillon(tmp_path, {"isbn": A, "isbns": f"{A} {B}"})
    apply_edit(p, {"title": ["Livre"], "types": ["livre"], "ext_isbn": ["http://x.example/1"]})
    assert _ext(p) == {"isbn": A, "isbns": f"{A} {B}"}


FORME = {"title": ["Mr. Nobody"], "types": ["film"]}


@pytest.mark.parametrize(("statut", "mention", "relecture"), [
    ("validated", False, True),    # validée, pas encore finalisée : pas de mention, `ecrire_carte` ne joue pas
    ("discarded", False, True),    # écartée sans mention : idem
    ("draft", False, True),
    ("draft", False, False),       # relecture inactive : `ecrire_carte` ne joue pour aucune carte
    ("validated", False, False),
    ("discarded", False, False),
    ("validated", True, False),    # même une carte publiée, avec sa mention
])
def test_la_liste_suit_quand_ecrire_carte_ne_la_fera_pas_suivre(corpus, monkeypatch, statut, mention, relecture):
    """Table d'états : la liste suit ici si la relecture est inactive ou si la carte n'a pas de mention."""
    if relecture:
        monkeypatch.setenv(eo.VARIABLE, "1")
    else:
        monkeypatch.delenv(eo.VARIABLE, raising=False)
    p = poser(corpus, 1, publiee=mention, status=statut, externalIds={"isbn": A, "isbns": f"{A} {B}"})
    ok, _ = apply_edit(p, {**FORME, "ext_isbn": [C]})
    assert ok is True
    assert _ext(p) == {"isbn": C}  # C hors de la liste : elle part, et ne revient pas à la finalisation


def test_une_mention_dont_l_existence_est_illisible_refuse_la_correction_sans_rien_ecrire(corpus, oeuvre, monkeypatch):
    def en_panne(self, source_id, reco_id):
        raise LectureEnPanne("mention ubm-1 : existence illisible")

    monkeypatch.setattr(eo.DepotJson, "a_mention", en_panne)
    p = poser(corpus, 1, publiee=False, externalIds={"isbn": A, "isbns": f"{A} {B}"})
    avant = p.read_text(encoding="utf-8")
    with pytest.raises(CorrectionRefusee, match="illisible"):
        apply_edit(p, {**FORME, "ext_isbn": [C]})
    assert p.read_text(encoding="utf-8") == avant


def test_une_carte_publiee_suit_une_seule_fois_par_ecrire_oeuvre_et_la_fiche_garde_ses_autres_isbn(corpus, oeuvre):
    """Mention réelle, relecture active : `apply_edit` ne touche pas la liste ; `ecrire_carte` la suit avec
    la fiche. Suivie ici aussi, la liste de la carte serait propagée telle quelle et la fiche perdrait D."""
    p_f = ecrire(corpus / "items" / SOURCE / "abc12345.json", {
        "id": "abc12345", "schemaVersion": 1, "title": "Mr. Nobody", "types": ["film"],
        "externalIds": {"isbn": A, "isbns": f"{A} {B} {D}"}})
    p = poser(corpus, 1, externalIds={"isbn": A, "isbns": f"{A} {B}"})
    with acquire_server_lock():
        ok, _ = apply_edit(p, {**FORME, "ext_isbn": [B]})
    assert ok is True
    assert _ext(p) == {"isbn": B, "isbns": f"{B} {A}"}
    assert lire(p_f)["externalIds"] == {"isbn": B, "isbns": f"{B} {A} {D}"}
