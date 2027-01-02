"""Tests de verifier_liens : site construit ou site en service factice (boucle locale seule), sonde factice."""
from __future__ import annotations

import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

import verifier_liens as vl
from link_check import ProbeResult


def _page(dist, chemin, *hrefs):
    fichier = dist / chemin
    fichier.parent.mkdir(parents=True, exist_ok=True)
    fichier.write_text("".join(f'<a class="x" href="{h}">lien</a>' for h in hrefs),
                       encoding="utf-8")


@pytest.fixture
def dist(tmp_path, monkeypatch):
    # Le site se lit dans SITE_URL : la CI le fixe à https://example.com.
    monkeypatch.setattr(vl, "SITE", "unebonnere.co")
    d = tmp_path / "dist"
    _page(d, "index.html", "/un-bon-moment/", "/a-propos", "https://www.deezer.com/track/1",
          "https://unebonnere.co/manifeste/", "mailto:contact@example.org", "#haut",
          "/api/report", "https://www.youtube.com/watch?v=a&amp;t=3")
    _page(d, "un-bon-moment/index.html", "/un-bon-moment/oeuvre/abc/", "/disparue/")
    _page(d, "a-propos.html")
    _page(d, "manifeste/index.html")
    _page(d, "un-bon-moment/oeuvre/abc/index.html", "https://www.deezer.com/track/1")
    return d


def test_internal_and_external_links_are_told_apart(dist):
    internes, externes = vl.liens(dist)
    assert set(internes) == {"/un-bon-moment/", "/a-propos", "/manifeste/", "/api/report",
                             "/un-bon-moment/oeuvre/abc/", "/disparue/"}
    assert set(externes) == {"https://www.deezer.com/track/1",
                             "https://www.youtube.com/watch?v=a&t=3"}
    assert externes["https://www.deezer.com/track/1"] == {"/", "/un-bon-moment/oeuvre/abc/"}


def test_only_the_missing_page_is_a_broken_internal_link(dist):
    assert vl.internes_casses(dist) == {"/disparue/": {"/un-bon-moment/"}}


@pytest.mark.parametrize(("chemin", "attendu"), [
    ("/a-propos", True),          # a-propos.html
    ("/manifeste/", True),        # manifeste/index.html
    ("/manifeste", True),         # sans barre finale, comme le serveur
    ("/api/click", True),         # route servie à la demande
    ("/audience", True),
    ("/a-propos/", False),        # la barre finale exige un dossier
])
def test_a_path_exists_like_the_server_would_serve_it(dist, chemin, attendu):
    assert vl.existe(dist, chemin) is attendu


def test_internes_command_fails_on_a_broken_link(dist, capsys):
    assert vl.main(["internes", str(dist)]) == 1
    assert "/disparue/" in capsys.readouterr().out


@pytest.mark.parametrize("mode", ["internes", "externes"])
def test_a_missing_build_is_an_error_not_a_clean_site(tmp_path, mode):
    vide = tmp_path / "dist"
    vide.mkdir()
    extra = [] if mode == "internes" else ["--etat", str(tmp_path / "e"), "--sortie",
                                           str(tmp_path / "s")]
    assert vl.main([mode, str(vide), *extra]) == 2


def test_one_site_is_never_probed_twice_at_once():
    en_cours, chevauchements, verrou = {}, [], threading.Lock()

    def sonde(url):
        hote = url.split("/")[2]
        with verrou:
            if en_cours.get(hote):
                chevauchements.append(url)
            en_cours[hote] = True
        time.sleep(0.01)
        with verrou:
            en_cours[hote] = False
        return ProbeResult("alive", "HTTP 200", "titre")

    urls = [f"https://{h}.example/{k}" for h in "abc" for k in range(4)]
    resultats = vl.sonder(urls, sonde, pause=0)
    assert len(resultats) == 12 and chevauchements == []


def test_a_crashing_probe_is_unknown_not_dead():
    def sonde(url):
        raise ValueError("boum")
    assert vl.sonder(["https://a.example/"], sonde, pause=0)["https://a.example/"].verdict \
        == "unknown"


def _recos(tmp_path):
    d = tmp_path / "recos" / "src"
    d.mkdir(parents=True)
    (d / "1.json").write_text(json.dumps({"id": "ubm-0001", "status": "validated",
                                          "links": [{"url": "https://mort.example/"}]}))
    (d / "2.json").write_text(json.dumps({"id": "ubm-0002", "status": "discarded",
                                          "links": [{"url": "https://mort.example/"}]}))
    return tmp_path / "recos"


