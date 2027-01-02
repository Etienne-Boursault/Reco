"""Tests de panne de PR-01b (`05` § 2) : la fusion sûre.

Une fusion écrit plusieurs fichiers : les mentions repointées, la fiche gardée,
la table des redirections, puis elle supprime les perdantes. Une panne peut la
couper entre deux de ces écritures, ou au milieu de l'une d'elles.

Chaque test coupe la fusion à la k-ième écriture, pour toutes les valeurs de k.
La panne imite un arrêt brutal : l'opération en cours n'a pas lieu, plus rien ne
s'écrit ensuite, et un fichier temporaire peut rester sur le disque. On vérifie
alors trois choses :

- aucun fichier JSON n'est tronqué ;
- aucune mention ne désigne une fiche absente, aucune redirection ne mène à une
  fiche absente (R-ID-5, `02` § 7.4) ;
- la passe rejouée finit dans l'état exact d'une passe d'un seul tenant.
"""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import pytest

import common
import corrections_audit_2026_10
import fusion_items_doublons as fid
import fusionner_doublons_cures as fdc
import review_lock
from domain.registre_oeuvres import fusionner_fiche

SOURCE = "s"


class Panne(Exception):
    """L'arrêt brutal simulé."""


def _corpus(racine: Path) -> tuple[Path, Path]:
    """Trois fiches de « Breaking Bad », dont la gardée `aaa`, la plus citée.

    Une redirection existante mène à la perdante `bbb` : la fusion doit la
    raccourcir vers `aaa` (`redirections_oeuvres.ajouter`).
    """
    items = racine / "content" / "items"
    mentions = racine / "content" / "mentions"
    (items / SOURCE).mkdir(parents=True)
    (mentions / SOURCE).mkdir(parents=True)
    externes = {"tmdb": 1396, "tmdbType": "tv"}
    fiches = {
        "aaa": {"title": "Breaking Bad", "creator": "Vince Gilligan"},
        "bbb": {"title": "Breaking Bad", "year": 2008, "aliases": ["BB"]},
        "ccc": {"title": "Breaking bad", "links": [{"url": "https://exemple.org/bb"}]},
    }
    for iid, champs in fiches.items():
        doc = {"id": iid, "types": ["serie"], "externalIds": dict(externes), **champs}
        (items / SOURCE / f"{iid}.json").write_text(
            json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for mid, iid in (("m1", "aaa"), ("m2", "aaa"), ("m3", "bbb"), ("m4", "ccc")):
        (mentions / SOURCE / f"{mid}.json").write_text(json.dumps(
            {"id": mid, "itemId": iid, "status": "validated"}, indent=2) + "\n", encoding="utf-8")
    (racine / "content" / "redirections-oeuvres.json").write_text(json.dumps(
        {f"/{SOURCE}/oeuvre/zzz": f"/{SOURCE}/oeuvre/bbb"}, indent=2) + "\n", encoding="utf-8")
    return items, mentions


def _etat(racine: Path) -> dict[str, str]:
    """Le contenu de chaque fichier du corpus, fichiers temporaires exclus."""
    return {str(p.relative_to(racine)): p.read_text(encoding="utf-8")
            for p in sorted(racine.rglob("*")) if p.is_file() and p.suffix != ".tmp"}


def _verifier_coherent(racine: Path) -> None:
    contenu = racine / "content"
    fiches = {p.stem for p in (contenu / "items" / SOURCE).glob("*.json")}
    for chemin in contenu.rglob("*.json"):
        json.loads(chemin.read_text(encoding="utf-8"))  # rien de tronqué
    for chemin in (contenu / "mentions" / SOURCE).glob("*.json"):
        assert json.loads(chemin.read_text(encoding="utf-8"))["itemId"] in fiches, chemin.name
    table = json.loads((contenu / "redirections-oeuvres.json").read_text(encoding="utf-8"))
    for cible in table.values():
        assert cible.rsplit("/", 1)[1] in fiches, cible


class _Coupure:
    """Compte les écritures du corpus (renommage d'un temporaire, suppression
    d'un fichier) et coupe à la k-ième ; `None` compte sans couper. Le verrou de
    la chaîne, écrit ailleurs, n'est pas compté."""

    def __init__(self, monkeypatch, racine: Path, k: int | None) -> None:
        self.k, self.n, self.coupe = k, 0, False
        remplacer, supprimer = os.replace, Path.unlink

        def compter(appel, cible):
            def enveloppe(*args, **kwargs):
                if not Path(cible(args)).is_relative_to(racine):
                    return appel(*args, **kwargs)
                if self.coupe:
                    return None  # après l'arrêt, plus rien ne s'écrit ni ne s'efface
                if self.n == self.k:
                    self.coupe = True
                    raise Panne(f"écriture {self.k}")
                self.n += 1
                return appel(*args, **kwargs)
            return enveloppe

        monkeypatch.setattr(os, "replace", compter(remplacer, lambda a: a[1]))
        monkeypatch.setattr(Path, "unlink", compter(supprimer, lambda a: a[0]))


def _passe_tmdb(racine: Path) -> None:
    items, mentions = racine / "content" / "items", racine / "content" / "mentions"
    rapport = fid.executer(items, mentions, apply=True)
    assert not rapport["refuses"]


def _passe_curee(racine: Path) -> None:
    # `executer` lit les dossiers de `common` à l'appel ; monkeypatch les remet ensuite.
    common.ITEMS_DIR = racine / "content" / "items"
    common.MENTIONS_DIR = racine / "content" / "mentions"
    groupe = fdc.Groupe(survivant="aaa", perdants=("bbb", "ccc"), titre="Breaking Bad",
                        raison="test", titres_alternatifs=("Breaking bad",))
    rapport = fdc.executer([groupe], apply=True)
    assert not rapport["refus"]


@pytest.mark.parametrize("passe", [_passe_tmdb, _passe_curee], ids=["tmdb", "curee"])
def test_une_fusion_coupee_a_chaque_ecriture_se_reprend_a_l_identique(tmp_path, monkeypatch, passe):
    monkeypatch.setattr(common, "ITEMS_DIR", common.ITEMS_DIR)
    monkeypatch.setattr(common, "MENTIONS_DIR", common.MENTIONS_DIR)
    reference = tmp_path / "reference"
    _corpus(reference)
    with monkeypatch.context() as m:
        compteur = _Coupure(m, reference, None)
        passe(reference)
    attendu = _etat(reference)
    assert compteur.n == 7  # 2 mentions (m3, m4), la gardée, 2 redirections, 2 suppressions
    assert [p.stem for p in (reference / "content" / "items" / SOURCE).glob("*.json")] == ["aaa"]
    table = json.loads(attendu[str(Path("content/redirections-oeuvres.json"))])
    assert set(table.values()) == {f"/{SOURCE}/oeuvre/aaa"}

    for k in range(compteur.n):
        racine = tmp_path / f"coupure-{k}"
        _corpus(racine)
        with monkeypatch.context() as m:
            coupure = _Coupure(m, racine, k)
            with pytest.raises(Panne):
                passe(racine)
            assert coupure.coupe
        _verifier_coherent(racine)
        passe(racine)  # la reprise
        assert _etat(racine) == attendu, f"coupure à l'écriture {k}"
        shutil.rmtree(racine)


def test_une_panne_pendant_l_ecriture_des_redirections_laisse_l_ancienne_table(tmp_path, monkeypatch):
    _corpus(tmp_path)
    fichier = tmp_path / "content" / "redirections-oeuvres.json"
    avant = fichier.read_text(encoding="utf-8")
    vrai = os.replace

    def replace(src, dst):
        if Path(dst) == fichier:
            raise Panne("redirections")
        return vrai(src, dst)

    monkeypatch.setattr(os, "replace", replace)
    with pytest.raises(Panne):
        _passe_tmdb(tmp_path)
    assert fichier.read_text(encoding="utf-8") == avant
    assert (tmp_path / "content" / "items" / SOURCE / "bbb.json").exists()


def test_fusionner_fiche_refuse_une_boucle_une_gardee_absente_et_une_fiche_sans_source(tmp_path):
    items, _ = _corpus(tmp_path)
    perdante = items / SOURCE / "bbb.json"
    with pytest.raises(ValueError, match="elle-même"):
        fusionner_fiche(perdante, "bbb")
    with pytest.raises(ValueError, match="introuvable"):
        fusionner_fiche(perdante, "inconnue")
    hors_schema = items / "bbb.json"  # `items/<id>.json` : aucune source, donc aucune adresse
    hors_schema.write_text("{}", encoding="utf-8")
    (items / "aaa.json").write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="redirection ne s'écrirait pas"):
        fusionner_fiche(hors_schema, "aaa")
    assert perdante.exists() and hors_schema.exists()


