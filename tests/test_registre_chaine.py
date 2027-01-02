"""IMP-T15 (EM-0 à EM-4) et la lecture du registre fichier par la finalisation et la relecture : plan PR-IMPORT § 4.2,
tranche B2a (24/11/2026).

La table des appelants (LE-1 à LE-6) est au journal du plan, « ## B2a ». Le registre est écrit à la main (F6), le journal
lu tel que `consolider` l'écrit. Un arrêt est simulé par une exception levée au point voulu (`Coupure`), puis la
finalisation est relancée : un `emettre` par fiche, aucun identifiant redonné, rien noté à blanc.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

import json
from pathlib import Path

import pytest

import common
import publier_episode as pe
import rattachement_etat
import rattachement_relecture as rr
import registre_chaine
from domain import journal_identifiants
from domain import registre_fichier as rf
from repository.item_repo import ItemRepoJson
from review_rattachement import render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    SOURCE,
    carte,
    commiter,
    depot,
    fiche,
    finaliser,
    lire,
)


class Coupure(Exception):
    """L'arrêt simulé (une coupure du poste) au point voulu de la finalisation."""


def _v(*cles: tuple[str, str]) -> dict:
    return {"etat": "vivant", "cles": [list(c) for c in cles]}


@pytest.fixture
def fichier(depot, tmp_path, monkeypatch):
    """Le dépôt de la relecture, avec un registre fichier vide (`jusqua: 0`) et le journal sous une sortie temporaire."""
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    _registre(depot, {})
    commiter(depot)
    return depot


def _registre(content: Path, ids: dict) -> None:
    doc = {"schemaVersion": 1, "source": SOURCE, "ids": ids, "jusqua": 0}
    (content / rf.NOM).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")


def _journal() -> list[dict]:
    chemin = journal_identifiants.chemin_par_defaut()
    if not chemin.exists():
        return []
    return [{k: v for k, v in json.loads(ligne).items() if k != "le"} for ligne in chemin.read_text(encoding="utf-8").splitlines()]


def _fiches(content: Path) -> list[str]:
    return sorted(p.stem for p in (content / "items" / SOURCE).glob("*.json"))


def _mentions(content: Path) -> list[str]:
    return sorted(p.stem for p in (content / "mentions" / SOURCE).glob("*.json"))


# ===== la lecture (LE-1, LE-3) =========================================================

def test_le1_la_finalisation_lit_le_registre_fichier_et_ne_redonne_pas_un_identifiant_supprime(fichier):
    _registre(fichier, {"aaaa0001": {"etat": "supprime", "cles": [["alpha", "beta"]]}})
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert not plan.refused, plan.errors
    [neuve] = plan.items_created
    assert neuve != "aaaa0001" and any("aaaa0001" in s for s in plan.signalements)
    assert _journal() == [{"type": "emettre", "id": neuve, "cles": [["alpha", "beta"]]}]
    registre = json.loads((fichier / rf.NOM).read_text(encoding="utf-8"))
    assert registre["jusqua"] == 1 and registre["ids"][neuve]["etat"] == "vivant"


def test_le3_sans_le_rattachement_la_finalisation_lit_aussi_le_registre_fichier(fichier, monkeypatch):
    monkeypatch.delenv(rr.VARIABLE)
    _registre(fichier, {"aaaa0001": {"etat": "supprime", "cles": [["alpha", "beta"]]}})
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert not plan.refused, plan.errors
    [neuve] = plan.items_created
    assert neuve != "aaaa0001" and any("aaaa0001" in s for s in plan.signalements)
    assert _journal() == [{"type": "emettre", "id": neuve, "cles": [["alpha", "beta"]]}]


def test_le3_sans_le_rattachement_le_registre_fichier_exige_le_verrou(fichier, monkeypatch):
    monkeypatch.delenv(rr.VARIABLE)
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = pe.preparer(SOURCE, "g-neuf", apply=True)
    assert plan.refused and "refusée : ce processus ne tient ni le verrou" in plan.errors[0]
    assert plan.errors[0].startswith("Finalisation avec le registre fichier") and "rattachement" not in plan.errors[0]  # T1-B15
    assert _fiches(fichier) == [] and _journal() == []


def test_t1_b15_le_verrou_exige_par_le_rattachement_seul_le_nomme(depot):
    fiche(depot, "aaaa0001", titre="gamma", createur=None)
    commiter(depot)
    carte(depot, "ubm-1", titre="alpha", createur="beta")
    plan = pe.preparer(SOURCE, "g-neuf", apply=True)
    assert plan.errors[0].startswith("Finalisation avec le rattachement") and "registre fichier" not in plan.errors[0]


