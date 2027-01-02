"""Tests de `traiter_nouveaux_episodes` pour les bandeaux de l'écran : l'inscription que `extraire` fait avant l'appel du
modèle, et les épisodes que la sonde `a-lire-bandeaux` et l'étape `lire-bandeaux` lisent (`bandeaux_v2.suivi`).

PR-BANDEAUX-JUMELLE, B2b (1/12/2026), « R1 A » : l'extraction n'attend plus la lecture de l'écran, et l'inscription
(`RECO_BANDEAUX=1` seulement, R-9) fait suivre l'épisode extrait. Les quatre tests de `test_lire_bandeaux_suivis.py`
(retiré avec `bandeaux_suivis`, revue de JUMELLE-A, tour 1, élevé : un échec passager suivi d'une extraction dans le même
tour ne doit jamais perdre l'épisode) sont repris ici, ajustés à l'inscription. L'arriéré des anciens épisodes extraits non
inscrits n'est plus lu, comme dans la V1 (T2-1). Attendus écrits en dur ; aucun appel payant ni réseau.

Mutations vues rouges (F6, une à une) : l'inscription faite après l'appel du modèle ; l'inscription faite interrupteur coupé
(R-9) ; l'inscription jamais faite ; une inscription refusée qui laisse partir le modèle ; une marque écrasée à
la ré-extraction ; `suivi` sans l'inscription requise (l'arriéré se lit) ; `a_lire` qui passe l'état réel à la copie ; la
sonde qui ne rend plus un épisode extrait inscrit.
"""
# ruff: noqa: F811 (la fixture `contenu`, importée de `test_lire_bandeaux`, est demandée par son nom)
from __future__ import annotations

import contextlib
import json
from types import SimpleNamespace

import pytest

import bandeaux_v2
import common
import lire_bandeaux as lb
import rapprochement_bandeaux as rap
import traiter_nouveaux_episodes as tne
from test_lire_bandeaux import SOURCE, _echoue, _episode, _fichier, _poser, contenu  # noqa: F401

BANDEAU = {"debut": 10, "fin": 12, "titre": "MORTEL", "acces": "AU CINÉMA"}


@pytest.fixture
def depot(contenu, monkeypatch):
    """Ce que `extraire` lit en plus de `contenu` (la source, les cartes, l'audio) ; l'interrupteur est mis."""
    for nom, sous in (("SOURCES_DIR", "sources"), ("RECOS_DIR", "recos"), ("AUDIO_DIR", "output/audio")):
        monkeypatch.setattr(common, nom, contenu / sous)
    (contenu / "sources").mkdir()
    (contenu / "sources" / f"{SOURCE}.json").write_text(
        json.dumps({"id": SOURCE, "title": "Démo", "hosts": ["A"]}), encoding="utf-8")
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    return contenu


def _extraire(state, extracteur, messages=None):
    """`extraire` avec un modèle, un client, un verrou et une réécoute de citations en doublure."""
    return tne.extraire(SOURCE, (messages if messages is not None else []).append, state, review_url="u",
                        client_factory=lambda: "c", extractor=extracteur, lock=contextlib.nullcontext, model="m",
                        preciseur=lambda *_a, **_k: SimpleNamespace(precisees=[]))


def _etat_ou(extraits=(), finalises=(), inscrits=()):
    """L'état de la chaîne sur disque, avec ces épisodes extraits et finalisés, et ces marques d'inscription."""
    state = tne.load_state(SOURCE)
    state["extracted"] += list(extraits)
    state["finalized"] += list(finalises)
    tne.save_state(SOURCE, state)
    for guid in inscrits:
        rap.inscrire(SOURCE, guid)


