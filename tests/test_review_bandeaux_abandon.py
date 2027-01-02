"""La relecture dit la lecture des bandeaux qui n'aura plus lieu, avec les commandes d'`outil-v2.sh` (JUMELLE-B, B3, R-11).

Adapté de `test_review_bandeaux.py` de la V1 (« lecture que la chaîne n'enverra plus ») : le panneau de la V1 promet
« à reprendre » seulement tant que la chaîne suit l'épisode ; un épisode finalisé, ou extrait sans inscription, reçoit à la
place la cause et la commande qui relance la lecture. Les commandes sont celles de la V2 (`outil-v2.sh <étape> --guid …`,
et non l'ancien « arrêter la page »).

F8 : la commande promise est jouée telle qu'elle est écrite sur la page par `traiter_nouveaux_episodes.main`, aux deux
étapes qu'elle nomme (seuls la lecture et le rapprochement sont doublés : on lit le `guid` qu'ils reçoivent).

Mutations vues rouges (F6), une à une : l'épisode finalisé qui reçoit aussi `rapprocher` ; la commande de l'ancienne V1
(« lire-bandeaux --guid … » sans `outil-v2.sh`) ; la lecture abandonnée dite sans le suivi (« à reprendre » promis à un
épisode que la chaîne ne suit plus) ; l'état de la chaîne absent qui donne une commande ; l'état de la chaîne qui n'est pas
un objet pris pour un objet ; l'interrupteur ignoré par la page.
"""
from __future__ import annotations

import contextlib
import json
import re

import pytest

import bandeaux_v2
import common
import liens_avant_relecture
import rapprochement_bandeaux
import traiter_nouveaux_episodes as tne
from _html_helpers import parse, text_of
from _reecoute_fakes import Client, _reco
from test_bandeaux_v2 import _doublures
from test_review_bandeaux import ecrire, page
from test_review_server import _clear_review_server_caches, fake_source  # noqa: F401

YT = "yt-ep-001"


@pytest.fixture
def depot(request, monkeypatch, tmp_path):
    """`fake_source`, un dossier `output` à part (le fichier des bandeaux s'écrit avec `ecrire`) et l'interrupteur mis."""
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    return request.getfixturevalue("fake_source")


ABANDON = [
    pytest.param({"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429 yt-dlp"}, "429 yt-dlp", id="a-reprendre"),
    pytest.param("{pas du json", "illisible", id="abime"),
]
COMMANDE = ("pour la relancer, lancer outil-v2.sh lire-bandeaux --guid yt-ep-001 puis outil-v2.sh rapprocher --guid "
            "yt-ep-001.")
COMMANDE_FINALISE = ("pour la relancer, lancer outil-v2.sh lire-bandeaux --guid yt-ep-001 (aucune carte ne lui sera "
                     "créée : il est finalisé).")


def _episode_youtube(source: str) -> None:
    """Une fiche `yt-…` transcrite depuis YouTube, avec sa transcription."""
    fiche = {"guid": YT, "title": "Un épisode YouTube", "transcriptSource": "youtube", "transcriptStatus": "auto"}
    (common.EPISODES_DIR / source / f"{YT}.json").write_text(json.dumps(fiche), encoding="utf-8")
    transcription = common.transcript_path_for(source, YT)
    transcription.parent.mkdir(parents=True, exist_ok=True)
    transcription.write_text("[00:00:01] bonjour\n", encoding="utf-8")


def _etat_chaine(source: str, **champs) -> None:
    chemin = common.OUTPUT_DIR / "pipeline" / f"{common.slugify(source)}.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"extracted": [], "finalized": [], "published": [], **champs}), encoding="utf-8")


def _panneau(source: str) -> str | None:
    bloc = parse(page(source, YT)).select_one(".bandeaux-etat")
    return None if bloc is None else re.sub(r" ([.)])", r"\1", text_of(bloc))  # `text_of` met une espace après chaque `code`


def _commandes(source: str) -> list[str]:
    """Les commandes à copier : une par élément `code`, sans la ponctuation de la phrase."""
    return [text_of(c) for c in parse(page(source, YT)).select(".bandeaux-etat code")]


