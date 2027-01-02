"""CMN-9 : les seuils réglables du compteur d'attente, `attente_noter <fichier> <clé> [<tours> [<heures>]]` de
`deploy/venus-v2/commun-v2.sh` (PR-ATELIER, plan du 25/11/2026, tranche C2b ; ATELIER-D14, PUB-H3 : la vérification des
10 minutes alerte au-delà d'une heure, non au sixième tour). `test_atelier_commun.py` (CMN-7) joue les seuils par défaut (six
tours ou plus de 12 h) ; il est à 492 lignes sur 500, d'où ce fichier. Attendus en dur (F6).
"""
from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from test_atelier_commun import Banc, q


@pytest.fixture
def banc(tmp_path: Path) -> Banc:
    exiger_linux("sh", "timeout", "cksum", "sed")
    return Banc(tmp_path)


def noter(banc: Banc, heure: str, seuils: str) -> subprocess.CompletedProcess[str]:
    return banc.jouer(f"attente_noter {q(str(banc.d / 'attente.json'))} verifier {seuils}", RECO_HORAIRE_MAINTENANT=heure)


def test_cmn9_zero_tour_laisse_la_duree_seule_et_plus_d_une_heure_est_strict(banc: Banc) -> None:
    codes = [noter(banc, f"2026-11-25T{h}+01:00", "0 1").returncode for h in ("12:00:00", "12:10:00", "12:20:00", "12:30:00", "12:40:00", "12:50:00", "13:00:00", "13:00:01")]
    assert codes == [1, 1, 1, 1, 1, 1, 1, 0]  # sept tours, puis 60 min pile : pas encore ; 60 min 1 s : oui


def test_cmn9_le_seuil_en_tours_se_regle(banc: Banc) -> None:
    assert [noter(banc, f"2026-11-25T12:0{n}:00+01:00", "2 12").returncode for n in (0, 1, 2)] == [1, 0, 0]


# T2-1 (revue 2 de la partie C) : `duree_oublier <fichier> <étape>`, la plus longue durée retirée après un refus faute de marge.

def oublier(banc: Banc, texte: str | None) -> tuple[subprocess.CompletedProcess[str], Path]:
    f = banc.d / "durees.json"
    if texte is not None:
        f.write_text(texte, encoding="utf-8", newline="\n")
    return banc.jouer(f"duree_oublier {q(str(f))} consolider"), f


def test_t21_oublier_retire_la_plus_longue_duree_de_l_etape_seule(banc: Banc) -> None:
    r, f = oublier(banc, '{"consolider": [120, 4500, 300, 4500], "detecter": [9000]}')
    assert r.returncode == 0 and r.stderr == ""
    assert f.read_text(encoding="utf-8") == '{\n  "consolider": [\n    120,\n    300,\n    4500\n  ],\n  "detecter": [\n    9000\n  ]\n}\n'


def test_t21_oublier_sans_duree_ne_cree_ni_ne_change_rien(banc: Banc) -> None:
    r, f = oublier(banc, None)
    assert r.returncode == 0 and not f.exists()
    r, f = oublier(banc, '{"consolider": []}')
    assert r.returncode == 0 and f.read_text(encoding="utf-8") == '{"consolider": []}'


def test_t21_oublier_une_liste_abimee_la_vide_et_le_dit(banc: Banc) -> None:
    r, f = oublier(banc, '{"consolider": ["x", 3]}')
    assert r.returncode == 0 and "la liste de consolider est abîmée" in r.stderr
    assert f.read_text(encoding="utf-8") == '{\n  "consolider": []\n}\n'


def test_cmn9_la_duree_en_heures_se_regle_et_se_dit_en_heures_et_minutes(banc: Banc) -> None:
    noter(banc, "2026-11-25T12:00:00+01:00", "0 2")
    r = noter(banc, "2026-11-25T14:01:00+01:00", "0 2")
    assert (r.returncode, r.stdout) == (0, "2 h 01\n")
