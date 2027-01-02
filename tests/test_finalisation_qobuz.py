"""Le compte des cartes dont Qobuz n'a pas pu être lu chez MusicBrainz, du rapport au message de finalisation (T3, plan v4, 16/12/2026).

Aucun réseau : `chercher` est remplacé (la lecture de MusicBrainz a ses tests dans `tests/enrich_music_links`) et
`run` joue pour de bon sur des cartes écrites dans `tmp_path`. Les attendus sont en dur (F6). La ligne se lit sur la
sortie de C (R-17) : Deezer posé ou non, une carte non lue est comptée ; un morceau, une carte écrite ou Qobuz coupé ne le sont pas (F8).

Voisins non étendus, avec la raison : `test_finalisation_sources.py` éprouve `restes` et la raison des cartes sans lien
(le rapport y est une doublure sans le champ) ; `tests/enrich_music_links/test_cli.py` joue `format_report` sur des
rapports bâtis à la main. Ici, le rapport vient du vrai `run`, et la ligne du vrai `message`.
"""
from __future__ import annotations

import contextlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import finalisation_message as fm
import music_links_matching as m
import music_links_pipeline as pipeline
import music_links_report as rep
import qobuz_musicbrainz as qm
import traiter_nouveaux_episodes as tne

PLAN = SimpleNamespace(items_created=[], items_reused=[], mentions_created=[])
PLAN_PUBLIE = SimpleNamespace(refused=False, items_created=[], items_reused=[], mentions_created=[])
PANNE = qm.Lecture(None, m.REASON_QOBUZ_NON_LU, "MusicBrainz en panne")


def _carte(i: int, types: tuple[str, ...] = ("album",)) -> dict:
    return {"id": f"ubm-{i}", "title": f"Album {i}", "creator": "Artiste", "types": list(types), "status": "validated"}


@pytest.fixture(autouse=True)
def reseau_interdit(monkeypatch):
    """Aucun client MusicBrainz créé par `run`, aucun Deezer, Apple ni Spotify : seul Deezer répond, pour deux cartes."""
    def fabrique(*_a, **_k):
        raise AssertionError("client MusicBrainz créé sans réglage (réseau interdit)")

    def recherche(reco, session, *, platform, kind):
        if platform == m.PLATFORM_DEEZER and reco["id"] in ("ubm-1", "ubm-2"):
            return m.Resolution(m.MusicLink(m.PLATFORM_DEEZER, "Deezer", f"https://www.deezer.com/album/{reco['id'][-1]}",
                                            f"deezer:album/{reco['id'][-1]}"), m.REASON_LINKED)
        return m.Resolution(None, m.REASON_NO_MATCH)

    monkeypatch.setattr(pipeline, "_client_musicbrainz", fabrique)
    monkeypatch.setattr(pipeline, "_resolve_search", recherche)
    monkeypatch.setattr(pipeline, "chercher", lambda client, reco, kind: PANNE)
    monkeypatch.delenv("RECO_QOBUZ", raising=False)
    monkeypatch.delenv("RECO_MUSICBRAINZ", raising=False)


def _poser(racine: Path, *cartes: dict) -> None:
    (racine / "src").mkdir(parents=True, exist_ok=True)
    for carte in cartes:
        (racine / "src" / f"{carte['id']}.json").write_text(json.dumps(carte, ensure_ascii=False), encoding="utf-8")


def _passer(racine: Path, *cartes: dict, avec_client: bool = True):
    """`run` en écriture sur ces cartes, avec le client réel (sans réseau : `chercher` est remplacé) ou celui que `run` choisit."""
    _poser(racine, *cartes)
    reglage = {"client": qm.ClientMusicBrainz()} if avec_client else {}
    return pipeline.run(root=racine, session=None, sleep=0, apply=True, **reglage)


def _message(rapport, recos=()) -> str:
    return fm.message("S6", rapport, PLAN, list(recos))


QUATRE = [_carte(i) for i in (1, 2, 3, 4)]


