"""IS-1, IS-2, la fin d'IS-3 et d'IS-9 de PR-SAUVEGARDE (tranche S5b ; plan du 25/11/2026, § 3 E9 à E12 et § 5) : la vérification de la
copie, le résumé, le manifeste, le nom et la mise en place, jouées sur `deploy/venus-v2/instantane-v2.sh` avec le banc de
`test_sauvegarde_instantane_script.py` (F2 : pas de copie du banc). La vérification est un faux `docker` qui rend la ligne JSON que
`verifier-copie.ts` écrirait (F1 : forme compacte de `JSON.stringify`) ; le vrai `sha256sum -c --strict` est joué. Chaque échec de la fin
laisse l'ancienne copie intacte en octets, aucune nouvelle copie ni provisoire, et alerte (F17 : chaque contrôle joue avant le `mv`).
Ces tests demandent Linux.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from atelier_tour_banc import verrou_tenu
from test_sauvegarde_instantane_script import (
    ANCIENNE,
    EMPREINTE,
    JOURNAL_FIN,
    JOURNAL_NOMINAL,
    NOUVELLE,
    NUMERO,
    VERIF_SAINE,
    VERSION,
    VERSION_ENV,
    Copie,
    echec_propre,
    ligne_verif,
    octets,
    verif,
)
from test_sauvegarde_instantane_script import (
    banc as banc_de_s5a,  # noqa: F401  (la fixture du premier fichier, reprise sous un autre nom)
)

CONTROLE = ["sha256sum", "-c", "--strict", "--quiet", "MANIFESTE.sha256"]
ABIMEE = ligne_verif("abimee")  # les lignes du vrai `principal` (T1-8) ; `verif` n'en change que le numéro, au-dessus de celui de ANCIENNE (3)
GARDES = json.loads(ligne_verif("gardee"))["gardes"]


@pytest.fixture
def banc(request: pytest.FixtureRequest) -> Copie:
    return request.getfixturevalue("banc_de_s5a")


def en_place(banc: Copie) -> Path:
    return banc.racine / "instantane" / NOUVELLE


def noms(banc: Copie) -> list[str]:
    return sorted(p.name for p in (banc.racine / "instantane").iterdir())


def echec_de_la_fin(banc: Copie, code: int, dans_l_alerte: str, **env: str) -> None:
    """Le script échoue en E9 à E12 : code 5, l'ancienne copie seule en place, la relecture relancée, aucune alerte de règle rouge."""
    avant = banc.ancienne()
    r = banc.lancer(**env)
    echec_propre(banc, r, code, "copie Reco en échec", dans_l_alerte, avant)
    assert noms(banc) == [ANCIENNE], r.stderr
    assert len(banc.docker("start")) == 1 and [a for a in banc.alertes() if "règle rouge" in a] == []


def test_is1_nominal_la_copie_est_en_place_avec_son_resume_et_un_manifeste_que_sha256sum_accepte(banc: Copie) -> None:
    r = banc.lancer()
    assert (r.returncode, r.stdout) == (0, ""), r.stderr
    assert banc.appels() == [*JOURNAL_NOMINAL, *JOURNAL_FIN]
    copie = en_place(banc)
    assert noms(banc) == [ANCIENNE, NOUVELLE] and banc.alertes() == []
    assert subprocess.run(CONTROLE, cwd=copie, check=False).returncode == 0
    resume = json.loads((copie / "RESUME.json").read_text(encoding="utf-8"))
    assert (resume["version"], resume["numero"], resume["empreinte"], resume["bloquants"]) == (VERSION, NUMERO, EMPREINTE, [])
    assert resume["le"].startswith("2026-11-25T11:00") and sorted(resume["absents"]) == ["output/bandeaux", "output/graphies", "output/reconciliation", "output/voix", "output/youtube"]  # RV1-1 : le registre absent est noté, la copie réussit
    assert not [p for p in copie.rglob("*") if "verification" in p.name]  # la ligne de la vérification est hors de la copie, et du manifeste


def test_is2_resume_altere_dans_la_copie_en_place_sha256sum_refuse(banc: Copie) -> None:
    assert banc.lancer().returncode == 0
    copie = en_place(banc)
    assert [ligne for ligne in (copie / "MANIFESTE.sha256").read_text(encoding="utf-8").splitlines() if ligne.endswith("  RESUME.json")] != []
    with (copie / "RESUME.json").open("a", encoding="utf-8") as f:
        f.write(" ")
    r = subprocess.run(CONTROLE, cwd=copie, capture_output=True, text=True, check=False, env={**os.environ, "LC_ALL": "C"})
    assert r.returncode == 1 and r.stdout == "RESUME.json: FAILED\n"


