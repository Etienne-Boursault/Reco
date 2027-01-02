"""Le lecteur de pages Qobuz par Obscura (PR 6b, tranche T1, 18/12/2026) : le sort d'une page, l'ouverture, le processus.

Rien ne lit qobuz.com. La table P (le sort d'une page) se joue sur des extraits réduits des vraies pages de la sonde T0
(`tests/fixtures/liens/qobuz-pages/`) ; le processus `serve` se joue avec un faux `serve` (un script Python lancé par
`sys.executable`) ; le vrai Obscura, sur un serveur local, n'est lancé que s'il est là (`binaire_obscura`).
"""
from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest

import qobuz_obscura as qo
from qobuz_musicbrainz import USER_AGENT

PAGES = Path(__file__).resolve().parents[1] / "fixtures" / "liens" / "qobuz-pages"
ALBUM_URL = "https://www.qobuz.com/fr-fr/album/aimee-julien-dore/jgkn5ykpf3z5b"
ARTISTE_URL = "https://www.qobuz.com/fr-fr/interpreter/achile/3345130"
RECHERCHE_URL = "https://www.qobuz.com/fr-fr/search/albums/Les%20Amants"
CHALLENGE = "<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>"
AKAMAI = "<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY><H1>Access Denied</H1></BODY></HTML>"


def fixture(nom: str) -> str:
    return (PAGES / nom).read_text(encoding="utf-8")


