"""Le déploiement relance l'application restée en panne après une construction réussie.

Le 2/1/2027, sur deux constructions bonnes, le site est resté sept minutes en 503 « configuration », puis a
répondu sans dire son commit : un redémarrage a suffi les deux fois. Ces tests jouent les vraies étapes de `deploy.yml`, avec un faux `curl` et un faux
`sleep` : ni réseau, ni attente.
"""
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

RACINE = Path(__file__).resolve().parent.parent
COMMIT = "0123456789abcdef0123456789abcdef01234567"

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="étapes jouées par le bash de GitHub (Linux)")

# Chaque appel est noté. Le site répond selon EN_LIGNE : « apres » attend une relance acceptée, et
# « version-apres » répond sans version en l'attendant ; « autre » sert un autre commit et rate une
# lecture sur trois. Avant la lecture DEPUIS, il sert un autre commit. TRAVAUX donne, appel après appel,
# l'état du travail le plus récent, et ANCIEN celui du précédent. L'API rend les codes de CODES_RELANCE l'un après
# l'autre, puis le dernier ; 000 est une liaison coupée.
FAUX_CURL = r"""#!/bin/sh
echo "$*" >> "$JOURNAL"
case "$*" in
  *actions/restart*)
    n=$(grep -c actions/restart "$JOURNAL")
    code=$(echo "$CODES_RELANCE" | cut -d' ' -f"$n")
    [ -n "$code" ] || code=${CODES_RELANCE##* }
    printf '%s' "$code"
    [ "$code" != 200 ] || touch "$JOURNAL.relance"
    [ "$code" != 000 ] || exit 28 ;;
  *actions/build*)
    printf '{"data":{"log_stream":{"token":"jeton-de-flux"}}}' > reponse.json
    printf 200 ;;
  */jobs*)
    n=$(grep -c /jobs "$JOURNAL")
    etat=$(echo "$TRAVAUX" | cut -d' ' -f"$n")
    [ -n "$etat" ] || etat=${TRAVAUX##* }
    [ "$etat" != illisible ] || exit 22
    printf '{"data":[{"status":"%s","created_at":1},{"status":"%s","created_at":2}]}' "$ANCIEN" "$etat" ;;
  *reco-publication*)
    lecture=$(grep -c reco-publication "$JOURNAL")
    if [ "$lecture" -lt "$DEPUIS" ]; then
      printf '{"buildId":"ffffffffffff"}'
    elif [ "$EN_LIGNE" = version-apres ] && [ -e "$JOURNAL.relance" ]; then
      printf '{"buildId":"0123456789ab"}'
    elif [ "$EN_LIGNE" = sans-version ] || [ "$EN_LIGNE" = version-apres ]; then
      printf '{"buildId":""}'
    elif [ "$EN_LIGNE" = autre ] && [ $((lecture % 3)) != 0 ]; then
      printf '{"buildId":"ffffffffffff"}'
    elif [ "$EN_LIGNE" = toujours ] || { [ "$EN_LIGNE" = apres ] && [ -e "$JOURNAL.relance" ]; }; then
      printf '{"buildId":"0123456789ab"}'
    else
      exit 22
    fi ;;
esac
"""


def jouer(tmp_path, etape, en_ligne="jamais", codes_relance="200", travaux="Succeeded", ancien="Succeeded", depuis=0):
    flux = yaml.safe_load((RACINE / ".github/workflows/deploy.yml").read_text(encoding="utf-8"))
    [commande] = [e["run"] for e in flux["jobs"]["deployer"]["steps"] if e["name"] == etape]
    faux = tmp_path / "bin"
    faux.mkdir()
    for nom, texte in {"curl": FAUX_CURL, "sleep": "#!/bin/sh\n"}.items():
        (faux / nom).write_text(texte, encoding="utf-8", newline="\n")
        (faux / nom).chmod(0o755)
    journal = tmp_path / "appels"
    journal.touch()
    env = {"PATH": f"{faux}{os.pathsep}{os.environ['PATH']}", "JOURNAL": str(journal), "EN_LIGNE": en_ligne,
           "CODES_RELANCE": codes_relance, "TRAVAUX": travaux, "ANCIEN": ancien, "DEPUIS": str(depuis),
           "ATTENDU": COMMIT, "TOKEN": "secret-essai\r\n", "HOSTING": "1", "APP": "2",
           "SITE": "https://site.test", "API": "https://api.test"}
    fini = subprocess.run(["bash", "-e", "-c", commande], cwd=tmp_path, env=env, capture_output=True,
                          encoding="utf-8", timeout=60, check=False)
    return fini, journal.read_text(encoding="utf-8").splitlines()


VERIFIER = "Vérifier que le commit visé est en ligne"
REDEMARRER_A_LA_MAIN = "cliquer sur « Redémarrer » dans le Manager"


def relances(appels):
    return [i for i, a in enumerate(appels) if "actions/restart" in a]


def test_un_site_deja_a_jour_n_est_pas_relance(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "toujours")
    assert fini.returncode == 0
    assert relances(appels) == []


