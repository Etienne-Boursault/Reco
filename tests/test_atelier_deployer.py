"""DEP-1 à DEP-5 : `deploy/venus-v2/deployer-v2.sh <commit>` (PR-ATELIER, plan du 25/11/2026, tranche C3b ; § 3.1, remarque 31 ; § 3.4, ligne du
déploiement ; ATELIER-D23, F17 ; § 11, « Après B1b »). Le banc (`atelier_deployer_banc.py`) donne un dépôt nu de deux commits (vrai `git`),
un faux `docker` qui note ce que l'hôte voit à chaque appel, de vrais `flock`, et `RECO_HORAIRE_MAINTENANT` (F15) ; chaque mutation du
script nomme le test qui doit rougir (colonne « Mutation » du plan). Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import os
import signal
import subprocess
import time
from pathlib import Path

import pytest
import yaml

from atelier_deployer_banc import DEPLOYER, Depot, nouveau_depot
from atelier_linux import exiger_linux, sans_root
from atelier_tour_banc import MIDI, verrou_tenu
from test_atelier_commun import CRONTAB_V1

RACINE = Path(__file__).resolve().parents[1]
COMPOSE = RACINE / "deploy/venus-v2/compose.yml"
CERTIFICAT = RACINE / "deploy/venus/certificat-relecture.sh"

VENDREDI_11H05 = "2026-11-27T11:05:00+01:00"  # dans la fenêtre du vendredi de la V1 (*/10 11-16)


@pytest.fixture
def depot(tmp_path: Path) -> Depot:
    d = nouveau_depot(tmp_path)
    d.base["RECO_HORAIRE_MAINTENANT"] = MIDI  # 80 min avant le prochain tour de la V1 : la marge de 25 min tient
    return d


def montee(commit: str, courant: str = "ancienne", option: str = "") -> str:
    """L'appel de `up -d` : la version vient de l'environnement, `.env` garde l'ancienne jusqu'au succès (T1-12)."""
    return (f"compose up -d{option} [avant] version={commit[:12]} env=ancienne courant={courant} extrait=oui l2=tenu l3=tenu "
            f"cwd=hote/{commit[:12]}/deploy/venus-v2")


def rien_fait(d: Depot, avant: str) -> None:
    """Rien d'écrit : aucun appel à `docker`, `.env` et lien inchangés, pas de contexte laissé, pas de dossier extrait."""
    assert d.appels() == []
    assert d.env_texte() == avant
    assert (d.racine / "hote/courant").readlink() == Path("ancienne")
    assert sorted(p.name for p in (d.racine / "hote").iterdir()) == ["ancienne", "courant"]
    assert list(d.tmp.iterdir()) == []


# --- DEP-1 : la commande, dans l'ordre ---------------------------------------------------------------------------------

def test_dep1_construit_les_trois_images_a_l_etiquette_sha12_ecrit_la_version_puis_relance_sous_l2_et_l3(depot: Depot) -> None:
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    assert depot.appels() == [*depot.construction(depot.commit_a), montee(depot.commit_a)]
    assert depot.env_texte() == avant.replace("RECO_V2_VERSION=ancienne\n", "") + f"RECO_V2_VERSION={depot.commit_a[:12]}\n"
    assert list(depot.tmp.iterdir()) == []  # le contexte de construction est effacé


def test_dep1_un_commit_abrege_se_resout_et_donne_la_meme_version(depot: Depot) -> None:
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_b[:7])
    assert r.returncode == 0, r.stderr
    assert depot.appels() == [*depot.construction(depot.commit_b, "racine B"), montee(depot.commit_b)]
    assert depot.env_texte() == avant.replace("RECO_V2_VERSION=ancienne\n", "") + f"RECO_V2_VERSION={depot.commit_b[:12]}\n"  # 12 signes, pas les 7 donnés


def test_dep1_l_env_est_remplace_par_renommage_et_garde_son_mode(depot: Depot) -> None:
    ancien = depot.racine / ".env"
    inode, mode = ancien.stat().st_ino, ancien.stat().st_mode & 0o777
    depot.lancer(depot.commit_a)
    assert ancien.stat().st_ino != inode  # remplacé, jamais réécrit en place
    assert ancien.stat().st_mode & 0o777 == mode == 0o640
    assert sorted(p.name for p in depot.racine.iterdir() if p.name.startswith(".env")) == [".env"]


