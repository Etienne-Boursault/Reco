"""IMP-T20, la part de la table (plan PR-IMPORT § 4.3, tranche C2a, 25/11/2026) : chaque case R-A1 à R-D3 croisée par
`reconcilier_identifiants.croiser` sur deux registres écrits à la main, attendus en dur (F6) ; puis la lecture du clone de
la V1 à un commit (`lire_v1`), sur un petit dépôt Git de `tmp_path`. Les écritures, BL-0 à BL-3 et le message sont de C2b.
"""
from __future__ import annotations

import copy
import subprocess
from pathlib import Path

import pytest

import reconcilier_identifiants as ri
from domain.registre_oeuvres import FUSIONNE, SUPPRIME, VIVANT, ClonePartiel, Entree, Registre, cle
from test_registre_oeuvres import SOURCE, Depot

K1, K2, K3 = cle("Dune", "Herbert"), cle("Solaris", "Lem"), cle("Ubik", "Dick")
# F11 : la même œuvre écrite autrement côté V2 ; la clé est comparée telle que `cle` la calcule, jamais par le texte.
K1_AUTRE = cle("  DUNE ", "herbert")


def V(*cles):
    return Entree(VIVANT, list(cles))


def F(vers, *cles):
    return Entree(FUSIONNE, list(cles), vers)


def S(*cles):
    return Entree(SUPPRIME, list(cles))


def reg(**ids):
    return Registre(SOURCE, dict(ids))


def attendu(conflits=(), propositions=(), listes=(), pris=(), hors_format=0):
    return ri.Reconciliation(list(conflits), list(propositions), list(listes), list(pris), hors_format)