def _gardee_dans_une_autre_source(racine: Path) -> None:
    """La gardée `aaa` part dans la source `autre` : la fusion est impossible."""
    items = racine / "content" / "items"
    (items / "autre").mkdir()
    (items / SOURCE / "aaa.json").replace(items / "autre" / "aaa.json")


@pytest.mark.parametrize("passe", [_passe_tmdb, _passe_curee], ids=["tmdb", "curee"])
def test_un_refus_se_constate_avant_la_moindre_ecriture(tmp_path, monkeypatch, passe):
    monkeypatch.setattr(common, "ITEMS_DIR", common.ITEMS_DIR)
    monkeypatch.setattr(common, "MENTIONS_DIR", common.MENTIONS_DIR)
    _corpus(tmp_path)
    _gardee_dans_une_autre_source(tmp_path)
    avant = _etat(tmp_path)
    with pytest.raises(AssertionError):  # la passe rapporte un refus…
        passe(tmp_path)
    assert _etat(tmp_path) == avant  # … et n'a rien écrit


def test_le_refus_rejoint_le_rapport(tmp_path):
    items, mentions = _corpus(tmp_path)
    _gardee_dans_une_autre_source(tmp_path)
    rapport = fid.executer(items, mentions, apply=True)
    assert rapport["fusions"] == 0
    assert any("introuvable" in motif for motif in rapport["refuses"])