def test_is1_une_copie_gardee_est_mise_en_place_avec_l_alerte_regle_rouge_et_ses_bloquants_au_resume(banc: Copie) -> None:
    r = banc.lancer(FAUX_VERIF=GARDEE)  # SV-Q2 B
    assert r.returncode == 0, r.stderr
    assert noms(banc) == [ANCIENNE, NOUVELLE]
    assert [a for a in banc.alertes() if a.startswith("règle rouge dans la copie")] != [] and len(banc.alertes()) == 1
    assert json.loads((en_place(banc) / "RESUME.json").read_text(encoding="utf-8"))["bloquants"] == GARDES


@pytest.mark.parametrize("rc", [1, 2, 124])
def test_is3_une_verification_abimee_en_usage_faux_ou_coupee_refuse_la_copie(banc: Copie, rc: int) -> None:
    echec_de_la_fin(banc, 5, f"vérification de la copie en échec (code {rc})", FAUX_VERIF=ABIMEE, FAUX_VERIF_RC=str(rc))
    assert not any(a.startswith("instantane resume") for a in banc.appels())


def test_is3_une_copie_refusee_nomme_dans_l_alerte_la_regle_que_la_verification_refuse(banc: Copie) -> None:
    """T1-14 (F4) : la raison du refus est dans la ligne de la fixture du vrai `principal` ; le ménage l'efface, l'alerte la cite avant."""
    echec_de_la_fin(banc, 5, "règles refusées : vignettes-introuvables", FAUX_VERIF=ABIMEE, FAUX_VERIF_RC="1")


def test_is3_une_ligne_de_refus_illisible_est_citee_tronquee_a_300_signes(banc: Copie) -> None:
    ligne = "x" * 299 + "ABCDE"  # le 300e signe est le dernier cité
    avant = banc.ancienne()
    r = banc.lancer(FAUX_VERIF=ligne, FAUX_VERIF_RC="1")
    echec_propre(banc, r, 5, "copie Reco en échec", "ligne de vérification : " + "x" * 299 + "A (", avant)
    assert not [a for a in banc.alertes() if "AB" in a]


@pytest.mark.parametrize("ligne", ["", ABIMEE])
def test_is3_une_ligne_de_verification_vide_ou_abimee_sous_le_code_0_est_refusee_par_le_resume(banc: Copie, ligne: str) -> None:
    echec_de_la_fin(banc, 5, "résumé refusé", FAUX_VERIF=ligne)


@pytest.mark.parametrize(("env", "cause"), [
    ({"FAUX_INSTANTANE_ECHEC": "resume"}, "résumé refusé"),
    ({"FAUX_INSTANTANE_ECHEC": "manifeste"}, "manifeste refusé"),
    ({"FAUX_CORROMPRE": "editorial/x.txt"}, "sha256sum -c refuse la copie"),
    ({"FAUX_MANIFESTE_ECHEC": "1"}, "contrôle du manifeste refusé"),
    ({"FAUX_INSTANTANE_ECHEC": "nom"}, "nom de la copie refusé"),
    ({"FAUX_MV_ECHEC": "1"}, "mise en place de la copie impossible"),
])
def test_is3_chaque_controle_de_la_fin_qui_echoue_laisse_l_ancienne_copie_seule(banc: Copie, env: dict[str, str], cause: str) -> None:
    echec_de_la_fin(banc, 5, cause, **env)


def test_is3_apres_la_relance_sha256sum_en_echec_nomme_le_fichier_abime(banc: Copie) -> None:
    banc.lancer(FAUX_CORROMPRE="editorial/x.txt")
    assert [a for a in banc.alertes() if "sha256sum -c refuse la copie : editorial/x.txt:" in a]  # la langue du message de `sha256sum` n'est pas fixée != []


def test_is9_deux_passages_dans_la_meme_minute_le_second_est_refuse_sans_dossier_imbrique(banc: Copie) -> None:
    assert banc.lancer().returncode == 0
    premiere = octets(en_place(banc))
    r = banc.lancer()
    assert r.returncode == 5, r.stderr
    assert octets(en_place(banc)) == premiere and noms(banc) == [ANCIENNE, NOUVELLE]  # rien d'imbriqué, rien de plus
    assert [a for a in banc.alertes() if f"{NOUVELLE} existe déjà" in a] != []


# --- S5c : E0 (la version), E13 (la rotation), E14 (la levée des motifs) : IS-10, IS-11 -----------------------------------------

def heure(n: int) -> str:
    """L'heure du passage n : une heure de plus par numéro, donc un autre nom de copie (20261125-1100, puis -1200, -1300…)."""
    return f"2026-11-25T{12 + n:02d}:00:00+01:00"


GARDEE = verif(NUMERO, "gardee")


