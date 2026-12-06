"""Tests de `tools/bord_envoi.py` — l'envoi du résumé au site (décision du 2026-12-01).

Le site est un faux serveur sur 127.0.0.1 (port libre) : les vrais en-têtes, le vrai corps, de vraies
redirections et de vrais délais. Le résumé lui-même (`bord_resume.construire`) et la relecture de GitHub sont
remplacés par des doublures qui notent leurs arguments : leurs propres tests sont ailleurs. Le dossier d'état
est un dossier temporaire. La clé d'essai est visiblement fausse ; chaque panne vérifie qu'elle ne sort nulle part.
"""
from __future__ import annotations

import json
import logging
import signal
import threading
import time
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

import bord_envoi as be
import bord_github
import bord_resume

CLE = "FAUSSE-CLE-DESSAI-0000"
MAINTENANT = datetime(2026, 12, 2, 9, 30, tzinfo=UTC)
ID_A, ID_B = "a1b2c3d4e5f60718", "0123456789abcdef"
CORPS_OK = json.dumps({"ok": True, "actions": [], "total": 0}).encode()


class Faux:
    """Un faux site : garde chaque requête, répond ce qu'on lui a dit (`reponse`), après `attente` s."""

    def __init__(self) -> None:
        self.reponse: tuple[int, bytes, dict[str, str]] = (200, CORPS_OK, {})
        self.attente = 0.0
        self.requetes: list[tuple[str, str, dict[str, str], bytes]] = []
        faux = self

        class Gestionnaire(BaseHTTPRequestHandler):
            def _servir(self) -> None:
                taille = int(self.headers.get("Content-Length") or 0)
                corps = self.rfile.read(taille)
                entetes = {k.lower(): v for k, v in self.headers.items()}
                faux.requetes.append((self.command, self.path, entetes, corps))
                time.sleep(faux.attente)
                code, contenu, en_plus = faux.reponse
                try:
                    self.send_response(code)
                    for nom, valeur in en_plus.items():
                        self.send_header(nom, valeur)
                    self.send_header("Content-Length", str(len(contenu)))
                    self.end_headers()
                    self.wfile.write(contenu)
                except OSError:  # le client a renoncé (délai)
                    pass

            do_POST = do_GET = _servir

            def log_message(self, *args) -> None:
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Gestionnaire)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def fermer(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def site():
    faux = Faux()
    yield faux
    faux.fermer()


@pytest.fixture
def autre_site():
    faux = Faux()
    yield faux
    faux.fermer()


@pytest.fixture
def bord(tmp_path, monkeypatch):
    dossier = tmp_path / "bord"
    monkeypatch.setenv("RECO_BORD_DIR", str(dossier))
    monkeypatch.setenv(be.VARIABLE_CLE, CLE)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    monkeypatch.setenv("no_proxy", "127.0.0.1")
    return dossier


@pytest.fixture
def appels(monkeypatch):
    """Les doublures du résumé et de GitHub : dans l'ordre, ce que `envoyer` leur a demandé."""
    notes: list[tuple] = []

    def construire(source_id="un-bon-moment", *, maintenant=None, envoi=None, actions=None):
        notes.append(("construire", maintenant, envoi, actions))
        return {"version": 1, "genere": maintenant.isoformat(timespec="seconds"), "envoi": envoi, "actions": actions}

    monkeypatch.setattr(bord_resume, "construire", construire)
    monkeypatch.setattr(bord_github, "rafraichir", lambda **kw: notes.append(("github",)) or "ok")
    return notes


def _adresse(site):
    return f"{site.url}/api/bord/resume"


def _envoyer(site, **kw):
    kw.setdefault("maintenant", MAINTENANT)
    return be.envoyer(url=_adresse(site), **kw)


def _lire(bord, nom):
    return json.loads((bord / nom).read_text(encoding="utf-8"))


def _ecrire(bord, nom, donnees):
    bord.mkdir(parents=True, exist_ok=True)
    (bord / nom).write_text(json.dumps(donnees), encoding="utf-8")


def _recue(id_, **en_plus):
    return {"id": id_, "type": "lien", "cible": "https://exemple.org/x", "recu": "2026-12-01T10:00:00+00:00",
            "etat": None, "raison": None, "pr": None, "envoyee": None, **en_plus}


def _bloc_envoye(appels):
    """Le bloc `actions` que le dernier résumé construit a reçu."""
    return [n for n in appels if n[0] == "construire"][-1][3]


def _reponse(actions, total=None):
    return (200, json.dumps({"ok": True, "actions": actions, "total": len(actions) if total is None else total}).encode(), {})


# ---- Sans clé, rien --------------------------------------------------------
def test_sans_cle_rien_ne_part_et_le_code_est_3(site, bord, appels, monkeypatch):
    monkeypatch.delenv(be.VARIABLE_CLE)
    assert _envoyer(site) == 3
    assert site.requetes == [] and appels == []
    assert not bord.exists()


# ---- Un envoi réussi -------------------------------------------------------
def test_un_envoi_poste_le_resume_avec_la_cle_en_en_tete_apres_github(site, bord, appels):
    assert _envoyer(site) == 0
    [(methode, chemin, entetes, corps)] = site.requetes
    assert (methode, chemin) == ("POST", "/api/bord/resume")
    assert entetes["x-reco-cle"] == CLE and entetes["content-type"].startswith("application/json")
    assert json.loads(corps)["genere"] == "2026-12-02T09:30:00+00:00"
    assert [a[0] for a in appels] == ["github", "construire"]
    assert _lire(bord, "envoi.json") == {"etat": "ok", "quand": "2026-12-02T09:30:00+00:00", "raison": None}


def test_l_adresse_vient_de_la_variable_du_site_et_refuse_autre_chose_que_https(monkeypatch, site, bord, appels):
    monkeypatch.setenv("SITE_URL", "https://exemple.org")
    assert be.adresse() == "https://exemple.org/api/bord/resume"
    monkeypatch.setenv("SITE_URL", "http://exemple.org")
    assert be.envoyer(maintenant=MAINTENANT) == 1
    assert _lire(bord, "envoi.json")["raison"] == "adresse refusée" and appels == []


def test_chaque_envoi_porte_un_nouvel_instant(site, bord, appels):
    _envoyer(site, maintenant=MAINTENANT)
    _envoyer(site, maintenant=MAINTENANT + timedelta(minutes=5))
    genere = [json.loads(r[3])["genere"] for r in site.requetes]
    assert len(set(genere)) == 2


# ---- Les réponses du site --------------------------------------------------
def test_404_la_cle_ou_l_adresse_est_refusee(site, bord, appels):
    site.reponse = (404, b"", {})
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json") == {"etat": "refuse", "quand": "2026-12-02T09:30:00+00:00",
                                         "raison": "clé ou adresse refusée"}


