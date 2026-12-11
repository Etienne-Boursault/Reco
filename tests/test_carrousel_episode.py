"""Tests pour `tools/carrousel_episode.py` — pages, images et légendes, sans rendu ni réseau."""
from __future__ import annotations

import json

import pytest
from PIL import Image

import carrousel_episode as ce

EP = {"numero": "S6 · E06", "titre": "Un titre", "invites": ["A", "B"], "lien": "https://unebonnere.co/x/",
      "recos": [{"type": "Film", "titre": "Court", "createur": "X", "citation": "« <b> »", "qui": "Navo",
                 "moment": "1:10"},
                {"type": "Série", "titre": "Un titre vraiment beaucoup trop long", "createur": "",
                 "citation": "c", "qui": "Kyan Khojandi", "moment": "2:00"}]}


def faux_telechargement(tailles):
    """Écrit une image de la taille voulue pour chaque adresse ; None pour les autres."""
    demandes = []

    def telecharger(url, chemin):
        demandes.append(url)
        if url not in tailles:
            return None
        chemin = chemin.with_suffix(".png")
        Image.new("RGB", tailles[url]).save(chemin)
        return chemin
    telecharger.demandes = demandes
    return telecharger


def test_pages_couverture_recos_fin_sans_image(tmp_path):
    pages = ce.pages(EP, tmp_path, tel=faux_telechargement({}))
    assert [p.name for p in pages] == ["01-couverture.html", "02-reco.html", "03-reco.html", "04-fin.html"]
    reco = pages[1].read_text(encoding="utf-8")
    assert "&lt;b&gt;" in reco and "Navo" in reco and "<img" not in reco
    assert "font-size: 116px" in pages[2].read_text(encoding="utf-8")
    assert "Images :" not in pages[3].read_text(encoding="utf-8")


def test_pages_telechargent_les_images_et_choisissent_la_mise_en_scene(tmp_path):
    ep = {**EP, "couverture": "https://yt/v.jpg",
          "recos": [{**EP["recos"][0], "image": "https://image.tmdb.org/t/p/w780/a.jpg"},
                    {**EP["recos"][1], "image": ["https://cdn-images.dzcdn.net/1.jpg", "https://absente/2.jpg"],
                     "mise": "double"}]}
    tel = faux_telechargement({"https://yt/v.jpg": (1280, 720), "https://image.tmdb.org/t/p/w780/a.jpg": (780, 1170),
                               "https://cdn-images.dzcdn.net/1.jpg": (1000, 1000)})
    pages = ce.pages(ep, tmp_path, tel=tel)
    textes = [p.read_text(encoding="utf-8") for p in pages]
    vignette = ce.nom_fichier("https://yt/v.jpg") + ".png"
    assert (tmp_path / "images" / vignette).exists() and vignette in textes[0]
    assert "height: 460px" in textes[1] and "blur(46px)" in textes[1]
    # « double » demandé, mais une seule image téléchargée : la page reprend la mise calculée.
    assert ce.nom_fichier("https://cdn-images.dzcdn.net/1.jpg") + ".png" in textes[2] and "width: 440px; height: 440px" in textes[2] and "width: 400px" not in textes[2]
    # Seules les images réellement téléchargées sont créditées.
    assert "Images : affiches TMDB, pochettes Deezer, sites des œuvres" in textes[3]
    assert len(tel.demandes) == 4


def test_telecharger_ecrit_l_image_et_rate_proprement(tmp_path):
    class Reponse:
        def __init__(self, ok):
            self.ok, self.content = ok, b"\x89PNG"
            self.headers = {"content-type": "image/png"}

        def raise_for_status(self):
            if not self.ok:
                raise OSError("404")

    class Session:
        def __init__(self, ok):
            self.ok = ok

        def get(self, url, **kw):
            return Reponse(self.ok)

    chemin = ce.telecharger("https://x/a.jpg?w=1", tmp_path / "01-0", session=Session(True))
    assert chemin == tmp_path / "01-0.png" and chemin.read_bytes() == b"\x89PNG"
    assert ce.telecharger("https://x/b.jpg", tmp_path / "02-0", session=Session(False)) is None


