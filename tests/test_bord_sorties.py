"""Le bloc `sorties` du résumé du `/bord` (BV-4b-2, T2 ; décision Q-B4a-3 A, 7/12/2026 ; F1, F4, F13).

`tools/bord_sorties.py` lit `sorties.json`, écrit par `tools/sorties_tmdb.py` : les cas du résumé qui touchent la forme du fichier
partent du VRAI producteur (une fausse session TMDB répond), jamais d'une forme écrite à la main (F1) ; les cas de bord du lecteur
(entrée abîmée, date à forme tolérée par Python mais refusée par le site) écrivent le fichier à la main, car le producteur ne les écrit pas.

`tests/fixtures/bord/resume-chaine-sorties.json` est écrit par le vrai `construire`, comparé à l'octet (LF), puis passé à
`validerResume` du site par `tests/bord/resumeChaine.test.ts` (`RECO_FIXTURES_ECRIRE=1` la réécrit). Même monde d'essai que
`tests/test_bord_resume.py`, dont les aides sont reprises telles quelles.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

import bord_sorties
import common
import sorties_tmdb
from test_bord_resume import ALLUME, MAINTENANT, RACINE, SOURCE, _json, faire, octets
from test_bord_resume import (
    monde as monde,  # les fixtures du monde d'essai, reprises telles quelles
)
from test_sorties_tmdb import FausseSession, film_fr, reco, serie

FIXTURE_SORTIES = RACINE / "fixtures" / "bord" / "resume-chaine-sorties.json"
FIXTURE_SORTIES_ANCIEN = RACINE / "fixtures" / "bord" / "resume-chaine-sorties-ancien.json"
AUJOURDHUI = MAINTENANT.date()  # 2026-12-08, 13 h à Paris


def _jour(decalage: int) -> str:
    return (AUJOURDHUI + timedelta(days=decalage)).isoformat()


@pytest.fixture(autouse=True)
def _dossier_du_bord_par_defaut(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("RECO_BORD_DIR", raising=False)


def _fichier(monde: SimpleNamespace) -> Path:
    return monde.tmp / "output" / "bord" / "sorties.json"


def _ecrire(monde: SimpleNamespace, **champs: Any) -> None:
    """Un `sorties.json` écrit à la main, dans la forme du producteur, que `champs` surcharge."""
    _json(_fichier(monde), {"genere": f"{_jour(0)}T11:00:00+00:00", "jour": _jour(0), "interroges": 3, "echecs": 1, "complet": True,
                            "illisibles": 0, "liste": [], "vus": {}, **champs})


def _produire(monde: SimpleNamespace, *, maintenant: Any = MAINTENANT) -> None:
    """Le vrai producteur (passé à l'instant `maintenant`) : un film (+5), une série (+20, « saison 2 »), une sortie annoncée (+10), une passée (-3), une fiche en échec, une reco abîmée."""
    recos = monde.tmp / "recos-tmdb"
    recos.mkdir()
    for doc in (reco("ubm-0100", tmdb="11", titre="Un film 😀"), reco("ubm-0101", tmdb="21", genre="tv", titre="Une série"),
                reco("ubm-0102", titre="Un album annoncé", releaseDate=_jour(10), types=["album"]),
                reco("ubm-0103", tmdb="13", titre="Déjà sorti"), reco("ubm-0104", tmdb="14", titre="Introuvable")):
        (recos / f"{doc['id']}.json").write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    (recos / "casse.json").write_text("{", encoding="utf-8")
    session = FausseSession({
        "/movie/11/release_dates": film_fr(_jour(5)),
        "/tv/21": serie({"air_date": _jour(20), "season_number": 2, "episode_number": 1}),
        "/movie/13/release_dates": film_fr(_jour(-3)),
        "/movie/14/release_dates": 500})
    assert sorties_tmdb.produire(recos, _fichier(monde), cle_api=lambda: "cle", session=session, maintenant=maintenant,
                                 pause=lambda _s: None) == 0


def _bloc(**plus: Any) -> dict[str, Any] | None:
    return bord_sorties.construire_bloc(SOURCE, MAINTENANT, **plus)


# --- Ce que le producteur écrit, lu par le résumé ----------------------------------------------------------------------------

def test_le_resume_montre_les_sorties_que_le_vrai_producteur_a_ecrites(monde: SimpleNamespace) -> None:
    _produire(monde)
    _json(monde.tmp / "output" / "pipeline" / "sorties-annoncees.json", {"relancees": [f"{SOURCE}/ubm-0101"]})
    assert faire(monde, env=ALLUME)["sorties"] == {
        "liste": [
            {"id": "ubm-0100", "titre": "Un film 😀", "date": _jour(5), "jours": 5, "relancee": False},
            {"id": "ubm-0102", "titre": "Un album annoncé", "date": _jour(10), "jours": 10, "relancee": False},
            {"id": "ubm-0101", "titre": "Une série", "date": _jour(20), "jours": 20, "relancee": True},
            {"id": "ubm-0103", "titre": "Déjà sorti", "date": _jour(-3), "jours": -3, "relancee": False}],
        "total": 4, "interroges": 4, "echecs": 1, "illisibles": 1}


def test_coupe_le_resume_laisse_sorties_a_null_meme_avec_un_fichier(monde: SimpleNamespace) -> None:
    """Q-B4a-5, garde C6 : interrupteur `RECO_BORD_CLICS` coupé, `sorties` reste à `null`."""
    _produire(monde)
    for env in ({}, {"RECO_BORD_CLICS": "0"}, {"RECO_BORD_CLICS": "true"}):
        assert faire(monde, env={"RECO_MODELE_EXTRACTION": "claude-x", **env})["sorties"] is None


def test_sans_fichier_le_bloc_est_null_et_le_journal_le_dit_sans_avertissement(monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO):
        assert faire(monde, env=ALLUME)["sorties"] is None
    assert any("sorties.json" in r.getMessage() and r.levelno == logging.INFO for r in caplog.records)
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING and "sorties" in r.getMessage()]