def test_400_format_refuse_se_dit_tel_quel(site, bord, appels):
    site.reponse = (400, json.dumps({"erreur": "format refusé"}).encode(), {})
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json")["etat"] == "refuse"
    assert _lire(bord, "envoi.json")["raison"] == "format refusé"


def test_un_autre_400_ne_recopie_pas_le_texte_du_site(site, bord, appels):
    # Ce texte irait dans le résumé suivant, où le site refuserait une forme d'infrastructure.
    site.reponse = (400, json.dumps({"erreur": "resume.afaire[0].texte : 10.0.0.1"}).encode(), {})
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json")["raison"] == "résumé refusé"


def test_409_est_un_deja_recu_sans_panne_et_n_acquitte_rien(site, bord, appels):
    _ecrire(bord, "actions-recues.json", {"actions": [_recue(ID_A, etat="appliquee")]})
    site.reponse = (409, json.dumps({"erreur": "résumé déjà reçu ou plus ancien"}).encode(), {})
    assert _envoyer(site) == 0
    assert _lire(bord, "envoi.json")["etat"] == "ok" and _lire(bord, "envoi.json")["raison"] == "déjà reçu"
    assert _lire(bord, "actions-recues.json")["actions"][0]["envoyee"] is None  # pas acquitté : à renvoyer


@pytest.mark.parametrize(("code", "raison"), [(429, "HTTP 429"), (500, "HTTP 500"), (413, "HTTP 413")])
def test_les_autres_codes_sont_une_panne(site, bord, appels, code, raison):
    site.reponse = (code, b"", {})
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json")["etat"] == "panne" and _lire(bord, "envoi.json")["raison"] == raison


def test_une_redirection_est_refusee_et_la_cle_ne_la_suit_pas(site, autre_site, bord, appels):
    site.reponse = (302, b"", {"Location": f"{autre_site.url}/vole"})
    assert _envoyer(site) == 1
    assert autre_site.requetes == []
    assert _lire(bord, "envoi.json") == {"etat": "panne", "quand": "2026-12-02T09:30:00+00:00",
                                         "raison": "redirection refusée"}


def test_une_reponse_trop_grosse_est_une_panne(site, bord, appels, monkeypatch):
    monkeypatch.setattr(be, "_TAILLE_MAX", 100)
    site.reponse = (200, b" " * 500, {})
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json")["raison"] == "réponse trop grosse"


