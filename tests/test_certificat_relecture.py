"""CERT-1 à CERT-4 : `deploy/venus/certificat-relecture.sh` (PR-07b-1, décision PR07b-D7, 22/11 ;
CERT-3 et CERT-4 : PR-ATELIER, tranche C4, décisions ATELIER-D19 et D24, 25/11).

L'autorité contrainte aux noms de venus, et le certificat de venus qu'elle signe, sont faits dans un
dossier jetable, avec des noms de documentation (`venus.example`, `192.0.2.10`). Le script tourne
sous le `bash` de Git Bash, trouvé par le chemin de `git` (jamais celui de WSL, que `bash` seul
trouverait sous Windows) ; absent, le test échoue au lieu de se sauter.
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import ssl
import subprocess
from pathlib import Path

import pytest
import yaml

SCRIPT = Path(__file__).resolve().parents[1] / "deploy" / "venus" / "certificat-relecture.sh"
NOMS = ["venus.example", "192.0.2.10"]
COMPOSE = SCRIPT.parents[1] / "venus-v2" / "compose.yml"


def _bash() -> str:
    git = shutil.which("git")
    assert git, "git introuvable : le bash de Git Bash se trouve par son chemin"
    if os.name != "nt":
        bash = shutil.which("bash")
        assert bash, "bash introuvable"
        return bash
    for dossier in Path(git).resolve().parents:
        candidat = dossier / "bin" / "bash.exe"
        if candidat.is_file():
            return str(candidat)
    pytest.fail(f"bash de Git Bash introuvable à côté de {git}")


BASH = _bash()


PHRASE = "phrase-d-essai-de-l-autorite"  # D19 : la phrase des tests, jamais celle d'une vraie autorité


def _lancer(dossier: Path, *args: str, phrase: bool = True) -> subprocess.CompletedProcess[str]:
    env = {**os.environ}
    env.pop("RECO_CERT_PHRASE_FICHIER", None)
    if phrase:  # D19 : sans cette variable, openssl demanderait la phrase à un terminal
        (dossier / "phrase.txt").write_text(PHRASE + "\n", newline="\n")
        env["RECO_CERT_PHRASE_FICHIER"] = (dossier / "phrase.txt").as_posix()
    return subprocess.run([BASH, SCRIPT.as_posix(), *args], cwd=dossier, capture_output=True,
                          encoding="utf-8", timeout=60, check=False, env=env)


def _openssl(dossier: Path, commande: str) -> subprocess.CompletedProcess[str]:
    # `MSYS_NO_PATHCONV` : Git Bash réécrirait `-subj "/CN=…"` en chemin Windows.
    return subprocess.run([BASH, "-c", f"openssl {commande}"], cwd=dossier, capture_output=True,
                          encoding="utf-8", timeout=60, check=False,
                          env={**os.environ, "MSYS_NO_PATHCONV": "1"})


def _texte(dossier: Path, fichier: str) -> str:
    sortie = _openssl(dossier, f"x509 -in {fichier} -noout -text")
    assert sortie.returncode == 0, sortie.stderr
    return re.sub(r"\s+", " ", sortie.stdout)


def _jours(chemin: Path) -> float:
    cert = ssl._ssl._test_decode_cert(str(chemin))  # privée mais stable ; lit le premier certificat
    debut = ssl.cert_time_to_seconds(cert["notBefore"])
    return (ssl.cert_time_to_seconds(cert["notAfter"]) - debut) / 86400


@pytest.fixture(scope="module")
def faits(tmp_path_factory):
    dossier = tmp_path_factory.mktemp("certificat")
    autorite = _lancer(dossier, "autorite", "autorite", *NOMS)
    assert autorite.returncode == 0, autorite.stderr
    certificat = _lancer(dossier, "certificat", "autorite", "sortie", *NOMS)
    assert certificat.returncode == 0, certificat.stderr
    return dossier, autorite


def test_cert1_l_autorite_porte_son_profil_et_sa_contrainte_de_noms(faits):
    dossier, autorite = faits
    texte = _texte(dossier, "autorite/autorite.pem")
    assert "X509v3 Basic Constraints: critical CA:TRUE, pathlen:0" in texte
    assert "X509v3 Key Usage: critical Certificate Sign, CRL Sign" in texte
    # T1-2 : sans cet usage, l'autorité volée signerait aussi du courrier et des certificats de client.
    assert "X509v3 Extended Key Usage: TLS Web Server Authentication" in texte
    contrainte = re.search(r"X509v3 Name Constraints: critical Permitted: (.*?) X509v3", texte)
    assert contrainte, texte
    assert set(contrainte.group(1).split()) == {
        "DNS:venus.example", "IP:192.0.2.10/255.255.255.255", "DNS:localhost",
        "IP:127.0.0.1/255.255.255.255"}
    assert "ASN1 OID: prime256v1" in texte and "ecdsa-with-SHA256" in texte
    assert round(_jours(dossier / "autorite" / "autorite.pem")) == 3650
    der = ssl.PEM_cert_to_DER_cert((dossier / "autorite" / "autorite.pem").read_text())
    empreinte = ":".join(re.findall("..", hashlib.sha256(der).hexdigest().upper()))
    assert empreinte in autorite.stdout


def test_cert1_le_certificat_porte_son_profil_et_est_verifie_par_l_autorite(faits):
    dossier, _ = faits
    texte = _texte(dossier, "sortie/relecture.pem")
    assert "X509v3 Basic Constraints: critical CA:FALSE" in texte
    assert "X509v3 Key Usage: critical Digital Signature" in texte
    assert "X509v3 Extended Key Usage: TLS Web Server Authentication" in texte
    noms = re.search(r"X509v3 Subject Alternative Name: (.*?) X509v3", texte)
    assert noms, texte
    assert set(noms.group(1).split(", ")) == {
        "DNS:venus.example", "IP Address:192.0.2.10", "DNS:localhost", "IP Address:127.0.0.1"}
    assert "ASN1 OID: prime256v1" in texte and "ecdsa-with-SHA256" in texte
    assert round(_jours(dossier / "sortie" / "relecture.pem")) == 825
    # La chaîne : venus, puis l'autorité, telle que `RECO_RELECTURE_CERTIFICAT` l'attend.
    chaine = (dossier / "sortie" / "relecture.pem").read_text()
    assert chaine.count("BEGIN CERTIFICATE") == 2
    assert chaine.endswith((dossier / "autorite" / "autorite.pem").read_text())
    assert (dossier / "sortie" / "autorite.pem").read_bytes() == (
        dossier / "autorite" / "autorite.pem").read_bytes()
    verifie = _openssl(dossier, "verify -x509_strict -CAfile autorite/autorite.pem "
                                "sortie/relecture.pem")
    assert verifie.returncode == 0, verifie.stdout + verifie.stderr
    contexte = ssl.create_default_context(cafile=str(dossier / "autorite" / "autorite.pem"))
    contexte.load_cert_chain(dossier / "sortie" / "relecture.pem",
                             dossier / "sortie" / "relecture-cle.pem")
    assert not (dossier / "sortie" / "autorite-cle.pem").exists()


@pytest.mark.skipif(os.name == "nt", reason="NTFS n'a pas les droits POSIX ; vu sous Linux")
def test_cert1_les_fichiers_sont_en_0600(faits):
    dossier, _ = faits
    for fichier in ["autorite/autorite.pem", "autorite/autorite-cle.pem", "sortie/relecture.pem",
                    "sortie/relecture-cle.pem", "sortie/autorite.pem"]:
        assert (dossier / fichier).stat().st_mode & 0o777 == 0o600, fichier


def test_cert1_la_cle_que_lit_le_compose_est_celle_que_le_script_ecrit(faits):
    # Revue 1, T1-4 : le compose et le déploiement de la V2 attendaient `relecture.cle`, le script écrit `relecture-cle.pem`.
    env = yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))["services"]["review"]["environment"]
    dossier, _ = faits
    assert Path(env["RECO_RELECTURE_CLE_TLS"]).parent == Path("/tls")
    for variable, attendu in [("RECO_RELECTURE_CERTIFICAT", "relecture.pem"), ("RECO_RELECTURE_CLE_TLS", "relecture-cle.pem"),
                              ("RECO_RELECTURE_AUTORITE", "autorite.pem")]:
        nom = Path(env[variable]).name
        assert nom == attendu and (dossier / "sortie" / nom).is_file(), variable


def test_cert1_un_second_autorite_n_ecrase_rien(faits):
    dossier, _ = faits
    avant = {f.name: f.read_bytes() for f in (dossier / "autorite").iterdir()}
    second = _lancer(dossier, "autorite", "autorite", "autre.example")
    assert second.returncode == 1
    assert "existe déjà" in second.stderr
    assert {f.name: f.read_bytes() for f in (dossier / "autorite").iterdir()} == avant


def test_cert2_un_nom_hors_de_l_autorite_est_refuse_sans_rien_laisser(faits):
    dossier, _ = faits
    refus = _lancer(dossier, "certificat", "autorite", "hors", "autre.example")
    assert refus.returncode == 1
    assert "contrainte de noms" in refus.stderr
    assert not (dossier / "hors").exists() or not any((dossier / "hors").iterdir())


def test_cert2_un_certificat_signe_hors_de_la_contrainte_est_refuse_par_openssl(faits):
    dossier, _ = faits
    (dossier / "main.cnf").write_text("subjectAltName=DNS:autre.example\n")
    # Un certificat fait à la main, signé par la clé de l'autorité, pour un nom hors d'elle.
    demande = _openssl(dossier, "req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc "
                                "-subj /CN=autre.example -keyout main-cle.pem -out main.csr")
    assert demande.returncode == 0, demande.stderr
    signe = _openssl(dossier, "x509 -req -in main.csr -CA autorite/autorite.pem "
                              "-CAkey autorite/autorite-cle.pem -passin file:phrase.txt "
                              "-CAcreateserial -CAserial main.srl "
                              "-days 1 -sha256 -extfile main.cnf -out main.pem")
    assert signe.returncode == 0, signe.stderr
    refus = _openssl(dossier, "verify -CAfile autorite/autorite.pem main.pem")
    assert refus.returncode != 0
    assert "subtree violation" in refus.stdout + refus.stderr


def test_cert1_un_nom_refuse_ne_laisse_pas_de_dossier(tmp_path):
    """T1-9 : les noms se valident avant `mkdir` ; un octet IPv4 au-delà de 255 est refusé."""
    for nom in ["999.1.1.1", "256.0.0.1", "nom invalide"]:
        refus = _lancer(tmp_path, "autorite", "dossier", "venus.example", nom)
        assert refus.returncode == 1, nom
        assert "nom refusé" in refus.stderr, nom
        assert not (tmp_path / "dossier").exists(), nom


def test_cert2_une_autorite_absente_est_dite_introuvable(tmp_path):
    """T2-3 (07b-1, tour 2) : sans `autorite.pem`, le refus le dit, et non « finit avant les 825 jours »."""
    (tmp_path / "vide").mkdir()

    refus = _lancer(tmp_path, "certificat", "vide", "sortie", "venus.example")

    assert refus.returncode == 1
    assert "autorité introuvable" in refus.stderr
    assert "825 jours" not in refus.stderr
    assert not (tmp_path / "sortie").exists()


def test_cert2_un_certificat_qui_finirait_apres_son_autorite_est_refuse(tmp_path):
    """T1-14 : l'autorité (ici 100 jours) doit valoir au moins les 825 jours du certificat."""
    (tmp_path / "ca.cnf").write_text(
        "[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=Courte\n[ca]\n"
        "basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n"
        "nameConstraints=critical,permitted;DNS:venus.example,permitted;DNS:localhost,"
        "permitted;IP:127.0.0.1/255.255.255.255\n")
    (tmp_path / "courte").mkdir()
    fait = _openssl(tmp_path, "req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc "
                              "-days 100 -config ca.cnf -extensions ca "
                              "-keyout courte/autorite-cle.pem -out courte/autorite.pem")
    assert fait.returncode == 0, fait.stderr

    refus = _lancer(tmp_path, "certificat", "courte", "sortie", "venus.example")

    assert refus.returncode == 1
    assert "825 jours" in refus.stderr
    assert not (tmp_path / "sortie").exists()


