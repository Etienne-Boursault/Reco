"""Tests de `reseaux_episode --enregistrer … --instagram … --threads …` : le fichier des posts publiés.

Décision : BORD B, PR A. Aucun réseau : on teste `enregistrer_publies` et `main` (l'enregistrement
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
        "spotify": {"Saison 6": {"ajouts": ["a", "b"]}, "Toutes": {"ajouts": ["a"]}},
        "senscritique": {"film": {"oeuvres": [{"fiche": "f1"}]}},
        "senscritiqueEvoquees": {"film": {"oeuvres": [{"fiche": "f2"}, {"fiche": "f3"}]}}}


def lu(chemin):
    return json.loads(chemin.read_text(encoding="utf-8"))


def test_ecrit_l_entree_de_l_episode(tmp_path):
    f = tmp_path / "publies.json"
    re_.enregistrer_publies(PLAN, INSTA, THREADS, f, "2026-12-04")
    assert lu(f) == {"yt-x": {"instagram": INSTA, "threads": THREADS, "titres": 3, "oeuvres": 3,
                              "date": "2026-12-04"}}


def test_threads_est_facultatif_et_une_mise_a_jour_garde_le_reste(tmp_path):
    f = tmp_path / "publies.json"
    re_.enregistrer_publies(PLAN, INSTA, None, f, "2026-12-04")
    assert "threads" not in lu(f)["yt-x"]
    re_.enregistrer_publies(PLAN, None, THREADS, f, "2026-12-09")
    # Threads ajouté, Instagram et la date d'origine gardés.
    assert lu(f)["yt-x"] == {"instagram": INSTA, "threads": THREADS, "titres": 3, "oeuvres": 3,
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
