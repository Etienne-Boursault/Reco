"""RS-3, RS-4 et IS-15 de PR-SAUVEGARDE (tranche S7b ; plan du 25/11/2026, § 3 table R et § 5) : `restaurer-v2.sh remettre <copie>`, la remise en place
d'une copie extraite et vérifiée. Le banc est celui de `test_sauvegarde_restaurer.py` (S7a, F2) : une vraie copie de nuit, le vrai `sha256sum`, `rsync`,
`flock` et `instantane.py`, et un journal commun où les cales de `sha256sum`, `rsync`, `mv` et le faux `docker` (qui note l'état des quatre verrous à
l'arrêt et à la relance de la relecture) écrivent dans l'ordre. Les chemins attendus se lisent par `instantane.py table` (F2). Le blocage posé est comparé
à `tests/fixtures/sauvegarde/BLOQUE-APRES-RESTAURATION`, que `tests/publieur/blocages.test.ts` et `ecran.test.ts` font lire par le vrai lecteur (F1).
Ces tests demandent Linux.
"""
from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import verrou_tenu
from test_atelier_commun import DELAI, HOTE
from test_sauvegarde_instantane_script import (
    EMPREINTE,
    NOUVELLE,
    NUMERO,
    VERIF_SAINE,
    Copie,
    octets,
)
from test_sauvegarde_restaurer import (
    AUTRE_EMPREINTE,
    ENSEMBLE,
    RESTAURER,
    SHA,
    VERIF,
    jouer,
    releve,
    verifier,
)
from test_sauvegarde_restaurer import (
    prete as copie_prete,  # noqa: F401  (la fixture de S7a, reprise sous un autre nom)
)

BLOCAGE = "BLOQUE-APRES-RESTAURATION"
FIXTURE = (Path(__file__).parent / "fixtures/sauvegarde" / BLOCAGE).read_text(encoding="utf-8")
LE = re.search(r'"le":"([^"]+)"', FIXTURE).group(1)  # type: ignore[union-attr]
FORME_BLOCAGE = re.compile(re.escape(FIXTURE).replace(re.escape(LE), r"[0-9TZ:.-]{24}"))
AVANT = re.compile(r"(.+)\.avant-restauration-(\d{8}-\d{6})")
# un `mv` qui note son rang dans le journal commun, s'arrête avant le n-ième (`FAUX_MV_BLOQUE`, jusqu'au fichier `libere`) ou y échoue (`FAUX_MV_ECHEC`)
FAUX_MV = """#!/bin/sh
printf 'mv %s\\n' "$*" >> "$FAUX_JOURNAL"
n=$(grep -c '^mv ' "$FAUX_JOURNAL")
if [ "${FAUX_MV_BLOQUE:-}" = "$n" ]; then : > "$FAUX_ARRIVE"; while [ ! -e "$FAUX_LIBERE" ]; do sleep 0.05; done; fi
[ "${FAUX_MV_ECHEC:-}" != "$n" ] || { echo "mv : échec d'essai" >&2; exit 1; }
exec "$MV_VRAI" "$@"
"""
# le `sha256sum` de S7a, qui peut aussi abîmer la préparation juste avant sa relecture (`-` : le manifeste filtré arrive sur l'entrée, le cwd est la préparation) :
# `FAUX_CORROMPRE` ajoute un octet à ce fichier, `FAUX_EXTRA` en crée un que le manifeste ne connaît pas
FAUX_SHA256 = """#!/bin/sh
printf 'sha256sum LC_ALL=%s %s\\n' "${LC_ALL:-}" "$*" >> "$FAUX_JOURNAL"
for a; do :; done
if [ "$a" = - ]; then
  [ -z "${FAUX_CORROMPRE:-}" ] || printf x >> "$FAUX_CORROMPRE"
  [ -z "${FAUX_EXTRA:-}" ] || printf x > "$FAUX_EXTRA"
fi
exec "$SHA256_VRAI" "$@"
"""
VERROUS = "[l2=tenu l3=tenu pub=tenu chaine=libre]"
PS_ECOUTE = "compose ps --status running -q ecoute"  # T1-3 : comment la remise sait si l'écoute tourne
PS_SITE = "compose ps --status running -q site"  # revue de site-output, tour 2 : le site monte `output/{audience,clicks,reports,bord-site}`, que la remise renomme
ANCIEN = '{"le":"2026-01-01T00:00:00.000Z","motif":"ancien","v":1}\n'


