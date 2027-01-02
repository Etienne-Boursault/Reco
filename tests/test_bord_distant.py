"""Tests de `tools/bord_distant.py` — la lecture de l'audience du site par la chaîne (BV-4a, T7).

Aucun appel réseau réel : l'ouvreur d'urllib est remplacé par un ouvreur construit avec un faux gestionnaire
(`FauxReseau`, http et https), qui garde chaque requête reçue ; un seul test parle à un petit serveur local d'essai
(boucle locale, sans délai). Le cache vit sous `RECO_BORD_DIR` (un dossier temporaire). La clé d'essai est visiblement
fausse : chaque test de panne vérifie qu'elle ne sort ni du journal, ni de la sortie, ni d'aucun fichier écrit.
Le contrôle d'adresse lui-même (`bord_url`) a ses tests (`test_bord_url.py`) ; ici on vérifie qu'`adresse()` s'y plie,
et qu'une adresse refusée n'envoie aucune requête.
"""
from __future__ import annotations

import email.message
import http.server
import io
import json
import logging
import threading
import types
import urllib.error
import urllib.request
import urllib.response
from datetime import UTC, datetime, timedelta
from pathlib import Path

import filelock
import pytest

import bord_distant as bd
import common
import vignettes_episodes

CLE = "FAUSSE-CLE-DESSAI-0000"
MAINTENANT = datetime(2026, 12, 8, 9, 30, tzinfo=UTC)
RESUME = {"genere": "2026-12-08T09:30:00.000Z", "perimetre": "tout le site", "sept": None, "trente": None, "jours": [],
          "erreur": None, "signalements": {"etat": "lu", "total": 0, "enAttente": []}, "pagesATitrer": ["/a", "/b"]}


class FauxReseau(urllib.request.HTTPHandler, urllib.request.HTTPSHandler):
    """Rend les réponses prévues, dans l'ordre, et garde (url, en-têtes) de chaque requête. Sous-classe les deux
    gestionnaires par défaut, pour qu'`build_opener` ne les ajoute pas : aucun octet ne sort de la machine."""

    def __init__(self, *reponses):
        super().__init__()
        self.reponses = list(reponses)
        self.requetes: list[tuple[str, dict[str, str]]] = []

    def _repondre(self, req):
        self.requetes.append((req.full_url, dict(req.header_items())))
        reponse = self.reponses.pop(0)
        if isinstance(reponse, BaseException):
            raise reponse
        code, entetes, corps, url = (*reponse, None)[:4]
        message = email.message.Message()
        for nom, valeur in entetes.items():
            message[nom] = valeur
        flux = io.BytesIO(corps) if isinstance(corps, bytes) else corps
        rendu = urllib.response.addinfourl(flux, message, url or req.full_url, code)
        rendu.msg = "faux"
        return rendu

    http_open = https_open = _repondre


@pytest.fixture(autouse=True)
def bord(tmp_path, monkeypatch):
    d = tmp_path / "bord"
    monkeypatch.setenv("RECO_BORD_DIR", str(d))
    monkeypatch.setenv("RECO_AUDIENCE_KEY", CLE)
    monkeypatch.setenv("RECO_BORD_URL", "https://exemple.test")
    for nom in ("RECO_BORD_ESSAI_HTTP", "RECO_GARDE_ECRITURE", "RECO_TOUR_VERROU"):
        monkeypatch.delenv(nom, raising=False)
    monkeypatch.setattr(bd, "_ATTENTE_VERROU", 0)  # les tests n'attendent pas 60 s
    return d


def _serveur(monkeypatch, *reponses) -> FauxReseau:
    faux = FauxReseau(*reponses)
    ouvreur = urllib.request.build_opener(bd._SansRedirection, faux)
    monkeypatch.setattr(bd, "_ouvreur", lambda: ouvreur)
    return faux


def _ok(corps=None):
    return (200, {"Content-Type": "application/json"}, json.dumps(corps or RESUME).encode())


def _cache(bord) -> dict:
    return json.loads((bord / "distant.json").read_text(encoding="utf-8"))


