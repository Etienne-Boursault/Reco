"""BV-4a, T2 : le tour de la V2 écrit ses passages pour le `/bord` (plan du 8/12/2026, § 2, § 3 et § 6 ; constats R-12 et R-17 ;
`deploy/venus-v2/passages-v2.sh`, appelé par `tour-v2.sh`). `output/tour/en-cours` (le début du tour, une ligne) et
`output/tour/passages.jsonl` (une ligne par tour, les 200 dernières). Un tour fini, en échec, coupé par la borne d'une étape ; un
`en-cours` laissé par un tour mort, noté `interrompu` au tour suivant ; la 201e ligne ; une écriture qui échoue ne fait ni échouer ni
sauter le tour (F4). Le banc : `atelier_tour_banc.py` (les tests demandent Linux). Attendus en dur (F6) : l'heure est
RECO_HORAIRE_MAINTENANT du banc (mercredi 25/11/2026, 12 h 45 à Paris, TZ posée à UTC+1 pour que `date` écrive `+01:00`).
"""
from __future__ import annotations

import json
import os
import signal
import subprocess
import time
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import (
    A_EXTRAIRE,
    CONSOLIDER,
    EXTRAIRE,
    GRAPHIES,
    TOUR,
    Tour,
    l2_tenu,
    nouveau_tour,
)
from test_atelier_commun import HOTE

INSTANT = "2026-11-25T12:45:00+01:00"
# Les étapes qu'un tour sans rien de particulier lance (sorties : sa sonde répond « rien », jour déjà traité ; recuperer, reconcilier et
# recover : rien à faire), dans l'ordre de la liste du bas de `tour-v2.sh`.
TOUTES = ["consolider", "detecter", "transcrire", "extraire", "chercher-liens", "finaliser", "preparer", "verser-publication",
          "veiller-modeles", "lire-bandeaux", "rapprocher", "graphies"]


@pytest.fixture
def tour(tmp_path: Path) -> Tour:
    t = nouveau_tour(tmp_path)
    t.base["TZ"] = "Etc/GMT-1"
    return t


def passages(t: Tour) -> list[dict]:
    octets = (t.racine / "output/tour/passages.jsonl").read_bytes()
    assert b"\r" not in octets and octets.endswith(b"\n")
    return [json.loads(ligne) for ligne in octets.decode("utf-8").splitlines()]


def en_cours(t: Tour) -> Path:
    return t.racine / "output/tour/en-cours"


def ligne(debut: str, *, lancees: tuple[str, ...] = (), echecs: tuple[str, ...] = (), fin: str = INSTANT) -> dict:
    return {"debut": debut, "fin": fin, "lancees": list(lancees), "echecs": list(echecs)}


# --- un tour fini, en échec, coupé -------------------------------------------------------------------------------------

def test_un_tour_fini_ecrit_sa_ligne_avec_les_etapes_lancees_et_efface_en_cours(tour: Tour) -> None:
    assert tour.lancer().returncode == 0
    assert passages(tour) == [ligne(INSTANT, lancees=tuple(TOUTES))]
    assert not en_cours(tour).exists()
    assert not list((tour.racine / "output/tour").glob("*.tmp"))


def test_une_sonde_qui_repond_rien_n_est_pas_un_echec_ni_une_etape_lancee(tour: Tour) -> None:
    """La sonde `a-sorties` rend 1 (« rien ») et la V1 n'a rien à transcrire : ni l'une ni l'autre n'est dans `echecs`."""
    assert tour.lancer().returncode == 0
    p = passages(tour)[0]
    assert p["echecs"] == [] and "sorties" not in p["lancees"] and "sonde-v1" not in p["lancees"]


def test_une_etape_en_echec_finit_le_tour_et_se_note_dans_les_echecs(tour: Tour) -> None:
    tour.regle(EXTRAIRE, 1)
    assert tour.lancer().returncode == 5
    assert passages(tour) == [ligne(INSTANT, lancees=("consolider", "detecter", "transcrire", "extraire"), echecs=("extraire",))]
    assert not en_cours(tour).exists()