def chemins_remis(copie: Path) -> list[str]:
    """Ce que `remettre` doit remettre : les chemins `copie`, `facultatif` et `sqlite` de la table qui sont dans la copie, `publication` d'abord."""
    table = subprocess.run([sys.executable, str(HOTE / "instantane.py"), "table"], capture_output=True, text=True, check=True, timeout=DELAI).stdout
    liste = [c for sort, c in (ligne.split("\t") for ligne in table.splitlines()) if sort in ("copie", "facultatif", "sqlite") and (copie / c).exists()]
    return ["publication", *(c for c in liste if c != "publication")]


@pytest.fixture
def remise(request: pytest.FixtureRequest) -> tuple[Copie, Path, list[str]]:
    """La copie de S7a, un état en place qui diffère d'elle dans chaque dossier remis, un `mv` qui note et peut s'arrêter."""
    banc, copie = request.getfixturevalue("copie_prete")
    for chemin in chemins_remis(copie):
        if (banc.racine / chemin).is_dir():
            (banc.racine / chemin / "en-place.txt").write_text("EN PLACE", encoding="utf-8", newline="\n")
    (banc.racine / "output/youtube").mkdir()  # un facultatif que la copie n'a pas : il reste en place
    (banc.racine / "output/youtube/y.txt").write_text("local", encoding="utf-8", newline="\n")
    for nom, texte in (("mv", FAUX_MV), ("sha256sum", FAUX_SHA256)):
        (banc.d / "bin" / nom).write_text(texte, encoding="utf-8", newline="\n")
        (banc.d / "bin" / nom).chmod(0o755)
    return banc, copie, chemins_remis(copie)


def remettre(banc: Copie, copie: Path, **plus: str) -> subprocess.CompletedProcess[str]:
    return jouer(banc, "remettre", str(copie), **plus)


def journal(banc: Copie, *debuts: str) -> list[str]:
    """Le journal commun, `mv` et `sha256sum` exceptés ceux qu'on ne nomme pas, la date du nom `.avant-restauration` remplacée."""
    return [re.sub(r"\d{8}-\d{6}", "D", ligne) for ligne in banc.appels() if ligne.startswith(debuts)]


def avants(banc: Copie) -> dict[str, str]:
    """Chaque `<chemin>.avant-restauration-<date>` sous la racine (copie extraite et instantanés exclus) : le chemin, et sa date."""
    trouves = (AVANT.fullmatch(p.relative_to(banc.racine).as_posix()) for p in banc.racine.rglob("*.avant-restauration-*"))
    return {m.group(1): m.group(2) for m in trouves if m}


def pas_touche(banc: Copie, r: subprocess.CompletedProcess[str], code: int, avant: list[tuple[str, int, int]], *dit: str) -> None:
    assert r.returncode == code, (r.stdout, r.stderr)
    assert all(d in r.stderr for d in dit), (dit, r.stderr)
    assert releve(banc.racine) == avant, "la racine a changé alors que rien ne devait être touché"
    assert avants(banc) == {} and not (banc.racine / ".remise-en-cours").exists()


# --- RS-3 : R0, les refus avant toute écriture ---------------------------------------------------------------------------------------------

@pytest.mark.parametrize("script", ["tour-v2.sh", "publieur-v2.sh", "bord-v2.sh"])  # bord-v2.sh : BV-4a, T10 (il écrit sous output/bord, que la remise remplace)
def test_rs3_la_crontab_qui_porte_un_script_de_la_v2_refuse_avant_tout_controle(remise, script: str) -> None:
    banc, copie, _ = remise
    (banc.d / "crontab").write_text(f"*/5 * * * * cd /x && /x/deploy/venus-v2/{script}\n", encoding="utf-8", newline="\n")
    avant = releve(banc.racine)
    r = remettre(banc, copie)
    pas_touche(banc, r, 3, avant, script, "crontab")
    assert banc.appels() == [] and banc.journal("crontab") == ["-l"]