def test_a_dead_link_names_its_displayed_recos_only(tmp_path):
    recos = vl.recos_par_url(_recos(tmp_path))
    rapport = vl.rapporter({"https://mort.example/": ProbeResult("dead", "HTTP 404"),
                            "https://vivant.example/": ProbeResult("alive", "HTTP 200", "t"),
                            "https://www.netflix.com/title/1": ProbeResult("unknown", "x")},
                           {"https://mort.example/": {"/ep/"}}, recos, set())
    assert rapport.morts["https://mort.example/"]["recos"] == ["ubm-0001"]
    assert rapport.vivants == 1 and rapport.inconnus_par_site == {"netflix.com": 1}
    assert rapport.nouveaux == ["https://mort.example/"]


def test_a_link_already_dead_last_time_is_not_announced_again():
    rapport = vl.rapporter({"https://mort.example/": ProbeResult("dead", "HTTP 404")},
                           {}, {}, {"https://mort.example/"})
    assert rapport.nouveaux == [] and vl.message(rapport, "r.md") is None


def test_the_message_is_cut_but_says_how_many_remain():
    resultats = {f"https://m.example/{k}": ProbeResult("dead", "HTTP 404") for k in range(20)}
    texte = vl.message(vl.rapporter(resultats, {}, {}, set()), "r.md")
    assert texte.count("\n- ") == vl.MESSAGE_MAX and "… et 5 autre(s)." in texte
    assert "Rien n'a été retiré" in texte


def test_externes_command_keeps_the_dead_for_next_time(dist, tmp_path, monkeypatch):
    monkeypatch.setattr(vl, "sonder", lambda urls: {
        u: ProbeResult("dead" if "deezer" in u else "alive", "HTTP 404", "t") for u in urls})
    etat, sortie = tmp_path / "etat.json", tmp_path / "rapports"
    args = ["externes", str(dist), "--recos", str(_recos(tmp_path)),
            "--etat", str(etat), "--sortie", str(sortie)]

    assert vl.main(args) == 0
    assert json.loads(etat.read_text())["morts"] == ["https://www.deezer.com/track/1"]
    rapport = next(sortie.glob("liens-*.md")).read_text(encoding="utf-8")
    assert "https://www.deezer.com/track/1 🆕" in rapport

    assert vl.main(args) == 0
    assert "🆕" not in next(sortie.glob("liens-*.md")).read_text(encoding="utf-8")


# ===== le site en service (PR-SANS-DONNEES, tranche 5) ========================
# Le plan porte l'adresse publique (`SITE_URL`) ; chaque page se demande à l'adresse donnée.
PLAN = {
    "/sitemap-index.xml": (200, "<sitemapindex><sitemap><loc>https://unebonnere.co/sitemap-0.xml</loc></sitemap></sitemapindex>"),
    "/sitemap-0.xml": (200, ("<urlset><url><loc>https://unebonnere.co/</loc></url>"
                             "<url><loc>https://unebonnere.co/un-bon-moment/</loc></url></urlset>")),
    # Une vidéo « fabriquée à l'affichage » (dans aucune fiche), et trois liens du site lui-même.
    "/": (200, ('<a href="https://www.youtube.com/watch?v=fabrique&amp;t=3">vidéo</a><a href="/a-propos">ici</a>'
                '<a href="https://unebonnere.co/manifeste/">public</a><a href="%ICI%/interne">interne</a>')),
    "/un-bon-moment/": (200, '<a href="https://www.deezer.com/track/1">titre</a>'),
}


class SiteServi:
    """Ce que sert le faux site : `pages` {chemin: (code, corps)}, les chemins demandés, l'agent annoncé."""

    def __init__(self):
        self.pages, self.demandes, self.agents, self.adresse = dict(PLAN), [], set(), ""


@pytest.fixture
def site(monkeypatch):
    monkeypatch.setattr(vl, "SITE", "unebonnere.co")
    servi = SiteServi()

    class Page(BaseHTTPRequestHandler):
        def do_GET(self):
            servi.demandes.append(self.path)
            servi.agents.add(self.headers.get("User-Agent", ""))
            code, corps = servi.pages.get(self.path, (404, ""))
            corps = corps.replace("%ICI%", servi.adresse)
            self.send_response(code)
            if 300 <= code < 400:
                self.send_header("Location", corps)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(corps.encode("utf-8"))

        def log_message(self, *_):
            pass

    serveur = ThreadingHTTPServer(("127.0.0.1", 0), Page)
    serveur.handle_error = lambda *_: None  # la page lente écrit à un client déjà parti
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    servi.adresse = f"http://127.0.0.1:{serveur.server_address[1]}"
    yield servi
    serveur.shutdown()
    serveur.server_close()