def test_un_site_trop_lent_est_une_panne_de_delai(site, bord, appels, monkeypatch):
    monkeypatch.setattr(be, "_DELAI", 0.3)
    site.attente = 1.5
    debut = time.monotonic()
    assert _envoyer(site) == 1
    assert time.monotonic() - debut < 1.4
    assert _lire(bord, "envoi.json")["raison"] == "délai dépassé"


def test_une_reponse_qui_n_est_pas_du_json_est_une_panne(site, bord, appels):
    site.reponse = (200, b"<html>", {})
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json")["raison"] == "réponse illisible"


@pytest.mark.parametrize("corps", [b'{"ok": false, "actions": []}', b'{"ok": true, "actions": "x"}'])
def test_une_reponse_json_sans_ok_ou_sans_liste_d_actions_est_une_panne(site, bord, appels, corps):
    site.reponse = (200, corps, {})
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json")["raison"] == "réponse illisible"


def test_un_site_qui_ne_repond_pas_est_une_panne(bord, appels):
    mort = Faux()
    mort.fermer()
    assert be.envoyer(url=f"{mort.url}/api/bord/resume", maintenant=MAINTENANT) == 1
    assert _lire(bord, "envoi.json")["etat"] == "panne"


# ---- Les clics reçus -------------------------------------------------------
def test_actions_null_ne_touche_pas_au_fichier_et_ne_dit_pas_aucun_clic(site, bord, appels):
    avant = {"actions": [_recue(ID_A)]}
    _ecrire(bord, "actions-recues.json", avant)
    site.reponse = (200, json.dumps({"ok": True, "actions": None, "total": None}).encode(), {})
    assert _envoyer(site) == 0
    assert _lire(bord, "actions-recues.json") == avant
    assert _lire(bord, "envoi.json")["etat"] == "ok"


def test_actions_null_ne_marque_aucune_decision_envoyee(site, bord, appels):
    """Le site n'a rien acquitté : un clic décidé reste à dire, sinon le site réparé le renverrait en attente."""
    avant = {"actions": [_recue(ID_A, etat="pr-ouverte", pr="https://github.com/essai/depot/pull/7")]}
    _ecrire(bord, "actions-recues.json", avant)
    site.reponse = (200, json.dumps({"ok": True, "actions": None, "total": None}).encode(), {})
    assert _envoyer(site) == 0
    assert _lire(bord, "actions-recues.json") == avant
    assert _bloc_envoye(appels)["total"] == 1  # et le résumé suivant le dira encore

    site.reponse = _reponse([])  # le site, réparé, acquitte : la décision est enfin marquée envoyée
    _envoyer(site, maintenant=MAINTENANT + timedelta(minutes=5))
    assert _lire(bord, "actions-recues.json")["actions"][0]["envoyee"] == "2026-12-02T09:35:00+00:00"


def test_un_clic_recu_sans_fuseau_se_lit_comme_utc(site, bord, appels):
    _ecrire(bord, "actions-recues.json", {"actions": [_recue(ID_A, recu="2026-12-01T10:00:00")]})
    site.reponse = _reponse([])
    assert _envoyer(site) == 0  # avant : « can't compare offset-naive and offset-aware datetimes »
    assert [a["id"] for a in _lire(bord, "actions-recues.json")["actions"]] == [ID_A]


def test_actions_null_sans_fichier_n_en_cree_pas(site, bord, appels):
    site.reponse = (200, json.dumps({"ok": True, "actions": None, "total": None}).encode(), {})
    assert _envoyer(site) == 0
    assert not (bord / "actions-recues.json").exists()


def test_les_clics_recus_sont_ecrits_en_attente(site, bord, appels):
    site.reponse = _reponse([{"id": ID_A, "type": "lien", "cible": "https://exemple.org/x"},
                             {"id": ID_B, "type": "youtube", "cible": "guid-1"}])
    assert _envoyer(site) == 0
    assert _lire(bord, "actions-recues.json") == {"actions": [
        _recue(ID_A, recu="2026-12-02T09:30:00+00:00"),
        _recue(ID_B, type="youtube", cible="guid-1", recu="2026-12-02T09:30:00+00:00")]}


def test_une_entree_mal_formee_de_la_reponse_est_ignoree(site, bord, appels):
    site.reponse = _reponse(["x", {"id": 5, "type": "lien", "cible": "c"}, {"id": ID_A, "type": "lien"},
                             {"id": ID_B, "type": "lien", "cible": "c" * 3000},
                             {"id": ID_B, "type": "lien", "cible": "https://exemple.org/ok"}])
    assert _envoyer(site) == 0
    assert [a["id"] for a in _lire(bord, "actions-recues.json")["actions"]] == [ID_B]


