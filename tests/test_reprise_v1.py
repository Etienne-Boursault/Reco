"""IMP-T18 et la part EM-5, EM-6 d'IMP-T19 : le clone de la V1 à la finalisation (plan PR-IMPORT, partie C, tranche C1a,
25/11/2026 ; PRIMP-D11, PRIMP-D12).

Le clone de la V1 est un dossier `src/content` de fixture, désigné par `RECO_V1_CONTENU` ; le registre fichier de la V2
est écrit à la main (F6) et le journal lu tel que `consolider` l'écrit. L'identifiant que la V2 émettrait sans le clone
est calculé une fois pour poser la scène (la fiche du clone qui le prend), jamais comme attendu.
"""
# ruff: noqa: F811 (les fixtures `depot` et `fichier` viennent d'autres fichiers de tests)
from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest

import common
import rattachement_etat
import rattachement_relecture as rr
import registre_chaine
import reprise_v1
from domain import registre_fichier as rf
from domain.services.identity import canonical_key, generate_item_id
from review_rattachement import render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    SOURCE,
    carte,
    depot,
    ecrire,
    fiche,
    finaliser,
    lire,
)
from test_registre_chaine import (  # noqa: F401
    Coupure,
    _fiches,
    _journal,
    _mentions,
    _registre,
    _v,
    fichier,
)
from test_review_rattachement import flash, poster

#: L'identifiant que la V2 émettrait pour « alpha » de « beta » si rien d'autre ne le prenait.
NATUREL = generate_item_id(canonical_key("alpha", "beta"), frozenset())
I = "v1aa0001"


@pytest.fixture(autouse=True)
def _tour_neuf(monkeypatch):
    """Chaque test est un tour neuf de la chaîne : l'absence de la variable n'a pas encore été dite."""
    monkeypatch.setattr(reprise_v1, "_absence_dite", False)
    monkeypatch.setattr(reprise_v1, "_dits", set())
    monkeypatch.delenv(reprise_v1.VARIABLE, raising=False)


@pytest.fixture
def clone(fichier, tmp_path, monkeypatch) -> Path:
    """Le `src/content` du clone de la V1, vide de fiches, désigné par la variable."""
    contenu = tmp_path / "v1" / "src" / "content"
    (contenu / "items" / SOURCE).mkdir(parents=True)
    monkeypatch.setenv(reprise_v1.VARIABLE, str(contenu))
    return contenu


def _fiche_v1(contenu: Path, iid: str, titre: str = "alpha", createur: str = "beta") -> None:
    ecrire(contenu / "items" / SOURCE / f"{iid}.json", {"id": iid, "schemaVersion": 1, "title": titre,
                                                         "creator": createur, "types": ["film"]})


def _sans_dossier(contenu: Path) -> None:
    """La V1 connaît la source (`sources/<source>.json`) mais le clone n'a pas son dossier de fiches : illisible
    (MENAGE-D2 ; sans `sources/<source>.json`, la V1 n'a jamais eu la source et l'ensemble est vide)."""
    for p in (contenu / "items" / SOURCE).iterdir():
        p.unlink()
    (contenu / "items" / SOURCE).rmdir()
    (contenu / "sources").mkdir(exist_ok=True)
    ecrire(contenu / "sources" / f"{SOURCE}.json", {"id": SOURCE})


def _pris(doc: object) -> None:
    chemin = common.OUTPUT_DIR / "reconciliation" / "pris-par-la-v1.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(doc if isinstance(doc, str) else json.dumps(doc), encoding="utf-8")


def _choix(contenu: Path, rid: str, iid: str = I) -> Path:
    return carte(contenu, rid, titre="alpha", createur="beta", rattachement={"oeuvre": f"v1:{iid}"})


def _photo(racine: Path) -> dict[str, tuple[bytes, int]]:
    return {str(p.relative_to(racine)): (p.read_bytes(), p.stat().st_mtime_ns) for p in sorted(racine.rglob("*")) if p.is_file()}


