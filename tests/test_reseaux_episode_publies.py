"""Tests de `reseaux_episode --enregistrer … --instagram … --threads …` : le fichier des posts publiés.

Décision du 2026-12-01. Aucun réseau : on teste `enregistrer_publies` et `main` (l'enregistrement
des playlists, qui lit Deezer en ligne, est remplacé).
"""
from __future__ import annotations

import json
import sys

import pytest

import reseaux_episode as re_

INSTA = "https://www.instagram.com/unebonnere.co/p/DgQDmOuCP8q/"
THREADS = "https://www.threads.com/@unebonnere.co/post/DgQDyh4CJvA"
PLAN = {"episode": {"guid": "yt-x", "code": "S6-E12", "titre": "t"},
        "spotify": {"Saison 6": {"ajouts": ["a", "b"]}, "Toutes": {"ajouts": ["a", "b"]}},
        "senscritique": {"film": {"oeuvres": [{"fiche": "f1"}]}},
        "senscritiqueEvoquees": {"film": {"oeuvres": [{"fiche": "f2"}, {"fiche": "f3"}]}}}


def lu(chemin):
    return json.loads(chemin.read_text(encoding="utf-8"))


def test_ecrit_l_entree_de_l_episode(tmp_path):
    f = tmp_path / "publies.json"
    re_.enregistrer_publies(PLAN, INSTA, THREADS, f, "2026-12-04")
    assert lu(f) == {"yt-x": {"instagram": INSTA, "threads": THREADS, "titres": 2, "oeuvres": 3,
                              "date": "2026-12-04"}}


def test_threads_est_facultatif_et_une_mise_a_jour_garde_le_reste(tmp_path):
    f = tmp_path / "publies.json"
    re_.enregistrer_publies(PLAN, INSTA, None, f, "2026-12-04")
    assert "threads" not in lu(f)["yt-x"]
    re_.enregistrer_publies(PLAN, None, THREADS, f, "2026-12-09")
    # Threads ajouté, Instagram et la date d'origine gardés.
    assert lu(f)["yt-x"] == {"instagram": INSTA, "threads": THREADS, "titres": 2, "oeuvres": 3,
                             "date": "2026-12-04"}


def test_les_autres_episodes_sont_gardes(tmp_path):
    f = tmp_path / "publies.json"
    f.write_text(json.dumps({"yt-y": {"instagram": INSTA}}), encoding="utf-8")
    re_.enregistrer_publies(PLAN, INSTA, THREADS, f, "2026-12-04")
    assert lu(f)["yt-y"] == {"instagram": INSTA}


def test_idempotent(tmp_path):
    f = tmp_path / "publies.json"
    re_.enregistrer_publies(PLAN, INSTA, THREADS, f, "2026-12-04")
    avant = f.read_bytes()
    re_.enregistrer_publies(PLAN, INSTA, THREADS, f, "2027-01-01")
    assert f.read_bytes() == avant


@pytest.mark.parametrize("insta, threads", [
    ("https://www.instagram.com/autre/p/abc/", None),
    ("https://www.instagram.com/unebonnere.co/p/abc", None),      # sans la barre finale
    ("https://www.instagram.com/unebonnere.co/p/abc/\n", None),
    ("http://www.instagram.com/unebonnere.co/p/abc/", None),
    (None, "https://www.threads.com/@autre/post/abc"),
    (None, "https://www.threads.net/@unebonnere.co/post/abc"),
    (None, "https://www.threads.com/@unebonnere.co/post/abc/"),
    (None, INSTA),
])
def test_adresse_refusee_sans_rien_ecrire(tmp_path, monkeypatch, insta, threads):
    f = tmp_path / "publies.json"
    monkeypatch.setattr(re_, "PUBLIES", f)
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps(PLAN), encoding="utf-8")
    args = ["reseaux_episode.py", "--enregistrer", str(plan)]
    args += ["--instagram", insta] if insta else []
    args += ["--threads", threads] if threads else []
    monkeypatch.setattr(sys, "argv", args)
    monkeypatch.setattr(re_.pm, "ETAT", tmp_path / "absent.json")  # ferait échouer tout enregistrement
    with pytest.raises(SystemExit) as sortie:
        re_.main()
    assert sortie.value.code not in (0, None)
    assert not f.exists()