# ===== Table P : le sort d'une page (une ligne par cas, attendus écrits en dur) =============================
@pytest.mark.parametrize(("ligne", "code", "adresse", "html", "sort", "ident"), [
    ("P2 403", 403, ALBUM_URL, fixture("album-fr.html"), "refus", ""),
    ("P2 429", 429, ALBUM_URL, "", "refus", ""),
    ("P2 défi Cloudflare dans un 200", 200, ALBUM_URL, CHALLENGE, "refus", ""),
    ("P2 Access Denied d'Akamai dans un 200", 200, ALBUM_URL, AKAMAI, "refus", ""),
    ("P6 un album nommé Access Denied n'est pas le défi d'Akamai", 200, ALBUM_URL,
     fixture("album-fr.html").replace("<title>aimée, Julien Doré - Qobuz</title>", "<title>Access Denied - Album de X | Qobuz</title>"),
     "album",
     "jgkn5ykpf3z5b"),
    ("P2 avant P3 : un refus d'une adresse étrangère reste un refus", 403, "https://autre.example/x", "", "refus", ""),
    ("P3 adresse finale sur un autre site", 200, "https://www.example.org/fr-fr/album/a/b", fixture("album-fr.html"), "inconnue", ""),
    ("P3 http au lieu de https", 200, ALBUM_URL.replace("https", "http"), fixture("album-fr.html"), "inconnue", ""),
    ("P3 sous-domaine voisin", 200, ALBUM_URL.replace("www", "open"), fixture("album-fr.html"), "inconnue", ""),
    ("P3 hôte qui commence par le nom de Qobuz", 200, ALBUM_URL.replace("qobuz.com", "qobuz.com.example"), fixture("album-fr.html"),
     "inconnue", ""),
    ("P3 avant P4 : un 404 d'un autre site n'est pas un 404 de Qobuz", 404, "https://autre.example/x", "<html>x</html>", "inconnue", ""),
    ("P3 avant P4 : un 404 en http n'est pas un 404 de Qobuz", 404, "http://www.qobuz.com/fr-fr/album/a/b", "<html>x</html>", "inconnue", ""),
    ("P3 avant P4 : un 404 d'un sous-domaine voisin non plus", 404, "https://open.qobuz.com/fr-fr/album/a/b", "<html>x</html>", "inconnue", ""),
    ("P4 404 de Qobuz", 404, ALBUM_URL, fixture("inexistante.html"), "introuvable", ""),
    ("P5 500", 500, ALBUM_URL, fixture("album-fr.html"), "inconnue", ""),
    ("P5 aucun code lu", None, ALBUM_URL, fixture("album-fr.html"), "inconnue", ""),
    ("P5 200 sans corps", 200, ALBUM_URL, "  \n", "inconnue", ""),
    ("P6 album", 200, ALBUM_URL, fixture("album-fr.html"), "album", "jgkn5ykpf3z5b"),
    ("P6 l'identifiant est celui de l'adresse FINALE", 200, ALBUM_URL.replace("jgkn5ykpf3z5b", "autreid123"), fixture("album-fr.html"),
     "album", "autreid123"),
    ("P6 artiste", 200, ARTISTE_URL, fixture("artiste-fr.html"), "artiste", "3345130"),
    ("P6 un bloc JSON-LD illisible n'empêche pas de lire les autres", 200, ALBUM_URL,
     fixture("album-fr.html").replace("</head>", '<script type="application/ld+json">{pas du json</script></head>'), "album",
     "jgkn5ykpf3z5b"),
    ("P7 recherche avec résultats", 200, RECHERCHE_URL, fixture("recherche-album.html"), "recherche", ""),
    ("P7 recherche vide", 200, RECHERCHE_URL, fixture("recherche-vide.html"), "recherche", ""),
    ("P8 adresse d'album, page d'artiste", 200, ALBUM_URL, fixture("artiste-fr.html"), "inconnue", ""),
    ("P8 adresse d'artiste, page d'album", 200, ARTISTE_URL, fixture("album-fr.html"), "inconnue", ""),
    ("P8 adresse d'album, page de recherche : le MusicAlbum imbriqué ne compte pas", 200, ALBUM_URL, fixture("recherche-album.html"),
     "inconnue", ""),
    ("P8 adresse d'album sans JSON-LD", 200, ALBUM_URL, fixture("album-fr.html").replace("application/ld+json", "text/plain"), "inconnue", ""),
    ("P8 adresse d'artiste dont og:type n'est pas artist", 200, ARTISTE_URL,
     fixture("artiste-fr.html").replace('content="artist"', 'content="article"'), "inconnue", ""),
    ("P9 l'accueil", 200, "https://www.qobuz.com/fr-fr/", fixture("album-fr.html"), "inconnue", ""),
    ("P9 adresse de recherche sans aucun marqueur", 200, RECHERCHE_URL, fixture("album-fr.html"), "inconnue", ""),
    ("P9 « Aucun résultat pour » du gabarit de la barre de recherche n'est pas une recherche vide", 200, RECHERCHE_URL,
     '<html><title>Qobuz</title><p class="x">Aucun résultat pour "<span></span>"</p></html>', "inconnue", ""),
    ("P9 adresse de recherche en une seule langue, sans pays", 200, "https://www.qobuz.com/search/albums/x",
     fixture("recherche-album.html"), "inconnue", ""),
], ids=lambda v: v if isinstance(v, str) and v.startswith("P") else None)
def test_le_sort_d_une_page_suit_la_table_p(ligne, code, adresse, html, sort, ident):
    page = qo.reconnaitre(code, adresse, html)
    assert (page.sort, page.ident, page.adresse) == (sort, ident, adresse), ligne


@pytest.mark.parametrize(("code", "html", "cause"), [
    (403, "", "HTTP 403"),
    (429, "", "HTTP 429"),
    (200, CHALLENGE, "page de défi"),
    (200, AKAMAI, "page de défi"),
    (403, CHALLENGE, "HTTP 403"),  # le code d'abord : c'est lui que Qobuz a rendu
])
def test_un_refus_dit_sa_cause_et_son_adresse_une_fois(code, html, cause, caplog):
    """Défaut du 26/12/2026 : la mesure réelle s'est arrêtée sur « Qobuz a refusé » sans dire quel refus (F4).
    Mutation : retirer le `log.warning` de `reconnaitre`, ou y écrire toujours « HTTP 403 »."""
    qo.reconnaitre(code, ALBUM_URL, html)
    assert [r.getMessage() for r in caplog.records if r.levelname == "WARNING"] == [
        f"  Qobuz : page refusée ({cause}) : {ALBUM_URL}"]