# ===== IMP-T18 : `pris_ailleurs` ========================================================

def test_t18_l_identifiant_d_une_fiche_du_clone_de_la_v1_n_est_jamais_emis(fichier, clone):
    _fiche_v1(clone, NATUREL)
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert not plan.refused, plan.errors
    [neuve] = plan.items_created
    assert neuve != NATUREL and _journal() == [{"type": "emettre", "id": neuve, "cles": [["alpha", "beta"]]}]


def test_t18_l_identifiant_de_pris_par_la_v1_n_est_jamais_emis(fichier, clone):
    _pris({"v": 1, "source": SOURCE, "ids": [NATUREL]})
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_created and NATUREL not in plan.items_created


def test_t18_sans_la_variable_la_chaine_emet_comme_avant_et_le_dit_une_fois_par_tour(fichier, caplog):
    caplog.set_level(logging.WARNING)
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert not plan.refused and plan.items_created == [NATUREL]
    carte(fichier, "ubm-2", titre="gamma", createur="beta", guid="g-autre")
    assert not finaliser().refused  # un second épisode du même tour : rien de plus n'est dit
    dits = [r.getMessage() for r in caplog.records if reprise_v1.VARIABLE in r.getMessage()]
    assert len(dits) == 1 and "absente" in dits[0]


@pytest.mark.parametrize(("casser", "nomme"), [
    pytest.param(_sans_dossier, "RECO_V1_CONTENU", id="clone-sans-dossier"),
    pytest.param(lambda _c: _pris('{"v": 1, "sour'), "pris-par-la-v1.json", id="pris-coupe"),
    pytest.param(lambda _c: _pris({"v": 1, "source": "autre", "ids": []}), "pris-par-la-v1.json", id="pris-autre-source"),
    pytest.param(lambda _c: _pris({"v": 1, "source": SOURCE, "ids": ["A B"]}), "pris-par-la-v1.json", id="pris-hors-forme"),
])
def test_t18_un_clone_ou_un_pris_illisible_arrete_l_emission_sans_rien_ecrire_puis_repare_passe(fichier, clone, casser, nomme):
    casser(clone)
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert plan.refused and plan.errors[0].startswith("registre des identifiants incalculable"), plan.errors
    assert nomme in plan.errors[0] and "corriger, puis relancer la finalisation" in plan.errors[0]
    assert _fiches(fichier) == [] and _journal() == [] and _mentions(fichier) == []
    (clone / "items" / SOURCE).mkdir(parents=True, exist_ok=True)  # F8 : le remède promis, joué
    _pris({"v": 1, "source": SOURCE, "ids": []})
    assert not finaliser().refused


def test_t18_le_clone_de_la_v1_est_lu_jamais_ecrit_et_une_fiche_hors_format_est_comptee(fichier, clone, caplog):
    caplog.set_level(logging.WARNING)
    _fiche_v1(clone, I)
    ecrire(clone / "items" / SOURCE / "Pas Un Id.json", {"title": "x"})
    avant = _photo(clone.parent.parent)
    _choix(fichier, "ubm-1")
    carte(fichier, "ubm-2", titre="gamma", createur="beta")
    assert not finaliser().refused
    assert _photo(clone.parent.parent) == avant
    assert any("1 fichier(s) hors format" in r.getMessage() for r in caplog.records)


# ===== IMP-T19, EM-5 et EM-6 : le choix `v1:<id>` à la finalisation =====================

def test_em5_le_choix_v1_pose_a_la_relecture_fait_naitre_la_fiche_sous_son_identifiant_a_la_finalisation(fichier, clone):
    _fiche_v1(clone, I)
    chemin = _choix(fichier, "ubm-1")
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_created == [I] and _fiches(fichier) == [I]
    assert _journal() == [{"type": "emettre", "id": I, "cles": [["alpha", "beta"]]}]
    mention = json.loads((fichier / "mentions" / SOURCE / "ubm-1.json").read_text(encoding="utf-8"))
    assert mention["itemId"] == I and rr.CHAMP not in lire(chemin)


