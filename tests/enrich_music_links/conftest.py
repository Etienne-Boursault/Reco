"""Décor commun aux tests de l'enrichissement musical.

Deux plateformes doivent être NEUTRALISÉES par défaut, sinon les tests
dépendraient de la machine qui les lance :

  - **Spotify** lit ses identifiants dans l'environnement, et
    `spotify_credentials()` charge `tools/.env` au passage. Supprimer les
    variables ne suffit donc pas : sur un poste qui possède ce fichier (celui de
    l'éditeur), `load_dotenv` les remettrait et la passe partirait sur le
    réseau. On remplace la fonction elle-même.
  - **Qobuz** passe par MusicBrainz, un vrai service sur le réseau. Les tests
    qui ne parlent pas de Qobuz n'ont pas à l'attendre : `RECO_MUSICBRAINZ=0`, et
    la fabrique du client LÈVE si un test la déclenche sans l'avoir voulu (aucun
    réseau, jamais). Son interrupteur d'exploitation (`RECO_QOBUZ`) est remis à
    l'état actif : sur une machine qui l'a coupé, les tests qui attendent un
    refus de Qobuz verraient un `qobuz-disabled`.

Un test qui porte sur l'une des deux remplace simplement ces doubles : son
`monkeypatch` s'applique après celui du décor.
"""
from __future__ import annotations

import pytest


def _fabrique_interdite(*_a, **_k):
    raise AssertionError("client MusicBrainz créé sans réglage : un test doit le fournir (réseau interdit)")


@pytest.fixture(autouse=True)
def spotify_et_qobuz_muets(monkeypatch):
    """Spotify sans identifiants et MusicBrainz coupé, sauf mention contraire."""
    import music_links_clients
    import music_links_pipeline

    monkeypatch.setattr(music_links_clients, "spotify_credentials", lambda: None)
    monkeypatch.setattr(music_links_pipeline, "spotify_credentials", lambda: None)
    monkeypatch.setattr(music_links_pipeline, "_client_musicbrainz", _fabrique_interdite)
    monkeypatch.delenv("RECO_QOBUZ", raising=False)
    monkeypatch.delenv("RECO_SPOTIFY", raising=False)
    monkeypatch.setenv("RECO_MUSICBRAINZ", "0")


# ===== Qobuz par MusicBrainz : le faux service et l'horloge simulée ===========
# (partagés par `test_qobuz_musicbrainz.py` et `test_qobuz_musicbrainz_coupure.py`)
@pytest.fixture
def mb():
    import responses

    with responses.RequestsMock(assert_all_requests_are_fired=False) as rsps:
        yield rsps


@pytest.fixture
def temps():
    from _musicbrainz_fakes import Temps

    return Temps()


@pytest.fixture
def client(temps):
    from _musicbrainz_fakes import _nouveau

    return _nouveau(temps)


# ===== Qobuz par Obscura : le vrai binaire, un serveur local (PR 6b, T1) ======
@pytest.fixture
def binaire_obscura(monkeypatch):
    """Le chemin du vrai Obscura, ou le test est sauté (`RECO_OBSCURA`, sinon `obscura` sur le PATH)."""
    import os
    import shutil

    binaire = os.environ.get("RECO_OBSCURA") or shutil.which("obscura")
    if not binaire:
        pytest.skip("Obscura absent (RECO_OBSCURA non réglé et `obscura` introuvable sur le PATH)")
    monkeypatch.setenv("RECO_OBSCURA", binaire)
    return binaire


@pytest.fixture
def serveur_local():
    from _serveur_local import ServeurLocal

    serveur = ServeurLocal()
    yield serveur
    serveur.arreter()
