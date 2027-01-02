"""CMN-12 : les alertes de `deploy/venus-v2/commun-v2.sh`, leur corps, leur fichier d'identifiants et leur levée (PR-ATELIER, revue 1 de la
partie C ; T1-1, T1-2, T1-9, T1-10 ; ATELIER-D14, D15 ; F2). Même banc que `test_atelier_commun.py` (faux `curl`, `docker`, `crontab`) ; les
trois scripts de l'hôte qui ne vérifient pas `RECO_V2_ENV_SALON` en tête (`outil-v2.sh`, `reconcilier-v2.sh`, `publieur-v2.sh`) sont joués
avec le banc du tour. Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import Tour, nouveau_tour
from test_atelier_commun import DELAI, HOTE, Banc, q

RECONCILIER = HOTE / "reconcilier-v2.sh"
OUTIL = HOTE / "outil-v2.sh"
PUBLIEUR = HOTE / "publieur-v2.sh"


@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed", "tr")
    b = Banc(tmp_path)
    b.base["RECO_V2_RACINE"] = str(tmp_path / "racine")
    return b


def corps_envoyes(b: Banc) -> list[str]:
    return [json.loads(m.group(1))["body"] for ligne in b.journal("curl") if (m := re.search(r"--data (\{.*\}) http", ligne))]


# --- T1-2 : un caractère de contrôle ne rend pas le corps invalide ----------------------------------------------------

def test_cmn12_une_tabulation_et_un_retour_chariot_partent_en_json_valide(banc: Banc) -> None:
    r = banc.jouer("alerter m \"$(printf 'ligne inattendue : 5\\t*/2\\r* * *')\"")
    assert r.returncode == 0
    brut = (banc.d / "curl.log").read_bytes().decode("utf-8")
    assert "\t" not in brut.split("--data ", 1)[1] and "\r" not in brut  # rien de brut dans le corps envoyé
    assert corps_envoyes(banc) == ["ligne inattendue : 5\t*/2\r* * *"]


def test_cmn12_les_accents_et_les_guillemets_passent_tels_quels_apres_decodage(banc: Banc) -> None:
    banc.jouer("alerter m 'la V1 « a » attend \"deux\" épisodes \\ fin'")
    assert corps_envoyes(banc) == ['la V1 « a » attend "deux" épisodes \\ fin']


def test_cmn12_un_python3_en_echec_n_envoie_rien_et_le_dit(banc: Banc) -> None:
    (banc.d / "bin/python3").write_text("#!/bin/sh\nexit 1\n", encoding="utf-8", newline="\n")
    r = banc.jouer("alerter m texte; echo rc=$?")
    assert r.stdout == "rc=1\n" and "corps JSON impossible à écrire (python3 en échec)" in r.stderr
    assert banc.journal("curl") == []


# --- T1-9 : lire_variable lit comme `docker compose` ---------------------------------------------------------------------

@pytest.mark.parametrize("ligne, valeur", [
    ('RECO_X="jeton"', "jeton"), ("RECO_X='jeton'", "jeton"), ("RECO_X=jeton\r", "jeton"), ('RECO_X="jeton"\r', "jeton"),
    ("RECO_X=jeton  ", "jeton"), ("RECO_X=  jeton", "jeton"), ('RECO_X="a b"', "a b"), ("RECO_X=a=b", "a=b"), ("RECO_X=", ""), ('RECO_X="mal', '"mal'),
], ids=["doubles", "simples", "cr", "doubles-cr", "espaces", "espaces-avant", "avec-espace", "egal-dedans", "vide", "guillemet-seul"])
def test_cmn12_lire_variable_retire_guillemets_retour_chariot_et_espaces(banc: Banc, ligne: str, valeur: str) -> None:
    (banc.d / "v.env").write_bytes(f"AUTRE=1\n{ligne}\n".encode())
    r = banc.jouer(f"lire_variable {q(str(banc.d / 'v.env'))} RECO_X")
    assert (r.returncode, r.stdout) == (0, f"{valeur}\n")


def test_cmn12_un_jeton_entre_guillemets_et_un_fichier_en_crlf_donnent_la_meme_requete_que_sans(banc: Banc) -> None:
    (banc.d / "salon.env").write_bytes(
        b'RECO_MATRIX_HOMESERVER="http://salon.test/"\r\nRECO_MATRIX_TOKEN="jeton-d-essai"\r\nRECO_MATRIX_ROOM=!salle:exemple.test\r\n')
    banc.jouer("alerter m texte")
    assert (banc.d / "curl.entree").read_text(encoding="utf-8") == 'header = "Authorization: Bearer jeton-d-essai"\n'
    assert re.search(r" http://salon\.test/_matrix/client/v3/rooms/%21salle%3Aexemple\.test/send/", banc.journal("curl")[0])


# --- T1-1 : la levée d'un motif par les fonctions qui mettent fin à son incident -------------------------------------

def test_cmn12_remettre_une_attente_avec_son_motif_leve_l_alerte(banc: Banc) -> None:
    r = banc.jouer(f"alerter m; attente_remettre {q(str(banc.d / 'a.json'))} cle m; alerter m")
    assert r.returncode == 0 and len(banc.journal("curl")) == 2


def test_cmn12_remettre_une_attente_sans_motif_ne_leve_rien(banc: Banc) -> None:
    banc.jouer(f"alerter m; attente_remettre {q(str(banc.d / 'a.json'))} cle; alerter m")
    assert len(banc.journal("curl")) == 1


@pytest.mark.parametrize("fonction, motif, code_docker", [("relecture_relancer", "relecture non relancée", "FAUX_compose_start"),
                                                         ("relecture_arreter", "relecture non arrêtée", "FAUX_compose_stop")])
def test_cmn12_un_arret_ou_une_relance_reussis_levent_leur_alerte_et_un_echec_non(banc: Banc, fonction: str, motif: str, code_docker: str) -> None:
    banc.jouer(f"alerter '{motif}'; {fonction}; alerter '{motif}'")
    assert len(banc.journal("curl")) == 2
    banc.jouer(f"{fonction}; alerter '{motif}'", **{code_docker: "1"})
    assert len(banc.journal("curl")) == 2  # le motif est déjà noté et l'échec de la fonction ne le lève pas : aucun troisième envoi


# --- T1-10 : sans RECO_V2_ENV_SALON, une alerte ne coupe pas le script ----------------------------------------------------

def test_cmn12_envoyer_salon_sans_variable_rend_1_et_le_dit_sans_arreter_le_script(banc: Banc) -> None:
    env = banc.env()
    del env["RECO_V2_ENV_SALON"]
    r = subprocess.run(["sh", "-c", f". {q(str(HOTE / 'commun-v2.sh'))}\nalerter m; echo suite=$?"], env=env, capture_output=True, text=True,
                       timeout=DELAI, check=False)
    assert r.stdout == "suite=1\n" and "RECO_V2_ENV_SALON" in r.stderr and banc.journal("curl") == []


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    t = nouveau_tour(tmp_path)
    del t.base["RECO_V2_ENV_SALON"]
    return t


def test_cmn12_outil_sans_variable_du_salon_rend_5_et_dit_la_relecture_non_relancee(tour: Tour) -> None:
    r = tour.lancer("extraire", script=OUTIL, FAUX_compose_start="1")
    assert r.returncode == 5
    assert "outil-v2 : relecture non relancée (code 1)" in r.stderr and "parameter not set" not in r.stderr


def test_cmn12_reconcilier_sans_variable_du_salon_rend_5_et_dit_la_relecture_non_relancee(tour: Tour) -> None:
    r = tour.lancer(script=RECONCILIER, FAUX_compose_start="1")
    assert r.returncode == 5
    assert "reconcilier-v2 : relecture non relancée (code 1)" in r.stderr and "parameter not set" not in r.stderr


def test_cmn12_la_verification_sans_variable_du_salon_rend_le_code_du_publieur(banc: Banc) -> None:
    env = banc.env(FAUX_compose_run="75")
    del env["RECO_V2_ENV_SALON"]
    for heure in ("12:00:00", "13:10:00"):
        env["RECO_HORAIRE_MAINTENANT"] = f"2026-11-25T{heure}+01:00"
        r = subprocess.run(["sh", str(PUBLIEUR), "verifier"], env=env, capture_output=True, text=True, timeout=DELAI, check=False)
        assert r.returncode == 75, r.stderr  # la deuxième passe dépasse une heure : l'alerte ne part pas, le code reste celui du publieur
    assert "RECO_V2_ENV_SALON" in r.stderr and banc.journal("curl") == []