# Chaque case du § 4.3 : (registre de la V1, registre de la V2, ce que `croiser` rend). Les identifiants : `i` l'identifiant
# de la case, `c` et `d` des cibles de fusion, `v` et `w` des fiches de la V2 de clé commune.
CASES = [
    pytest.param(reg(i=V(K1)), reg(i=V(K1_AUTRE)), attendu(), id="RA1"),
    pytest.param(reg(i=V(K2, K1)), reg(i=V(K1)), attendu(), id="RA1_ancien_titre"),
    pytest.param(reg(i=V(K1)), reg(i=V(K2)), attendu(conflits=[{"ligne": "R-A2", "id": "i"}]), id="RA2"),
    pytest.param(reg(i=V(K1)), reg(i=F("c", K1), c=V(K2)), attendu(conflits=[{"ligne": "R-A3", "id": "i"}]), id="RA3"),
    pytest.param(reg(i=V(K1)), reg(i=S(K1)), attendu(conflits=[{"ligne": "R-A4", "id": "i"}]), id="RA4"),
    pytest.param(reg(i=V(K1)), reg(v=V(K1_AUTRE)),
                 attendu(propositions=[{"ligne": "R-A5", "id": "i", "rediriger": "v"}], pris=["i"]), id="RA5"),
    pytest.param(reg(i=V(K1, K3)), reg(v=V(K1), w=V(K3)),
                 attendu(propositions=[{"ligne": "R-A6", "id": "i", "candidates": ["v", "w"]}], pris=["i"]), id="RA6"),
    # PRIMP-D33 (E-1) : la fiche de la V2 de clé commune est aussi connue de la V1 (le livre « LOTR » `v`, puis le film
    # `i`, alias « LOTR ») : deux œuvres, jamais une proposition de fusion ; `i` est pris, le cas est listé avec la clé.
    pytest.param(reg(v=V(K1), i=V(K1)), reg(v=V(K1)),
                 attendu(listes=[{"ligne": "R-A8", "id": "i", "avec": ["v"], "cles": [K1], "neuves": []}], pris=["i"]), id="RA8_connue_de_la_v1"),
    pytest.param(reg(v=V(K1), w=V(K3), i=V(K1, K3)), reg(v=V(K1), w=V(K3)),
                 attendu(listes=[{"ligne": "R-A8", "id": "i", "avec": ["v", "w"], "cles": [K1, K3], "neuves": []}], pris=["i"]), id="RA8_deux"),
    # Une connue et une émise par la V2 seule : la connue l'emporte, aucune proposition (R-A5 ni R-A6) ; N-2 : la neuve
    # n'est pas perdue, la ligne la porte (triée).
    pytest.param(reg(v=V(K1), i=V(K1, K3)), reg(v=V(K1), x=V(K3)),
                 attendu(listes=[{"ligne": "R-A8", "id": "i", "avec": ["v"], "cles": [K1], "neuves": ["x"]}], pris=["i"]),
                 id="RA8_et_neuve"),
    pytest.param(reg(v=V(K1), i=V(K1, K3, K2)), reg(v=V(K1), y=V(K3), x=V(K2)),
                 attendu(listes=[{"ligne": "R-A8", "id": "i", "avec": ["v"], "cles": [K1], "neuves": ["x", "y"]}], pris=["i"]),
                 id="RA8_et_deux_neuves"),
    # R-B5 ne compte que les fiches émises par la V2 seule.
    pytest.param(reg(i=F("c", K3), c=V(K1), v=V(K3)), reg(c=V(K1), v=V(K3)), attendu(pris=["i"]), id="RB5_connue_de_la_v1"),
    # Une fiche fusionnée ou supprimée de la V2 de même clé n'est pas « une fiche vivante de clé commune ».
    pytest.param(reg(i=V(K1)), reg(c=F("v", K1), v=V(K2), d=S(K1)),
                 attendu(listes=[{"ligne": "R-A7", "id": "i"}], pris=["i"]), id="RA7"),
    pytest.param(reg(i=F("c", K2), c=V(K1)), reg(i=V(K2), c=V(K1)),
                 attendu(propositions=[{"ligne": "R-B1", "id": "i", "vers": "c"}]), id="RB1"),
    # La cible de la V1 n'est pas vivante dans la V2 (absente) : listé, pas proposé ; `c` est alors un R-A7.
    pytest.param(reg(i=F("c", K2), c=V(K1)), reg(i=V(K2)),
                 attendu(listes=[{"ligne": "R-A7", "id": "c"}, {"ligne": "R-B1", "id": "i", "vers": "c"}], pris=["c"]),
                 id="RB1_cible_absente"),
    # La chaîne de la V1 finit sur une fiche supprimée : rien de vivant vers quoi fusionner, listé.
    pytest.param(reg(i=F("c", K2), c=S(K1)), reg(i=V(K2), c=S(K1)),
                 attendu(listes=[{"ligne": "R-B1", "id": "i", "vers": "c"}]), id="RB1_chaine_morte"),
    # R-B2 : la V2 a fusionné `i` vers `d`, fusionnée depuis vers `c` ; les chaînes suivies finissent au même endroit.
    pytest.param(reg(i=F("c", K2), c=V(K1)), reg(i=F("d", K2), d=F("c", K3), c=V(K1)), attendu(), id="RB2"),
    pytest.param(reg(i=F("c", K2), c=V(K1)), reg(i=F("d", K2), d=V(K3), c=V(K1)),
                 attendu(conflits=[{"ligne": "R-B3", "id": "i", "v1": "c", "v2": "d"}]), id="RB3"),
    pytest.param(reg(i=F("c", K2), c=V(K1)), reg(i=S(K2), c=V(K1)),
                 attendu(conflits=[{"ligne": "R-B4", "id": "i"}]), id="RB4"),
    pytest.param(reg(i=F("c", K3), c=V(K1)), reg(c=V(K1), v=V(K3)),
                 attendu(listes=[{"ligne": "R-B5", "id": "i", "a_classer": ["v"]}], pris=["i"]), id="RB5"),
    pytest.param(reg(i=F("c", K3), c=V(K1)), reg(c=V(K1)), attendu(pris=["i"]), id="RB5_sans_fiche_a_classer"),
    pytest.param(reg(i=S(K1)), reg(i=V(K1)), attendu(propositions=[{"ligne": "R-C1", "id": "i"}]), id="RC1"),
    pytest.param(reg(i=S(K1)), reg(i=F("c", K1), c=V(K2)), attendu(), id="RC2"),
    pytest.param(reg(i=S(K1)), reg(i=S(K1)), attendu(), id="RC3"),
    pytest.param(reg(i=S(K1)), reg(), attendu(pris=["i"]), id="RC4"),
    pytest.param(reg(), reg(i=V(K1)), attendu(), id="RD1"),
    pytest.param(reg(), reg(i=F("c", K1), c=V(K2)), attendu(), id="RD2"),
    pytest.param(reg(), reg(i=S(K1)), attendu(), id="RD3"),
    # IMP-V7 : un nom hors `FORMATS.oeuvre` (un sous-dossier, une majuscule) et une fiche vivante sans aucune clé lisible
    # sont ignorés et comptés ; sinon `x` serait un R-A2 sur une fiche que la V1 ne sait pas lire.
    pytest.param(reg(**{"a/b": V(K1), "X": V(K1), "x": V()}), reg(x=V(K1)), attendu(hors_format=3), id="IMPV7"),
]


@pytest.mark.parametrize(("v1", "v2", "rendu"), CASES)
def test_t20_chaque_case_de_la_table(v1, v2, rendu):
    avant = copy.deepcopy((v1, v2))
    assert ri.croiser(v1, v2) == rendu
    assert (v1, v2) == avant  # rien n'est écrit, pas même en mémoire


