"""LIENSC-1 à LIENSC-6 : `deploy/venus-v2/liens-conteneur.sh`, ce que le service `liens` fait dans son conteneur (BV-4b-3, T4 de BV-4b-2 ;
« Q-B4b-2 A » d'Étienne, 9/12/2026) : lire les pages du site en service, sonder leurs liens externes, publier le rapport sous `output/liens`
(PR-SANS-DONNEES, tranche 5 : plus de construction).

Le script est joué sous `sh`, avec le vrai `tools/verifier_liens.py` (F1 : le rapport lu par `bord_contenu.lire_dernier_rapport` est celui que la
sonde écrit). Deux petits serveurs HTTP locaux : le site (son plan et deux pages) et « l'extérieur », qui répond 404 à tout ; le seul réseau est la
boucle locale. `node` est un piège : le script ne doit plus le lancer. Les dossiers du conteneur (`/app`, `/etat`, la sortie) sont ceux d'un dossier
temporaire (`LIENS_APP`, `LIENS_ETAT`, `LIENS_SORTIE`). Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from bord_contenu import lire_dernier_rapport
from test_atelier_commun import DELAI, HOTE, q
from test_sauvegarde_instantane_script import signaux_par_defaut

CONTENEUR = HOTE / "liens-conteneur.sh"
OUTILS = Path(__file__).resolve().parents[1] / "tools"
FAUX_NODE = """#!/bin/sh
echo "$*" >> "$FAUX_NODE_JOURNAL"
exit 1
"""
# Une copie qui échoue à la seconde vers le dossier provisoire : la coupure qui arrive entre deux fichiers du rapport.
FAUX_CP = """#!/bin/sh
for dernier; do :; done
case "$dernier" in
  */.en-cours-*)
    n=$(cat "$FAUX_CP_COMPTE" 2>/dev/null || echo 0)
    echo $((n + 1)) > "$FAUX_CP_COMPTE"
    [ "$n" -lt 1 ] || { echo "cp : disque plein (essai)" >&2; exit 1; } ;;
esac
exec "$REEL_CP" "$@"
"""
# Un renommage qui échoue pour les fichiers que décrit le motif `FAUX_MV_ECHEC` (le rapport `.json`, ou l'état).
FAUX_MV = """#!/bin/sh
for a; do
  case "$a" in $FAUX_MV_ECHEC) echo "mv : renommage impossible (essai)" >&2; exit 1 ;; esac
