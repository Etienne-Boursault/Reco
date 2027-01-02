"""Le vrai Tesseract sur des bandes fabriquées : `tools/lire_bandeaux.py` lit les cadres, puis `bandeaux.py` juge.

Tous les autres tests de l'étape jouent une doublure de Tesseract. Celui-ci écrit une bande dessinée en PPM par
`_ecrire_image` (la fonction de production), appelle `_tesseract` puis `bandeaux.analyser(..., par_cadres=True)`, et
compare au texte dessiné, écrit en dur. Décision du 1/12/2026 : aucune image réelle de l'émission dans le dépôt, les
bandes sont celles de `tests/fixtures/bandeaux/` (ou dessinées ici par le même script).

Tolérance : une version de Tesseract à l'autre, une lettre peut changer, et les espaces, la casse, les accents et la
ponctuation varient. Chaque ligne est donc comparée par son squelette (lettres et chiffres, sans accent, en
majuscules) avec un rapport de ressemblance d'au moins 85 %, et non à l'égalité. Ce que le test garde strict : le
bandeau est reconnu (ou écarté) comme prévu, le « - » ou le « & » du titre survit au nettoyage, et l'accès d'une
image sans cadre violet est vide. Un rapport plus bas, une lecture vide ou une bande mal découpée font échouer.

Le repli `--psm 13` n'est pas promis ici : un espion le vérifie dans `test_lire_bandeaux_externe.py`.

Sans Tesseract, le test saute, avec sa raison. Avec `RECO_EXIGE_TESSERACT` posée (le job de CI qui installe
Tesseract, et lui seul), un Tesseract absent, ou sans le français ou l'anglais, fait échouer : un saut silencieux ne
doit pas passer pour un test vert.
"""
from __future__ import annotations

import difflib
import importlib.util
import os
import shutil
import subprocess
import unicodedata
from pathlib import Path

import pytest
from PIL import Image

import bandeaux
import lire_bandeaux as lb

FIXTURES = Path(__file__).parent / "fixtures" / "bandeaux"
RESSEMBLANCE_MIN = 0.85
LIENS_TITRE = {"&": "&", "-": "-–"}  # le lien dessiné -> les signes qui le gardent vivant dans le titre nettoyé
GRIS = bytes([7]) * (lb.LARGEUR * lb.HAUTEUR * 3)  # ffmpeg le donne sous la couleur, la lecture n'y touche plus