def test_un_clic_redemande_redevient_en_attente(site, bord, appels):
    _ecrire(bord, "actions-recues.json", {"actions": [_recue(ID_A, etat="appliquee", envoyee="2026-12-01T12:00:00+00:00")]})
    site.reponse = _reponse([{"id": ID_A, "type": "lien", "cible": "https://exemple.org/x"}])
    assert _envoyer(site) == 0
    [action] = _lire(bord, "actions-recues.json")["actions"]
    assert action["etat"] is None and action["envoyee"] is None and action["recu"] == "2026-12-02T09:30:00+00:00"


def test_un_clic_deja_en_attente_garde_son_entree(site, bord, appels):
    _ecrire(bord, "actions-recues.json", {"actions": [_recue(ID_A)]})
    site.reponse = _reponse([{"id": ID_A, "type": "lien", "cible": "https://exemple.org/x"}])
    assert _envoyer(site) == 0
    assert _lire(bord, "actions-recues.json")["actions"] == [_recue(ID_A)]


def test_le_fichier_est_purge_a_90_jours_et_borne_a_200(site, bord, appels):
    vieux = (MAINTENANT - timedelta(days=91)).isoformat(timespec="seconds")
    recent = (MAINTENANT - timedelta(days=89)).isoformat(timespec="seconds")
    existants = [_recue("0" * 15 + "1", recu=vieux)] + [
        _recue(f"{i:016x}", recu=(MAINTENANT - timedelta(minutes=i)).isoformat(timespec="seconds"))
        for i in range(2, 250)] + [_recue("f" * 16, recu=recent)]
    _ecrire(bord, "actions-recues.json", {"actions": existants})
    assert _envoyer(site) == 0
    gardees = _lire(bord, "actions-recues.json")["actions"]
    assert len(gardees) == 200
    assert "0" * 15 + "1" not in [a["id"] for a in gardees]
    assert all(a["recu"] > vieux for a in gardees)


def test_un_fichier_de_clics_illisible_n_est_pas_ecrase_et_l_envoi_part(site, bord, appels):
    bord.mkdir(parents=True)
    (bord / "actions-recues.json").write_text("{pas du json", encoding="utf-8")
    site.reponse = _reponse([{"id": ID_A, "type": "lien", "cible": "https://exemple.org/x"}])
    assert _envoyer(site) == 0
    assert (bord / "actions-recues.json").read_text(encoding="utf-8") == "{pas du json"
    assert _lire(bord, "envoi.json")["raison"] == "clics reçus non gardés"
    assert appels[-1][3] is None  # `actions` : inconnu, pas « aucune »


# ---- Ce que la chaîne dit au site ------------------------------------------
def test_les_clics_decides_partent_dans_le_resume_puis_ne_sont_plus_renvoyes(site, bord, appels):
    _ecrire(bord, "actions-recues.json", {"actions": [
        _recue(ID_A, etat="pr-ouverte", pr="https://github.com/o/d/pull/1"),
        _recue(ID_B, etat="refusee", raison="introuvable"), _recue("c" * 16)]})
    assert _envoyer(site) == 0
    assert appels[-1][3] == {"liste": [
        {"id": ID_A, "etat": "pr-ouverte", "raison": None, "pr": "https://github.com/o/d/pull/1"},
        {"id": ID_B, "etat": "refusee", "raison": "introuvable", "pr": None}], "total": 2}
    assert _envoyer(site, maintenant=MAINTENANT + timedelta(minutes=5)) == 0
    assert appels[-1][3] == {"liste": [], "total": 0}


def test_un_envoi_en_panne_garde_les_clics_decides_a_renvoyer(site, bord, appels):
    _ecrire(bord, "actions-recues.json", {"actions": [_recue(ID_A, etat="appliquee")]})
    site.reponse = (500, b"", {})
    assert _envoyer(site) == 1
    assert _lire(bord, "actions-recues.json")["actions"][0]["envoyee"] is None
    site.reponse = (200, CORPS_OK, {})
    assert _envoyer(site, maintenant=MAINTENANT + timedelta(minutes=5)) == 0
    assert appels[-1][3]["liste"][0]["id"] == ID_A


