"""`publier_episode --apply` fait aussi la réunion des liens, avec `RECO_LIENS_REGLES` (plan 2c-3, § 6.2, 2c-3b).

D25 : la commande ne lance aucune passe ; elle passe à la purge les ajouts des
passes que l'état de la chaîne connaît pour l'épisode, sinon `{}` (rien n'a été
reposé : seules les adresses exactement rejetées sortent), jamais `None`. Un
état illisible, une réunion en panne, ou toute exception de la réunion : code 2,
sans trace. Sans la variable, ou sans `--apply`, la commande est celle d'avant
(m14 : `tools/.env` n'est lu qu'avec `--apply`).
"""
from __future__ import annotations

import json
import logging

import pytest

import _reunion_corpus as rc
import liens_avant_relecture as lar
import liens_reunion
import publier_episode as pe
import traiter_nouveaux_episodes as tne
from _reunion_corpus import DZ, GUID, SOURCE, L

A4, FR4 = DZ + "album/4", DZ + "fr/album/4"


@pytest.fixture
def episode(contenu, monkeypatch):
    import common
    monkeypatch.setattr(common, "OUTPUT_DIR", contenu / "output")
    rc.carte("ubm-1", [L(A4), L(DZ + "album/5")], rejets=[FR4])
    return contenu


def main(capsys, *plus):
    code = pe.main(["--source", SOURCE, "--guid", GUID, *plus])
    sortie = capsys.readouterr().out.strip().splitlines()
    return code, (json.loads(sortie[-1]) if "--json" in plus else None)


def _fiche():
    return rc.lire(next((rc.common.ITEMS_DIR / SOURCE).glob("*.json")))


def test_sans_la_variable_la_commande_est_celle_d_avant(episode, capsys, monkeypatch):
    monkeypatch.setattr(liens_reunion, "reunir", lambda *_a, **_k: pytest.fail("réunion sans la variable"))
    code, sortie = main(capsys, "--apply", "--json")
    assert code == 0 and "reunion" not in sortie and "links" not in _fiche()