def test_dep1_un_commit_absent_du_depot_nu_refuse_3_sans_rien_faire(depot: Depot) -> None:
    avant = depot.env_texte()
    r = depot.lancer("0" * 40)
    assert r.returncode == 3
    assert f"refus, le commit {'0' * 40} n'est pas dans le dépôt nu {depot.depot}" in r.stderr
    rien_fait(depot, avant)


@pytest.mark.parametrize("args", [(), ("abcdef0", "abcdef0"), ("--help",), ("ABCDEF0",), ("abcde",), ("a" * 41,), ("",)],
                         ids=["aucun", "deux", "option", "majuscules", "trop-court", "trop-long", "vide"])
def test_dep1_un_usage_faux_refuse_2_sans_rien_faire(depot: Depot, args: tuple[str, ...]) -> None:
    avant = depot.env_texte()
    r = depot.lancer(*args)
    assert r.returncode == 2 and "usage : deployer-v2.sh <commit>" in r.stderr
    rien_fait(depot, avant)


@pytest.mark.parametrize("nom", ["RECO_V2_NODE_EMPREINTE", "RECO_V2_SITE_URL", "RECO_V2_BASE"])
def test_dep1_une_valeur_de_construction_absente_refuse_3_en_la_nommant(depot: Depot, nom: str) -> None:
    depot.ecrire_env(**{nom: ""})
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and f"refus, {nom} manque" in r.stderr
    rien_fait(depot, avant)


def test_dep1_un_env_absent_refuse_3_en_le_nommant(depot: Depot) -> None:
    (depot.racine / ".env").unlink()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and f"refus, {depot.racine}/.env est absent" in r.stderr and depot.appels() == []


def test_dep1_une_valeur_de_construction_peut_venir_de_l_environnement_plutot_que_de_l_env(depot: Depot) -> None:
    depot.ecrire_env(RECO_V2_SITE_URL="")
    r = depot.lancer(depot.commit_a, RECO_V2_SITE_URL="https://autre.test")
    assert r.returncode == 0, r.stderr
    assert "--build-arg SITE_URL=https://autre.test --build-arg VERSION=" in depot.appels()[4]


def test_dep1_dans_une_fenetre_de_la_v1_refuse_3_sans_rien_faire(depot: Depot) -> None:
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, RECO_HORAIRE_MAINTENANT=VENDREDI_11H05)
    assert r.returncode == 3 and "deployer-v2 : refus, une fenêtre de la V1 est ouverte" in r.stderr
    rien_fait(depot, avant)


def test_dep1_trop_pres_de_la_v1_refuse_3_la_marge_du_deploiement_est_de_25_min(depot: Depot) -> None:
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, RECO_HORAIRE_MAINTENANT="2026-11-25T13:45:00+01:00")  # la V1 repasse dans 20 min
    assert r.returncode == 3 and "trop près de la V1 : deployer (marge 25 min" in r.stderr
    rien_fait(depot, avant)


# --- DEP-2 : une construction ou un `up` en échec ------------------------------------------------------------------------

@pytest.mark.parametrize("mot, image, construites", [("chaine", "reco-v2-chaine", 1), ("publieur", "reco-v2-publieur", 2),
                                                    ("service", "reco-v2-site", 3)])
def test_dep2_une_construction_en_echec_laisse_l_env_et_ne_redemarre_rien(depot: Depot, mot: str, image: str, construites: int) -> None:
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, FAUX_ECHEC=mot)
    assert r.returncode == 5
    assert f"la construction de l'image {image}:{depot.commit_a[:12]} a échoué (code 1) : rien n'a été changé" in r.stderr
    assert len([a for a in depot.appels() if a.startswith("build ")]) == construites
    assert not any(a.startswith("compose ") for a in depot.appels())
    assert depot.env_texte() == avant
    assert (depot.racine / "hote/courant").readlink() == Path("ancienne") and not (depot.racine / "hote" / depot.commit_a[:12]).exists()
    assert list(depot.tmp.iterdir()) == []


