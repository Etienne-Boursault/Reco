"""CMN-10 : la réconciliation commune du tour et de `reconcilier-v2.sh`, `reconcilier_lancer <commit>` et `reconcilie_fichier` de
`deploy/venus-v2/commun-v2.sh`, et le terminal de `lancer_etape` (`ETAPE_TERMINAL=1`) (PR-ATELIER, plan du 25/11/2026, tranche
C3a ; ATELIER-D13, PRIMP-D31, P5, F2). Même banc que `test_atelier_commun.py` (qui est à 492 lignes sur 500, d'où ce fichier) :
la fonction est jouée seule, avec le faux `docker`. Ces tests demandent Linux (`atelier_linux`). Attendus en dur (F6).
"""
from __future__ import annotations

import re
import shutil
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from test_atelier_commun import Banc

RECONCILIER = ("etape-publieur node scripts/publieur-sous-verrou.ts --python tools/reconcilier_identifiants.py "
               "--source un-bon-moment")
BILAN = 'reconcilier_lancer abc123; echo "rc=$? stop=$STOP_RC etape=$ETAPE_RC start=$START_RC"'


@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed")
    b = Banc(tmp_path)
    b.base["RECO_V2_RACINE"] = str(tmp_path / "racine")
    return b


def commit_note(banc: Banc) -> str | None:
    f = banc.d / "racine/output/reconciliation/dernier-commit"
    return f.read_text(encoding="utf-8") if f.exists() else None


def appels(banc: Banc) -> list[str]:
    """Les appels à `docker`, sans le nom du conteneur d'une étape."""
    return [re.sub(r"--name reco-v2-etape-\d+ ", "", ligne) for ligne in banc.journal()]


def test_cmn10_le_chemin_du_dernier_commit_est_sous_la_racine_de_la_v2(banc: Banc) -> None:
    r = banc.jouer("reconcilie_fichier")
    assert r.stdout == f"{banc.d}/racine/output/reconciliation/dernier-commit"


def test_cmn10_la_reconciliation_arrete_la_relecture_la_lance_sous_le_publieur_puis_la_relance(banc: Banc) -> None:
    r = banc.jouer(BILAN)
    assert r.stdout == "rc=0 stop=0 etape=0 start=0\n"
    assert appels(banc) == ["compose stop review", f"compose run --rm -T {RECONCILIER}", "compose start review"]
    assert commit_note(banc) == "abc123\n"


@pytest.mark.parametrize("code", [1, 75, 124])
def test_cmn10_le_commit_n_est_note_qu_apres_un_succes_de_la_commande(banc: Banc, code: int) -> None:
    r = banc.jouer(BILAN, FAUX_compose_run=str(code))
    assert r.stdout == f"rc={code} stop=0 etape={code} start=0\n"
    assert commit_note(banc) is None


def test_cmn10_un_arret_de_la_relecture_en_echec_ne_note_rien(banc: Banc) -> None:
    r = banc.jouer(BILAN, FAUX_compose_stop="1")
    assert (r.stdout, r.stderr) == ("rc=1 stop=1 etape= start=0\n", "")  # aucun « Illegal number » : ETAPE_RC vide n'est pas comparé
    assert commit_note(banc) is None


def test_cmn10_une_relance_en_echec_n_empeche_pas_de_noter_le_succes_et_ne_change_pas_le_code(banc: Banc) -> None:
    r = banc.jouer(BILAN, FAUX_compose_start="1")
    assert r.stdout == "rc=0 stop=0 etape=0 start=1\n"
    assert commit_note(banc) == "abc123\n"


def test_cmn10_un_commit_ecrase_le_precedent(banc: Banc) -> None:
    banc.jouer("reconcilier_lancer abc123")
    banc.jouer("reconcilier_lancer def456")
    assert commit_note(banc) == "def456\n"


def test_cmn10_sans_commit_la_fonction_s_arrete_avant_de_lancer_quoi_que_ce_soit(banc: Banc) -> None:
    r = banc.jouer("reconcilier_lancer")
    assert r.returncode != 0 and "le commit de la V1 réconcilié" in r.stderr
    assert banc.journal() == []


def test_cmn10_un_dossier_non_inscriptible_dit_que_le_commit_n_est_pas_note_et_rend_le_code_de_la_commande(banc: Banc) -> None:
    (banc.d / "racine").write_text("un fichier, pas un dossier", encoding="utf-8")
    r = banc.jouer(BILAN)
    assert r.stdout == "rc=0 stop=0 etape=0 start=0\n"
    assert "dernier-commit non écrit : la réconciliation repartira" in r.stderr


def test_cmn10_une_etape_a_un_t_par_defaut_et_n_en_a_pas_avec_un_terminal_qui_garde_le_premier_plan(banc: Banc) -> None:
    reel = shutil.which("timeout")
    espion = banc.d / "bin/timeout"  # note les options de `timeout`, puis rend la main au vrai
    espion.write_text(f'#!/bin/sh\nprintf \'%s\\n\' "$*" >> {banc.d}/timeout.log\nexec {reel} "$@"\n', encoding="utf-8", newline="\n")
    espion.chmod(0o755)
    banc.jouer("lancer_etape etape detecter")
    banc.jouer("ETAPE_TERMINAL=1; lancer_etape etape detecter")
    banc.jouer("ETAPE_TERMINAL=0; lancer_etape etape detecter")
    assert appels(banc) == ["compose run --rm -T etape detecter", "compose run --rm etape detecter", "compose run --rm -T etape detecter"]
    options = [ligne.split(" docker ")[0].split(" ")[0] for ligne in (banc.d / "timeout.log").read_text(encoding="utf-8").splitlines()]
    assert options == ["--kill-after=60s", "--foreground", "--kill-after=60s"]