def test_une_etape_coupee_par_sa_borne_se_note_dans_les_echecs(tour: Tour) -> None:
    tour.regle(CONSOLIDER, 124)
    assert tour.lancer().returncode == 5
    assert passages(tour) == [ligne(INSTANT, lancees=("consolider",), echecs=("consolider",))]


def test_une_sonde_en_panne_finit_le_tour_et_se_note_dans_les_echecs_sans_etre_lancee(tour: Tour) -> None:
    tour.regle(A_EXTRAIRE, 2)
    assert tour.lancer().returncode == 5
    assert passages(tour) == [ligne(INSTANT, lancees=("consolider", "detecter", "transcrire"), echecs=("extraire",))]


def test_une_lecture_ratee_des_graphies_n_est_pas_un_echec_du_passage(tour: Tour) -> None:
    """`graphies_tour.py` rend 3 : « noté, le tour continue » (T14) ; le tour va au bout et son passage reste sans erreur."""
    tour.regle(GRAPHIES, 3)
    assert tour.lancer().returncode == 0
    assert passages(tour) == [ligne(INSTANT, lancees=tuple(TOUTES))]


def test_deux_tours_ajoutent_deux_lignes_dans_l_ordre(tour: Tour) -> None:
    assert tour.lancer().returncode == 0
    tour.regle(CONSOLIDER, 124)
    assert tour.lancer().returncode == 5
    assert [p["echecs"] for p in passages(tour)] == [[], ["consolider"]]


# --- un tour qui n'a pas pris L2 n'écrit rien --------------------------------------------------------------------------

def test_un_tour_refuse_avant_l2_n_ecrit_aucun_passage(tour: Tour) -> None:
    (tour.d / "crontab").write_text("", encoding="utf-8")
    assert tour.lancer().returncode == 3
    assert not en_cours(tour).exists() and not (tour.racine / "output/tour/passages.jsonl").exists()


def test_un_tour_qui_trouve_l2_tenu_ne_touche_pas_a_l_en_cours_de_l_autre(tour: Tour) -> None:
    """Le tour qui tient L2 a son `en-cours` : celui qui sort sur L2 tenu ne le note pas `interrompu` et ne l'efface pas."""
    en_cours(tour).write_text(INSTANT + "\n", encoding="utf-8", newline="\n")
    with l2_tenu(tour):
        assert tour.lancer().returncode == 0
    assert en_cours(tour).read_text(encoding="utf-8") == INSTANT + "\n"
    assert not (tour.racine / "output/tour/passages.jsonl").exists()


# --- un tour mort laisse son en-cours ----------------------------------------------------------------------------------

def test_un_en_cours_laisse_par_un_tour_mort_est_note_interrompu_au_tour_suivant(tour: Tour) -> None:
    en_cours(tour).write_text("2026-11-25T10:45:01+01:00\n", encoding="utf-8", newline="\n")
    assert tour.lancer().returncode == 0
    assert passages(tour) == [ligne("2026-11-25T10:45:01+01:00", echecs=("interrompu",)), ligne(INSTANT, lancees=tuple(TOUTES))]
    assert not en_cours(tour).exists()


def test_un_en_cours_illisible_est_note_interrompu_sous_l_heure_du_tour_suivant(tour: Tour) -> None:
    en_cours(tour).write_text("$(touch pirate); n'importe quoi\n", encoding="utf-8", newline="\n")
    assert tour.lancer().returncode == 0
    assert passages(tour)[0] == ligne(INSTANT, echecs=("interrompu",))
    assert not (tour.d / "pirate").exists()


