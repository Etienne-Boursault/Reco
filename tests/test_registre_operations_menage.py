"""Le registre en service, constats B-1 et B-3 du ménage de PR-IMPORT (plan PR-MENAGE-IMPORT § 2.2, 25/11/2026).

- B-1 (F13) : `ecrire_doc` écrit en LF, même sous Windows.
- B-3 (F17, F2) : une scission juge les clés nouvelles de sa fiche avant de l'écrire, par la même `cles_nouvelles` que DI-2 ;
  une clé que l'entrée garde, et que la gardée d'une fusion porte aussi, ne refuse pas.
Fixtures et aides : `test_registre_operations.py`.
"""
# ruff: noqa: F811 (la fixture `contenu`, importée, est demandée par son nom)
from __future__ import annotations

import json

import pytest

import common
from domain import registre_fichier as rf
from domain import registre_operations as op
from domain.registre_oeuvres import Entree, Registre
from test_registre_operations import (  # noqa: F401 (contenu : la fixture)
    SOURCE,
    A,
    B,
    _fusionnee,
    _journal,
    _redirections,
    _registre,
    contenu,
)

# ===== B-1 : `ecrire_doc` en LF =========================================================


def test_b1_ecrire_doc_demande_le_saut_de_ligne_a_l_ecriture_atomique(tmp_path, monkeypatch):
    """Rouge sous Linux aussi : l'argument est vu, pas seulement l'effet sur le disque."""
    vus = []
    monkeypatch.setattr(common, "atomic_write_text", lambda chemin, texte, **k: vus.append(k))
    op.ecrire_doc(tmp_path / "f.json", {"a": 1})
    assert vus == [{"newline": "\n"}]


def test_b1_ecrire_doc_ecrit_des_octets_sans_retour_chariot(tmp_path):
    chemin = tmp_path / "f.json"
    op.ecrire_doc(chemin, {"id": "x", "titres": ["é"]})
    assert chemin.read_bytes() == '{\n  "id": "x",\n  "titres": [\n    "é"\n  ]\n}\n'.encode()


# ===== B-3 : les clés nouvelles d'une scission jugées avant l'écriture ====================


def test_b3_cles_nouvelles_rend_les_cles_absentes_de_l_entree_et_toutes_pour_un_identifiant_absent():
    """N-5 : un identifiant absent du registre n'a aucune clé (comparer l'émet avec toutes, DI-0), sans `KeyError`."""
    reg = Registre(SOURCE, {A: Entree("vivant", [("alpha", ""), ("beta", "")])})
    assert rf.cles_nouvelles(reg, A, [("beta", ""), ("gamma", ""), ("alpha", "x")]) == [("gamma", ""), ("alpha", "x")]
    assert rf.cles_nouvelles(reg, "absent", [("beta", ""), ("gamma", "")]) == [("beta", ""), ("gamma", "")]


def test_b3_une_cle_nouvelle_deja_celle_d_une_autre_oeuvre_vivante_refuse_et_rien_n_est_ecrit(contenu):
    pb = _fusionnee(contenu)
    registre_avant = (contenu / rf.NOM).read_bytes()
    with pytest.raises(ValueError, match=rf"la clé « alpha » est déjà celle de {A}.* ; rien n'est écrit$"):
        op.scinder(pb, {"id": B, "schemaVersion": 1, "title": "alpha", "types": ["film"]})
    assert not pb.exists() and len(_redirections(contenu)) == 1
    assert (contenu / rf.NOM).read_bytes() == registre_avant and _journal() == []


def test_b3_une_cle_gardee_par_l_entree_et_portee_aussi_par_la_gardee_ne_refuse_pas(contenu):
    """La scission la plus courante : la gardée d'une fusion a reçu la clé « beta » de la perdante, qui revient avec."""
    pb = _fusionnee(contenu)
    _registre(contenu, {A: {"etat": "vivant", "cles": [["alpha", ""], ["beta", ""]]},
                        B: {"etat": "fusionne", "vers": A, "cles": [["beta", ""]]}})
    doc = {"id": B, "schemaVersion": 1, "title": "beta", "types": ["film"]}
    assert op.scinder(pb, doc) == 1
    assert json.loads(pb.read_text(encoding="utf-8")) == doc and _redirections(contenu) == {}
    assert _journal() == [{"type": "scinder", "id": B, "depuis": A}]


def test_b3_un_arret_de_la_lecture_du_registre_refuse_la_scission_avant_l_ecriture(contenu, monkeypatch):
    """N-5 : l'`Arret` de `registre_fichier.lire` devient un `ValueError` qui finit par « rien n'est écrit »."""
    pb = _fusionnee(contenu)
    monkeypatch.setenv("RECO_REGISTRE_IDS", "0")
    with pytest.raises(ValueError, match=r"RECO_REGISTRE_IDS ne vaut pas 1.* ; rien n'est écrit$"):
        op.scinder(pb, {"id": B, "schemaVersion": 1, "title": "beta", "types": ["film"]})
    assert not pb.exists() and len(_redirections(contenu)) == 1
