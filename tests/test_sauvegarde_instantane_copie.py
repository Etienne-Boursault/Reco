"""La copie de sauvegarde de la V2, `deploy/venus-v2/instantane.py`, seconde moitié : IP-1, IP-2, IP-4 à IP-7 (PR-SAUVEGARDE, S3b).

Suite de `test_sauvegarde_instantane.py` (IP-0 et IP-3, S3a), que les 500 lignes ont forcé à scinder. Le résumé
`RESUME.json` (E10), le manifeste `MANIFESTE.sha256` et le contrôle d'ensemble (E7, E11), le nom `AAAAMMJJ-HHMM`
(E12), la rotation (E13) et le ménage des restes (E0) : une sous-commande chacun, que le script `sh` de l'hôte appelle.
L'heure est `RECO_HORAIRE_MAINTENANT` (F15) et les attendus sont écrits en dur (F6). Le vrai `sha256sum -c --strict`,
un lien symbolique, un nom à saut de ligne ou à barre oblique inverse demandent Linux (sautés sous Windows).
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

RACINE = Path(__file__).resolve().parents[1]
CHEMIN = RACINE / "deploy" / "venus-v2" / "instantane.py"
_spec = importlib.util.spec_from_file_location("instantane_v2", CHEMIN)
instantane = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(instantane)

# Tranche S3b : le résumé, le manifeste, le contrôle d'ensemble, les noms, la rotation et le ménage (IP-1, IP-2, IP-4 à IP-7).

LE = "2026-11-24T03:00:00+00:00"
SANS_LIEN = pytest.mark.skipif(sys.platform == "win32", reason="lien symbolique, saut de ligne ou barre oblique inverse dans un nom : Linux")


@pytest.fixture(autouse=True)
def _heure(monkeypatch) -> None:
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", LE)


def poser(racine: Path, fichiers: dict[str, bytes]) -> Path:
    for nom, octets in fichiers.items():
        f = racine / nom
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(octets)
    return racine


def lancer(capsys, *arguments: str) -> tuple[int, str, str]:
    code = instantane.main(list(arguments))
    sortie = capsys.readouterr()
    return code, sortie.out, sortie.err


@pytest.mark.parametrize("arguments", [["ensemble"], ["resume"], ["resume", "c", "v"], ["manifeste"], ["nom"], ["rotation"],
                                       ["rotation", "d"], ["menage"], ["derniere"]])  # chaque argument manque seul, à son tour
def test_chaque_argument_des_sous_commandes_de_s3b_est_exige(arguments: list[str]) -> None:
    with pytest.raises(SystemExit) as sortie:
        instantane.main(arguments)
    assert sortie.value.code == 2


# IP-1 : le manifeste.

TROIS = {"RESUME.json": b"abc", "editorial/a b.json": b"", "zz": b"abc"}
MANIFESTE_DES_TROIS = (
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  RESUME.json\n"
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  editorial/a b.json\n"
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  zz\n")


def test_ip1_manifeste_au_format_sha256sum_trie_en_lf_sans_lui_meme(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", TROIS)
    assert lancer(capsys, "manifeste", str(copie)) == (0, "", "")
    assert (copie / "MANIFESTE.sha256").read_bytes() == MANIFESTE_DES_TROIS.encode()  # RESUME.json y est, lui non
    assert lancer(capsys, "manifeste", str(copie)) == (0, "", "")  # relancé : il ne se compte pas
    assert (copie / "MANIFESTE.sha256").read_bytes() == MANIFESTE_DES_TROIS.encode()


@pytest.mark.skipif(shutil.which("sha256sum") is None, reason="le vrai sha256sum : Linux")
def test_ip1_le_vrai_sha256sum_accepte_le_manifeste_et_refuse_un_octet_change(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", TROIS)
    instantane.main(["manifeste", str(copie)])
    verifier = [shutil.which("sha256sum"), "-c", "--strict", "MANIFESTE.sha256"]
    assert subprocess.run(verifier, cwd=copie, capture_output=True, check=False, timeout=60).returncode == 0
    (copie / "zz").write_bytes(b"abd")
    assert subprocess.run(verifier, cwd=copie, capture_output=True, check=False, timeout=60).returncode == 1


def test_ip1_le_manifeste_n_est_pas_ecrit_sur_une_copie_dont_un_nom_est_refuse(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", {**TROIS, "data/x": b"1"})  # F17 : le contrôle des noms joue avant l'écriture
    code, _, erreur = lancer(capsys, "manifeste", str(copie))
    assert code == 1
    assert "data/x" in erreur
    assert not (copie / "MANIFESTE.sha256").exists()


# IP-2 : le contrôle d'ensemble.

@pytest.mark.parametrize("relatif, raison", [
    ("editorial/ok.json", None), ("output/data", "segment data"), ("data/x", "segment data"),
    ("a/data/b", "segment data"), ("database/x", None), ("x.tar.gz", "nom en .tar.gz"), ("x.tar.gz.bak", None),
    ("a\nb", "nom à échapper"), ("a\\b", "nom à échapper"), ("a\rb", None)])
def test_ip2_les_noms_refuses(relatif: str, raison) -> None:
    assert instantane.refus_de_nom(relatif) == raison


def test_ip2_une_copie_saine_dont_l_ensemble_egale_le_manifeste_passe(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", TROIS)
    assert lancer(capsys, "ensemble", str(copie)) == (0, "", "")  # sans manifeste : les noms seuls
    instantane.main(["manifeste", str(copie)])
    assert lancer(capsys, "ensemble", "--manifeste", str(copie)) == (0, "", "")


def test_ip2_un_fichier_ajoute_ou_retire_apres_le_manifeste_est_nomme(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", TROIS)
    instantane.main(["manifeste", str(copie)])
    (copie / "zz").unlink()
    poser(copie, {"editorial/ajoute.json": b"1"})
    code, _, erreur = lancer(capsys, "ensemble", "--manifeste", str(copie))
    assert code == 1
    assert "'editorial/ajoute.json' : absent du manifeste" in erreur
    assert "'zz' : dans le manifeste, absent de la copie" in erreur


def test_ip2_sans_manifeste_ou_avec_une_ligne_illisible_l_ensemble_est_refuse(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", TROIS)
    code, _, erreur = lancer(capsys, "ensemble", "--manifeste", str(copie))
    assert code == 1
    assert "MANIFESTE.sha256 absent" in erreur
    poser(copie, {"MANIFESTE.sha256": b"pas une ligne de sha256sum\n"})
    code, _, erreur = lancer(capsys, "ensemble", "--manifeste", str(copie))
    assert code == 1
    assert "ligne illisible" in erreur


def test_ip2_une_copie_absente_est_refusee_et_non_prise_pour_une_copie_vide(tmp_path, capsys) -> None:
    for commande in (["ensemble"], ["ensemble", "--manifeste"], ["manifeste"]):
        code, _, erreur = lancer(capsys, *commande, str(tmp_path / "absente"))
        assert code == 1
        assert "absente" in erreur


def test_ip2_un_nom_refuse_est_nomme_meme_sans_manifeste(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", {**TROIS, "output/data/x.json": b"1", "sauvegarde.tar.gz": b"1"})
    code, _, erreur = lancer(capsys, "ensemble", str(copie))
    assert code == 1
    assert "'output/data' : segment data" in erreur
    assert "'output/data/x.json' : segment data" in erreur
    assert "'sauvegarde.tar.gz' : nom en .tar.gz" in erreur


@SANS_LIEN
def test_ip2_un_lien_symbolique_un_saut_de_ligne_et_une_barre_inverse_sont_nommes(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", TROIS)
    (copie / "lien").symlink_to("zz")
    (copie / "dossier-lien").symlink_to(tmp_path)  # un lien vers un dossier n'est pas suivi
    poser(copie, {"a\nb": b"1", "c\\d": b"1"})
    code, _, erreur = lancer(capsys, "ensemble", str(copie))
    assert code == 1
    assert "'lien' : lien symbolique" in erreur
    assert "'dossier-lien' : lien symbolique" in erreur
    assert "'a\\nb' : nom à échapper" in erreur
    assert "'c\\\\d' : nom à échapper" in erreur
    assert erreur.count("lien symbolique") == 2  # rien de ce que le lien désigne n'est parcouru


@SANS_LIEN
def test_ip2_un_fichier_special_est_refuse(tmp_path, capsys) -> None:
    copie = poser(tmp_path / "c", TROIS)
    os.mkfifo(copie / "tuyau")
    code, _, erreur = lancer(capsys, "ensemble", str(copie))
    assert code == 1
    assert "'tuyau' : ni fichier ni dossier" in erreur


# E10 : RESUME.json.

COMPTES = {"editorial": 2, "publication": 1, "vignettes": 3, "arbitrages": 1, "output/pipeline": 1,
           "output/types_proposes.json": 1, "donnees-outils": 1, "output/transcripts": 1, "output/rss": 1, "output/review-undo": 1,
           "output/dedup-backup": 1, "output/match_audit": 1, "output/enrich_audit": 1, "output/publication": 1,
           "output/graphies": 1, "output/liens": 2, "output/telemetry/reco_metrics.sqlite": 1}
GARDES = [{"regle": "gel-en-attente", "message": "une valeur gelée diffère", "table": "episodes"}]


def copie_des_chemins(racine: Path, comptes: dict[str, int] = COMPTES) -> Path:
    for chemin, n in comptes.items():
        if chemin.endswith((".json", ".sqlite")):
            poser(racine, {chemin: b"1"})
        else:
            poser(racine, {f"{chemin}/{i}.txt" if i % 2 == 0 else f"{chemin}/sous/{i}.txt": b"1" for i in range(n)})
    return racine


def verification(tmp_path: Path, **champs) -> Path:
    ligne = {"v": 1, "statut": "gardee", "numero": 7, "empreinte": "deadbeef", "gardes": GARDES, "refus": [], "notes": [],
             **champs}
    f = tmp_path / "verification.json"
    f.write_text(json.dumps(ligne) + "\n", encoding="utf-8")
    return f


def test_ip7_le_resume_note_les_comptes_par_chemin_les_absents_et_les_bloquants(tmp_path, capsys) -> None:
    copie = copie_des_chemins(tmp_path / "c")
    assert lancer(capsys, "resume", str(copie), str(verification(tmp_path)), "abc123") == (0, "", "")
    octets = (copie / "RESUME.json").read_bytes()
    assert octets.endswith(b"}\n")
    assert b"\r" not in octets
    assert json.loads(octets) == {
        "v": 1, "le": LE, "version": "abc123", "numero": 7, "empreinte": "deadbeef", "comptes": COMPTES,
        "absents": ["output/curation", "output/youtube", "output/reconciliation", "output/bandeaux", "output/rapprochement",
                    "output/voix"], "bloquants": GARDES}


def test_ip7_les_comptes_sans_le_facultatif_present_ni_la_telemetrie(tmp_path, capsys) -> None:
    comptes = {c: n for c, n in COMPTES.items() if c not in ("output/liens", "output/telemetry/reco_metrics.sqlite")}
    copie = copie_des_chemins(tmp_path / "c", comptes)
    verif = verification(tmp_path, statut="saine", gardes=[], numero=0, empreinte=None)
    assert instantane.main(["resume", str(copie), str(verif), "v"]) == 0
    resume = json.loads((copie / "RESUME.json").read_bytes())
    assert resume["comptes"] == comptes
    assert resume["absents"] == ["output/liens", "output/curation", "output/youtube", "output/reconciliation",
                                 "output/bandeaux", "output/rapprochement", "output/voix", "output/telemetry/reco_metrics.sqlite"]
    assert (resume["numero"], resume["empreinte"], resume["bloquants"]) == (0, None, [])


def test_ip7_le_registre_des_graphies_absent_est_note_et_ne_refuse_pas_le_resume(tmp_path, capsys) -> None:
    """RV1-1 : sur un hôte neuf, `output/graphies` n'existe pas encore ; la sauvegarde de la nuit ne doit pas échouer."""
    copie = copie_des_chemins(tmp_path / "c", {c: n for c, n in COMPTES.items() if c != "output/graphies"})
    assert lancer(capsys, "resume", str(copie), str(verification(tmp_path)), "abc123") == (0, "", "")
    resume = json.loads((copie / "RESUME.json").read_bytes())
    assert "output/graphies" in resume["absents"] and "output/graphies" not in resume["comptes"]


