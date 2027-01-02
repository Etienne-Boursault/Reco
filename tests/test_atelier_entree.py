"""ENT-1 à ENT-7 : l'entrée des conteneurs d'étape, `deploy/venus-v2/entree.sh` (PR-ATELIER, plan du 25/11/2026, T-ENTREE).

De vrais `flock` sur des fichiers de `tmp_path`, sans Docker : `RECO_ENTREE_VERROUS` place /verrous et /verrous-v1 sous
`tmp_path`, et la commande est un `touch` témoin, ou un `sh` qui rend compte de ce qu'il voit. Le verrou de la V1 est
pris par les lignes lues dans `deploy/venus/tick.sh` (F2 : jamais recopiées). Ces tests demandent Linux
(`atelier_linux`) ; les cas d'un fichier en 0444 ou 0000 demandent aussi un compte ordinaire, root lisant tout.
"""
from __future__ import annotations

import os
import select
import shlex
import shutil
import signal
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path

import pytest

from atelier_linux import exiger_linux, sans_root

RACINE = Path(__file__).resolve().parents[1]
ENTREE = RACINE / "deploy/venus-v2/entree.sh"
TICK = RACINE / "deploy/venus/tick.sh"
L1, L2, L3 = "verrous-v1/reco-tick.lock", "verrous/tour.lock", "verrous/etape.lock"
DELAI = 20  # secondes : borne une attente qui ne finirait pas (une mutation sans `-n`), jamais atteinte sinon
q = shlex.quote


@pytest.fixture
def v(tmp_path: Path) -> Path:
    """Le dossier des trois verrous, tous libres."""
    exiger_linux("sh", "flock")
    for nom in (L1, L2, L3):
        (tmp_path / nom).parent.mkdir(exist_ok=True)
        (tmp_path / nom).touch()
    return tmp_path


def environ(v: Path) -> dict[str, str]:
    env = {k: x for k, x in os.environ.items() if k != "RECO_TOUR_VERROU"}
    return {**env, "RECO_ENTREE_VERROUS": str(v)}


def entree(v: Path, *commande: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["sh", str(ENTREE), *commande], env=environ(v), capture_output=True, text=True,
                          timeout=DELAI, check=False)


@contextmanager
def tenu(chemin: Path):
    """Tient `chemin` par `flock`, depuis ce processus, autre que celui de l'entrée (comme le script de l'hôte)."""
    import fcntl  # ici et non en tête : ce module n'existe pas sous Windows, où le fichier doit pouvoir sauter
    with open(chemin, "rb") as f:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def libre(chemin: Path) -> bool:
    import fcntl  # voir `tenu`
    with open(chemin, "rb") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        return True


def lignes_de_verrou_v1(verrou: Path) -> str:
    """Les deux lignes de verrou de `tick.sh` (`exec 9>…`, puis son `flock -n 9`), le chemin remplacé par `verrou`."""
    lignes = TICK.read_text(encoding="utf-8").splitlines()
    ouvertures = [i for i, ligne in enumerate(lignes) if ligne.startswith("exec 9>")]
    assert len(ouvertures) == 1, f"tick.sh : une seule ouverture du verrou de la V1 attendue, vu {ouvertures}"
    i = ouvertures[0]
    assert lignes[i + 1].startswith("flock -n 9"), f"tick.sh : la ligne après {lignes[i]!r} ne prend pas le verrou"
    return f"{lignes[i]}\n{lignes[i + 1]}\n".replace(lignes[i].removeprefix("exec 9>"), q(str(verrou)))


@contextmanager
def en_cours(args: list[str], env: dict[str, str] | None = None):
    """Lance `args`, dont la commande écrit « pris » puis attend son entrée ; la laisse finir en sortant."""
    p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)
    try:
        assert p.stdout.readline() == "pris\n", "la commande n'a pas démarré"
        yield p
    finally:
        p.stdin.close()
        try:
            p.wait(DELAI)
        finally:
            if p.poll() is None:
                p.kill()
                p.wait()
            p.stdout.close()


ATTENDRE = ["sh", "-c", "echo pris; read x"]