@pytest.mark.parametrize(("contenu", "raison"), ABANDON)
@pytest.mark.parametrize(("etat", "commande"), [
    ({"extracted": [YT]}, COMMANDE), ({"finalized": [YT]}, COMMANDE_FINALISE)], ids=["extrait-sans-inscription", "finalise"])
def test_un_episode_que_la_chaine_ne_suit_plus_dit_lecture_abandonnee_et_les_commandes_de_outil_v2(
        depot, contenu, raison, etat, commande):
    _episode_youtube(depot)
    _etat_chaine(depot, **etat)
    ecrire(depot, contenu, YT)
    texte = _panneau(depot)
    assert texte.startswith(f"Bandeaux lus à l'écran : lecture abandonnée ({raison}")
    assert texte.endswith(f") : {commande}")
    assert "à reprendre" not in texte


def test_un_fichier_absent_ne_dit_pas_lecture_abandonnee(depot):
    """Aucune tentative n'a laissé de trace (épisode d'avant la mise en service, transcription effacée) : rien n'est dit ;
    sinon le vrai cas, un épisode que la chaîne ne suit plus, se noie."""
    _episode_youtube(depot)
    _etat_chaine(depot, finalized=[YT])
    assert _panneau(depot) is None


@pytest.mark.parametrize("etat", [{}, {"extracted": [YT]}], ids=["pas-extrait", "extrait-et-inscrit"])
def test_tant_que_la_chaine_suit_l_episode_la_page_promet_la_reprise(depot, etat):
    _episode_youtube(depot)
    _etat_chaine(depot, **etat)
    if etat:
        rapprochement_bandeaux.inscrire(depot, YT)
    ecrire(depot, {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"}, YT)

    texte = _panneau(depot)

    assert "lecture à reprendre (réseau coupé)" in texte and "abandonnée" not in texte


def test_sans_etat_de_la_chaine_la_page_dit_le_suivi_inconnu_sans_rien_promettre(depot):
    """On ne sait pas si la chaîne suit l'épisode : la page n'affirme ni qu'elle l'a lâché ni qu'elle le reprendra."""
    _episode_youtube(depot)
    ecrire(depot, {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"}, YT)
    assert _panneau(depot) == "Bandeaux lus à l'écran : état de la chaîne illisible ou absent : suivi inconnu."


def test_un_etat_de_la_chaine_qui_n_est_pas_un_objet_vaut_suivi_inconnu(depot):
    """Un JSON valide mais pas un objet (une liste) ne plante pas la page : même cas que l'état absent."""
    _episode_youtube(depot)
    chemin = common.OUTPUT_DIR / "pipeline" / f"{common.slugify(depot)}.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text("[]", encoding="utf-8")
    ecrire(depot, {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"}, YT)
    assert _panneau(depot) == "Bandeaux lus à l'écran : état de la chaîne illisible ou absent : suivi inconnu."


@pytest.mark.parametrize(("contenu", "attendu"), [
    pytest.param(ABANDON[0].values[0], "Bandeaux lus à l'écran : lecture à reprendre (429 yt-dlp).", id="a-reprendre"),
    pytest.param(ABANDON[1].values[0], None, id="abime"),  # l'ancien panneau ne dit rien d'un fichier illisible
])
def test_interrupteur_coupe_la_lecture_abandonnee_n_est_pas_dite(depot, monkeypatch, contenu, attendu):
    """Coupé, la page est celle d'avant : l'état « à reprendre » ou abîmé est dit par l'ancien panneau, sans commande."""
    _episode_youtube(depot)
    _etat_chaine(depot, finalized=[YT])
    ecrire(depot, contenu, YT)
    monkeypatch.delenv("RECO_BANDEAUX")
    assert _panneau(depot) == attendu


@pytest.mark.parametrize("etat", [{"extracted": [YT]}, {"finalized": [YT]}], ids=["extrait-sans-inscription", "finalise"])
def test_les_commandes_de_la_page_sont_acceptees_par_la_chaine(depot, monkeypatch, etat):
    """F8 : « outil-v2.sh <étape> --guid <guid> » écrit sur la page se joue : l'étape est de `STEPS`, `--guid` est lu,
    et l'étape reçoit le guid de la page (la lecture, puis le rapprochement s'il est promis)."""
    _episode_youtube(depot)
    _etat_chaine(depot, **etat)
    ecrire(depot, ABANDON[0].values[0], YT)
    commandes = [re.fullmatch(r"outil-v2\.sh (\S+) --guid (\S+)", c).groups() for c in _commandes(depot)]
    assert [etape for etape, _ in commandes] == (["lire-bandeaux"] if "finalized" in etat else ["lire-bandeaux", "rapprocher"])
    recus: list[tuple[str, str | None]] = []
    monkeypatch.setattr(bandeaux_v2, "lire", lambda *a, guid=None, **k: recus.append(("lire-bandeaux", guid)) or 0)
    monkeypatch.setattr(rapprochement_bandeaux, "executer", lambda *a, guid=None, **k: recus.append(("rapprocher", guid)) or 0)
    for etape, guid in commandes:
        assert etape in tne.STEPS
        assert tne.main([etape, "--source", depot, "--notify", "none", "--guid", guid]) == 0
    assert recus == [(etape, YT) for etape, _ in commandes]


def test_le_remede_de_la_page_relit_puis_rapproche_un_episode_extrait_sans_inscription(depot, monkeypatch):
    """F8 (JUMELLE-B, revue, tour 1, T1-6) : les commandes de la page jouées dans l'état qu'elle décrit, sans doubler la
    lecture ni le rapprochement : la vraie `bandeaux_v2.lire` (téléchargement, ffmpeg et Tesseract simulés) fait passer le
    fichier de « à reprendre » à « lu », puis le vrai `rapprochement_bandeaux.executer` (client simulé) inscrit l'épisode
    et écrit la carte, et la marque garde le bandeau."""
    _episode_youtube(depot)
    fiche = common.EPISODES_DIR / depot / f"{YT}.json"
    fiche.write_text(json.dumps({**json.loads(fiche.read_text(encoding="utf-8")),
                                 "youtubeUrl": "https://www.youtube.com/watch?v=abc"}), encoding="utf-8")
    citation = "Task est une série policière"
    common.transcript_path_for(depot, YT).write_text(f"[00:00:01] bonjour\n[00:00:02] {citation}\n", encoding="utf-8")
    _etat_chaine(depot, extracted=[YT])
    ecrire(depot, ABANDON[0].values[0], YT)
    commandes = [re.fullmatch(r"outil-v2\.sh (\S+) --guid (\S+)", c).groups() for c in _commandes(depot)]
    assert [etape for etape, _ in commandes] == ["lire-bandeaux", "rapprocher"]
    client = Client([_reco("Task", citation)])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: client)
    monkeypatch.setattr(tne, "_pipeline_lock", contextlib.nullcontext)
    monkeypatch.setattr(liens_avant_relecture, "_passes_par_defaut", list)  # aucun réseau pour les liens de la carte
    _doublures(monkeypatch, [])

    for etape, guid in commandes:
        assert tne.main([etape, "--source", depot, "--notify", "none", "--guid", guid]) == 0
        if etape == "lire-bandeaux":
            assert json.loads(common.bandeaux_path_for(depot, YT).read_text(encoding="utf-8"))["etat"] == "lu"
            assert not rapprochement_bandeaux.inscrit(depot, YT)  # la lecture n'inscrit rien : c'est `rapprocher` qui le fait

    assert rapprochement_bandeaux.inscrit(depot, YT) and len(client.appels) == 1
    cartes = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(common.recos_dir_for(depot).glob("*.json"))]
    assert [(c["title"], c["id"], c["quote"]) for c in cartes if c.get("episodeGuid") == YT] == [("Task", "ds-0001", citation)]
    assert [e["etat"] for e in json.loads(rapprochement_bandeaux.chemin(depot, YT).read_text(encoding="utf-8"))["bandeaux"].values()] == ["creee"]