@pytest.mark.parametrize("sans_variable", [False, True], ids=["retiree-du-clone", "variable-absente"])
def test_em6_une_fiche_qui_n_est_plus_au_clone_refuse_l_episode_sans_rien_ecrire_puis_un_autre_choix_passe(
        fichier, clone, monkeypatch, sans_variable):
    if sans_variable:
        _fiche_v1(clone, I)
        monkeypatch.delenv(reprise_v1.VARIABLE)
    chemin = _choix(fichier, "ubm-1")
    plan = finaliser()
    assert plan.refused and plan.errors[0].startswith("ubm-1 : "), plan.errors
    assert f"{I}, n'est pas (ou plus) une fiche du clone de la V1" in plan.errors[0]
    assert "refaire le choix à la relecture" in plan.errors[0]
    assert _fiches(fichier) == [] and _journal() == [] and _mentions(fichier) == []
    ecrire(chemin, rr.poser_choix(SOURCE, lire(chemin), rr.NOUVELLE))  # F8 : le choix refait à la relecture
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_created and I not in plan.items_created


@pytest.mark.parametrize("entree", [
    pytest.param({"etat": "supprime", "cles": [["alpha", "beta"]]}, id="supprimee"),
    pytest.param(_v(("gamma", "")), id="vivante-d-une-autre-cle"),
])
def test_em6_un_identifiant_deja_au_registre_de_la_v2_autrement_est_refuse_sans_rien_ecrire(fichier, clone, entree):
    _fiche_v1(clone, I)
    _registre(fichier, {I: entree})
    if entree["etat"] == "vivant":
        fiche(fichier, I, titre="gamma", createur=None)
    avant = _fiches(fichier)
    _choix(fichier, "ubm-1")
    plan = finaliser()
    assert plan.refused and f"{I}, est déjà au registre de la V2 ({entree['etat']})" in plan.errors[0], plan.errors
    assert "refaire le choix à la relecture" in plan.errors[0]
    assert _fiches(fichier) == avant and _journal() == [] and _mentions(fichier) == []


def test_em6_une_fiche_v1_deja_ecrite_par_une_finalisation_coupee_est_rattachee_comme_existante(fichier, clone, monkeypatch):
    _fiche_v1(clone, I)
    vrai = rf.consolider
    monkeypatch.setattr(rf, "consolider", lambda *_a, **_k: (_ for _ in ()).throw(Coupure()))
    _choix(fichier, "ubm-1")
    with pytest.raises(Coupure):
        finaliser()
    assert _fiches(fichier) == [I] and _journal() == []
    monkeypatch.setattr(rf, "consolider", vrai)
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_reused == [I] and plan.items_created == []
    assert _journal() == [{"type": "emettre", "id": I, "cles": [["alpha", "beta"]]}]


def test_un_choix_v1_sans_registre_en_memoire_est_refuse(clone):
    _fiche_v1(clone, I)
    resoudre, _reused = registre_chaine.resolveur_finalisation({}, SOURCE, lambda _m: None)
    with pytest.raises(ValueError, match="exige le registre des identifiants"):
        resoudre(canonical_key("alpha", "beta"), "beta", (), choix=f"v1:{I}")


# ===== IMP-T19, tranche C1b-1 : le choix `v1:<id>` posé à la relecture ==================

def test_t19_poser_choix_admet_une_fiche_du_clone_sans_ecrire_de_fiche_puis_la_finalisation_l_ecrit(fichier, clone):
    _fiche_v1(clone, I)
    chemin = carte(fichier, "ubm-1", titre="alpha", createur="beta")
    reco = rr.poser_choix(SOURCE, lire(chemin), f"v1:{I}")
    assert reco[rr.CHAMP]["oeuvre"] == f"v1:{I}" and _fiches(fichier) == [] and _journal() == []
    ecrire(chemin, reco)
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_created == [I] and _journal() == [{"type": "emettre", "id": I, "cles": [["alpha", "beta"]]}]