def test_le_message_compte_les_cartes_non_lues_et_non_les_cartes_ecrites(tmp_path):
    """Quatre albums non lus, dont deux reçoivent Deezer : deux fichiers écrits, quatre cartes comptées."""
    rapport = _passer(tmp_path, *QUATRE)

    assert rapport.written == 2
    assert [(c.reco_id, c.title, c.cause) for c in rapport.qobuz_non_lues] == [
        (f"ubm-{i}", f"Album {i}", "MusicBrainz en panne") for i in (1, 2, 3, 4)]
    assert "\nQobuz non lu pour 4 cartes : MusicBrainz en panne (4).\n" in _message(rapport) + "\n"


def test_un_morceau_n_est_jamais_compte_comme_non_lu(tmp_path):
    rapport = _passer(tmp_path, *QUATRE, _carte(5, ("musique",)))

    assert rapport.seen == 5 and len(rapport.qobuz_non_lues) == 4  # le morceau (qobuz-morceau) n'en est pas
    assert "pour 4 cartes" in _message(rapport)
    seul = _passer(tmp_path / "seul", _carte(5, ("musique",)))
    assert seul.qobuz_non_lues == [] and "Qobuz non lu" not in _message(seul)


def test_une_carte_seule_se_dit_au_singulier(tmp_path):
    assert "Qobuz non lu pour 1 carte : MusicBrainz en panne (1)." in _message(_passer(tmp_path, _carte(3)))


def test_les_causes_se_comptent_de_la_plus_frequente_a_la_plus_rare_puis_par_ordre_alphabetique():
    rapport = rep.Report()
    for numero, cause in enumerate(("erreur", "budget", "MusicBrainz en panne", "budget"), start=1):
        rapport.record(_carte(numero), m.RecoOutcome(
            (), ((m.PLATFORM_QOBUZ, m.REASON_QOBUZ_NON_LU, cause),), m.REASON_QOBUZ_NON_LU))

    assert _message(rapport).endswith("Qobuz non lu pour 4 cartes : budget (2), MusicBrainz en panne (1), erreur (1).\nRien à compléter à la main.")


def test_qobuz_coupe_n_est_pas_non_lu_et_ne_part_pas(tmp_path, monkeypatch):
    monkeypatch.setenv("RECO_QOBUZ", "0")
    monkeypatch.setattr(pipeline, "chercher", lambda *a: pytest.fail("Qobuz coupé : aucune lecture"))

    rapport = _passer(tmp_path, *QUATRE)

    assert rapport.qobuz_disabled and rapport.qobuz_non_lues == [] and "Qobuz non lu" not in _message(rapport)


def test_musicbrainz_coupe_rend_les_cartes_non_lues_sans_aucune_lecture(tmp_path, monkeypatch):
    monkeypatch.setenv("RECO_MUSICBRAINZ", "0")
    monkeypatch.setattr(pipeline, "chercher", lambda *a: pytest.fail("MusicBrainz coupé : aucune lecture"))

    rapport = _passer(tmp_path, *QUATRE, avec_client=False)

    assert "Qobuz non lu pour 4 cartes : MusicBrainz coupé (4)." in _message(rapport)


def test_un_rapport_sans_le_champ_donne_le_message_d_avant():
    """Les doublures de rapport des tests de la chaîne (au plafond) n'ont pas `qobuz_non_lues` : `getattr`."""
    ancien = SimpleNamespace(linked=[], outcomes=[])

    assert _message(ancien) == "🔗 S6 : 0 lien(s) posé(s), 0 œuvre(s) créée(s), 0 réutilisée(s), 0 mention(s).\nRien à compléter à la main."


def test_le_rapport_de_la_cli_dit_les_cartes_non_lues(tmp_path):
    rapport = _passer(tmp_path, _carte(3))

    assert "Qobuz non lu : 1 carte" in rep.format_report(rapport)
    assert rep.report_payload(rapport)["qobuzNonLues"] == [
        {"id": "ubm-3", "title": "Album 3", "cause": "MusicBrainz en panne"}]
    propre = rep.Report(seen=1)
    assert "Qobuz non lu" not in rep.format_report(propre) and rep.report_payload(propre)["qobuzNonLues"] == []