done
exec "$REEL_MV" "$@"
"""
ETAT_ANCIEN = {"date": "2026-12-01", "morts": []}


def servir(pages: dict[str, tuple[int, str]]) -> Iterator[str]:
    """Un serveur sur la boucle locale qui sert `pages` {chemin: (code, corps)} (lu à chaque requête) ; 404 ailleurs."""

    class Reponses(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            code, corps = pages.get(self.path, (404, ""))
            self.send_response(code)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(corps.encode("utf-8"))

        def log_message(self, *_: object) -> None:  # le serveur d'essai ne parle pas
            pass

    serveur = HTTPServer(("127.0.0.1", 0), Reponses)
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{serveur.server_address[1]}"
    serveur.shutdown()
    serveur.server_close()


@pytest.fixture(scope="module")
def dehors() -> Iterator[str]:
    yield from servir({})


@pytest.fixture
def mort(dehors: str) -> str:
    return f"{dehors}/mort"  # le lien mort qu'une fiche porte


@pytest.fixture
def fabrique(dehors: str) -> str:
    return f"{dehors}/fabrique"  # le lien mort fabriqué à l'affichage : dans aucune fiche


def le_lien(url: str) -> str:
    return f'<html><body><a href="{url}">un lien</a></body></html>'


@pytest.fixture
def pages(mort: str, fabrique: str) -> dict[str, tuple[int, str]]:
    """Le plan porte l'adresse publique : le script le demande à l'adresse du conteneur."""
    public = "https://site-essai.example"
    return {"/sitemap-index.xml": (200, f"<sitemapindex><sitemap><loc>{public}/sitemap-0.xml</loc></sitemap></sitemapindex>"),
            "/sitemap-0.xml": (200, f"<urlset><url><loc>{public}/</loc></url><url><loc>{public}/page/</loc></url></urlset>"),
            "/": (200, le_lien(mort)), "/page/": (200, le_lien(fabrique))}


@pytest.fixture
def site(pages: dict[str, tuple[int, str]]) -> Iterator[str]:
    yield from servir(pages)


class Conteneur:
    def __init__(self, dossier: Path, lien: str, site: str) -> None:
        exiger_linux("sh", "cp", "mv", "mkdir", "basename")
        self.d, self.lien = dossier, lien
        self.app, self.etat, self.sortie = dossier / "app", dossier / "etat", dossier / "sortie"
        recos = self.app / "src/content/recos"
        recos.mkdir(parents=True)
        (self.app / "tools").symlink_to(OUTILS, target_is_directory=True)
        (recos / "reco-a.json").write_text(json.dumps({"id": "reco-a", "links": [{"url": lien}]}), encoding="utf-8", newline="\n")
        (dossier / "bin").mkdir()
        for nom, texte in (("node", FAUX_NODE), ("python3", f'#!/bin/sh\nexec {q(sys.executable)} "$@"\n')):
            (dossier / "bin" / nom).write_text(texte, encoding="utf-8", newline="\n")
            (dossier / "bin" / nom).chmod(0o755)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("RECO_", "FAUX_", "LIENS_"))}
        self.env.update({"PATH": f"{dossier / 'bin'}:{os.environ['PATH']}", "LIENS_APP": str(self.app), "LIENS_ETAT": str(self.etat),
                         "LIENS_SORTIE": str(self.sortie), "SITE_URL": "https://site-essai.example", "RECO_LIENS_SITE": site,
                         "FAUX_NODE_JOURNAL": str(dossier / "node.log"), "PYTHONIOENCODING": "utf-8"})
        self.etat.mkdir()

    def lancer(self, **plus: str) -> subprocess.CompletedProcess[str]:
        r = subprocess.run(["sh", str(CONTENEUR)], env={**self.env, **plus}, capture_output=True, text=True, timeout=DELAI, check=False)
        r.stderr += r.stdout  # un test rouge montre tout ce que le script a dit
        return r

    def contenu(self) -> list[str]:
        """Tout ce que la sortie contient, fichiers cachés et dossiers provisoires compris."""
        return sorted(str(p.relative_to(self.sortie)) for p in self.sortie.rglob("*")) if self.sortie.exists() else []

    def appels_node(self) -> list[str]:
        journal = self.d / "node.log"
        return journal.read_text(encoding="utf-8").splitlines() if journal.exists() else []


@pytest.fixture
def conteneur(tmp_path: Path, mort: str, site: str) -> Conteneur:
    return Conteneur(tmp_path, mort, site)


# --- LIENSC-1 : le succès, sur une vraie sortie de `verifier_liens.py` (F1) --------------------------------------------------

def test_liensc1_la_sonde_lit_le_site_en_service_et_ecrit_un_rapport_que_le_bord_lit(conteneur: Conteneur, mort: str, fabrique: str) -> None:
    """Le lien « fabriqué à l'affichage » (dans aucune fiche) est vu lui aussi ; rien n'est construit."""
    r = conteneur.lancer()
    assert r.returncode == 0, r.stderr
    assert conteneur.appels_node() == []
    rapport = lire_dernier_rapport(conteneur.sortie)
    assert rapport is not None
    assert rapport["morts"] == {mort: {"reponse": "HTTP 404", "recos": ["reco-a"], "pages": ["/"]},
                                fabrique: {"reponse": "HTTP 404", "recos": [], "pages": ["/page/"]}}
    assert (rapport["vivants"], rapport["nouveaux"]) == (0, [fabrique, mort])
    date = rapport["date"]
    assert conteneur.contenu() == ["etat.json", f"liens-{date}.json", f"liens-{date}.md"]
    assert json.loads((conteneur.sortie / "etat.json").read_text(encoding="utf-8"))["morts"] == [fabrique, mort]


def test_liensc1_un_lien_mort_deja_signale_la_semaine_d_avant_n_est_pas_nouveau(conteneur: Conteneur, mort: str, fabrique: str) -> None:
    conteneur.sortie.mkdir()
    (conteneur.sortie / "etat.json").write_text(json.dumps({"date": "2026-12-01", "morts": [mort]}), encoding="utf-8", newline="\n")
    assert conteneur.lancer().returncode == 0
    rapport = lire_dernier_rapport(conteneur.sortie)
    assert rapport is not None and list(rapport["morts"]) == [fabrique, mort] and rapport["nouveaux"] == [fabrique]


# --- LIENSC-2 : rien n'est écrit quand le site ne se lit pas, ou que l'adresse manque ----------------------------------------

@pytest.mark.parametrize("change, message", [
    pytest.param({"/page/": (500, "")}, "1 page(s) sur 2 en erreur, la première : /page/ (HTTP 500)", id="page-en-500"),
    pytest.param({"/sitemap-0.xml": (200, "<urlset></urlset>")}, "plan du site vide", id="plan-vide"),
    pytest.param({"/sitemap-index.xml": (503, "")}, "pas encore de publication", id="avant-la-premiere-publication"),
])
def test_liensc2_un_site_qui_ne_se_lit_pas_en_entier_rend_22_et_ne_laisse_rien(
        conteneur: Conteneur, pages: dict[str, tuple[int, str]], change: dict[str, tuple[int, str]], message: str) -> None:
    """Le 2 de la sonde devient 22 : `liens-v2.sh` garde son propre 2 pour une `RECO_LIENS_BORNE` fausse (revue, constat 5)."""
    pages.update(change)
    r = conteneur.lancer()
    assert r.returncode == 22 and message in r.stderr, r.stderr
    assert conteneur.contenu() == [] and list((conteneur.etat / "rapports").iterdir()) == []


@pytest.mark.parametrize("variable, valeur", [("SITE_URL", ""), ("RECO_LIENS_SITE", ""), ("RECO_LIENS_SITE", "/app/dist")],
                         ids=["adresse-publique-vide", "adresse-a-lire-vide", "adresse-a-lire-qui-n-en-est-pas-une"])
def test_liensc2_une_adresse_qui_manque_rend_23_sans_rien_lire_ni_ecrire(conteneur: Conteneur, variable: str, valeur: str) -> None:
    """Le compose passe `SITE_URL` vide quand `RECO_V2_SITE_URL` manque : sans elle, la sonde prendrait tous les liens pour externes (constat 2).
    Sans `http(s)://`, la sonde prendrait `RECO_LIENS_SITE` pour un dossier construit."""
    sonde_qui_laisse(conteneur, ("md", "json", "etat"))
    r = conteneur.lancer(**{variable: valeur})
    assert r.returncode == 23 and variable in r.stderr, r.stderr
    assert conteneur.contenu() == []


def test_liensc2_une_sonde_qui_rend_0_sans_laisser_ses_trois_fichiers_ne_publie_rien(conteneur: Conteneur) -> None:
    faux = conteneur.d / "bin/python3"
    faux.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8", newline="\n")  # la sonde « réussit » sans rapport ni état
    r = conteneur.lancer()
    assert r.returncode == 21 and "trois fichiers" in r.stderr
    assert conteneur.contenu() == []


# --- LIENSC-3 : la publication est tout ou rien -------------------------------------------------------------------------------

def test_liensc3_une_copie_qui_echoue_entre_deux_fichiers_ne_publie_rien_et_garde_l_ancien_rapport(conteneur: Conteneur) -> None:
    conteneur.sortie.mkdir()
    ancien = conteneur.sortie / "liens-2026-12-01.json"
    ancien.write_text('{"date": "2026-12-01"}', encoding="utf-8", newline="\n")
    faux = conteneur.d / "bin/cp"
    faux.write_text(FAUX_CP, encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    r = conteneur.lancer(REEL_CP=shutil.which("cp") or "/bin/cp", FAUX_CP_COMPTE=str(conteneur.d / "cp.compte"))
    assert r.returncode == 21 and "copie impossible" in r.stderr
    assert conteneur.contenu() == ["liens-2026-12-01.json"]  # ni fichier du nouveau rapport, ni dossier provisoire
    assert ancien.read_text(encoding="utf-8") == '{"date": "2026-12-01"}'


def une_semaine_deja_publiee(conteneur: Conteneur) -> Path:
    """Un rapport et un état de la semaine d'avant sous `output/liens`, et un faux `mv` qui échoue pour `FAUX_MV_ECHEC`. Rend le fichier d'état."""
    conteneur.sortie.mkdir()
    (conteneur.sortie / "liens-2026-12-01.json").write_text(
        json.dumps({"date": "2026-12-01", "morts": {}, "inconnus_par_site": {}, "vivants": 3, "nouveaux": []}), encoding="utf-8", newline="\n")
    etat = conteneur.sortie / "etat.json"
    etat.write_text(json.dumps(ETAT_ANCIEN), encoding="utf-8", newline="\n")
    faux = conteneur.d / "bin/mv"
    faux.write_text(FAUX_MV, encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    return etat


def test_liensc3_un_rapport_json_qui_ne_se_renomme_pas_laisse_l_ancien_etat_et_l_ancien_rapport(conteneur: Conteneur) -> None:
    """Revue, tour 2, constat 3 (décision du 9/12/2026 : le doublon plutôt que la perte) : le rapport `.json` que lit le /bord se renomme avant l'état.
    S'il échoue, l'état publié n'a pas bougé : les morts de la semaine restent « nouveaux » au prochain contrôle (un doublon, aucune perte), et le
    /bord lit encore le rapport de la semaine d'avant."""
    etat = une_semaine_deja_publiee(conteneur)
    r = conteneur.lancer(REEL_MV=shutil.which("mv") or "/bin/mv", FAUX_MV_ECHEC="*/.en-cours-*/liens-*.json")
    assert r.returncode == 21 and "renommage impossible" in r.stderr
    rapport = lire_dernier_rapport(conteneur.sortie)
    assert rapport is not None and rapport["date"] == "2026-12-01"  # le nouveau rapport `.json` n'est pas publié
    assert json.loads(etat.read_text(encoding="utf-8")) == ETAT_ANCIEN  # l'état n'a pas devancé le rapport : pas de mort perdue
    assert [n for n in conteneur.contenu() if n.startswith("liens-") and n != "liens-2026-12-01.json" and n.endswith(".json")] == []


