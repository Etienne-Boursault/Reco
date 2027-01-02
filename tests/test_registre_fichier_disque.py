"""IMP-T14, la comparaison au disque (DI-0 à DI-13) et `consolider` (CO-0 à CO-4) : plan PR-IMPORT § 4.2, B1b (24/11/2026).

Les tables complètes, avec ce que le plan ne disait pas (l'ordre des lignes, CO-3 après un rejeu), sont au journal du
plan, « ## B1b ». Chaque test joue une ligne ; le registre et les fiches sont écrits à la main (F6), le journal par le
vrai `noter` (F1, la forme que lit le TS).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import common
import domain.registre_fichier as rf
from test_registre_fichier import EN_SERVICE, LE, _j, _r
from test_registre_oeuvres import Depot, _f8


def _v(*cles: str) -> dict:
    return {"etat": "vivant", "cles": [[c, ""] for c in cles]}


def _fu(vers: str, *cles: str) -> dict:
    return {"etat": "fusionne", "vers": vers, "cles": [[c, ""] for c in cles]}


SUPPRIME = {"etat": "supprime", "cles": [["x", ""]]}


def _scene(tmp_path: Path, ids: dict, fiches: dict | None = None, redir: dict | None = None,
           journal: tuple = ()) -> tuple[Path, Path]:
    """`contenu` (registre, fiches de la source `s`, redirections) et le journal sous `publication/`."""
    contenu = tmp_path / "content"
    (contenu / "items" / "s").mkdir(parents=True)
    publication = tmp_path / "sortie" / "publication"
    publication.mkdir(parents=True)
    _j(publication / "evenements-identifiants.jsonl", *journal)
    _r(contenu, ids, jusqua=len(journal))
    for i, fiche in (fiches or {}).items():
        (contenu / "items" / "s" / f"{i}.json").write_text(json.dumps(fiche if isinstance(fiche, dict) else {"title": fiche}), encoding="utf-8")
    if redir is not None:
        table = {f"/s/oeuvre/{k}": v if v.startswith("/") else f"/s/oeuvre/{v}" for k, v in redir.items()}
        (contenu / "redirections-oeuvres.json").write_text(json.dumps(table), encoding="utf-8")
    return contenu, publication / "evenements-identifiants.jsonl"


def _comparer(contenu: Path, journal: Path, annonces: tuple = ()) -> tuple[rf.Differences, dict]:
    lu = rf.lire(contenu, journal, "s", depot=contenu, environ=EN_SERVICE)
    assert lu is not None
    d = rf.comparer(lu, contenu, annonces=annonces)
    return d, lu.registre.en_json()["ids"]


def _consolider(contenu: Path, journal: Path, annonces: tuple = ()) -> int | None:
    return rf.consolider(contenu, journal, "s", depot=contenu, annonces=annonces, environ=EN_SERVICE, le=LE)


@pytest.mark.parametrize(("ids", "fiches", "redir", "evenements", "apres", "neuves"), [
    pytest.param({}, {"x": "x"}, None, [{"type": "emettre", "id": "x", "cles": [["x", ""]]}], {"x": _v("x")}, False, id="DI-0"),
    pytest.param({"x": _v("x")}, {"x": {"title": "x", "aliases": ["y"]}}, None, [], {"x": _v("x", "y")}, True, id="DI-2"),
    pytest.param({"x": _v("x"), "c": _v("c")}, {"c": "c"}, {"x": "c"}, [{"type": "fusionner", "id": "x", "vers": "c"}],
                 {"x": _fu("c", "x"), "c": _v("c")}, False, id="DI-4"),
    pytest.param({"x": _v("x")}, {}, None, [{"type": "supprimer", "id": "x"}], {"x": {"etat": "supprime", "cles": [["x", ""]]}},
                 False, id="DI-5"),
    pytest.param({"x": _fu("c", "x"), "c": _v("c")}, {"c": "c"}, {"x": "c"}, [], {"x": _fu("c", "x"), "c": _v("c")}, False, id="DI-6"),
    pytest.param({"x": _fu("c", "x"), "c": _v("c")}, {"x": "x", "c": "c"}, None, [{"type": "scinder", "id": "x", "depuis": "c"}],
                 {"x": _v("x"), "c": _v("c")}, False, id="DI-9"),
    pytest.param({"x": SUPPRIME}, {}, None, [], {"x": SUPPRIME}, False, id="DI-11"),
])
def test_di_une_ligne_donne_son_evenement_et_le_registre_en_memoire(
        tmp_path: Path, ids: dict, fiches: dict, redir: dict | None, evenements: list, apres: dict, neuves: bool) -> None:
    contenu, journal = _scene(tmp_path, ids, fiches, redir)
    octets = (contenu / rf.NOM).read_bytes()
    d, lu = _comparer(contenu, journal)
    assert (d.evenements, lu, d.cles_neuves) == (evenements, apres, neuves)
    assert (contenu / rf.NOM).read_bytes() == octets and not journal.exists()  # la comparaison n'écrit rien


@pytest.mark.parametrize(("ids", "fiches", "redir", "attendu"), [
    pytest.param({"c": _v("c")}, {"c": "c"}, {"x": "c"}, r"x : redirection depuis un identifiant jamais émis", id="DI-1"),
    pytest.param({"x": _v("x"), "c": _v("c")}, {"x": "x", "c": "c"}, {"x": "c"}, r"x : fiche et redirection.*relancer la même fusion",
                 id="DI-3"),
    pytest.param({"x": _fu("c", "x"), "c": _v("c"), "d": _v("d")}, {"c": "c", "d": "d"}, {"x": "d"}, r"x : fusionné vers c.*changée \(vers d\) à la main",
                 id="DI-7"),
    pytest.param({"x": _fu("c", "x"), "c": _v("c")}, {"c": "c"}, None, r"x : fusionné vers c.*retirée à la main", id="DI-8"),
    pytest.param({"x": _fu("c", "x"), "c": _v("c")}, {"x": "x", "c": "c"}, {"x": "c"}, r"x : fiche et redirection.*relancer la même scission",
                 id="DI-10"),
    pytest.param({"x": SUPPRIME}, {"x": "x"}, None, r"x : supprimé.*retirer la fiche ou la redirection", id="DI-12-fiche-restauree"),
    pytest.param({"x": SUPPRIME, "c": _v("c")}, {"c": "c"}, {"x": "c"}, r"x : supprimé.*retirer la fiche ou la redirection",
                 id="DI-12-redirection"),
])
def test_di_une_ligne_qui_arrete_est_nommee(tmp_path: Path, ids: dict, fiches: dict, redir: dict | None, attendu: str) -> None:
    contenu, journal = _scene(tmp_path, ids, fiches, redir)
    with pytest.raises(rf.Arret, match=attendu):
        _comparer(contenu, journal)


def test_di13_plus_de_cinq_retraits_non_annonces_arretent_les_annonces_et_les_emissions_passent(tmp_path: Path) -> None:
    six = {f"v{n}": _v(f"v{n}") for n in range(6)}
    contenu, journal = _scene(tmp_path, six)
    with pytest.raises(rf.Arret, match=r"6 retraits qu’aucune opération n’a annoncés.*garde de vague"):
        _comparer(contenu, journal)
    d, _ = _comparer(contenu, journal, annonces=("v0",))  # cinq non annoncés : la garde ne joue pas
    assert [e["type"] for e in d.evenements] == ["supprimer"] * 6
    contenu, journal = _scene(tmp_path / "b", {}, {f"n{n}": f"n{n}" for n in range(6)})
    d, _ = _comparer(contenu, journal)  # six émissions : un épisode à six œuvres neuves passe
    assert [e["type"] for e in d.evenements] == ["emettre"] * 6


@pytest.mark.parametrize(("fichier", "texte"), [("items/s/x.json", "{"), ("items/s/x.json", "[]"), ("redirections-oeuvres.json", "["),
                                                ("redirections-oeuvres.json", "[]")])
def test_di_une_fiche_ou_une_table_illisible_arrete_en_la_nommant(tmp_path: Path, fichier: str, texte: str) -> None:
    contenu, journal = _scene(tmp_path, {"x": _v("x")}, {"x": "x"})
    (contenu / fichier).write_text(texte, encoding="utf-8")
    with pytest.raises(rf.Arret, match=rf"{Path(fichier).name} illisible"):
        _comparer(contenu, journal)


def test_co0_sous_recuperation_en_attente_rien_n_est_lu_ni_ecrit(tmp_path: Path) -> None:
    contenu, journal = _scene(tmp_path, {"x": _v("x")})  # une différence (supprimer x) qui serait notée
    (contenu / rf.NOM).write_text("pas du JSON", encoding="utf-8")  # lu, il arrêterait : CO-0 juge avant toute lecture
    (journal.parent / "RECUPERATION-EN-ATTENTE").write_text("{}", encoding="utf-8")
    assert _consolider(contenu, journal) is None
    assert (contenu / rf.NOM).read_text(encoding="utf-8") == "pas du JSON" and not journal.exists()


def test_co1_un_arret_de_la_lecture_ou_de_la_comparaison_remonte_sans_rien_ecrire(tmp_path: Path) -> None:
    contenu, journal = _scene(tmp_path, {"x": _v("x"), "c": _v("c"), "d": _v("d")}, {"x": "x", "c": "c"}, {"x": "c"})
    octets = (contenu / rf.NOM).read_bytes()  # DI-3 sur x, alors que d (DI-5) donnerait une ligne
    with pytest.raises(rf.Arret, match="relancer la même fusion"):
        _consolider(contenu, journal)
    assert (contenu / rf.NOM).read_bytes() == octets and not journal.exists()


def test_co1_une_redirection_hors_forme_arrete_avant_la_premiere_ligne(tmp_path: Path) -> None:
    # F17 : `a` (supprimer) viendrait avant `x` dans le journal ; la cible de x, d'une autre source, est jugée avant toute ligne.
    contenu, journal = _scene(tmp_path, {"a": _v("a"), "x": _v("x")}, {}, {"x": "/autre/oeuvre/c"})
    with pytest.raises(rf.Arret, match=r"fusionner x : .*vers hors du format"):
        _consolider(contenu, journal)
    assert not journal.exists()


def test_co1_bis_sans_registre_un_contenu_suivi_par_git_n_est_pas_consolide(tmp_path: Path) -> None:
    _f8(depot := Depot(tmp_path / "depot"))
    contenu = depot.racine / "src" / "content"
    journal = tmp_path / "publication" / "evenements-identifiants.jsonl"
    assert rf.consolider(contenu, journal, "s", depot=depot.racine, environ={}, le=LE) is None
    assert not (contenu / rf.NOM).exists() and not journal.exists()


def test_co2_sans_difference_ni_cle_neuve_ni_rejeu_rien_n_est_ecrit(tmp_path: Path) -> None:
    contenu, journal = _scene(tmp_path, {"x": _v("x")}, {"x": "x"}, journal=({"type": "emettre", "id": "x", "cles": [["x", ""]]},))
    # Réécrit, le registre aurait les octets de `_r` : il est mis sur une seule ligne, pour qu'une réécriture se voie.
    (contenu / rf.NOM).write_text(json.dumps(json.loads((contenu / rf.NOM).read_text(encoding="utf-8"))), encoding="utf-8")
    octets, lignes = (contenu / rf.NOM).read_bytes(), journal.read_bytes()
    assert _consolider(contenu, journal) == 0
    assert (contenu / rf.NOM).read_bytes() == octets and journal.read_bytes() == lignes


def _ecrit(contenu: Path) -> dict:
    texte = (contenu / rf.NOM).read_bytes()
    assert texte.endswith(b"}\n") and b"\r" not in texte and texte.startswith(b'{\n "schemaVersion": 1,')  # F13 : indent=1, LF
    return json.loads(texte)


def test_co3_une_cle_neuve_reecrit_le_registre_sans_ligne(tmp_path: Path) -> None:
    contenu, journal = _scene(tmp_path, {"x": _v("x")}, {"x": {"title": "x", "aliases": ["y"]}})
    assert _consolider(contenu, journal) == 0
    assert _ecrit(contenu) == {"schemaVersion": 1, "source": "s", "ids": {"x": _v("x", "y")}, "jusqua": 0}
    assert not journal.exists()


def test_co3_des_lignes_rejouees_sans_cle_neuve_reecrivent_le_registre_a_jusqua_J(tmp_path: Path) -> None:
    # Décision B1b : le TS lit le fichier sans rejouer le journal ; il doit voir la suppression déjà notée.
    contenu, journal = _scene(tmp_path, {"x": _v("x")}, {}, journal=({"type": "supprimer", "id": "x"},))
    _r(contenu, {"x": _v("x")}, jusqua=0)
    lignes = journal.read_bytes()
    assert _consolider(contenu, journal) == 0
    assert _ecrit(contenu)["ids"] == {"x": {"etat": "supprime", "cles": [["x", ""]]}} and _ecrit(contenu)["jusqua"] == 1
    assert journal.read_bytes() == lignes


def test_co4_une_ligne_par_difference_retraits_d_abord_puis_le_registre_a_jusqua_J_plus_n(tmp_path: Path) -> None:
    # La fiche de b recréée sous a (même titre) : `emettre a` avant `supprimer b` serait refusé par `rejouer` (T1-1).
    avant = {"type": "emettre", "id": "b", "cles": [["t", ""]]}
    contenu, journal = _scene(tmp_path, {"b": _v("t")}, {"a": "t"}, journal=(avant,))
    assert _consolider(contenu, journal) == 2
    lignes = [json.loads(ligne) for ligne in journal.read_bytes().splitlines()]
    assert lignes == [{**avant, "le": LE}, {"type": "supprimer", "id": "b", "le": LE}, {"type": "emettre", "id": "a", "cles": [["t", ""]], "le": LE}]
    assert _ecrit(contenu) == {"schemaVersion": 1, "source": "s", "jusqua": 3,
                               "ids": {"a": _v("t"), "b": {"etat": "supprime", "cles": [["t", ""]]}}}
    assert _consolider(contenu, journal) == 0  # relu : à jour, rien de plus


def test_co4_un_arret_entre_les_lignes_et_le_registre_se_rattrape_au_passage_suivant(
        tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    contenu, journal = _scene(tmp_path, {"x": _v("x")})

    def panne(*_a: object, **_k: object) -> None:
        raise OSError("disque plein")

    monkeypatch.setattr(common, "atomic_write_text", panne)
    with pytest.raises(OSError):
        _consolider(contenu, journal)
    monkeypatch.undo()
    assert len(journal.read_bytes().splitlines()) == 1 and _ecrit(contenu)["jusqua"] == 0  # EM-4
    assert _consolider(contenu, journal) == 0  # RF-5 rejoue la ligne, aucune différence ne reste : CO-3
    assert _ecrit(contenu) == {"schemaVersion": 1, "source": "s", "ids": {"x": {"etat": "supprime", "cles": [["x", ""]]}}, "jusqua": 1}


def test_t1_b1_di7_une_redirection_raccourcie_vers_le_bout_de_la_chaine_n_arrete_pas(tmp_path: Path) -> None:
    """`redirections_oeuvres.ajouter` fait passer x → p en x → g quand p est fusionnée dans g : le registre garde x → p."""
    ids = {"x": _fu("p", "x"), "p": _v("p"), "g": _v("g")}
    contenu, journal = _scene(tmp_path, ids, {"g": "g"}, {"x": "g", "p": "g"})  # p fusionnée dans g (le lot), x raccourcie
    assert _consolider(contenu, journal) == 1
    assert _ecrit(contenu)["ids"]["x"] == _fu("p", "x")  # ni événement ni changement de l'entrée
    assert _consolider(contenu, journal) == 0  # le registre dit p → g : le second consolider reste vert


@pytest.mark.parametrize(("redir", "bout"), [
    pytest.param({"x": "d", "p": "g"}, "g", id="autre-oeuvre"),
    pytest.param({"p": "g"}, "g", id="retiree"),
])
def test_t1_b1_di7_une_redirection_vers_une_autre_oeuvre_que_le_bout_arrete_sans_recreer_la_chaine(
        tmp_path: Path, redir: dict, bout: str) -> None:
    ids = {"x": _fu("p", "x"), "p": _v("p"), "g": _v("g"), "d": _v("d")}
    contenu, journal = _scene(tmp_path, ids, {"g": "g", "d": "d"}, redir)
    with pytest.raises(rf.Arret, match=rf"x : fusionné vers p.*à la main : la remettre vers {bout},"):
        _comparer(contenu, journal)


def test_t1_b11_di2_une_cle_ajoutee_a_une_vivante_ne_peut_etre_celle_d_une_autre(tmp_path: Path) -> None:
    ids = {"x": _v("x"), "y": _v("y")}
    contenu, journal = _scene(tmp_path, ids, {"x": {"title": "x", "aliases": ["y"]}, "y": "y"})  # titre corrigé : x prend « y »
    with pytest.raises(rf.Arret, match=r"emettre x : la clé « y » est déjà celle de y.*relancer l'outil de fusion interrompu.*sinon, les deux fiches se disputent cette clé : les fusionner, ou corriger le titre") as exc:  # T3 F-2
        _comparer(contenu, journal)
    assert exc.value.transitoire is True  # T2-N3 : les outils de doublons écrivent les survivantes avant de fusionner
    assert not journal.exists()


#: T1-B9 : où le publieur pose `RECUPERATION-EN-ATTENTE` (`dossier` de `configuration.ts` : `RECO_PUBLICATION_DOSSIER`, un chemin
#: absolu, jamais un défaut) et ce qu'en lit le registre : cette variable, sinon (aucun publieur) le dossier du journal.
def test_t1_b9_la_variable_du_dossier_est_celle_que_le_publieur_lit() -> None:
    source = (Path(__file__).parent.parent / "src" / "publieur" / "configuration.ts").read_text(encoding="utf-8")
    assert "['dossier', 'RECO_PUBLICATION_DOSSIER', chemin]" in source  # F2 : un nom changé côté TS fait rougir ici


@pytest.mark.parametrize(("variable", "pose_dans", "attendu"), [
    ("absolue", "publieur", True), ("absolue", "journal", False), ("absente", "journal", True), ("absente", "publieur", False),
    ("relative", "journal", True), ("vide", "journal", True),
], ids=["posé-là-où-le-TS-le-pose", "posé-à-côté-du-journal-seulement", "sans-variable-à-côté-du-journal", "sans-variable-dossier-du-TS-ignoré",
        "variable-relative-ignorée", "variable-vide-ignorée"])
def test_t1_b9_en_attente_cherche_le_blocage_la_ou_le_publieur_le_pose(tmp_path: Path, variable: str, pose_dans: str, attendu: bool) -> None:
    journal = tmp_path / "sortie" / "publication" / "evenements-identifiants.jsonl"
    publieur = tmp_path / "publieur"
    for dossier in (journal.parent, publieur):
        dossier.mkdir(parents=True, exist_ok=True)
    (publieur if pose_dans == "publieur" else journal.parent).joinpath(rf.ATTENTE).write_text("{}", encoding="utf-8")
    environ = {"absolue": {"RECO_PUBLICATION_DOSSIER": str(publieur)}, "relative": {"RECO_PUBLICATION_DOSSIER": "publieur"},
               "vide": {"RECO_PUBLICATION_DOSSIER": ""}, "absente": {}}[variable]
    assert rf.en_attente(journal, environ) is attendu


def test_t1_b9_consolider_sous_un_blocage_pose_la_ou_le_publieur_le_pose_ne_lit_ni_n_ecrit_rien(tmp_path: Path) -> None:
    contenu, journal = _scene(tmp_path, {"x": _v("x")})
    publieur = tmp_path / "publieur"
    publieur.mkdir()
    (publieur / rf.ATTENTE).write_text("{}", encoding="utf-8")
    (contenu / rf.NOM).write_text("pas du JSON", encoding="utf-8")
    environ = {**EN_SERVICE, "RECO_PUBLICATION_DOSSIER": str(publieur)}
    assert rf.consolider(contenu, journal, "s", depot=contenu, environ=environ, le=LE) is None  # CO-0
    assert (contenu / rf.NOM).read_text(encoding="utf-8") == "pas du JSON" and not journal.exists()