def test_un_tour_vraiment_tue_pendant_une_etape_laisse_son_en_cours_puis_est_note_interrompu(tour: Tour) -> None:
    """Le tour écrit `en-cours` dès qu'il tient L2 (avant la première étape) ; tué net (SIGKILL), il ne l'efface pas."""
    tour.regle(CONSOLIDER, 0, dort=30)
    (tour.d / "regles.json").write_text(json.dumps(tour.regles), encoding="utf-8", newline="\n")
    p = subprocess.Popen(["sh", str(TOUR)], env=tour.env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        fin = time.monotonic() + 20
        while not en_cours(tour).exists() and time.monotonic() < fin:
            time.sleep(0.05)
        assert en_cours(tour).read_text(encoding="utf-8") == INSTANT + "\n"
    finally:
        os.killpg(p.pid, signal.SIGKILL)  # le tour et son faux `docker` : L2 est rendu
        p.wait()
    assert en_cours(tour).exists() and not (tour.racine / "output/tour/passages.jsonl").exists()
    tour.regles.pop(CONSOLIDER)
    assert tour.lancer().returncode == 0
    assert [(q["echecs"], q["lancees"] != []) for q in passages(tour)] == [(["interrompu"], False), ([], True)]


# --- 200 lignes au plus ------------------------------------------------------------------------------------------------

def test_le_fichier_garde_les_200_dernieres_lignes_la_201e_chasse_la_premiere(tour: Tour) -> None:
    anciennes = [ligne(f"2026-05-{1 + i // 24:02d}T{i % 24:02d}:00:00+01:00", fin=f"fin-{i}") for i in range(200)]
    (tour.racine / "output/tour/passages.jsonl").write_text(
        "".join(json.dumps(a) + "\n" for a in anciennes), encoding="utf-8", newline="\n")
    assert tour.lancer().returncode == 0
    p = passages(tour)
    assert len(p) == 200 and p[:-1] == anciennes[1:] and p[-1] == ligne(INSTANT, lancees=tuple(TOUTES))


def test_sous_200_lignes_aucune_n_est_perdue(tour: Tour) -> None:
    anciennes = [ligne(f"2026-05-01T0{i}:00:00+01:00") for i in range(5)]
    (tour.racine / "output/tour/passages.jsonl").write_text(
        "".join(json.dumps(a) + "\n" for a in anciennes), encoding="utf-8", newline="\n")
    assert tour.lancer().returncode == 0
    assert passages(tour)[:-1] == anciennes and len(passages(tour)) == 6


# --- une écriture qui échoue ne fait ni échouer ni sauter le tour (F4) -------------------------------------------------

@pytest.mark.parametrize("bloque", ["passages.jsonl.tmp", "en-cours.tmp"])
def test_une_ecriture_impossible_se_dit_au_journal_et_le_tour_va_au_bout(tour: Tour, bloque: str) -> None:
    """Un dossier de ce nom : le fichier temporaire ne peut pas s'écrire (vrai aussi sous un compte qui ignore les droits)."""
    (tour.racine / "output/tour" / bloque).mkdir()
    assert tour.lancer().returncode == 0
    assert "tour T18 fin du tour" in tour.decisions()
    assert len(tour.lancements()) >= len(TOUTES)
    journal = (tour.racine / "journaux/tour.log").read_text(encoding="utf-8")
    assert "passages : " in journal and bloque.removesuffix(".tmp") in journal


# --- le fichier se source dans `tour-v2.sh` : ses fonctions ne touchent à aucune variable de l'appelant -------------------
# Revue de BV-4a, dernier tour, constat 4 : `passage_liste` écrivait `sep`, `out`, `i` et `n`, `passage_debut` écrivait `mort` ; appelées
# hors d'une substitution `$( )` (qui les isole), elles écrasaient les variables du tour (`n` y est celui du nombre d'épisodes).

def test_les_fonctions_des_passages_laissent_intactes_les_variables_de_l_appelant(tmp_path: Path) -> None:
    exiger_linux("sh", "date", "sed", "tail")
    (tmp_path / "output/tour").mkdir(parents=True)
    (tmp_path / "output/tour/en-cours").write_text("2026-11-25T10:45:01+01:00\n", encoding="utf-8", newline="\n")  # fait lire `mort`
    script = '. "$1"; n=a; i=b; sep=c; out=d; mort=e; passage_liste "x y z" >/dev/null; passage_debut; echo "$n $i $sep $out $mort"'
    env = {**os.environ, "RECO_V2_RACINE": str(tmp_path), "RECO_HORAIRE_MAINTENANT": INSTANT, "TZ": "Etc/GMT-1"}
    r = subprocess.run(["sh", "-c", script, "sh", str(HOTE / "passages-v2.sh")], env=env, capture_output=True, text=True, timeout=30, check=False)
    assert (r.returncode, r.stdout.split()) == (0, ["a", "b", "c", "d", "e"]), r.stderr