def test_une_page_comprise_ou_introuvable_ne_journalise_aucun_refus(caplog):
    qo.reconnaitre(200, ALBUM_URL, fixture("album-fr.html"))
    qo.reconnaitre(404, ALBUM_URL, fixture("inexistante.html"))
    assert "refusée" not in caplog.text


def test_une_page_reconnue_garde_son_html_et_une_page_refusee_n_en_garde_pas():
    html = fixture("album-fr.html")
    assert qo.reconnaitre(200, ALBUM_URL, html).html == html
    assert qo.reconnaitre(403, ALBUM_URL, html).html == ""


# ===== Table O : l'ouverture de B =====================================================================
@pytest.mark.parametrize(("ligne", "actif", "arret", "depense", "attendu"), [
    ("O1 coupée", False, "", 0.0, "pages Qobuz coupées"),
    ("O1 avant O2", False, "navigateur absent", 0.0, "pages Qobuz coupées"),
    ("O2 navigateur absent", True, "navigateur absent", 0.0, "navigateur absent"),
    ("O3 refus", True, "Qobuz a refusé", 10.0, "Qobuz a refusé"),
    ("O4 budget atteint pile", True, "", 300.0, "budget de l'étape"),
    ("O4 budget dépassé", True, "", 300.5, "budget de l'étape"),
    ("O5 ouverte, juste sous le budget", True, "", 299.9, None),
    ("O5 ouverte, rien dépensé", True, "", 0.0, None),
])
def test_l_ouverture_de_b_suit_la_table_o(ligne, actif, arret, depense, attendu):
    etat = qo.EtatPages(arret=arret, depense=depense)
    assert etat.fermeture(actif) == attendu, ligne


def test_le_budget_est_celui_qu_on_passe():
    assert qo.EtatPages(depense=1200.0).fermeture(True, budget=1200.0) == "budget de l'étape"
    assert qo.EtatPages(depense=1199.0).fermeture(True, budget=1200.0) is None


def test_un_refus_ferme_b_et_la_premiere_cause_reste():
    etat = qo.EtatPages()
    etat.compter("refus")
    etat.arret = "navigateur absent"  # une cause déjà posée
    etat.compter("refus")
    assert etat.arret == "navigateur absent"
    assert qo.EtatPages(arret="").arret == ""


def test_trois_pages_inconnues_de_suite_ferment_b_et_une_page_lue_remet_le_compte_a_zero():
    etat = qo.EtatPages()
    for sort in ("inconnue", "inconnue", "introuvable", "inconnue", "inconnue", "recherche", "inconnue", "inconnue"):
        etat.compter(sort)
    assert etat.arret == ""
    etat.compter("inconnue")
    assert etat.arret == "page illisible"
    assert qo.EtatPages().arret == ""


@pytest.mark.parametrize("sort", ["album", "artiste", "recherche", "introuvable"])
def test_une_page_comprise_ne_ferme_jamais_b(sort):
    etat = qo.EtatPages()
    for _ in range(10):
        etat.compter(sort)
    assert (etat.arret, etat.inconnues) == ("", 0)


def test_l_etat_de_l_etape_est_un_seul_objet_partage():
    assert isinstance(qo.PAGES, qo.EtatPages)
    assert qo.PAGES is qo.PAGES
    assert qo.BUDGET_ETAPE == 300.0 and qo.ECART == 5.0 and qo.ECHEANCE == 45.0


# ===== `lire` : le budget, le rythme, les exceptions (le vrai onglet est remplacé) ============================
class FauxServe:
    def __init__(self) -> None:
        self.incertain = False
        self.tue = 0

    def tuer(self) -> None:
        self.tue += 1


