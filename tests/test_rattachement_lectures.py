"""Le rattachement de 2b, les lectures : la signature du registre, l'index de ses clés,
ce qui ne se lit qu'une fois par requête ou par finalisation, les fiches et les cartes
illisibles, et la tête Git. (Les tests de l'index des clés avaient été déplacés de
`test_registre_oeuvres.py` à la treizième revue, pour qu'il reste sous 500 lignes.)

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py`.
Ces tests étaient rangés par tour de revue (`test_rattachement_revue5.py` à `revue18.py`) ;
ils le sont par comportement depuis M3, le ménage de PR-MC-outils-2 (constat B1,
2026-11-14), sans une ligne changée.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

import copy
import os
import pathlib
import time
from collections import Counter

import pytest

import depot_oeuvres
import domain.registre_oeuvres as registre
import rattachement_etat
import rattachement_relecture as rr
import review_rattachement
import telemetry.context
from depot_oeuvres import DepotJson
from domain import registre_oeuvres
from domain.registre_oeuvres import ClonePartiel
from repository.item_repo import ItemRepoJson
from repository.mention_repo import MentionRepoJson
from review_rattachement import rattachements_de, render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    GUID,
    SOURCE,
    carte,
    commiter,
    depot,
    ecrire,
    fiche,
    finaliser,
    lire,
    mention,
)

# ===== la signature du registre =======================================================

def test_le_parcours_des_fiches_se_ferme(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    fermes: list[bool] = []
    vrai = os.scandir

    class Parcours:
        def __init__(self, chemin):
            self.it = vrai(chemin)

        def __iter__(self):
            return iter(self.it)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            fermes.append(True)
            self.it.close()

    monkeypatch.setattr(rattachement_etat.os, "scandir", Parcours)
    rattachement_etat._signature(SOURCE)
    assert fermes == [True]


def test_une_fiche_recente_inchangee_garde_sa_signature(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    fiche(depot, "aaaa0001", titre="Mr. Nobodx")  # même taille, écrite à l'instant
    premiere = rattachement_etat._signature(SOURCE)
    assert rattachement_etat._signature(SOURCE) == premiere
    ecrire(p_f, {**lire(p_f), "title": "Mr. Nobody"})
    assert rattachement_etat._signature(SOURCE) != premiere


def test_la_signature_du_registre_voit_une_fiche_remplacee_a_l_identique(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    ancien = time.time_ns() - 3_600_000_000_000
    os.utime(p_f, ns=(ancien, ancien))
    avant = rattachement_etat._signature(SOURCE)
    neuf = p_f.with_suffix(".tmp")
    neuf.write_bytes(p_f.read_bytes())
    os.utime(neuf, ns=(ancien, ancien))
    os.replace(neuf, p_f)
    assert rattachement_etat._signature(SOURCE) != avant


def test_la_signature_ignore_les_fichiers_temporaires(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    (depot / "items" / SOURCE / "aaaa0002.json.tmp").write_text("{}", encoding="utf-8")
    assert [n for n, *_ in rattachement_etat._signature(SOURCE)[1]] == ["aaaa0001.json"]

    def disparu(_e):
        raise FileNotFoundError("renommé entre-temps")

    monkeypatch.setattr(rattachement_etat, "signature_fichier", disparu)
    assert rattachement_etat._signature(SOURCE)[1] == ()


def test_une_fiche_recente_disparue_pendant_la_signature_est_ignoree(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    vrai = pathlib.Path.read_bytes

    def lire_octets(p):
        if p.suffix == ".json" and p.parent.name == SOURCE:
            raise FileNotFoundError("supprimée entre-temps")
        return vrai(p)

    monkeypatch.setattr(pathlib.Path, "read_bytes", lire_octets)
    assert rattachement_etat._signature(SOURCE)[3] == ()


@pytest.mark.parametrize("erreur", [FileNotFoundError, PermissionError])
def test_une_fiche_disparue_ou_verrouillee_au_parcours_est_ignoree(depot, monkeypatch, erreur):
    fiche(depot, "aaaa0001")
    commiter(depot)

    def echec(_e):
        raise erreur("en cours de remplacement")

    monkeypatch.setattr(rattachement_etat, "signature_fichier", echec)
    assert rattachement_etat._signature(SOURCE)[1] == ()


def test_une_fiche_recente_verrouillee_pendant_sa_lecture_est_ignoree(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    vrai = pathlib.Path.read_bytes

    def lire_octets(p):
        if p.parent.name == SOURCE:
            raise PermissionError("[WinError 32] en cours de remplacement")
        return vrai(p)

    monkeypatch.setattr(pathlib.Path, "read_bytes", lire_octets)
    assert rattachement_etat._signature(SOURCE)[3] == ()


# ===== l'index des clés du registre et des fiches =====================================

def test_registre_courant_refait_l_index_d_un_registre_deja_interroge(depot):
    r = registre.Registre(SOURCE, {"aaaa0001": registre.Entree(registre.VIVANT, [registre.cle("Mr. Nobody", None)])})
    assert r.rattacher("Autre nom", None, (), {}).action == "emettre"
    r, _types = registre.registre_courant({"aaaa0001": ("mr nobody\x00", ())}, depot=depot.parent.parent,
                                          source=SOURCE, derive=r, alias={"aaaa0001": (None, ("Autre nom",))})
    assert r.rattacher("Autre nom", None, (), {}).id == "aaaa0001"


def test_un_autre_nom_sans_lettres_ne_donne_pas_de_cle(depot):
    r = registre.Registre(SOURCE, {})
    r, _types = registre.registre_courant({"aaaa0001": ("mr nobody\x00", ())}, depot=depot.parent.parent,
                                          source=SOURCE, derive=r, alias={"aaaa0001": ("Jaco", ("—",))})
    assert all(c[0] for c in r.ids["aaaa0001"].cles)


def test_rattacher_ne_parcourt_le_registre_qu_une_fois():
    class Compte(dict):
        parcours = 0

        def items(self):
            Compte.parcours += 1
            return super().items()

    r = registre.Registre(SOURCE, Compte({"aaaa0001": registre.Entree(registre.VIVANT, [registre.cle("A", None)]),
                                          "aaaa0002": registre.Entree(registre.VIVANT, [registre.cle("B", None)])}))
    for _ in range(3):
        assert r.rattacher("A", None, (), {}).id == "aaaa0001"
    assert r.rattacher("Z", None, (), {}).action == "emettre"
    neuf = r.emettre("C", None)
    assert r.rattacher("C", None, (), {}).id == neuf and Compte.parcours == 1


def test_l_index_du_registre_suit_un_identifiant_ajoute_et_un_identifiant_sans_cle():
    r = registre.Registre(SOURCE, {"aaaa0001": registre.Entree(registre.SUPPRIME)})
    assert r.rattacher("A", None, (), {}).action == "emettre"
    r.ids["aaaa0002"] = registre.Entree(registre.VIVANT, [registre.cle("A", None)])
    assert r.rattacher("A", None, (), {}).id == "aaaa0002"


def test_l_index_des_fiches_ne_lit_pas_les_autres_noms(depot, monkeypatch):
    class Fiche:
        id, title, creator, types = "aaaa0001", "Mr. Nobody", None, ()

        @property
        def aliases(self):
            raise AssertionError("autres noms lus")

    fiche(depot, "aaaa0001")
    import repository.item_repo as item_repo
    monkeypatch.setattr(item_repo, "load_json_safely", lambda _p, _f: Fiche())
    assert list(ItemRepoJson(depot / "items", SOURCE).existing_index()) == ["aaaa0001"]


# ===== une seule lecture par requête ou par finalisation ==============================

def test_la_finalisation_ne_recalcule_pas_le_registre_pour_les_doubles(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9", titre="Mr Nobody")
    monkeypatch.setattr(rr, "etat_registre", lambda *_a: pytest.fail("registre recalculé"))
    assert not finaliser().refused


def test_la_relecture_ne_copie_pas_le_registre_en_profondeur(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9")
    carte(depot, "ubm-8", titre="Autre film")
    etat = rr.etat_registre(SOURCE)
    copies: list[str] = []
    vraie = copy.deepcopy
    monkeypatch.setattr(copy, "deepcopy", lambda x, *a: copies.append(type(x).__name__) or vraie(x, *a))
    avant = len(etat[0].ids)
    cartes = rr._plan(SOURCE, lire(p)).cartes
    assert cartes["ubm-9"].fiche == "aaaa0001" and cartes["ubm-8"].neuve and cartes["ubm-8"].fiche not in etat[0].ids
    assert "Registre" not in copies and len(etat[0].ids) == avant  # l'émission n'atteint pas l'état


def test_les_mentions_ne_se_lisent_qu_une_fois_par_carte_et_par_requete(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    cartes = [lire(carte(depot, f"ubm-{n}")) for n in (7, 8, 9)]
    lues: list[str] = []
    vraie = rr.lire_mention
    monkeypatch.setattr(rr, "lire_mention", lambda s, i, *a: lues.append(i) or vraie(s, i, *a))
    with rr.une_requete():
        for c in cartes:
            rr.proposer(SOURCE, c)
    assert lues == []  # l'index des mentions suffit (sixième revue)


def test_une_fiche_proposee_a_plusieurs_cartes_ne_se_lit_qu_une_fois_par_requete(depot, monkeypatch):
    """B7 (ménage M1 de PR-MC-outils-2) : `_fiches` garde chaque fiche lue le temps de la requête."""
    fiche(depot, "aaaa0001")
    commiter(depot)
    cartes = [lire(carte(depot, f"ubm-{n}")) for n in (7, 8, 9)]
    lues: list[str] = []
    vraie = DepotJson.lire_fiche
    monkeypatch.setattr(DepotJson, "lire_fiche", lambda s, src, i: lues.append(i) or vraie(s, src, i))
    with rr.une_requete():
        propositions = [rr.proposer(SOURCE, c) for c in cartes]
    assert all(p is not None and p.fiche is not None and p.fiche.id == "aaaa0001" for p in propositions)
    # Une lecture pour la finalisation à blanc de l'épisode, une pour les fiches proposées,
    # quel que soit le nombre de cartes (une de plus par carte avant B7).
    assert lues.count("aaaa0001") == 2


def test_une_carte_publiee_se_reconnait_sans_relire_sa_mention(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    monkeypatch.setattr(rr, "lire_mention", lambda *_a: pytest.fail("mention relue"))
    with rr.une_requete():
        assert rr.proposer(SOURCE, lire(carte(depot, "ubm-9"))) is None
        assert rr.proposer(SOURCE, lire(carte(depot, "ubm-8"))) is not None


def test_les_fiches_ne_s_indexent_qu_une_fois_par_finalisation(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9")
    index: list[int] = []
    vrai = ItemRepoJson.index_et_alias
    monkeypatch.setattr(ItemRepoJson, "index_et_alias", lambda s: index.append(1) or vrai(s))
    assert not finaliser().refused and len(index) == 1


def test_les_mentions_et_les_cartes_ne_se_parcourent_qu_une_fois_par_requete(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    cartes = [lire(carte(depot, f"ubm-{n}")) for n in (7, 8, 9)]
    parcours: list[str] = []
    vraies, vraies_cartes = DepotJson.mentions, DepotJson.cartes_par_episode
    monkeypatch.setattr(DepotJson, "mentions", lambda s, src: parcours.append("m") or vraies(s, src))
    monkeypatch.setattr(DepotJson, "cartes_par_episode", lambda s, src: parcours.append("c") or vraies_cartes(s, src))
    monkeypatch.setattr(rr, "_mentions", lambda src: parcours.append("p") or rr.memo_requete(
        ("mentions", src), lambda: rr.depot().mentions(src)))
    with rr.une_requete():
        for c in cartes:
            rr.proposer(SOURCE, c)
        review_rattachement.rattachements_de(SOURCE, GUID, "ubm-7")
    # `p` compte les appels de la lecture mémorisée (peu chère) : 3 depuis R3 (« ISBN-MULTI A », revue de la PR 4b),
    # `preparer_ecarts` y lit les mentions pour les copies déjà rattachées ; `m` et `c`, les vrais parcours, restent à 1.
    assert parcours.count("c") == 1 and parcours.count("m") == 1 and parcours.count("p") <= 3


def test_la_finalisation_a_blanc_n_indexe_qu_une_fois_mentions_et_cartes(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002", titre="Autre", createur=None)
    commiter(depot)
    p = carte(depot, "ubm-1", titre="Mr Nobody", rattachement={"oeuvre": "aaaa0001"})
    carte(depot, "ubm-2", titre="Autre 2", createur=None, rattachement={"oeuvre": "aaaa0002"})
    appels: Counter[str] = Counter()
    vrai = depot_oeuvres._indexer
    monkeypatch.setattr(depot_oeuvres, "_indexer", lambda d, quoi, f: appels.update([quoi]) or vrai(d, quoi, f))
    with rr.une_requete():
        render_rattachement(lire(p), SOURCE)
        review_rattachement.rattachements_de(SOURCE, GUID, "ubm-1")
    assert appels["mention"] == 1 and appels["carte"] == 1


def test_la_finalisation_ne_teste_qu_une_fois_la_mention_d_une_carte(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9")
    appels: list[str] = []
    vrai = MentionRepoJson.exists
    monkeypatch.setattr(MentionRepoJson, "exists", lambda s, i: appels.append(i) or vrai(s, i))
    assert not finaliser().refused and appels.count("ubm-9") == 1


def test_un_registre_incalculable_ne_se_recalcule_pas_pour_chaque_carte(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p_1, p_2 = carte(depot, "ubm-1"), carte(depot, "ubm-2")
    appels: list[int] = []

    def deriver(*_a, **_kw):
        appels.append(1)
        raise ClonePartiel("clone superficiel")

    monkeypatch.setattr(registre_oeuvres, "deriver", deriver)
    with rr.une_requete():
        for p in (p_1, p_2):
            assert "Rattachement indisponible : clone superficiel" in render_rattachement(lire(p), SOURCE)
    assert len(appels) == 1


def test_un_index_illisible_ne_se_relit_pas_pour_chaque_carte(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p_1, p_2 = carte(depot, "ubm-1"), carte(depot, "ubm-2")
    (depot / "recos" / SOURCE / "99.json").write_text("{pas du json", encoding="utf-8")
    parcours: list[str] = []
    vrai = depot_oeuvres._indexer
    monkeypatch.setattr(depot_oeuvres, "_indexer", lambda d, quoi, f: parcours.append(quoi) or vrai(d, quoi, f))
    with rr.une_requete():
        for p in (p_1, p_2):
            assert "Rattachement indisponible" in render_rattachement(lire(p), SOURCE)
    assert parcours.count("carte") == 1


# ===== les fiches et les cartes illisibles ============================================

def test_une_carte_illisible_ailleurs_ne_fait_pas_echouer_l_enregistrement(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8")
    (depot / "recos" / SOURCE / "99.json").write_text("{pas du json", encoding="utf-8")
    assert rattachements_de(SOURCE, GUID, "ubm-8") == {}


def test_une_fiche_illisible_dans_une_reprise_ne_fait_pas_tomber_la_page(depot):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mr Nobody")
    ecrire(p, rr.noter_reprise(lire(p), "aaaa0001", {"title": "Mr Nobody"}))
    p_f.write_text("{pas du json", encoding="utf-8")
    assert render_rattachement(lire(p), SOURCE).startswith('<p class="rattachement erreur"')


def test_les_fiches_illisibles_ne_se_comptent_qu_une_fois_par_requete(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p_1 = carte(depot, "ubm-1")
    p_2 = carte(depot, "ubm-2", guid="g-autre")
    dossier = depot / "items" / SOURCE
    render_rattachement(lire(p_1), SOURCE)  # l'état du registre est calculé, et gardé
    parcours: list[int] = []
    vrai = pathlib.Path.glob
    monkeypatch.setattr(pathlib.Path, "glob", lambda s, motif, *a, **kw: (
        parcours.append(1) if s == dossier else None) or vrai(s, motif, *a, **kw))
    with rr.une_requete():
        render_rattachement(lire(p_1), SOURCE)
        render_rattachement(lire(p_2), SOURCE)
    assert parcours == []


def test_une_fiche_mal_nommee_n_est_pas_illisible(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_f.write_text(p_f.read_text(encoding="utf-8").replace("aaaa0001", "aaaa0002"), encoding="utf-8")
    p = carte(depot, "ubm-9", titre="Autre", createur=None)
    assert not any("illisible" in e for e in finaliser().errors)
    assert "illisible" not in render_rattachement(lire(p), SOURCE)


def test_une_fiche_illisible_se_compte(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    (depot / "items" / SOURCE / "aaaa0002.json").write_text("{pas du json", encoding="utf-8")
    p = carte(depot, "ubm-9")
    assert any("1 fiche(s) d'œuvre illisible(s)" in e for e in finaliser().errors)
    assert "illisible" in render_rattachement(lire(p), SOURCE)


# ===== la tête Git et ce que le module expose =========================================

def test_la_tete_se_lit_comme_la_telemetrie(tmp_path, monkeypatch):
    monkeypatch.setattr(telemetry.context, "lire_tete", lambda git: f"lu dans {git.name}")
    (tmp_path / ".git").mkdir()  # sans `.git`, la tête est vide (la V2, `test_registre_chaine.py`)
    assert rattachement_etat._tete(tmp_path) == "lu dans .git"


def _worktree(tmp_path, monkeypatch, tete: str, *, relatif: bool = False) -> tuple[pathlib.Path, pathlib.Path]:
    """B8 (ménage M1 de PR-MC-outils-2) : un worktree tel que git le range, `.git` étant un
    fichier `gitdir: …` ; git ne doit pas être lancé."""
    commun = tmp_path / "principal" / ".git"
    dossier = commun / "worktrees" / "wt"
    dossier.mkdir(parents=True)
    (dossier / "HEAD").write_text(tete + "\n", encoding="utf-8")
    (dossier / "commondir").write_text("../..\n", encoding="utf-8")
    racine = tmp_path / "wt"
    racine.mkdir()
    lien = "../principal/.git/worktrees/wt" if relatif else str(dossier)
    (racine / ".git").write_text(f"gitdir: {lien}\n", encoding="utf-8")
    monkeypatch.setattr(registre_oeuvres, "_git", lambda *_a, **_k: pytest.fail("git lancé"))
    return racine, commun


def test_la_tete_d_un_worktree_detache_se_lit_sans_git(tmp_path, monkeypatch):
    racine, _commun = _worktree(tmp_path, monkeypatch, "a" * 40)
    assert rattachement_etat._tete(racine) == "a" * 40


def test_la_branche_d_un_worktree_se_lit_dans_le_dossier_commun(tmp_path, monkeypatch):
    racine, commun = _worktree(tmp_path, monkeypatch, "ref: refs/heads/b")
    (commun / "refs" / "heads").mkdir(parents=True)
    (commun / "refs" / "heads" / "b").write_text("b" * 40 + "\n", encoding="utf-8")
    assert rattachement_etat._tete(racine) == "b" * 40


def test_la_branche_d_un_worktree_se_lit_dans_packed_refs(tmp_path, monkeypatch):
    racine, commun = _worktree(tmp_path, monkeypatch, "ref: refs/heads/b", relatif=True)
    (commun / "packed-refs").write_text(f"# pack-refs\n{'c' * 40} refs/heads/a\n{'d' * 40} refs/heads/b\n",
                                        encoding="utf-8")
    assert rattachement_etat._tete(racine) == "d" * 40


@pytest.mark.parametrize("cas", ["sans packed-refs", "absente de packed-refs", "pas un lien gitdir",
                                 "packed-refs hors UTF-8"])
def test_un_worktree_illisible_se_lit_par_git(tmp_path, monkeypatch, cas):
    racine, commun = _worktree(tmp_path, monkeypatch, "ref: refs/heads/absente")
    if cas == "absente de packed-refs":
        (commun / "packed-refs").write_text(f"{'c' * 40} refs/heads/a\n", encoding="utf-8")
    elif cas == "packed-refs hors UTF-8":  # revue de M1 : un nom de branche écrit dans une autre langue
        (commun / "packed-refs").write_bytes(b"c" * 40 + b" refs/heads/\xe9cart\n")
    elif cas == "pas un lien gitdir":
        (racine / ".git").write_text("autre chose\n", encoding="utf-8")
    monkeypatch.setattr(registre_oeuvres, "_git", lambda *_a, **_k: b"e" * 40 + b"\n")
    assert rattachement_etat._tete(racine) == "e" * 40


def test_le_module_ne_reexporte_que_ce_qu_il_utilise():
    assert not any(hasattr(rr, n) for n in ("_tete", "_signature", "_ETAT", "_DERIVE", "_REQUETE"))