def _cle_chiffree(dossier: Path, fichier: str, phrase: str) -> bool:
    """Vrai si `openssl` lit la clé avec cette phrase."""
    return _openssl(dossier, f"pkey -in {fichier} -noout -passin pass:{phrase}").returncode == 0


def test_cert3_la_cle_de_l_autorite_est_chiffree_et_celle_de_venus_en_clair(faits):
    """D19 (S-11) : la clé de l'autorité ne sort pas du poste sans sa phrase ; celle de venus se lit sans."""
    dossier, autorite = faits
    assert (dossier / "autorite" / "autorite-cle.pem").read_text().startswith(
        "-----BEGIN ENCRYPTED PRIVATE KEY-----")
    assert (dossier / "sortie" / "relecture-cle.pem").read_text().startswith(
        "-----BEGIN PRIVATE KEY-----")
    assert _cle_chiffree(dossier, "autorite/autorite-cle.pem", PHRASE)
    assert not _cle_chiffree(dossier, "autorite/autorite-cle.pem", "mauvaise")
    assert _cle_chiffree(dossier, "sortie/relecture-cle.pem", "n-importe-laquelle")


def test_cert3_la_phrase_lue_dans_un_fichier_est_dite_reservee_aux_tests(faits):
    dossier, autorite = faits
    assert "phrase lue dans un fichier : réservé aux tests" in autorite.stderr
    avec = _lancer(dossier, "certificat", "autorite", "sortie2", *NOMS)
    assert avec.returncode == 0, avec.stderr
    assert "phrase lue dans un fichier : réservé aux tests" in avec.stderr
    # Jamais affichée : ni à la création de l'autorité, ni à la signature.
    assert PHRASE not in autorite.stdout + autorite.stderr + avec.stdout + avec.stderr


