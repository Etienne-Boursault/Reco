"""Le déploiement relance l'application restée en panne après une construction réussie.

Le 2/1/2027, le site est resté sept minutes en 503 « configuration » sur une construction bonne : un
redémarrage a suffi. Ces tests jouent les vraies étapes de `deploy.yml`, avec un faux `curl` et un faux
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

# Le site répond selon les redémarrages déjà demandés ; chaque appel est noté.
FAUX_CURL = r"""#!/bin/sh
echo "$*" >> "$JOURNAL"
case "$*" in
  *actions/restart*) printf '%s' "$CODE_RELANCE" ;;
  *actions/build*)
    printf '{"data":{"log_stream":{"token":"jeton-de-flux"}}}' > reponse.json
    printf 200 ;;
  *reco-publication*)
    if [ "$EN_LIGNE" = toujours ] || { [ "$EN_LIGNE" = apres ] && grep -q actions/restart "$JOURNAL"; }; then
      printf '{"buildId":"0123456789ab"}'
    else
      exit 22
    fi ;;
esac
"""


def jouer(tmp_path, etape, en_ligne="jamais", code_relance="200"):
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
           "CODE_RELANCE": code_relance, "ATTENDU": COMMIT, "TOKEN": "secret-essai\r\n", "HOSTING": "1", "APP": "2",
           "SITE": "https://site.test", "API": "https://api.test"}
    fini = subprocess.run(["bash", "-e", "-c", commande], cwd=tmp_path, env=env, capture_output=True,
                          encoding="utf-8", timeout=60, check=False)
    return fini, journal.read_text(encoding="utf-8").splitlines()


VERIFIER = "Vérifier que le commit visé est en ligne"


def relances(appels):
    return [i for i, a in enumerate(appels) if "actions/restart" in a]


def test_un_site_deja_a_jour_n_est_pas_relance(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "toujours")
    assert fini.returncode == 0
    assert relances(appels) == []


def test_un_site_reste_en_panne_est_relance_une_fois_et_revient(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "apres")
    assert fini.returncode == 0, fini.stdout
    assert relances(appels) == [3]  # après trois lectures du site
    assert len(appels) == 5
    assert "-X POST https://api.test/1/hostings/1/nodejs/2/actions/restart" in appels[3]
    assert "Bearer secret-essai -H" in appels[3]  # sans le retour à la ligne du jeton collé


def test_une_relance_sans_effet_ne_se_repete_pas_et_l_echec_reste_rouge(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais")
    assert fini.returncode == 1
    assert relances(appels) == [3]
    assert "::error::" in fini.stdout


def test_une_relance_refusee_se_dit_et_la_surveillance_continue(tmp_path):
    fini, appels = jouer(tmp_path, VERIFIER, "jamais", code_relance="403")
    assert fini.returncode == 1
    assert "::warning::Le redémarrage a été refusé (HTTP 403)" in fini.stdout
    assert len(appels) == 21


def test_le_journal_public_ne_montre_pas_l_acces_aux_journaux(tmp_path):
    fini, _ = jouer(tmp_path, "Lancer la construction")
    assert fini.returncode == 0
    assert "HTTP 200" in fini.stdout
    assert "jeton-de-flux" not in fini.stdout + fini.stderr
    assert "log_stream" not in fini.stdout + fini.stderr
