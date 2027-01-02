"""Tour 1 de PR-SAUVEGARDE, passe C1 : T1-1 (le salon et le dossier des alertes de `remettre`), T1-3 (l'écoute), T1-4 (le journal et la mémoire
partagée de la base SQLite) et T1-6 (l'appel par un chemin relatif) de `restaurer-v2.sh remettre`. Le banc est celui de
`test_sauvegarde_restaurer_remettre.py` (fixture `remise`, F2), dont la limite de 500 lignes a fait sortir ces tests. T1-2 et T1-8 (les lignes de
`verif-copie` écrites par le vrai `principal`) sont dans `test_sauvegarde_restaurer.py`. Ces tests demandent Linux.
"""
from __future__ import annotations

import os
import shutil
import signal
import subprocess
import time
from pathlib import Path

import pytest

from test_atelier_commun import DELAI, HOTE
from test_sauvegarde_instantane_script import Copie
from test_sauvegarde_restaurer import RESTAURER, jouer, releve
from test_sauvegarde_restaurer_remettre import (
    BLOCAGE,
    PS_ECOUTE,
    PS_SITE,
    VERROUS,
    avants,
    copie_prete,  # noqa: F401  (la fixture de S7a, dont `remise` a besoin)
    journal,
    pas_touche,
    remettre,
)
from test_sauvegarde_restaurer_remettre import (
    remise as remise_s7b,  # noqa: F401  (le banc de S7b, repris sous un autre nom)
)

STOP_ECOUTE = "compose stop ecoute [l2=tenu l3=tenu pub=tenu chaine=tenu]"
START_ECOUTE = "compose start ecoute [l2=libre l3=libre pub=libre chaine=libre]"  # relancée une fois les verrous rendus
STOP_SITE = "compose stop site [l2=tenu l3=tenu pub=tenu chaine=tenu]"
START_SITE = "compose start site [l2=libre l3=libre pub=libre chaine=libre]"
BASE = "output/telemetry/reco_metrics.sqlite"


@pytest.fixture
def remise(request: pytest.FixtureRequest) -> tuple[Copie, Path, list[str]]:
    return request.getfixturevalue("remise_s7b")


def test_t1_1_sans_le_salon_l_appel_est_refuse_avant_toute_etape(remise) -> None:
    banc, copie, _ = remise
    avant = releve(banc.racine)
    r = jouer(banc, "remettre", str(copie), sans=("RECO_V2_ENV_SALON",))
    pas_touche(banc, r, 2, avant, "RECO_V2_ENV_SALON")
    assert banc.appels() == []


def test_t1_1_sans_le_dossier_des_alertes_la_relecture_arretee_est_relancee_et_la_remise_se_fait(remise) -> None:
    banc, copie, chemins = remise
    r = jouer(banc, "remettre", str(copie), sans=("RECO_V2_ALERTES",))
    assert (r.returncode, r.stderr) == (0, ""), (r.stdout, banc.appels())
    assert journal(banc, "compose start") == [f"compose start review {VERROUS}"] and sorted(avants(banc)) == sorted(chemins)


def test_t1_3_l_ecoute_qui_tourne_est_arretee_avant_le_premier_renommage_et_relancee_apres_le_dernier(remise) -> None:
    banc, copie, _ = remise
    r = remettre(banc, copie, FAUX_ECOUTE_TOURNE="1")
    assert (r.returncode, r.stderr) == (0, ""), banc.appels()
    appels = journal(banc, "compose", "mv")
    renommages = [i for i, a in enumerate(appels) if a.startswith("mv ")]
    assert renommages and appels.index(STOP_ECOUTE) < renommages[0] and renommages[-1] < appels.index(START_ECOUTE), appels


def test_t1_3_l_ecoute_qui_ne_tournait_pas_n_est_ni_arretee_ni_relancee(remise) -> None:
    banc, copie, _ = remise
    assert remettre(banc, copie).returncode == 0
    assert [a for a in journal(banc, "compose") if "ecoute" in a] == [PS_ECOUTE]