def test_cert3_sans_la_variable_aucun_avertissement_et_la_phrase_n_est_jamais_affichee(tmp_path):
    """Sans `RECO_CERT_PHRASE_FICHIER`, la phrase se demande à la personne : rien n'est dit d'un fichier."""
    (tmp_path / "vide").mkdir()
    sans = _lancer(tmp_path, "certificat", "vide", "sortie", "venus.example", phrase=False)
    assert sans.returncode == 1
    assert "réservé aux tests" not in sans.stderr


def test_cert3_un_fichier_de_phrase_illisible_est_refuse_sans_rien_ecrire(tmp_path):
    env = {**os.environ, "RECO_CERT_PHRASE_FICHIER": (tmp_path / "absent.txt").as_posix()}
    refus = subprocess.run([BASH, SCRIPT.as_posix(), "autorite", "autorite", "venus.example"],
                           cwd=tmp_path, capture_output=True, encoding="utf-8", timeout=60,
                           check=False, env=env)
    assert refus.returncode == 1
    assert "phrase illisible" in refus.stderr
    assert not (tmp_path / "autorite").exists()


def test_cert4_la_contrainte_de_noms_contient_chaque_hote_passe_dont_celui_de_l_ecran(tmp_path):
    """D17 et D24 : l'hôte de l'écran (`ecran.test`) entre dans l'autorité avec ceux de venus."""
    noms = ["venus.example", "ecran.test", "192.0.2.10"]
    fait = _lancer(tmp_path, "autorite", "autorite", *noms)
    assert fait.returncode == 0, fait.stderr
    texte = _texte(tmp_path, "autorite/autorite.pem")
    contrainte = re.search(r"X509v3 Name Constraints: critical Permitted: (.*?) X509v3", texte)
    assert contrainte, texte
    assert set(contrainte.group(1).split()) == {
        "DNS:venus.example", "DNS:ecran.test", "IP:192.0.2.10/255.255.255.255", "DNS:localhost",
        "IP:127.0.0.1/255.255.255.255"}
    # Le certificat de l'écran est signé par cette autorité, sans refus de contrainte.
    certificat = _lancer(tmp_path, "certificat", "autorite", "sortie", "ecran.test")
    assert certificat.returncode == 0, certificat.stderr
