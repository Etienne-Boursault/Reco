"""RS-1 et RS-2 de PR-SAUVEGARDE (tranche S7a ; plan du 25/11/2026, § 3 table R et § 5) : `restaurer-v2.sh verifier <copie>`, le contrôle d'une
copie extraite, avant toute restauration. Le banc est celui de `test_sauvegarde_instantane_script.py` (F2) : une vraie copie est d'abord
faite par le vrai `instantane-v2.sh`, puis `verifier` la juge avec le vrai `sha256sum` et le vrai `instantane.py`, et le faux `docker` rend la
ligne de `verif-copie` (`FAUX_VERIF`, `FAUX_VERIF_RC`). Chaque refus est attendu avec son code (1), sa cause nommée, et l'ordre des
commandes lu dans le journal commun : les contrôles bon marché jouent avant la vérification, qui lance un conteneur (F17).
Ces tests demandent Linux.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from test_atelier_commun import DELAI, HOTE
from test_sauvegarde_instantane_script import (
    EMPREINTE,
    NOUVELLE,
    NUMERO,
    VERIF_SAINE,
    VERSION,
    VERSION_ENV,
    Copie,
    ligne_verif,
    octets,
    verif,
)

RESTAURER = HOTE / "restaurer-v2.sh"
# `sha256sum` note aussi la langue : le contrôle de `verifier` joue sous `LC_ALL=C` (messages stables)
FAUX_SHA256 = """#!/bin/sh
printf 'sha256sum LC_ALL=%s %s\\n' "${LC_ALL:-}" "$*" >> "$FAUX_JOURNAL"
exec "$SHA256_VRAI" "$@"
"""
SHA = "sha256sum LC_ALL=C -c --strict --quiet MANIFESTE.sha256"
ENSEMBLE = f"instantane ensemble R/instantane/{NOUVELLE} --manifeste"
VERIF = f"timeout --kill-after=60s 900 docker compose run --rm -T --name reco-v2-etape-N -v R/instantane/{NOUVELLE}:/copie:ro verif-copie"
# Les lignes de `verif-copie` écrites par le vrai `principal` (T1-8), au numéro du banc : la saine (VERIF_SAINE), la gardée, l'abîmée (rendue
# avec le code 1) et la copie sans publication (numéro 0, empreinte nulle) ; `AUTRE_EMPREINTE` est celle de la gardée, différente de la saine
ABIMEE = verif(NUMERO, "abimee")
GARDEE = verif(NUMERO, "gardee")
SANS_PUBLICATION = ligne_verif("sans-publication")
AUTRE_EMPREINTE = json.loads(ligne_verif("gardee"))["empreinte"]


def preparer(tmp_path: Path, ligne: str | None = None) -> tuple[Copie, Path]:
    """Une vraie copie de nuit (sa vérification rend `ligne`), en place sous `instantane/`, et un journal vide."""
    exiger_linux("sh", "timeout", "cksum", "sed", "flock", "readlink", "rsync", "find", "awk", "basename", "sha256sum")
    banc = Copie(tmp_path)
    r = banc.lancer() if ligne is None else banc.lancer(FAUX_VERIF=ligne)
    assert r.returncode == 0, r.stderr
    (banc.d / "docker.log").unlink()
    (banc.d / "bin" / "sha256sum").write_text(FAUX_SHA256, encoding="utf-8", newline="\n")
    return banc, banc.racine / "instantane" / NOUVELLE


@pytest.fixture
def prete(tmp_path: Path) -> tuple[Copie, Path]:
    return preparer(tmp_path)


@pytest.fixture
def prete_sans_publication(tmp_path: Path) -> tuple[Copie, Path]:
    """La copie d'une nuit d'avant la première publication : `RESUME.json` porte le numéro 0 et l'empreinte nulle."""
    return preparer(tmp_path, SANS_PUBLICATION)


def jouer(banc: Copie, *args: str, sans: tuple[str, ...] = (), **plus: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in banc.env(**plus).items() if k not in sans}
    return subprocess.run(["sh", str(RESTAURER), *args], env=env, capture_output=True, text=True, timeout=DELAI, check=False)


