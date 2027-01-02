"""Le mot de passe, les sessions et le frein de l'écran « Publier » (PR-07b-2, tranche 2.1, 22/11 ;
décisions PR07b-D8, D9, D10).

- SCRYPT-1 : une ligne `scrypt:15:8:1:…` faite ici par `hashlib.scrypt` direct est acceptée par
  `verifier_mot_de_passe`, un autre mot refusé ; une variable absente ou mal formée lève une erreur
  qui la nomme, sans sa valeur.
- SESS-T : la table T-SESSION du plan (S1 à S6), bornes comprises, sur une horloge injectée (F15).
- S-5 (PR-07b-R2, 24/11, PR07bR-D11) : la ligne porte la génération du sel ; un autre sel la purge,
  l'ancienne forme aussi, sans 503 ; toute autre forme reste un 503.
- SESS-2 : deux objets `Sessions` sur le même fichier se voient.
- SESS-3 : un fichier illisible, de mauvaise forme ou non écrivable lève `SessionsIndisponibles`,
  jamais un ensemble vide (F4).
- CONN-2, sa part « frein » : `Frein` joué directement, horloge injectée.

`hashlib.scrypt` coûte 32 Mo et une fraction de seconde : seuls SCRYPT-1 l'appelle ici.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
from pathlib import Path

import pytest

import review_session as rs
from review_session import Frein, Sessions, SessionsIndisponibles, verifier_mot_de_passe

DEBUT = 1_800_000_000.0
HUIT_HEURES = 8 * 3600
CINQ_MINUTES = 5 * 60
QUINZE_MINUTES = 15 * 60
GENERATION = "9f9f5111f7b27a78"  # les 16 premiers signes du SHA-256 de `0123456789abcdef`, écrits en dur (F6)
AUTRE_GENERATION = "0000000000000000"


class Horloge:
    def __init__(self, t: float = DEBUT):
        self.t = t

    def __call__(self) -> float:
        return self.t


def _ligne(mot: str, sel: bytes = b"0123456789abcdef") -> str:
    empreinte = hashlib.scrypt(mot.encode(), salt=sel, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024, dklen=32)
    return f"scrypt:15:8:1:{base64.b64encode(sel).decode()}:{base64.b64encode(empreinte).decode()}"


# --- SCRYPT-1 ------------------------------------------------------------------------------------

def test_scrypt1_la_ligne_faite_par_hashlib_est_acceptee_un_autre_mot_refuse():
    environ = {rs.VAR_MOT_DE_PASSE: _ligne("cheval correct agrafe")}
    assert verifier_mot_de_passe("cheval correct agrafe", environ) is True
    assert verifier_mot_de_passe("cheval correct agrafee", environ) is False


SEL = base64.b64encode(b"0123456789abcdef").decode()
EMPREINTE = base64.b64encode(bytes(32)).decode()


@pytest.mark.parametrize("valeur", [
    None,
    "",
    f"scrypt$15$8$1${SEL}${EMPREINTE}",
    f"scrypt:14:8:1:{SEL}:{EMPREINTE}",
    f"pbkdf2:15:8:1:{SEL}:{EMPREINTE}",
    f"scrypt:15:8:1:{SEL}:{EMPREINTE}:",
    f"scrypt:15:8:1:{SEL}:pas*du*base64",
    f"scrypt:15:8:1:{base64.b64encode(b'court').decode()}:{EMPREINTE}",
    f"scrypt:15:8:1:{SEL}:{base64.b64encode(bytes(16)).decode()}",
])
def test_scrypt1_une_variable_absente_ou_mal_formee_est_nommee_sans_sa_valeur(valeur):
    environ = {} if valeur is None else {rs.VAR_MOT_DE_PASSE: valeur}
    with pytest.raises(rs.ConfigurationMotDePasse) as erreur:
        verifier_mot_de_passe("cheval correct agrafe", environ)
    assert rs.VAR_MOT_DE_PASSE in str(erreur.value)
    if valeur:
        assert SEL not in str(erreur.value) and valeur not in str(erreur.value)


# --- SESS-T : T-SESSION ----------------------------------------------------------------------------

@pytest.fixture
def chemin(tmp_path):
    return tmp_path / "publier" / "sessions.json"


def _lignes(chemin) -> dict:
    return json.loads(chemin.read_text(encoding="utf-8"))


def test_s1_sans_cookie_pas_de_session(chemin):
    assert Sessions(chemin, Horloge(), GENERATION).valide(None) is False


@pytest.mark.parametrize("jeton", ["", "a" * 42, "a" * 44, "a" * 42 + "+", "a" * 42 + "=", "é" * 43])
def test_s2_un_cookie_hors_de_sa_forme_n_ouvre_pas_le_fichier(chemin, jeton):
    chemin.parent.mkdir()
    chemin.write_text("pas du json", encoding="utf-8")  # lu, il lèverait SessionsIndisponibles
    assert Sessions(chemin, Horloge(), GENERATION).valide(jeton) is False


def test_s3_un_cookie_bien_forme_sans_ligne_pas_de_session(chemin):
    sessions = Sessions(chemin, Horloge(), GENERATION)
    sessions.ouvrir()
    assert sessions.valide("a" * 43) is False


def test_le_jeton_a_43_caracteres_base64url_et_le_fichier_ne_garde_que_son_sha256(chemin):
    jeton = Sessions(chemin, Horloge(), GENERATION).ouvrir()
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", jeton)
    texte = chemin.read_text(encoding="utf-8")
    assert jeton not in texte
    assert _lignes(chemin) == {hashlib.sha256(jeton.encode()).hexdigest():
                               {"naissance": DEBUT, "fin": DEBUT + HUIT_HEURES, "generation": GENERATION}}


def test_s4_s5_refusee_a_8_h_pile_acceptee_a_8_h_moins_1_s(chemin):
    horloge = Horloge()
    sessions = Sessions(chemin, horloge, GENERATION)
    jeton = sessions.ouvrir()
    horloge.t = DEBUT + HUIT_HEURES - 1
    assert sessions.valide(jeton) is True
    horloge.t = DEBUT + HUIT_HEURES
    assert sessions.valide(jeton) is False
    assert _lignes(chemin) == {}, "S4 : la ligne finie est purgée"


def test_s5_s6_naissance_a_plus_5_min_acceptee_a_plus_5_min_1_s_refusee_et_purgee(chemin):
    horloge = Horloge()
    sessions = Sessions(chemin, horloge, GENERATION)
    jeton = sessions.ouvrir()
    horloge.t = DEBUT - CINQ_MINUTES
    assert sessions.valide(jeton) is True
    horloge.t = DEBUT - CINQ_MINUTES - 1
    assert sessions.valide(jeton) is False
    assert _lignes(chemin) == {}, "S6 : la ligne née dans l'avenir est purgée"


def test_la_purge_a_chaque_lecture_garde_les_lignes_valides(chemin):
    horloge = Horloge()
    sessions = Sessions(chemin, horloge, GENERATION)
    ancienne = sessions.ouvrir()
    horloge.t = DEBUT + HUIT_HEURES - 10
    recente = sessions.ouvrir()
    horloge.t = DEBUT + HUIT_HEURES
    assert sessions.valide(recente) is True
    assert list(_lignes(chemin)) == [hashlib.sha256(recente.encode()).hexdigest()]
    assert sessions.valide(ancienne) is False


def test_fermer_efface_la_seule_ligne_de_la_session(chemin):
    sessions = Sessions(chemin, Horloge(), GENERATION)
    gardee, fermee = sessions.ouvrir(), sessions.ouvrir()
    sessions.fermer(fermee)
    assert sessions.valide(fermee) is False
    assert sessions.valide(gardee) is True
    sessions.fermer("hors de forme")  # rien à effacer, le fichier n'est pas lu
    sessions.fermer(fermee)  # déjà effacée
    assert list(_lignes(chemin)) == [hashlib.sha256(gardee.encode()).hexdigest()]


# --- S-5 : la génération du sel (PR07bR-D11) ---------------------------------------------------------

def test_s5_la_generation_est_le_debut_du_sha256_du_sel():
    assert rs.generation_courante({rs.VAR_MOT_DE_PASSE: f"scrypt:15:8:1:{SEL}:{EMPREINTE}"}) == GENERATION


def test_s5_sans_mot_de_passe_configure_aucune_generation():
    with pytest.raises(rs.ConfigurationMotDePasse):
        rs.generation_courante({})


def test_s5_la_generation_est_obligatoire():
    with pytest.raises(TypeError):
        Sessions(Path("inutile"), Horloge())


def test_s5_une_session_d_un_autre_sel_est_refusee_et_purgee(chemin):
    jeton = Sessions(chemin, Horloge(), GENERATION).ouvrir()
    assert Sessions(chemin, Horloge(), AUTRE_GENERATION).valide(jeton) is False
    assert _lignes(chemin) == {}


def test_s5_le_meme_sel_garde_sa_session_et_purge_la_seule_ligne_de_l_autre(chemin):
    chemin.parent.mkdir()
    jeton = "a" * 43
    cle = hashlib.sha256(jeton.encode()).hexdigest()
    ligne = {"naissance": DEBUT, "fin": DEBUT + HUIT_HEURES}
    chemin.write_text(json.dumps({cle: {**ligne, "generation": GENERATION},
                                  "0" * 64: {**ligne, "generation": AUTRE_GENERATION}}), encoding="utf-8")
    assert Sessions(chemin, Horloge(), GENERATION).valide(jeton) is True
    assert list(_lignes(chemin)) == [cle]


@pytest.mark.parametrize("generation", [GENERATION, None], ids=["sel-courant", "generation-none"])
def test_s5_l_ancienne_forme_est_purgee_sans_503(chemin, generation):
    chemin.parent.mkdir()
    jeton = "a" * 43
    cle = hashlib.sha256(jeton.encode()).hexdigest()
    chemin.write_text(json.dumps({cle: {"naissance": DEBUT, "fin": DEBUT + HUIT_HEURES}}), encoding="utf-8")
    assert Sessions(chemin, Horloge(), generation).valide(jeton) is False
    assert _lignes(chemin) == {}


# --- SESS-2 ----------------------------------------------------------------------------------------

def test_sess2_deux_objets_sur_le_meme_fichier_se_voient(chemin):
    jeton = Sessions(chemin, Horloge(), GENERATION).ouvrir()
    assert Sessions(chemin, Horloge(), GENERATION).valide(jeton) is True


# --- SESS-3 ----------------------------------------------------------------------------------------

@pytest.mark.parametrize("contenu", [
    "pas du json",
    "[]",
    '{"%s": {"naissance": 1}}' % ("0" * 64),
    '{"%s": {"naissance": 1, "fin": "2"}}' % ("0" * 64),
    '{"%s": {"naissance": true, "fin": 2}}' % ("0" * 64),
    '{"court": {"naissance": 1, "fin": 2}}',
    '{"%s": {"naissance": 1, "fin": 2, "generation": 7}}' % ("0" * 64),
    '{"%s": {"naissance": 1, "fin": 2, "generation": null}}' % ("0" * 64),
    '{"%s": {"naissance": 1, "fin": 2, "generation": "court"}}' % ("0" * 64),
    '{"%s": {"naissance": 1, "fin": 2, "generation": "9F9F5111F7B27A78"}}' % ("0" * 64),
    '{"%s": {"naissance": 1, "fin": 2, "generation": "9f9f5111f7b27a78", "autre": 1}}' % ("0" * 64),
    '{"%s": {"fin": 2, "generation": "9f9f5111f7b27a78"}}' % ("0" * 64),
    '{"%s": []}' % ("0" * 64),
])
def test_sess3_un_fichier_illisible_leve_une_erreur_nommee_jamais_un_vide(chemin, contenu):
    chemin.parent.mkdir()
    chemin.write_text(contenu, encoding="utf-8")
    with pytest.raises(SessionsIndisponibles, match=r"sessions\.json"):
        Sessions(chemin, Horloge(), GENERATION).valide("a" * 43)


def test_sess3_un_fichier_qui_ne_s_ouvre_pas_leve_une_erreur_nommee(chemin):
    chemin.mkdir(parents=True)  # un dossier à sa place : la lecture échoue
    with pytest.raises(SessionsIndisponibles, match=r"sessions\.json.*illisible"):
        Sessions(chemin, Horloge(), GENERATION).ouvrir()


def test_sess3_un_fichier_non_ecrivable_leve_une_erreur_et_ne_rend_aucun_jeton(chemin):
    chemin.with_suffix(".json.tmp").mkdir(parents=True)  # un dossier à la place du temporaire
    with pytest.raises(SessionsIndisponibles, match=r"sessions\.json.*non écrivable"):
        Sessions(chemin, Horloge(), GENERATION).ouvrir()


@pytest.mark.skipif(os.name == "nt", reason="NTFS n'a pas les droits POSIX ; vu sous Linux")
def test_le_fichier_des_sessions_est_en_0600(chemin):
    Sessions(chemin, Horloge(), GENERATION).ouvrir()
    assert chemin.stat().st_mode & 0o777 == 0o600


# --- CONN-2, la part du frein ----------------------------------------------------------------------

def test_conn2_le_5e_echec_ferme_l_adresse_15_min_et_elle_seule():
    horloge = Horloge()
    frein = Frein(horloge)
    for _ in range(4):
        assert frein.echec("A") is False
        assert frein.ferme_jusqu_a("A") is None
    assert frein.echec("A") is True, "le 5e échec ferme"
    assert frein.ferme_jusqu_a("A") == DEBUT + QUINZE_MINUTES
    assert frein.ferme_jusqu_a("B") is None, "une autre adresse reste ouverte"
    horloge.t = DEBUT + QUINZE_MINUTES - 1
    assert frein.ferme_jusqu_a("A") == DEBUT + QUINZE_MINUTES
    horloge.t = DEBUT + QUINZE_MINUTES
    assert frein.ferme_jusqu_a("A") is None, "15 min plus tard, elle rouvre"
    assert frein.echec("A") is False, "rouverte, elle repart de zéro"


def test_le_frein_ne_compte_que_les_echecs_des_15_dernieres_minutes():
    horloge = Horloge()
    frein = Frein(horloge)
    for _ in range(4):
        frein.echec("A")
    horloge.t = DEBUT + QUINZE_MINUTES
    assert frein.echec("A") is False, "les quatre premiers sont sortis de la fenêtre"
    horloge.t = DEBUT + QUINZE_MINUTES
    for _ in range(3):
        frein.echec("A")
    horloge.t = DEBUT + 2 * QUINZE_MINUTES - 1
    assert frein.echec("A") is True, "cinq échecs dans les 15 dernières minutes"


def test_le_frein_oublie_les_adresses_sans_echec_recent():
    horloge = Horloge()
    frein = Frein(horloge)
    frein.echec("A")
    horloge.t = DEBUT + QUINZE_MINUTES
    frein.echec("B")
    assert set(frein._echecs) == {"B"}


def test_le_frein_oublie_aussi_les_adresses_fermees_dont_la_fin_est_passee():
    horloge = Horloge()
    frein = Frein(horloge)
    for _ in range(5):
        frein.echec("A")  # T1-5 : A est fermée 15 min
    horloge.t = DEBUT + QUINZE_MINUTES
    frein.echec("B")
    assert set(frein._fermee) == set()