# --- l'aide commune des tests Linux (tourne partout) ---------------------------------------------------------------

def test_l_aide_saute_hors_de_linux_et_echoue_sous_exigence(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.delenv("RECO_ATELIER_LINUX_EXIGE", raising=False)
    with pytest.raises(pytest.skip.Exception, match="Linux demandé, ici win32"):
        exiger_linux()
    monkeypatch.setenv("RECO_ATELIER_LINUX_EXIGE", "1")
    # `BaseException`, puis le type : un saut levé ici sortirait de `pytest.raises(Failed)` et sauterait ce test au
    # lieu de le faire échouer (mutation H1, vue verte le 25/11).
    with pytest.raises(BaseException, match="interdit le saut") as leve:
        exiger_linux()
    assert leve.type is pytest.fail.Exception


def test_l_aide_saute_sous_linux_sans_l_outil_et_laisse_passer_sinon(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.delenv("RECO_ATELIER_LINUX_EXIGE", raising=False)
    with pytest.raises(pytest.skip.Exception, match="outils absents : outil-qui-n-existe-pas"):
        exiger_linux("outil-qui-n-existe-pas")
    assert exiger_linux() is None


def test_l_aide_sans_root_saute_ou_echoue_sous_exigence_et_laisse_passer_un_compte_ordinaire(monkeypatch: pytest.MonkeyPatch) -> None:
    # `os.geteuid` n'existe pas sous Windows : `raising=False` crée l'attribut pour ce test.
    monkeypatch.setattr(os, "geteuid", lambda: 0, raising=False)
    monkeypatch.delenv("RECO_ATELIER_LINUX_EXIGE", raising=False)
    with pytest.raises(pytest.skip.Exception, match="compte ordinaire"):
        sans_root()
    monkeypatch.setenv("RECO_ATELIER_LINUX_EXIGE", "1")
    with pytest.raises(BaseException, match="interdit le saut") as leve:
        sans_root()
    assert leve.type is pytest.fail.Exception
    monkeypatch.setattr(os, "geteuid", lambda: 1000, raising=False)
    assert sans_root() is None


def test_l_aide_saute_sous_linux_sans_le_dossier_et_echoue_sous_exigence(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.delenv("RECO_ATELIER_LINUX_EXIGE", raising=False)
    absent = tmp_path / "node_modules" / "astro"
    with pytest.raises(pytest.skip.Exception, match=r"dossiers absents : .*astro"):
        exiger_linux(dossiers=(absent,))
    monkeypatch.setenv("RECO_ATELIER_LINUX_EXIGE", "1")
    with pytest.raises(BaseException, match=r"dossiers absents.*interdit le saut") as leve:
        exiger_linux(dossiers=(absent,))
    assert leve.type is pytest.fail.Exception
    absent.mkdir(parents=True)
    assert exiger_linux(dossiers=(absent,)) is None


# --- T-ENTREE ------------------------------------------------------------------------------------------------------

def test_ent1_hors_d_un_tour_l_entree_rend_3_sans_lancer_la_commande(v: Path) -> None:
    temoin = v / "temoin"
    r = entree(v, "touch", str(temoin))
    assert (r.returncode, temoin.exists()) == (3, False)
    assert "outil-v2.sh" in r.stderr


def test_ent1_un_verrou_du_tour_impossible_a_ouvrir_ne_vaut_pas_un_tour(v: Path) -> None:
    temoin = v / "temoin"
    (v / L2).unlink()
    (v / L2).symlink_to(v / "absent" / "tour.lock")  # flock ne peut ni l'ouvrir ni le créer : code d'erreur, pas 75
    r = entree(v, "touch", str(temoin))
    assert (r.returncode, temoin.exists()) == (3, False)


def test_ent2_l3_tenu_par_un_autre_processus_rend_75_sans_lancer_la_commande(v: Path) -> None:
    temoin = v / "temoin"
    with tenu(v / L2), tenu(v / L3):
        r = entree(v, "touch", str(temoin))
    assert (r.returncode, temoin.exists()) == (75, False)


def test_ent3_la_ligne_de_verrou_de_la_v1_et_l_entree_s_excluent(v: Path) -> None:
    temoin, temoin_v1 = v / "temoin", v / "temoin-v1"
    verrou_v1 = lignes_de_verrou_v1(v / L1)
    with tenu(v / L2):
        with en_cours(["sh", "-c", verrou_v1 + "echo pris; read x\n"]):
            r = entree(v, "touch", str(temoin))
        assert (r.returncode, temoin.exists()) == (75, False)
        assert "la V1 tourne" in r.stderr
        with en_cours(["sh", str(ENTREE), *ATTENDRE], environ(v)):
            v1 = subprocess.run(["sh", "-c", verrou_v1 + f"touch {q(str(temoin_v1))}\n"], timeout=DELAI, check=False)
        assert (v1.returncode, temoin_v1.exists()) == (0, False)


def test_ent4_depart_simultane_une_seule_commande_tourne_sur_20_paires(v: Path) -> None:
    barriere, second, tourne = v / "barriere", v / "second", v / "tourne"
    os.mkfifo(barriere)
    os.mkfifo(second)

    def commande(qui: str) -> str:  # n'écrit rien sur la sortie standard : seule la sortie du perdant la ferme
        return f"echo {qui} >> {q(str(tourne))}; read x < {q(str(second))}"

    attendre = f"echo pret; read x < {q(str(barriere))}"
    cote_v1 = ["sh", "-c", f"{attendre}\n{lignes_de_verrou_v1(v / L1)}{commande('v1')}\n"]
    cote_v2 = ["sh", "-c", f"{attendre}; exec sh {q(str(ENTREE))} sh -c {q(commande('v2'))}"]
    with tenu(v / L2):
        for paire in range(20):
            tourne.write_text("")
            ouvert = os.open(barriere, os.O_RDWR)  # Linux : ouvert en lecture-écriture, le tube n'attend personne
            ps = {qui: subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=environ(v),
                                        start_new_session=True) for qui, args in (("v1", cote_v1), ("v2", cote_v2))}
            try:
                assert [p.stdout.readline() for p in ps.values()] == [b"pret\n", b"pret\n"]
                os.write(ouvert, b"\n\n")  # la barrière : les deux partent ensemble
                prets, _, _ = select.select([p.stdout for p in ps.values()], [], [], DELAI)
                assert len(prets) == 1, f"paire {paire} : aucune n'a renoncé, l'une attend le verrou"
                perdant = next(qui for qui, p in ps.items() if p.stdout is prets[0])
                gagnant = "v2" if perdant == "v1" else "v1"
                assert ps[perdant].wait(DELAI) == {"v1": 0, "v2": 75}[perdant], f"paire {paire}"
                with open(second, "w") as f:  # le second signal, après la sortie du perdant
                    f.write("\n")
                assert ps[gagnant].wait(DELAI) == 0, f"paire {paire}"
                assert tourne.read_text() == f"{gagnant}\n", f"paire {paire} : une seule commande a tourné"
            finally:
                os.close(ouvert)
                for p in ps.values():
                    if p.poll() is None:
                        os.killpg(p.pid, signal.SIGKILL)
                        p.wait()
                    p.stdout.close()


def test_ent5_un_kill_9_pendant_la_commande_rend_l1_et_l3_aussitot(v: Path) -> None:
    with tenu(v / L2), en_cours(["sh", str(ENTREE), *ATTENDRE], environ(v)) as p:
        assert (libre(v / L1), libre(v / L3)) == (False, False), "le témoin tourne sans les verrous"
        os.kill(p.pid, signal.SIGKILL)
        p.wait(DELAI)
        assert (libre(v / L1), libre(v / L3)) == (True, True)


def test_ent6_la_commande_voit_la_preuve_et_tient_l3_sur_7_et_l1_sur_9(v: Path) -> None:
    rapport = v / "rapport"
    # `flock -n <chemin>`, une autre description, échoue (1) ; puis `flock -n 7` et `9`, hérités, réussissent.
    # Les chemins d'abord : un `flock -n 9` de la commande prendrait L1 lui-même, et cacherait une entrée qui ne l'a
    # pas pris (mutation B7, vue verte au premier passage des mutations le 25/11).
    script = ('{ echo "$RECO_TOUR_VERROU"; flock -n "$1" true; echo $?; flock -n "$2" true; echo $?; '
              'flock -n 7; echo $?; flock -n 9; echo $?; } > "$3"')
    with tenu(v / L2):
        r = entree(v, "sh", "-c", script, "_", str(v / L3), str(v / L1), str(rapport))
    assert r.returncode == 0, r.stderr
    assert rapport.read_text().split() == ["1", "1", "1", "0", "0"]


def test_ent7_verrou_de_la_v1_absent_ou_dossier_code_3_et_rien_n_est_cree(v: Path) -> None:
    temoin = v / "temoin"
    with tenu(v / L2):
        (v / L1).unlink()
        r = entree(v, "touch", str(temoin))
        assert (r.returncode, (v / L1).exists(), temoin.exists()) == (3, False, False)
        assert "verrou de la V1 absent ou illisible" in r.stderr
        (v / L1).mkdir()
        r = entree(v, "touch", str(temoin))
        assert (r.returncode, (v / L1).is_dir(), temoin.exists()) == (3, True, False)


def test_ent7_un_verrou_de_la_v1_en_lecture_seule_suffit_et_illisible_rend_3(v: Path) -> None:
    sans_root()
    temoin = v / "temoin"
    with tenu(v / L2):
        (v / L1).chmod(0o444)  # comme le montage `:ro` du conteneur
        r = entree(v, "touch", str(temoin))
        assert (r.returncode, temoin.exists()) == (0, True), r.stderr
        temoin.unlink()
        (v / L1).chmod(0)
        r = entree(v, "touch", str(temoin))
        assert (r.returncode, temoin.exists()) == (3, False)


def test_ent8_l3_impossible_a_ouvrir_rend_3_avec_son_message_et_non_le_2_de_sh(v: Path) -> None:
    # Revue 1, T1-6 : `exec 7>>` qui échoue arrêtait `sh` avec le code 2, hors de T-ENTREE.
    sans_root()
    temoin = v / "temoin"
    (v / L3).unlink()
    (v / L3).parent.chmod(0o555)  # dossier en lecture seule, L3 absent : ni ouvrable ni créable
    try:
        with tenu(v / L2):
            r = entree(v, "touch", str(temoin))
    finally:
        (v / L3).parent.chmod(0o755)
    assert (r.returncode, temoin.exists()) == (3, False)
    assert "verrou de l'étape illisible ou impossible à ouvrir" in r.stderr


def faux_flock(v: Path, fd: str, code: int) -> dict[str, str]:
    """Un `flock` qui rend `code` pour le descripteur `fd` et laisse le vrai faire le reste (L2 compris)."""
    reel = shutil.which("flock")
    assert reel is not None
    dossier = v / "faux-bin"
    dossier.mkdir(exist_ok=True)
    (dossier / "flock").write_text(f'#!/bin/sh\nfor a; do dernier=$a; done\n[ "$dernier" = "{fd}" ] && exit {code}\nexec "{reel}" "$@"\n',
                                   encoding="utf-8")
    (dossier / "flock").chmod(0o755)
    return {**environ(v), "PATH": f"{dossier}{os.pathsep}{os.environ['PATH']}"}


@pytest.mark.parametrize(("fd", "code", "attendu", "message"), [
    ("7", 75, 75, "L3 pris"), ("7", 1, 3, "erreur du verrou de l'étape"),
    ("9", 75, 75, "L1 pris"), ("9", 1, 3, "erreur du verrou de la V1"),
])
def test_ent8_seul_le_code_75_de_flock_dit_pris_toute_autre_erreur_rend_3(v: Path, fd: str, code: int, attendu: int, message: str) -> None:
    temoin = v / "temoin"
    with tenu(v / L2):
        r = subprocess.run(["sh", str(ENTREE), "touch", str(temoin)], env=faux_flock(v, fd, code), capture_output=True,
                           text=True, timeout=DELAI, check=False)
    assert (r.returncode, temoin.exists()) == (attendu, False)
    assert message in r.stderr