def test_dep2_un_up_en_echec_rend_5_laisse_l_env_et_le_lien_inchanges_les_scripts_restent_ceux_de_l_ancienne_version(depot: Depot) -> None:
    """T1-12 : la version n'est écrite dans `.env` qu'après le succès de `up -d`, sinon les scripts de l'ancienne version
    (`hote/courant`) tourneraient, tour après tour, sur les images de la nouvelle."""
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, FAUX_ECHEC="up")
    assert r.returncode == 5
    assert "« docker compose up -d » a échoué (code 1) : RECO_V2_VERSION n'est pas écrite, hote/courant n'a pas changé" in r.stderr
    assert f"relancer deployer-v2.sh {depot.commit_a}" in r.stderr
    assert depot.env_texte() == avant
    assert (depot.racine / "hote/courant").readlink() == Path("ancienne")


def test_dep2_une_version_qui_ne_s_ecrit_pas_apres_un_up_reussi_rend_5_en_disant_que_les_services_tournent(depot: Depot) -> None:
    sans_root()
    avant = depot.env_texte()
    try:  # le faux `docker` fige la racine à la fin de `up -d` : le renommage de `.env` échoue
        r = depot.lancer(depot.commit_a, FAUX_FIGER=str(depot.racine))
    finally:
        depot.racine.chmod(0o755)
    s = depot.commit_a[:12]
    assert r.returncode == 5
    assert f"RECO_V2_VERSION n'a pas pu être écrite dans {depot.racine}/.env : les services tournent déjà sur {s}" in r.stderr
    assert f"relancer deployer-v2.sh {depot.commit_a}" in r.stderr
    assert montee(depot.commit_a) in depot.appels()
    assert depot.env_texte() == avant and (depot.racine / "hote/courant").readlink() == Path("ancienne")


# --- DEP-3 : les scripts de l'hôte, puis le lien en dernier ---------------------------------------------------------------

def test_dep3_les_scripts_de_l_hote_sont_ceux_du_commit_demande_et_rien_d_autre(depot: Depot) -> None:
    depot.lancer(depot.commit_b)
    hote = depot.racine / "hote" / depot.commit_b[:12]
    assert sorted(str(p.relative_to(hote)) for p in hote.rglob("*") if p.is_file() or p.is_symlink()) == [
        "deploy/venus-v2/.env", "deploy/venus-v2/compose.yml", "deploy/venus-v2/marque"]
    assert (hote / "deploy/venus-v2/marque").read_text(encoding="utf-8") == "hote B\n"
    assert (hote / "deploy/venus-v2/compose.yml").read_text(encoding="utf-8") == "name: B\n"
    assert (hote / "deploy/venus-v2/.env").readlink() == depot.racine / ".env"  # `docker compose` lancé depuis ce dossier lit le `.env`


def test_dep3_le_lien_courant_est_change_en_dernier_vers_le_dossier_relatif_et_l_ancien_reste(depot: Depot) -> None:
    depot.lancer(depot.commit_a)
    assert montee(depot.commit_a) in depot.appels()  # `up` voit l'ancien lien et les scripts déjà extraits
    assert (depot.racine / "hote/courant").readlink() == Path(depot.commit_a[:12])
    assert (depot.racine / "hote/ancienne/x").is_dir()


def test_dep3_un_second_deploiement_du_meme_commit_remplace_le_dossier_extrait(depot: Depot) -> None:
    perime = depot.racine / "hote" / depot.commit_a[:12] / "deploy/venus-v2/perime.sh"
    perime.parent.mkdir(parents=True)
    perime.write_text("vieux\n", encoding="utf-8", newline="\n")
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    assert not perime.exists() and (perime.parent / "marque").read_text(encoding="utf-8") == "hote A\n"


# --- DEP-4 : L2 puis L3, attendus (remarque 31) ----------------------------------------------------------------------------

def test_dep4_l3_tenu_par_une_etape_le_deploiement_attend_et_rien_ne_part_avant_sa_fin(depot: Depot) -> None:
    temoin = depot.d / "temoin"
    with verrou_tenu(depot.racine / "verrous/etape.lock", 2, f": > {temoin}"):
        r = depot.lancer(depot.commit_a, FAUX_TEMOIN=str(temoin), RECO_V2_DEPLOIEMENT_ATTENTE="40")
    assert r.returncode == 0, r.stderr
    assert len(depot.appels()) == 7 and all(" [apres]" in a or a.startswith("contexte ") for a in depot.appels())