@pytest.mark.parametrize(("scene", "nomme"), [
    # F8 (C1b-2) : jamais vue au clone, la fiche n'en « est pas » ; le message ne dit plus seulement « plus ».
    pytest.param("absente-du-clone", f"{I}, n'est pas (ou plus) une fiche du clone de la V1", id="absente-du-clone"),
    pytest.param("supprimee-en-v2", f"{I}, est déjà au registre de la V2 (supprime)", id="supprimee-en-v2"),
    pytest.param("clone-illisible", "le clone de la V1 (RECO_V1_CONTENU) est illisible", id="clone-illisible"),
])
def test_t19_poser_choix_refuse_nommement_un_choix_v1_que_la_finalisation_refuserait(fichier, clone, scene, nomme):
    if scene != "absente-du-clone":
        _fiche_v1(clone, I)
    if scene == "supprimee-en-v2":
        _registre(fichier, {I: {"etat": "supprime", "cles": [["alpha", "beta"]]}})
    if scene == "clone-illisible":
        _sans_dossier(clone)
    chemin = carte(fichier, "ubm-1", titre="alpha", createur="beta")
    with pytest.raises(ValueError, match=r"refaire le choix") as refus:
        rr.poser_choix(SOURCE, lire(chemin), f"v1:{I}")
    assert nomme in str(refus.value)
    assert rr.CHAMP not in lire(chemin) and _fiches(fichier) == [] and _journal() == []
    if scene == "clone-illisible":  # F8 : le remède promis (« corriger, puis refaire le choix »), joué
        (clone / "items" / SOURCE).mkdir()
        _fiche_v1(clone, I)
        assert rr.poser_choix(SOURCE, lire(chemin), f"v1:{I}")[rr.CHAMP]["oeuvre"] == f"v1:{I}"


def test_t19_le_choix_v1_emporte_la_carte_de_meme_cle_sans_choix_un_seul_emettre(fichier, clone):
    _fiche_v1(clone, I)
    carte(fichier, "ubm-1", titre="alpha", createur="beta")  # avant la carte choisie dans l'ordre des fichiers
    _choix(fichier, "ubm-2")
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_created == [I] and _fiches(fichier) == [I]
    assert _journal() == [{"type": "emettre", "id": I, "cles": [["alpha", "beta"]]}]
    for rid in ("ubm-1", "ubm-2"):
        assert json.loads((fichier / "mentions" / SOURCE / f"{rid}.json").read_text(encoding="utf-8"))["itemId"] == I


def test_t19_la_signature_du_cache_de_la_relecture_change_avec_le_clone_de_la_v1(fichier, clone, monkeypatch, tmp_path):
    signature = rattachement_etat._signature
    vues = [signature(SOURCE)]
    _fiche_v1(clone, I)  # une fiche de plus au clone
    vues.append(signature(SOURCE))
    tete = clone.parent.parent / ".git" / "HEAD"
    tete.parent.mkdir()
    for commit in ("a" * 40, "b" * 40):  # un autre commit du clone (une fiche modifiée par `git pull`)
        tete.write_text(commit + "\n", encoding="utf-8")
        vues.append(signature(SOURCE))
    autre = tmp_path / "autre" / "src" / "content"
    (autre / "items" / SOURCE).mkdir(parents=True)
    monkeypatch.setenv(reprise_v1.VARIABLE, str(autre))  # un autre clone
    vues.append(signature(SOURCE))
    _pris({"v": 1, "source": SOURCE, "ids": [I]})
    vues.append(signature(SOURCE))
    monkeypatch.delenv(reprise_v1.VARIABLE)  # plus de clone
    vues.append(signature(SOURCE))
    assert len(set(vues)) == len(vues), vues