@pytest.mark.parametrize("en_ligne", ["apres", "version-apres"])
def test_un_site_en_panne_ou_sans_version_est_relance_une_fois_et_revient(tmp_path, en_ligne):
    fini, appels = jouer(tmp_path, VERIFIER, en_ligne)
    assert fini.returncode == 0, fini.stdout
    assert relances(appels) == [4]  # après trois lectures du site et une des travaux
    assert len(appels) == 6
    assert "https://api.test/1/hostings/1/nodejs/2/jobs" in appels[3]
    assert "-X POST https://api.test/1/hostings/1/nodejs/2/actions/restart" in appels[4]
    assert "Bearer secret-essai -H" in appels[4]  # sans le retour à la ligne du jeton collé


@pytest.mark.parametrize("travaux", ["Running", "Failed", "illisible"])
def test_rien_n_est_relance_tant_que_la_derniere_construction_n_a_pas_abouti(tmp_path, travaux):
    fini, appels = jouer(tmp_path, VERIFIER, "sans-version", travaux=travaux)
    assert fini.returncode == 1
    assert relances(appels) == []
    assert f"dernière construction : {travaux}" in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout


def test_une_construction_plus_ancienne_encore_en_cours_empeche_la_relance(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "sans-version", ancien="Running")
    assert fini.returncode == 1
    assert relances(appels) == []
    assert "dernière construction : Running" in fini.stdout


@pytest.mark.parametrize("ancien", ["Failed", "Cancelled"])
def test_un_ancien_echec_n_empeche_pas_la_relance(tmp_path, ancien):
    fini, appels = jouer(tmp_path, VERIFIER, "version-apres", ancien=ancien)
    assert fini.returncode == 0, fini.stdout
    assert relances(appels) == [4]


def test_la_relance_attend_la_fin_d_une_construction_plus_recente(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "version-apres", travaux="Running illisible Succeeded")
    assert fini.returncode == 0, fini.stdout
    assert relances(appels) == [8]  # cinq lectures du site, trois des travaux


def test_une_relance_garde_le_temps_d_etre_verifiee(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "version-apres", depuis=14)
    assert fini.returncode == 0, fini.stdout
    assert relances(appels) == [17]  # seizième lecture, la dernière qui permette une relance


def test_une_panne_vue_trop_tard_ne_demande_pas_une_relance_sans_la_verifier(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "version-apres", depuis=15)
    assert fini.returncode == 1
    assert relances(appels) == []
    assert "même après un redémarrage" not in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout


def test_un_site_qui_sert_un_autre_commit_n_est_jamais_relance(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "autre")
    assert fini.returncode == 1
    assert len(appels) == 20
    assert relances(appels) == []
    assert "sur un autre commit (ffffffffffff)" in fini.stdout
    assert REDEMARRER_A_LA_MAIN not in fini.stdout


def test_un_site_toujours_sans_version_apres_la_relance_designe_la_construction(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "sans-version")
    assert fini.returncode == 1
    assert relances(appels) == [4]
    assert "sans dire quel commit il sert, même après un redémarrage" in fini.stdout
    assert "dist/client/version.txt" in fini.stdout
    assert "ne répond pas" not in fini.stdout


def test_un_site_sans_version_dont_la_relance_est_refusee_reste_dit_en_ligne(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "sans-version", codes_relance="403")
    assert fini.returncode == 1
    assert relances(appels) == [4]
    assert "sans dire quel commit il sert et aucun redémarrage" in fini.stdout
    assert "(HTTP 403 ;" in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout
    assert "ne répond pas" not in fini.stdout


def test_une_relance_sans_effet_ne_se_repete_pas_et_l_echec_reste_rouge(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais")
    assert fini.returncode == 1
    assert relances(appels) == [4]
    assert "même après un redémarrage" in fini.stdout
    assert REDEMARRER_A_LA_MAIN not in fini.stdout


def test_une_relance_refusee_ne_se_repete_pas_et_l_echec_le_dit(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais", codes_relance="403")
    assert fini.returncode == 1
    assert relances(appels) == [4]
    assert "(HTTP 403 ;" in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout
    assert "même après un redémarrage" not in fini.stdout


@pytest.mark.parametrize("codes", ["502 000 200", "429 408 204"])
def test_une_panne_passagere_de_l_api_n_empeche_pas_la_relance(tmp_path, codes):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais", codes_relance=codes)
    assert fini.returncode == 1
    assert relances(appels) == [4, 9, 14]  # trois lectures du site et une des travaux entre deux demandes
    assert "même après un redémarrage" in fini.stdout


def test_une_panne_durable_de_l_api_se_dit_apres_trois_demandes(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais", codes_relance="000")
    assert fini.returncode == 1
    assert relances(appels) == [4, 9, 14]
    assert "(HTTP 000 ;" in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout


def test_le_journal_public_ne_montre_pas_l_acces_aux_journaux(tmp_path):
    fini, _ = jouer(tmp_path, "Lancer la construction")
    assert fini.returncode == 0
    assert "HTTP 200" in fini.stdout
    assert "jeton-de-flux" not in fini.stdout + fini.stderr
    assert "log_stream" not in fini.stdout + fini.stderr
