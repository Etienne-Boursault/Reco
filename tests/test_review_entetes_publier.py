"""S-4 : les en-têtes de l'écran « Publier » (PR-07b-R1, tranche R1.10a, 23/11 ; plan PR-07b-R § 3.9 ; décision PR07bR-D9).

Sur `/publier` seul, une CSP dont le script est autorisé par son empreinte, et `Cross-Origin-Opener-Policy: same-origin`.
L'empreinte attendue se calcule ici sur les **octets servis** (F6) : un octet changé dans le seul rendu fait échouer le test.
Une page qui porterait une forme que cette CSP bloquerait (autre script, `on…`, `javascript:`, image, `url(`) échoue aussi.
"""
# ruff: noqa: F811 (les fixtures, importées, sont demandées par leur nom)
from __future__ import annotations

import base64
import hashlib
import json
import re
from html.parser import HTMLParser
from pathlib import Path

import pytest

import client_publieur as cp
import review_handler_base
import review_publier
from client_publieur import Reponse
from review_alerte_connexion import A_DIRE
from review_render_publier import SCRIPT_ACTUALISER, page_connexion, page_ecran, page_historique
from test_review_publier_actions import session  # noqa: F401
from test_review_publier_garde import (  # noqa: F401 (les fixtures autouse)
    Doublure,
    _tls_de_la_doublure,
    connecter,
    ecoute,
    ecran,
    horloge,
    requete,
    socket_tls,
)
from test_review_render_publier import etat

ECOUTE = Path(__file__).parent / "fixtures" / "ecoute"
CSP = "Content-Security-Policy"
COOP = "Cross-Origin-Opener-Policy"
#: Ce que cette CSP bloquerait, ou chargerait d'ailleurs.
BALISES_INTERDITES = {"img", "iframe", "frame", "object", "embed", "link", "audio", "video", "source", "base"}


def politique(empreinte: str) -> str:
    return (f"default-src 'none'; script-src 'sha256-{empreinte}'; style-src 'unsafe-inline'; "
            "form-action 'self'; base-uri 'none'; frame-ancestors 'none'")


def empreinte_de(octets: bytes) -> str:
    return base64.b64encode(hashlib.sha256(octets).digest()).decode("ascii")


class Formes(HTMLParser):
    """Les formes d'une page que la CSP de `/publier` casserait, et le texte de ses scripts."""

    def __init__(self) -> None:
        super().__init__()
        self.defauts: list[str] = []
        self.scripts: list[str] = []
        self._dans: str | None = None

    def handle_starttag(self, tag, attrs):
        if tag in BALISES_INTERDITES:
            self.defauts.append(f"<{tag}>")
        if tag in ("script", "style"):
            self._dans = tag
        if tag == "script":
            self.scripts.append("")
            if attrs:
                self.defauts.append("<script> avec attribut")
        for nom, valeur in attrs:
            texte = re.sub(r"[\s\x00-\x1f]", "", valeur or "").lower()
            if nom.startswith("on"):
                self.defauts.append(f"attribut {nom}")
            if "javascript:" in texte:
                self.defauts.append("javascript:")
            if "url(" in texte:
                self.defauts.append("url( dans un attribut")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self._dans = None

    def handle_data(self, data):
        if self._dans == "script":
            self.scripts[-1] += data
        elif self._dans == "style" and ("url(" in data.lower() or "@import" in data.lower()):
            self.defauts.append("url( ou @import dans une feuille")


def formes(page: str) -> Formes:
    f = Formes()
    f.feed(page)
    f.close()
    return f


def _pages() -> dict[str, str]:
    """Chaque page de l'écran, rendue par le vrai code sur les fixtures écrites par le TypeScript (F1)."""
    pages = {"connexion": page_connexion(), "connexion refusée": page_connexion("Mot de passe refusé."),
             "écran sans état": page_ecran(None), "écran et vue": page_ecran(etat()),
             "écran avec script": page_ecran(etat(), actualiser=True),
             "mot de passe faux": page_ecran(etat(), mot_de_passe_faux=True),
             "détails": page_ecran(None, Reponse("erreur", "refus"), details=("un bloquant",)),
             "état illisible": page_ecran({"ecran": None}, actualiser=True)}
    pages |= {f"avis {c}": page_ecran(None, Reponse(c, "un avis")) for c in ("erreur", "attendre", "rien", "suite")}
    pages |= {f"alerte {a}": page_ecran(etat(), alerte=phrase) for a, phrase in A_DIRE.items()}
    for fichier in sorted(ECOUTE.glob("ecran*.json")):
        r = cp._juger("/ecran", 200, fichier.read_bytes(), "un")
        pages[fichier.stem] = page_ecran(r.corps, actualiser=True) if r.conduite == "suite" else page_ecran(None, r)
    historique = json.loads((ECOUTE / "historique-200.json").read_bytes())
    pages["historique"] = page_historique(historique, 30)
    pages["historique refusé"] = page_historique({"issue": "refus", "texte": "illisible"}, 0)
    return pages


PAGES = _pages()


def _ferme(monkeypatch, _session):
    monkeypatch.delenv(review_publier.VAR_UI)
    return requete("GET", "/publier")


def _freine(_monkeypatch, _session):
    for _ in range(4):
        connecter(mot="faux")
    return connecter(mot="faux")