# ===== IMP-T19, tranche C1b-2 : la fiche du clone, candidate de la relecture ==================

def _candidates_v1(rid: str) -> list[tuple[str, str, str | None, int]]:
    p = rr.proposer(SOURCE, lire(carte(common.CONTENT_DIR, rid, titre="alpha", createur="beta")))
    return [(f.id, f.titre, f.createur, f.episodes) for f in p.candidats if f.id.startswith(reprise_v1.PREFIXE)]


def test_t19_la_relecture_propose_la_fiche_du_clone_de_meme_cle_absente_du_registre_de_la_v2(fichier, clone, caplog):
    _fiche_v1(clone, I)
    _fiche_v1(clone, "v1aa0002")  # de même clé, mais déjà au registre de la V2 : pas proposée
    _fiche_v1(clone, "v1aa0003", titre="gamma")  # d'une autre clé
    ecrire(clone / "items" / SOURCE / "v1aa0004.json", {"id": "v1aa0004", "title": ["alpha"], "creator": "beta"})
    (clone / "items" / SOURCE / "v1aa0005.json").write_text("{pas du json", encoding="utf-8")  # IMP-V7 : hors format
    _registre(fichier, {"v1aa0002": {"etat": "supprime", "cles": [["alpha", "beta"]]}})
    with caplog.at_level(logging.WARNING):
        assert _candidates_v1("ubm-1") == [(f"v1:{I}", "alpha", "beta", 0)]
    assert "2 fiche(s) hors format ignorée(s)" in caplog.text
    _fiche_v1(clone, "v1aa0006", createur="BETA")  # une fiche de plus au clone : la requête suivante la voit
    assert [c[0] for c in _candidates_v1("ubm-2")] == [f"v1:{I}", "v1:v1aa0006"]


def test_t19_le_clone_illisible_se_dit_a_la_relecture_et_le_remede_promis_se_joue(fichier, clone):
    _sans_dossier(clone)
    chemin = carte(fichier, "ubm-1", titre="alpha", createur="beta")
    bloc = render_rattachement(lire(chemin), SOURCE)
    # La finalisation à blanc le voit la première (C1a), et la relecture le dit au lieu de proposer.
    assert "Rattachement indisponible : " in bloc and "le clone de la V1 (RECO_V1_CONTENU) est illisible" in bloc
    assert "corriger, puis relancer la finalisation" in bloc and 'name="choix"' not in bloc
    (clone / "items" / SOURCE).mkdir()  # F8 : le remède (corriger), joué à la requête suivante
    _fiche_v1(clone, I)
    assert f'value="v1:{I}"' in render_rattachement(lire(chemin), SOURCE)


def test_t19_la_page_montre_la_fiche_de_la_v1_echappee_et_le_formulaire_envoie_son_choix(fichier, clone):
    hostile = '<img src=x onerror="alert(1)">'
    _fiche_v1(clone, I, titre=hostile, createur="<b>beta</b>")
    chemin = carte(fichier, "ubm-1", titre=hostile, createur="<b>beta</b>")
    bloc = render_rattachement(lire(chemin), SOURCE)
    assert (f'value="v1:{I}"> « &lt;img src=x onerror=&quot;alert(1)&quot;&gt; », &lt;b&gt;beta&lt;/b&gt; '
            f"— fiche de la V1, {I}, pas encore dans la V2") in bloc
    assert "<img" not in bloc and "<b>" not in bloc
    assert "Rattachement enregistré" in flash(poster(id="ubm-1", choix=f"v1:{I}", retenue=rr.NOUVELLE))
    assert lire(chemin)[rr.CHAMP]["oeuvre"] == f"v1:{I}"
    bloc = render_rattachement(lire(chemin), SOURCE)
    assert f'value="v1:{I}" checked>' in bloc and bloc.count(" checked>") == 1
    assert ("Rattachée à « &lt;img src=x onerror=&quot;alert(1)&quot;&gt; », &lt;b&gt;beta&lt;/b&gt; — fiche de la V1, "
            f"{I}, pas encore dans la V2, comme tu l’as choisi ; la finalisation la créera dans la V2 sous "
            "son identifiant") in bloc
    assert "<img" not in bloc and "<b>" not in bloc


