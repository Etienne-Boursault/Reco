"""IMP-T21 (plan PR-IMPORT § 4.4, corrections du tour 1, lot 1, 25/11/2026) : ce que la confirmation (`reconcilier_confirmer`)
laisse voir au reste de la chaîne, sur les scènes de `test_reconcilier_confirmer`.

- F-4 : avant S1, `i` doit encore être une fiche du clone de la V1 ; après S1 la reprise n'en dépend plus.
- M-2 : la confirmation coupée après S1 laisse une fiche `i` sans entrée au registre, aux clés de `v` vivante ; l'arrêt que
  la chaîne rencontre ensuite (`consolider`, la relecture sans verrou) nomme la commande qui la finit (F8), et le joue.
"""
# ruff: noqa: F811 (la fixture `scene`, importée, est demandée par son nom)
from __future__ import annotations

import pytest

import common
import reconcilier_identifiants as ri
import registre_chaine
import reprise_v1
import review_lock
from test_reconcilier_confirmer import (  # noqa: F401 (scene : la fixture)
    CF5,
    FAIT,
    R_A6,
    Coupure,
    I,
    W,
    _cf5,
    _clone,
    _fini,
    _lancer,
    rc,
    scene,
)
from test_registre_oeuvres import SOURCE


def test_f4_cf5_exige_que_i_soit_encore_une_fiche_du_clone_de_la_v1(scene, monkeypatch, capsys):
    _cf5(scene)
    _clone(scene, monkeypatch, "aaaa0002")  # le clone a changé : aaaa0001 n'y est plus
    avant = scene.etat()
    assert _lancer() == 1
    assert capsys.readouterr().out == ("CF-5 : aaaa0001 n'est plus une fiche du clone de la V1 : la proposition ne tient plus ; "
                                       "relancer la réconciliation, puis la confirmation ; rien n'est écrit\n")
    assert scene.etat() == avant
    (scene.racine / "v1" / "src" / "content" / "items" / SOURCE / f"{I}.json").write_text("{}", encoding="utf-8")  # le remède
    assert _lancer() == 0
    assert capsys.readouterr().out == CF5
    _fini(scene)


def test_n3_cf5_refuse_quand_v_est_devenue_une_fiche_du_clone_de_la_v1(scene, monkeypatch, capsys):
    _cf5(scene)
    _clone(scene, monkeypatch, I, W)  # la V1 a émis v depuis la réconciliation : fusionner ferait une seule œuvre de deux
    avant = scene.etat()
    assert _lancer() == 1
    assert capsys.readouterr().out == (f"CF-5 : {W} est maintenant une fiche du clone de la V1 : la proposition ne tient plus ; "
                                       "relancer la réconciliation, puis la confirmation ; rien n'est écrit\n")
    assert scene.etat() == avant
    (scene.racine / "v1" / "src" / "content" / "items" / SOURCE / f"{W}.json").unlink()  # le remède : v n'y est plus
    assert _lancer() == 0
    assert capsys.readouterr().out == CF5


def test_f4_un_clone_illisible_arrete_avant_s1_sans_rien_ecrire(scene, monkeypatch, capsys):
    _cf5(scene)
    monkeypatch.setenv(reprise_v1.VARIABLE, str(scene.racine / "absent"))
    avant = scene.etat()
    assert _lancer() == 1
    assert "est illisible" in capsys.readouterr().out
    assert scene.etat() == avant


def test_f4_cf6_ne_relit_pas_le_clone(scene, monkeypatch, capsys):
    # Après S1 la reprise ne dépend plus du clone : un clone qui a perdu i ne bloque pas la fin.
    _cf5(scene)
    scene.fiche(I, "Dune")
    _clone(scene, monkeypatch)
    assert _lancer() == 0
    assert capsys.readouterr().out == f"CF-6 : S2, S3 faites : {FAIT}\n"


def _arret_apres_s1(scene, monkeypatch) -> None:
    _cf5(scene)

    def coupe(*a, **k):
        raise Coupure("repointer")
    monkeypatch.setattr(rc.registre_operations, "repointer", coupe)
    with pytest.raises(Coupure):
        _lancer()
    monkeypatch.undo()  # rend `repointer` ; les réglages de la scène sont reposés ci-dessous
    monkeypatch.setattr(common, "CONTENT_DIR", scene.contenu)
    monkeypatch.setattr(common, "OUTPUT_DIR", scene.racine / "sortie")
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    monkeypatch.setenv("RECO_PUBLICATION_VERROU", "1")
    monkeypatch.setenv("RECO_PUBLICATION_DOSSIER", str(scene.publication))


REMEDE = "python tools/reconcilier_confirmer.py --source s bbbb0001 aaaa0001"
PRISE = "emettre aaaa0001 : la clé « dune » est déjà celle de bbbb0001 (P-03), le registre n’est pas écrit"


def test_m2_consolider_apres_un_arret_apres_s1_nomme_la_confirmation_qui_le_repare(scene, monkeypatch, capsys):
    _arret_apres_s1(scene, monkeypatch)
    with review_lock.acquire_pipeline_lock(), pytest.raises(RuntimeError) as exc:
        registre_chaine.consolider(SOURCE)
    assert str(exc.value) == f"{PRISE} ; une confirmation R-A5 interrompue ? {REMEDE}"
    assert _lancer() == 0  # le remède nommé, joué : il finit
    capsys.readouterr()
    _fini(scene)
    with review_lock.acquire_pipeline_lock():
        assert registre_chaine.consolider(SOURCE) == 0  # la chaîne repart


def test_m2_la_relecture_sans_verrou_dit_aussi_que_l_arret_est_peut_etre_en_cours(scene, monkeypatch):
    _arret_apres_s1(scene, monkeypatch)
    with pytest.raises(RuntimeError) as exc:
        registre_chaine.lire_en_memoire(SOURCE, sans_verrou=True)
    assert str(exc.value) == (f"{PRISE} ; une confirmation R-A5 interrompue ? {REMEDE} ; "
                              "une opération est peut-être en cours : relancer la relecture")


def test_m2_sans_proposition_r_a5_pour_ce_couple_l_arret_reste_tel_quel(scene, monkeypatch):
    _arret_apres_s1(scene, monkeypatch)
    scene.proposer(R_A6)  # la proposition (v, i) n'y est plus : aucune confirmation à nommer
    with review_lock.acquire_pipeline_lock(), pytest.raises(RuntimeError) as exc:
        registre_chaine.consolider(SOURCE)
    assert str(exc.value) == PRISE
    with pytest.raises(RuntimeError) as exc:
        registre_chaine.lire_en_memoire(SOURCE, sans_verrou=True)
    assert str(exc.value) == PRISE  # non transitoire : pas de « relancer la relecture »


def test_m2_un_propositions_json_illisible_laisse_l_arret_tel_quel_et_le_dit_au_journal(scene, monkeypatch, caplog):
    _arret_apres_s1(scene, monkeypatch)
    ri.chemin_propositions().write_text("{coupé", encoding="utf-8")
    with caplog.at_level("WARNING"), review_lock.acquire_pipeline_lock(), pytest.raises(RuntimeError) as exc:
        registre_chaine.consolider(SOURCE)
    assert str(exc.value) == PRISE
    assert "propositions.json illisible" in caplog.text