def test_dep4_l2_tenu_par_un_tour_le_deploiement_attend_sa_fin(depot: Depot) -> None:
    temoin = depot.d / "temoin"
    with verrou_tenu(depot.racine / "verrous/tour.lock", 2, f": > {temoin}"):
        r = depot.lancer(depot.commit_a, FAUX_TEMOIN=str(temoin), RECO_V2_DEPLOIEMENT_ATTENTE="40")
    assert r.returncode == 0, r.stderr
    assert len(depot.appels()) == 7 and all(" [apres]" in a or a.startswith("contexte ") for a in depot.appels())


def flock_sur(pid: int, fichier: str) -> bool:
    """Vrai quand un `flock` fils de `pid` tient ouvert `fichier` : le descripteur du verrou qu'il attend (la ligne de commande ne nomme que son numéro)."""
    fils = subprocess.run(["pgrep", "-P", str(pid), "-x", "flock"], capture_output=True, text=True, check=False).stdout.split()
    for f in fils:
        try:
            if any(os.readlink(f"/proc/{f}/fd/{d}").endswith(fichier) for d in os.listdir(f"/proc/{f}/fd")):
                return True
        except OSError:  # le `flock` est mort entre `pgrep` et la lecture
            continue
    return False


@pytest.mark.parametrize("verrou", ["tour", "etape"])  # L2 puis L3 : les deux attentes sont un `flock` en fond
def test_dep4_un_signal_pendant_l_attente_d_un_verrou_rend_la_main_sans_laisser_de_flock(depot: Depot, verrou: str) -> None:
    # T1-9 : un `flock` laissé en attente garde ouverte la sortie de l'appelant (un `ssh`, un `tee`) jusqu'à la fin de son attente (60 s ici)
    with verrou_tenu(depot.racine / f"verrous/{verrou}.lock"):
        (depot.d / "docker.log").unlink(missing_ok=True)
        p = subprocess.Popen(["sh", str(DEPLOYER), depot.commit_a], env=depot.env(RECO_V2_DEPLOIEMENT_ATTENTE="60"),
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        fin = time.monotonic() + 30
        while not flock_sur(p.pid, f"verrous/{verrou}.lock") and p.poll() is None and time.monotonic() < fin:
            time.sleep(0.02)  # T2-4 : le `flock` de CE verrou, pas celui de L2 qui naît et meurt en une milliseconde quand L2 est libre
        assert p.poll() is None, "le script a fini sans attendre le verrou"
        p.send_signal(signal.SIGTERM)
        _, err = p.communicate(timeout=20)  # TimeoutExpired : le `flock` orphelin tient la sortie
    assert p.returncode == 143, err
    assert depot.appels() == []


@pytest.mark.parametrize("verrou, texte", [("etape", "le verrou des étapes est resté pris au-delà de l'attente de 1 s"),
                                          ("tour", "le verrou du tour est resté pris pendant 1 s")])
def test_dep4_un_verrou_pris_au_dela_de_l_attente_refuse_75_sans_rien_faire(depot: Depot, verrou: str, texte: str) -> None:
    avant = depot.env_texte()
    with verrou_tenu(depot.racine / f"verrous/{verrou}.lock"):
        r = depot.lancer(depot.commit_a, RECO_V2_DEPLOIEMENT_ATTENTE="1")
    assert r.returncode == 75 and f"deployer-v2 : {texte} : rien n'a été fait" in r.stderr
    rien_fait(depot, avant)


def test_dep4_une_attente_de_0_n_attend_pas_du_tout_l3(depot: Depot) -> None:
    with verrou_tenu(depot.racine / "verrous/etape.lock"):
        r = depot.lancer(depot.commit_a, RECO_V2_DEPLOIEMENT_ATTENTE="0")
    assert r.returncode == 75 and "le verrou des étapes est resté pris au-delà de l'attente de 0 s" in r.stderr


def test_dep4_une_attente_illisible_refuse_3(depot: Depot) -> None:
    r = depot.lancer(depot.commit_a, RECO_V2_DEPLOIEMENT_ATTENTE="longtemps")
    assert r.returncode == 3 and "RECO_V2_DEPLOIEMENT_ATTENTE" in r.stderr and depot.appels() == []


# --- DEP-5 : où est la clé, qui peut lire les secrets (D23, F17) --------------------------------------------------------

@pytest.mark.parametrize("chemin", ["docker/reco-v2/cle", "docker", "autre/../docker/reco-v2/cle"],
                         ids=["dessous", "le-dossier-meme", "par-un-point-point"])
def test_dep5_un_dossier_de_cle_sous_docker_refuse_3_avant_toute_ecriture(depot: Depot, chemin: str) -> None:
    (depot.home / "autre").mkdir()
    cible = depot.home / "docker/reco-v2/cle"
    cible.parent.mkdir(parents=True)
    depot.cle.rename(cible)
    depot.ecrire_env(RECO_V2_CLE_DOSSIER=str(depot.home / chemin))
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3
    assert f"refus, RECO_V2_CLE_DOSSIER ({depot.home / chemin}) est sous {depot.home}/docker, que l'archive nocturne emporte" in r.stderr
    assert "le placer hors de ce dossier" in r.stderr
    rien_fait(depot, avant)


def test_dep5_un_dossier_voisin_dont_le_nom_commence_comme_docker_est_accepte(depot: Depot) -> None:
    voisin = depot.home / "docker-cle"
    depot.cle.rename(voisin)
    depot.ecrire_env(RECO_V2_CLE_DOSSIER=str(voisin))
    assert depot.lancer(depot.commit_a).returncode == 0


@pytest.mark.parametrize("fichier, mode", [("cle/cle-venus", 0o640), ("cle/phrase-venus", 0o604), ("racine/tls/relecture-cle.pem", 0o660),
                                          ("cle/cle-venus", 0o777), ("cle/phrase-venus", 0o644)])
def test_dep5_un_secret_lisible_par_le_groupe_ou_les_autres_refuse_3_avec_le_fichier_et_le_remede(depot: Depot, fichier: str, mode: int) -> None:
    sans_root()
    cible = depot.d / fichier
    cible.chmod(mode)
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3
    assert f"refus, {cible} est lisible par le groupe ou les autres (mode {mode:o}) : chmod 600 {cible}" in r.stderr
    rien_fait(depot, avant)


def test_dep5_les_fichiers_en_cause_sont_tous_nommes(depot: Depot) -> None:
    sans_root()
    (depot.cle / "cle-venus").chmod(0o644)
    (depot.cle / "phrase-venus").chmod(0o640)
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3
    assert f"{depot.cle}/cle-venus est lisible" in r.stderr and f"{depot.cle}/phrase-venus est lisible" in r.stderr


@pytest.mark.parametrize("nom", ["cle-venus", "phrase-venus"])
def test_dep5_une_cle_ou_une_phrase_absente_refuse_3_en_la_nommant(depot: Depot, nom: str) -> None:
    (depot.cle / nom).unlink()
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and f"refus, {depot.cle}/{nom} est absent : le créer avant de déployer" in r.stderr
    rien_fait(depot, avant)


def test_dep5_la_cle_tls_absente_ne_bloque_pas_le_premier_deploiement(depot: Depot) -> None:
    exiger_linux("sh")
    (depot.racine / "tls/relecture-cle.pem").unlink()
    assert depot.lancer(depot.commit_a).returncode == 0


def test_dep5_un_dossier_de_cle_absent_de_l_env_refuse_3_en_le_nommant(depot: Depot) -> None:
    depot.ecrire_env(RECO_V2_CLE_DOSSIER="")
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and "refus, RECO_V2_CLE_DOSSIER manque" in r.stderr
    rien_fait(depot, avant)


# --- Revue 1, lot B : T1-4, T1-5, T1-6, T1-11, T1-14, T1-18 -------------------------------------------------------------

def test_t14_la_cle_tls_controlee_est_celle_que_lit_le_compose_et_qu_ecrit_le_script_du_certificat(depot: Depot) -> None:
    """Un seul nom pour la clé TLS de la relecture : celui du `compose`, qui est celui de `certificat-relecture.sh`."""
    sans_root()
    nom = Path(yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))["services"]["review"]["environment"]["RECO_RELECTURE_CLE_TLS"]).name
    assert nom == "relecture-cle.pem"
    assert f'mv "$tmp/relecture.pem" "$tmp/{nom}" "$tmp/autorite.pem" "$sortie/"' in CERTIFICAT.read_text(encoding="utf-8")
    cible = depot.racine / "tls" / nom
    cible.chmod(0o644)  # `cp` sans `-p` d'une sortie du script, telle quelle
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and f"refus, {cible} est lisible par le groupe ou les autres (mode 644) : chmod 600 {cible}" in r.stderr