# ===== Corrections du tour 1, lot 2 : M-1, F-5, F-9, F-6, F-8 ====================================

V = "vvvv0001"
J = "v1aa0002"


def _fiche_vivante_de_la_v2(contenu: Path) -> None:
    """Une fiche vivante de la V2, de la clé de la carte « alpha » de « beta », que la fiche `I` du clone porte aussi."""
    fiche(contenu, V, titre="alpha", createur="beta")
    _registre(contenu, {V: _v(("alpha", "beta"))})


def test_m1_la_relecture_ne_propose_pas_une_fiche_du_clone_dont_la_cle_est_celle_d_une_fiche_vivante_de_la_v2(fichier, clone):
    _fiche_v1(clone, I)
    _fiche_v1(clone, J, titre="gamma")
    _fiche_vivante_de_la_v2(fichier)
    assert _candidates_v1("ubm-1") == []  # `I` porterait la clé de V : la finalisation la refuserait (PRIMP-D27)
    p = rr.proposer(SOURCE, lire(carte(fichier, "ubm-1", titre="alpha", createur="beta")))
    assert p.fiche.id == V and f"v1:{I}" not in render_rattachement(lire(carte(fichier, "ubm-1", titre="alpha", createur="beta")), SOURCE)


def test_m1_le_choix_d_une_fiche_du_clone_dont_la_cle_est_prise_est_refuse_a_la_relecture_et_a_la_finalisation(fichier, clone):
    _fiche_v1(clone, I)
    _fiche_vivante_de_la_v2(fichier)
    chemin = carte(fichier, "ubm-1", titre="alpha", createur="beta")
    refus = f"est déjà celle de {V}, vivante au registre de la V2 : choisir {V}, qui porte déjà cette clé"
    with pytest.raises(ValueError, match="refaire le choix") as exc:
        rr.poser_choix(SOURCE, lire(chemin), f"v1:{I}")
    assert refus in str(exc.value) and rr.CHAMP not in lire(chemin)
    _choix(fichier, "ubm-1")  # un choix déjà posé : la finalisation le refuse par la même règle, sans rien écrire
    plan = finaliser()
    assert plan.refused and refus in plan.errors[0], plan.errors
    assert _fiches(fichier) == [V] and _journal() == [] and _mentions(fichier) == []
    ecrire(chemin, rr.poser_choix(SOURCE, lire(chemin), V))  # F8 : le remède promis, joué
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_reused == [V] and plan.items_created == []


def test_n1_un_alias_du_clone_pris_par_la_v2_n_empeche_ni_la_proposition_ni_le_choix_que_la_finalisation_accepte(fichier, clone):
    ecrire(clone / "items" / SOURCE / f"{I}.json", {"id": I, "title": "alpha", "creator": "beta", "aliases": ["gamma"]})
    fiche(fichier, V, titre="gamma", createur="beta")  # une fiche vivante de la V2 titrée comme l'alias de la fiche du clone
    _registre(fichier, {V: _v(("gamma", "beta"))})
    assert _candidates_v1("ubm-1") == [(f"v1:{I}", "alpha", "beta", 0)]  # la finalisation n'émettra que la clé de la carte
    chemin = carte(fichier, "ubm-1", titre="alpha", createur="beta")
    ecrire(chemin, rr.poser_choix(SOURCE, lire(chemin), f"v1:{I}"))
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert _fiches(fichier) == sorted([I, V])