def _verifier(source, tmp_path, monkeypatch):
    """`externes` sur `source`, sans réseau : rend (code, adresses sondées, fichier d'état, dossier des rapports)."""
    sondees = []

    def sonder(urls):
        sondees.extend(sorted(urls))
        return {u: ProbeResult("dead" if "youtube" in u else "alive", "HTTP 404", "t") for u in urls}

    monkeypatch.setattr(vl, "sonder", sonder)
    etat, sortie = tmp_path / "etat.json", tmp_path / "rapports"
    code = vl.main(["externes", source, "--recos", str(_recos(tmp_path)), "--etat", str(etat), "--sortie", str(sortie)])
    return code, sondees, etat, sortie


def test_les_liens_se_relevent_sur_le_site_en_service_liens_fabriques_compris(site, tmp_path, monkeypatch):
    code, sondees, etat, sortie = _verifier(site.adresse, tmp_path, monkeypatch)
    assert code == 0
    assert sondees == ["https://www.deezer.com/track/1", "https://www.youtube.com/watch?v=fabrique&t=3"]
    assert site.demandes == ["/sitemap-index.xml", "/sitemap-0.xml", "/", "/un-bon-moment/"]
    assert len(site.agents) == 1 and "bot" in next(iter(site.agents))  # l'audience du site le compte comme un robot
    mort = json.loads(next(sortie.glob("liens-*.json")).read_text(encoding="utf-8"))["morts"]
    assert mort == {"https://www.youtube.com/watch?v=fabrique&t=3": {"reponse": "HTTP 404", "recos": [], "pages": ["/"]}}
    assert etat.exists()


@pytest.mark.parametrize(("change", "attendu"), [
    pytest.param({"/": (500, ""), "/un-bon-moment/": (500, "")}, "2 page(s) sur 2 en erreur, la première : / (HTTP 500)",
                 id="pages-en-500"),
    pytest.param({"/un-bon-moment/": (404, "")}, "1 page(s) sur 2 en erreur, la première : /un-bon-moment/ (HTTP 404)",
                 id="page-absente"),
    pytest.param({"/sitemap-0.xml": (200, "<urlset></urlset>")}, "plan du site vide", id="plan-vide"),
    pytest.param({"/sitemap-index.xml": (200, "<html>bienvenue</html>")}, "plan du site vide", id="plan-illisible"),
    pytest.param({"/sitemap-0.xml": (404, "")}, "/sitemap-0.xml (HTTP 404)", id="sous-plan-absent"),
    pytest.param({"/sitemap-index.xml": (503, "")}, "/sitemap-index.xml (HTTP 503 : le site n'a peut-être pas encore de "
                 "publication à servir)", id="avant-la-premiere-publication"),
    pytest.param({"/": (302, "http://autre.invalid/")}, "la première : / (HTTP 302)", id="renvoi-ailleurs"),
])
def test_une_page_ou_un_plan_en_defaut_ne_laisse_aucun_rapport(site, tmp_path, monkeypatch, capsys, change, attendu):
    site.pages.update(change)
    code, sondees, etat, sortie = _verifier(site.adresse, tmp_path, monkeypatch)
    assert code == 2 and attendu in capsys.readouterr().out
    assert sondees == [] and not etat.exists() and not sortie.exists()


# Le site public (jour J, 1/1/2027) : environ 1 590 pages demandées à l'hébergeur, d'où une pause et des reprises comptées.
@pytest.fixture
def distant(site, monkeypatch):
    """Le faux site, pris pour distant : rend les attentes demandées, sans attendre ; `defauts` {chemin: [codes à rendre d'abord]}."""
    monkeypatch.setattr(vl, "boucle_locale", lambda _hote: False)
    site.attentes, site.defauts = [], {}
    monkeypatch.setattr(vl, "_attendre", site.attentes.append)

    class Pages(dict):
        def get(self, chemin, defaut=None):
            reste = site.defauts.get(chemin)
            return (reste.pop(0), "") if reste else dict.get(self, chemin, defaut)

    site.pages = Pages(site.pages)
    return site