def test_t1_b2_le_registre_fichier_sans_la_variable_arrete_avant_tout_calcul_et_toute_ecriture(fichier, monkeypatch):
    monkeypatch.delenv(rr.VARIABLE)
    monkeypatch.delenv("RECO_REGISTRE_IDS")
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert plan.refused and plan.errors[0].startswith("registre des identifiants incalculable")
    assert "ne vaut pas 1" in plan.errors[0] and "les fiches sont écrites" not in plan.errors[0]
    assert _fiches(fichier) == [] and _mentions(fichier) == [] and _journal() == []


def test_un_arret_de_consolider_refuse_l_episode_sans_ecrire_les_mentions(fichier, monkeypatch):
    vrai = rf.consolider
    monkeypatch.setattr(rf, "consolider", lambda *_a, **_k: (_ for _ in ()).throw(rf.Arret("une redirection changée")))
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert plan.refused and "une redirection changée" in plan.errors[0]
    assert "réparer cet arrêt, puis relancer la finalisation, qui les notera" in plan.errors[0]
    assert len(_fiches(fichier)) == 1 and _mentions(fichier) == []
    monkeypatch.setattr(rf, "consolider", vrai)  # l'arrêt réparé : F8, la finalisation suivante tient ce que le message promet
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert [e["type"] for e in _journal()] == ["emettre"] and len(_mentions(fichier)) == 1


# ===== IMP-T15, EM-0 à EM-4 ============================================================

def test_em0_ni_la_relecture_ni_la_simulation_n_appellent_consolider(fichier, monkeypatch):
    appels: list[object] = []
    monkeypatch.setattr(rf, "consolider", lambda *a, **k: appels.append(a))
    reco = lire(carte(fichier, "ubm-1", titre="alpha", createur="beta"))
    avant = (fichier / rf.NOM).read_bytes()
    assert rr.proposer(SOURCE, reco) is not None
    assert not pe.preparer(SOURCE, "g-neuf").refused
    assert appels == [] and _journal() == [] and (fichier / rf.NOM).read_bytes() == avant and _fiches(fichier) == []


def test_em1_un_arret_apres_le_plan_n_ecrit_rien_et_la_relance_emet_une_fois(fichier, monkeypatch):
    vrai = ItemRepoJson.upsert
    monkeypatch.setattr(ItemRepoJson, "upsert", lambda *_a, **_k: (_ for _ in ()).throw(Coupure()))
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    with pytest.raises(Coupure):
        finaliser()
    assert _fiches(fichier) == [] and _journal() == []
    monkeypatch.setattr(ItemRepoJson, "upsert", vrai)
    plan = finaliser()
    assert not plan.refused and [e["id"] for e in _journal()] == plan.items_created


def test_em2_un_arret_entre_deux_fiches_puis_la_relance_rattache_la_fiche_ecrite(fichier, monkeypatch):
    vrai, ecrites = ItemRepoJson.upsert, []

    def une_seule(repo, item):
        if ecrites:
            raise Coupure()
        ecrites.append(item.id)
        return vrai(repo, item)

    monkeypatch.setattr(ItemRepoJson, "upsert", une_seule)
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    carte(fichier, "ubm-2", titre="gamma", createur="beta")
    with pytest.raises(Coupure):
        finaliser()
    assert _fiches(fichier) == ecrites and _journal() == []
    monkeypatch.setattr(ItemRepoJson, "upsert", vrai)
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_reused == ecrites and len(plan.items_created) == 1
    assert sorted(e["id"] for e in _journal()) == _fiches(fichier) == sorted(ecrites + plan.items_created)
    assert {json.loads((fichier / "mentions" / SOURCE / "ubm-1.json").read_text(encoding="utf-8"))["itemId"]} == set(ecrites)