def test_f5_un_choix_v1_exige_une_cle_commune_avec_la_carte(fichier, clone):
    _fiche_v1(clone, I)
    _fiche_v1(clone, J, titre="gamma")  # une autre œuvre de la V1
    chemin = carte(fichier, "ubm-1", titre="alpha", createur="beta")
    nomme = f"{J}, n'a aucune clé commune avec la carte : choisir une fiche de la V1 qui porte sa clé"
    with pytest.raises(ValueError, match="refaire le choix") as exc:
        rr.poser_choix(SOURCE, lire(chemin), f"v1:{J}")
    assert nomme in str(exc.value)
    _choix(fichier, "ubm-1", J)
    plan = finaliser()
    assert plan.refused and nomme in plan.errors[0], plan.errors
    assert _fiches(fichier) == [] and _journal() == []
    ecrire(chemin, rr.poser_choix(SOURCE, lire(chemin), f"v1:{I}"))  # F8 : le remède, joué
    assert not finaliser().refused and _fiches(fichier) == [I]


@pytest.mark.parametrize("corps", ["{pas du json", '["alpha"]', '{"title": ["alpha"], "creator": "beta"}',
                                   '{"title": "alpha", "creator": 3}'])
def test_n5_une_fiche_du_clone_illisible_ou_hors_forme_est_dite_illisible_et_non_sans_cle_commune(fichier, clone, corps):
    (clone / "items" / SOURCE / f"{I}.json").write_text(corps, encoding="utf-8")
    chemin = carte(fichier, "ubm-1", titre="alpha", createur="beta")
    with pytest.raises(ValueError, match="refaire le choix") as exc:
        rr.poser_choix(SOURCE, lire(chemin), f"v1:{I}")
    assert f"la fiche v1:{I} du clone de la V1 est illisible" in str(exc.value) and "aucune clé commune" not in str(exc.value)


def test_f9_une_fiche_ecrite_par_une_finalisation_coupee_est_rattachee_meme_si_la_v1_l_a_retiree_du_clone(
        fichier, clone, monkeypatch):
    _fiche_v1(clone, I)
    vrai = rf.consolider
    monkeypatch.setattr(rf, "consolider", lambda *_a, **_k: (_ for _ in ()).throw(Coupure()))
    _choix(fichier, "ubm-1")
    with pytest.raises(Coupure):
        finaliser()
    monkeypatch.setattr(rf, "consolider", vrai)
    (clone / "items" / SOURCE / f"{I}.json").unlink()  # la V1 retire `i` entre-temps
    plan = finaliser()
    assert not plan.refused, plan.errors  # sans F-9 : « n'est plus une fiche du clone », puis PRIMP-D27 en « Nouvelle œuvre »
    assert plan.items_reused == [I] and plan.items_created == []


def test_f6_apres_une_finalisation_coupee_l_en_tete_nomme_la_fiche_qui_existe(fichier, clone, monkeypatch):
    _fiche_v1(clone, I)
    monkeypatch.setattr(rf, "consolider", lambda *_a, **_k: (_ for _ in ()).throw(Coupure()))
    chemin = _choix(fichier, "ubm-1")
    with pytest.raises(Coupure):
        finaliser()
    bloc = render_rattachement(lire(chemin), SOURCE)
    assert f"Rattachée à « alpha », beta — {I}, 0 épisode publié, comme tu l’as choisi" in bloc
    assert "la finalisation la créera" not in bloc and "absorbé" not in bloc


def test_f8_la_signature_du_cache_suit_le_commit_d_un_clone_en_worktree(fichier, clone):
    racine = clone.parent.parent
    (racine / "gd").mkdir()
    (racine / ".git").write_text("gitdir: gd\n", encoding="utf-8")  # un worktree : `.git` est un fichier
    vues = []
    for commit in ("a" * 40, "b" * 40):
        (racine / "gd" / "HEAD").write_text(commit + "\n", encoding="utf-8")
        vues.append(rattachement_etat._signature(SOURCE))
    assert vues[0] != vues[1]