def test_un_site_local_est_lu_sans_pause_ni_reprise(site, tmp_path, monkeypatch):
    attentes = []
    monkeypatch.setattr(vl, "_attendre", attentes.append)
    site.pages["/"] = (500, "")
    assert _verifier(site.adresse, tmp_path, monkeypatch)[0] == 2
    assert attentes == [] and site.demandes.count("/") == 1


def test_un_site_distant_est_lu_avec_une_pause_avant_chaque_page(distant, tmp_path, monkeypatch):
    assert _verifier(distant.adresse, tmp_path, monkeypatch)[0] == 0
    assert distant.attentes == [0.2, 0.2]


@pytest.mark.parametrize("code", [429, 500, 502, 503])
def test_une_page_distante_en_defaut_passager_est_redemandee(distant, tmp_path, monkeypatch, code):
    distant.defauts = {"/sitemap-index.xml": [code], "/": [code, code]}
    assert _verifier(distant.adresse, tmp_path, monkeypatch)[0] == 0
    assert distant.attentes == [5, 0.2, 15, 30, 0.2]
    assert distant.demandes.count("/") == 3


@pytest.mark.parametrize("code", [403, 404, 410])
def test_une_page_distante_absente_ou_refusee_n_est_pas_redemandee(distant, tmp_path, monkeypatch, code):
    distant.defauts = {"/": [code]}
    assert _verifier(distant.adresse, tmp_path, monkeypatch)[0] == 2
    assert distant.attentes == [0.2, 0.2] and distant.demandes.count("/") == 1


def test_les_reprises_sont_comptees_pour_tout_le_passage(distant, tmp_path, monkeypatch, capsys):
    """Un site tombé ne se redemande pas page par page : cinq reprises en tout, puis l'erreur."""
    distant.defauts = {"/": [500] * 9, "/un-bon-moment/": [500] * 9}
    code, _sondees, etat, sortie = _verifier(distant.adresse, tmp_path, monkeypatch)
    assert code == 2 and "2 page(s) sur 2 en erreur, la première : / (HTTP 500)" in capsys.readouterr().out
    assert distant.attentes == [0.2, 5, 15, 30, 60, 60, 0.2]
    assert not etat.exists() and not sortie.exists()


def test_une_coupure_du_site_distant_est_reprise(tmp_path, monkeypatch):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        eteint = f"http://127.0.0.1:{s.getsockname()[1]}"
    attentes = []
    monkeypatch.setattr(vl, "boucle_locale", lambda _hote: False)
    monkeypatch.setattr(vl, "_attendre", attentes.append)
    assert _verifier(eteint, tmp_path, monkeypatch)[0] == 2
    assert attentes == [5, 15, 30, 60, 60]


def test_un_renvoi_vers_la_meme_adresse_est_suivi(site, tmp_path, monkeypatch):
    site.pages.update({"/un-bon-moment/": (301, "/un-bon-moment/nouveau"),
                       "/un-bon-moment/nouveau": (200, '<a href="https://suivi.example/">x</a>')})
    code, sondees, _etat, _sortie = _verifier(site.adresse, tmp_path, monkeypatch)
    assert code == 0 and "https://suivi.example/" in sondees


def test_un_site_eteint_ne_laisse_aucun_rapport(tmp_path, monkeypatch, capsys):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        eteint = f"http://127.0.0.1:{s.getsockname()[1]}"
    code, _sondees, etat, sortie = _verifier(eteint, tmp_path, monkeypatch)
    assert code == 2 and "/sitemap-index.xml" in capsys.readouterr().out
    assert not etat.exists() and not sortie.exists()


def test_une_page_qui_ne_repond_pas_est_abandonnee_au_bout_du_delai(site, tmp_path, monkeypatch, capsys):
    """Le serveur d'essai ne répond rien avant 10 s : sans délai borné, la page finirait par arriver et le code serait 0."""
    monkeypatch.setattr(vl, "DELAI_PAGE", 0.5)
    lache = threading.Event()

    class Lente(str):
        def replace(self, *_):
            lache.wait(10)
            return ""

    site.pages["/"] = (200, Lente())
    code, _sondees, _etat, sortie = _verifier(site.adresse, tmp_path, monkeypatch)
    lache.set()
    assert code == 2 and "la première : /" in capsys.readouterr().out and not sortie.exists()