def verifier(banc: Copie, copie: Path, **plus: str) -> subprocess.CompletedProcess[str]:
    return jouer(banc, "verifier", str(copie), **plus)


def releve(dossier: Path) -> list[tuple[str, int, int]]:
    return sorted((p.relative_to(dossier).as_posix(), p.stat().st_size, p.stat().st_mtime_ns) for p in dossier.rglob("*"))


def changer_un_octet(fichier: Path) -> None:
    octets_du_fichier = bytearray(fichier.read_bytes())
    octets_du_fichier[0] ^= 1
    fichier.write_bytes(octets_du_fichier)


def remanifester(copie: Path) -> None:
    """Un manifeste refait par le vrai `instantane.py` : la copie altérée est alors cohérente avec lui."""
    subprocess.run([sys.executable, str(HOTE / "instantane.py"), "manifeste", str(copie)], check=True, timeout=DELAI)


def refuse(banc: Copie, r: subprocess.CompletedProcess[str], *dit: str) -> None:
    assert r.returncode == 1, (r.stdout, r.stderr, banc.appels())
    assert all(d in r.stderr for d in dit), (dit, r.stderr)
    assert "copie vérifiée" not in r.stdout


# --- RS-1 : la copie saine ---------------------------------------------------------------------------------------------

def test_rs1_une_copie_saine_est_verifiee_dans_l_ordre_et_rien_n_est_ecrit(prete) -> None:
    banc, copie = prete
    avant, contenu = releve(banc.racine), octets(banc.racine)
    r = verifier(banc, copie)
    assert (r.returncode, r.stderr) == (0, ""), (r.stdout, banc.appels())
    assert r.stdout == (f"copie vérifiée : {copie}\nversion de la copie : {VERSION} ; version qui la vérifie : {VERSION}\n"
                        f"publication {NUMERO}, empreinte {EMPREINTE}\n")
    assert banc.appels() == [SHA, ENSEMBLE, VERIF]
    assert releve(banc.racine) == avant and octets(banc.racine) == contenu  # ni la copie ni les données en place n'ont bougé
    assert banc.alertes() == [] and banc.provisoires() == []


def test_rs1_la_version_affichee_est_celle_de_la_copie_pas_celle_qui_verifie(prete) -> None:
    banc, copie = prete
    r = verifier(banc, copie, RECO_V2_VERSION="v-autre")
    assert r.returncode == 0, r.stderr
    assert f"version de la copie : {VERSION} ; version qui la vérifie : v-autre\n" in r.stdout


def test_t1_7_sans_la_variable_la_version_qui_verifie_est_celle_de_env_pour_l_affichage_et_pour_l_image(prete) -> None:
    banc, copie = prete
    r = jouer(banc, "verifier", str(copie), sans=("RECO_V2_VERSION",))
    assert r.returncode == 0, r.stderr
    assert f"version de la copie : {VERSION} ; version qui la vérifie : {VERSION_ENV}\n" in r.stdout
    assert (banc.d / "docker.log.image").read_text(encoding="utf-8").strip() == VERSION_ENV


def test_t1_7_la_variable_de_l_environnement_l_emporte_sur_env_pour_l_image(prete) -> None:
    banc, copie = prete
    assert verifier(banc, copie, RECO_V2_VERSION="v-autre").returncode == 0
    assert (banc.d / "docker.log.image").read_text(encoding="utf-8").strip() == "v-autre"


def test_rs1_une_copie_qui_ne_porte_que_des_regles_gardees_est_acceptee(tmp_path: Path) -> None:
    banc, copie = preparer(tmp_path, GARDEE)  # sa copie de nuit a été faite sur la ligne gardée : son `RESUME.json` en porte l'empreinte
    r = verifier(banc, copie, FAUX_VERIF=GARDEE)
    assert r.returncode == 0, r.stderr


def test_rs1_une_empreinte_de_la_verification_autre_que_celle_du_resume_refuse(prete) -> None:
    banc, copie = prete
    r = verifier(banc, copie, FAUX_VERIF=VERIF_SAINE.replace(EMPREINTE, AUTRE_EMPREINTE))
    refuse(banc, r, AUTRE_EMPREINTE, EMPREINTE, "RESUME.json")
    assert banc.appels() == [SHA, ENSEMBLE, VERIF]