def poser(banc: Copie, nom: str, numero: int) -> Path:
    copie = banc.racine / "instantane" / nom
    copie.mkdir()
    (copie / "RESUME.json").write_text(f'{{"numero": {numero}}}\n', encoding="utf-8", newline="\n")
    return copie


def passage(banc: Copie, n: int, ligne: str = VERIF_SAINE) -> None:
    r = banc.lancer(FAUX_VERIF=ligne, RECO_HORAIRE_MAINTENANT=heure(n))
    assert r.returncode == 0, r.stderr


def alertes_de(banc: Copie, debut: str) -> list[str]:
    return [a for a in banc.alertes() if a.startswith(debut)]


@pytest.mark.parametrize("variable", ["RECO_V2_RACINE", "RECO_V2_ENV_SALON", "RECO_V2_VERSION"])
@pytest.mark.parametrize("valeur", [None, ""])
def test_e0_sans_version_le_script_refuse_avant_toute_etape(banc: Copie, variable: str, valeur: str | None) -> None:
    # Les trois variables exigées, pas la seule version : le code 2 d'un salon absent n'était vu par aucun test (M2, S5c).
    if valeur is None:
        del banc.base[variable]
    if variable == "RECO_V2_VERSION":
        (banc.racine / ".env").unlink()  # T1-7 : la version se lit aussi dans `.env`, qui doit manquer elle aussi
    r = banc.lancer(**({} if valeur is None else {variable: valeur}))
    assert r.returncode == 2 and variable in r.stderr, r.stderr
    assert banc.appels() == [] and banc.alertes() == [] and noms(banc) == [ANCIENNE]  # ni docker, ni relecture arrêtée, ni verrou


def versions_vues(banc: Copie) -> tuple[str, str]:
    """La version du `RESUME.json` de la copie en place, puis celle que le conteneur de `verif-copie` a vue dans son environnement."""
    resume = json.loads((banc.racine / "instantane" / NOUVELLE / "RESUME.json").read_text(encoding="utf-8"))
    return resume["version"], (banc.d / "docker.log.image").read_text(encoding="utf-8").strip()


def test_t1_7_sans_la_variable_la_version_est_celle_de_env_pour_le_resume_et_pour_l_image(banc: Copie) -> None:
    del banc.base["RECO_V2_VERSION"]
    r = banc.lancer()
    assert r.returncode == 0, r.stderr
    assert versions_vues(banc) == (VERSION_ENV, VERSION_ENV)


def test_t1_7_la_variable_de_l_environnement_l_emporte_sur_env(banc: Copie) -> None:
    r = banc.lancer()  # VERSION est posée par le banc, `.env` porte VERSION_ENV
    assert r.returncode == 0, r.stderr
    assert versions_vues(banc) == (VERSION, VERSION)


def test_e13_la_rotation_efface_les_copies_plus_anciennes_apres_la_mise_en_place_sans_alerte(banc: Copie) -> None:
    poser(banc, "20261123-0300", 2)
    passage(banc, 0)
    assert noms(banc) == [ANCIENNE, NOUVELLE] and banc.alertes() == []
    assert banc.appels()[-1] == f"instantane rotation R/instantane {NOUVELLE}"


def test_e13_une_rotation_en_echec_ne_defait_pas_la_copie_en_place_alerte_et_rend_0(banc: Copie) -> None:
    avant = banc.ancienne()
    r = banc.lancer(FAUX_INSTANTANE_ECHEC="rotation")
    assert r.returncode == 0, r.stderr
    assert noms(banc) == [ANCIENNE, NOUVELLE] and banc.ancienne() == avant and banc.provisoires() == []
    assert len(banc.docker("start")) == 1
    (a,) = banc.alertes()  # une seule : pas « copie Reco en échec », la copie est bonne
    assert a.startswith("anciennes copies gardées") and "instantane : rotation refusée : essai" in a and NOUVELLE in a


def test_e13_e14_un_numero_qui_recule_garde_les_copies_et_alerte_une_fois_jusqu_a_la_guerison(banc: Copie) -> None:
    poser(banc, "20261123-0300", 2)
    passage(banc, 0, verif(2))
    assert noms(banc) == ["20261123-0300", ANCIENNE, NOUVELLE]  # rien d'effacé
    (a,) = alertes_de(banc, "anciennes copies gardées")
    assert "le numero recule : 2 après 3" in a and NOUVELLE in a
    passage(banc, 1, verif(1))
    assert len(alertes_de(banc, "anciennes copies gardées")) == 1  # la cause dure : le motif n'est pas levé, pas de seconde alerte
    passage(banc, 2)
    assert noms(banc) == ["20261125-1200", "20261125-1300"]  # la cause a cessé : la rotation efface, le motif est levé
    passage(banc, 3, verif(2))
    assert len(alertes_de(banc, "anciennes copies gardées")) == 2


