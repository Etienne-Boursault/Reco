"""Les blocs `liensMorts` et `graphies` du résumé du `/bord` : `tools/bord_contenu.py` (BV-4a, T8, plan § 2, R-5, R-10, Q-B4a-5).

Le rapport de liens est écrit comme le fait `verifier_liens` (le vrai `rapporter`, puis `json.dumps(rapport.__dict__)` : F1, aucune
forme écrite à la main) ; le registre des graphies, dans le dossier isolé par `conftest` (`graphies._dossier`). La forme des blocs est
comparée aux clés de `tests/fixtures/bord/resume-exemple.json` (écrit par le site) ; T9 les passera à `validerResume`.
"""
from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

import bord_contenu
import bord_resume
import date_sortie
from bord_contenu import lire_graphies, lire_liens
from link_check import ProbeResult
from verifier_liens import rapporter

RACINE = Path(__file__).resolve().parent
EXEMPLE = json.loads((RACINE / "fixtures" / "bord" / "resume-exemple.json").read_text(encoding="utf-8"))
MAINTENANT = datetime(2026, 12, 8, 10, 0, tzinfo=UTC)  # le 8 à Paris


def ecrire_rapport(dossier: Path, date: str, *, morts: dict[str, tuple[str, list[str]]] | None = None, vivants: int = 3,
                   inconnus: int = 0, deja: set[str] | None = None) -> Path:
    """`liens-<date>.json` tel que `verifier_liens externes` l'écrit : le vrai `rapporter`, le même `json.dumps`."""
    morts = morts or {}
    resultats = {url: ProbeResult("dead", reponse) for url, (reponse, _) in morts.items()}
    resultats.update({f"https://vivant.example.org/{i}": ProbeResult("alive", "HTTP 200") for i in range(vivants)})
    # Un seul site : `inconnus_par_site` compte par site, et `inconnus` du bloc est la somme (3 liens, 1 site : 3, pas 1).
    resultats.update({f"https://inconnu.example.org/{i}": ProbeResult("unknown", "délai") for i in range(inconnus)})
    rapport = rapporter(resultats, {}, {url: ids for url, (_, ids) in morts.items()}, deja or set())
    rapport.date = date
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"liens-{date}.json"
    chemin.write_text(json.dumps(rapport.__dict__, ensure_ascii=False, indent=1), encoding="utf-8")
    return chemin


@pytest.fixture
def sortie(tmp_path: Path) -> Path:
    return tmp_path / "liens"


def liens(sortie: Path, **plus: Any) -> dict[str, Any] | None:
    return lire_liens(sortie, maintenant=plus.pop("maintenant", MAINTENANT), **plus)


def annonce_un_bouton(monkeypatch: pytest.MonkeyPatch) -> None:
    """Un défaut de code : le résumé annonce un bouton « retirer » alors que `bord_resume` ne l'a pas permis (garde C6)."""
    vrai = bord_resume.lire_liens

    class Tout:  # toute adresse est portée : seul le défaut de code (le bouton annoncé) est visé
        def __contains__(self, _x: object) -> bool:
            return True
    monkeypatch.setattr(bord_resume, "lire_liens", lambda *a, **k: vrai(*a, **{**k, "retirer": True, "portees": Tout()}))


# --- liensMorts : la forme --------------------------------------------------------------------------------------

def test_la_forme_du_bloc_est_celle_du_temoin_du_site(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={"https://mort.example.org/a": ("HTTP 404", ["ubm-1", "ubm-2"])})
    bloc = liens(sortie, titres={"ubm-1": "Un film"})
    temoin = EXEMPLE["liensMorts"]
    assert set(bloc) == set(temoin)
    assert set(bloc["liste"][0]) == set(temoin["liste"][0])
    assert set(bloc["liste"][0]["recos"]) == set(temoin["liste"][0]["recos"])
    assert set(bloc["liste"][0]["recos"]["liste"][0]) == set(temoin["liste"][0]["recos"]["liste"][0])


def test_les_comptes_viennent_du_rapport(sortie: Path) -> None:
    morts = {"https://a.example.org/": ("HTTP 404", ["r1"]), "https://b.example.org/": ("HTTP 410", [])}
    ecrire_rapport(sortie, "2026-12-04", morts=morts, vivants=5, inconnus=3, deja={"https://a.example.org/"})
    bloc = liens(sortie)
    assert (bloc["date"], bloc["morts"], bloc["nouveaux"], bloc["inconnus"], bloc["vivants"]) == ("2026-12-04", 2, 1, 3, 5)
    ligne = bloc["liste"][0]
    assert ligne["url"] == "https://a.example.org/" and ligne["reponse"] == "HTTP 404"
    assert ligne["recos"] == {"liste": [{"id": "r1", "titre": None}], "total": 1}


