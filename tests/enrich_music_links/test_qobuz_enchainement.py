"""Qobuz dans la passe : l'enchaînement par MusicBrainz et le retrait de la lecture de qobuz.com (T2, plan v4, 16/12/2026).

Aucun réseau : `Doublure` remplace la seule lecture HTTP du client (`_lire`) et sert
les fixtures de T1 ; l'arrêt, le budget et le compte des pannes restent ceux du vrai
client. Les attendus sont en dur (table E1 à E13 du plan, § 6).

Voisins non étendus, avec la raison : `test_resolve.py` éprouve les garde-fous de
Deezer, Apple et Spotify par `responses` (ici, pas un octet de réseau) ; `test_cli.py`
remplace `resolve_reco` en bloc, alors que l'ordre « résoudre, contrôler, écrire »
se joue ici sur le vrai `resolve_reco` et sur le disque.
"""
from __future__ import annotations

import inspect
import json
from pathlib import Path
from unittest.mock import MagicMock

import pytest

import music_links_matching as m
import music_links_pipeline as pipeline
import music_links_qobuz as mq
import qobuz_musicbrainz as qm

#: La vraie fabrique, prise à l'import, avant que le décor de conftest ne la remplace.
fabrique_reelle = pipeline._client_musicbrainz

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "liens" / "musicbrainz"
GB_EN = "https://www.qobuz.com/gb-en/album/civilisation-orelsan/0060075472911"
ALBUM = {"id": "ubm-1", "title": "Civilisation", "creator": "Orelsan", "types": ["album"],
         "status": "validated"}
MORCEAU = {"id": "ubm-2", "title": "Basique", "creator": "Orelsan", "types": ["musique"],
           "status": "validated"}
DEEZER = m.MusicLink(m.PLATFORM_DEEZER, "Deezer", "https://www.deezer.com/album/1", "deezer:album/1")


def _fixture(nom: str) -> dict:
    return json.loads((FIXTURES / nom).read_bytes())


class Doublure(qm.ClientMusicBrainz):
    """Le vrai client, sans HTTP : `_lire` sert les fixtures, ou lève ce qu'on lui demande."""

    def __init__(self, *, leve: Exception | None = None, **kw) -> None:
        kw.setdefault("etat", qm.EtatProcessus())
        super().__init__(horloge=lambda: 0.0, attente=lambda _s: None, **kw)
        self.leve, self.appels = leve, []

    def _lire(self, chemin, params):
        self.appels.append(chemin)
        if self.leve is not None:
            raise self.leve
        return _fixture({"/release-group": "civilisation-groupes.json",
                         "/release": "civilisation-editions.json"}[chemin])


@pytest.fixture
def mb_actif(monkeypatch):
    """MusicBrainz actif pour `run` (le décor le coupe) ; la fabrique reste interdite."""
    monkeypatch.delenv("RECO_MUSICBRAINZ")


def _autres_plateformes(monkeypatch, *, lien=True):
    """Deezer, Apple et Spotify sans réseau : Deezer pose son lien, les autres ne trouvent rien."""
    def faux(reco, session, *, platform, kind):
        if lien and platform == m.PLATFORM_DEEZER:
            return m.Resolution(DEEZER, m.REASON_LINKED)
        return m.Resolution(None, m.REASON_NO_MATCH)
    monkeypatch.setattr(pipeline, "_resolve_search", faux)


def _qobuz(sortie: m.RecoOutcome) -> list[tuple[str, str]]:
    return [(r, d) for p, r, d in sortie.refusals if p == m.PLATFORM_QOBUZ]


# ===== E1, E3 à E7, E10 : ce que dit la carte, état par état =================
def _arrete(c):
    c.arret = True


def _budget_epuise(c):
    c.etat.depense = c.budget