@pytest.fixture
def etat_sans_navigateur(monkeypatch, temps):
    """Un état dont `serve` est factice et dont `_lire_onglet` rend ce que le test a posé dans `reponses`."""
    reponses: list = []
    lancements: list[int] = []

    def lancer(_options):
        lancements.append(1)
        return FauxServe()

    def onglet(serve, url, fin):
        temps.t += 7.0  # la lecture « dure » 7 s sur l'horloge simulée
        suite = reponses.pop(0)
        if isinstance(suite, BaseException):
            raise suite
        return suite

    monkeypatch.setattr(qo, "_lancer", lancer)
    monkeypatch.setattr(qo, "_lire_onglet", onglet)
    monkeypatch.setattr(qo.atexit, "register", lambda *_a: None)
    monkeypatch.setattr(qo.atexit, "unregister", lambda *_a: None)
    etat = qo.EtatPages(horloge=temps.horloge, attente=temps.attente)
    etat.reponses, etat.lancements = reponses, lancements
    yield etat
    etat.arreter()


def test_le_temps_de_chaque_lecture_s_ajoute_au_budget_et_cinq_secondes_separent_deux_pages(etat_sans_navigateur, temps):
    etat = etat_sans_navigateur
    etat.reponses += [(200, ALBUM_URL, fixture("album-fr.html"))] * 2
    assert etat.lire(ALBUM_URL).sort == "album"
    assert (etat.depense, temps.attentes) == (7.0, [])  # la première page n'attend personne
    temps.t += 2.0  # 2 s passent avant la demande suivante
    assert etat.lire(ALBUM_URL).sort == "album"
    assert (etat.depense, temps.attentes) == (14.0, [3.0])  # 5 s au total depuis la fin de la page précédente


def test_apres_le_budget_de_l_etape_la_table_o_ferme_b(etat_sans_navigateur):
    etat = etat_sans_navigateur
    etat.reponses += [(200, ALBUM_URL, fixture("album-fr.html"))] * 50
    pages = 0
    while etat.fermeture() is None:
        etat.lire(ALBUM_URL)
        pages += 1
    assert (pages, etat.fermeture()) == (43, "budget de l'étape")  # 43 x 7 s = 301 s, 42 x 7 s = 294 s


def test_une_exception_pendant_la_lecture_donne_une_page_inconnue_et_est_comptee(etat_sans_navigateur, caplog):
    etat = etat_sans_navigateur
    etat.reponses += [qo.Echeance("45 s"), ConnectionError("coupé"), qo.ErreurCdp("x")]
    assert [etat.lire(ALBUM_URL).sort for _ in range(3)] == ["inconnue"] * 3
    assert etat.fermeture() == "page illisible"
    assert caplog.text.count("page non lue") == 3  # F4 : le repli dit pourquoi
    assert etat.depense == 21.0  # le temps d'une lecture ratée compte aussi


def test_un_refus_arrete_l_etape_au_premier(etat_sans_navigateur):
    etat = etat_sans_navigateur
    etat.reponses += [(403, ALBUM_URL, "")]
    assert etat.lire(ALBUM_URL).sort == "refus"
    assert etat.fermeture() == "Qobuz a refusé"


def test_un_serve_incertain_est_tue_et_relance_a_la_page_suivante(etat_sans_navigateur):
    etat = etat_sans_navigateur
    etat.reponses += [(200, ALBUM_URL, fixture("album-fr.html"))] * 3
    etat.lire(ALBUM_URL)
    premier = etat.serve
    premier.incertain = True
    etat.lire(ALBUM_URL)  # la page est lue, puis le serve incertain est tué
    assert premier.tue == 1 and etat.serve is None
    assert len(etat.lancements) == 1  # pas de relance tant qu'aucune page ne le demande
    etat.lire(ALBUM_URL)
    assert len(etat.lancements) == 2 and etat.serve is not premier


def test_le_navigateur_qui_ne_demarre_pas_ferme_b_pour_l_etape(monkeypatch, temps):
    monkeypatch.setattr(qo, "_lancer", lambda _o: None)
    etat = qo.EtatPages(horloge=temps.horloge, attente=temps.attente)
    assert etat.lire(ALBUM_URL).sort == "inconnue"
    assert (etat.fermeture(), etat.depense) == ("navigateur absent", 0.0)