# --- Q-B4a-5 : le bouton, interrupteur coupé ou allumé (BV-4b-1, T6) -----------------------------------------------------

def test_sans_la_permission_de_l_appelant_aucun_lien_n_est_retirable(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={f"https://m{i}.example.org/": ("HTTP 404", ["r"]) for i in range(4)})
    bloc = liens(sortie)
    assert len(bloc["liste"]) == 4
    assert all(ligne["retirable"] is False for ligne in bloc["liste"])
    assert all(ligne["raison"] is None for ligne in bloc["liste"])


def test_une_permission_refusee_par_l_appelant_l_emporte_meme_pour_un_lien_que_la_regle_accepterait(sortie: Path) -> None:
    """BV-4b-1, mutation P183 : l'adresse a une reco et une carte qui la porte (la règle de `bord_clics` dit oui) ; seul `retirer=False` la refuse."""
    morts = {"https://a.example.org/": ("HTTP 404", ["r1"])}
    ecrire_rapport(sortie, "2026-12-04", morts=morts)
    assert liens(sortie, portees=set(morts))["liste"][0]["retirable"] is False
    assert liens(sortie, retirer=True, portees=set(morts))["liste"][0]["retirable"] is True


def test_les_morts_du_rapport_ne_gardent_que_des_ids_de_reco_non_vides() -> None:
    """BV-4b-1, mutation P189 : un rapport à la main (ou d'une autre version) peut porter un id vide ou qui n'est pas un texte."""
    rapport = {"morts": {"https://a.example.org/": {"recos": ["", 5, None, "r1"]}, "": {"recos": ["r2"]}, "https://b.example.org/": {"recos": []}}}
    assert bord_contenu.morts_du_rapport(rapport) == {"https://a.example.org/": ["r1"], "https://b.example.org/": []}


def test_allume_un_lien_que_la_regle_de_bord_clics_accepte_a_son_bouton(sortie: Path) -> None:
    morts = {"https://a.example.org/": ("HTTP 404", ["r1"]), "https://b.example.org/": ("HTTP 404", []),
             "ftp://c.example.org/x": ("HTTP 404", ["r2"])}
    ecrire_rapport(sortie, "2026-12-04", morts=morts)
    bloc = liens(sortie, retirer=True, portees=set(morts))
    # Une adresse avec une reco, de forme acceptée par le clic : retirable. Sans reco, ou refusée par le clic : non.
    assert {ligne["url"]: ligne["retirable"] for ligne in bloc["liste"]} == {
        "https://a.example.org/": True, "https://b.example.org/": False, "ftp://c.example.org/x": False}
    # La `raison` du site est un énuméré (`a-la-main`, `tmdb`, `sans-page`) : le texte de la règle aurait fait refuser tout le résumé.
    assert all(ligne["raison"] is None for ligne in bloc["liste"])


def test_une_adresse_deja_ecartee_n_est_plus_listee_et_morts_la_compte_encore(sortie: Path) -> None:
    morts = {"https://a.example.org/": ("HTTP 404", ["r1"]), "https://ecartee.example.org/": ("HTTP 404", ["r2"]),
             "https://c.example.org/": ("HTTP 404", ["r3"])}
    ecrire_rapport(sortie, "2026-12-04", morts=morts)
    bloc = liens(sortie, retirer=True, ecartees={"https://ecartee.example.org/"}, portees=set(morts))
    assert [ligne["url"] for ligne in bloc["liste"]] == ["https://a.example.org/", "https://c.example.org/"]
    assert bloc["morts"] == 3 and len(bloc["liste"]) == 2  # F8 : le compte diffère de la longueur de la liste
    assert all(ligne["retirable"] is True for ligne in bloc["liste"])


def test_les_adresses_ecartees_ne_prennent_pas_de_place_dans_les_vingt_de_la_liste(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={f"https://m{i:02d}.example.org/": ("HTTP 404", ["r"]) for i in range(25)})
    bloc = liens(sortie, retirer=True, ecartees={f"https://m{i:02d}.example.org/" for i in range(5)})
    assert [ligne["url"] for ligne in bloc["liste"]][:2] == ["https://m05.example.org/", "https://m06.example.org/"]
    assert len(bloc["liste"]) == 20 and bloc["morts"] == 25


# --- Âge du rapport -----------------------------------------------------------------------------------------------

@pytest.mark.parametrize(("date", "age", "ancien"), [
    ("2026-12-08", 0, False), ("2026-12-01", 7, False), ("2026-11-30", 8, False), ("2026-11-29", 9, True),
    ("2026-12-09", 0, False),  # un rapport daté de demain (horloge en retard) vaut 0 jour, jamais un âge négatif
])
def test_l_age_se_compte_en_jours_de_paris_et_au_dela_de_huit_il_est_ancien(sortie: Path, date: str, age: int, ancien: bool) -> None:
    ecrire_rapport(sortie, date)
    bloc = liens(sortie)
    assert (bloc["age"], bloc["ancien"]) == (age, ancien)