@pytest.mark.parametrize("contenu", ["{pas du json", "[1, 2]", '{"liste": 3, "illisibles": 0}', '{"liste": [], "illisibles": "x"}',
                                     '{"liste": [], "illisibles": -1}', '{"liste": [], "illisibles": true}', "{}"])
def test_un_fichier_illisible_ou_de_forme_fausse_met_le_bloc_a_null_et_l_avertit(
        monde: SimpleNamespace, caplog: pytest.LogCaptureFixture, contenu: str) -> None:
    """F4 : jamais « aucune sortie » pour un fichier qu'on ne sait pas lire."""
    _fichier(monde).parent.mkdir(parents=True)
    _fichier(monde).write_text(contenu, encoding="utf-8")
    with caplog.at_level(logging.INFO):
        assert faire(monde, env=ALLUME)["sorties"] is None
    assert [r for r in caplog.records if r.levelno == logging.WARNING and "sorties.json" in r.getMessage()]
    assert "pas du json" not in caplog.text  # le contenu du fichier ne passe pas au journal


# --- Un fichier qui n'a pas été renouvelé (revue de BV-4b-2, tour 1, constat 4) -----------------------------------------------

@pytest.mark.parametrize("decalage", [0, -1])
def test_un_fichier_d_aujourd_hui_ou_de_la_veille_garde_ses_comptes(monde: SimpleNamespace, decalage: int, caplog: pytest.LogCaptureFixture) -> None:
    """Avant 6 h le fichier est celui d'hier : c'est normal, les comptes restent (la limite : la veille)."""
    _ecrire(monde, jour=_jour(decalage), liste=[_entree("r1", 3)])
    with caplog.at_level(logging.WARNING):
        bloc = _bloc()
    assert bloc is not None and (bloc["interroges"], bloc["echecs"]) == (3, 1) and bloc["total"] == 1
    assert not [r for r in caplog.records if "sorties.json" in r.getMessage()]


@pytest.mark.parametrize("jour", [-2, -30])
def test_un_fichier_plus_vieux_que_la_veille_ne_passe_pas_pour_celui_du_jour(monde: SimpleNamespace, jour: int, caplog: pytest.LogCaptureFixture) -> None:
    """Le producteur est resté sans passer (clé absente, TMDB, étape coupée) : « 0 non vérifiée » d'il y a des semaines ne se lit plus « tout va bien »."""
    _ecrire(monde, jour=_jour(jour), liste=[_entree("r1", 3)], interroges=5, echecs=0)
    with caplog.at_level(logging.WARNING):
        bloc = _bloc()
    assert bloc is not None
    assert (bloc["interroges"], bloc["echecs"]) == (None, None)  # le site dit « inconnu » : F4
    assert [s["id"] for s in bloc["liste"]] == ["r1"] and bloc["total"] == 1  # la liste, elle, garde ses dates : le jour de Paris les situe
    avertis = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING and "sorties.json" in r.getMessage()]
    assert len(avertis) == 1 and str(-jour) in avertis[0]  # l'âge se dit


