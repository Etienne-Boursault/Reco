"""Tests du point d'entrée `tools/review_server.py` — cas non couverts par
`tests/test_review_server.py` (qui teste le nominal 127.0.0.1) :

- mode LAN explicite (`--host 0.0.0.0`) qui bascule `ALLOW_LAN` ;
- refus de démarrer quand un script pipeline (ou un autre serveur) tient le
  verrou → `exit 1` ;
- relâchement best-effort du verrou en sortie ;
- repli de `load_dotenv` quand `python-dotenv` n'est pas installé ;
- le HTTPS (PR-07b-1, PR07b-D5) : TLS-2, des variables incomplètes ou qui ne vont pas
  ensemble arrêtent le démarrage ; TLS-5, sans variable, la relecture reste en HTTP.

Aucun socket n'est ouvert : `HTTPServer` et `ServeurTLS` sont remplacés par des doublures
(le HTTPS de bout en bout : `test_review_tls.py`).
"""
from __future__ import annotations

import builtins
import contextlib
import importlib
import os
import subprocess
import sys
from pathlib import Path
from typing import ClassVar

import pytest

import review_handler_base
import review_server as rs
import review_tls
from review_lock import PipelineLockBusy, ServerLockBusy

FIXTURE_TLS = Path(__file__).parent / "fixtures" / "tls"


class _FakeServer:
    """Serveur factice : mémorise l'adresse, puis simule un Ctrl+C."""

    instances: ClassVar[list[_FakeServer]] = []

    def __init__(self, addr, handler):
        self.addr = addr
        self.handler = handler
        _FakeServer.instances.append(self)

    def serve_forever(self):
        raise KeyboardInterrupt


class _FakeServeurTLS(_FakeServer):
    def __init__(self, addr, handler, contexte):
        super().__init__(addr, handler)
        self.contexte = contexte


@pytest.fixture
def stub_server(monkeypatch):
    _FakeServer.instances = []
    monkeypatch.setattr(rs.Handler, "timeout", rs.Handler.timeout)  # `main()` le pose ; rendu après (T1-11)
    monkeypatch.setattr(rs, "HTTPServer", _FakeServer)
    monkeypatch.setattr(review_tls, "ServeurTLS", _FakeServeurTLS)
    for nom in (review_tls.VAR_CERTIFICAT, review_tls.VAR_CLE):
        monkeypatch.delenv(nom, raising=False)
    monkeypatch.setattr(rs, "_cleanup_orphan_tmp_files", lambda src: None)
    monkeypatch.setattr(rs, "load_dotenv", lambda *a, **k: False)
    return _FakeServer


@pytest.fixture(autouse=True)
def _restore_allow_lan(monkeypatch):
    """`main()` mute la globale `review_handler_base.ALLOW_LAN` ; on la restaure
    pour ne pas contaminer les autres tests de la suite."""
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN",
                        review_handler_base.ALLOW_LAN)


def test_localhost_does_not_enable_lan_mode(stub_server, monkeypatch):
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", False)
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: contextlib.nullcontext())
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    rs.main()

    assert review_handler_base.ALLOW_LAN is False
    assert stub_server.instances[0].addr == ("127.0.0.1", 8000)


@pytest.mark.parametrize("host", ["0.0.0.0", "192.168.0.10"])  # noqa: S104 — cas de test du mode LAN
def test_non_local_host_enables_lan_mode(stub_server, monkeypatch, host):
    """Binder ailleurs que sur localhost active explicitement le mode LAN."""
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", False)
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: contextlib.nullcontext())
    monkeypatch.setattr(sys, "argv",
                        ["review_server.py", "--source", "demo", "--host", host])

    rs.main()

    assert review_handler_base.ALLOW_LAN is True
    assert stub_server.instances[0].addr == (host, 8000)