def test_e13_e14_une_copie_datee_du_futur_n_est_ni_effacee_ni_comptee_alerte_une_fois_puis_la_leve(banc: Copie) -> None:
    futur = poser(banc, "20271224-0300", 9)
    passage(banc, 0)
    assert futur.is_dir() and noms(banc) == [ANCIENNE, NOUVELLE, "20271224-0300"]
    (a,) = alertes_de(banc, "copie datée du futur")
    assert "20271224-0300" in a and "à la main" in a  # le remède
    passage(banc, 1)
    assert len(alertes_de(banc, "copie datée du futur")) == 1
    shutil.rmtree(futur)
    passage(banc, 2)
    poser(banc, "20271224-0300", 9)
    passage(banc, 3)
    assert len(alertes_de(banc, "copie datée du futur")) == 2


def test_e14_une_rotation_en_echec_ne_leve_pas_le_motif_du_futur_dont_elle_ne_dit_plus_rien(banc: Copie) -> None:
    futur = poser(banc, "20271224-0300", 9)
    passage(banc, 0)
    shutil.rmtree(futur)
    assert banc.lancer(FAUX_INSTANTANE_ECHEC="rotation", RECO_HORAIRE_MAINTENANT=heure(1)).returncode == 0
    poser(banc, "20271224-0300", 9)
    passage(banc, 2)
    assert len(alertes_de(banc, "copie datée du futur")) == 1  # le motif a duré : pas de seconde alerte


def test_is10_sans_copie_precedente_le_message_dit_aucune_copie_saine_puis_un_nouvel_echec_realerte_apres_une_reussite(banc: Copie) -> None:
    shutil.rmtree(banc.racine / "instantane" / ANCIENNE)

    def echec_de_l2() -> None:
        with verrou_tenu(banc.racine / "verrous/tour.lock"):
            assert banc.lancer(RECO_V2_INSTANTANE_ATTENTE="1").returncode == 75

    echec_de_l2()
    (premiere,) = banc.alertes()
    assert "aucune copie saine" in premiere and "gardée" not in premiere  # F8 : il n'y a rien de gardé
    echec_de_l2()
    assert len(banc.alertes()) == 1  # le motif dure : une seule alerte
    passage(banc, 0)
    assert len(banc.alertes()) == 1
    echec_de_l2()
    deuxieme = banc.alertes()[1:]  # la réussite a levé le motif : deux alertes en tout
    assert len(deuxieme) == 1 and f"la dernière copie saine, {NOUVELLE}, est gardée" in deuxieme[0] and "aucune copie saine" not in deuxieme[0]


def test_t1_10_une_copie_datee_du_futur_n_est_jamais_nommee_copie_saine_gardee(banc: Copie) -> None:
    poser(banc, "20271201-0300", 9)  # posée par erreur : la rotation l'écarte, l'alerte aussi
    with verrou_tenu(banc.racine / "verrous/tour.lock"):
        assert banc.lancer(RECO_V2_INSTANTANE_ATTENTE="1").returncode == 75
    (a,) = banc.alertes()
    assert f"la dernière copie saine, {ANCIENNE}, est gardée" in a and "20271201-0300" not in a


def test_t1_10_si_la_recherche_de_la_copie_gardee_echoue_l_alerte_le_dit(banc: Copie) -> None:
    with verrou_tenu(banc.racine / "verrous/tour.lock"):
        assert banc.lancer(RECO_V2_INSTANTANE_ATTENTE="1", FAUX_INSTANTANE_ECHEC="derniere").returncode == 75
    (a,) = banc.alertes()
    assert "la dernière copie saine n'a pas pu être cherchée" in a and "est gardée" not in a and "aucune copie saine" not in a


def test_is11_une_regle_gardee_alerte_une_fois_et_l_alerte_n_est_levee_qu_une_fois_le_corpus_gueri(banc: Copie) -> None:
    passage(banc, 0, GARDEE)
    assert json.loads((en_place(banc) / "RESUME.json").read_text(encoding="utf-8"))["bloquants"] == GARDES
    assert len(alertes_de(banc, "règle rouge dans la copie")) == 1
    passage(banc, 1, GARDEE)
    assert len(alertes_de(banc, "règle rouge dans la copie")) == 1  # toujours rouge : le motif n'est pas levé
    passage(banc, 2)
    assert len(alertes_de(banc, "règle rouge dans la copie")) == 1  # saine : levée, pas d'alerte
    passage(banc, 3, GARDEE)
    assert len(alertes_de(banc, "règle rouge dans la copie")) == 2  # revenue : une nouvelle alerte