def test_em3_huit_oeuvres_neuves_arretees_avant_consolider_puis_relancees_passent(fichier, monkeypatch):
    vrai = rf.consolider
    monkeypatch.setattr(rf, "consolider", lambda *_a, **_k: (_ for _ in ()).throw(Coupure()))
    for n in range(8):
        carte(fichier, f"ubm-{n}", titre=f"oeuvre {n}", createur="beta")
    with pytest.raises(Coupure):
        finaliser()
    assert len(_fiches(fichier)) == 8 and _journal() == [] and _mentions(fichier) == []
    monkeypatch.setattr(rf, "consolider", vrai)
    plan = finaliser()
    assert not plan.refused, plan.errors
    assert plan.items_created == [] and sorted(plan.items_reused) == _fiches(fichier)
    assert sorted(e["id"] for e in _journal()) == _fiches(fichier) and {e["type"] for e in _journal()} == {"emettre"}
    assert len(_mentions(fichier)) == 8


def test_em4_un_arret_apres_les_lignes_avant_le_registre_se_rattrape_sans_reemettre(fichier, monkeypatch):
    vrai = common.atomic_write_text

    def sans_registre(chemin, *a, **k):
        if Path(chemin).name == rf.NOM:
            raise Coupure()
        return vrai(chemin, *a, **k)

    monkeypatch.setattr(common, "atomic_write_text", sans_registre)
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    with pytest.raises(Coupure):
        finaliser()
    [ligne] = _journal()
    assert json.loads((fichier / rf.NOM).read_text(encoding="utf-8"))["jusqua"] == 0
    monkeypatch.setattr(common, "atomic_write_text", vrai)
    plan = finaliser()
    assert not plan.refused and plan.items_reused == [ligne["id"]]
    assert _journal() == [ligne]
    assert json.loads((fichier / rf.NOM).read_text(encoding="utf-8"))["jusqua"] == 1


# ===== PRIMP-D27 : une clé d'une œuvre vivante ne s'émet pas pour une autre ==============

@pytest.mark.parametrize(("plus", "titre", "types"), [
    pytest.param({}, "alpha", ("livre",), id="meme-cle-sans-type-commun"),
    pytest.param({"rattachement": {"oeuvre": rr.NOUVELLE}}, "alpha", ("film",), id="choix-nouvelle"),
    pytest.param({"aliases": ["Alpha"]}, "gamma", ("livre",), id="alias"),
])
def test_d27_une_fiche_neuve_qui_porte_la_cle_d_une_oeuvre_vivante_est_refusee_avant_d_etre_ecrite(fichier, plus, titre, types):
    _registre(fichier, {"aaaa0001": _v(("alpha", "beta"))})
    fiche(fichier, "aaaa0001", titre="alpha", createur="beta")
    reco = lire(carte(fichier, "ubm-1", titre=titre, createur="beta", types=types, **plus))
    refus = rr.proposer(SOURCE, reco).refus
    assert refus is not None and "aaaa0001" in refus and "rattacher la carte à cette œuvre" in refus
    plan = finaliser()
    assert plan.refused and plan.errors[0].startswith("ubm-1 : ") and "aaaa0001" in plan.errors[0]
    assert _fiches(fichier) == ["aaaa0001"] and _journal() == [] and _mentions(fichier) == []


def test_t1_b3_deux_fiches_neuves_de_meme_cle_sont_refusees_avant_toute_ecriture(fichier):
    carte(fichier, "ubm-1", titre="alpha", createur=None, types=("serie",))
    carte(fichier, "ubm-2", titre="alpha", createur=None, types=("livre",))
    plan = finaliser()
    assert plan.refused and len(plan.errors) == 1 and "(PRIMP-D27)" in plan.errors[0], plan.errors  # la seconde seule, nommée
    assert _fiches(fichier) == [] and _journal() == [] and _mentions(fichier) == []


@pytest.mark.parametrize("panne", [ValueError("ligne hors schéma"), OSError("disque plein")], ids=["valeur", "disque"])
def test_t1_b12_une_panne_de_noter_est_un_refus_nomme_pas_une_trace(fichier, monkeypatch, panne):
    monkeypatch.setattr(rf, "noter", lambda *_a, **_k: (_ for _ in ()).throw(panne))
    carte(fichier, "ubm-1", titre="alpha", createur="beta")
    plan = finaliser()
    assert plan.refused and "registre des identifiants : " in plan.errors[0] and str(panne) in plan.errors[0]
    assert _mentions(fichier) == []


# ===== la relecture sans verrou (LE-5) =================================================

