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
# lecture sur trois. L'API rend les codes de CODES_RELANCE l'un après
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
  *reco-publication*)
    lecture=$(grep -c reco-publication "$JOURNAL")
    if [ "$EN_LIGNE" = version-apres ] && [ -e "$JOURNAL.relance" ]; then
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


def jouer(tmp_path, etape, en_ligne="jamais", codes_relance="200"):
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
           "CODES_RELANCE": codes_relance, "ATTENDU": COMMIT, "TOKEN": "secret-essai\r\n", "HOSTING": "1", "APP": "2",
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
    assert relances(appels) == [3]  # après trois lectures du site
    assert len(appels) == 5
    assert "-X POST https://api.test/1/hostings/1/nodejs/2/actions/restart" in appels[3]
    assert "Bearer secret-essai -H" in appels[3]  # sans le retour à la ligne du jeton collé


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
    assert relances(appels) == [3]
    assert "sans dire quel commit il sert, même après un redémarrage" in fini.stdout
    assert "dist/client/version.txt" in fini.stdout
    assert "ne répond pas" not in fini.stdout


def test_un_site_sans_version_dont_la_relance_est_refusee_reste_dit_en_ligne(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "sans-version", codes_relance="403")
    assert fini.returncode == 1
    assert relances(appels) == [3]
    assert "sans dire quel commit il sert et aucun redémarrage" in fini.stdout
    assert "(HTTP 403)" in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout
    assert "ne répond pas" not in fini.stdout


def test_une_relance_sans_effet_ne_se_repete_pas_et_l_echec_reste_rouge(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais")
    assert fini.returncode == 1
    assert relances(appels) == [3]
    assert "même après un redémarrage" in fini.stdout
    assert REDEMARRER_A_LA_MAIN not in fini.stdout


def test_une_relance_refusee_ne_se_repete_pas_et_l_echec_le_dit(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais", codes_relance="403")
    assert fini.returncode == 1
    assert relances(appels) == [3]
    assert "(HTTP 403)" in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout
    assert "même après un redémarrage" not in fini.stdout


@pytest.mark.parametrize("codes", ["502 000 200", "429 408 204"])
def test_une_panne_passagere_de_l_api_n_empeche_pas_la_relance(tmp_path, codes):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais", codes_relance=codes)
    assert fini.returncode == 1
    assert relances(appels) == [3, 7, 11]  # trois lectures du site entre deux demandes
    assert "même après un redémarrage" in fini.stdout


def test_une_panne_durable_de_l_api_se_dit_apres_trois_demandes(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais", codes_relance="000")
    assert fini.returncode == 1
    assert relances(appels) == [3, 7, 11]
    assert "(HTTP 000)" in fini.stdout
    assert REDEMARRER_A_LA_MAIN in fini.stdout


def test_le_journal_public_ne_montre_pas_l_acces_aux_journaux(tmp_path):
    fini, _ = jouer(tmp_path, "Lancer la construction")
    assert fini.returncode == 0
    assert "HTTP 200" in fini.stdout
    assert "jeton-de-flux" not in fini.stdout + fini.stderr
    assert "log_stream" not in fini.stdout + fini.stderr