# ===== Le processus `serve` : un faux `serve` (script Python), le vrai binaire n'est pas nécessaire ============
FAUX_SERVE = '''import json, pathlib, subprocess, sys, time
a = sys.argv[1:]
pret = pathlib.Path(a[a.index("--ready-file") + 1])
pret.with_name("argv.json").write_text(json.dumps(a))
enfant = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
pret.with_name("enfant.txt").write_text(str(enfant.pid))
pret.write_text(json.dumps({"pid": 1, "host": "127.0.0.1", "port": 9, "websocket_path": "/devtools/browser"}))
time.sleep(60)
'''


@pytest.fixture
def faux_serve(tmp_path, monkeypatch):
    """`RECO_OBSCURA` = Python, lancé dans un dossier où `serve` est un script : `python serve --port 0 ...` joue Obscura."""
    (tmp_path / "serve").write_text(FAUX_SERVE, encoding="utf-8", newline="\n")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("RECO_OBSCURA", sys.executable)
    temporaire = tmp_path / "tmp"
    temporaire.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(temporaire))
    return temporaire


def vivant(pid: int) -> bool:
    if os.name == "nt":
        sortie = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, check=False).stdout
        return str(pid) in sortie
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def attendre_mort(pid: int, delai: float = 15.0) -> bool:
    fin = time.monotonic() + delai
    while time.monotonic() < fin:
        if not vivant(pid):
            return True
        time.sleep(0.1)
    return not vivant(pid)


def test_serve_est_lance_a_notre_nom_sur_un_port_libre_et_sans_mode_furtif(faux_serve):
    serve = qo._lancer(("--allow-private-network",))
    try:
        argv = json.loads(next(faux_serve.glob("reco-obscura-*/argv.json")).read_text(encoding="utf-8"))
        assert (serve.hote, serve.port, serve.chemin) == ("127.0.0.1", 9, "/devtools/browser")
        assert argv[argv.index("--port") + 1] == "0"
        assert argv[argv.index("--user-agent") + 1] == USER_AGENT == "reco-liens-musique/1.0 (+https://unebonnere.co)"
        assert "--quiet" in argv and "--allow-private-network" in argv
        for interdit in ("--stealth", "--obey-robots"):
            assert interdit not in argv
        assert Path(argv[argv.index("--storage-dir") + 1]).parent == Path(argv[argv.index("--ready-file") + 1]).parent
    finally:
        serve.tuer()


def test_sans_option_le_code_livre_n_autorise_pas_le_reseau_prive(faux_serve):
    serve = qo._lancer(())
    try:
        argv = json.loads(next(faux_serve.glob("reco-obscura-*/argv.json")).read_text(encoding="utf-8"))
        assert "--allow-private-network" not in argv
    finally:
        serve.tuer()


def test_arreter_tue_serve_et_ses_enfants_et_efface_son_dossier(faux_serve):
    etat = qo.EtatPages()
    assert etat._demarrer()
    dossier = next(faux_serve.glob("reco-obscura-*"))
    enfant = int((dossier / "enfant.txt").read_text())
    pid = etat.serve.processus.pid
    etat.arreter()
    assert etat.serve is None and not dossier.exists()
    assert attendre_mort(pid)
    survivant = not attendre_mort(enfant)
    if survivant:
        os.kill(enfant, signal.SIGTERM)  # ne rien laisser tourner après le test, même rouge
    assert not survivant, "l'enfant de serve a survécu : le groupe n'a pas été tué"
    etat.arreter()  # idempotent


def test_un_navigateur_qui_n_existe_pas_ferme_b_et_ne_laisse_aucun_dossier(monkeypatch, tmp_path, caplog):
    monkeypatch.setenv("RECO_OBSCURA", str(tmp_path / "pas-obscura"))
    temporaire = tmp_path / "tmp"
    temporaire.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(temporaire))
    etat = qo.EtatPages()
    assert etat.lire(ALBUM_URL).sort == "inconnue"
    assert etat.fermeture() == "navigateur absent"
    assert list(temporaire.iterdir()) == []
    assert "navigateur absent" in caplog.text


