"""L'envoi du résumé au site : `tools/bord_envoi.py` (BV-4a, T9, plan § 3 « Table d'états de l'envoi », F4, F10, F17, R-7).

Un vrai serveur HTTP local (boucle locale, port libre, sous `RECO_BORD_ESSAI_HTTP=1`) joue le site : aucun appel réel.
Chaque ligne de la table des réponses du § 3 a son test (code de sortie, `envoi.json`), et chaque contrôle C1 à C6 est
cassé juste avant l'envoi : le serveur compte les `POST` (aucun ne part) et `envoi.json` dit pourquoi (F17).
Le monde est vide (aucune fiche) : le résumé est celui que la chaîne enverrait sans rien lire, et `tests/test_bord_resume.py`
couvre la construction. Les gardes de mémoire et de temps du shell (`bord-v2.sh`, T10) ne sont pas ici.
"""
from __future__ import annotations

import http.server
import json
import logging
import socket
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

import bord_envoi
import bord_resume
import common
from bord_propre import propre
from test_bord_contenu import annonce_un_bouton, ecrire_rapport

CLE = "cle-d-essai-secrete-0042"
MAINTENANT = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
OUTILS = Path(__file__).resolve().parent.parent / "tools"


class Site:
    """Le site d'essai : il compte, enregistre et répond ce qu'on lui dit de répondre."""

    def __init__(self) -> None:
        self.posts: list[dict[str, Any]] = []
        self.gets = 0
        self.reponse: tuple[int, bytes, dict[str, str]] = (200, b'{"ok":true,"actions":[],"total":0}', {})
        self.lit_le_corps = True
        self.attente = 0.0
        self.audience: bytes | None = None


def _corps(donnees: Any) -> bytes:
    return donnees if isinstance(donnees, bytes) else json.dumps(donnees).encode("utf-8")


def repondre(site: Site, code: int, corps: Any = b"", **entetes: str) -> None:
    site.reponse = (code, _corps(corps), {k.replace("_", "-"): v for k, v in entetes.items()})