def test_ip7_un_chemin_copie_absent_refuse_le_resume_sans_rien_ecrire(tmp_path, capsys) -> None:
    copie = copie_des_chemins(tmp_path / "c")
    shutil.rmtree(copie / "vignettes")
    code, _, erreur = lancer(capsys, "resume", str(copie), str(verification(tmp_path)), "v")
    assert code == 1
    assert "vignettes" in erreur
    assert not (copie / "RESUME.json").exists()


@pytest.mark.parametrize("champs", [{"statut": "abimee"}, {"statut": "inconnu"}, {"numero": None}, {"numero": "7"}])
def test_ip7_une_verification_qui_n_est_ni_saine_ni_gardee_refuse_le_resume(tmp_path, capsys, champs) -> None:
    copie = copie_des_chemins(tmp_path / "c")
    code, _, erreur = lancer(capsys, "resume", str(copie), str(verification(tmp_path, **champs)), "v")
    assert code == 1
    assert "verification" in erreur
    assert not (copie / "RESUME.json").exists()


def test_ip7_une_verification_absente_ou_illisible_refuse_le_resume(tmp_path, capsys) -> None:
    copie = copie_des_chemins(tmp_path / "c")
    assert lancer(capsys, "resume", str(copie), str(tmp_path / "absente.json"), "v")[0] == 1
    illisible = poser(tmp_path, {"v.json": b"pas du json"}) / "v.json"
    assert lancer(capsys, "resume", str(copie), str(illisible), "v")[0] == 1
    liste = poser(tmp_path, {"l.json": b"[]"}) / "l.json"  # du JSON, mais pas une ligne de verifier-copie
    assert lancer(capsys, "resume", str(copie), str(liste), "v")[0] == 1
    assert not (copie / "RESUME.json").exists()