@pytest.mark.parametrize("jour", [None, "hier", 20261207, "2026-13-45", "20261207"])
def test_un_fichier_sans_jour_lisible_met_les_comptes_a_null_et_l_avertit(monde: SimpleNamespace, jour: Any, caplog: pytest.LogCaptureFixture) -> None:
    _ecrire(monde, jour=jour)
    with caplog.at_level(logging.WARNING):
        bloc = _bloc()
    assert bloc is not None and (bloc["interroges"], bloc["echecs"]) == (None, None)
    avertis = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING and "sorties.json" in r.getMessage()]
    # « sans jour lisible », jamais « écrit il y a N jours » : un jour absent n'est pas un jour très ancien (BV-4b-2, mutation P184)
    assert len(avertis) == 1 and "sans jour lisible" in avertis[0] and "il y a" not in avertis[0]


def test_un_fichier_ancien_donne_sorties_inconnu_a_faire_et_la_fixture_du_site_l_accepte(monde: SimpleNamespace) -> None:
    """F1 : le vrai producteur écrit le fichier il y a dix jours ; `construire` écrit le résumé ; `resumeChaine.test.ts` le relit."""
    _produire(monde, maintenant=MAINTENANT - timedelta(days=10))
    resume = faire(monde, env=ALLUME)
    assert (resume["sorties"]["interroges"], resume["sorties"]["echecs"]) == (None, None)
    assert "sorties : inconnu" in [e["texte"] for e in resume["afaire"]["liste"]]  # jamais « rien à faire »
    attendu = octets(resume)
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE_SORTIES_ANCIEN.write_bytes(attendu)
    assert b"\r" not in attendu
    assert FIXTURE_SORTIES_ANCIEN.read_bytes() == attendu


# --- Fenêtre, ordre, entrées abîmées -----------------------------------------------------------------------------------------

def _entree(ident: str, decalage: int, titre: str = "T") -> dict[str, Any]:
    return {"id": ident, "titre": titre, "date": _jour(decalage), "detail": None, "origine": "tmdb"}


def test_la_fenetre_va_de_sept_jours_avant_a_soixante_apres_et_les_a_venir_passent_avant_les_passees(monde: SimpleNamespace) -> None:
    _ecrire(monde, liste=[_entree("hors-passe", -8), _entree("passee-7", -7), _entree("passee-1", -1), _entree("aujourdhui", 0),
                          _entree("b-demain", 1), _entree("a-demain", 1), _entree("limite", 60), _entree("hors-futur", 61)])
    bloc = _bloc()
    assert bloc is not None
    assert [(s["id"], s["jours"]) for s in bloc["liste"]] == [("aujourdhui", 0), ("a-demain", 1), ("b-demain", 1), ("limite", 60),
                                                              ("passee-1", -1), ("passee-7", -7)]
    assert bloc["total"] == 6 and bloc["illisibles"] == 0


def test_la_fenetre_du_lecteur_est_celle_du_producteur_sans_copie() -> None:
    """Revue de BV-4b-2, tour 2, constat 3 (F2) : `bord_sorties` importait la fenêtre de `sorties_tmdb` au lieu de la redéfinir. Une
    copie qui dérive (8 jours, 61) ferait lire une autre fenêtre que celle que le producteur écrit : le test refuse toute affectation de
    ces noms dans `bord_sorties`, et vérifie que ce sont bien les objets du producteur."""
    import ast

    arbre = ast.parse((Path(bord_sorties.__file__)).read_text(encoding="utf-8"))
    affectes = {cible.id for noeud in ast.walk(arbre) if isinstance(noeud, ast.Assign) for cible in noeud.targets if isinstance(cible, ast.Name)}
    assert not {"AVANT_JOURS", "APRES_JOURS"} & affectes
    assert (bord_sorties.AVANT_JOURS, bord_sorties.APRES_JOURS) == (sorties_tmdb.AVANT_JOURS, sorties_tmdb.APRES_JOURS) == (7, 60)


def test_la_liste_est_coupee_a_dix_et_le_total_dit_le_vrai_nombre(monde: SimpleNamespace) -> None:
    _ecrire(monde, liste=[_entree(f"r{i:02d}", i) for i in range(12)])
    bloc = _bloc()
    assert bloc is not None and len(bloc["liste"]) == 10 and bloc["total"] == 12
    assert [s["id"] for s in bloc["liste"]] == [f"r{i:02d}" for i in range(10)]


