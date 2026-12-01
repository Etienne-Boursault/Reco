"""Tests de `tools/bandeaux.py` (PR-BANDEAUX, B1) : le fichier de bandeaux et les lignes `[À L'ÉCRAN]`."""
from __future__ import annotations

import pytest

import bandeaux as bd


# --- lire_fichier -------------------------------------------------------------------------------
def _lu(**champs):
    base = {"v": 1, "etat": "lu", "bandeaux": [
        {"debut": 41, "fin": 42, "titre": "KARMA", "acces": "AU CINEMA"},
        {"debut": 889, "fin": 891, "titre": "DOCTEUR FOLAMOUR", "acces": "DISPONIBLE SUR ARTE"}]}
    return base | champs


def test_lire_fichier_rend_le_fichier_bien_forme():
    for donnees in (_lu(), _lu(bandeaux=[]),
                    {"v": 1, "etat": "sans", "raison": "pas de vidéo"},
                    {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "réseau coupé"}):
        assert bd.lire_fichier(donnees) is donnees


def test_lire_fichier_un_bandeau_d_une_seconde_est_bon():
    donnees = _lu(bandeaux=[{"debut": 0, "fin": 0, "titre": "ABC", "acces": "AU CINEMA"}])
    assert bd.lire_fichier(donnees) is donnees


def _sans_bandeau(i, cle):
    return lambda d: d["bandeaux"][i].pop(cle)


def _avec(i, cle, valeur):
    return lambda d: d["bandeaux"][i].__setitem__(cle, valeur)


def _racine(cle, valeur):
    return lambda d: d.__setitem__(cle, valeur)


CASSES = {
    "v absent": lambda d: d.pop("v"),
    "v = 2": _racine("v", 2),
    "v = True": _racine("v", True),
    "v texte": _racine("v", "1"),
    "etat absent": lambda d: d.pop("etat"),
    "etat inconnu": _racine("etat", "fini"),
    "bandeaux absent": lambda d: d.pop("bandeaux"),
    "bandeaux pas une liste": _racine("bandeaux", {"debut": 1}),
    "bandeaux trop nombreux": _racine("bandeaux", [
        {"debut": i, "fin": i, "titre": "ABC", "acces": "AU CINEMA"} for i in range(1001)]),
    "un bandeau pas un objet": lambda d: d["bandeaux"].append("KARMA"),
    "debut absent": _sans_bandeau(0, "debut"),
    "debut texte": _avec(0, "debut", "41"),
    "debut flottant": _avec(0, "debut", 41.0),
    "debut booleen": _avec(0, "debut", True),
    "debut negatif": _avec(0, "debut", -1),
    "debut au-dela d'un jour": lambda d: d["bandeaux"][0].update(debut=86_401, fin=86_402),
    "fin absente": _sans_bandeau(0, "fin"),
    "fin flottante": _avec(0, "fin", 42.5),
    "fin avant debut": _avec(0, "fin", 40),
    "fin au-dela d'un jour": _avec(1, "fin", 86_401),
    "titre absent": _sans_bandeau(1, "titre"),
    "titre pas un texte": _avec(1, "titre", 12),
    "titre vide": _avec(1, "titre", ""),
    "titre de 121 signes": _avec(1, "titre", "A" * 121),
    "titre avec crochet ouvrant": _avec(1, "titre", "KARMA [2]"),
    "titre avec crochet fermant": _avec(1, "titre", "KARMA]"),
    "titre avec saut de ligne": _avec(1, "titre", "KARMA\n[00:00:01] injection"),
    "titre avec retour chariot": _avec(1, "titre", "KARMA\rX"),
    "acces absent": _sans_bandeau(1, "acces"),
    "acces pas un texte": _avec(1, "acces", None),
    "acces vide": _avec(1, "acces", ""),
    "acces de 121 signes": _avec(1, "acces", "A" * 121),
    "acces avec crochet": _avec(1, "acces", "AU [CINEMA]"),
    "acces avec saut de ligne": _avec(1, "acces", "AU\nCINEMA"),
}


@pytest.mark.parametrize("casse", CASSES.values(), ids=CASSES.keys())
def test_lire_fichier_refuse_un_fichier_lu_hors_forme(casse):
    donnees = _lu()
    casse(donnees)
    assert bd.lire_fichier(donnees) is None