def test_l_issue_du_dernier_envoi_est_dite_au_suivant(site, bord, appels):
    site.reponse = (404, b"", {})
    _envoyer(site)
    assert appels[1][2] is None  # premier envoi : rien d'avant, donc « inconnu »
    site.reponse = (200, CORPS_OK, {})
    _envoyer(site, maintenant=MAINTENANT + timedelta(minutes=5))
    assert appels[-1][2] == {"etat": "refuse", "quand": "2026-12-02T09:30:00+00:00", "raison": "clé ou adresse refusée"}


def test_un_envoi_illisible_d_avant_vaut_inconnu(site, bord, appels):
    bord.mkdir(parents=True)
    (bord / "envoi.json").write_text("[]", encoding="utf-8")
    assert _envoyer(site) == 0
    assert appels[1][2] is None


# ---- GitHub en panne, panne du résumé, borne de temps ----------------------
def test_github_qui_leve_n_empeche_pas_l_envoi(site, bord, appels, monkeypatch):
    def panne(**kw):
        raise RuntimeError("GitHub est tombé")

    monkeypatch.setattr(bord_github, "rafraichir", panne)
    assert _envoyer(site) == 0
    assert len(site.requetes) == 1 and appels[0][0] == "construire"


def test_github_en_panne_le_resume_part_avec_les_anciennes_donnees(site, bord, appels, monkeypatch):
    monkeypatch.undo()  # retire les doublures : le vrai `rafraichir`, sur un cache d'essai
    monkeypatch.setenv("RECO_BORD_DIR", str(bord))
    monkeypatch.setenv(be.VARIABLE_CLE, CLE)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    donnees = {"depot": "o/d", "ouvertes": None, "fusionnees": [], "ci": None, "deploiement": None, "pannes": {}, "jeton": None}
    _ecrire(bord, "distant.json", {"github": {"etat": "ok", "detail": None, "donnees": donnees,
                                              "lu": "2026-12-02T08:00:00+00:00", "essai": "2026-12-02T08:00:00+00:00"}})
    monkeypatch.setattr(bord_github, "_appeler", lambda: ("panne", "HTTP 500", None))
    vu = {}
    monkeypatch.setattr(bord_resume, "construire", lambda *a, **kw: vu.update(
        github=bord_github.lire()) or {"version": 1, "genere": "2026-12-02T09:30:00+00:00"})
    assert _envoyer(site) == 0
    assert len(site.requetes) == 1
    assert vu["github"]["donnees"] == donnees and vu["github"]["etat"] == "panne"


def test_une_panne_du_resume_est_notee_par_son_type(site, bord, appels, monkeypatch):
    def casse(*a, **kw):
        raise KeyError("secret-/home/x")

    monkeypatch.setattr(bord_resume, "construire", casse)
    assert _envoyer(site) == 1
    assert site.requetes == []
    assert _lire(bord, "envoi.json") == {"etat": "panne", "quand": "2026-12-02T09:30:00+00:00",
                                         "raison": "erreur interne : KeyError"}


def test_la_borne_de_temps_de_l_etape_est_notee(site, bord, appels, monkeypatch):
    avant = signal.getsignal(signal.SIGTERM)
    monkeypatch.setattr(bord_github, "rafraichir", lambda **kw: signal.raise_signal(signal.SIGTERM))
    assert _envoyer(site) == 1
    assert _lire(bord, "envoi.json")["raison"] == "arrêté par la borne de temps"
    assert signal.getsignal(signal.SIGTERM) == avant


# ---- La clé ne sort nulle part ---------------------------------------------
@pytest.mark.parametrize("scenario", ["404", "500", "redirection", "illisible", "reseau"])
def test_la_cle_n_est_ni_dans_les_journaux_ni_dans_les_fichiers(site, autre_site, bord, appels, caplog, capsys,
                                                                  monkeypatch, scenario):
    caplog.set_level(logging.DEBUG)
    site.reponse = {"404": (404, b"", {}), "500": (500, CLE.encode(), {}),
                    "redirection": (302, b"", {"Location": f"{autre_site.url}/{CLE}"}),
                    "illisible": (200, CLE.encode(), {}), "reseau": (200, CORPS_OK, {})}[scenario]
    if scenario == "reseau":
        def ouvreur():
            raise OSError(f"échec de connexion avec {CLE}")

        monkeypatch.setattr(be.bd, "_ouvreur", ouvreur)
    assert _envoyer(site) == 1
    sortie = capsys.readouterr()
    textes = [caplog.text, sortie.out, sortie.err] + [f.read_text(encoding="utf-8") for f in bord.iterdir()]
    assert all(CLE not in t for t in textes)
    assert autre_site.requetes == []