def test_textes_groupent_par_type_et_suivent_les_images(tmp_path):
    t = ce.textes(EP)
    assert t["instagram"].startswith("Les 2 recos d’Un Bon Moment S6·E06, avec A et B 🎙️\n\n🎬 Court\n📺 Un titre")
    assert "lien en bio" in t["instagram"] and "https://unebonnere.co/x/" in t["threads"]
    assert t["instagram"].endswith("Site de fan, non officiel.")
    assert len(t["alts"]) == len(ce.pages(EP, tmp_path, tel=faux_telechargement({}))) == 4
    # « Page », comme le compteur « 1 / 2 » de l'image : une page réunie porte deux recos.
    assert t["alts"][1] == "Page 1 sur 2. Film : Court — X. « « <b> » » Reco de Navo, à 1:10."
    assert t["alts"][2].startswith("Page 2 sur 2. Série : Un titre vraiment beaucoup trop long. «")


def test_nombre_annonce_est_celui_des_recos_et_non_des_pages(tmp_path):
    # Deux pages qui portent cinq recos (paires réunies) : couverture, fin et légendes
    # disent 5, le compteur de chaque page reste sur 2 (S6-E10 annonçait 18 pour 24).
    ep = {**EP, "nombreRecos": 5}
    faites = ce.pages(ep, tmp_path, tel=faux_telechargement({}))
    lire = [f.read_text(encoding="utf-8") for f in faites]
    assert ">5<span" in lire[0] and "Les 5 " in lire[-1]
    assert "1 / 2" in lire[1] and "2 / 2" in lire[2]
    t = ce.textes(ep)
    assert t["instagram"].startswith("Les 5 recos d’Un Bon Moment") and t["threads"].startswith("Les 5 recos")
    assert t["alts"][0].startswith("Couverture : les 5 recos")
    assert ce.textes(EP)["instagram"].startswith("Les 2 recos")


REUNI = {**EP, "recos": [{**EP["recos"][0], "image": ["https://a/1.jpg", "https://a/2.jpg"]}, EP["recos"][1]]}


def test_sans_nombre_annonce_les_pages_reunies_comptent_leurs_images(tmp_path, caplog):
    # Un brouillon relu avant l'ajout de `nombreRecos` : la page réunie (deux adresses)
    # compte pour deux recos, sans relancer la préparation qui écraserait la relecture.
    lire = [f.read_text(encoding="utf-8") for f in ce.pages(REUNI, tmp_path, tel=faux_telechargement({}))]
    assert ">3<span" in lire[0] and "Les 3 " in lire[-1] and "1 / 2" in lire[1]
    assert ce.textes(REUNI)["instagram"].startswith("Les 3 recos")
    assert "nombreRecos" not in caplog.text
    sans_reunion = [f.read_text(encoding="utf-8") for f in ce.pages(EP, tmp_path, tel=faux_telechargement({}))]
    assert ">2<span" in sans_reunion[0] and "Les 2 " in sans_reunion[-1]


def test_un_nombre_annonce_qui_ne_suit_plus_les_pages_est_signale(tmp_path, caplog):
    # Une page retirée à la relecture après la préparation : 3 annoncées, 2 comptées.
    ce.pages({**EP, "nombreRecos": 3}, tmp_path, tel=faux_telechargement({}))
    assert "nombreRecos (3)" in caplog.text and "2 recos" in caplog.text
    caplog.clear()
    ce.pages({**REUNI, "nombreRecos": 3}, tmp_path, tel=faux_telechargement({}))
    assert "nombreRecos" not in caplog.text