def test_un_serve_qui_sort_aussitot_n_est_pas_attendu_20_secondes(faux_serve, monkeypatch):
    (faux_serve.parent / "serve").write_text("raise SystemExit(3)\n", encoding="utf-8", newline="\n")
    etat = qo.EtatPages()
    debut = time.monotonic()
    assert not etat._demarrer()
    assert time.monotonic() - debut < 10  # la limite est 20 s : il est vu mort dès son premier tour
    assert etat.fermeture() == "navigateur absent" and list(faux_serve.iterdir()) == []


def test_un_serve_qui_ne_dit_jamais_etre_pret_est_tue_a_l_echeance_du_demarrage(faux_serve, monkeypatch):
    (faux_serve.parent / "serve").write_text("import time\ntime.sleep(60)\n", encoding="utf-8", newline="\n")
    monkeypatch.setattr(qo, "DEMARRAGE", 1.5)
    etat = qo.EtatPages()
    assert not etat._demarrer()
    assert etat.fermeture() == "navigateur absent" and list(faux_serve.iterdir()) == []


def test_le_demarrage_enregistre_la_fin_de_serve_a_la_sortie_et_a_sigterm(faux_serve, monkeypatch):
    enregistres: list = []
    monkeypatch.setattr(qo.atexit, "register", lambda f, *a: enregistres.append(f))
    monkeypatch.setattr(qo.atexit, "unregister", lambda f: enregistres.remove(f))
    precedent = signal.getsignal(signal.SIGTERM)
    etat = qo.EtatPages()
    assert etat._demarrer()
    try:
        assert enregistres == [etat.arreter]
        assert signal.getsignal(signal.SIGTERM) == etat._sur_sigterm
    finally:
        etat.arreter()
    assert enregistres == [] and signal.getsignal(signal.SIGTERM) == precedent


def test_sigterm_tue_serve_puis_rend_la_main_au_gestionnaire_d_avant(faux_serve, monkeypatch):
    appels: list = []
    monkeypatch.setattr(qo.atexit, "register", lambda *_a: None)
    monkeypatch.setattr(qo.atexit, "unregister", lambda *_a: None)
    gestionnaire_avant = lambda signum, frame: appels.append(signum)
    precedent = signal.signal(signal.SIGTERM, gestionnaire_avant)
    try:
        etat = qo.EtatPages()
        assert etat._demarrer()
        pid = etat.serve.processus.pid
        etat._sur_sigterm(signal.SIGTERM, None)  # ce que le système ferait à la réception du signal
        assert attendre_mort(pid) and etat.serve is None
        assert appels == [signal.SIGTERM]
    finally:
        signal.signal(signal.SIGTERM, precedent)


@pytest.mark.skipif(os.name == "nt", reason="un vrai SIGTERM entre processus n'existe pas sous Windows ; le gestionnaire est joué ci-dessus")
def test_un_vrai_sigterm_au_processus_python_emporte_serve_et_son_enfant(faux_serve, tmp_path):
    script = tmp_path / "lanceur.py"
    script.write_text(
        "import sys, time\nsys.path.insert(0, sys.argv[1])\nimport qobuz_obscura as qo\n"
        "etat = qo.EtatPages()\nassert etat._demarrer()\nprint('pret', flush=True)\ntime.sleep(60)\n", encoding="utf-8", newline="\n")
    tools = str(Path(__file__).resolve().parents[2] / "tools")
    # `tempfile.tempdir`, posé par la fixture, ne vaut que pour ce processus : le lanceur reçoit le même dossier par
    # TMPDIR, sinon il crée `reco-obscura-*` dans le /tmp du système (rouge au premier avant-fusion sous Linux, 28/12/2026).
    lanceur = subprocess.Popen([sys.executable, str(script), tools], stdout=subprocess.PIPE, text=True,
                               env={**os.environ, "RECO_OBSCURA": sys.executable, "TMPDIR": str(faux_serve)})
    try:
        assert lanceur.stdout.readline().strip() == "pret"
        dossier = next(faux_serve.glob("reco-obscura-*"))
        enfant = int((dossier / "enfant.txt").read_text())
        lanceur.send_signal(signal.SIGTERM)
        lanceur.wait(timeout=15)
        assert lanceur.returncode == -signal.SIGTERM  # le signal a repris son cours après avoir tué serve
        assert attendre_mort(enfant), "serve et son enfant devaient mourir avec le lanceur"
        assert not dossier.exists()
    finally:
        if lanceur.poll() is None:
            lanceur.kill()