def test_liensc3_un_etat_qui_ne_se_renomme_pas_rend_24_apres_avoir_publie_le_rapport(conteneur: Conteneur, mort: str, fabrique: str) -> None:
    """Revue, tour 2, constat 3 : l'état se renomme en dernier. S'il échoue seul, le rapport est publié (le /bord lit le nouveau) et le code est 24,
    « rapport publié, état non mis à jour » : les morts de la semaine reviendront « nouveaux » au contrôle suivant, ce que `liens-v2.sh` annonce."""
    etat = une_semaine_deja_publiee(conteneur)
    r = conteneur.lancer(REEL_MV=shutil.which("mv") or "/bin/mv", FAUX_MV_ECHEC="*/.en-cours-*/etat.json")
    assert r.returncode == 24 and "renommage impossible" in r.stderr and "état" in r.stderr
    rapport = lire_dernier_rapport(conteneur.sortie)
    assert rapport is not None and rapport["date"] != "2026-12-01" and rapport["nouveaux"] == [fabrique, mort]  # le nouveau rapport est publié
    assert json.loads(etat.read_text(encoding="utf-8")) == ETAT_ANCIEN  # l'état de la semaine d'avant reste
    assert [n for n in conteneur.contenu() if ".en-cours" in n] == []


def test_liensc3_les_restes_d_un_passage_coupe_sont_effaces_au_passage_suivant(conteneur: Conteneur) -> None:
    reste = conteneur.sortie / ".en-cours-999"
    reste.mkdir(parents=True)
    (reste / "etat.json").write_text("{}", encoding="utf-8", newline="\n")
    assert conteneur.lancer().returncode == 0
    assert [n for n in conteneur.contenu() if ".en-cours" in n] == []