# ===== l'inscription par `extraire` ===========================================
def test_l_inscription_est_ecrite_avant_l_appel_du_modele(depot):
    _episode(depot, "yt-a")
    vu = []

    def modele(source_id, path, client, dry_run, *, model, source):
        vu.append(rap.inscrit(SOURCE, "yt-a"))  # l'appel payant : la marque doit déjà être là
        return 3

    state = tne.load_state(SOURCE)
    assert _extraire(state, modele) == 0

    assert vu == [True] and state["extracted"] == ["yt-a"]


@pytest.mark.parametrize(("interrupteur", "code_de_la_sonde"), [("1", 0), (None, 1)], ids=["mis", "coupe"])
def test_inscription_seulement_interrupteur_mis_et_la_sonde_du_rapprochement_le_voit(
        depot, monkeypatch, interrupteur, code_de_la_sonde):
    """R-9 : coupé à l'extraction, l'épisode n'est pas inscrit ; remis à 1 ensuite, la sonde rend 1 pour lui (jamais
    rapproché). Mis, la même sonde rend 0 : un bandeau lu et jamais vu est à rapprocher."""
    monkeypatch.delenv("RECO_BANDEAUX")
    if interrupteur:
        monkeypatch.setenv("RECO_BANDEAUX", interrupteur)
    _episode(depot, "yt-a")
    _poser("yt-a", {"v": 1, "etat": "lu", "bandeaux": [BANDEAU]})
    state = tne.load_state(SOURCE)

    _extraire(state, lambda *_a, **_k: 3)
    tne.save_state(SOURCE, state)

    assert state["extracted"] == ["yt-a"] and rap.chemin(SOURCE, "yt-a").exists() is bool(interrupteur)
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    assert tne.main(["a-rapprocher", "--source", SOURCE]) == code_de_la_sonde


def test_une_inscription_refusee_ne_lance_pas_le_modele_et_se_dit_une_fois(depot, monkeypatch):
    _episode(depot, "yt-a")
    monkeypatch.setattr(rap, "ecrire", _echoue(OSError("disque plein")))
    appels, messages, state = [], [], tne.load_state(SOURCE)

    assert _extraire(state, lambda *a, **k: appels.append(a), messages) == 0
    assert _extraire(state, lambda *a, **k: appels.append(a), messages) == 0  # le passage suivant ne le redit pas

    assert appels == [] and state["extracted"] == []
    assert messages == ["⚠️ Extraction impossible pour « Titre yt-a » : inscription au rapprochement refusée (disque plein)"]


def test_une_marque_existante_survit_a_une_re_extraction_a_l_octet(depot):
    _episode(depot, "yt-a")
    rap.inscrire(SOURCE, "yt-a")
    marque = rap.lire(SOURCE, "yt-a")
    rap.noter(marque, BANDEAU, "creee", essais=1, maintenant=rap._maintenant(), carte="ds-0002")
    rap.ecrire(SOURCE, "yt-a", marque)
    avant = rap.chemin(SOURCE, "yt-a").read_bytes()
    appels = []

    _extraire(tne.load_state(SOURCE), lambda *_a, **_k: appels.append(1) or 3)

    assert appels == [1] and rap.chemin(SOURCE, "yt-a").read_bytes() == avant


# ===== quels épisodes la lecture suit =========================================
def test_un_episode_extrait_n_est_plus_a_extraire_et_la_copie_seule_ne_le_lit_plus(depot):
    """La copie `lire_bandeaux` écarte un épisode extrait : c'est `bandeaux_v2` qui lui passe un état où `extracted` est vide."""
    _episode(depot, "yt-a")
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"})
    _etat_ou(["yt-a"], inscrits=["yt-a"])

    assert tne.a_extraire(SOURCE, tne.load_state(SOURCE)) == []
    assert lb.a_lire(SOURCE, tne._transcrits(SOURCE), tne.load_state(SOURCE)) == []