def test_rs3_une_crontab_dont_les_lignes_de_la_v2_sont_suspendues_en_commentaire_ne_refuse_pas(remise) -> None:
    banc, copie, _ = remise
    (banc.d / "crontab").write_text("# */5 * * * * /x/tour-v2.sh\n  # /x/publieur-v2.sh\n#10,40 * * * * /x/bord-v2.sh\n*/10 9-18 * * 0 /x/tick.sh\n", encoding="utf-8", newline="\n")
    r = remettre(banc, copie)
    assert (r.returncode, r.stderr) == (0, ""), banc.appels()


def test_rs3_sans_racine_l_appel_est_refuse_avant_tout_controle(remise) -> None:
    banc, copie, _ = remise
    r = jouer(banc, "remettre", str(copie), sans=("RECO_V2_RACINE",))
    # le message de la garde de `remettre`, pas celui d'une garde plus loin (`${RECO_V2_RACINE:?}` des verrous), qui rend aussi 2 (S7b, N9)
    assert (r.returncode, "la racine de la V2 où remettre la copie" in r.stderr, banc.appels()) == (2, True, []), r.stderr


def test_rs3_une_crontab_qui_ne_se_lit_pas_refuse_sans_la_croire_vide(remise) -> None:
    banc, copie, _ = remise
    avant = releve(banc.racine)
    r = remettre(banc, copie, FAUX_crontab="1")
    pas_touche(banc, r, 3, avant, "crontab -l")
    assert banc.appels() == []


def test_rs3_une_remise_interrompue_dont_la_preparation_reste_refuse(remise) -> None:
    banc, copie, _ = remise
    (banc.racine / ".remise-en-cours").mkdir()
    avant = releve(banc.racine)
    r = remettre(banc, copie)
    assert (r.returncode, "remise-en-cours" in r.stderr, banc.appels()) == (3, True, []), r.stderr
    assert releve(banc.racine) == avant


def test_rs3_une_copie_que_verifier_refuse_ne_touche_a_rien(remise) -> None:
    banc, copie, _ = remise
    (copie / "editorial/x.txt").write_bytes(b"autre")
    avant = releve(banc.racine)
    r = remettre(banc, copie)
    pas_touche(banc, r, 3, avant, "editorial/x.txt: FAILED", "rien n'a été touché")
    assert banc.appels() == [SHA]


def test_rs3_un_verrou_pris_par_un_autre_refuse_75_sans_rien_poser(remise) -> None:
    banc, copie, _ = remise
    with verrou_tenu(banc.racine / "verrous/tour.lock"):
        avant = releve(banc.racine)
        r = remettre(banc, copie)
    pas_touche(banc, r, 75, avant, "L2")
    assert banc.appels()[:3] == [SHA, ENSEMBLE, VERIF] and not (banc.racine / "publication" / BLOCAGE).exists()


# --- RS-3 : le succès ------------------------------------------------------------------------------------------------------------------

def test_rs3_apres_un_succes_le_blocage_est_dans_le_publication_final_les_anciens_chemins_sont_gardes(remise) -> None:
    banc, copie, chemins = remise
    hors = {p: (banc.racine / p).read_bytes() for p in ("output/cache/c.txt", "output/tour/durees.json", "data/site/t.txt", "output/youtube/y.txt")}
    lock = (banc.racine / "publication/.publication.lock").stat().st_ino
    avant_copie = releve(copie)
    r = remettre(banc, copie)
    assert (r.returncode, r.stderr) == (0, ""), banc.appels()
    ecrit = (banc.racine / "publication" / BLOCAGE).read_text(encoding="utf-8")
    assert FORME_BLOCAGE.fullmatch(ecrit), ecrit  # le schéma de blocages.ts, jugé par le vrai lecteur dans blocages.test.ts et ecran.test.ts
    assert not list((banc.racine / "publication").glob(".*.tmp")) and not (banc.racine / ".remise-en-cours").exists()
    dates = set(avants(banc).values())
    assert len(dates) == 1 and sorted(avants(banc)) == sorted(chemins)  # chaque chemin remis garde son ancien, sous la même date
    date = dates.pop()
    for chemin in chemins:
        nouveau, ancien = banc.racine / chemin, banc.racine / f"{chemin}.avant-restauration-{date}"
        if nouveau.is_dir():
            attendu = octets(copie / chemin) | ({f"{BLOCAGE}": ecrit.encode()} if chemin == "publication" else {})
            assert octets(nouveau) == attendu, chemin
            assert (ancien / "en-place.txt").read_text(encoding="utf-8") == "EN PLACE"
        else:
            assert nouveau.read_bytes() == (copie / chemin).read_bytes() and ancien.is_file(), chemin
    assert {p: (banc.racine / p).read_bytes() for p in hors} == hors  # `output/` n'est pas renommé : ce que la copie n'a pas reste
    assert (banc.racine / "publication/.publication.lock").stat().st_ino == lock  # le verrou du publieur tenu par la remise est celui qui reste
    assert releve(copie) == avant_copie
    for dit in ("clé", "crontab", BLOCAGE, f".avant-restauration-{date}"):
        assert dit in r.stdout, r.stdout