def test_fichier_illisible_jamais_reecrit_et_dit(tmp_path, monkeypatch, capsys):
    f = tmp_path / "publies.json"
    f.write_text("{pas du json", encoding="utf-8")
    monkeypatch.setattr(re_, "PUBLIES", f)
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps(PLAN), encoding="utf-8")
    monkeypatch.setattr(sys, "argv", ["x", "--enregistrer", str(plan), "--instagram", INSTA])
    # Les états de playlists ne doivent pas être touchés non plus : le fichier se lit avant.
    monkeypatch.setattr(re_.pm, "ETAT", tmp_path / "absent.json")
    assert re_.main() == 1
    assert f.read_text(encoding="utf-8") == "{pas du json"
    assert "publies.json" in capsys.readouterr().err


def test_fichier_de_mauvaise_forme_refuse(tmp_path):
    f = tmp_path / "publies.json"
    f.write_text("[]", encoding="utf-8")
    with pytest.raises(re_.PubliesIllisible):
        re_.enregistrer_publies(PLAN, INSTA, None, f, "2026-12-04")
    assert f.read_text(encoding="utf-8") == "[]"


def test_options_sans_enregistrer_refusees(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["x", "S6-E12", "--instagram", INSTA])
    with pytest.raises(SystemExit):
        re_.main()


def test_un_titre_range_dans_deux_playlists_ne_compte_qu_une_fois(tmp_path):
    # Chaque titre va dans sa saison ET dans « Toutes » : deux chansons, deux titres (pas quatre).
    f = tmp_path / "publies.json"
    re_.enregistrer_publies(PLAN, INSTA, None, f, "2026-12-04")
    assert lu(f)["yt-x"]["titres"] == 2


def test_une_relance_sans_ajouts_garde_les_compteurs_deja_ecrits(tmp_path):
    f = tmp_path / "publies.json"
    re_.enregistrer_publies(PLAN, INSTA, None, f, "2026-12-04")
    vide = {"episode": PLAN["episode"], "spotify": {"Saison 6": {"ajouts": []}, "Toutes": {"ajouts": []}},
            "senscritique": {}, "senscritiqueEvoquees": {}}
    re_.enregistrer_publies(vide, None, THREADS, f, "2026-12-09")
    assert lu(f)["yt-x"] == {"instagram": INSTA, "threads": THREADS, "titres": 2, "oeuvres": 3,
                             "date": "2026-12-04"}


def test_un_premier_enregistrement_sans_ajouts_ecrit_zero(tmp_path):
    f = tmp_path / "publies.json"
    vide = {"episode": PLAN["episode"], "spotify": {}, "senscritique": {}}
    re_.enregistrer_publies(vide, INSTA, None, f, "2026-12-04")
    assert lu(f)["yt-x"] == {"instagram": INSTA, "titres": 0, "oeuvres": 0, "date": "2026-12-04"}


def test_une_entree_existante_sans_date_reste_sans_date(tmp_path):
    # S6-E09 à E11 : la date de publication est inconnue, celle d'aujourd'hui serait fausse.
    f = tmp_path / "publies.json"
    f.write_text(json.dumps({"yt-x": {"instagram": INSTA}}), encoding="utf-8")
    re_.enregistrer_publies(PLAN, None, THREADS, f, "2026-12-04")
    assert "date" not in lu(f)["yt-x"]
    assert lu(f)["yt-x"]["threads"] == THREADS


def test_une_entree_existante_sans_compteurs_ne_recoit_pas_zero(tmp_path):
    # S6-E09 à E11 : nombres inconnus ; un plan régénéré sans ajouts ne prouve pas qu'il n'y en a eu aucun (F22).
    f = tmp_path / "publies.json"
    f.write_text(json.dumps({"yt-x": {"instagram": INSTA}}), encoding="utf-8")
    vide = {"episode": PLAN["episode"], "spotify": {}, "senscritique": {}}
    re_.enregistrer_publies(vide, None, THREADS, f, "2026-12-04")
    assert lu(f)["yt-x"] == {"instagram": INSTA, "threads": THREADS}