def test_un_episode_a_reprendre_extrait_et_inscrit_est_repris_par_la_sonde_et_par_l_etape(depot, monkeypatch):
    """Revue de JUMELLE-A, tour 1 : un échec passager, puis `extraire` prend l'épisode dans le même tour ; sans le filtre
    de `bandeaux_v2`, ses bandeaux ne seraient plus jamais lus."""
    _episode(depot, "yt-a")
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"})
    _etat_ou(["yt-a"], inscrits=["yt-a"])
    monkeypatch.setattr(lb, "_telecharger", _echoue(lb.EchecPassager("429")))

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert _fichier("yt-a")["essais"] == 2


def test_un_episode_extrait_dans_le_meme_tour_sans_etre_lu_n_est_jamais_perdu(depot, monkeypatch):
    """Règle (a) du tour 1 de JUMELLE-A, jouée de bout en bout : `extraire` inscrit l'épisode, la sonde le rend, l'étape le lit."""
    _episode(depot, "yt-a")
    state = tne.load_state(SOURCE)
    _extraire(state, lambda *_a, **_k: 3)
    tne.save_state(SOURCE, state)
    monkeypatch.setattr(lb, "_telecharger", _echoue(lb.EchecPassager("429")))

    assert tne.load_state(SOURCE)["extracted"] == ["yt-a"] and _fichier("yt-a") is None
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert _fichier("yt-a")["essais"] == 1


def test_deux_episodes_extraits_ensemble_sont_lus_l_un_apres_l_autre(depot, monkeypatch):
    """`--une` en lit un par tour ; l'extraction a pris les deux : le second se lit au tour suivant, comme le premier."""
    _episode(depot, "yt-a")
    _episode(depot, "yt-b")
    _etat_ou(["yt-a", "yt-b"], inscrits=["yt-a", "yt-b"])
    monkeypatch.setattr(lb, "_telecharger", _echoue(lb.EchecPassager("429")))

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert [_fichier(g) is not None for g in ("yt-a", "yt-b")].count(True) == 1
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert _fichier("yt-a")["essais"] == 1 and _fichier("yt-b")["essais"] == 1


def test_un_ancien_episode_extrait_sans_inscription_n_est_plus_lu_sauf_avec_guid(depot, monkeypatch):
    """T2-1 de JUMELLE-A est retirée par B2b : l'arriéré n'est ni lu ni rapproché, comme dans la V1. `--guid` reste le
    remède (téléchargement, ffmpeg, Tesseract ; aucun appel payant)."""
    _episode(depot, "yt-a")
    _etat_ou(["yt-a"])
    monkeypatch.setattr(lb, "_telecharger", _echoue(lb.EchecPassager("429")))

    assert bandeaux_v2.a_lire(SOURCE, tne._transcrits(SOURCE), tne.load_state(SOURCE)) == []
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 1
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert _fichier("yt-a") is None

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--guid", "yt-a"]) == 0
    assert _fichier("yt-a")["essais"] == 1


def test_un_episode_finalise_n_est_jamais_pris_par_la_sonde_ni_par_l_etape(depot, monkeypatch):
    """Un épisode extrait, inscrit puis finalisé n'est plus lu."""
    _episode(depot, "yt-a")
    _etat_ou(["yt-a"], ["yt-a"], ["yt-a"])
    appels = []
    monkeypatch.setattr(lb, "_telecharger", lambda *a: appels.append(a))

    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 1
    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert appels == [] and _fichier("yt-a") is None


# ===== les sondes, interrupteur coupé ==========================================
@pytest.mark.parametrize("sonde", ["a-lire-bandeaux", "a-rapprocher"])
def test_une_sonde_interrupteur_coupe_rend_1_sans_lire_les_fiches(depot, monkeypatch, sonde):
    """Une fiche illisible ne fait pas rendre 2 (alerte, fin du tour) à la sonde d'une fonction éteinte."""
    monkeypatch.delenv("RECO_BANDEAUX")
    _episode(depot, "yt-a").write_text("{pas du json", encoding="utf-8")

    assert tne.main([sonde, "--source", SOURCE]) == 1