def test_le5_un_arret_de_vague_vu_par_la_relecture_dit_de_la_relancer(fichier):
    _registre(fichier, {f"aaaa000{n}": _v((f"t{n}", "")) for n in range(6)})
    reco = lire(carte(fichier, "ubm-1", titre="alpha", createur="beta"))
    with pytest.raises(RuntimeError, match="une opération est peut-être en cours : relancer la relecture"):
        rr.proposer(SOURCE, reco)
    plan = finaliser()
    assert plan.errors[0].startswith("registre des identifiants incalculable") and "garde de vague" in plan.errors[0]
    assert "relancer la relecture" not in plan.errors[0]


def test_le5_le_cache_de_la_relecture_suit_le_registre_fichier_et_le_journal(fichier):
    assert "zzzz0001" not in rattachement_etat.etat_registre(SOURCE)[0].ids
    _registre(fichier, {"zzzz0001": {"etat": "supprime", "cles": [["z", ""]]}})
    assert rattachement_etat.etat_registre(SOURCE)[0].ids["zzzz0001"].etat == "supprime"
    journal_identifiants.noter({"type": "emettre", "id": "zzzz0002", "cles": [["y", ""]]}, le="2026-11-24T10:00:00.000Z")
    assert "zzzz0002" in rattachement_etat.etat_registre(SOURCE)[0].ids


# ===== T1-B14 : tout arrêt transitoire vu sans verrou dit qu'une opération est peut-être en cours ======

def _lire_sans_verrou(avec: bool):
    return registre_chaine.lire_en_memoire(SOURCE, sans_verrou=avec)


@pytest.mark.parametrize("scene", ["di1", "di3", "di13"])
def test_t1_b14_les_arrets_transitoires_vus_sans_verrou_le_disent(fichier, scene):
    items = fichier / "items" / SOURCE
    if scene == "di13":
        _registre(fichier, {f"aaaa000{n}": _v((f"t{n}", "")) for n in range(6)})
    elif scene == "di1":  # redirection depuis un identifiant jamais émis
        (fichier / "redirections-oeuvres.json").write_text(json.dumps({f"/{SOURCE}/oeuvre/zzzz0001": f"/{SOURCE}/oeuvre/aaaa0001"}))
    else:  # fiche et redirection toutes deux présentes (DI-3, DI-10)
        _registre(fichier, {"aaaa0001": _v(("alpha", "")), "aaaa0002": _v(("beta", ""))})
        fiche(fichier, "aaaa0001", titre="alpha", createur=None)
        fiche(fichier, "aaaa0002", titre="beta", createur=None)
        (fichier / "redirections-oeuvres.json").write_text(json.dumps({f"/{SOURCE}/oeuvre/aaaa0001": f"/{SOURCE}/oeuvre/aaaa0002"}))
    assert items.is_dir()
    with pytest.raises(RuntimeError, match="une opération est peut-être en cours : relancer la relecture"):
        _lire_sans_verrou(True)
    with pytest.raises(RuntimeError) as exc:
        _lire_sans_verrou(False)
    assert "peut-être en cours" not in str(exc.value)


def test_t1_b14_un_arret_durable_ne_dit_pas_qu_une_operation_est_peut_etre_en_cours(fichier):
    _registre(fichier, {"aaaa0001": {"etat": "supprime", "cles": [["alpha", ""]]}})
    fiche(fichier, "aaaa0001", titre="alpha", createur=None)  # DI-12 : un défaut du disque, pas un état de passage
    with pytest.raises(RuntimeError) as exc:
        _lire_sans_verrou(True)
    assert "supprimé" in str(exc.value) and "peut-être en cours" not in str(exc.value)


# ===== la relecture de la V2, hors de Git (S6-E11, 27/11/2026) =========================

def test_sans_depot_git_la_relecture_rattache_par_le_registre_fichier(fichier):
    """Dans la V2, le corpus vit hors de Git (`/app` n'a pas de `.git`) : la relecture lit le registre fichier, mais la
    signature de son état lançait `git rev-parse HEAD`, et chaque carte de S6-E11 disait « Rattachement indisponible »."""
    racine = fichier.parent.parent
    (racine / ".git").rename(racine / "git-retire")
    bloc = render_rattachement(lire(carte(fichier, "ubm-1")), SOURCE)
    assert "Rattachement indisponible" not in bloc and 'class="rattachement"' in bloc and "Nouvelle œuvre" in bloc
    (fichier / rf.NOM).unlink()  # sans registre fichier ni Git, le refus reste nommé (sa date change la signature)
    bloc = render_rattachement(lire(carte(fichier, "ubm-2")), SOURCE)
    assert f"Rattachement indisponible : {rf.NOM} absent" in bloc and "amorcer d" in bloc