@pytest.mark.parametrize("donnee, attendue", [
    (INSTA + "?igsh=MWxzN2R", INSTA),
    (INSTA + "?igsh=abc#frag", INSTA),
    (THREADS + "?xmt=AQF0abc", THREADS),
    (THREADS + "#x", THREADS),
])
def test_la_requete_et_le_fragment_sont_retires_de_l_adresse(tmp_path, donnee, attendue):
    f = tmp_path / "publies.json"
    insta, threads = (donnee, None) if "instagram" in donnee else (None, donnee)
    re_.enregistrer_publies(PLAN, insta, threads, f, "2026-12-04")
    entree = lu(f)["yt-x"]
    assert entree["instagram" if insta else "threads"] == attendue


def test_le_refus_montre_la_forme_attendue():
    with pytest.raises(ValueError, match=r"instagram\.com/unebonnere\.co/p/<code>/"):
        re_.verifier_adresses("https://www.instagram.com/autre/p/abc/", None)
    with pytest.raises(ValueError, match=r"threads\.com/@unebonnere\.co/post/<code>"):
        re_.verifier_adresses(None, "https://www.threads.net/x")


def test_enregistrer_de_bout_en_bout(tmp_path, monkeypatch, capsys):
    """Un enregistrement qui réussit : états des playlists reportés, Deezer et SensCritique remplacés."""
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps({**PLAN, "senscritique": {"film": {"oeuvres": [{"fiche": "f1"}]}},
                                "senscritiqueEvoquees": {"film": {"oeuvres": [{"fiche": "f2"}, {"fiche": "f3"}]}}}),
                    encoding="utf-8")
    sp = tmp_path / "spotify.json"
    sp.write_text(json.dumps({"playlists": {"Saison 6": {"titres": ["z"]}, "Toutes": {"titres": ["z"]}}}), encoding="utf-8")
    dz = tmp_path / "deezer.json"
    dz.write_text(json.dumps({"playlists": {"Saison 6": {"id": 7, "titres": []}, "Toutes": {"id": 8, "titres": []}}}),
                  encoding="utf-8")
    sc = tmp_path / "senscritique.json"
    sc.write_text(json.dumps({"listes": {"film": {"id": 1, "url": "https://sc/liste", "traitees": []}},
                              "evoquees": {"film": {"id": 2, "traitees": []}}}), encoding="utf-8")
    publies = tmp_path / "publies.json"

    class FauxDeezer:
        def pistes(self, playlist_id):
            return [101, 102] if playlist_id == 7 else [101, 102, 103]

    monkeypatch.setattr(re_.pm, "ETAT", sp)
    monkeypatch.setattr(re_.playlists_deezer, "ETAT", dz)
    monkeypatch.setattr(re_.playlists_deezer, "Deezer", FauxDeezer)
    monkeypatch.setattr(re_, "SENSCRITIQUE", sc)
    monkeypatch.setattr(re_, "PUBLIES", publies)
    monkeypatch.setattr(re_, "relire_liste", lambda url: ["f1"])

    assert re_.enregistrer(plan, INSTA + "?igsh=x", THREADS) == 0

    entree = lu(publies)["yt-x"]
    assert entree == {"titres": 2, "oeuvres": 3, "instagram": INSTA, "threads": THREADS,
                      "date": entree["date"]}
    assert entree["date"]
    assert lu(sp)["playlists"]["Saison 6"]["titres"] == ["z", "a", "b"]
    assert lu(dz)["playlists"]["Toutes"]["titres"] == [101, 102, 103]
    assert lu(sc)["listes"]["film"]["ajoutees"] == ["f1"]
    assert lu(sc)["evoquees"]["film"]["traitees"] == ["f2", "f3"]
    assert "Saison 6 : Spotify 3, Deezer 2" in capsys.readouterr().out
    # F13 : l'hôte refuse un retour chariot (`donnees-outils.sh remettre`). Ne peut rougir que sous Windows.
    assert [f.name for f in (sp, dz, sc, publies) if b"\r" in f.read_bytes()] == []