def _ecrire_cache(bord, entree) -> None:
    bord.mkdir(parents=True, exist_ok=True)
    (bord / "distant.json").write_text(json.dumps({"audience": entree}), encoding="utf-8")


def _tout_le_texte(bord: Path) -> str:
    return "".join(p.read_text(encoding="utf-8", errors="replace") for p in bord.rglob("*") if p.is_file())


# ---- L'adresse : celle de `bord_url`, plus le chemin de l'API ------------------
def test_adresse_est_celle_de_bord_url_plus_le_chemin():
    assert bd.adresse() == "https://exemple.test/api/bord"


def test_adresse_http_de_la_boucle_locale_sous_la_variable_d_essai(monkeypatch):
    monkeypatch.setenv("RECO_BORD_URL", "http://127.0.0.1:8080")
    monkeypatch.setenv("RECO_BORD_ESSAI_HTTP", "1")
    assert bd.adresse() == "http://127.0.0.1:8080/api/bord"


@pytest.mark.parametrize(("adresse", "essai"), [
    ("http://exemple.test", None),            # http sans la variable d'essai
    ("http://127.0.0.1:8080", None),
    ("http://127.0.0.1:8080", "true"),        # la variable doit valoir exactement 1
    ("http://exemple.test", "1"),             # la variable posée, mais l'hôte n'est pas la boucle locale
    ("http://192.0.2.7:8080", "1"),
    ("ftp://exemple.test", "1"),
    ("https://moi@exemple.test", None),
    (None, None),                             # variable absente : jamais d'adresse par défaut
])
def test_une_adresse_refusee_n_envoie_aucune_requete_et_la_cle_reste_chez_nous(monkeypatch, bord, adresse, essai):
    if adresse is None:
        monkeypatch.delenv("RECO_BORD_URL")
    else:
        monkeypatch.setenv("RECO_BORD_URL", adresse)
    if essai is not None:
        monkeypatch.setenv("RECO_BORD_ESSAI_HTTP", essai)
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "panne"
    assert faux.requetes == []
    entree = _cache(bord)["audience"]
    assert (entree["etat"], entree["detail"], entree["donnees"]) == ("panne", "adresse refusée", None)


def test_l_ouvreur_du_module_refuse_les_redirections():
    assert any(isinstance(h, bd._SansRedirection) for h in bd._ouvreur().handlers)


# ---- La clé : dans l'en-tête, jamais ailleurs ------------------------------------
def test_cle_dans_l_en_tete_jamais_dans_l_url_ni_dans_le_cache(monkeypatch, bord):
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "ok"
    ((url, entetes),) = faux.requetes
    assert url == "https://exemple.test/api/bord"
    assert entetes["X-reco-cle"] == CLE
    entree = _cache(bord)["audience"]
    assert entree["donnees"] == RESUME
    assert entree["lu"] == entree["essai"] == MAINTENANT.isoformat(timespec="seconds")
    assert CLE not in _tout_le_texte(bord)


def test_sans_cle_aucun_appel_et_cle_absente(monkeypatch, bord):
    monkeypatch.delenv("RECO_AUDIENCE_KEY")
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "cle-absente"
    assert faux.requetes == []
    assert _cache(bord)["audience"]["etat"] == "cle-absente"


@pytest.mark.parametrize("reponse", [
    urllib.error.URLError(f"echec {CLE}"), ValueError(f"Invalid header value {CLE}"), (404, {}, b"x"),
    (200, {}, b"{pas du json"), (302, {"Location": "https://ailleurs.test/"}, b"")])
def test_la_cle_n_entre_dans_aucun_journal_fichier_ou_sortie_meme_si_l_appel_leve(monkeypatch, bord, caplog, capsys,
                                                                                  reponse):
    caplog.set_level(logging.DEBUG)
    _serveur(monkeypatch, reponse)
    assert bd.rafraichir(maintenant=MAINTENANT) != "ok"
    sorties = capsys.readouterr()
    assert CLE not in sorties.out + sorties.err + caplog.text + _tout_le_texte(bord) + repr(bd.lire(maintenant=MAINTENANT))