@pytest.mark.parametrize(("prepare", "reco", "attendu", "pannes"), [
    pytest.param(_arrete, ALBUM, [("qobuz-non-lu", "MusicBrainz arrêté")], 0, id="E4-arrete"),
    pytest.param(_budget_epuise, ALBUM, [("qobuz-non-lu", "budget")], 0, id="E5-budget"),
    pytest.param(lambda c: setattr(c, "leve", qm.Indisponible("en panne")), ALBUM,
                 [("qobuz-non-lu", "MusicBrainz en panne")], 1, id="E6-panne"),
    pytest.param(lambda c: None, {**ALBUM, "linksRejected": [GB_EN]},
                 [("qobuz-rejete", "adresse Qobuz de cet album déjà refusée")], 0, id="E10-rejete"),
    pytest.param(lambda c: None, ALBUM, [], 0, id="E7-lie"),
])
def test_la_carte_dit_pourquoi_qobuz_n_a_rien_pose(monkeypatch, prepare, reco, attendu, pannes):
    _autres_plateformes(monkeypatch, lien=False)
    client = Doublure()
    prepare(client)
    sortie = pipeline.resolve_reco(reco, session=None, qobuz_actif=True, musicbrainz=client)
    assert _qobuz(sortie) == attendu
    assert client.pannes == pannes
    if not attendu:  # E7 : le lien est posé tel quel, avec l'identifiant dans sa source
        assert [(x.platform, x.url, x.source) for x in sortie.links] == [
            (m.PLATFORM_QOBUZ, GB_EN, "qobuz:album/0060075472911")]
    if attendu and attendu[0][1] in ("MusicBrainz arrêté", "budget"):
        assert client.appels == []  # aucune requête une fois arrêté ou le budget épuisé


def test_sans_client_la_carte_attend_et_coupe_n_est_pas_interroge(monkeypatch):
    """E3 : MusicBrainz coupé = « non lu » ; E1 : Qobuz coupé = ni lu ni refusé, et aucune requête."""
    _autres_plateformes(monkeypatch, lien=False)
    assert _qobuz(pipeline.resolve_reco(ALBUM, session=None, qobuz_actif=True, musicbrainz=None)) == [
        ("qobuz-non-lu", "MusicBrainz coupé")]
    client = Doublure()
    sortie = pipeline.resolve_reco(ALBUM, session=None, qobuz_actif=False, musicbrainz=client)
    assert _qobuz(sortie) == [] and client.appels == []


def test_un_morceau_n_est_jamais_non_lu_et_ne_part_pas(monkeypatch):
    """E2 avant E3 : même sans client, un morceau est `qobuz-morceau`, jamais « attend »."""
    _autres_plateformes(monkeypatch, lien=False)
    client = Doublure()
    for musicbrainz in (None, client):
        sortie = pipeline.resolve_reco(MORCEAU, session=None, qobuz_actif=True, musicbrainz=musicbrainz)
        assert _qobuz(sortie) == [("qobuz-morceau", "")]
    assert client.appels == [] and client.pannes == 0


# ===== E13 : une exception ne coupe ni la carte ni le passage ==================
def test_une_exception_du_client_rend_la_carte_non_lue_et_les_autres_continuent(monkeypatch):
    journal = MagicMock()
    monkeypatch.setattr(pipeline, "log", journal)
    _autres_plateformes(monkeypatch)
    client = Doublure(leve=RuntimeError("boum"))
    sortie = pipeline.resolve_reco(ALBUM, session=None, qobuz_actif=True, musicbrainz=client)
    assert [x.platform for x in sortie.links] == [m.PLATFORM_DEEZER]
    assert _qobuz(sortie) == [("qobuz-non-lu", "erreur")]
    assert client.pannes == 1 and not client.arret
    assert journal.error.call_args.args[1:] == ("ubm-1", "RuntimeError")
    for _ in range(4):  # cinq cartes de suite : le client s'arrête pour le passage
        pipeline.resolve_reco(ALBUM, session=None, qobuz_actif=True, musicbrainz=client)
    assert client.arret


# ===== le retrait de la lecture de qobuz.com ===================================
def test_qobuz_com_n_est_plus_lu_par_requests():
    source = inspect.getsource(mq)
    assert "import requests" not in source and not hasattr(mq, "candidates")
    assert m.PLATFORM_QOBUZ not in pipeline._COLLECTEURS
    assert not hasattr(pipeline, "qobuz_candidates")


# ===== le client d'un passage : budget du processus, arrêt du client ============
def test_deux_clients_partagent_cadence_et_budget_mais_pas_l_arret():
    un, deux = fabrique_reelle(None, 7.0), fabrique_reelle()
    assert un is not deux and un.etat is deux.etat is qm.PROCESSUS
    assert (un.budget, deux.budget) == (7.0, qm.BUDGET)
    un.arret = True
    assert deux.arret is False