class LecteurFerme:
    """Le lecteur de pages de l'étape, fermé pour `cause` : aucune page n'est jamais lue (L4)."""

    def __init__(self, cause: str) -> None:
        self.cause = cause

    def fermeture(self, actif: bool = True, budget: float = 0.0) -> str:
        return self.cause

    def lire(self, url: str):
        raise AssertionError("B fermée : aucune page ne se lit")


def _gb(i: int) -> str:
    return f"https://www.qobuz.com/gb-en/album/album-{i}/id{i}"


def _etrangeres(monkeypatch, par_carte: dict[str, str]) -> None:
    """C rend l'adresse donnée pour chaque carte (E12) ; une adresse `fr-fr` reste posée telle quelle (B4)."""
    monkeypatch.setattr(pipeline, "chercher", lambda client, reco, kind: qm.Lecture(par_carte[reco["id"]], m.REASON_LINKED))


def _passer_pages(racine: Path, cause: str, *cartes: dict, apply: bool = True):
    _poser(racine, *cartes)
    return pipeline.run(root=racine, session=None, sleep=0, apply=apply, client=qm.ClientMusicBrainz(),
                        lecteur=LecteurFerme(cause))


def test_le_message_compte_les_adresses_etrangeres_posees_et_non_les_fichiers_touches(tmp_path, monkeypatch):
    """F8, PR 6b T3 : trois cartes écrites, deux adresses étrangères (la troisième est une adresse `fr-fr`, posée sans page)."""
    _etrangeres(monkeypatch, {"ubm-1": _gb(1), "ubm-2": _gb(2), "ubm-3": "https://www.qobuz.com/fr-fr/album/album-3/id3"})

    rapport = _passer_pages(tmp_path, "budget de l'étape", *QUATRE[:3])

    assert rapport.written == 3
    assert [(c.reco_id, c.url, c.detail) for c in rapport.qobuz_etrangeres] == [
        ("ubm-1", _gb(1), "page française non lue : budget de l'étape"),
        ("ubm-2", _gb(2), "page française non lue : budget de l'étape")]
    assert "\nQobuz : 2 adresses étrangères posées : page française non lue : budget de l'étape (2).\n" in _message(rapport) + "\n"
    assert "Qobuz non lu" not in _message(rapport)  # une ligne à part : ces cartes ne sont pas « non lues »


def test_une_seule_adresse_etrangere_se_dit_au_singulier_et_les_details_se_comptent(tmp_path, monkeypatch):
    _etrangeres(monkeypatch, {"ubm-1": _gb(1)})
    assert "\nQobuz : 1 adresse étrangère posée : page française non lue : pages Qobuz coupées (1).\n" in _message(
        _passer_pages(tmp_path, "pages Qobuz coupées", QUATRE[0])) + "\n"
    rapport = rep.Report()
    for numero, detail in enumerate(("refus", "illisible", "refus"), start=1):
        rapport.record(_carte(numero), m.RecoOutcome(
            (m.MusicLink(m.PLATFORM_QOBUZ, "Qobuz", _gb(numero), "qobuz-locale:" + detail),), (), m.REASON_LINKED))
    assert _message(rapport).endswith("Qobuz : 3 adresses étrangères posées : refus (2), illisible (1).\nRien à compléter à la main.")