def test_rs3_les_marques_du_rapprochement_sont_remises_comme_les_autres_donnees_de_la_chaine(remise) -> None:
    banc, copie, chemins = remise  # B5 (2/12/2026) : `output/rapprochement` est facultatif dans la table, donc remis s'il est dans la copie
    assert "output/rapprochement" in chemins
    assert remettre(banc, copie).returncode == 0
    assert (banc.racine / "output/rapprochement/x.txt").is_file() and not (banc.racine / "output/rapprochement/en-place.txt").exists()


def test_rs3_l_ordre_des_etapes_et_des_verrous(remise) -> None:
    banc, copie, chemins = remise
    assert remettre(banc, copie).returncode == 0
    # R0 `verifier`, R1 les verrous et l'arrêt de la relecture, R2 le blocage en place, R3 un rsync par chemin (publication d'abord) puis le manifeste,
    # R4 deux renommages par chemin (publication d'abord), R5 la relance et les verrous rendus
    renommages = [m for c in chemins for m in (f"mv -T R/{c} R/{c}.avant-restauration-D", f"mv -T R/.remise-en-cours/{c} R/{c}")]
    attendu = [SHA, f"compose stop review {VERROUS}", PS_ECOUTE, PS_SITE, "mv R/publication/.BLOQUE-APRES-RESTAURATION.tmp R/publication/BLOQUE-APRES-RESTAURATION",
               *(f"rsync {c}" for c in chemins), "sha256sum LC_ALL=C -c --strict --quiet -",
               "mv R/.remise-en-cours/publication/.BLOQUE-APRES-RESTAURATION.tmp R/.remise-en-cours/publication/BLOQUE-APRES-RESTAURATION",
               *renommages, f"compose start review {VERROUS}"]
    assert journal(banc, "sha256sum", "compose", "rsync", "mv") == attendu


def test_rs3_un_chemin_present_en_place_et_absent_de_la_copie_n_est_ni_remis_ni_renomme(remise) -> None:
    banc, copie, chemins = remise
    assert "output/youtube" not in chemins and "output/reconciliation" not in chemins
    assert remettre(banc, copie).returncode == 0
    assert "output/youtube" not in avants(banc) and (banc.racine / "output/youtube/y.txt").read_text(encoding="utf-8") == "local"


def test_rs3_un_blocage_deja_pose_en_place_garde_son_heure_et_son_motif(remise) -> None:
    banc, copie, _ = remise
    (banc.racine / "publication" / BLOCAGE).write_text(ANCIEN, encoding="utf-8", newline="\n")
    assert remettre(banc, copie).returncode == 0
    (date,) = set(avants(banc).values())
    assert (banc.racine / f"publication.avant-restauration-{date}" / BLOCAGE).read_text(encoding="utf-8") == ANCIEN
    assert FORME_BLOCAGE.fullmatch((banc.racine / "publication" / BLOCAGE).read_text(encoding="utf-8"))


