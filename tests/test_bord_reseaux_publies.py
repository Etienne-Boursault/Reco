"""Tests de `bord_reseaux` : les posts enregistrés (`reseaux_publies.json`) et le verrou de `cocher`.

Décision du 2026-12-01 (tableau de bord sur le site) : Instagram, Threads, Spotify, Deezer et
SensCritique se lisent dans `tools/data/reseaux_publies.json` ; seul le commentaire YouTube se coche
encore dans `reseaux.json`. Un réseau non enregistré se dit « pas enregistré », jamais « à faire » :
le fichier n'arrive sur le site qu'après la fusion de la PR de l'épisode.
"""
from __future__ import annotations

import json
from datetime import UTC, datetime

import filelock
import pytest

import bord_reseaux as br

ETAT = {"published": ["yt-b", "yt-a"]}
COMPLET = {"instagram": "https://www.instagram.com/unebonnere.co/p/AAA/",
           "threads": "https://www.threads.com/@unebonnere.co/post/BBB",
           "titres": 4, "oeuvres": 0, "date": "2026-12-04"}


@pytest.fixture(autouse=True)
def dossiers(tmp_path, monkeypatch):
    monkeypatch.setenv("RECO_BORD_DIR", str(tmp_path / "bord"))
    monkeypatch.setattr(br, "_chemin_publies", lambda: tmp_path / "reseaux_publies.json")
    return tmp_path


def _ecrire(tmp_path, donnees) -> None:
    texte = donnees if isinstance(donnees, str) else json.dumps(donnees)
    (tmp_path / "reseaux_publies.json").write_text(texte, encoding="utf-8")


def test_sans_fichier_aucun_episode_n_est_enregistre(dossiers):
    assert br.lire_publies() == {}


@pytest.mark.parametrize("texte", ["pas du json", '["une", "liste"]', '{"yt-a": "texte"}'])
def test_un_fichier_illisible_ou_de_forme_fausse_est_dit_illisible(dossiers, texte):
    _ecrire(dossiers, texte)
    with pytest.raises(br.EtatIllisible):
        br.lire_publies()


def test_un_episode_enregistre_a_ses_cinq_reseaux_faits(dossiers):
    posts = br.posts("yt-a", {"yt-a": COMPLET}, {})
    assert {r: p["etat"] for r, p in posts.items()} == {
        "instagram": "fait", "threads": "fait", "spotify": "fait", "deezer": "fait",
        "senscritique": "fait", "youtube": "a-faire"}
    assert posts["instagram"] == {"etat": "fait", "lien": COMPLET["instagram"], "date": "2026-12-04"}
    assert posts["spotify"]["lien"] is None


def test_zero_titre_ajoute_reste_fait_mais_un_champ_absent_est_pas_enregistre(dossiers):
    # Un 0 écrit à la création veut dire « la commande a tourné » ; l'absence veut dire « inconnu ».
    posts = br.posts("yt-a", {"yt-a": {"instagram": COMPLET["instagram"], "oeuvres": 0}}, {})
    assert posts["senscritique"]["etat"] == "fait"
    assert posts["threads"] == {"etat": "pas-enregistre", "lien": None, "date": None}
    assert posts["spotify"]["etat"] == posts["deezer"]["etat"] == "pas-enregistre"
    assert posts["instagram"]["date"] is None  # entrée sans date : la date reste inconnue


def test_un_episode_absent_du_fichier_est_pas_enregistre_pas_a_faire(dossiers):
    posts = br.posts("yt-a", {}, {})
    assert {p["etat"] for r, p in posts.items() if r != "youtube"} == {"pas-enregistre"}
    assert posts["youtube"]["etat"] == "a-faire"


def test_une_adresse_qui_n_est_pas_https_n_est_pas_un_lien(dossiers):
    posts = br.posts("yt-a", {"yt-a": {"instagram": "javascript:alert(1)", "titres": 1}}, {})
    assert posts["instagram"]["etat"] == "pas-enregistre" and posts["instagram"]["lien"] is None


def test_le_commentaire_youtube_se_lit_dans_les_cases_cochees(dossiers):
    posts = br.posts("yt-a", {}, {"yt-a": {"youtube": "2026-12-05T10:00:00+00:00"}})
    assert posts["youtube"] == {"etat": "fait", "lien": None, "date": "2026-12-05T10:00:00+00:00"}


def test_seul_le_commentaire_youtube_reste_a_faire_dans_les_cases(dossiers):
    recents = [{"guid": "yt-a"}, {"guid": "yt-b"}]
    cases = br.cases_faites(recents, {"yt-a": COMPLET}, {"yt-a": {"youtube": "x"}})
    assert set(cases["yt-a"]) == set(br.RESEAUX)          # tout est fait
    assert set(cases["yt-b"]) == set(br.RESEAUX) - {"youtube"}  # non enregistré n'est pas réclamé


def test_une_source_illisible_rend_les_cases_inconnues(dossiers):
    assert br.cases_faites([{"guid": "yt-a"}], None, {}) is None
    assert br.cases_faites([{"guid": "yt-a"}], {}, None) is None


def test_charger_rend_none_pour_la_source_illisible_sans_cacher_l_autre(dossiers):
    _ecrire(dossiers, "pas du json")
    coches, publies = br.charger()
    assert coches == {} and publies is None


# ---- Le verrou de `cocher` ---------------------------------------------------------
def test_cocher_attend_le_verrou_puis_renonce_sans_rien_ecrire(dossiers, monkeypatch):
    monkeypatch.setattr(br, "_ATTENTE_VERROU", 0.1)
    verrou = br.dossier() / "reseaux.lock"
    verrou.parent.mkdir(parents=True)
    with filelock.FileLock(str(verrou)):
        with pytest.raises(OSError):
            br.cocher(ETAT, "yt-a", "youtube", True, maintenant=datetime(2026, 12, 5, tzinfo=UTC))
    assert not (br.dossier() / "reseaux.json").exists()


def test_cocher_ecrit_quand_le_verrou_est_libre(dossiers):
    cases = br.cocher(ETAT, "yt-a", "youtube", True, maintenant=datetime(2026, 12, 5, tzinfo=UTC))
    assert cases == {"yt-a": {"youtube": "2026-12-05T00:00:00+00:00"}}