def test_t20_plusieurs_cases_a_la_fois_sortent_triees_par_identifiant():
    v1 = reg(b=V(K1), a=V(K2), z=S(K3))
    v2 = reg(b=V(K3), a=S(K2), z=V(K3), m=V(K1))
    assert ri.croiser(v1, v2) == attendu(
        conflits=[{"ligne": "R-A4", "id": "a"}, {"ligne": "R-A2", "id": "b"}],
        propositions=[{"ligne": "R-C1", "id": "z"}],
    )


# --- La lecture du clone de la V1 à un commit -------------------------------------------------------------------------

def _git_tete(depot: Depot) -> str:
    return depot.git("rev-parse", "HEAD").strip()


def _instantane(racine: Path) -> dict[str, tuple[bytes, int]]:
    return {p.relative_to(racine).as_posix(): (p.read_bytes(), p.stat().st_mtime_ns)
            for p in sorted(racine.rglob("*")) if p.is_file()}


@pytest.fixture
def clone(tmp_path: Path) -> Depot:
    """Le clone de la V1 : une fiche amorcée sous un titre, corrigée depuis dans la V1 ; une fusion ; une suppression."""
    d = Depot(tmp_path / "v1")
    d.fiche("dune0001", "Dune ancien", "Herbert")
    d.fiche("perd0001", "Perdante", "Herbert")
    d.fiche("supp0001", "Supprimée", "Lem")
    d.commit("amorçage")
    d.fiche("dune0001", "Dune", "Herbert")
    (d.items / "perd0001.json").unlink()
    d.rediriger("perd0001", "dune0001")
    (d.items / "supp0001.json").unlink()
    d.commit("titre corrigé, fusion, suppression")
    return d


def test_t20_lire_v1_lit_le_clone_a_son_head_et_un_titre_corrige_reste_r_a1(clone):
    commit, v1 = ri.lire_v1(clone.racine / "src" / "content", SOURCE)
    assert commit == _git_tete(clone)
    assert {i: (e.etat, e.vers) for i, e in v1.ids.items()} == {
        "dune0001": (VIVANT, None), "perd0001": (FUSIONNE, "dune0001"), "supp0001": (SUPPRIME, None)}
    # PRIMP-D23 : la V2, amorcée avant la correction, ne connaît que l'ancien titre ; R-A1, pas de faux conflit.
    v2 = reg(dune0001=V(cle("Dune ancien", "Herbert")), perd0001=F("dune0001"), supp0001=S())
    assert ri.croiser(v1, v2) == attendu()


def test_t20_lire_v1_n_ecrit_rien_dans_le_clone(clone):
    avant = _instantane(clone.racine)
    ri.lire_v1(clone.racine / "src" / "content", SOURCE)
    assert _instantane(clone.racine) == avant


def test_t20_lire_v1_refuse_un_clone_superficiel(clone, tmp_path):
    superficiel = tmp_path / "superficiel"
    subprocess.run(["git", "clone", "-q", "--depth", "1", f"file://{clone.racine.as_posix()}", str(superficiel)], check=True)
    with pytest.raises(ClonePartiel):
        ri.lire_v1(superficiel / "src" / "content", SOURCE)


def test_t20_lire_v1_refuse_un_clone_illisible(tmp_path):
    with pytest.raises(RuntimeError, match="git rev-parse"):
        ri.lire_v1(tmp_path / "rien" / "src" / "content", SOURCE)


def test_t20_lire_v1_refuse_un_clone_sans_aucune_fiche_de_la_source(clone):
    # Une source fausse, ou un `.parent.parent` qui tombe dans un autre dépôt (PRIMP-D28 mal suivie) : le registre lu
    # serait vide, et chaque identifiant de la V1 libre pour la V2.
    with pytest.raises(RuntimeError, match="aucune fiche de autre à "):
        ri.lire_v1(clone.racine / "src" / "content", "autre")


def test_t20_lire_v1_arrete_si_le_commit_change_pendant_la_lecture(clone, monkeypatch):
    vrai = ri.deriver

    def deriver_pendant_un_deploiement(depot, source, commit):
        clone.fiche("neuf0001", "Neuve")
        clone.commit("déploiement de la V1 pendant la lecture")
        return vrai(depot, source, commit)

    monkeypatch.setattr(ri, "deriver", deriver_pendant_un_deploiement)
    with pytest.raises(RuntimeError, match="a changé de commit pendant la lecture"):
        ri.lire_v1(clone.racine / "src" / "content", SOURCE)