def test_localhost_alias_stays_local(stub_server, monkeypatch):
    monkeypatch.setattr(review_handler_base, "ALLOW_LAN", False)
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: contextlib.nullcontext())
    monkeypatch.setattr(sys, "argv",
                        ["review_server.py", "--host", "localhost"])

    rs.main()

    assert review_handler_base.ALLOW_LAN is False


@pytest.mark.parametrize("exc", [
    PipelineLockBusy("un script pipeline tourne"),
    ServerLockBusy("un autre review_server tourne"),
])
def test_refuses_to_start_when_lock_is_busy(stub_server, monkeypatch, exc):
    """Verrou occupé → sortie en erreur AVANT d'ouvrir le moindre socket
    (sinon un script pipeline écraserait les validations manuelles)."""
    def _busy():
        raise exc

    monkeypatch.setattr(rs, "acquire_server_lock", _busy)
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    with pytest.raises(SystemExit) as err:
        rs.main()

    assert err.value.code == 1
    assert stub_server.instances == []


def test_lock_is_released_after_shutdown(stub_server, monkeypatch):
    events: list[str] = []

    class _Ctx:
        def __enter__(self):
            events.append("enter")
            return self

        def __exit__(self, *exc):
            events.append("exit")
            return False

    monkeypatch.setattr(rs, "acquire_server_lock", _Ctx)
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    rs.main()

    assert events == ["enter", "exit"]


def test_release_failure_is_swallowed(stub_server, monkeypatch):
    """Le relâchement du verrou est best-effort : une erreur au `__exit__` ne
    doit pas transformer un arrêt propre en traceback."""
    class _Ctx:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            raise RuntimeError("filelock déjà libéré")

    monkeypatch.setattr(rs, "acquire_server_lock", _Ctx)
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    rs.main()  # ne doit pas lever


def test_load_dotenv_fallback_when_package_missing(monkeypatch):
    """Sans `python-dotenv` (ex. portable LLM sans pip), le module doit
    s'importer quand même et exposer un `load_dotenv` neutre."""
    real_import = builtins.__import__

    def _no_dotenv(name, *args, **kwargs):
        if name == "dotenv":
            raise ImportError("python-dotenv non installé")
        return real_import(name, *args, **kwargs)

    try:
        monkeypatch.setattr(builtins, "__import__", _no_dotenv)
        monkeypatch.delitem(sys.modules, "dotenv", raising=False)
        degraded = importlib.reload(rs)
        assert degraded.load_dotenv("/chemin/inexistant/.env") is False
    finally:
        monkeypatch.undo()
        importlib.reload(rs)


def test_refuses_to_start_with_a_tool_that_writes_other_episodes(stub_server, monkeypatch):
    """PUB27 A (11/11) : tant que la publication passe par Git, la relecture ne
    réécrit pas les cartes d'autres épisodes."""
    monkeypatch.setenv("RECO_OEUVRE_RELECTURE", "1")
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: pytest.fail("verrou pris"))
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    with pytest.raises(SystemExit) as err:
        rs.main()

    assert err.value.code == 1
    assert stub_server.instances == []


def _poser_tls(monkeypatch, certificat: str | None, cle: str | None) -> None:
    for nom, fichier in ((review_tls.VAR_CERTIFICAT, certificat), (review_tls.VAR_CLE, cle)):
        if fichier is not None:
            monkeypatch.setenv(nom, str(FIXTURE_TLS / fichier))