@pytest.mark.parametrize("module", [fid, fdc], ids=["tmdb", "curee"])
def test_la_fusion_prend_le_verrou_de_la_chaine(tmp_path, monkeypatch, module):
    items, mentions = _corpus(tmp_path)
    monkeypatch.setattr(common, "ITEMS_DIR", items)
    monkeypatch.setattr(common, "MENTIONS_DIR", mentions)
    monkeypatch.setattr(fdc, "GROUPES", ())
    with review_lock.acquire_server_lock():
        assert module.main(["--apply"]) == 2  # la relecture tourne : refus
        assert module.main([]) == 0  # une simulation n'écrit rien, elle passe
    assert len(list((items / SOURCE).glob("*.json"))) == 3
    with review_lock.acquire_pipeline_lock():
        assert module.main(["--apply"]) == 2  # une autre passe écrit déjà
    assert module.main(["--apply"]) == 0


def test_un_appelant_qui_passe_par_executer_prend_aussi_le_verrou(tmp_path, monkeypatch):
    # `corrections_audit_2026_10` appelle `fusionner_doublons_cures.executer` sans son `main`.
    items, mentions = _corpus(tmp_path)
    monkeypatch.setattr(common, "ITEMS_DIR", items)
    monkeypatch.setattr(common, "MENTIONS_DIR", mentions)
    avant = _etat(tmp_path)
    with review_lock.acquire_server_lock():
        with pytest.raises(review_lock.LockBusy):
            fdc.executer([], apply=True)
        with pytest.raises(review_lock.LockBusy):
            fid.executer(items, mentions, apply=True)
        assert corrections_audit_2026_10.main(["--apply"]) == 2
    assert _etat(tmp_path) == avant
    assert not list(tmp_path.rglob("*.tmp"))