@pytest.fixture
def site(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Site]:
    etat = Site()

    class Gestionnaire(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_a: Any) -> None:
            return

        def _repondre(self, code: int, corps: bytes, entetes: dict[str, str]) -> None:
            self.send_response(code)
            for nom, valeur in entetes.items():
                self.send_header(nom, valeur)
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)

        def do_GET(self) -> None:  # l'audience (`bord_distant`)
            etat.gets += 1
            if etat.audience is None:
                self._repondre(404, b"", {"Connection": "close"})
            else:
                self._repondre(200, etat.audience, {"Content-Type": "application/json"})

        def do_POST(self) -> None:
            taille = int(self.headers.get("Content-Length") or 0)
            corps = self.rfile.read(taille) if etat.lit_le_corps else b""
            etat.posts.append({"chemin": self.path, "cle": self.headers.get("X-Reco-Cle"), "corps": corps, "taille": taille})
            time.sleep(etat.attente)
            code, reponse, entetes = etat.reponse
            try:
                self._repondre(code, reponse, entetes)
            except OSError:
                pass

    serveur = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Gestionnaire)
    serveur.daemon_threads = True
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    for nom, dossier in (("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"), ("ITEMS_DIR", "items"), ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    monkeypatch.setenv("RECO_AUDIENCE_KEY", CLE)
    monkeypatch.setenv("RECO_BORD_URL", f"http://127.0.0.1:{serveur.server_address[1]}")
    monkeypatch.setenv("RECO_BORD_ESSAI_HTTP", "1")
    monkeypatch.setenv("RECO_METRICS_DB", str(tmp_path / "absente.sqlite"))
    monkeypatch.delenv("RECO_BORD_DIR", raising=False)
    monkeypatch.setattr("review_render.load_groups", lambda _s: ({}, {}, {}))  # pas le vrai corpus : lent et sans rapport
    monkeypatch.setattr("bord_distant._ATTENTE_VERROU", 0)
    yield etat
    serveur.shutdown()
    serveur.server_close()


@pytest.fixture
def bord(tmp_path: Path) -> Path:
    return tmp_path / "output" / "bord"


def envoi_json(bord: Path) -> dict[str, Any]:
    return json.loads((bord / "envoi.json").read_text(encoding="utf-8"))


def lancer() -> int:
    return bord_envoi.envoyer(maintenant=MAINTENANT)


# --- La table des réponses du site (§ 3) ------------------------------------------------------------------------------

REPONSES = [
    # (nom, code HTTP, corps, en-têtes, code de sortie, état d'`envoi.json`, raison)
    ("409", 409, {"erreur": "résumé plus ancien"}, {}, 1, "refuse", "le site a un résumé plus récent"),
    ("400-version", 400, {"erreur": "format refusé"}, {}, 2, "refuse", "format refusé : version du résumé inconnue du site"),
    ("400-autre", 400, {"erreur": "n'importe quoi"}, {}, 2, "refuse", "résumé refusé par le site"),
    ("413", 413, b"", {}, 2, "refuse", "résumé trop gros pour le site"),
    ("404-apres-bascule", 404, b"", {}, 2, "refuse", "adresse inconnue ou clé refusée"),
    ("401", 401, b"", {}, 2, "refuse", "adresse inconnue ou clé refusée"),
    ("403", 403, b"", {}, 2, "refuse", "adresse inconnue ou clé refusée"),
    ("503-page-avant-bascule", 503, b"<html>maintenance</html>", {"Retry_After": "120"}, 4, "panne",
     "site indisponible (maintenance, ou clé refusée avant la bascule)"),
    ("503-json", 503, {"erreur": "écriture impossible"}, {"Content_Type": "application/json"}, 1, "panne", "site : écriture impossible"),
    ("429", 429, b"", {}, 1, "panne", "trop d'envois"),
    # Revue de BV-4a, tour 1, constat 8 : un 3xx rend 2 (rien ne se retente sans qu'on agisse) : l'état dit « refuse », comme tout code 2.
    ("302", 302, b"", {"Location": "https://example.org/"}, 2, "refuse", "redirection : RECO_BORD_URL à corriger"),
    ("500", 500, {"erreur": "défaut"}, {}, 1, "panne", "HTTP 500"),
    ("408", 408, b"", {}, 1, "panne", "HTTP 408"),
    ("200-illisible", 200, b"pas du json", {}, 1, "panne", "réponse illisible"),
    ("200-sans-ok", 200, {"ok": False, "actions": []}, {}, 1, "panne", "réponse illisible"),
]


@pytest.mark.parametrize(("code_http", "corps", "entetes", "sortie", "etat", "raison"), [r[1:] for r in REPONSES],
                         ids=[r[0] for r in REPONSES])
def test_chaque_reponse_du_site_a_son_code_et_son_envoi_json(
        site: Site, bord: Path, code_http: int, corps: Any, entetes: dict[str, str], sortie: int, etat: str, raison: str) -> None:
    repondre(site, code_http, corps, **entetes)
    assert lancer() == sortie
    assert len(site.posts) == 1
    assert envoi_json(bord) == {"etat": etat, "quand": MAINTENANT.isoformat(timespec="seconds"), "raison": raison}
    assert not (bord / "resume-envoye.json").exists()  # rien n'est dit « envoyé » quand le site n'a pas gardé le résumé


def test_les_raisons_d_envoi_json_sont_des_phrases_fixes_que_le_filtre_laisse_passer_inchangees() -> None:
    toutes = [r[6] for r in REPONSES] + list(bord_envoi.RAISONS.values())
    assert toutes
    for raison in toutes:
        assert propre(raison, 120, "REPLI") == raison, raison


def test_un_resume_garde_rend_0_dit_ok_et_garde_ce_qui_est_parti(site: Site, bord: Path) -> None:
    assert lancer() == 0
    [post] = site.posts
    assert post["chemin"] == "/api/bord/resume" and post["cle"] == CLE
    parti = json.loads(post["corps"])
    assert parti["version"] == 1 and parti["genere"] == "2026-12-08T12:00:00+00:00" and parti["reseaux"] is None
    assert envoi_json(bord) == {"etat": "ok", "quand": "2026-12-08T12:00:00+00:00", "raison": None}
    assert json.loads((bord / "resume-envoye.json").read_text(encoding="utf-8")) == parti
    assert not (bord / "actions-recues.json").exists()  # Q-B4a-5, option A


def test_le_resume_suivant_porte_l_issue_du_precedent(site: Site, bord: Path) -> None:
    repondre(site, 500)
    lancer()
    repondre(site, 200, {"ok": True, "actions": [], "total": 0})
    lancer()
    assert json.loads(site.posts[1]["corps"])["envoi"] == {
        "etat": "panne", "quand": "2026-12-08T12:00:00+00:00", "raison": "HTTP 500"}


def test_200_avec_des_actions_null_est_garde_sans_alerte(site: Site, bord: Path, caplog: pytest.LogCaptureFixture) -> None:
    repondre(site, 200, {"ok": True, "actions": None, "total": 0})
    with caplog.at_level(logging.WARNING):
        assert lancer() == 0
    assert envoi_json(bord)["raison"] is None and "bord-clics" not in caplog.text


def test_200_avec_des_clics_remis_est_garde_et_alerte_seule_sans_actions_recues(
        site: Site, bord: Path, caplog: pytest.LogCaptureFixture) -> None:
    """Q-B4a-5, option A : le site ne devrait remettre aucun clic ; s'il le fait, une alerte et rien d'autre."""
    repondre(site, 200, {"ok": True, "actions": [{"id": "a" * 8, "type": "x", "cible": "y"}, {"id": "b" * 8}], "total": 2})
    with caplog.at_level(logging.WARNING):
        assert lancer() == 0
    assert envoi_json(bord) == {"etat": "ok", "quand": "2026-12-08T12:00:00+00:00", "raison": "2 clics remis sans être appliqués"}
    assert "bord-clics" in caplog.text and "2 clics" in caplog.text
    assert not (bord / "actions-recues.json").exists()
    assert sorted(p.name for p in bord.iterdir() if p.suffix == ".json") == ["distant.json", "envoi.json", "resume-envoye.json"]


def test_une_reponse_trop_grosse_est_une_panne(site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(bord_envoi, "REPONSE_MAX", 100)
    repondre(site, 200, {"ok": True, "actions": [], "total": 0, "bourrage": "x" * 500})
    assert lancer() == 1
    assert envoi_json(bord)["raison"] == "réponse trop grosse"


def test_un_site_qui_ne_repond_pas_a_temps_est_une_panne_de_delai(site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(bord_envoi, "DELAI", 0.3)
    site.attente = 1.5
    assert lancer() == 1
    assert envoi_json(bord) == {"etat": "panne", "quand": "2026-12-08T12:00:00+00:00", "raison": "délai dépassé"}


def test_un_site_eteint_est_une_panne_reseau(site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    with socket.socket() as libre:
        libre.bind(("127.0.0.1", 0))
        port = libre.getsockname()[1]
    monkeypatch.setenv("RECO_BORD_URL", f"http://127.0.0.1:{port}")
    assert lancer() == 1
    assert envoi_json(bord)["etat"] == "panne" and envoi_json(bord)["raison"].startswith("réseau : ")


# --- La clé ne sort jamais --------------------------------------------------------------------------------------------

def test_la_cle_n_est_ecrite_ni_dans_un_fichier_ni_au_journal_ni_a_l_ecran(
        site: Site, bord: Path, caplog: pytest.LogCaptureFixture, capsys: pytest.CaptureFixture[str]) -> None:
    caplog.set_level(logging.DEBUG)
    for code, corps in ((500, f"défaut {CLE}".encode()), (400, {"erreur": CLE}), (200, {"ok": True, "actions": [], "total": 0})):
        repondre(site, code, corps)
        lancer()
    vu = capsys.readouterr()
    assert CLE not in caplog.text and CLE not in vu.out and CLE not in vu.err
    assert all(CLE not in p.read_text(encoding="utf-8", errors="replace") for p in bord.rglob("*") if p.is_file())


# --- Chaque contrôle joue avant le POST (F17) ----------------------------------------------------------------------------

def aucun_post_et_la_raison(site: Site, bord: Path, sortie: int, raison: str) -> None:
    assert lancer() == sortie
    assert site.posts == []  # aucune requête d'envoi n'est partie
    assert envoi_json(bord)["etat"] == "refuse" and envoi_json(bord)["raison"] == raison


def test_c1_sans_cle_rien_n_est_lu_ni_ecrit_ni_appele(site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RECO_AUDIENCE_KEY", "")
    assert lancer() == 3
    assert site.posts == [] and site.gets == 0 and not bord.exists()


@pytest.mark.parametrize(("url", "essai"), [("http://127.0.0.1:9", None), ("http://127.0.0.1:9", "true"),
                                            ("http://example.org", "1")])
def test_c2_une_adresse_http_hors_essai_ou_hors_boucle_locale_est_refusee(
        site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch, url: str, essai: str | None) -> None:
    monkeypatch.setenv("RECO_BORD_URL", url)
    if essai is None:
        monkeypatch.delenv("RECO_BORD_ESSAI_HTTP")
    else:
        monkeypatch.setenv("RECO_BORD_ESSAI_HTTP", essai)
    aucun_post_et_la_raison(site, bord, 2, "adresse refusée")
    assert site.gets == 0


def test_c4_un_corps_de_65_kio_qui_ne_se_coupe_pas_est_refuse_sans_envoi(
        site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    vrai = bord_resume.construire

    def gros(*a: Any, **k: Any) -> dict[str, Any]:
        return {**vrai(*a, **k), "episode": {"titre": "x" * 65 * 1024}}
    monkeypatch.setattr(bord_resume, "construire", gros)
    aucun_post_et_la_raison(site, bord, 2, "résumé trop gros")


def test_c4_un_resume_trop_gros_mais_coupable_part_coupe_sous_64_kio(site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    vrai = bord_resume.construire

    def large(*a: Any, **k: Any) -> dict[str, Any]:
        r = vrai(*a, **k)
        ligne = {"bloc": "liens", "texte": "x" * 290, "guid": None, "inconnu": False, "note": False, "href": None}
        r["afaire"] = {"liste": [ligne] * 30, "total": 30}
        r["titres"] = {"pages": [{"chemin": f"/p/{i}", "titre": "t" * 190} for i in range(50)] * 3, "recos": []}
        return r
    monkeypatch.setattr(bord_resume, "construire", large)
    monkeypatch.setattr(bord_resume, "TAILLE_MAX", 12_000)
    assert lancer() == 0
    assert len(site.posts[0]["corps"]) <= 12_000


def test_c5_une_horloge_en_arriere_est_refusee_sans_envoi_et_sans_ecraser_le_dernier(site: Site, bord: Path) -> None:
    bord.mkdir(parents=True)
    dernier = json.dumps({"genere": "2026-12-08T13:00:00+00:00"})
    (bord / "resume-envoye.json").write_text(dernier, encoding="utf-8")
    aucun_post_et_la_raison(site, bord, 2, "horloge en arrière")
    assert (bord / "resume-envoye.json").read_text(encoding="utf-8") == dernier


def test_c5_le_meme_instant_que_le_dernier_envoi_part_et_un_fichier_illisible_ne_bloque_pas(site: Site, bord: Path) -> None:
    bord.mkdir(parents=True)
    (bord / "resume-envoye.json").write_text(json.dumps({"genere": "2026-12-08T12:00:00+00:00"}), encoding="utf-8")
    assert lancer() == 0
    (bord / "resume-envoye.json").write_text("{", encoding="utf-8")
    assert lancer() == 0 and len(site.posts) == 2


@pytest.mark.parametrize("genere", ["2026-12-08T12:00:00", "2026-12-08", "2026-12-08T11:00:00"])
def test_c5_un_genere_sans_fuseau_ne_leve_pas_et_ne_bloque_pas_l_envoi(
        site: Site, bord: Path, caplog: pytest.LogCaptureFixture, genere: str) -> None:
    # Revue de BV-4a, tour 1, constat 5 : comparer une date naïve à une date avec fuseau lève `TypeError`, hors de tout `try` ;
    # le code de sortie n'était plus celui de la table. Comme un fichier illisible : horloge non contrôlée, dit au journal (F4).
    caplog.set_level(logging.WARNING)
    bord.mkdir(parents=True)
    (bord / "resume-envoye.json").write_text(json.dumps({"genere": genere}), encoding="utf-8")
    assert lancer() == 0
    assert len(site.posts) == 1
    assert "sans fuseau" in caplog.text


# Revue de BV-4a, tour 1, constat 9 (F2) : « le site refuse la clé » est une règle, `bord_url.cle_refusee`, que `_juger` (envoi)
# et `_appeler` (audience, `test_bord_distant.py`) importent ; la même table de cas joue les deux.
CODES_CLE = [(401, True), (403, True), (404, True), (400, False), (405, False), (410, False), (500, False), (503, False)]


@pytest.mark.parametrize(("code_http", "refusee"), CODES_CLE)
def test_la_regle_de_la_cle_refusee_est_celle_de_juger(code_http: int, refusee: bool) -> None:
    import bord_url
    assert bord_url.cle_refusee(code_http) is refusee
    assert (bord_envoi._juger(code_http, b"")[1] == bord_envoi.RAISONS["cle"]) is refusee


def test_c6_un_lien_retirable_est_un_defaut_de_code_refuse_sans_envoi(
        site: Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ecrire_rapport(tmp_path / "output" / "liens", "2026-12-04", morts={"https://mort.example.org/a": ("HTTP 404", ["ubm-0006"])})
    annonce_un_bouton(monkeypatch)
    aucun_post_et_la_raison(site, bord, 2, "défaut de code : un bouton de retrait est annoncé, clics coupés")


def test_un_defaut_dans_la_construction_est_une_panne_notee_et_rien_ne_part(
        site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def casse(*_a: Any, **_k: Any) -> Any:
        raise RuntimeError("interne")
    monkeypatch.setattr(bord_resume, "construire", casse)
    assert lancer() == 1
    assert site.posts == [] and envoi_json(bord) == {
        "etat": "panne", "quand": "2026-12-08T12:00:00+00:00", "raison": "erreur interne : RuntimeError"}


def test_une_panne_dont_envoi_json_ne_s_ecrit_pas_rend_1(site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Revue de BV-4a, dernier tour, constat 3 : avec un site qui a GARDÉ le résumé, la même panne locale rend 5 (`test_bord_envoi_notes.py`).
    repondre(site, 500, {"erreur": "défaut"})

    def disque_plein(*_a: Any, **_k: Any) -> None:
        raise OSError("plein")
    monkeypatch.setattr(common, "atomic_write_text", disque_plein)
    assert lancer() == 1


# --- Le titrage lit l'audience du site (T7) -----------------------------------------------------------------------------

def test_les_titres_viennent_de_l_audience_lue_juste_avant(site: Site, tmp_path: Path) -> None:
    (tmp_path / "items" / "un-bon-moment").mkdir(parents=True)
    (tmp_path / "items" / "un-bon-moment" / "00080c17.json").write_text('{"id": "00080c17", "title": "Paranormal"}', encoding="utf-8")
    site.audience = json.dumps({"genere": "2026-12-08T11:59:00.000Z", "sept": None, "trente": None, "jours": [],
                                "signalements": {"etat": "lu", "total": 0, "enAttente": []},
                                "pagesATitrer": ["/un-bon-moment/oeuvre/00080c17"]}).encode()
    assert lancer() == 0
    assert json.loads(site.posts[0]["corps"])["titres"]["pages"] == [
        {"chemin": "/un-bon-moment/oeuvre/00080c17", "titre": "Paranormal"}]


def test_sans_audience_le_resume_part_quand_meme_sans_titres(site: Site) -> None:
    assert lancer() == 0
    assert "titres" not in json.loads(site.posts[0]["corps"])


# --- R-7 : le site ferme sans lire le corps ------------------------------------------------------------------------------

COUPURE = "connexion coupée pendant l'envoi : clé refusée ou corps trop gros ?"


def corps_de_60_kio(monkeypatch: pytest.MonkeyPatch) -> None:
    vrai = bord_resume.construire
    monkeypatch.setattr(bord_resume, "construire", lambda *a, **k: {**vrai(*a, **k), "episode": {"titre": "x" * 60_000}})


def test_r7_une_coupure_pendant_l_ecriture_est_une_panne_retentable(site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Cas forcé : le site referme brutalement (RST) dès la requête reçue, avant d'avoir lu le corps."""
    ecoute = socket.socket()
    ecoute.bind(("127.0.0.1", 0))
    ecoute.listen(1)

    def couper() -> None:
        conn, _ = ecoute.accept()
        conn.recv(1024)
        conn.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, b"\x01\x00\x00\x00\x00\x00\x00\x00")
        conn.close()
    fil = threading.Thread(target=couper, daemon=True)
    fil.start()
    monkeypatch.setenv("RECO_BORD_URL", f"http://127.0.0.1:{ecoute.getsockname()[1]}")
    monkeypatch.setattr("bord_distant.rafraichir", lambda **_k: "frais")  # le faux serveur n'accepte qu'une connexion : le POST
    monkeypatch.setattr("bord_distant.lire", lambda **_k: {"donnees": None})
    corps_de_60_kio(monkeypatch)
    assert lancer() == 1
    fil.join(5)
    ecoute.close()
    assert envoi_json(bord) == {"etat": "panne", "quand": "2026-12-08T12:00:00+00:00", "raison": COUPURE}


def test_r7_essai_reel_un_404_close_envoye_sans_lire_un_corps_de_60_kio(
        site: Site, bord: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    """L'essai qui tranche R-7 : ce que `urllib` reçoit quand le site répond 404 + `Connection: close` sans lire.

    Le résultat dépend du système et de la taille des tampons : le test accepte les deux issues que le plan prévoit (le 404
    est reçu, ou une coupure) et chacune doit donner son code ; il écrit l'issue observée (`pytest -s`) pour le journal.
    """
    site.lit_le_corps = False
    repondre(site, 404, b"", Connection="close")
    corps_de_60_kio(monkeypatch)
    sortie = lancer()
    raison = envoi_json(bord)["raison"]
    with capsys.disabled():
        sys.stderr.write(f"\nR-7 observé ({sys.platform}) : code {sortie}, « {raison} »\n")
    assert (sortie, raison) in {(2, "adresse inconnue ou clé refusée"), (1, COUPURE)}


# --- Les codes de sortie, par le vrai point d'entrée ----------------------------------------------------------------------

def test_main_rend_0_pour_un_resume_garde(site: Site) -> None:
    assert bord_envoi.main([]) == 0


def test_main_rend_1_pour_une_panne_retentable(site: Site) -> None:
    repondre(site, 500)
    assert bord_envoi.main([]) == 1


def test_main_rend_2_pour_un_refus(site: Site) -> None:
    repondre(site, 404)
    assert bord_envoi.main([]) == 2


def test_main_rend_4_pour_un_site_indisponible(site: Site) -> None:
    repondre(site, 503, b"<html>maintenance</html>", Retry_After="60")
    assert bord_envoi.main([]) == 4


def _commande(tmp_path: Path, **env: str) -> SimpleNamespace:
    base = {k: v for k, v in __import__("os").environ.items() if not k.startswith(("RECO_BORD", "RECO_AUDIENCE"))}
    fait = subprocess.run([sys.executable, str(OUTILS / "bord_envoi.py")], cwd=tmp_path, env={**base, **env},
                          capture_output=True, text=True, timeout=120, check=False)
    return SimpleNamespace(code=fait.returncode, texte=fait.stdout + fait.stderr)


def test_la_commande_rend_3_sans_cle_et_n_ecrit_rien(tmp_path: Path) -> None:
    dossier = tmp_path / "bord"
    fait = _commande(tmp_path, RECO_BORD_DIR=str(dossier))
    assert fait.code == 3 and not dossier.exists()


def test_la_commande_rend_2_pour_une_adresse_refusee_et_ne_cite_pas_la_cle(tmp_path: Path) -> None:
    dossier = tmp_path / "bord"
    fait = _commande(tmp_path, RECO_BORD_DIR=str(dossier), RECO_AUDIENCE_KEY=CLE, RECO_BORD_URL="http://example.org",
                     RECO_METRICS_DB=str(tmp_path / "absente.sqlite"))
    assert fait.code == 2 and CLE not in fait.texte
    assert json.loads((dossier / "envoi.json").read_text(encoding="utf-8"))["raison"] == "adresse refusée"