def test_a_minuit_passe_a_paris_le_jour_a_deja_change(sortie: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Le poste n'a pas `tzdata` (`jour_a_paris` y retombe sur UTC) : Paris en hiver, UTC+1, comme `test_date_sortie`.
    monkeypatch.setattr(date_sortie, "ZoneInfo", lambda nom: timezone(timedelta(hours=1)))
    ecrire_rapport(sortie, "2026-11-29")
    # 23 h 30 UTC le 7 = minuit 30 à Paris le 8 : 9 jours (en UTC, 8 jours et pas ancien).
    assert liens(sortie, maintenant=datetime(2026, 12, 7, 23, 30, tzinfo=UTC))["ancien"] is True


# --- Plafonds et totaux (F8) ---------------------------------------------------------------------------------------

def test_plus_de_vingt_liens_la_liste_est_coupee_et_morts_dit_le_vrai_nombre(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={f"https://m{i:02d}.example.org/": ("HTTP 404", []) for i in range(27)})
    bloc = liens(sortie)
    assert len(bloc["liste"]) == bord_contenu.LIENS_MAX == 20
    assert bloc["morts"] == 27
    assert bloc["liste"][0]["url"] == "https://m00.example.org/"


def test_plus_de_cinq_recos_la_liste_est_coupee_et_le_total_dit_le_vrai_nombre(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={"https://m.example.org/": ("HTTP 404", [f"r{i}" for i in range(7)])})
    recos = liens(sortie)["liste"][0]["recos"]
    assert [r["id"] for r in recos["liste"]] == ["r0", "r1", "r2", "r3", "r4"]
    assert recos["total"] == 7


def test_une_ligne_sans_adresse_est_ecartee_et_morts_garde_le_compte_du_rapport(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={"": ("HTTP 404", []), "https://m.example.org/": ("HTTP 404", [])})
    bloc = liens(sortie)
    assert [ligne["url"] for ligne in bloc["liste"]] == ["https://m.example.org/"]
    assert bloc["morts"] == 2


# --- Les textes (R-5, R-10) ------------------------------------------------------------------------------------------

def test_l_adresse_est_coupee_a_500_mais_jamais_filtree(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={"http://studio.local/x" + "y" * 600: ("HTTP 404", []), "http://10.0.0.1/": ("HTTP 404", [])})
    adresses = [ligne["url"] for ligne in liens(sortie)["liste"]]
    assert adresses == ["http://10.0.0.1/", "http://studio.local/x" + "y" * (500 - len("http://studio.local/x"))]


def test_la_reponse_est_coupee_a_60_et_filtree(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={
        "https://a.example.org/": ("connexion refusée par 10.0.0.1", []),
        "https://b.example.org/": ("x" * 100, []),
        "https://c.example.org/": ("", [])})
    reponses = [ligne["reponse"] for ligne in liens(sortie)["liste"]]
    assert reponses == ["inconnue", "x" * 60, "inconnue"]


def test_le_titre_d_une_reco_est_coupe_a_200_et_jamais_filtre(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={"https://m.example.org/": ("HTTP 404", ["a", "b", "c", "d"])})
    titres = {"a": "Studio.local", "b": "10.0.0.1", "c": "t" * 300}  # « d » n'a pas de titre
    assert [r["titre"] for r in liens(sortie, titres=titres)["liste"][0]["recos"]["liste"]] == ["Studio.local", "10.0.0.1", "t" * 200, None]


def test_l_identifiant_d_une_reco_est_coupe_a_120(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-12-04", morts={"https://m.example.org/": ("HTTP 404", ["i" * 300])})
    assert liens(sortie)["liste"][0]["recos"]["liste"][0]["id"] == "i" * 120


# --- Le rapport : lequel, et quand il manque (F4, F22) ---------------------------------------------------------------

def test_le_dernier_rapport_est_choisi_par_la_date_de_son_nom(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-11-23", vivants=1)
    ecrire_rapport(sortie, "2026-12-01", vivants=2)
    ecrire_rapport(sortie, "2026-11-30", vivants=9)
    (sortie / "liens-2026-12-07.md").write_text("pas un rapport", encoding="utf-8")
    (sortie / "liens-brouillon.json").write_text("{", encoding="utf-8")
    assert liens(sortie)["vivants"] == 2


def test_sans_rapport_le_bloc_est_inconnu_et_le_journal_le_dit(sortie: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING, logger="reco.bord_contenu"):
        assert liens(sortie) is None  # pas de dossier
        sortie.mkdir()
        assert liens(sortie) is None  # un dossier vide
    assert len([r for r in caplog.records if "rapport" in r.getMessage()]) == 2


@pytest.mark.parametrize("brut", [
    "{", "[]", "{}",
    '{"date": "2026-12-04", "morts": [], "inconnus_par_site": {}, "vivants": 1, "nouveaux": []}',
    '{"date": "pas un jour", "morts": {}, "inconnus_par_site": {}, "vivants": 1, "nouveaux": []}',
    '{"date": "2026-12-04", "morts": {}, "inconnus_par_site": {}, "vivants": "3", "nouveaux": []}',
    '{"date": "2026-12-04", "morts": {}, "inconnus_par_site": {"a.example.org": true}, "vivants": 1, "nouveaux": []}',
    '{"date": "2026-12-04", "morts": {"https://m.example.org/": "HTTP 404"}, "inconnus_par_site": {}, "vivants": 1, "nouveaux": []}',
])
def test_un_rapport_illisible_est_inconnu_et_jamais_vide(sortie: Path, caplog: pytest.LogCaptureFixture, brut: str) -> None:
    sortie.mkdir()
    (sortie / "liens-2026-12-04.json").write_text(brut, encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="reco.bord_contenu"):
        assert liens(sortie) is None
    assert any("illisible" in r.getMessage() for r in caplog.records)


def test_le_dernier_rapport_illisible_ne_se_remplace_pas_par_un_plus_vieux(sortie: Path) -> None:
    ecrire_rapport(sortie, "2026-11-23")
    (sortie / "liens-2026-12-01.json").write_text("{", encoding="utf-8")
    assert liens(sortie) is None


# --- graphies -----------------------------------------------------------------------------------------------------------

def registre(tmp_path: Path, contenu: Any) -> None:
    chemin = tmp_path / "graphies" / "registre.json"  # `conftest` : `graphies._dossier` isolé sous tmp_path
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu), encoding="utf-8")


def test_la_forme_des_graphies_est_celle_du_temoin_du_site(tmp_path: Path) -> None:
    registre(tmp_path, {"entrees": [{"fausse": "a", "juste": "b", "vu": 2}]})
    bloc = lire_graphies()
    assert set(bloc) == set(EXEMPLE["graphies"]) and set(bloc["plusVues"][0]) == set(EXEMPLE["graphies"]["plusVues"][0])


def test_les_cinq_graphies_les_plus_vues_le_total_et_les_ecartees(tmp_path: Path) -> None:
    registre(tmp_path, {"entrees": [{"fausse": f"f{k}", "juste": f"j{k}", "vu": k} for k in range(7)] + [{"fausse": "mal", "juste": ""}]})
    bloc = lire_graphies()
    assert (bloc["total"], bloc["ecartees"]) == (7, 1)
    assert [g["fausse"] for g in bloc["plusVues"]] == ["f6", "f5", "f4", "f3", "f2"]
    assert bloc["plusVues"][0] == {"fausse": "f6", "juste": "j6", "vu": 6}


def test_a_egalite_l_ordre_est_alphabetique(tmp_path: Path) -> None:
    registre(tmp_path, {"entrees": [{"fausse": "b", "juste": "x", "vu": 2}, {"fausse": "a", "juste": "x", "vu": 2}]})
    assert [g["fausse"] for g in lire_graphies()["plusVues"]] == ["a", "b"]


def test_sans_registre_il_n_y_a_aucune_graphie_et_c_est_une_mesure(tmp_path: Path) -> None:
    assert lire_graphies() == {"total": 0, "ecartees": 0, "plusVues": []}


@pytest.mark.parametrize("brut", ["{", '{"entrees": 3}', "[]"])
def test_un_registre_illisible_est_inconnu_et_non_vide(tmp_path: Path, caplog: pytest.LogCaptureFixture, brut: str) -> None:
    registre(tmp_path, brut)
    with caplog.at_level(logging.WARNING, logger="reco.bord_contenu"):
        assert lire_graphies() is None
    assert any("graphies" in r.getMessage() for r in caplog.records)


def test_les_titres_des_graphies_sont_coupes_a_200_et_jamais_filtres(tmp_path: Path) -> None:
    registre(tmp_path, {"entrees": [
        {"fausse": "Studio.local", "juste": "10.0.0.1", "vu": 3},
        {"fausse": "f" * 300, "juste": "/home/x/j", "vu": 2}]})
    a, b = lire_graphies()["plusVues"]
    assert (a["fausse"], a["juste"]) == ("Studio.local", "10.0.0.1")
    assert (b["fausse"], b["juste"]) == ("f" * 200, "/home/x/j")


def test_un_compte_hors_des_bornes_du_site_est_ramene_a_son_maximum(tmp_path: Path) -> None:
    registre(tmp_path, {"entrees": [{"fausse": "a", "juste": "b", "vu": 10 ** 12}]})
    assert lire_graphies()["plusVues"][0]["vu"] == 1_000_000_000