def intact_apres_echec(banc: Copie, r: subprocess.CompletedProcess[str], dit: str) -> None:
    """Une panne de R3 (code 5) : préparation effacée, rien de remis, l'état en place gardé avec le blocage, les verrous rendus, la relecture relancée."""
    assert r.returncode == 5 and dit in r.stderr, (r.stdout, r.stderr)
    assert not (banc.racine / ".remise-en-cours").exists() and avants(banc) == {}
    assert (banc.racine / "publication" / BLOCAGE).is_file() and (banc.racine / "editorial" / "en-place.txt").exists()
    assert journal(banc, "compose start")[-1:] == [f"compose start review {VERROUS}"]


@pytest.mark.parametrize(("var", "chemin", "dit"), [("FAUX_CORROMPRE", "editorial/x.txt", "editorial/x.txt: FAILED"), ("FAUX_EXTRA", "editorial/en-trop.txt", "fichiers du manifeste")],
                         ids=["octet-change", "fichier-en-trop"])
def test_rs3_une_preparation_qui_n_est_pas_celle_du_manifeste_est_effacee_avant_toute_remise(remise, var: str, chemin: str, dit: str) -> None:
    banc, copie, _ = remise
    intact_apres_echec(banc, remettre(banc, copie, **{var: chemin}), dit)


def test_rs3_un_rsync_en_echec_efface_la_preparation_sans_rien_remettre(remise) -> None:
    banc, copie, _ = remise
    intact_apres_echec(banc, remettre(banc, copie, FAUX_RSYNC_ECHEC="editorial"), "rsync de editorial en échec")


def test_rs3_une_relecture_qui_ne_repart_pas_rend_5_apres_une_remise_complete(remise) -> None:
    banc, copie, chemins = remise
    r = remettre(banc, copie, FAUX_START="1")
    assert r.returncode == 5 and "la remise est faite" in r.stderr and "(alerte envoyée)" in r.stderr, (r.stdout, r.stderr)
    assert sorted(avants(banc)) == sorted(chemins) and not (banc.racine / ".remise-en-cours").exists()
    assert FORME_BLOCAGE.fullmatch((banc.racine / "publication" / BLOCAGE).read_text(encoding="utf-8"))


# --- RS-4 : un signal à chaque étape de R2 à R4 --------------------------------------------------------------------------------------------