def test_rs1_un_resume_dont_l_empreinte_change_avec_un_manifeste_refait_refuse(prete) -> None:
    banc, copie = prete
    resume = copie / "RESUME.json"
    resume.write_text(resume.read_text(encoding="utf-8").replace(EMPREINTE, AUTRE_EMPREINTE), encoding="utf-8", newline="\n")
    remanifester(copie)
    r = verifier(banc, copie)
    refuse(banc, r, AUTRE_EMPREINTE, EMPREINTE)
    assert banc.appels() == [SHA, ENSEMBLE, VERIF]


def test_rs1_une_copie_sans_publication_numero_0_et_empreinte_nulle_des_deux_cotes_est_acceptee(prete_sans_publication) -> None:
    """T1-2 : la ligne et `RESUME.json` viennent du vrai `principal` ; avant la première publication, c'est la forme de chaque copie de nuit."""
    banc, copie = prete_sans_publication
    r = verifier(banc, copie, FAUX_VERIF=SANS_PUBLICATION)
    assert (r.returncode, r.stderr) == (0, ""), (r.stdout, banc.appels())
    assert r.stdout.endswith("publication 0, empreinte null\n")


def test_rs1_un_numero_de_publication_autre_que_celui_du_resume_refuse_meme_si_l_empreinte_colle(prete) -> None:
    banc, copie = prete
    r = verifier(banc, copie, FAUX_VERIF=verif(NUMERO + 1))
    refuse(banc, r, f"n° {NUMERO + 1}", f"n° {NUMERO}", "RESUME.json")


def test_rs1_deux_champs_absents_ne_sont_pas_egaux(prete) -> None:
    """Ni la ligne ni `RESUME.json` ne portent de numéro ni d'empreinte (le `sed` les lit vides des deux côtés) : refusée, jamais « égaux »."""
    banc, copie = prete
    resume = copie / "RESUME.json"
    resume.write_text(re.sub(r'^ *"(numero|empreinte)": [^\n]*\n', "", resume.read_text(encoding="utf-8"), flags=re.MULTILINE), encoding="utf-8", newline="\n")
    assert "empreinte" not in resume.read_text(encoding="utf-8") and "numero" not in resume.read_text(encoding="utf-8")
    remanifester(copie)
    r = verifier(banc, copie, FAUX_VERIF='{"v":1,"statut":"saine"}')
    refuse(banc, r, "RESUME.json")


def test_rs1_une_empreinte_nulle_du_cote_de_la_verification_seulement_refuse(prete) -> None:
    """T1-2 : la vérification ne voit aucune publication, `RESUME.json` en porte une ; les numéros sont égaux, l'empreinte seule est la cause."""
    banc, copie = prete
    r = verifier(banc, copie, FAUX_VERIF=json.dumps({**json.loads(SANS_PUBLICATION), "numero": NUMERO}, separators=(",", ":")))
    refuse(banc, r, "empreinte", "RESUME.json")


def test_rs1_une_empreinte_nulle_du_cote_du_resume_seulement_refuse(prete_sans_publication) -> None:
    """T1-2 : la vérification voit une publication, `RESUME.json` n'en porte aucune ; les numéros sont égaux (0), l'empreinte seule est la cause."""
    banc, copie = prete_sans_publication
    r = verifier(banc, copie, FAUX_VERIF=json.dumps({**json.loads(VERIF_SAINE), "numero": 0}, separators=(",", ":")))
    refuse(banc, r, "empreinte", "RESUME.json")


@pytest.mark.parametrize(("code", "ligne"), [(1, ABIMEE), (124, VERIF_SAINE), (2, VERIF_SAINE)], ids=["abimee", "coupee-par-la-borne", "usage"])
def test_rs1_une_verification_qui_ne_rend_pas_0_refuse_meme_si_l_empreinte_colle(prete, code: int, ligne: str) -> None:
    banc, copie = prete
    r = verifier(banc, copie, FAUX_VERIF=ligne, FAUX_VERIF_RC=str(code))
    refuse(banc, r, f"rend {code}")
    assert banc.appels()[:3] == [SHA, ENSEMBLE, VERIF]  # coupée par la borne (124), `lancer_etape` arrête encore le conteneur : une ligne `stop` de plus