def test_run_cree_son_client_par_la_fabrique_avec_le_budget_de_la_cli(tmp_path, monkeypatch, mb_actif):
    with pytest.raises(AssertionError, match="client MusicBrainz créé sans réglage"):
        pipeline.run(root=tmp_path, session=None, sleep=0)  # la fabrique de conftest lève
    appels = []
    monkeypatch.setattr(pipeline, "_client_musicbrainz", lambda *a: appels.append(a))
    pipeline.run(root=tmp_path, session=None, sleep=0, budget_musicbrainz=42.0)
    assert appels == [(None, 42.0)]
    monkeypatch.setenv("RECO_QOBUZ", "0")  # coupé d'un côté ou de l'autre : aucun client créé
    pipeline.run(root=tmp_path, session=None, sleep=0)
    monkeypatch.delenv("RECO_QOBUZ")
    monkeypatch.setenv("RECO_MUSICBRAINZ", "0")
    pipeline.run(root=tmp_path, session=None, sleep=0)
    assert len(appels) == 1


# ===== R-14 : les deux variables se lisent une fois par passage =================
def _ecrire(racine: Path, reco: dict) -> Path:
    dossier = racine / "src"
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"{reco['id']}.json"
    chemin.write_text(json.dumps(reco, ensure_ascii=False), encoding="utf-8")
    return chemin


def test_un_reglage_change_en_cours_de_passage_n_a_d_effet_qu_au_suivant(tmp_path, monkeypatch, mb_actif):
    _autres_plateformes(monkeypatch, lien=False)
    _ecrire(tmp_path, ALBUM)
    _ecrire(tmp_path, {**ALBUM, "id": "ubm-3"})
    lus = []

    def chercher(client, reco, kind):
        lus.append(reco["id"])
        monkeypatch.setenv("RECO_QOBUZ", "0")  # coupé pendant la première carte
        monkeypatch.setenv("RECO_MUSICBRAINZ", "0")
        return qm.Lecture(None, m.REASON_NO_MATCH)

    monkeypatch.setattr(pipeline, "chercher", chercher)
    rapport = pipeline.run(root=tmp_path, session=None, sleep=0, client=Doublure())
    assert lus == ["ubm-1", "ubm-3"] and rapport.qobuz_disabled is False


# ===== F17 : le lien est contrôlé AVANT l'écriture =============================
DEJA = {"label": "Qobuz", "url": "https://www.qobuz.com/fr-fr/album/deja/1"}


@pytest.mark.parametrize("avec_deezer", [True, False])
@pytest.mark.parametrize(("lien", "reco", "cause"), [
    pytest.param(GB_EN + "?utm=x", ALBUM, "forme d'adresse refusée", id="forme"),
    pytest.param(GB_EN, {**ALBUM, "linksRejected": [GB_EN]}, "adresse déjà refusée par l'éditeur", id="rejetee"),
    pytest.param(GB_EN, {**ALBUM, "links": [DEJA]}, "lien Qobuz déjà présent", id="deja-la"),
])
def test_un_lien_qobuz_casse_juste_avant_l_ecriture_n_est_pas_ecrit(
        tmp_path, monkeypatch, lien, reco, cause, avec_deezer):
    journal = MagicMock()
    monkeypatch.setattr(pipeline, "log", journal)
    chemin = _ecrire(tmp_path, reco)
    qobuz = m.MusicLink(m.PLATFORM_QOBUZ, "Qobuz", lien, "qobuz:album/1")
    liens = (DEEZER, qobuz) if avec_deezer else (qobuz,)
    monkeypatch.setattr(pipeline, "resolve_reco", lambda *a, **k: m.RecoOutcome(liens, (), m.REASON_LINKED))

    rapport = pipeline.run(root=tmp_path, session=None, sleep=0, apply=True, client=None)

    urls = [x["url"] for x in json.loads(chemin.read_text(encoding="utf-8")).get("links", [])]
    assert not [u for u in urls if u != DEJA["url"] and "qobuz" in u]  # rien de Qobuz n'a été écrit
    assert (DEEZER.url in urls) is avec_deezer
    assert rapport.reasons == ({m.REASON_LINKED: 1} if avec_deezer else {m.REASON_QOBUZ_CONTROLE: 1})
    assert [x.platform for x in rapport.linked] == ([m.PLATFORM_DEEZER] if avec_deezer else [])
    assert any(cause in str(c.args) for c in journal.error.call_args_list)