def test_une_adresse_etrangere_retiree_par_le_controle_n_est_pas_comptee_et_la_carte_reste_en_octets(tmp_path, monkeypatch):
    """L6 : un lien Qobuz apparaît sur la carte avant l'écriture ; `controle_qobuz` refuse l'adresse, qui n'a pas été posée."""
    def chercher(client, reco, kind):
        reco.setdefault("links", []).append({"label": "Qobuz", "url": "https://www.qobuz.com/fr-fr/album/deja/1"})
        return qm.Lecture(_gb(3), m.REASON_LINKED)

    monkeypatch.setattr(pipeline, "chercher", chercher)
    _poser(tmp_path, QUATRE[2])  # ubm-3 : Deezer ne la sert pas, seul Qobuz pourrait la faire écrire
    avant = (tmp_path / "src" / "ubm-3.json").read_bytes()

    rapport = pipeline.run(root=tmp_path, session=None, sleep=0, apply=True, client=qm.ClientMusicBrainz(),
                           lecteur=LecteurFerme("budget de l'étape"))

    assert rapport.qobuz_etrangeres == [] and rapport.written == 0 and rapport.reasons == {m.REASON_NO_MATCH: 1}
    assert "adresses étrangères" not in _message(rapport) and "adresse étrangère" not in _message(rapport)
    assert (tmp_path / "src" / "ubm-3.json").read_bytes() == avant


def test_b_coupee_le_message_dit_la_cause_de_la_page_francaise_non_lue(tmp_path, monkeypatch):
    """O1 et L4 : `RECO_QOBUZ_PAGES=0` (réglé par le conftest) ; le lecteur du processus est celui de `run`, jamais lancé."""
    _etrangeres(monkeypatch, {"ubm-1": _gb(1)})
    _poser(tmp_path, QUATRE[0])

    rapport = pipeline.run(root=tmp_path, session=None, sleep=0, apply=True, client=qm.ClientMusicBrainz())

    assert "Qobuz : 1 adresse étrangère posée : page française non lue : pages Qobuz coupées (1)." in _message(rapport)


def test_le_rapport_de_la_cli_dit_les_adresses_etrangeres(tmp_path, monkeypatch):
    _etrangeres(monkeypatch, {"ubm-1": _gb(1)})
    rapport = _passer_pages(tmp_path, "Qobuz a refusé", QUATRE[0])

    assert "Qobuz : 1 adresse étrangère posée" in rep.format_report(rapport)
    assert rep.report_payload(rapport)["qobuzEtrangeres"] == [
        {"id": "ubm-1", "title": "Album 1", "url": _gb(1), "detail": "page française non lue : Qobuz a refusé"}]
    propre = rep.Report(seen=1)
    assert "étrangère" not in rep.format_report(propre) and rep.report_payload(propre)["qobuzEtrangeres"] == []


def test_une_exception_de_la_lecture_dans_finaliser_ne_bloque_ni_la_publication_ni_le_message(tmp_path, monkeypatch):
    """E13 : sans `qobuz_sans_lever`, l'exception remonte de la passe des liens et l'épisode n'est pas finalisé."""
    def boum(client, reco, kind):
        raise RuntimeError("boum")

    monkeypatch.setattr(pipeline, "chercher", boum)
    episode = {"guid": "yt-1", "title": "S6-E04"}
    monkeypatch.setattr(tne, "a_finaliser", lambda *_a: [(None, episode)])
    monkeypatch.setattr(tne, "_recos_de", lambda *_a: [{"id": "ubm-3", "links": [{"url": "x"}]}])
    for nom in ("_fiches_tmdb", "_fiches_video", "_liens_wikidata", "_liens_boutique", "_liens_plateformes",
                "_liens_jeux", "_liens_youtube_music"):
        monkeypatch.setattr(tne, nom, lambda *_a: SimpleNamespace(servies=set()))
    publiees, messages, etat = [], [], {"finalized": [], "lastErrors": {}}
    _poser(tmp_path, _carte(3))

    tne.finaliser(
        "src", messages.append, etat, oeuvre=lambda *_a: SimpleNamespace(servies=set()), lock=contextlib.nullcontext,
        liens=lambda *_a: pipeline.run(root=tmp_path, session=None, sleep=0, apply=True, client=qm.ClientMusicBrainz()),
        publier=lambda *a, **k: publiees.append(a) or PLAN_PUBLIE)

    assert etat["finalized"] == ["yt-1"] and publiees == [("src", "yt-1")] and etat["lastErrors"] == {}
    assert "Qobuz non lu pour 1 carte : erreur (1)." in messages[0]