# --- RS-2 : une copie altérée est refusée, et le fichier est nommé -----------------------------------------------------------

@pytest.mark.parametrize("nom", ["editorial/x.txt", "RESUME.json", "output/types_proposes.json"])
def test_rs2_un_octet_change_est_refuse_et_nomme_sans_lancer_la_verification(prete, nom: str) -> None:
    banc, copie = prete
    changer_un_octet(copie / nom)
    r = verifier(banc, copie)
    refuse(banc, r, f"{nom}: FAILED")
    assert banc.appels() == [SHA]


def test_rs2_un_fichier_en_moins_est_refuse_et_nomme(prete) -> None:
    banc, copie = prete
    (copie / "editorial/x.txt").unlink()
    r = verifier(banc, copie)
    refuse(banc, r, "editorial/x.txt")
    assert banc.appels() == [SHA]


def test_rs2_un_fichier_en_plus_est_refuse_et_nomme_avant_la_verification(prete) -> None:
    banc, copie = prete
    (copie / "editorial/en-plus.txt").write_text("glissé", encoding="utf-8", newline="\n")
    r = verifier(banc, copie)
    refuse(banc, r, "editorial/en-plus.txt", "absent du manifeste")
    assert banc.appels() == [SHA, ENSEMBLE]


def test_rs2_une_ligne_retiree_du_manifeste_est_nommee(prete) -> None:
    banc, copie = prete
    manifeste = copie / "MANIFESTE.sha256"
    lignes = manifeste.read_text(encoding="utf-8").splitlines(keepends=True)
    manifeste.write_text("".join(ligne for ligne in lignes if not ligne.endswith("  editorial/x.txt\n")), encoding="utf-8", newline="\n")
    r = verifier(banc, copie)
    refuse(banc, r, "editorial/x.txt", "absent du manifeste")
    assert banc.appels() == [SHA, ENSEMBLE]


def test_rs2_un_dossier_sans_manifeste_est_refuse_et_le_manifeste_est_nomme(tmp_path: Path, prete) -> None:
    banc, _ = prete
    vide = tmp_path / "vide"
    vide.mkdir()
    r = verifier(banc, vide)
    refuse(banc, r, "MANIFESTE.sha256")
    assert banc.appels() == [SHA]


# --- l'appel faux : rien n'est lancé ----------------------------------------------------------------------------------------

@pytest.mark.parametrize("arguments", [[], ["remettre"], ["verifier"], ["verifier", "{copie}", "autre"], ["verifier", "{copie}/absente"],
                                       ["verifier", "{copie}/MANIFESTE.sha256"], ["autre", "{copie}"], ["remettre", "{copie}", "autre"],
                                       ["remettre", "{copie}/absente"]],
                         ids=["sans-sous-commande", "remettre-sans-copie", "sans-copie", "un-argument-de-trop", "copie-absente", "pas-un-dossier",
                              "sous-commande-inconnue", "remettre-un-argument-de-trop", "remettre-copie-absente"])
def test_un_appel_faux_rend_2_sans_rien_lancer(prete, arguments: list[str]) -> None:
    banc, copie = prete
    r = jouer(banc, *(a.replace("{copie}", str(copie)) for a in arguments))
    assert (r.returncode, r.stdout) == (2, ""), (r.stderr, banc.appels())
    assert "restaurer :" in r.stderr
    assert banc.appels() == []


def test_sans_version_de_la_v2_l_appel_est_refuse_avant_tout_controle(prete) -> None:
    banc, copie = prete
    (banc.racine / ".env").unlink()  # T1-7 : ni l'environnement ni `.env`
    r = jouer(banc, "verifier", str(copie), sans=("RECO_V2_VERSION",))
    assert (r.returncode, r.stdout) == (2, ""), r.stderr
    assert "RECO_V2_VERSION" in r.stderr
    assert banc.appels() == []