# Le nom de la copie (E12).

def test_ip4_le_nom_est_la_date_en_utc_et_refuse_un_nom_deja_pris(tmp_path, capsys, monkeypatch) -> None:
    assert lancer(capsys, "nom", str(tmp_path)) == (0, "20261124-0300\n", "")
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", "2026-11-24T04:07:59+01:00")
    assert lancer(capsys, "nom", str(tmp_path)) == (0, "20261124-0307\n", "")
    (tmp_path / "20261124-0307").mkdir()
    code, sortie, erreur = lancer(capsys, "nom", str(tmp_path))
    assert (code, sortie) == (1, "")
    assert "20261124-0307" in erreur


def test_ip4_une_heure_illisible_est_refusee(tmp_path, capsys, monkeypatch) -> None:
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", "demain")
    code, sortie, erreur = lancer(capsys, "nom", str(tmp_path))
    assert (code, sortie) == (1, "")
    assert "RECO_HORAIRE_MAINTENANT" in erreur


# IP-4 à IP-6 : la rotation (E13).

def copies(dossier: Path, numeros: dict[str, int]) -> Path:
    for nom, numero in numeros.items():
        poser(dossier / nom, {"RESUME.json": json.dumps({"numero": numero}).encode()})
    return dossier


def restes(dossier: Path) -> list[str]:
    return sorted(e.name for e in dossier.iterdir())