def test_avec_la_variable_la_commande_reunit_et_le_dit_en_json(episode, capsys, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    code, sortie = main(capsys, "--apply", "--json")
    assert code == 0 and _fiche()["links"] == [{"url": A4, "label": "Deezer"}, {"url": DZ + "album/5", "label": "Deezer"}]
    assert sortie["reunion"] == {"ok": True, "ecrites": [_fiche()["id"]], "differees": [],
                                 "signalements": sortie["reunion"]["signalements"], "pannes": []}
    assert sortie["reunion"]["signalements"][0].startswith("Réunion des liens : 1 fiche(s) écrite(s)")


def test_d25_sans_ajouts_connus_la_forme_gardee_par_l_editeur_reste(episode, capsys, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    vus = []
    vraie = liens_reunion.reunir
    monkeypatch.setattr(liens_reunion, "reunir", lambda *a, **k: vus.append(k["ajoutes"]) or vraie(*a, **k))
    assert main(capsys, "--apply")[0] == 0
    assert vus == [{}] and rc.lire(rc.common.RECOS_DIR / SOURCE / "ubm-1.json")["links"][0]["url"] == A4


def test_d25_avec_les_ajouts_connus_de_l_etat_la_forme_reposee_sort(episode, capsys, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    state = tne.load_state(SOURCE)
    state[tne.AJOUTS_DES_PASSES] = {GUID: {"ubm-1": [A4]}}
    tne.save_state(SOURCE, state)
    assert main(capsys, "--apply")[0] == 0
    assert [l["url"] for l in rc.lire(rc.common.RECOS_DIR / SOURCE / "ubm-1.json")["links"]] == [DZ + "album/5"]


def test_d25_un_etat_illisible_rend_2_sans_rien_reunir(episode, capsys, monkeypatch, caplog):
    monkeypatch.setenv(lar.VARIABLE, "1")
    tne.state_path(SOURCE).parent.mkdir(parents=True)
    tne.state_path(SOURCE).write_text("{", encoding="utf-8")
    with caplog.at_level(logging.ERROR, logger="reco"):
        assert main(capsys, "--apply")[0] == 2
    assert "links" not in _fiche() and any("Réunion des liens" in r.getMessage() for r in caplog.records)


@pytest.mark.parametrize("erreur", [ImportError("règles absentes"), ValueError("schéma du journal"), RuntimeError("verrou")])
def test_d25_une_exception_de_la_reunion_rend_2_sans_trace(episode, capsys, monkeypatch, caplog, erreur):
    monkeypatch.setenv(lar.VARIABLE, "1")
    monkeypatch.setattr(liens_reunion, "reunir", lambda *_a, **_k: (_ for _ in ()).throw(erreur))
    with caplog.at_level(logging.ERROR, logger="reco"):
        assert main(capsys, "--apply")[0] == 2
    assert any(str(erreur) in r.getMessage() for r in caplog.records)


def test_une_reunion_en_panne_rend_2_et_le_dit_en_json(episode, capsys, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    monkeypatch.setattr(liens_reunion, "reunir", lambda *_a, **_k: liens_reunion.Reunion(ok=False, pannes=[("f", "disque")]))
    code, sortie = main(capsys, "--apply", "--json")
    assert code == 2 and sortie["reunion"]["pannes"] == [["f", "disque"]] and sortie["reunion"]["ok"] is False


def _messages(caplog, niveau):
    return [r.getMessage() for r in caplog.records if r.levelno == niveau]


def test_g1_sans_json_une_reunion_en_panne_nomme_la_fiche_et_l_erreur(episode, capsys, monkeypatch, caplog):
    """Ménage de 2c-3b (G1) : sans `--json`, le code 2 d'une réunion en panne se comprend au journal."""
    monkeypatch.setenv(lar.VARIABLE, "1")
    monkeypatch.setattr(liens_reunion, "reunir", lambda *_a, **_k: liens_reunion.Reunion(ok=False, pannes=[("f", "disque")]))
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert main(capsys, "--apply")[0] == 2
    assert "Réunion des liens en panne pour f : disque" in _messages(caplog, logging.ERROR)


@pytest.mark.parametrize("options", [("--apply",), ("--apply", "--json")], ids=["sans --json", "avec --json"])
def test_g1_avec_ou_sans_json_les_signalements_de_la_reunion_vont_au_journal(episode, capsys, monkeypatch, caplog,
                                                                              options):
    monkeypatch.setenv(lar.VARIABLE, "1")
    reunions, vraie = [], liens_reunion.reunir
    monkeypatch.setattr(liens_reunion, "reunir", lambda *a, **k: reunions.append(vraie(*a, **k)) or reunions[-1])
    with caplog.at_level(logging.WARNING, logger="reco"):
        code, sortie = main(capsys, *options)
    assert code == 0 and _messages(caplog, logging.WARNING) == reunions[0].lignes()
    assert _messages(caplog, logging.WARNING)[0].startswith("Réunion des liens : 1 fiche(s) écrite(s)")
    if sortie is not None:  # la ligne JSON dit les mêmes signalements
        assert sortie["reunion"]["signalements"] == reunions[0].lignes()


def test_un_plan_refuse_ne_reunit_pas(episode, capsys, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    rc.carte("ubm-2", [L(A4)], status="draft")
    monkeypatch.setattr(liens_reunion, "reunir", lambda *_a, **_k: pytest.fail("réunion d'un plan refusé"))
    assert main(capsys, "--apply")[0] == 2


def test_m14_tools_env_n_est_lu_qu_avec_apply(episode, capsys, monkeypatch):
    monkeypatch.setattr(lar, "actif", lambda environ=None: (_ for _ in ()).throw(OSError("tools/.env illisible")))
    assert main(capsys)[0] == 0  # une simulation ne dépend pas de tools/.env
    assert main(capsys, "--apply")[0] == 2


@pytest.mark.parametrize("variable", [False, True])
def test_revue_1_une_exception_de_preparer_remonte_avec_ou_sans_la_variable(episode, capsys, monkeypatch, variable):
    """Revue 1 de 2c-3b : seul l'appel de la réunion rend 2 sans trace (D25) ; une exception de `preparer` remonte,
    comme sur `main`, puisque ce n'est pas une panne de la réunion."""
    if variable:
        monkeypatch.setenv(lar.VARIABLE, "1")
    monkeypatch.setattr(pe, "preparer", lambda *_a, **_k: (_ for _ in ()).throw(KeyError("boum")))
    monkeypatch.setattr(liens_reunion, "reunir", lambda *_a, **_k: pytest.fail("réunion sans plan"))
    with pytest.raises(KeyError, match="boum"):
        main(capsys, "--apply")