def test_main_ecrit_pages_legendes_et_textes_alternatifs(tmp_path, monkeypatch, capsys):
    (tmp_path / "episode.json").write_text(json.dumps(EP, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(ce, "rendre", lambda page: page.with_suffix(".png"))
    monkeypatch.setattr(ce, "telecharger", faux_telechargement({}))
    monkeypatch.setattr(ce, "LIMITE_THREADS", 10)
    assert ce.main(["carrousel", str(tmp_path)]) == 0
    assert (tmp_path / "legende-threads.txt").read_text(encoding="utf-8").startswith("Les 2 recos")
    assert len(json.loads((tmp_path / "alts.json").read_text(encoding="utf-8"))) == 4
    assert "ATTENTION" in capsys.readouterr().out
    assert ce.main(["carrousel"]) == 2


def test_rendre_demande_a_edge_une_capture_de_la_page(tmp_path, monkeypatch):
    appels = []
    monkeypatch.setattr(ce, "_capturer", lambda cmd, delai: appels.append(cmd))
    page = tmp_path / "02-reco.html"
    assert ce.rendre(page) == tmp_path / "02-reco.png"
    assert "--window-size=1080,1350" in appels[0] and f"--screenshot={tmp_path / '02-reco.png'}" in appels[0]


def _edge_en_panne(pannes: list, appels: list):
    """Edge sans interface qui subit les pannes données, une par essai, puis capture la page."""
    def capturer(cmd, delai):
        appels.append(cmd)
        if len(appels) <= len(pannes):
            raise pannes[len(appels) - 1](cmd)
    return capturer


def _cale(cmd):
    return ce.subprocess.TimeoutExpired(cmd, 60)


def _echoue(cmd):
    return ce.subprocess.CalledProcessError(1, cmd)


def test_rendre_reprend_une_page_quand_edge_cale_ou_echoue(tmp_path, monkeypatch):
    appels = []
    monkeypatch.setattr(ce, "_capturer", _edge_en_panne([_cale, _echoue], appels))
    page = tmp_path / "02-reco.html"
    assert ce.rendre(page) == tmp_path / "02-reco.png"
    profils = [a for cmd in appels for a in cmd if a.startswith("--user-data-dir=")]
    assert len(appels) == 3 and len(set(profils)) == 3


def test_rendre_s_arrete_apres_trois_essais_bloques(tmp_path, monkeypatch):
    monkeypatch.setattr(ce, "_capturer", _edge_en_panne([_cale] * 3, []))
    with pytest.raises(RuntimeError, match=r"02-reco\.html"):
        ce.rendre(tmp_path / "02-reco.html")


class _FauxEdge:
    """Processus Edge qui ne rend jamais la main tant qu'on ne l'a pas tué."""
    pid = 4242

    def __init__(self, cmd, **kw):
        self.tue = False

    def wait(self, timeout=None):
        if not self.tue:
            raise ce.subprocess.TimeoutExpired("msedge", timeout)
        return 1

    def kill(self):
        self.tue = True


def test_capturer_arrete_tout_l_arbre_d_edge_quand_il_cale(monkeypatch):
    """Tuer le seul msedge.exe principal laisse ses processus fils tenir le profil et la mémoire."""
    arrets = []
    monkeypatch.setattr(ce.sys, "platform", "win32")
    monkeypatch.setattr(ce.subprocess, "Popen", _FauxEdge)
    monkeypatch.setattr(ce.subprocess, "run", lambda cmd, **kw: arrets.append(cmd))
    with pytest.raises(ce.subprocess.TimeoutExpired):
        ce._capturer(["msedge"], 0.01)
    assert arrets == [["taskkill", "/T", "/F", "/PID", "4242"]]


def test_capturer_signale_un_echec_d_edge(monkeypatch):
    class _EdgeEnErreur(_FauxEdge):
        def wait(self, timeout=None):
            return 3
    monkeypatch.setattr(ce.subprocess, "Popen", _EdgeEnErreur)
    with pytest.raises(ce.subprocess.CalledProcessError):
        ce._capturer(["msedge"], 1)


def test_main_sans_alerte_quand_la_legende_threads_tient(tmp_path, monkeypatch, capsys):
    (tmp_path / "episode.json").write_text(json.dumps(EP, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(ce, "rendre", lambda page: page.with_suffix(".png"))
    monkeypatch.setattr(ce, "telecharger", faux_telechargement({}))
    assert ce.main(["carrousel", str(tmp_path)]) == 0
    assert "ATTENTION" not in capsys.readouterr().out


def test_un_fichier_qui_n_est_pas_une_image_laisse_la_page_sans_image(tmp_path, caplog):
    """Un SVG, une page de consentement en HTML : Pillow ne sait pas les lire."""
    def telecharger(url, chemin):
        chemin = chemin.with_suffix(".html")
        chemin.write_text("<html>consentement</html>", encoding="utf-8")
        return chemin

    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://site/x.jpg"}]}
    pages = ce.pages(ep, tmp_path, tel=telecharger)
    assert "<img" not in pages[1].read_text(encoding="utf-8")
    assert "illisible" in caplog.text


def test_l_orientation_exif_compte_pour_la_mise_en_scene(tmp_path):
    """Une photo couchée dans le fichier mais affichée debout (Orientation=6) est une affiche."""
    def telecharger(url, chemin):
        chemin = chemin.with_suffix(".jpg")
        image = Image.new("RGB", (1200, 800))
        exif = image.getexif()
        exif[274] = 6
        image.save(chemin, exif=exif)
        return chemin

    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://site/x.jpg"}]}
    assert "height: 460px" in ce.pages(ep, tmp_path, tel=telecharger)[1].read_text(encoding="utf-8")


# ===== Deuxième tour de revue de la PR #204 ===================================
def test_couverture_sans_maxres_prend_la_vignette_hq(tmp_path):
    maxres = "https://i.ytimg.com/vi/x/maxresdefault.jpg"
    tel = faux_telechargement({"https://i.ytimg.com/vi/x/hqdefault.jpg": (480, 360)})
    pages = ce.pages({**EP, "couverture": maxres}, tmp_path, tel=tel)
    assert tel.demandes[:2] == [maxres, "https://i.ytimg.com/vi/x/hqdefault.jpg"]
    assert ce.nom_fichier("https://i.ytimg.com/vi/x/hqdefault.jpg") in pages[0].read_text(encoding="utf-8")
    assert "YouTube" in pages[-1].read_text(encoding="utf-8")


def test_seules_les_images_montrees_sont_creditees(tmp_path):
    tel = faux_telechargement({"https://image.tmdb.org/a.jpg": (780, 1170), "https://cdn-images.dzcdn.net/1.jpg":
                               (1000, 1000), "https://cdn-images.dzcdn.net/2.jpg": (1000, 1000),
                               "https://mzstatic.com/3.jpg": (1000, 1000)})
    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://image.tmdb.org/a.jpg", "mise": "sans"},
                          {**EP["recos"][1], "image": ["https://cdn-images.dzcdn.net/1.jpg",
                                                       "https://cdn-images.dzcdn.net/2.jpg",
                                                       "https://mzstatic.com/3.jpg"]}]}
    pages = ce.pages(ep, tmp_path, tel=tel)
    assert "<img" not in pages[1].read_text(encoding="utf-8")
    fin = pages[-1].read_text(encoding="utf-8")
    assert "Images : pochettes Deezer" in fin and "TMDB" not in fin and "Apple" not in fin


def test_une_mise_inconnue_est_signalee_et_remplacee(tmp_path, caplog):
    tel = faux_telechargement({"https://image.tmdb.org/a.jpg": (780, 1170)})
    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://image.tmdb.org/a.jpg", "mise": "afiche"}]}
    assert "height: 460px" in ce.pages(ep, tmp_path, tel=tel)[1].read_text(encoding="utf-8")
    assert "afiche" in caplog.text


def test_un_texte_trop_long_est_signale(tmp_path, caplog):
    ep = {**EP, "recos": [{**EP["recos"][0], "citation": "mot " * 400}]}
    ce.pages(ep, tmp_path, tel=faux_telechargement({}))
    assert "trop longue" in caplog.text


def test_un_exif_corrompu_laisse_la_page_sans_image(tmp_path, monkeypatch, caplog):
    import struct

    def corrompu(self):
        raise struct.error("unpack requires a buffer of 4 bytes")
    monkeypatch.setattr(Image.Image, "getexif", corrompu)
    tel = faux_telechargement({"https://site/x.jpg": (800, 1200)})
    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://site/x.jpg"}]}
    assert "<img" not in ce.pages(ep, tmp_path, tel=tel)[1].read_text(encoding="utf-8")
    assert "illisible" in caplog.text


def test_telecharger_wikimedia_avec_l_agent_de_l_outil(tmp_path):
    class Reponse:
        content, headers = b"x", {"content-type": "image/jpeg"}

        def raise_for_status(self):
            return None

    class Session:
        def get(self, url, **kw):
            self.agent = kw["headers"]["User-Agent"]
            return Reponse()

    session = Session()
    ce.telecharger("https://upload.wikimedia.org/a.jpg", tmp_path / "01-0", session=session)
    assert session.agent == ce.ci.OUTIL


# ===== Troisième tour de revue de la PR #204 ==================================
def test_un_null_dans_une_liste_d_images_est_ignore(tmp_path):
    tel = faux_telechargement({"https://cdn-images.dzcdn.net/1.jpg": (1000, 1000)})
    ep = {**EP, "recos": [{**EP["recos"][0], "image": ["https://cdn-images.dzcdn.net/1.jpg", None]}]}
    assert ce.nom_fichier("https://cdn-images.dzcdn.net/1.jpg") in ce.pages(ep, tmp_path, tel=tel)[1].read_text(encoding="utf-8")
    assert tel.demandes == ["https://cdn-images.dzcdn.net/1.jpg"]


def test_une_mise_forcee_incompatible_est_signalee(tmp_path, caplog):
    tel = faux_telechargement({"https://a/1.jpg": (1000, 1000), "https://a/2.jpg": (1000, 1000)})
    ep = {**EP, "recos": [{**EP["recos"][0], "image": ["https://a/1.jpg", "https://a/2.jpg"], "mise": "affiche"}]}
    assert "width: 400px" in ce.pages(ep, tmp_path, tel=tel)[1].read_text(encoding="utf-8")
    assert "affiche" in caplog.text and "ignorée" in caplog.text


def test_une_image_deja_telechargee_ne_l_est_pas_de_nouveau(tmp_path):
    tel = faux_telechargement({"https://image.tmdb.org/a.jpg": (780, 1170)})
    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://image.tmdb.org/a.jpg"}]}
    ce.pages(ep, tmp_path, tel=tel)
    ce.pages(ep, tmp_path, tel=tel)
    assert tel.demandes == ["https://image.tmdb.org/a.jpg"]


def test_la_vignette_de_substitution_de_youtube_fait_prendre_la_hq(tmp_path):
    maxres = "https://i.ytimg.com/vi/x/maxresdefault.jpg"
    tel = faux_telechargement({maxres: (120, 90), "https://i.ytimg.com/vi/x/hqdefault.jpg": (480, 360)})
    ce.pages({**EP, "couverture": maxres}, tmp_path, tel=tel)
    assert "https://i.ytimg.com/vi/x/hqdefault.jpg" in tel.demandes


def test_la_liste_des_mises_vit_avec_le_rendu():
    assert ce.cs.MISES == {"affiche", "carre", "rond", "double", "photo", "cadre", "tuile", "sans"}


# ===== Quatrième tour de revue de la PR #204 ==================================
def test_le_cache_ne_confond_jamais_deux_images_quand_les_pages_se_decalent(tmp_path):
    """Revue (élevé) : le fichier portait le numéro de page ; un décalage écrasait une image encore indexée."""
    tailles = {"https://a/A.jpg": (780, 1170), "https://a/B.jpg": (1000, 1000)}
    tel = faux_telechargement(tailles)
    un = {**EP, "recos": [{**EP["recos"][0], "image": "https://a/A.jpg"}]}
    ce.pages(un, tmp_path, tel=tel)
    deux = {**EP, "recos": [{**EP["recos"][0], "image": "https://a/B.jpg"},
                            {**EP["recos"][1], "image": "https://a/A.jpg"}]}
    pages = ce.pages(deux, tmp_path, tel=tel)
    assert "height: 460px" in pages[2].read_text(encoding="utf-8")  # A reste une affiche
    assert "width: 440px; height: 440px" in pages[1].read_text(encoding="utf-8")  # B, carrée


def test_les_pages_d_un_rendu_precedent_disparaissent(tmp_path):
    """Revue (moyen) : après une fusion de pages, l'ancienne fin et la reco en trop restaient."""
    ce.pages(EP, tmp_path, tel=faux_telechargement({}))
    ce.pages({**EP, "recos": EP["recos"][:1]}, tmp_path, tel=faux_telechargement({}))
    restes = sorted(p.name for p in tmp_path.glob("[0-9][0-9]-*.html"))
    assert restes == ["01-couverture.html", "02-reco.html", "03-fin.html"]


def test_une_image_illisible_en_cache_est_retelechargee(tmp_path):
    appels = []

    def tel(url, chemin):
        appels.append(url)
        chemin = chemin.with_suffix(".png")
        if len(appels) == 1:
            chemin.write_text("<html>erreur</html>", encoding="utf-8")
        else:
            Image.new("RGB", (780, 1170)).save(chemin)
        return chemin

    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://a/A.jpg"}]}
    ce.pages(ep, tmp_path, tel=tel)
    assert "height: 460px" in ce.pages(ep, tmp_path, tel=tel)[1].read_text(encoding="utf-8")
    assert len(appels) == 2


def test_une_image_en_octet_stream_prend_l_extension_de_son_format(tmp_path):
    import io
    tampon = io.BytesIO()
    Image.new("RGB", (10, 10)).save(tampon, format="PNG")

    class Reponse:
        content, headers = tampon.getvalue(), {"content-type": "binary/octet-stream"}

        def raise_for_status(self):
            return None

    class Session:
        def get(self, url, **kw):
            return Reponse()

    assert ce.telecharger("https://s3/x", tmp_path / "abc", session=Session()).suffix == ".png"


def test_une_vignette_de_moins_de_2000_octets_est_un_substitut(tmp_path):
    maxres = "https://i.ytimg.com/vi/x/maxresdefault.jpg"

    def tel(url, chemin):
        chemin = chemin.with_suffix(".png")
        Image.new("RGB", (1280, 720) if "hq" in url else (640, 360)).save(chemin)
        if "maxres" in url:
            chemin.write_bytes(chemin.read_bytes()[:1500])  # tronquée, comme le substitut de YouTube
        return chemin

    pages = ce.pages({**EP, "couverture": maxres}, tmp_path, tel=tel)
    assert "YouTube" in pages[-1].read_text(encoding="utf-8")


def test_un_fichier_inconnu_et_illisible_garde_son_extension(tmp_path):
    class Reponse:
        content, headers = b"pas une image", {"content-type": "binary/octet-stream"}

        def raise_for_status(self):
            return None

    class Session:
        def get(self, url, **kw):
            return Reponse()

    assert ce.telecharger("https://s3/x", tmp_path / "abc", session=Session()).suffix == ".bin"


# ===== Cinquième tour de revue de la PR #204 ==================================
def test_retelecharger_une_image_deja_renommee_ne_plante_pas(tmp_path):
    """Revue (moyen) : sous Windows, renommer vers un fichier existant levait FileExistsError."""
    import io
    tampon = io.BytesIO()
    Image.new("RGB", (10, 10)).save(tampon, format="PNG")

    class Reponse:
        content, headers = tampon.getvalue(), {"content-type": "binary/octet-stream"}

        def raise_for_status(self):
            return None

    class Session:
        def get(self, url, **kw):
            return Reponse()

    ce.telecharger("https://s3/x", tmp_path / "abc", session=Session())
    assert ce.telecharger("https://s3/x", tmp_path / "abc", session=Session()) == tmp_path / "abc.png"


def test_un_format_que_pillow_lit_mais_qu_edge_n_affiche_pas_est_ecarte(tmp_path, caplog):
    def tel(url, chemin):
        chemin = chemin.with_suffix(".tiff")
        Image.new("RGB", (780, 1170)).save(chemin, format="TIFF")
        return chemin

    ep = {**EP, "recos": [{**EP["recos"][0], "image": "https://site/x.tif"}]}
    assert "<img" not in ce.pages(ep, tmp_path, tel=tel)[1].read_text(encoding="utf-8")
    assert "TIFF" in caplog.text


def test_une_image_ou_une_mise_de_mauvais_type_est_signalee_sans_planter(tmp_path, caplog):
    ep = {**EP, "recos": [{**EP["recos"][0], "image": 1, "mise": ["double"]}]}
    assert "<img" not in ce.pages(ep, tmp_path, tel=faux_telechargement({}))[1].read_text(encoding="utf-8")
    assert "image" in caplog.text and "mise" in caplog.text