def test_ip4_la_nouvelle_et_la_precedente_restent_les_autres_sont_effacees(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261120-0300": 1, "20261121-0300": 2, "20261122-0300": 3, "20261124-0300": 4})
    code, sortie, _ = lancer(capsys, "rotation", str(d), "20261124-0300")
    assert (code, sortie) == (0, "efface\t20261120-0300\nefface\t20261121-0300\n")
    assert restes(d) == ["20261122-0300", "20261124-0300"]  # aucun `.a-effacer-*` ne reste


def test_ip4_les_noms_hors_forme_et_les_dossiers_a_point_restent_intacts(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261120-0300": 1, "20261122-0300": 3, "20261124-0300": 4})
    hors_forme = [".en-cours-1", ".garde", "notes", "20261122-03", "20261301-0000", "20261121-0300.bak", "x20261121-0300",
                  "2026112-0300"]  # strptime l'accepterait (le 2 novembre) : la forme est exigée avant
    for nom in hors_forme:
        (d / nom).mkdir()
    (d / "20261123-0300").write_bytes(b"un fichier n'est pas une copie")
    assert lancer(capsys, "rotation", str(d), "20261124-0300")[1] == "efface\t20261120-0300\n"
    assert restes(d) == sorted(["20261122-0300", "20261123-0300", "20261124-0300", *hors_forme])


@SANS_LIEN
def test_ip4_un_lien_nomme_comme_une_copie_n_est_ni_compte_ni_efface(tmp_path, capsys) -> None:
    ailleurs = poser(tmp_path / "ailleurs", {"x": b"1"})
    d = copies(tmp_path / "instantane", {"20261120-0300": 1, "20261122-0300": 3, "20261124-0300": 4})
    (d / "20261121-0300").symlink_to(ailleurs, target_is_directory=True)
    assert lancer(capsys, "rotation", str(d), "20261124-0300")[1] == "efface\t20261120-0300\n"
    assert restes(d) == ["20261121-0300", "20261122-0300", "20261124-0300"]
    assert (ailleurs / "x").read_bytes() == b"1"


def test_ip4_sans_autre_copie_ou_avec_une_seule_rien_n_est_efface(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261124-0300": 4})
    assert lancer(capsys, "rotation", str(d), "20261124-0300") == (0, "", "")
    copies(d, {"20261122-0300": 3})
    assert lancer(capsys, "rotation", str(d), "20261124-0300") == (0, "", "")
    assert restes(d) == ["20261122-0300", "20261124-0300"]


def test_ip4_la_nouvelle_copie_absente_est_refusee_sans_rien_effacer(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261120-0300": 1, "20261121-0300": 2, "20261122-0300": 3})
    code, sortie, erreur = lancer(capsys, "rotation", str(d), "20261124-0300")
    assert (code, sortie) == (1, "")
    assert "20261124-0300" in erreur
    assert len(restes(d)) == 3


def test_ip4_une_copie_effacee_est_d_abord_renommee(tmp_path, capsys, monkeypatch) -> None:
    d = copies(tmp_path, {"20261120-0300": 1, "20261121-0300": 2, "20261122-0300": 3, "20261124-0300": 4})

    def echoue(chemin, *args, **kwargs):
        raise OSError("disque en lecture seule")
    monkeypatch.setattr(instantane.shutil, "rmtree", echoue)  # IS-14 : le signal vient entre le renommage et l'effacement
    code, sortie, erreur = lancer(capsys, "rotation", str(d), "20261124-0300")
    assert code == 1
    assert "disque en lecture seule" in erreur
    assert restes(d) == [".a-effacer-20261120-0300", "20261121-0300", "20261122-0300", "20261124-0300"]


def test_ip5_une_copie_datee_du_futur_n_est_ni_comptee_ni_effacee_et_la_rotation_reprend_une_fois_renommee(
        tmp_path, capsys, monkeypatch) -> None:
    d = copies(tmp_path, {"20261121-0300": 2, "20261122-0300": 3, "20261230-0300": 99, "20261124-0300": 4})
    code, sortie, _ = lancer(capsys, "rotation", str(d), "20261124-0300")
    assert (code, sortie) == (0, "efface\t20261121-0300\nfutur\t20261230-0300\n")
    assert restes(d) == ["20261122-0300", "20261124-0300", "20261230-0300"]
    (d / "20261230-0300").rename(d / "futur-20261230-0300")  # le remède de l'alerte
    copies(d, {"20261125-0300": 5})
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", "2026-11-25T03:00:00+00:00")  # le lendemain
    assert lancer(capsys, "rotation", str(d), "20261125-0300")[1] == "efface\t20261122-0300\n"
    assert restes(d) == ["20261124-0300", "20261125-0300", "futur-20261230-0300"]


def test_ip5_une_copie_datee_de_10_min_exactement_est_comptee_une_de_11_min_est_du_futur(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261122-0300": 3, "20261123-0300": 3, "20261124-0310": 3, "20261124-0311": 6, "20261124-0300": 4})
    # maintenant : 03:00:00 ; la nouvelle copie est de 03:00
    code, sortie, _ = lancer(capsys, "rotation", str(d), "20261124-0300")
    assert (code, sortie) == (0, "efface\t20261122-0300\nefface\t20261123-0300\nfutur\t20261124-0311\n")
    assert restes(d) == ["20261124-0300", "20261124-0310", "20261124-0311"]


def test_t1_10_derniere_nomme_la_plus_recente_des_copies_comptees_par_la_rotation_sans_rien_effacer(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261122-0300": 3, "20261124-0300": 4, "20261124-0310": 5, "20261124-0311": 6, "20261230-0300": 99})
    # maintenant : 03:00:00 ; 03:10 est comptée (10 min exactement), 03:11 et décembre sont du futur, comme pour la rotation (IP-5)
    assert lancer(capsys, "derniere", str(d)) == (0, "20261124-0310\n", "")
    assert len(restes(d)) == 5


def test_t1_10_derniere_sans_copie_ou_sans_dossier_ne_dit_rien_et_rend_0(tmp_path, capsys) -> None:
    assert lancer(capsys, "derniere", str(tmp_path / "absent")) == (0, "", "")
    d = copies(tmp_path, {"20261230-0300": 1})
    (d / "x.txt").write_text("pas une copie", encoding="utf-8")
    assert lancer(capsys, "derniere", str(d)) == (0, "", "")  # la seule copie est du futur


def test_ip5_la_nouvelle_copie_n_est_jamais_dite_du_futur_meme_si_l_horloge_a_recule(tmp_path, capsys, monkeypatch) -> None:
    d = copies(tmp_path, {"20261122-0300": 3, "20261124-0300": 4})
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", "2026-11-24T02:00:00+00:00")  # une heure avant le nom de la nouvelle
    assert lancer(capsys, "rotation", str(d), "20261124-0300") == (0, "", "")
    assert restes(d) == ["20261122-0300", "20261124-0300"]


def test_ip6_un_numero_qui_recule_n_efface_rien(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261120-0300": 9, "20261121-0300": 8, "20261122-0300": 5, "20261124-0300": 4})
    code, sortie, _ = lancer(capsys, "rotation", str(d), "20261124-0300")
    assert (code, sortie) == (0, "garde\tle numero recule : 4 après 5\n")
    assert len(restes(d)) == 4


def test_ip6_un_numero_egal_ne_recule_pas(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261120-0300": 9, "20261122-0300": 4, "20261124-0300": 4})
    assert lancer(capsys, "rotation", str(d), "20261124-0300")[1] == "efface\t20261120-0300\n"


@pytest.mark.parametrize("abime", ["20261122-0300", "20261124-0300"])  # la précédente, puis la nouvelle
@pytest.mark.parametrize("contenu", [None, b"pas du json", b'{"numero": null}', b'{"numero": "5"}', b"[]"])
def test_ip6_un_numero_illisible_n_efface_rien(tmp_path, capsys, abime, contenu) -> None:
    d = copies(tmp_path, {"20261120-0300": 1, "20261122-0300": 3, "20261124-0300": 4})
    f = d / abime / "RESUME.json"
    f.unlink() if contenu is None else f.write_bytes(contenu)
    code, sortie, _ = lancer(capsys, "rotation", str(d), "20261124-0300")
    assert (code, sortie) == (0, f"garde\tle numero de {abime} est illisible\n")
    assert len(restes(d)) == 3


# IP-7 : le ménage (E0).

def test_ip7_le_menage_efface_les_restes_et_rien_d_autre(tmp_path, capsys) -> None:
    d = copies(tmp_path, {"20261122-0300": 3})
    poser(d, {".en-cours-123/editorial/x": b"1", ".a-effacer-20261120-0300/RESUME.json": b"{}", ".garde/x": b"1",
              ".autre": b"1", "en-cours-1/x": b"1", "a-effacer-1/x": b"1", ".en-cours": b"1", ".a-effacer-fichier": b"1"})
    code, sortie, _ = lancer(capsys, "menage", str(d))
    assert (code, sortie) == (0, "efface\t.a-effacer-20261120-0300\nefface\t.a-effacer-fichier\nefface\t.en-cours-123\n")
    assert restes(d) == [".autre", ".en-cours", ".garde", "20261122-0300", "a-effacer-1", "en-cours-1"]


def test_ip7_le_menage_d_un_dossier_absent_ne_fait_rien(tmp_path, capsys) -> None:
    assert lancer(capsys, "menage", str(tmp_path / "instantane")) == (0, "", "")
    assert not (tmp_path / "instantane").exists()


@SANS_LIEN
def test_ip7_le_menage_ne_suit_pas_un_lien_symbolique(tmp_path, capsys) -> None:
    ailleurs = poser(tmp_path / "ailleurs", {"x": b"1"})
    d = tmp_path / "instantane"
    d.mkdir()
    (d / ".en-cours-lien").symlink_to(ailleurs, target_is_directory=True)
    assert lancer(capsys, "menage", str(d)) == (0, "efface\t.en-cours-lien\n", "")
    assert restes(d) == []
    assert (ailleurs / "x").read_bytes() == b"1"