def test_t14_toute_cle_pem_du_dossier_tls_est_controlee_meme_celle_de_l_autorite(depot: Depot) -> None:
    sans_root()
    autre = depot.racine / "tls/autorite-cle.pem"
    autre.write_text("secret d'essai\n", encoding="utf-8", newline="\n")
    autre.chmod(0o640)
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3 and f"refus, {autre} est lisible par le groupe ou les autres (mode 640)" in r.stderr
    assert depot.appels() == []


@pytest.mark.parametrize("ou", ["env", "dotenv"])
def test_t15_une_relecture_absente_ne_demarre_pas_le_service_review(depot: Depot, ou: str) -> None:
    """N-1 : `RECO_V2_RELECTURE=absente` (l'environnement, ou à défaut `.env`) : `up -d` ne relance pas `review`."""
    if ou == "dotenv":
        depot.ecrire_env(RECO_V2_RELECTURE="absente")
        r = depot.lancer(depot.commit_a)
    else:
        r = depot.lancer(depot.commit_a, RECO_V2_RELECTURE="absente")
    assert r.returncode == 0, r.stderr
    assert depot.appels() == [*depot.construction(depot.commit_a), montee(depot.commit_a, option=" --scale review=0")]


def test_t15_une_relecture_lancee_ou_sans_valeur_demarre_tous_les_services(depot: Depot) -> None:
    assert depot.lancer(depot.commit_a, RECO_V2_RELECTURE="lancee").returncode == 0
    assert depot.appels()[-1] == montee(depot.commit_a)