# ---- Les redirections : la clé ne part pas vers la cible -----------------------
@pytest.mark.parametrize("code", [301, 302, 307])
def test_redirection_refusee_la_cle_ne_part_pas_vers_la_cible(monkeypatch, bord, code):
    faux = _serveur(monkeypatch, (code, {"Location": "https://ailleurs.test/vol"}, b""), _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "panne"
    assert [url for url, _ in faux.requetes] == ["https://exemple.test/api/bord"]
    assert _cache(bord)["audience"]["detail"] == f"HTTP {code}"


def test_reponse_venue_d_un_autre_hote_comptee_en_panne(monkeypatch, bord):
    _serveur(monkeypatch, (*_ok(), "https://ailleurs.test/api/bord"))
    assert bd.rafraichir(maintenant=MAINTENANT) == "panne"
    entree = _cache(bord)["audience"]
    assert (entree["detail"], entree["donnees"]) == ("autre hôte", None)


# ---- Les pannes : un état lisible, dit au journal, jamais une valeur vide --------
def _sans(cle):
    return json.dumps({k: v for k, v in RESUME.items() if k != cle}).encode()


@pytest.mark.parametrize(("reponse", "etat", "detail"), [
    ((404, {}, b"Page introuvable"), "cle-refusee", "HTTP 404"),
    # Revue de BV-4a, tour 1, constat 9 : 401 et 403 valent 404, comme dans l'envoi (`bord_url.cle_refusee`, F2).
    ((401, {}, b""), "cle-refusee", "HTTP 401"),
    ((403, {}, b""), "cle-refusee", "HTTP 403"),
    ((410, {}, b""), "panne", "HTTP 410"),
    ((503, {}, b"maintenance"), "panne", "HTTP 503"),
    ((500, {}, b"erreur"), "panne", "HTTP 500"),
    (urllib.error.URLError("echec"), "panne", "URLError"),
    (TimeoutError(), "panne", "TimeoutError"),
    (ConnectionResetError(), "panne", "ConnectionResetError"),
    ((200, {}, b"{pas du json"), "reponse-illisible", "JSON invalide"),
    ((200, {}, b"\xff\xfe"), "reponse-illisible", "JSON invalide"),
    ((200, {}, b""), "reponse-illisible", "JSON invalide"),
    ((200, {}, b"[1, 2]"), "reponse-illisible", "forme inattendue"),
    ((200, {}, b"{}"), "reponse-illisible", "forme inattendue"),
    ((200, {}, json.dumps({**RESUME, "jours": {}}).encode()), "reponse-illisible", "forme inattendue"),
    ((200, {}, _sans("sept")), "reponse-illisible", "forme inattendue"),
    ((200, {}, _sans("pagesATitrer")), "reponse-illisible", "forme inattendue"),
    ((200, {}, json.dumps({**RESUME, "pagesATitrer": ["/a", 3]}).encode()), "reponse-illisible", "forme inattendue"),
    ((200, {}, json.dumps({**RESUME, "signalements": {"etat": "lu", "total": 0}}).encode()), "reponse-illisible",
     "forme inattendue"),
    ((200, {}, b" " * (bd._TAILLE_MAX + 1)), "reponse-illisible", "trop longue"),
])
def test_chaque_panne_donne_un_etat_lisible_dit_au_journal_sans_valeur_vide(monkeypatch, bord, caplog, reponse, etat,
                                                                           detail):
    caplog.set_level(logging.WARNING)
    _serveur(monkeypatch, reponse)
    assert bd.rafraichir(maintenant=MAINTENANT) == etat
    entree = _cache(bord)["audience"]
    assert (entree["etat"], entree["detail"], entree["donnees"], entree["lu"]) == (etat, detail, None, None)
    assert etat in caplog.text and detail in caplog.text  # F4 : une panne se lit au journal
    lu = bd.lire(maintenant=MAINTENANT)
    assert (lu["etat"], lu["donnees"], lu["age"]) == (etat, None, None)


@pytest.mark.parametrize("reponse", [(500, {}, b""), (200, {}, b"{pas du json"), (200, {}, b"[]")])
def test_une_panne_ou_une_reponse_illisible_garde_la_derniere_valeur_et_son_heure(monkeypatch, bord, reponse):
    avant = (MAINTENANT - timedelta(hours=1)).isoformat(timespec="seconds")
    _ecrire_cache(bord, {"etat": "ok", "detail": None, "essai": avant, "lu": avant, "donnees": RESUME})
    _serveur(monkeypatch, reponse)
    assert bd.rafraichir(maintenant=MAINTENANT) in ("panne", "reponse-illisible")
    entree = _cache(bord)["audience"]
    assert entree["donnees"] == RESUME and entree["lu"] == avant
    assert entree["essai"] == MAINTENANT.isoformat(timespec="seconds")
    lu = bd.lire(maintenant=MAINTENANT)
    assert lu["donnees"] == RESUME and lu["age"] == 3600 and lu["etat"] != "ok"


@pytest.mark.parametrize("essai", [None, "pas une date", "2026-12-08T09:29:00", 12])
def test_un_essai_absent_ou_illisible_dans_le_cache_vaut_perime_et_le_dit(monkeypatch, bord, caplog, essai):
    # Revue de BV-4a, tour 1, constat 6 : `avant["essai"]` absent (`KeyError`) ou illisible (`ValueError`) faisait lever
    # `rafraichir` hors de tout `try`. `_lire_cache` valide la forme du fichier ; le défaut n'est atteignable que par un
    # appelant qui lui passe une entrée non validée, d'où le remplacement de `_lire_cache` ici (F4 : jamais muet, jamais une levée).
    caplog.set_level(logging.WARNING)
    entree = {"etat": "ok", "detail": None, "lu": None, "donnees": None}
    if essai is not None:
        entree["essai"] = essai
    monkeypatch.setattr(bd, "_lire_cache", lambda: {"audience": entree})
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "ok"
    assert len(faux.requetes) == 1
    assert "essai" in caplog.text


@pytest.mark.parametrize("avance", [timedelta(seconds=1), timedelta(hours=3), timedelta(days=400)])
def test_un_essai_dans_le_futur_vaut_perime_se_dit_et_se_remplace_par_l_heure_presente(monkeypatch, bord, caplog, avance):
    # Revue de BV-4a, dernier tour, constat 5 : `maintenant - essai` est négatif, donc toujours sous `FRAICHEUR` : un essai écrit
    # une fois par une horloge en avance (ou à la main) rendait « frais » jusqu'à ce que l'horloge le rattrape, sans jamais relire.
    caplog.set_level(logging.WARNING)
    futur = (MAINTENANT + avance).isoformat(timespec="seconds")
    _ecrire_cache(bord, {"etat": "panne", "detail": "HTTP 500", "essai": futur, "lu": None, "donnees": None})
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "ok"
    assert len(faux.requetes) == 1
    assert "futur" in caplog.text
    assert _cache(bord)["audience"]["essai"] == MAINTENANT.isoformat(timespec="seconds")


def test_un_essai_a_l_instant_meme_reste_frais(monkeypatch, bord):
    """Garde du revers : seul le futur strict est périmé ; un essai de cet instant n'est pas relu."""
    _ecrire_cache(bord, {"etat": "ok", "detail": None, "essai": MAINTENANT.isoformat(timespec="seconds"),
                         "lu": MAINTENANT.isoformat(timespec="seconds"), "donnees": RESUME})
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "frais"
    assert faux.requetes == []


@pytest.mark.parametrize(("exception", "nom"), [
    (ValueError(f"cle {CLE}\r"), "ValueError"),
    (UnicodeEncodeError("latin-1", "é", 0, 1, "x"), "UnicodeEncodeError"),
    (RecursionError(), "RecursionError"),
])
def test_une_exception_imprevue_est_une_panne_avec_son_essai(monkeypatch, bord, exception, nom):
    _serveur(monkeypatch, exception)
    assert bd.rafraichir(maintenant=MAINTENANT) == "panne"
    entree = _cache(bord)["audience"]
    assert (entree["etat"], entree["detail"]) == ("panne", nom)
    assert bd.rafraichir(maintenant=MAINTENANT + timedelta(minutes=1)) == "frais"  # l'essai est noté : pas de boucle


def test_un_json_tres_imbrique_est_une_panne(monkeypatch, bord):
    _serveur(monkeypatch, (200, {}, b"[" * 200_000 + b"]" * 200_000))
    assert bd.rafraichir(maintenant=MAINTENANT) == "panne"
    assert _cache(bord)["audience"]["detail"] == "RecursionError"


class _FluxLent(io.BytesIO):
    """Rend 1 octet par lecture, et chaque lecture avance l'horloge de 4 s."""

    def __init__(self, horloge):
        super().__init__(b"{" * 100_000)
        self.horloge = horloge
        self.lectures = 0

    def read(self, n=-1):
        self.lectures += 1
        self.horloge[0] += 4
        return super().read(min(n, 1))


def test_une_reponse_goutte_a_goutte_est_coupee_a_l_echeance(monkeypatch, bord):
    horloge = [1000.0]
    monkeypatch.setattr(bd, "time", types.SimpleNamespace(monotonic=lambda: horloge[0]))  # F15 : horloge injectée
    flux = _FluxLent(horloge)
    _serveur(monkeypatch, (200, {}, flux))
    assert bd.rafraichir(maintenant=MAINTENANT) == "panne"
    assert _cache(bord)["audience"]["detail"] == "TimeoutError"
    assert flux.lectures <= bd._ECHEANCE / 4 + 2


# ---- Le cache, le verrou, la fraîcheur -------------------------------------------
def test_rafraichir_ne_rappelle_pas_un_cache_frais(monkeypatch, bord):
    recent = (MAINTENANT - timedelta(minutes=9)).isoformat(timespec="seconds")
    _ecrire_cache(bord, {"etat": "panne", "detail": "HTTP 500", "essai": recent, "lu": None, "donnees": None})
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "frais"
    assert faux.requetes == []


def test_rafraichir_relit_un_cache_perime(monkeypatch, bord):
    vieux = (MAINTENANT - timedelta(minutes=10)).isoformat(timespec="seconds")
    _ecrire_cache(bord, {"etat": "panne", "detail": "HTTP 500", "essai": vieux, "lu": None, "donnees": None})
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "ok"
    assert len(faux.requetes) == 1


def test_verrou_deja_tenu_aucun_appel_et_rien_d_ecrit(monkeypatch, bord):
    faux = _serveur(monkeypatch, _ok())
    bord.mkdir(parents=True)
    with filelock.FileLock(str(bord / "distant.lock")):
        assert bd.rafraichir(maintenant=MAINTENANT) == "occupe"
    assert faux.requetes == [] and not (bord / "distant.json").exists()


@pytest.mark.parametrize("contenu", ["{tronqué", "[]", '{"audience": []}', '{"audience": {"essai": 3}}',
                                     '{"audience": {"etat": "ok", "essai": "hier"}}',
                                     '{"audience": {"etat": "ok", "essai": "2026-12-08T09:00"}}',
                                     '{"audience": {"etat": "ok", "essai": "2026-12-08T09:00Z", "donnees": []}}'])
def test_cache_illisible_jamais_reecrit_ni_pris_pour_vide(monkeypatch, bord, contenu):
    bord.mkdir(parents=True)
    (bord / "distant.json").write_text(contenu, encoding="utf-8")
    faux = _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "cache-illisible"
    lu = bd.lire(maintenant=MAINTENANT)
    assert (lu["etat"], lu["donnees"]) == ("cache-illisible", None)
    assert faux.requetes == [] and (bord / "distant.json").read_text(encoding="utf-8") == contenu


# ---- `lire` : le cache, sans jamais toucher le réseau ----------------------------
def test_lire_un_cache_frais(bord):
    lu = (MAINTENANT - timedelta(minutes=3)).isoformat(timespec="seconds")
    _ecrire_cache(bord, {"etat": "ok", "detail": None, "essai": lu, "lu": lu, "donnees": RESUME})
    assert bd.lire(maintenant=MAINTENANT) == {"source": "audience", "etat": "ok", "libelle": "à jour", "detail": None,
                                              "donnees": RESUME, "lu": lu, "essai": lu, "age": 180}


def test_lire_ne_rafraichit_rien_meme_perime(monkeypatch, bord):
    vieux = (MAINTENANT - timedelta(hours=5)).isoformat(timespec="seconds")
    _ecrire_cache(bord, {"etat": "ok", "detail": None, "essai": vieux, "lu": vieux, "donnees": RESUME})
    faux = _serveur(monkeypatch, _ok())
    lu = bd.lire(maintenant=MAINTENANT)
    assert lu["donnees"] == RESUME and lu["age"] == 5 * 3600 and faux.requetes == []
    assert _cache(bord)["audience"]["essai"] == vieux


def test_lire_sans_cache_dit_inconnu(bord):
    lu = bd.lire(maintenant=MAINTENANT)
    assert (lu["etat"], lu["libelle"], lu["donnees"], lu["age"]) == ("inconnu", "inconnu", None, None)
    assert not (bord / "distant.json").exists()


def test_lire_sans_cle_dit_cle_absente(monkeypatch):
    monkeypatch.delenv("RECO_AUDIENCE_KEY")
    assert bd.lire(maintenant=MAINTENANT)["etat"] == "cle-absente"


# ---- Le dossier, et la garde d'écriture (G1b) ------------------------------------
def test_sans_reco_bord_dir_le_cache_va_sous_output_bord(monkeypatch, tmp_path):
    monkeypatch.delenv("RECO_BORD_DIR")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "ok"
    assert bd.dossier() == tmp_path / "output" / "bord"
    assert (tmp_path / "output" / "bord" / "distant.json").is_file()


def test_sous_la_garde_et_sans_preuve_du_tour_le_cache_s_ecrit_sous_output_bord(monkeypatch, tmp_path):
    # G1b : le service `bord` n'a ni verrou ni preuve du tour, et écrit pourtant `distant.json` (constat R-2 du 8/12/2026).
    monkeypatch.delenv("RECO_BORD_DIR")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.setattr(vignettes_episodes, "DOSSIER", tmp_path / "vignettes")
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    _serveur(monkeypatch, _ok())
    assert bd.rafraichir(maintenant=MAINTENANT) == "ok"
    noms = {p.name for p in (tmp_path / "output" / "bord").iterdir()}
    assert "distant.json" in noms and noms <= {"distant.json", "distant.lock"}  # le verrou reste selon le système


# ---- Un vrai serveur local, en http, sous la variable d'essai --------------------
def test_un_serveur_local_d_essai_en_http_recoit_la_cle_dans_l_en_tete(monkeypatch, bord):
    vues: list[tuple[str, str | None]] = []

    class Reponse(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            vues.append((self.path, self.headers.get("X-Reco-Cle")))
            corps = json.dumps(RESUME).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)

        def log_message(self, *args):
            pass

    serveur = http.server.HTTPServer(("127.0.0.1", 0), Reponse)
    fil = threading.Thread(target=serveur.serve_forever, daemon=True)
    fil.start()
    try:
        monkeypatch.setenv("RECO_BORD_URL", f"http://127.0.0.1:{serveur.server_port}")
        monkeypatch.setenv("RECO_BORD_ESSAI_HTTP", "1")
        assert bd.rafraichir(maintenant=MAINTENANT) == "ok"
    finally:
        serveur.shutdown()
        serveur.server_close()
        fil.join(10)
    assert vues == [("/api/bord", CLE)]
    assert bd.lire(maintenant=MAINTENANT)["donnees"] == RESUME
