"""Équivalence de `tools/cadres_bandeaux.py` (Pillow) avec la lecture par cadres de la mesure (numpy).

Pour chaque bande, le test compare les boîtes `(y0, y1, x0, x1)` des deux cadres et l'empreinte SHA-256 des octets
des images prêtes à lire (avec leur taille) à des attendus écrits en dur. Ces attendus ont été calculés une seule
fois par le code numpy de la mesure du 1/12/2026 (variante « V3p » : agrandissement 3, repli rose clair), un autre
code que celui testé : le dépôt ne dépend pas de numpy. Il n'y a pas d'attendu recalculé par le module.

Les bandes sont dessinées (`tests/fixtures/bandeaux/fabriquer_bandes_cadres.py`) : décision du 1/12/2026, aucune
image réelle de l'émission dans le dépôt. Si une bande est redessinée, ses attendus se recalculent par le code
numpy, jamais par le module.

Les vraies bandes restent hors du dépôt. Avec `RECO_BANDES_REELLES` (un dossier de PNG de 1024 x 116 et son
`attendus.json`, calculé par le code numpy, même forme que `ATTENDUS`), le dernier test les compare de même.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

import pytest
from PIL import Image

import cadres_bandeaux as cb

BANDES = Path(__file__).parent / "fixtures" / "bandeaux" / "bandes_cadres"
REELLES = os.environ.get("RECO_BANDES_REELLES")

# Calculés une fois par le code numpy de la mesure (pas par le module) : boîtes du titre et de l'accès, puis
# (largeur, hauteur, SHA-256 des octets) de l'image du titre et de celle de l'accès.
ATTENDUS = {
    "rouge-violet-court": {
        "boites": ((12, 52, 120, 269), (54, 84, 150, 340)),
        "images": ((450, 129, "f2e7fef444d264e6315e5581cd0f0df36418a1a12518442efdf0f792f6ed89e8"),
                   (579, 105, "8c086d6f8e3bc1d92c0d88cdd6eff7cd7fac65eca1f7a16516c2e5c79f645e72")),
    },
    "rouge-violet-tiret": {
        "boites": ((12, 52, 120, 365), (54, 84, 150, 266)),
        "images": ((738, 129, "a6016fa2a0ef889ace13f277acd16a868e0633a2f4e48be866800e02fc099cc1"),
                   (357, 105, "03afaffa88e8ee568e381e8274266c2d9eaca6bb997a0b8153c2323ac41fdb70")),
    },
    # Rose clair : le repli du titre, avec un écart toléré de 1 ligne.
    "rose-clair": {
        "boites": ((12, 52, 120, 479), (54, 84, 150, 437)),
        "images": ((1080, 129, "728b16c02e0c5fe774f908ee243479b2047bd7ad52e169a408825bd42753384c"),
                   (870, 105, "deb934dd0d427dc9faef29fdd6283d772e47557471a54b78ee2621ed8a08ed27")),
    },
    # Rose qui passe aussi le masque violet : l'accès se cherche dès la dernière ligne du titre (52, pas 54).
    "rose-magenta": {
        "boites": ((12, 52, 120, 479), (52, 84, 150, 437)),
        "images": ((1080, 129, "1acafba524b43e16a73feb2c247a3a6face90932505144fb74e1ceb0d6eda286"),
                   (870, 111, "1e6baba947e74fab3df0d5b9a4c6d16432a2bf2ba034429c5da70a52bd01659e")),
    },
    "acces-absent": {
        "boites": ((12, 52, 120, 257), None),
        "images": ((414, 129, "1e8cab2cefbcaf65b111abcb87f1c42d26547abb98ea13205ea5e3a729903fc9"), None),
    },
    # Image d'entrée : le titre est là, l'accès est encore un cadre blanc (même titre que « rouge-violet-court »).
    "entree-acces-blanc": {
        "boites": ((12, 52, 120, 269), None),
        "images": ((450, 129, "f2e7fef444d264e6315e5581cd0f0df36418a1a12518442efdf0f792f6ed89e8"), None),
    },
    "sans-cadre": {"boites": (None, None), "images": (None, None)},
}


def _liste(valeur):
    return None if valeur is None else list(valeur)


def _empreinte(image):
    return None if image is None else [image.width, image.height, hashlib.sha256(image.tobytes()).hexdigest()]


def _ecarts(dossier: Path, attendus: dict) -> list[str]:
    """Les écarts, un par bande et par grandeur, entre le module et les attendus ; vide si tout concorde."""
    ecarts = []
    for nom, attendu in attendus.items():
        bande = Image.open(dossier / f"{nom}.png").convert("RGB")
        octets = bande.tobytes()
        boites = [_liste(b) for b in cb.boites(octets, bande.width, bande.height)]
        images = [_empreinte(i) for i in cb.preparer(octets, bande.width, bande.height)]
        for grandeur, obtenu, voulu in (("boites", boites, attendu["boites"]), ("images", images, attendu["images"])):
            voulu = [_liste(v) for v in voulu]
            if obtenu != voulu:
                ecarts.append(f"{nom} {grandeur} : obtenu {obtenu}, attendu {voulu}")
    return ecarts


@pytest.mark.parametrize("nom", sorted(ATTENDUS))
def test_une_bande_fabriquee_rend_les_boites_et_les_images_de_la_reference(nom):
    assert _ecarts(BANDES, {nom: ATTENDUS[nom]}) == []


def test_chaque_bande_versee_a_ses_attendus_et_inversement():
    assert {p.stem for p in BANDES.glob("*.png")} == set(ATTENDUS)


def test_la_comparaison_voit_un_attendu_faux():
    # Rouge sur le défaut : sans lui, un `_ecarts` qui ne compare rien ferait passer toutes les bandes.
    faux = {"rose-clair": {**ATTENDUS["rose-clair"], "boites": ((12, 52, 120, 479), (55, 84, 150, 437))}}
    assert len(_ecarts(BANDES, faux)) == 1


@pytest.mark.skipif(not REELLES, reason="vraies bandes hors dépôt, jouées au rejeu (RECO_BANDES_REELLES absente)")
def test_les_vraies_bandes_rendent_les_attendus_de_la_reference():
    dossier = Path(REELLES)
    attendus = json.loads((dossier / "attendus.json").read_text(encoding="utf-8"))
    assert attendus, "attendus.json vide : rien n'est comparé"
    assert _ecarts(dossier, attendus) == []