def _fabrique():
    spec = importlib.util.spec_from_file_location("fabriquer_bandes_cadres", FIXTURES / "fabriquer_bandes_cadres.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _tesseract_disponible() -> str | None:
    """Pourquoi on ne peut pas lire avec le vrai Tesseract, ou `None` s'il est prêt (fra et eng installés)."""
    if not shutil.which("tesseract"):
        return "Tesseract absent du PATH"
    langues = subprocess.run(["tesseract", "--list-langs"], capture_output=True, text=True, timeout=30,
                             check=False).stdout.split()
    manque = [langue for langue in ("fra", "eng") if langue not in langues]
    return f"langue(s) {', '.join(manque)} absente(s) de Tesseract" if manque else None


def _exiger_ou_sauter(raison: str | None) -> None:
    if raison is None:
        return
    if os.environ.get("RECO_EXIGE_TESSERACT"):
        pytest.fail(f"RECO_EXIGE_TESSERACT est posée et la lecture est impossible : {raison}")
    pytest.skip(f"{raison} : lecture réelle des bandeaux non jouée")


@pytest.fixture(scope="module")
def vrai_tesseract():
    _exiger_ou_sauter(_tesseract_disponible())


def _squelette(texte: str) -> str:
    sans_accent = unicodedata.normalize("NFD", texte.upper())
    return "".join(c for c in sans_accent if c.isalnum() and not unicodedata.combining(c))


def _meme_texte(lu: str, attendu: str) -> bool:
    return difflib.SequenceMatcher(None, _squelette(lu), _squelette(attendu)).ratio() >= RESSEMBLANCE_MIN


def _ppm(dossier: Path, bande: Image.Image) -> Path:
    lb._ecrire_image(dossier, 1, bande.convert("RGB").tobytes() + GRIS)
    return dossier / "1.ppm"


# (nom, titre dessiné, accès dessiné, lien du titre) : des bandeaux d'œuvre, tous reconnus.
BANDEAUX = [
    ("rouge-violet-court", "BIGFLO & OLI", "DISPONIBLE SUR ARTE", "&"),
    ("rouge-violet-tiret", "MOLIÈRE - SPECTACLE", "AU THÉÂTRE", "-"),
    ("rose-clair", "PIERRE HILLAIRET - JOUR DE PLUIE", "SPECTACLE DISPONIBLE SUR PARIS", "-"),
    ("rose-magenta", "PIERRE HILLAIRET - JOUR DE PLUIE", "SPECTACLE DISPONIBLE SUR PARIS", "-"),
]
# Des bandes plus difficiles, dessinées ici (nom, titre, accès, lien, options de `_bande`). Le vrai Tesseract lit si bien
# les bandes nettes ci-dessus que, sans agrandissement ou avec un seuil fixe au lieu d'Otsu, elles passaient encore
# (mutations jouées le 1/12/2026) : un très petit corps, un peu flou, rend l'agrandissement par 3 nécessaire ; un cadre
# rose pâle (G = 129, juste sous le seuil du masque) fait lire un cadre tout noir à un seuil de 128. Les retraits
# gauche et droit se voient par les « reflets » (test plus bas). Les retraits du haut et du bas et le minimum des
# canaux ne se voient pas par Tesseract sur une bande dessinée : ils sont gardés, au pixel près, par
# `test_cadres_bandeaux.py`.
ROSE_PALE = (255, 129, 150)
DIFFICILES = [
    ("petit-corps-court", "BIGFLO & OLI", "DISPONIBLE SUR ARTE", "&", {"tailles": (16, 12), "flou": 0.6}),
    ("petit-corps-long", "PIERRE HILLAIRET - JOUR DE PLUIE", "SPECTACLE DISPONIBLE SUR PARIS", "-",
     {"tailles": (16, 12), "flou": 0.6}),
    ("rose-pale-court", "BIGFLO & OLI", "DISPONIBLE SUR ARTE", "&", {"fond_titre": ROSE_PALE}),
    ("rose-pale-long", "PIERRE HILLAIRET - JOUR DE PLUIE", "SPECTACLE DISPONIBLE SUR PARIS", "-",
     {"fond_titre": ROSE_PALE}),
]
# (nom, titre dessiné, accès dessiné) : ce qui n'est pas un bandeau d'œuvre. Chaque lecture est vérifiée aussi,
# sans quoi une image lue vide passerait pour « écarté ».
ECARTES = [
    ("promo", "ANNONCEUR PARTENAIRE", "VALABLE DANS LA LIMITE DES CODES DISPONIBLES"),
    ("personne", "GASTON LEBLANCHET", "@GASTONLEBLANCHET"),
]


def _bande(nom: str) -> Image.Image:
    dessines = {n: (t, a) for n, t, a in ECARTES}
    if nom in dessines:
        return _fabrique()._bande(*dessines[nom])
    difficiles = {n: (t, a, options) for n, t, a, _lien, options in DIFFICILES}
    if nom in difficiles:
        titre, acces, options = difficiles[nom]
        return _fabrique()._bande(titre, acces, **options)
    return Image.open(FIXTURES / "bandes_cadres" / f"{nom}.png")


TOUS_LES_BANDEAUX = BANDEAUX + [d[:4] for d in DIFFICILES]


@pytest.mark.parametrize(("nom", "titre", "acces", "lien"), TOUS_LES_BANDEAUX, ids=[b[0] for b in TOUS_LES_BANDEAUX])
def test_un_bandeau_d_oeuvre_dessine_est_lu_par_les_deux_cadres_et_reconnu(vrai_tesseract, tmp_path, nom, titre,
                                                                         acces, lien):
    texte = lb._tesseract(_ppm(tmp_path, _bande(nom)))
    ligne_titre, ligne_acces = texte.split("\n")

    assert _meme_texte(ligne_titre, titre), f"titre lu : {ligne_titre!r}"
    assert _meme_texte(ligne_acces, acces), f"accès lu : {ligne_acces!r}"
    reconnu = bandeaux.analyser(texte, par_cadres=True)
    assert reconnu is not None, f"lecture : {texte!r}"
    assert _meme_texte(reconnu[0], titre)
    assert any(signe in reconnu[0] for signe in LIENS_TITRE[lien]), f"le « {lien} » est tombé : {reconnu[0]!r}"


@pytest.mark.parametrize(("nom", "titre", "acces"), ECARTES, ids=[e[0] for e in ECARTES])
def test_la_promo_et_la_personne_dessinees_sont_lues_mais_ne_sont_pas_des_bandeaux(vrai_tesseract, tmp_path, nom,
                                                                                   titre, acces):
    texte = lb._tesseract(_ppm(tmp_path, _bande(nom)))
    ligne_titre, ligne_acces = texte.split("\n")

    assert _meme_texte(ligne_titre, titre), f"titre lu : {ligne_titre!r}"
    assert _meme_texte(ligne_acces, acces), f"accès lu : {ligne_acces!r}"
    assert bandeaux.analyser(texte, par_cadres=True) is None


def test_les_reflets_des_bords_des_cadres_ne_sont_pas_lus(vrai_tesseract, tmp_path):
    """Des traits clairs près des bords des deux cadres, dans les pixels que les retraits ôtent : Tesseract les lit
    « | » si la zone lue les garde (mutation du retrait gauche ou droit, vue rouge le 1/12/2026)."""
    bande = _fabrique()._bande("BIGFLO & OLI", "DISPONIBLE SUR ARTE", reflets=True)
    texte = lb._tesseract(_ppm(tmp_path, bande))
    ligne_titre, ligne_acces = texte.split("\n")

    assert "|" not in texte, f"lecture : {texte!r}"
    assert _meme_texte(ligne_titre, "BIGFLO & OLI") and _meme_texte(ligne_acces, "DISPONIBLE SUR ARTE")


@pytest.mark.parametrize("nom", ["entree-acces-blanc", "acces-absent"])
def test_une_image_sans_cadre_violet_donne_un_titre_et_un_acces_vide_donc_pas_de_bandeau(vrai_tesseract, tmp_path,
                                                                                       nom):
    texte = lb._tesseract(_ppm(tmp_path, _bande(nom)))
    ligne_titre, ligne_acces = texte.split("\n")

    assert _meme_texte(ligne_titre, "BIGFLO & OLI" if nom == "entree-acces-blanc" else "NARDWUAR")
    assert ligne_acces == ""
    assert bandeaux.analyser(texte, par_cadres=True) is None


# Le garde lui-même joue partout, Tesseract ou non : sans lui, un test sauté en silence en CI serait vert.
def test_sans_tesseract_le_test_saute_avec_sa_raison(monkeypatch):
    monkeypatch.delenv("RECO_EXIGE_TESSERACT", raising=False)
    monkeypatch.setattr(shutil, "which", lambda _nom: None)

    with pytest.raises(pytest.skip.Exception, match="Tesseract absent du PATH"):
        _exiger_ou_sauter(_tesseract_disponible())


def test_sans_tesseract_et_avec_l_exigence_le_test_echoue(monkeypatch):
    monkeypatch.setenv("RECO_EXIGE_TESSERACT", "1")
    monkeypatch.setattr(shutil, "which", lambda _nom: None)

    with pytest.raises(pytest.fail.Exception, match="Tesseract absent du PATH"):
        _exiger_ou_sauter(_tesseract_disponible())


def test_une_langue_manquante_est_refusee_comme_un_tesseract_absent(monkeypatch):
    monkeypatch.setenv("RECO_EXIGE_TESSERACT", "1")
    monkeypatch.setattr(shutil, "which", lambda _nom: "/usr/bin/tesseract")
    liste = subprocess.CompletedProcess([], 0, stdout="List of available languages (2):\neng\nosd\n")
    monkeypatch.setattr(subprocess, "run", lambda *_a, **_k: liste)

    with pytest.raises(pytest.fail.Exception, match="fra"):
        _exiger_ou_sauter(_tesseract_disponible())


def test_avec_tesseract_pret_rien_ne_saute_ni_n_echoue(monkeypatch):
    monkeypatch.setenv("RECO_EXIGE_TESSERACT", "1")

    _exiger_ou_sauter(None)
