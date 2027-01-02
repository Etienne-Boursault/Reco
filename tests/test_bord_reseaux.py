"""Le bloc `reseaux` du résumé du `/bord` et la case « commentaire YouTube » : `tools/bord_reseaux.py` (BV-4b-1, T5).

Le monde d'essai est un petit corpus sous `tmp_path` : des fiches d'épisode `yt-…` datées, un registre du publieur écrit à la
main sous la forme que `bord_publication` lit (`deja-publies.json`), un `reseaux.json` sous `output/bord`.
La forme du bloc, elle, est jouée par le site : `tests/test_bord_resume.py` écrit la fixture, `tests/bord/resumeChaine.test.ts`
la passe à `validerResume` (F1).
"""
from __future__ import annotations

import json
import logging
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import filelock
import pytest

import bord_clics as bc
import bord_reseaux
import common
import reseaux_episode
import review_lock
from bord_publication import Publication

SOURCE = "un-bon-moment"
MAINTENANT = datetime(2026, 12, 9, 10, 0, tzinfo=UTC)
CINQ = ("instagram", "threads", "spotify", "deezer", "senscritique")


def _json(chemin: Path, donnees: Any) -> None:
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(donnees, ensure_ascii=False), encoding="utf-8")


def _fiche(tmp: Path, guid: str, date: str, titre: str = "S6-E1 un épisode") -> None:
    _json(tmp / "episodes" / SOURCE / f"{common.slugify(guid)}.json", {"guid": guid, "date": date, "title": titre})


def _publie(*guids: str) -> Publication:
    return Publication(frozenset(guids), {}, ())