def test_rs4_un_signal_pendant_l_attente_d_un_verrou_sort_sans_rien_poser(remise) -> None:
    banc, copie, _ = remise
    avant = releve(banc.racine)
    with verrou_tenu(banc.racine / "publication/.publication.lock"):  # L2 et L3 sont pris, le publieur attend 60 s
        p = subprocess.Popen(["sh", str(RESTAURER), "remettre", str(copie)], env=banc.env(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        fin = time.monotonic() + 30
        while not any(a.endswith("-> .publication.lock") for a in banc.appels()) and p.poll() is None and time.monotonic() < fin:
            time.sleep(0.02)
        p.send_signal(signal.SIGTERM)
        _, err = p.communicate(timeout=20)
    assert p.returncode == 143 and "rien n'a été touché" in err, err
    assert releve(banc.racine) == avant and avants(banc) == {} and journal(banc, "compose") == []



DERNIER = "dernier"
SIGNAUX = [("r2-pose-du-blocage", {"FAUX_MV_BLOQUE": "1"}), ("r3-premier-rsync", {"FAUX_RSYNC_BLOQUE": "publication"}),
           ("r3-dernier-rsync", {"FAUX_RSYNC_BLOQUE": DERNIER}), ("r3-blocage-de-la-preparation", {"FAUX_MV_BLOQUE": "2"}),
           ("r4-publication-mise-de-cote", {"FAUX_MV_BLOQUE": "3"}), ("r4-entre-les-deux-renommages-de-publication", {"FAUX_MV_BLOQUE": "4"}),
           ("r4-deuxieme-chemin", {"FAUX_MV_BLOQUE": "5"}), ("r4-dernier-renommage", {"FAUX_MV_BLOQUE": DERNIER})]


@pytest.mark.parametrize(("nom", "plus"), SIGNAUX, ids=[s[0] for s in SIGNAUX])
def test_rs4_un_signal_a_chaque_etape_le_publication_en_place_porte_toujours_le_blocage(remise, nom: str, plus: dict[str, str]) -> None:
    banc, copie, chemins = remise
    n = 2 + 2 * len(chemins)
    plus = {k: ((chemins[-1] if k == "FAUX_RSYNC_BLOQUE" else str(n)) if v == DERNIER else v) for k, v in plus.items()}
    p = subprocess.Popen(["sh", str(RESTAURER), "remettre", str(copie)], env=banc.env(**plus), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    fin = time.monotonic() + 30
    while not (banc.d / "arrive").exists() and p.poll() is None and time.monotonic() < fin:
        time.sleep(0.02)
    assert (banc.d / "arrive").exists(), ("la cale ne s'est jamais arrêtée", p.poll(), p.communicate(timeout=DELAI) if p.poll() is not None else "")
    blocage = banc.racine / "publication" / BLOCAGE
    if nom not in ("r2-pose-du-blocage", "r4-entre-les-deux-renommages-de-publication"):  # la fenêtre de ces deux-là est jugée à l'arrivée
        assert blocage.is_file(), "le blocage manquait pendant l'étape"
    p.send_signal(signal.SIGTERM)
    (banc.d / "libere").touch()
    _, err = p.communicate(timeout=DELAI)
    termine = nom == "r4-dernier-renommage"  # le dernier couple est fini quand le signal est jugé : la remise s'achève, sans mélange, et rend 0
    assert p.returncode == (0 if termine else 143), err
    assert blocage.is_file() and FORME_BLOCAGE.fullmatch(blocage.read_text(encoding="utf-8"))
    assert journal(banc, "compose start")[-1:] == [f"compose start review {VERROUS}"], "les verrous n'ont pas été rendus"
    preparation = banc.racine / ".remise-en-cours"
    if termine:
        assert not preparation.exists() and sorted(avants(banc)) == sorted(chemins)
    elif nom.startswith("r4"):  # un arrêt laisse un mélange : la préparation reste, le message nomme ce qui est fait et ce qui reste
        assert preparation.is_dir() and "faits : publication" in err and "restent :" in err, err
        assert "publication" in avants(banc)
    else:
        assert not preparation.exists() and avants(banc) == {}


# --- RS-4 : une panne d'un renommage ------------------------------------------------------------------------------------------------------

# l'échec nommé est celui du renommage en panne : une mise de côté ratée qui ne s'arrêterait pas finirait sur l'échec de la mise en place, qui sur
# un dossier non vide rend aussi 5, mais sur un fichier écraserait l'ancien (S7b, N36)
@pytest.mark.parametrize(("rang", "faits", "dit"), [(3, 0, "le renommage de {} en"), (4, 0, "la mise en place de {} a échoué"), (5, 1, "le renommage de {} en")],
                         ids=["publication-mise-de-cote", "publication-remise-en-place", "deuxieme-chemin"])
def test_rs4_un_renommage_qui_echoue_rend_l_ancien_et_nomme_les_chemins(remise, rang: int, faits: int, dit: str) -> None:
    banc, copie, chemins = remise
    r = remettre(banc, copie, FAUX_MV_ECHEC=str(rang))
    assert r.returncode == 5 and dit.format(chemins[faits]) in r.stderr, (r.stdout, r.stderr)
    m = re.search(r"faits : (.*?) ; restent : (.*?) ;", r.stderr)
    assert m and (m.group(1).split(), m.group(2).split()) == (chemins[:faits], chemins[faits:]), r.stderr
    publication = banc.racine / "publication"
    assert (publication / BLOCAGE).is_file()  # l'ancien en place (rang 3 et 4, le second renommage défait) ou le nouveau (rang 5) : le blocage y est
    assert (publication / "en-place.txt").exists() == (faits == 0)
    assert (banc.racine / ".remise-en-cours").is_dir() and set(avants(banc)) == set(chemins[:faits])
    assert journal(banc, "compose start")[-1:] == [f"compose start review {VERROUS}"]


# --- IS-15 : la concurrence (04 § 3) ------------------------------------------------------------------------------------------------------

# Un écrivain de la chaîne : toutes les 100 ms, sous le verrou de la chaîne, cinq fichiers écrits en deux moitiés (le verrou tenu entre elles).
ECRIVAIN = """
import fcntl, os, sys, time
racine = sys.argv[1]
verrou = open(racine + '/output/.review_pipeline.lock', 'a')
i = 0
while not os.path.exists(racine + '/../arret'):
    fcntl.flock(verrou, fcntl.LOCK_EX)
    fichiers = [open(racine + f'/output/pipeline/reco-{k}.txt', 'w') for k in range(5)]
    for f in fichiers:
        f.write('A' * 500); f.flush()
    time.sleep(0.3)
    for f in fichiers:
        f.write('B' * 500); f.close()
    i += 1
    open(racine + '/../ecrits', 'w').write(str(i))
    fcntl.flock(verrou, fcntl.LOCK_UN)
    time.sleep(0.02)
"""
SECOND = ("import sys, pathlib, tools.common as c\n"
          "try:\n    c.atomic_write_text(pathlib.Path(sys.argv[1]), 'x'); print('passe')\n"
          "except Exception as e:\n    print(type(e).__name__, e)")


def test_is15_chaque_ecriture_apparait_avant_ou_apres_la_copie_jamais_a_moitie_le_second_ecrivain_est_refuse(tmp_path: Path) -> None:
    exiger_linux("sh", "timeout", "cksum", "sed", "flock", "readlink", "rsync", "find", "awk", "basename", "sha256sum")
    banc = Copie(tmp_path)
    ecrivain = subprocess.Popen([sys.executable, "-c", ECRIVAIN, str(banc.racine)])
    try:
        fin = time.monotonic() + 30
        while not (tmp_path / "ecrits").exists() and time.monotonic() < fin:
            time.sleep(0.02)
        assert (tmp_path / "ecrits").exists(), "l'écrivain n'écrit pas"
        r = banc.lancer()
        assert r.returncode == 0, r.stderr
    finally:
        (tmp_path / "arret").touch()
        ecrivain.wait(timeout=DELAI)
    copie = banc.racine / "instantane" / NOUVELLE
    ecrits = sorted((copie / "output/pipeline").glob("reco-*.txt"))
    assert len(ecrits) == 5 and all(f.read_text(encoding="utf-8") == "A" * 500 + "B" * 500 for f in ecrits)
    # un second écrivain, hors tour et sans lancer la chaîne par outil-v2.sh : la garde refuse, et dit le remède
    gardee = Path(__file__).resolve().parents[1] / "src" / "content" / "zz-garde-s7b" / "a.txt"
    assert not gardee.parent.exists()
    env = {k: v for k, v in os.environ.items() if k not in ("RECO_TOUR_VERROU", "PYTHONPATH")} | {"RECO_GARDE_ECRITURE": "1"}
    try:
        s = subprocess.run([sys.executable, "-B", "-c", SECOND, str(gardee)], cwd=gardee.parents[3], env=env, capture_output=True, text=True, timeout=DELAI, check=False)
        assert "EcritureRefusee" in s.stdout and "lancer l'outil par outil-v2.sh" in s.stdout and not gardee.parent.exists(), (s.stdout, s.stderr)
    finally:
        shutil.rmtree(gardee.parent, ignore_errors=True)
    # T2-2 (F6) : ce bloc prouve seulement que `verifier` compare l'empreinte de la ligne de `verif-copie` à celle de RESUME.json, et refuse une autre
    # empreinte réelle (celle de la fixture « gardée », écrite par le vrai `principal`). Il ne prouve pas que `verifier-copie.ts` calcule la bonne
    # empreinte des données : le faux `docker` rend la fixture quelle que soit la copie (écart IS-1, plan § 9) ; cela, c'est le test vitest sur les octets (T1-8)
    vide = tmp_path / "restauration"
    shutil.copytree(copie, vide)
    v = verifier(banc, vide)
    assert (v.returncode, v.stdout.splitlines()[-1]) == (0, f"publication {NUMERO}, empreinte {EMPREINTE}"), (v.stdout, v.stderr)
    autre = verifier(banc, vide, FAUX_VERIF=VERIF_SAINE.replace(EMPREINTE, AUTRE_EMPREINTE))
    assert autre.returncode == 1 and AUTRE_EMPREINTE in autre.stderr and EMPREINTE in autre.stderr, (autre.stdout, autre.stderr)