# --- LIENSC-4 : les sorties que le succès ne joue pas (BV-4b-3, mutations P76, P80, P81, P88, P90 à P92, P94 survivantes) -----------

def sonde_qui_laisse(conteneur: Conteneur, fichiers: tuple[str, ...], rc: int = 0) -> None:
    """Un `python3` qui tient lieu de sonde : il écrit seulement `fichiers` (parmi `md`, `json`, `etat`), puis rend `rc`."""
    chemins = {"md": conteneur.etat / "rapports/liens-2026-12-07.md", "json": conteneur.etat / "rapports/liens-2026-12-07.json",
               "etat": conteneur.etat / "etat.json"}
    corps = "".join(f"printf '{{}}' > {q(str(chemins[f]))}\n" for f in fichiers)
    faux = conteneur.d / "bin/python3"
    faux.write_text(f"#!/bin/sh\n{corps}exit {rc}\n", encoding="utf-8", newline="\n")


def test_liensc4_la_sonde_garde_son_message_sur_la_sortie_au_lieu_de_l_envoyer_a_matrix(conteneur: Conteneur) -> None:
    """Le /bord porte le signal (`--notifier none`) : avec `matrix`, la sonde enverrait son message et ne l'afficherait plus."""
    r = conteneur.lancer()
    assert r.returncode == 0, r.stderr
    # Le message imprimé seul sur sa ligne (la sortie du script, stdout de la sonde comprise). Avec `matrix`, il ne passe plus que par le
    # journal (« Notification : … ») ou par l'avertissement des identifiants manquants : un simple `in` le trouvait encore (P81).
    assert "🔗 2 lien(s) mort(s) depuis la dernière vérification :" in r.stderr.splitlines()
    assert "Notification :" not in r.stderr and "notification désactivée" not in r.stderr