def test_t16_un_dossier_de_cle_de_l_env_sous_docker_refuse_meme_si_l_environnement_en_designe_un_autre(depot: Depot) -> None:
    """D23, F17 : le dossier jugé est celui que montent les commandes de la crontab, donc celui de `.env`."""
    mauvais = depot.home / "docker/reco-v2/cle"
    mauvais.parent.mkdir(parents=True)
    depot.ecrire_env(RECO_V2_CLE_DOSSIER=str(mauvais))
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, RECO_V2_CLE_DOSSIER=str(depot.cle))
    assert r.returncode == 3
    assert (f"refus, RECO_V2_CLE_DOSSIER : l'environnement ({depot.cle}) et {depot.racine}/.env ({mauvais}) diffèrent : "
            "les commandes de la crontab lisent .env") in r.stderr
    rien_fait(depot, avant)


def test_t16_un_dossier_de_cle_de_l_environnement_different_de_celui_de_l_env_conforme_refuse_3_sans_rien_faire(depot: Depot) -> None:
    """Le `.env` est conforme : seule la divergence avec l'environnement refuse (elle seule met le refus, pas un autre contrôle)."""
    autre = depot.home / "autre-cle"
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, RECO_V2_CLE_DOSSIER=str(autre))
    assert r.returncode == 3
    assert f"refus, RECO_V2_CLE_DOSSIER : l'environnement ({autre}) et {depot.racine}/.env ({depot.cle}) diffèrent" in r.stderr
    rien_fait(depot, avant)


def test_t16_un_dossier_de_cle_de_l_environnement_identique_a_celui_de_l_env_passe(depot: Depot) -> None:
    assert depot.lancer(depot.commit_a, RECO_V2_CLE_DOSSIER=str(depot.cle)).returncode == 0


def test_t16_un_dossier_de_cle_pose_seulement_dans_l_environnement_refuse_3_il_manque_dans_l_env(depot: Depot) -> None:
    depot.ecrire_env(RECO_V2_CLE_DOSSIER="")
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, RECO_V2_CLE_DOSSIER=str(depot.cle))
    assert r.returncode == 3  # T2-5 : le message ne renvoie plus à l'environnement, qui ne suffit pas
    assert f"refus, RECO_V2_CLE_DOSSIER manque : le poser dans {depot.racine / '.env'} (l'environnement seul ne suffit pas)" in r.stderr
    rien_fait(depot, avant)