# ===== Le vrai Obscura, sur un serveur local (sauté sans binaire) =============================================
def test_le_vrai_obscura_lit_le_code_l_adresse_finale_et_le_html_apres_une_redirection(binaire_obscura, serveur_local):
    serveur_local.routes["/depart"] = (302, {"Location": "/arrivee"}, b"", 0.0)
    serveur_local.routes["/arrivee"] = (200, {}, "<html><head><title>é Arrivée</title></head><body>ok</body></html>".encode(), 0.0)
    etat = qo.EtatPages(options=("--allow-private-network",), attente=lambda _s: None)
    try:
        etat._demarrer()
        code, adresse, html = qo._lire_onglet(etat.serve, serveur_local.url("/depart"), time.monotonic() + 30)
    finally:
        etat.arreter()
    assert (code, adresse) == (200, serveur_local.url("/arrivee"))
    assert "<title>é Arrivée</title>" in html


def test_le_vrai_obscura_voit_un_defi_ou_un_refus_et_arrete_l_etape(binaire_obscura, serveur_local):
    serveur_local.routes["/403"] = (403, {}, AKAMAI.encode(), 0.0)
    etat = qo.EtatPages(options=("--allow-private-network",), attente=lambda _s: None)
    try:
        assert etat.lire(serveur_local.url("/403")).sort == "refus"
        assert etat.fermeture() == "Qobuz a refusé"
    finally:
        etat.arreter()


def test_apres_l_echeance_la_page_est_inconnue_et_la_suivante_se_lit_dans_un_onglet_neuf(binaire_obscura, serveur_local):
    serveur_local.routes["/lente"] = (200, {}, b"<html><title>x</title></html>", 25.0)
    serveur_local.routes["/vite"] = (403, {}, AKAMAI.encode(), 0.0)  # un refus : seul sort que le serveur local peut produire
    etat = qo.EtatPages(options=("--allow-private-network",), attente=lambda _s: None, echeance=2.0)
    try:
        debut = time.monotonic()
        assert etat.lire(serveur_local.url("/lente")).sort == "inconnue"
        assert time.monotonic() - debut < 12  # l'échéance globale de la page, pas les 25 s du serveur
        assert etat.lire(serveur_local.url("/vite")).sort == "refus"  # le navigateur répond encore, onglet neuf
    finally:
        etat.arreter()


def test_l_onglet_est_ferme_apres_chaque_page(binaire_obscura, serveur_local, monkeypatch):
    serveur_local.routes["/p"] = (200, {}, b"<html><title>x</title></html>", 0.0)
    appels: list[str] = []
    original = qo._Cdp.appeler

    def espion(self, methode, params=None, *, onglet=True):
        appels.append(methode)
        return original(self, methode, params, onglet=onglet)

    monkeypatch.setattr(qo._Cdp, "appeler", espion)
    etat = qo.EtatPages(options=("--allow-private-network",), attente=lambda _s: None)
    try:
        etat._demarrer()
        qo._lire_onglet(etat.serve, serveur_local.url("/p"), time.monotonic() + 30)
        assert appels[-1] == "Target.closeTarget"
        assert appels.count("Target.createTarget") == 1 == appels.count("Target.closeTarget")
    finally:
        etat.arreter()