@pytest.mark.parametrize("rc", [1, 3])
def test_liensc4_une_sonde_en_echec_qui_a_laisse_ses_trois_fichiers_rend_son_code_et_ne_publie_rien(conteneur: Conteneur, rc: int) -> None:
    sonde_qui_laisse(conteneur, ("md", "json", "etat"), rc)
    r = conteneur.lancer()
    assert r.returncode == rc and f"la sonde rend {rc}" in r.stderr
    assert conteneur.contenu() == []


@pytest.mark.parametrize("manque", ["md", "json", "etat"], ids=["rapport-lisible", "rapport-json", "etat"])
def test_liensc4_un_seul_des_trois_fichiers_manquant_est_dit_avant_toute_copie(conteneur: Conteneur, manque: str) -> None:
    """Sans la vérification de chacun, le `cp` qui suit échouerait aussi (21, rien de publié) mais dirait « copie impossible » : le journal ne
    dirait plus que la sonde n'a pas laissé ses trois fichiers."""
    sonde_qui_laisse(conteneur, tuple(f for f in ("md", "json", "etat") if f != manque))
    r = conteneur.lancer()
    assert r.returncode == 21 and "trois fichiers" in r.stderr and "copie impossible" not in r.stderr
    assert conteneur.contenu() == []


def test_liensc4_un_etat_precedent_qui_ne_se_copie_pas_rend_21_sans_lancer_la_sonde(conteneur: Conteneur) -> None:
    conteneur.sortie.mkdir()
    (conteneur.sortie / "etat.json").write_text(json.dumps(ETAT_ANCIEN), encoding="utf-8", newline="\n")
    faux = conteneur.d / "bin/cp"
    faux.write_text("#!/bin/sh\necho 'cp : échec (essai)' >&2\nexit 1\n", encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    r = conteneur.lancer()
    assert r.returncode == 21 and "l'état précédent ne se copie pas" in r.stderr
    assert conteneur.contenu() == ["etat.json"] and list((conteneur.etat / "rapports").iterdir()) == []  # l'ancien état seul, aucune sonde


def test_liensc4_un_dossier_provisoire_impossible_a_creer_rend_21_et_ne_publie_rien(conteneur: Conteneur) -> None:
    faux = conteneur.d / "bin/mkdir"
    faux.write_text(f'#!/bin/sh\nfor dernier; do :; done\ncase "$dernier" in */.en-cours-*) echo "mkdir : impossible (essai)" >&2; exit 1 ;; esac\n'
                    f'exec {q(shutil.which("mkdir") or "/bin/mkdir")} "$@"\n', encoding="utf-8", newline="\n")
    faux.chmod(0o755)
    r = conteneur.lancer()
    assert r.returncode == 21
    assert conteneur.contenu() == []


@pytest.mark.parametrize("nom, code", [("HUP", 129), ("INT", 130), ("TERM", 143)])
def test_liensc4_un_signal_recu_pendant_la_sonde_sort_avec_128_plus_son_numero_sans_rien_publier(conteneur: Conteneur, nom: str, code: int) -> None:
    """Un shell ne traite un signal qu'à la fin de la commande en cours : le faux `python3` l'envoie à son père (le script) puis rend 0, le piège joue
    au retour de la sonde. Le script lancé dans `signaux_par_defaut` capte HUP et INT, comme sous `docker stop` ou une crontab."""
    sonde_qui_laisse(conteneur, ("md", "json", "etat"))
    faux = conteneur.d / "bin/python3"
    faux.write_text(faux.read_text(encoding="utf-8").replace("exit 0", f"kill -s {nom} $PPID\nexit 0"), encoding="utf-8", newline="\n")
    with signaux_par_defaut():
        r = conteneur.lancer()
    assert r.returncode == code
    assert conteneur.contenu() == []