@pytest.mark.parametrize(("certificat", "cle", "nommee"), [
    ("serveur-de-test.pem", None, review_tls.VAR_CLE),
    (None, "serveur-de-test-cle.pem", review_tls.VAR_CERTIFICAT),
    ("absent.pem", "serveur-de-test-cle.pem", review_tls.VAR_CERTIFICAT),
    ("serveur-de-test.pem", "absente-cle.pem", review_tls.VAR_CLE),
    ("serveur-de-test.pem", "autre-de-test-cle.pem", review_tls.VAR_CLE),
], ids=["sans-cle", "sans-certificat", "certificat-absent", "cle-absente", "cle-d-un-autre"])
def test_tls2_des_variables_incompletes_arretent_le_demarrage(stub_server, monkeypatch, caplog,
                                                             certificat, cle, nommee):
    """PR07b-D5 : jamais de repli en HTTP ; le message nomme la variable, jamais le contenu."""
    _poser_tls(monkeypatch, certificat, cle)
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: pytest.fail("verrou pris"))
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    with caplog.at_level("ERROR"), pytest.raises(SystemExit) as err:
        rs.main()

    assert err.value.code == 1
    assert stub_server.instances == []
    assert nommee in caplog.text
    assert "BEGIN" not in caplog.text
    contenu = (FIXTURE_TLS / "serveur-de-test-cle.pem").read_text().splitlines()[1]
    assert contenu[:16] not in caplog.text


def test_tls2_une_cle_chiffree_arrete_le_demarrage_au_lieu_de_demander_sa_phrase(monkeypatch):
    """T1-1 : sans `password`, OpenSSL ouvre la console et attend ; la borne coupe ce défaut (rouge)."""
    code = ("import review_tls, sys\n"
            "try: review_tls.contexte_tls({review_tls.VAR_CERTIFICAT: sys.argv[1], "
            "review_tls.VAR_CLE: sys.argv[2]})\n"
            "except review_tls.ConfigurationTLS as exc: print(exc)")
    sortie = subprocess.run(
        [sys.executable, "-c", code, str(FIXTURE_TLS / "serveur-de-test.pem"),
         str(FIXTURE_TLS / "serveur-de-test-cle-chiffree.pem")],
        capture_output=True, encoding="utf-8", timeout=20, stdin=subprocess.DEVNULL,
        env={**os.environ, "PYTHONPATH": str(Path(review_tls.__file__).parent)}, check=False)

    assert review_tls.VAR_CLE in sortie.stdout
    assert "chiffrée" in sortie.stdout
    assert "BEGIN" not in sortie.stdout


def test_tls2_un_fichier_illisible_au_chargement_n_est_pas_dit_mal_assorti(monkeypatch):
    """T2-4 (07b-1, tour 2) : un `OSError` hors de SSL (droits, fichier retiré en route) se dit illisible."""
    def refuser(self, *args, **kwargs):
        raise PermissionError(13, "refusé")
    monkeypatch.setattr(review_tls.ssl.SSLContext, "load_cert_chain", refuser)

    with pytest.raises(review_tls.ConfigurationTLS) as err:
        review_tls.contexte_tls({review_tls.VAR_CERTIFICAT: str(FIXTURE_TLS / "serveur-de-test.pem"),
                                 review_tls.VAR_CLE: str(FIXTURE_TLS / "serveur-de-test-cle.pem")})

    assert "illisible" in str(err.value)
    assert "ne vont pas ensemble" not in str(err.value)


def test_tls5_sans_variable_la_relecture_reste_en_http(stub_server, monkeypatch, caplog):
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: contextlib.nullcontext())
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    with caplog.at_level("INFO"):
        rs.main()

    assert type(stub_server.instances[0]) is _FakeServer
    assert "http://localhost:8000" in caplog.text
    assert "https://" not in caplog.text


def test_tls5_les_deux_variables_passent_en_https(stub_server, monkeypatch, caplog):
    _poser_tls(monkeypatch, "serveur-de-test.pem", "serveur-de-test-cle.pem")
    monkeypatch.setattr(rs, "acquire_server_lock", lambda: contextlib.nullcontext())
    monkeypatch.setattr(sys, "argv", ["review_server.py", "--source", "demo"])

    with caplog.at_level("INFO"):
        rs.main()

    assert type(stub_server.instances[0]) is _FakeServeurTLS
    assert stub_server.instances[0].contexte is not None
    assert "https://localhost:8000" in caplog.text