#: Une réponse de chaque sorte ; le code attendu ouvre le nom.
REPONSES = {
    "200 connexion": lambda m, s: requete("GET", "/publier/connexion"),
    "200 écran": lambda m, s: requete("GET", "/publier", **s),
    "303 connexion": lambda m, s: connecter(),
    "303 déconnexion": lambda m, s: requete("POST", "/publier/deconnexion", **s),
    "400 paramètre inconnu": lambda m, s: requete("GET", "/publier?autre=1", **s),
    "401 sans session": lambda m, s: requete("GET", "/publier"),
    "403 autre origine": lambda m, s: requete("POST", "/publier/actualiser", entetes={"Origin": "https://ailleurs.test"}),
    "404 route inconnue": lambda m, s: requete("GET", "/publier/inconnue"),
    "404 écran fermé": _ferme,
    "429 frein": _freine,
    "503 sans HTTPS": lambda m, s: requete("GET", "/publier", tls=False),
}


# --- L'empreinte ---------------------------------------------------------------------------------

def test_s4_l_empreinte_de_la_csp_est_celle_des_octets_du_script_servi(session):
    r = requete("GET", "/publier", **session)

    scripts = re.findall(rb"<script>(.*?)</script>", r.wfile.getvalue(), re.DOTALL)
    assert r.statut == 200 and len(scripts) == 1
    assert scripts[0] == SCRIPT_ACTUALISER.encode("utf-8")
    assert r.envoyes[CSP] == politique(empreinte_de(scripts[0]))


# --- Toutes les réponses de `/publier` -----------------------------------------------------------

@pytest.mark.parametrize("nom", REPONSES)
def test_s4_chaque_reponse_de_publier_porte_les_en_tetes(nom, monkeypatch, session):
    r = REPONSES[nom](monkeypatch, session)

    assert r.statut == int(nom[:3])
    assert r.envoyes[CSP] == politique(empreinte_de(SCRIPT_ACTUALISER.encode("utf-8")))
    assert r.envoyes[COOP] == "same-origin"
    assert r.envoyes["Cache-Control"] == "no-store"
    assert formes(r.corps).defauts == []


def test_s4_les_redirections_gardent_location_et_cookie(session):
    entree, sortie = connecter(), requete("POST", "/publier/deconnexion", **session)

    assert entree.envoyes["Location"] == "/publier" and "HttpOnly" in entree.envoyes["Set-Cookie"]
    assert sortie.envoyes["Location"] == "/publier/connexion" and "Max-Age=0" in sortie.envoyes["Set-Cookie"]


class Comptee(Doublure):
    """La doublure note chaque en-tête : la sienne, un dictionnaire, cacherait un doublon."""

    def send_header(self, nom, valeur):
        self.__dict__.setdefault("noms", []).append(nom)
        super().send_header(nom, valeur)


def test_s4_aucun_en_tete_n_est_envoye_deux_fois():
    noms = Comptee("POST", "/publier/connexion", b"mot_de_passe=faux").jouer().noms

    assert noms.count(CSP) == 1 and noms.count(COOP) == 1 and len(noms) == len(set(noms))


# --- Ailleurs, rien ne change (D9) ---------------------------------------------------------------

@pytest.mark.parametrize("chemin", ["/sante", "/absente", "/publier-bis"])
def test_s4_hors_de_publier_les_en_tetes_restent_ceux_de_la_relecture(chemin):
    r = requete("GET", chemin)

    assert COOP not in r.envoyes
    assert r.envoyes[CSP] == review_handler_base._SECURITY_HEADERS[CSP]
    assert "script-src 'unsafe-inline'" in r.envoyes[CSP]


def test_s4_la_requete_suivante_de_la_connexion_ne_les_garde_pas():
    d = Doublure("GET", "/publier/connexion").jouer()
    assert d.envoyes[COOP] == "same-origin"

    d.path, d.envoyes = "/sante", {}
    d.jouer()

    assert COOP not in d.envoyes and d.envoyes[CSP] == review_handler_base._SECURITY_HEADERS[CSP]


# --- Les pages rendues ---------------------------------------------------------------------------

@pytest.mark.parametrize("nom", PAGES)
def test_s4_aucune_page_ne_porte_ce_que_la_csp_casserait(nom):
    f = formes(PAGES[nom])

    assert f.defauts == []
    assert f.scripts in ([], [SCRIPT_ACTUALISER])


def test_s4_le_parcours_voit_des_pages_de_chaque_genre():
    assert sum("<script>" in p for p in PAGES.values()) >= 5  # sinon le parcours ne jugerait aucun script
    assert sum(p.startswith("<!doctype html>") for p in PAGES.values()) == len(PAGES)
    assert sum('action="/publier/lever"' in p for p in PAGES.values()) >= 1  # les conflits y sont
    assert sum('action="/publier/retour"' in p for p in PAGES.values()) >= 1  # l'historique aussi


@pytest.mark.parametrize("morceau, defaut", [
    ('<img src="x">', "<img>"),
    ('<iframe src="x"></iframe>', "<iframe>"),
    ('<link rel="stylesheet" href="x">', "<link>"),
    ('<script src="x"></script>', "<script> avec attribut"),
    ('<button onclick="x()">a</button>', "attribut onclick"),
    ('<a href="JavaScript:x()">a</a>', "javascript:"),
    ('<a href="java&#10;script:x()">a</a>', "javascript:"),
    ('<p style="background:URL(x)">a</p>', "url( dans un attribut"),
    ("<style>p{background:url(x)}</style>", "url( ou @import dans une feuille"),
    ('<style>@import "x";</style>', "url( ou @import dans une feuille"),
])
def test_s4_le_parcours_voit_chaque_forme_interdite(morceau, defaut):
    assert defaut in formes(f"<p>texte</p>{morceau}").defauts


def test_s4_le_parcours_voit_un_second_script():
    assert formes("<script>a()</script><script>b()</script>").scripts == ["a()", "b()"]