def test_t1_3_un_signal_pendant_la_remise_relance_l_ecoute_qui_tournait(remise) -> None:
    banc, copie, _ = remise
    p = subprocess.Popen(["sh", str(RESTAURER), "remettre", str(copie)], env=banc.env(FAUX_ECOUTE_TOURNE="1", FAUX_MV_BLOQUE="5"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    fin = time.monotonic() + 30
    while not (banc.d / "arrive").exists() and p.poll() is None and time.monotonic() < fin:
        time.sleep(0.02)
    assert (banc.d / "arrive").exists(), "la cale ne s'est jamais arrêtée"
    p.send_signal(signal.SIGTERM)
    (banc.d / "libere").touch()
    _, err = p.communicate(timeout=DELAI)
    assert p.returncode == 143, err
    assert journal(banc, "compose", "mv")[-1] == START_ECOUTE


def test_t1_3_un_arret_de_l_ecoute_en_echec_rend_5_la_relance_sans_rien_remettre(remise) -> None:
    banc, copie, _ = remise
    r = remettre(banc, copie, FAUX_ECOUTE_TOURNE="1", FAUX_STOP_ECOUTE="1")
    assert r.returncode == 5 and "arrêt de l'écoute en échec" in r.stderr, (r.stdout, r.stderr)
    assert avants(banc) == {} and not (banc.racine / ".remise-en-cours").exists()
    assert journal(banc, "compose start") == [f"compose start review {VERROUS}", START_ECOUTE]  # un arrêt qui échoue peut avoir arrêté le conteneur


def test_t1_3_un_ps_en_echec_ne_dit_pas_ecoute_arretee(remise) -> None:
    banc, copie, _ = remise
    r = remettre(banc, copie, FAUX_PS="1")
    assert r.returncode == 5 and "docker compose ps" in r.stderr, (r.stdout, r.stderr)
    assert avants(banc) == {} and not (banc.racine / "publication" / BLOCAGE).exists()  # rien posé : on ne sait pas si l'écoute tourne
    assert journal(banc, "compose start") == [f"compose start review {VERROUS}"]


def test_t1_3_une_ecoute_qui_ne_repart_pas_rend_5_apres_une_remise_complete(remise) -> None:
    banc, copie, chemins = remise
    r = remettre(banc, copie, FAUX_ECOUTE_TOURNE="1", FAUX_START_ECOUTE="1")
    assert r.returncode == 5 and "la remise est faite" in r.stderr and "écoute" in r.stderr and "(alerte envoyée)" in r.stderr, (r.stdout, r.stderr)
    assert sorted(avants(banc)) == sorted(chemins) and any("écoute non relancée" in a for a in banc.alertes()), banc.alertes()


# --- revue de site-output, tour 2 : le site monte quatre dossiers de `output/`, que la remise renomme ; il suit l'ancien inode si on le laisse tourner ---

def test_site_qui_tourne_est_arrete_avant_le_premier_renommage_et_relance_apres_le_dernier(remise) -> None:
    banc, copie, _ = remise
    r = remettre(banc, copie, FAUX_SITE_TOURNE="1")
    assert (r.returncode, r.stderr) == (0, ""), banc.appels()
    appels = journal(banc, "compose", "mv")
    renommages = [i for i, a in enumerate(appels) if a.startswith("mv ")]
    assert renommages and appels.index(STOP_SITE) < renommages[0] and renommages[-1] < appels.index(START_SITE), appels


def test_site_qui_ne_tournait_pas_n_est_ni_arrete_ni_relance(remise) -> None:
    banc, copie, _ = remise
    assert remettre(banc, copie).returncode == 0
    assert [a for a in journal(banc, "compose") if "site" in a] == [PS_SITE]


def test_site_et_ecoute_qui_tournent_sont_tous_deux_arretes_puis_relances(remise) -> None:
    banc, copie, _ = remise
    assert remettre(banc, copie, FAUX_SITE_TOURNE="1", FAUX_ECOUTE_TOURNE="1").returncode == 0
    assert journal(banc, "compose start", "compose stop") == [f"compose stop review {VERROUS}", STOP_ECOUTE, STOP_SITE, f"compose start review {VERROUS}",
                                                              START_ECOUTE, START_SITE]


def test_site_qui_ne_repart_pas_rend_5_apres_une_remise_complete_avec_son_alerte(remise) -> None:
    banc, copie, chemins = remise
    r = remettre(banc, copie, FAUX_SITE_TOURNE="1", FAUX_START_SITE="1")
    assert r.returncode == 5 and "la remise est faite, mais le site n'a pas été relancé (alerte envoyée)" in r.stderr, (r.stdout, r.stderr)
    assert sorted(avants(banc)) == sorted(chemins) and any("site non relancé" in a for a in banc.alertes()), banc.alertes()


def test_site_qui_ne_repart_pas_n_empeche_pas_de_relancer_l_ecoute(remise) -> None:
    banc, copie, _ = remise
    r = remettre(banc, copie, FAUX_SITE_TOURNE="1", FAUX_ECOUTE_TOURNE="1", FAUX_START_SITE="1")
    assert r.returncode == 5 and "le site n'a pas été relancé" in r.stderr, (r.stdout, r.stderr)
    assert START_ECOUTE in journal(banc, "compose start") and not any("écoute non relancée" in a for a in banc.alertes())


def test_site_un_arret_en_echec_rend_5_la_relance_sans_rien_remettre(remise) -> None:
    banc, copie, _ = remise
    r = remettre(banc, copie, FAUX_SITE_TOURNE="1", FAUX_STOP_SITE="1")
    assert r.returncode == 5 and "arrêt du site en échec" in r.stderr, (r.stdout, r.stderr)
    assert avants(banc) == {} and not (banc.racine / ".remise-en-cours").exists()
    assert journal(banc, "compose start") == [f"compose start review {VERROUS}", START_SITE]  # un arrêt qui échoue peut avoir arrêté le conteneur


def refaire_une_remise(banc: Copie) -> None:
    """Remet la racine dans l'état d'avant la remise (les anciens rendus), pour jouer `remettre` une seconde fois sur le même banc."""
    for p in banc.racine.rglob("*.avant-restauration-*"):
        shutil.rmtree(p) if p.is_dir() else p.unlink()
    (banc.racine / "publication" / BLOCAGE).unlink()


def test_t2_1_une_ecoute_relancee_leve_son_motif_et_la_panne_suivante_alerte_de_nouveau(remise) -> None:
    banc, copie, _ = remise
    panne = {"FAUX_ECOUTE_TOURNE": "1", "FAUX_START_ECOUTE": "1"}
    motifs = lambda: [a for a in banc.alertes() if "écoute non relancée" in a]
    assert remettre(banc, copie, **panne).returncode == 5 and len(motifs()) == 1
    refaire_une_remise(banc)
    r = remettre(banc, copie, FAUX_ECOUTE_TOURNE="1")  # l'écoute repart : le motif est levé
    assert (r.returncode, r.stderr) == (0, ""), banc.appels()
    refaire_une_remise(banc)
    assert remettre(banc, copie, **panne).returncode == 5 and len(motifs()) == 2, banc.alertes()  # sans la levée, la seconde panne se tairait


@pytest.mark.parametrize(("variable", "dit"), [("FAUX_START_ECOUTE", "l'écoute n'a pas été relancée"), ("FAUX_START", "la relecture n'a pas été relancée")])
def test_t2_1_un_salon_illisible_ne_fait_pas_dire_alerte_envoyee(remise, variable: str, dit: str) -> None:
    banc, copie, _ = remise
    r = remettre(banc, copie, FAUX_ECOUTE_TOURNE="1", RECO_V2_ENV_SALON=str(banc.d / "salon-absent.env"), **{variable: "1"})
    assert r.returncode == 5 and dit in r.stderr and "(alerte non envoyée)" in r.stderr and "(alerte envoyée)" not in r.stderr, r.stderr
    assert banc.alertes() == []


def test_t1_4_le_journal_et_la_memoire_partagee_de_sqlite_suivent_leur_base_dans_le_renommage(remise) -> None:
    banc, copie, chemins = remise
    assert BASE in chemins and not (copie / f"{BASE}-wal").exists()  # la copie est faite par l'API de SQLite : aucun journal
    for s, texte in (("-wal", "JOURNAL"), ("-shm", "MEMOIRE")):
        (banc.racine / f"{BASE}{s}").write_text(texte, encoding="utf-8", newline="\n")
    r = remettre(banc, copie)
    assert (r.returncode, r.stderr) == (0, ""), banc.appels()
    (date,) = set(avants(banc).values())
    assert not (banc.racine / f"{BASE}-wal").exists() and not (banc.racine / f"{BASE}-shm").exists()  # rien ne reste à côté de la base remise
    assert [(banc.racine / f"{BASE}.avant-restauration-{date}{s}").read_text(encoding="utf-8") for s in ("-wal", "-shm")] == ["JOURNAL", "MEMOIRE"]


def test_t1_4_un_renommage_de_la_base_en_echec_rend_aussi_son_journal(remise) -> None:
    banc, copie, chemins = remise
    avant_base = (banc.racine / BASE).read_bytes()
    (banc.racine / f"{BASE}-wal").write_text("JOURNAL", encoding="utf-8", newline="\n")
    rang = 2 + 2 * chemins.index(BASE) + 3  # R2 et R3 posent un blocage chacun ; avant la base, deux renommages par chemin ; puis le journal, la base, sa remplaçante
    r = remettre(banc, copie, FAUX_MV_ECHEC=str(rang))
    assert r.returncode == 5 and "la mise en place" in r.stderr, (r.stdout, r.stderr)
    assert (banc.racine / BASE).read_bytes() == avant_base and (banc.racine / f"{BASE}-wal").read_text(encoding="utf-8") == "JOURNAL"


def test_t1_4_un_renommage_du_journal_en_echec_s_arrete_avant_la_base(remise) -> None:
    banc, copie, chemins = remise
    (banc.racine / f"{BASE}-wal").write_text("JOURNAL", encoding="utf-8", newline="\n")
    r = remettre(banc, copie, FAUX_MV_ECHEC=str(2 + 2 * chemins.index(BASE) + 1))  # le premier renommage de ce chemin est celui du journal
    assert r.returncode == 5 and f"{BASE}-wal" in r.stderr and "a échoué" in r.stderr, (r.stdout, r.stderr)
    assert (banc.racine / BASE).is_file() and (banc.racine / f"{BASE}-wal").read_text(encoding="utf-8") == "JOURNAL"  # ni la base ni son journal n'ont bougé


def test_t1_6_un_appel_par_chemin_relatif_remet_la_copie(remise) -> None:
    banc, copie, chemins = remise
    relatif = os.path.relpath(RESTAURER, HOTE.parent)
    r = subprocess.run(["sh", relatif, "remettre", str(copie)], cwd=HOTE.parent, env=banc.env(), capture_output=True, text=True, timeout=DELAI, check=False)
    assert (r.returncode, r.stderr) == (0, ""), (r.stdout, banc.appels())
    assert sorted(avants(banc)) == sorted(chemins)