@pytest.fixture
def monde(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    for nom, dossier in (("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"), ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    monkeypatch.delenv("RECO_BORD_DIR", raising=False)
    monkeypatch.setattr(reseaux_episode, "PUBLIES", tmp_path / "data" / "reseaux_publies.json")  # jamais le fichier du dépôt
    for i, jour in enumerate(("01", "08", "15", "22", "29"), start=1):  # E1 à E5, du plus ancien au plus récent
        _fiche(tmp_path, f"yt-e{i}", f"2026-11-{jour}", f"S6-E{i} épisode {i}")
    return SimpleNamespace(tmp=tmp_path, bord=tmp_path / "output" / "bord")


def _reco(monde: SimpleNamespace, guid: str, numero: str, titre: str, **plus: Any) -> None:
    _json(monde.tmp / "recos" / SOURCE / f"{numero}.json",
          {"id": f"ubm-{numero}", "title": titre, "episodeGuid": guid, "status": "validated", "kind": "reco", **plus})


def bloc(m: SimpleNamespace, publication: Publication | None) -> dict[str, Any] | None:
    return bord_reseaux.construire_bloc(SOURCE, publication=publication)


# --- Les épisodes montrés : les trois derniers publiés au registre du publieur ---------------------------------------------

def test_les_trois_derniers_publies_du_registre_viennent_du_plus_recent_au_plus_ancien(monde: SimpleNamespace) -> None:
    r = bloc(monde, _publie("yt-e1", "yt-e2", "yt-e3", "yt-e4"))
    assert r is not None
    assert [(e["guid"], e["titre"]) for e in r["episodes"]] == [
        ("yt-e4", "S6-E4 épisode 4"), ("yt-e3", "S6-E3 épisode 3"), ("yt-e2", "S6-E2 épisode 2")]


def test_un_episode_pas_publie_au_registre_n_est_pas_montre_meme_le_plus_recent(monde: SimpleNamespace) -> None:
    r = bloc(monde, _publie("yt-e1", "yt-e2"))  # E3 à E5 existent mais le publieur ne les a pas publiés
    assert r is not None and [e["guid"] for e in r["episodes"]] == ["yt-e2", "yt-e1"]


def test_une_fiche_illisible_ne_fait_pas_dire_son_avertissement_par_le_bloc_reseaux(monde: SimpleNamespace,
                                                                                  caplog: pytest.LogCaptureFixture) -> None:
    """BV-4b-1, mutation P178 : le bloc `episode` du même résumé dit déjà la fiche illisible ; le bloc `reseaux` la saute sans la redire."""
    (monde.tmp / "episodes" / SOURCE / "yt-e5.json").write_text("{pas du json", encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        r = bloc(monde, _publie("yt-e3", "yt-e5"))
    assert r is not None and [e["guid"] for e in r["episodes"]] == ["yt-e3"]
    assert caplog.messages == []


def test_publie_se_lit_au_registre_du_publieur_jamais_a_l_etat_de_la_chaine(monde: SimpleNamespace) -> None:
    # `state["published"]` n'est pas rempli par la V2 (plan de BV-4b § 1) : un état qui dirait « publié » ne compte pas.
    _json(monde.tmp / "output" / "pipeline" / f"{SOURCE}.json", {"published": ["yt-e5", "yt-e4"]})
    r = bloc(monde, _publie("yt-e1"))
    assert r is not None and [e["guid"] for e in r["episodes"]] == ["yt-e1"]


def test_sans_episode_publie_le_bloc_est_une_liste_vide_pas_null(monde: SimpleNamespace) -> None:
    assert bloc(monde, _publie()) == {"episodes": []}


def test_un_registre_du_publieur_illisible_met_le_bloc_a_null_et_le_dit(monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        assert bloc(monde, Publication(None, {}, None)) is None
        assert bloc(monde, None) is None
    assert "registre" in caplog.text  # « inconnu » n'est pas « rien publié » (F4)


# --- Les six réseaux ------------------------------------------------------------------------------------------------

# Les cinq autres réseaux se lisent dans `reseaux_publies.json` : la table de l'en-tête du module, une ligne de test par état (F10).

INSTA = "https://www.instagram.com/unebonnere.co/p/Dg0Cc9UiKOZ/"
THREADS = "https://www.threads.com/@unebonnere.co/post/Dg0CpeCCHYO"
RIEN = {"etat": "pas-enregistre", "lien": None, "date": None}


def _posts(monde: SimpleNamespace, contenu: Any) -> dict[str, Any]:
    """Les cinq réseaux de l'épisode `yt-e5`, `contenu` écrit dans `reseaux_publies.json` (un texte tel quel, sinon en JSON)."""
    chemin = monde.tmp / "data" / "reseaux_publies.json"
    if isinstance(contenu, str):
        chemin.parent.mkdir(parents=True, exist_ok=True)
        chemin.write_text(contenu, encoding="utf-8")
    elif contenu is not None:
        _json(chemin, contenu)
    r = bloc(monde, _publie("yt-e5"))
    assert r is not None and r["episodes"][0]["youtube"]["etat"] == "a-faire"  # le bloc reste rendu dans tous les états
    return {reseau: r["episodes"][0][reseau] for reseau in CINQ}


@pytest.mark.parametrize("contenu", [None, {}, {"yt-e4": {"instagram": INSTA, "titres": 3}}], ids=["absent", "vide", "autre-episode"])
def test_sans_rien_d_enregistre_les_cinq_reseaux_sont_pas_enregistres_en_silence(monde: SimpleNamespace, contenu: Any,
                                                                               caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        assert _posts(monde, contenu) == {reseau: RIEN for reseau in CINQ}
    assert caplog.messages == []


@pytest.mark.parametrize("contenu", ["{pas du json", "[]", '{"yt-e5": []}'], ids=["illisible", "pas-un-objet", "entree-pas-un-objet"])
def test_un_reseaux_publies_illisible_ne_retire_pas_le_bloc_et_le_dit(monde: SimpleNamespace, contenu: str,
                                                                     caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        assert _posts(monde, contenu) == {reseau: RIEN for reseau in CINQ}
    assert "reseaux_publies.json" in caplog.text


def test_un_episode_enregistre_est_fait_avec_ses_adresses_et_la_date_de_l_entree(monde: SimpleNamespace) -> None:
    le = "2026-12-11T00:00:00+00:00"
    fait = {"etat": "fait", "lien": None, "date": le}
    assert _posts(monde, {"yt-e5": {"date": "2026-12-11", "instagram": INSTA, "threads": THREADS, "titres": 4, "oeuvres": 5}}) == {
        "instagram": {"etat": "fait", "lien": INSTA, "date": le}, "threads": {"etat": "fait", "lien": THREADS, "date": le},
        "spotify": fait, "deezer": fait, "senscritique": fait}


def test_un_zero_compte_et_chaque_champ_ne_vaut_que_pour_ses_reseaux(monde: SimpleNamespace) -> None:
    sans_date = {"etat": "fait", "lien": None, "date": None}
    assert _posts(monde, {"yt-e5": {"titres": 0}}) == {"instagram": RIEN, "threads": RIEN, "spotify": sans_date, "deezer": sans_date,
                                                       "senscritique": RIEN}
    assert _posts(monde, {"yt-e5": {"oeuvres": 0}}) == {"instagram": RIEN, "threads": RIEN, "spotify": RIEN, "deezer": RIEN,
                                                        "senscritique": sans_date}


@pytest.mark.parametrize("valeur", [
    "http://www.instagram.com/p/a/", "javascript:alert(1)", "https://www.instagram.com/p/a b/", "https://www.instagram.com/p/a\u00a0b/",
    "https://moi:secret@www.instagram.com/p/a/", "https://[::1/p", "https:///p/a/", "https://1.2.3.999/p",
    "https://www.instagram.com:99999/p", "https://www.instagram.com/" + "x" * 475, "https://xn--a.com/p", "", 42, None])
def test_une_adresse_que_le_site_refuserait_n_est_pas_enregistree(monde: SimpleNamespace, valeur: Any) -> None:
    assert _posts(monde, {"yt-e5": {"date": "2026-12-11", "instagram": valeur, "threads": valeur}}) == {reseau: RIEN for reseau in CINQ}


def test_une_adresse_de_500_unites_tout_juste_est_gardee(monde: SimpleNamespace) -> None:
    lien = "https://www.instagram.com/" + "x" * 474
    assert len(lien) == 500
    assert _posts(monde, {"yt-e5": {"instagram": lien}})["instagram"] == {"etat": "fait", "lien": lien, "date": None}


@pytest.mark.parametrize("valeur", [True, "3", 1.5, None])
def test_un_compte_qui_n_est_pas_un_entier_n_est_pas_enregistre(monde: SimpleNamespace, valeur: Any) -> None:
    assert _posts(monde, {"yt-e5": {"date": "2026-12-11", "titres": valeur, "oeuvres": valeur}}) == {reseau: RIEN for reseau in CINQ}


@pytest.mark.parametrize("date", ["hier", "2026-02-31", "2026-12-11T10:00:00", 20261211, None])
def test_une_date_que_le_site_refuserait_vaut_null_sans_perdre_le_fait(monde: SimpleNamespace, date: Any) -> None:
    assert _posts(monde, {"yt-e5": {"date": date, "instagram": INSTA}})["instagram"] == {"etat": "fait", "lien": INSTA, "date": None}


def test_un_episode_pas_coche_est_a_faire_avec_le_commentaire_a_poster(monde: SimpleNamespace) -> None:
    _reco(monde, "yt-e5", "0001", "Paranormal Activity")
    _reco(monde, "yt-e4", "0002", "Autre épisode")
    e = bloc(monde, _publie("yt-e5"))["episodes"][0]  # type: ignore[index]
    assert e["youtube"] == {"etat": "a-faire", "lien": None, "date": None}
    assert "Paranormal Activity" in e["commentaire"] and "Autre épisode" not in e["commentaire"]


def test_un_episode_coche_est_fait_avec_la_date_de_la_case_et_sans_commentaire(monde: SimpleNamespace) -> None:
    # Mutation (F6) : l'état « a-faire » rendu sur un épisode déjà coché rend ce test rouge.
    _json(monde.bord / "reseaux.json", {"yt-e5": {"youtube": "2026-12-08T09:30:00+00:00"}})
    _reco(monde, "yt-e5", "0001", "Paranormal Activity")
    e = bloc(monde, _publie("yt-e5", "yt-e4"))["episodes"][0]  # type: ignore[index]
    assert e["youtube"] == {"etat": "fait", "lien": None, "date": "2026-12-08T09:30:00+00:00"}
    assert e["commentaire"] is None


def test_la_case_d_un_autre_episode_ne_coche_pas_celui_ci(monde: SimpleNamespace) -> None:
    _json(monde.bord / "reseaux.json", {"yt-e4": {"youtube": "2026-12-08T09:30:00+00:00"}})
    r = bloc(monde, _publie("yt-e5", "yt-e4"))
    assert r is not None and [e["youtube"]["etat"] for e in r["episodes"]] == ["a-faire", "fait"]


def test_une_case_a_la_date_illisible_reste_faite_avec_une_date_nulle(monde: SimpleNamespace) -> None:
    _json(monde.bord / "reseaux.json", {"yt-e5": {"youtube": "hier"}})
    e = bloc(monde, _publie("yt-e5"))["episodes"][0]  # type: ignore[index]
    assert e["youtube"] == {"etat": "fait", "lien": None, "date": None}


def test_un_commentaire_coupe_a_4000_unites_et_une_panne_de_lecture_le_met_a_null(monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    for i in range(60):
        _reco(monde, "yt-e5", f"{i:04d}", "Une œuvre au titre assez long pour remplir un commentaire " * 2, creator="Quelqu'un de très connu")
    long = bloc(monde, _publie("yt-e5"))["episodes"][0]["commentaire"]  # type: ignore[index]
    assert 3000 < len(long.encode("utf-16-le")) // 2 <= 4000
    (monde.tmp / "recos" / SOURCE / "0007.json").write_text("{pas du json", encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        e = bloc(monde, _publie("yt-e5"))["episodes"][0]  # type: ignore[index]
    assert e["commentaire"] is None and e["youtube"]["etat"] == "a-faire"  # le bloc reste, le texte est « inconnu »
    assert "commentaire" in caplog.text


# --- Un guid que le clic refuserait est écarté avant tout (constat 7) -------------------------------------------------------

@pytest.mark.parametrize("guid", ["yt-sale\x07", "yt-" + "x" * 118])
def test_un_guid_que_cible_valide_refuse_est_ecarte_du_bloc_et_le_reste_part(monde: SimpleNamespace, guid: str, caplog: pytest.LogCaptureFixture) -> None:
    # Mutation (F6) : garder ce guid fait refuser le résumé entier par le site (`boutonAcceptable`), donc figer le tableau.
    assert not bc.cible_valide(bc.YOUTUBE, guid)
    _fiche(monde.tmp, guid, "2026-11-30")
    with caplog.at_level(logging.WARNING):
        r = bloc(monde, _publie("yt-e5", guid))
    assert r is not None and [e["guid"] for e in r["episodes"]] == ["yt-e5"]
    assert "écarté" in caplog.text


def test_un_guid_de_120_unites_passe(monde: SimpleNamespace) -> None:
    guid = "yt-" + "x" * 117
    assert bc.cible_valide(bc.YOUTUBE, guid)
    _fiche(monde.tmp, guid, "2026-11-30")
    r = bloc(monde, _publie(guid))
    assert r is not None and [e["guid"] for e in r["episodes"]] == [guid]


# --- `reseaux.json` illisible : le bloc est inconnu, jamais « rien coché » (F4, constat 7) ----------------------------------

@pytest.mark.parametrize("contenu", ["{pas du json", "[]", '{"yt-e5": ["youtube"]}', '{"yt-e5": {"youtube": 3}}'])
def test_un_reseaux_json_illisible_ou_de_forme_fausse_met_le_bloc_a_null_et_le_dit(monde: SimpleNamespace, contenu: str,
                                                                                caplog: pytest.LogCaptureFixture) -> None:
    monde.bord.mkdir(parents=True)
    (monde.bord / "reseaux.json").write_text(contenu, encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        assert bloc(monde, _publie("yt-e5")) is None
    assert "reseaux.json" in caplog.text


def test_sans_reseaux_json_rien_n_est_coche(monde: SimpleNamespace) -> None:
    e = bloc(monde, _publie("yt-e5"))["episodes"][0]  # type: ignore[index]
    assert e["youtube"]["etat"] == "a-faire"


def test_le_dossier_de_reseaux_json_est_celui_du_service_bord(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    ailleurs = monde.tmp / "ailleurs"
    _json(ailleurs / "reseaux.json", {"yt-e5": {"youtube": "2026-12-08T09:30:00+00:00"}})
    monkeypatch.setenv("RECO_BORD_DIR", str(ailleurs))
    assert bloc(monde, _publie("yt-e5"))["episodes"][0]["youtube"]["etat"] == "fait"  # type: ignore[index]


# --- Cocher la case : sous verrou, atomique, octets LF, relue juste avant d'écrire (F17, F13) ---------------------------------

def cocher(m: SimpleNamespace, guid: str = "yt-e5", **plus: Any) -> str:
    return bord_reseaux.cocher_youtube(guid, autorises={"yt-e5", "yt-e4"}, maintenant=MAINTENANT, **plus)


def test_cocher_ecrit_la_date_en_octets_lf_et_sans_laisser_de_temporaire(monde: SimpleNamespace) -> None:
    assert cocher(monde) == "ecrit"
    brut = (monde.bord / "reseaux.json").read_bytes()
    assert b"\r" not in brut and brut.endswith(b"}\n")
    assert json.loads(brut) == {"yt-e5": {"youtube": "2026-12-09T10:00:00+00:00"}}
    assert sorted(p.name for p in monde.bord.iterdir() if p.name != "reseaux.lock") == ["reseaux.json"]  # ni `.tmp` : le verrou, lui, dépend du système


def test_cocher_garde_les_autres_cases_et_ne_change_pas_une_date_deja_posee(monde: SimpleNamespace) -> None:
    _json(monde.bord / "reseaux.json", {"yt-e4": {"youtube": "2026-12-01T00:00:00+00:00", "instagram": "2026-12-02T00:00:00+00:00"},
                                         "yt-e5": {"youtube": "2026-12-05T08:00:00+00:00"}})
    avant = (monde.bord / "reseaux.json").read_bytes()
    assert cocher(monde) == "deja"
    assert (monde.bord / "reseaux.json").read_bytes() == avant  # rien n'est réécrit, la date reste celle de la première case
    _json(monde.bord / "reseaux.json", {"yt-e4": {"youtube": "2026-12-01T00:00:00+00:00", "instagram": "2026-12-02T00:00:00+00:00"}})
    assert cocher(monde) == "ecrit"
    assert json.loads((monde.bord / "reseaux.json").read_text(encoding="utf-8")) == {
        "yt-e4": {"youtube": "2026-12-01T00:00:00+00:00", "instagram": "2026-12-02T00:00:00+00:00"},
        "yt-e5": {"youtube": "2026-12-09T10:00:00+00:00"}}


def test_cocher_refuse_un_guid_hors_des_episodes_montres_sans_rien_ecrire(monde: SimpleNamespace) -> None:
    assert cocher(monde, "yt-e1") == "refuse"
    assert not (monde.bord / "reseaux.json").exists()


def test_cocher_refuse_un_guid_que_cible_valide_refuse_meme_s_il_est_autorise(monde: SimpleNamespace) -> None:
    sale = "yt-sale\x07"
    assert bord_reseaux.cocher_youtube(sale, autorises={sale}, maintenant=MAINTENANT) == "refuse"
    assert not (monde.bord / "reseaux.json").exists()


@pytest.mark.parametrize("contenu", ["{pas du json", "[1]"])
def test_cocher_n_ecrase_jamais_un_reseaux_json_illisible(monde: SimpleNamespace, contenu: str) -> None:
    monde.bord.mkdir(parents=True)
    (monde.bord / "reseaux.json").write_text(contenu, encoding="utf-8")
    assert cocher(monde) == "illisible"
    assert (monde.bord / "reseaux.json").read_text(encoding="utf-8") == contenu


def test_cocher_attend_quand_le_verrou_est_pris_et_n_ecrit_rien(monde: SimpleNamespace) -> None:
    monde.bord.mkdir(parents=True)
    with filelock.FileLock(str(monde.bord / "reseaux.lock")):
        assert cocher(monde, attente=0.05) == "verrou"
    assert not (monde.bord / "reseaux.json").exists()


def test_cocher_relit_le_fichier_sous_le_verrou_et_ne_perd_pas_une_case_posee_entre_temps(monde: SimpleNamespace,
                                                                                         monkeypatch: pytest.MonkeyPatch) -> None:
    # F17 : le fichier change entre la lecture du résumé et l'écriture ; la case d'un autre épisode, posée entre-temps, survit.
    lire = bord_reseaux.lire_cases

    def apres_une_ecriture_concurrente(dossier: Path) -> Any:
        if not (dossier / "reseaux.json").exists():
            _json(dossier / "reseaux.json", {"yt-e4": {"youtube": "2026-12-09T09:59:00+00:00"}})
        return lire(dossier)
    monkeypatch.setattr(bord_reseaux, "lire_cases", apres_une_ecriture_concurrente)
    assert cocher(monde) == "ecrit"
    assert json.loads((monde.bord / "reseaux.json").read_text(encoding="utf-8")) == {
        "yt-e4": {"youtube": "2026-12-09T09:59:00+00:00"}, "yt-e5": {"youtube": "2026-12-09T10:00:00+00:00"}}


def test_une_ecriture_refusee_par_la_garde_ou_en_panne_laisse_le_fichier_et_attend(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    _json(monde.bord / "reseaux.json", {"yt-e4": {"youtube": "2026-12-01T00:00:00+00:00"}})
    avant = (monde.bord / "reseaux.json").read_bytes()

    def panne(*_a: Any, **_k: Any) -> None:
        raise OSError("disque plein")
    monkeypatch.setattr(common, "atomic_write_text", panne)
    assert cocher(monde) == "verrou"
    assert (monde.bord / "reseaux.json").read_bytes() == avant


# --- `appliquer` : la table des clics décide, le fichier ne bouge que pour un clic jugé « cocher-youtube » ----------------------

def clic(guid: str, type_: str = bc.YOUTUBE) -> bc.Clic:
    return bc.Clic(bc.empreinte(type_, guid), type_, guid)


def test_appliquer_coche_les_guids_a_faire_remis_et_pas_les_autres(monde: SimpleNamespace) -> None:
    _json(monde.bord / "reseaux.json", {"yt-e4": {"youtube": "2026-12-01T00:00:00+00:00"}})
    b = bloc(monde, _publie("yt-e5", "yt-e4", "yt-e3"))
    remises = [clic("yt-e5"), clic("yt-e4"), clic("yt-e1"), clic("https://x.example/a", bc.RETIRER)]
    assert bord_reseaux.appliquer(remises, b, maintenant=MAINTENANT) == ("ok", True)
    assert json.loads((monde.bord / "reseaux.json").read_text(encoding="utf-8")) == {
        "yt-e4": {"youtube": "2026-12-01T00:00:00+00:00"}, "yt-e5": {"youtube": "2026-12-09T10:00:00+00:00"}}


def test_appliquer_sans_clic_a_appliquer_n_ecrit_rien(monde: SimpleNamespace) -> None:
    b = bloc(monde, _publie("yt-e5"))
    assert bord_reseaux.appliquer([clic("yt-e1")], b, maintenant=MAINTENANT) == ("ok", False)
    assert not (monde.bord / "reseaux.json").exists()


def test_appliquer_dit_l_etat_du_fichier_quand_l_ecriture_attend(monde: SimpleNamespace) -> None:
    b = bloc(monde, _publie("yt-e5"))
    monde.bord.mkdir(parents=True)
    (monde.bord / "reseaux.json").write_text("{pas du json", encoding="utf-8")  # devenu illisible après la lecture du bloc
    assert bord_reseaux.appliquer([clic("yt-e5")], b, maintenant=MAINTENANT) == ("illisible", False)
    assert (monde.bord / "reseaux.json").read_text(encoding="utf-8") == "{pas du json"


# --- BV-4b-1, mutations P170, P171 et P174 (9/12/2026) : trois cas que les tests d'avant ne jouaient pas ---------------------

def test_la_simulation_de_la_case_dit_ecrit_deja_ou_illisible_sans_rien_ecrire(monde: SimpleNamespace) -> None:
    """P170 (constat 5) : la simulation de l'envoi juge comme l'écriture, sinon le résumé jugé n'est pas celui qui s'écrira."""
    assert cocher(monde, ecrire=False) == "ecrit" and not monde.bord.exists()
    _json(monde.bord / "reseaux.json", {"yt-e5": {"youtube": "2026-12-01T00:00:00+00:00"}})
    assert cocher(monde, ecrire=False) == "deja"
    (monde.bord / "reseaux.json").write_text("{pas du json", encoding="utf-8")
    assert cocher(monde, ecrire=False) == "illisible"
    assert (monde.bord / "reseaux.json").read_text(encoding="utf-8") == "{pas du json"


def test_un_refus_de_la_garde_d_ecriture_laisse_le_fichier_et_attend(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    """P171 : la garde d'écriture lève `LockBusy` (une `RuntimeError`, pas une `OSError`) ; elle ne doit pas traverser et mettre le tour en panne."""
    _json(monde.bord / "reseaux.json", {"yt-e4": {"youtube": "2026-12-01T00:00:00+00:00"}})
    avant = (monde.bord / "reseaux.json").read_bytes()

    def refus(*_a: Any, **_k: Any) -> None:
        raise review_lock.LockBusy("écriture refusée")
    monkeypatch.setattr(common, "atomic_write_text", refus)
    assert cocher(monde) == "verrou"
    assert (monde.bord / "reseaux.json").read_bytes() == avant


def test_appliquer_un_refus_de_la_case_pour_un_guid_du_bloc_est_un_defaut_de_code_dit_au_journal(
        monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    """P174 : le bloc ne propose que des guids que `cocher_youtube` accepte ; un refus est un défaut de code, rapporté en erreur, et le clic attend."""
    b = bloc(monde, _publie("yt-e5"))
    monkeypatch.setattr(bord_reseaux, "cocher_youtube", lambda *_a, **_k: "refuse")
    with caplog.at_level(logging.ERROR):
        assert bord_reseaux.appliquer([clic("yt-e5")], b, maintenant=MAINTENANT) == ("verrou", False)
    assert any("case YouTube refusée" in m for m in caplog.messages)