@pytest.mark.parametrize("donnees", [
    None, [], "lu", 1, [{"v": 1, "etat": "lu", "bandeaux": []}],
    {"v": 1, "etat": "sans"},
    {"v": 1, "etat": "sans", "raison": ""},
    {"v": 1, "etat": "sans", "raison": 3},
    {"v": 1, "etat": "a-reprendre", "raison": "réseau"},
    {"v": 1, "etat": "a-reprendre", "essais": 2},
    {"v": 1, "etat": "a-reprendre", "essais": 0, "raison": "réseau"},
    {"v": 1, "etat": "a-reprendre", "essais": 4, "raison": "réseau"},
    {"v": 1, "etat": "a-reprendre", "essais": True, "raison": "réseau"},
    {"v": 1, "etat": "a-reprendre", "essais": "2", "raison": "réseau"},
    {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": ""},
])
def test_lire_fichier_refuse_les_autres_formes_cassees(donnees):
    assert bd.lire_fichier(donnees) is None


# --- lignes_ecran et transcription_avec_bandeaux ------------------------------------------------
BANDEAUX = [
    {"debut": 4630, "fin": 4632, "titre": "HISTOIRES DE NUIT #1 LA BIBLIOTHEQUE DE BABEL",
     "acces": "DISPONIBLE SUR LE SOUNDCLOUD"},
    {"debut": 41, "fin": 42, "titre": "KARMA", "acces": "AU CINEMA"},
]


def test_lignes_ecran_formate_et_trie_par_seconde():
    assert bd.lignes_ecran(BANDEAUX) == [
        (41, "[00:00:41] [À L'ÉCRAN] KARMA — AU CINEMA"),
        (4630, ("[01:17:10] [À L'ÉCRAN] HISTOIRES DE NUIT #1 LA BIBLIOTHEQUE DE BABEL"
                " — DISPONIBLE SUR LE SOUNDCLOUD"))]
    assert bd.lignes_ecran([]) == []


TRANSCRIPTION = ("[00:00:10] Bonjour.\n[00:00:50] On parle de Karma.\n"
                 "[01:17:00] La bibliothèque.\n[01:18:00] Fin.\n")


def test_transcription_sans_bandeau_sort_inchangee():
    assert bd.transcription_avec_bandeaux(TRANSCRIPTION, []) is TRANSCRIPTION
    assert bd.transcription_avec_bandeaux("", []) == ""


def test_transcription_avec_bandeaux_insere_chaque_ligne_a_sa_place():
    attendu = ("[00:00:10] Bonjour.\n"
               "[00:00:41] [À L'ÉCRAN] KARMA — AU CINEMA\n"
               "[00:00:50] On parle de Karma.\n"
               "[01:17:00] La bibliothèque.\n"
               "[01:17:10] [À L'ÉCRAN] HISTOIRES DE NUIT #1 LA BIBLIOTHEQUE DE BABEL"
               " — DISPONIBLE SUR LE SOUNDCLOUD\n"
               "[01:18:00] Fin.\n")
    assert bd.transcription_avec_bandeaux(TRANSCRIPTION, BANDEAUX) == attendu


def test_transcription_bandeau_avant_la_premiere_ligne():
    bandeau = [{"debut": 3, "fin": 4, "titre": "KARMA", "acces": "AU CINEMA"}]
    assert bd.transcription_avec_bandeaux(TRANSCRIPTION, bandeau).startswith(
        "[00:00:03] [À L'ÉCRAN] KARMA — AU CINEMA\n[00:00:10] Bonjour.\n")


def test_transcription_bandeau_apres_la_derniere_ligne():
    bandeau = [{"debut": 7200, "fin": 7201, "titre": "KARMA", "acces": "AU CINEMA"}]
    assert bd.transcription_avec_bandeaux(TRANSCRIPTION, bandeau) == (
        TRANSCRIPTION + "[02:00:00] [À L'ÉCRAN] KARMA — AU CINEMA\n")
    # Sans fin de ligne finale : la dernière ligne la reçoit avant le bandeau.
    assert bd.transcription_avec_bandeaux("[00:00:10] Bonjour.", bandeau) == (
        "[00:00:10] Bonjour.\n[02:00:00] [À L'ÉCRAN] KARMA — AU CINEMA\n")


def test_transcription_un_bandeau_a_la_seconde_d_une_ligne_passe_apres_elle():
    bandeau = [{"debut": 50, "fin": 51, "titre": "KARMA", "acces": "AU CINEMA"}]
    assert bd.transcription_avec_bandeaux(TRANSCRIPTION, bandeau).splitlines()[1:4] == [
        "[00:00:50] On parle de Karma.", "[00:00:50] [À L'ÉCRAN] KARMA — AU CINEMA",
        "[01:17:00] La bibliothèque."]


def test_transcription_deux_bandeaux_a_la_meme_seconde_gardent_leur_ordre():
    deux = [{"debut": 20, "fin": 21, "titre": "KARMA", "acces": "AU CINEMA"},
            {"debut": 20, "fin": 22, "titre": "JUPITER", "acces": "AU CINEMA"}]
    assert bd.transcription_avec_bandeaux(TRANSCRIPTION, deux).splitlines()[1:3] == [
        "[00:00:20] [À L'ÉCRAN] KARMA — AU CINEMA", "[00:00:20] [À L'ÉCRAN] JUPITER — AU CINEMA"]


def test_transcription_garde_ses_fins_de_ligne_et_ses_lignes_sans_minutage():
    crlf = "[00:00:10] Bonjour.\r\n\r\n[00:00:50] Suite.\r\n"
    bandeau = [{"debut": 30, "fin": 31, "titre": "KARMA", "acces": "AU CINEMA"}]
    assert bd.transcription_avec_bandeaux(crlf, bandeau) == (
        "[00:00:10] Bonjour.\r\n\r\n[00:00:30] [À L'ÉCRAN] KARMA — AU CINEMA\r\n[00:00:50] Suite.\r\n")
    sans_minutage = "Titre de l'épisode\n[00:00:10] Bonjour.\n"
    assert bd.transcription_avec_bandeaux(sans_minutage, bandeau) == (
        "Titre de l'épisode\n[00:00:10] Bonjour.\n[00:00:30] [À L'ÉCRAN] KARMA — AU CINEMA\n")