def test_t23_une_crontab_de_la_v1_changee_ne_bloque_pas_le_deploiement_qui_apporte_le_nouvel_horaire(depot: Depot) -> None:
    """Revue 2, T2-3 : le remède à l'alerte T0 est un nouveau `horaire.py`, donc un déploiement ; `outil-v2.sh` et `reconcilier-v2.sh`
    refusent toujours (leurs tests T2-3)."""
    (depot.d / "crontab").write_text(CRONTAB_V1.replace("5 */2 * * *", "35 */2 * * *"), encoding="utf-8", newline="\n")
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    assert depot.appels()[-1] == montee(depot.commit_a)


@pytest.mark.parametrize("mode", [0o750, 0o705, 0o755])
def test_s1_le_dossier_tls_ouvert_au_groupe_ou_aux_autres_refuse_3_avec_chmod_700(depot: Depot, mode: int) -> None:
    """Plan, ligne de `tls/` et ATELIER-D24 : le dossier en 700 ; même contrôle et même remède que celui de la clé de venus (T1-18)."""
    tls = depot.racine / "tls"
    tls.chmod(mode)
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3
    assert f"refus, {tls} est lisible par le groupe ou les autres (mode {mode:o}) : chmod 700 {tls}" in r.stderr
    rien_fait(depot, avant)


def test_s1_sans_dossier_tls_le_premier_deploiement_passe(depot: Depot) -> None:
    (depot.racine / "tls/relecture-cle.pem").unlink()
    (depot.racine / "tls").rmdir()
    assert depot.lancer(depot.commit_a).returncode == 0


@pytest.mark.parametrize("mode", [0o755, 0o750, 0o705])
def test_t118_un_dossier_de_cle_ouvert_au_groupe_ou_aux_autres_refuse_3_avec_chmod_700(depot: Depot, mode: int) -> None:
    depot.cle.chmod(mode)
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 3
    assert f"refus, {depot.cle} est lisible par le groupe ou les autres (mode {mode:o}) : chmod 700 {depot.cle}" in r.stderr
    rien_fait(depot, avant)


def test_t111_redeployer_la_version_en_service_ne_touche_pas_a_son_dossier(depot: Depot) -> None:
    """DEP-3 : `hote/courant` désigne toujours un dossier complet ; le dossier en service n'est ni effacé ni recréé."""
    s = depot.commit_a[:12]
    en_service = depot.racine / "hote" / s / "deploy/venus-v2"
    en_service.mkdir(parents=True)
    (en_service / "marque").write_text("hote A\n", encoding="utf-8", newline="\n")
    (en_service / "temoin").write_text("pas effacé\n", encoding="utf-8", newline="\n")
    (en_service / ".env").symlink_to(depot.racine / ".env")  # comme l'a laissé le déploiement qui l'a mis en service
    (depot.racine / "hote/courant").unlink()
    (depot.racine / "hote/courant").symlink_to(s)
    r = depot.lancer(depot.commit_a)
    assert r.returncode == 0, r.stderr
    assert (en_service / "temoin").read_text(encoding="utf-8") == "pas effacé\n"
    assert depot.appels()[-1] == montee(depot.commit_a, courant=s)
    assert (depot.racine / "hote/courant").readlink() == Path(s)


@pytest.mark.parametrize("attente", ["0900", "08", "00", "01"])
def test_t114_une_attente_avec_un_zero_en_tete_refuse_3_avant_toute_ecriture(depot: Depot, attente: str) -> None:
    """L'arithmétique du shell lirait « 0900 » en octal et s'arrêterait, L2 tenu."""
    avant = depot.env_texte()
    r = depot.lancer(depot.commit_a, RECO_V2_DEPLOIEMENT_ATTENTE=attente)
    assert r.returncode == 3 and f"RECO_V2_DEPLOIEMENT_ATTENTE : « {attente} » n'est pas un nombre de secondes" in r.stderr
    rien_fait(depot, avant)
