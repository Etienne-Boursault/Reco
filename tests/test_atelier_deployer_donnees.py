"""PR-SANS-DONNEES, tranche 3b (31/12/2026) : `deployer-v2.sh` refuse avant toute écriture (F17) quand un fichier de la
liste du commit manque ou est vide dans `donnees-outils`, et avertit sans refuser quand l'hôte diffère du commit.
Même banc que `test_atelier_deployer.py` (à 478 lignes : pas de place pour l'étendre ; son
`test_dep1_…` sans liste dans le commit couvre le retour arrière). Ces tests demandent Linux. Attendus en dur (F6).
"""
from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from atelier_deployer_banc import Depot, nouveau_depot
from atelier_tour_banc import MIDI
from test_atelier_commun import DELAI, HOTE, q
from test_atelier_deployer import rien_fait


@pytest.fixture
def depot(tmp_path: Path) -> Depot:
    d = nouveau_depot(tmp_path)
    d.base["RECO_HORAIRE_MAINTENANT"] = MIDI
    return d


def commit_avec_liste(d: Depot, *noms: str) -> str:
    """Un troisième commit, avec la liste et les données suivies (`{"du": "commit"}`)."""
    source = d.d / "source"
    (source / "tools/data").mkdir(parents=True, exist_ok=True)
    (source / "deploy/venus-v2/donnees-outils.liste").write_text("".join(f"{n}\n" for n in noms), encoding="utf-8", newline="\n")
    for n in noms:
        (source / "tools/data" / n).write_text('{"du": "commit"}\n', encoding="utf-8", newline="\n")
    d._git("add", "-A", cwd=source)
    d._git("commit", "-q", "-m", "C", cwd=source)
    d._git("push", "-q", str(d.depot), "main", cwd=source)
    return d._git("rev-parse", "HEAD", cwd=source)


def remplir(d: Depot, fichiers: dict[str, str]) -> None:
    (d.racine / "donnees-outils").mkdir(exist_ok=True)
    for nom, texte in fichiers.items():
        (d.racine / "donnees-outils" / nom).write_text(texte, encoding="utf-8", newline="\n")


@pytest.mark.parametrize(("fichiers", "nommes"), [
    (None, "a.json b.json"), ({"a.json": '{"du": "commit"}\n'}, "b.json"), ({"a.json": '{"du": "commit"}\n', "b.json": ""}, "b.json"),
], ids=["dossier-absent", "un-manquant", "un-vide"])
def test_un_fichier_de_la_liste_manquant_ou_vide_refuse_avant_toute_ecriture(depot: Depot, fichiers: dict[str, str] | None, nommes: str) -> None:
    commit = commit_avec_liste(depot, "a.json", "b.json")
    if fichiers is not None:
        remplir(depot, fichiers)
    avant = depot.env_texte()
    r = depot.lancer(commit)
    assert r.returncode == 3, r.stderr
    assert f"manquant ou vide dans {depot.racine}/donnees-outils : {nommes}." in r.stderr, r.stderr
    assert "donnees-outils.sh remettre" in r.stderr and f"archive {commit[:12]}" in r.stderr, r.stderr
    rien_fait(depot, avant)


def test_des_fichiers_egaux_au_commit_deploient_sans_avertissement(depot: Depot) -> None:
    commit = commit_avec_liste(depot, "a.json", "b.json")
    remplir(depot, {"a.json": '{"du": "commit"}\n', "b.json": '{"du": "commit"}\n'})
    r = depot.lancer(commit)
    assert r.returncode == 0, r.stderr
    assert "avertissement" not in r.stderr, r.stderr


def test_des_fichiers_differents_du_commit_avertissent_en_une_ligne_sans_refuser(depot: Depot) -> None:
    commit = commit_avec_liste(depot, "a.json", "b.json")
    remplir(depot, {"a.json": '{"de": "l hote"}\n', "b.json": '{"de": "l hote"}\n'})
    r = depot.lancer(commit)
    assert r.returncode == 0, r.stderr
    lignes = [x for x in r.stderr.splitlines() if "avertissement" in x]
    assert len(lignes) == 1 and lignes[0].endswith(": a.json b.json (l'hôte fait foi)"), r.stderr
    assert (depot.racine / "donnees-outils/a.json").read_text(encoding="utf-8") == '{"de": "l hote"}\n'


def test_la_liste_lue_est_celle_du_commit_deploye_et_non_celle_des_scripts_en_place(depot: Depot) -> None:
    commit = commit_avec_liste(depot, "neuf.json")  # un nom que la liste à côté de `deployer-v2.sh` n'a pas
    remplir(depot, {n: "{}\n" for n in ("creator-flags.json", "creators_exclusions.txt", "divergences-connues.json",
                                        "liens_plateformes.json", "playlists_deezer.json", "playlists_spotify.json",
                                        "reseaux_publies.json", "senscritique.json", "types_alignes.json")})
    r = depot.lancer(commit)
    assert (r.returncode, ": neuf.json." in r.stderr) == (3, True), r.stderr


@pytest.mark.parametrize("deja", [{}, {"a.json": '{"du": "l hote"}\n', "b.json": ""}], ids=["dossier-absent", "en-partie-rempli"])
def test_le_remede_du_refus_remplit_le_dossier_et_le_deploiement_passe(depot: Depot, tmp_path: Path, deja: dict[str, str]) -> None:
    source = depot.d / "source/deploy/venus-v2"  # F8 : le commit porte les vrais scripts, avec une liste de deux noms
    for nom in ("donnees-outils.sh", "commun-v2.sh", "horaire.py"):
        (source / nom).write_bytes((HOTE / nom).read_bytes())
    commit = commit_avec_liste(depot, "a.json", "b.json")
    if deja:
        remplir(depot, deja)
    assert depot.lancer(commit).returncode == 3
    scripts, poste = tmp_path / "scripts", tmp_path / "poste"
    scripts.mkdir()
    poste.mkdir()
    env = {"PATH": "/usr/bin:/bin", "RECO_V2_RACINE": str(depot.racine), "RECO_HORAIRE_MAINTENANT": MIDI}

    def sh(commande: str) -> None:
        r = subprocess.run(["sh", "-c", commande], env=env, capture_output=True, text=True, timeout=DELAI, check=False)
        assert r.returncode == 0, r.stderr

    sh(f"git --git-dir={q(str(depot.depot))} archive {commit[:12]} deploy/venus-v2 | tar -x -C {q(str(scripts))}")
    script = q(str(scripts / "deploy/venus-v2/donnees-outils.sh"))
    if deja:
        sh(f"sh {script} prendre | tar -xf - -C {q(str(poste))}")
    for nom in ("a.json", "b.json"):
        (poste / nom).write_text('{"du": "commit"}\n', encoding="utf-8", newline="\n")
    fichiers = "EMPREINTES a.json b.json" if deja else "a.json b.json"
    sh(f"tar -C {q(str(poste))} -cf - {fichiers} | sh {script} remettre")
    r = depot.lancer(commit)
    assert r.returncode == 0, r.stderr


def test_un_commit_sans_liste_se_deploie_sans_controle(depot: Depot) -> None:
    commit_avec_liste(depot, "a.json")
    r = depot.lancer(depot.commit_a)  # retour arrière : aucun `donnees-outils` sur l'hôte
    assert r.returncode == 0, r.stderr