@pytest.mark.parametrize("abimee", [
    {"titre": "T", "date": "2026-12-10"},  # sans id
    {"id": "", "titre": "T", "date": "2026-12-10"},  # id vide : le site exige un texte non vide
    {"id": 7, "titre": "T", "date": "2026-12-10"},  # id qui n'est pas un texte
    {"id": "a", "date": "2026-12-10"},  # sans titre
    {"id": "a", "titre": None, "date": "2026-12-10"},
    {"id": "a", "titre": "T"},  # sans date
    {"id": "a", "titre": "T", "date": "pas une date"},
    {"id": "a", "titre": "T", "date": "20261210"},  # Python l'accepte, le site refuserait tout le résumé
    {"id": "a", "titre": "T", "date": "2026-W50-4"},  # idem
    {"id": "a", "titre": "T", "date": "2026-13-45"},  # la forme AAAA-MM-JJ, mais un jour qui n'existe pas : `fromisoformat` lève `ValueError`
    "pas un objet", None, 12])
def test_une_entree_abimee_est_comptee_illisible_et_ne_part_pas_au_site(monde: SimpleNamespace, abimee: Any) -> None:
    _ecrire(monde, illisibles=2, liste=[abimee, _entree("bonne", 3)])
    bloc = _bloc()
    assert bloc is not None
    assert [s["id"] for s in bloc["liste"]] == ["bonne"] and bloc["total"] == 1 and bloc["illisibles"] == 3  # 2 du producteur + 1


def test_les_comptes_du_producteur_passent_et_un_compte_qui_n_est_pas_un_entier_devient_null(monde: SimpleNamespace) -> None:
    _ecrire(monde, interroges=12, echecs=4)
    bloc = _bloc()
    assert bloc is not None and (bloc["interroges"], bloc["echecs"]) == (12, 4)
    for faux in ("3", 2.5, True, -1, None):
        _ecrire(monde, interroges=faux, echecs=faux)
        bloc = _bloc()
        assert bloc is not None and (bloc["interroges"], bloc["echecs"]) == (None, None), faux


def test_un_titre_est_coupe_en_unites_utf16_comme_le_site_les_compte(monde: SimpleNamespace) -> None:
    """150 emoji font 300 unités : le site refuserait le résumé entier à 200 (bord_propre, R-8)."""
    _ecrire(monde, liste=[_entree("a", 3, "😀" * 150), _entree("b", 4, "x" * 300)])
    bloc = _bloc()
    assert bloc is not None
    assert [len(s["titre"].encode("utf-16-le")) // 2 for s in bloc["liste"]] == [200, 200]
    assert bloc["liste"][0]["titre"] == "😀" * 100


def test_un_identifiant_trop_long_est_coupe_a_cent_vingt_unites(monde: SimpleNamespace) -> None:
    _ecrire(monde, liste=[_entree("i" * 200, 3)])
    bloc = _bloc()
    assert bloc is not None and bloc["liste"][0]["id"] == "i" * 120


# --- « relancée » : l'état des sorties annoncées ----------------------------------------------------------------------------

def test_relancee_dit_oui_ou_non_selon_l_etat_et_null_si_l_etat_est_illisible(monde: SimpleNamespace) -> None:
    _ecrire(monde, liste=[_entree("ubm-0100", 3), _entree("ubm-0101", 4)])
    etat = monde.tmp / "output" / "pipeline" / "sorties-annoncees.json"
    assert [s["relancee"] for s in _bloc()["liste"]] == [False, False]  # pas d'état : état vide, rien de relancé
    _json(etat, {"relancees": [f"{SOURCE}/ubm-0101", "autre-source/ubm-0100"]})
    assert [s["relancee"] for s in _bloc()["liste"]] == [False, True]  # la clé est « source/id », pas l'id seul
    etat.write_text("{pas du json", encoding="utf-8")
    assert [s["relancee"] for s in _bloc()["liste"]] == [None, None]


# --- La fixture que le site relit (F1, F13) -------------------------------------------------------------------------------------

def test_la_fixture_du_depot_est_ce_que_le_vrai_code_ecrit_en_octets_lf(monde: SimpleNamespace) -> None:
    _produire(monde)
    _json(monde.tmp / "output" / "pipeline" / "sorties-annoncees.json", {"relancees": [f"{SOURCE}/ubm-0101"]})
    attendu = octets(faire(monde, env=ALLUME))
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE_SORTIES.write_bytes(attendu)
    assert b"\r" not in attendu
    assert FIXTURE_SORTIES.read_bytes() == attendu
    assert common.OUTPUT_DIR == monde.tmp / "output"  # le monde d'essai, pas le vrai dossier de sortie
