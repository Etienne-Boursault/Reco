"""La copie de sauvegarde de la V2 sur l'hôte, `deploy/venus-v2/instantane.py` : IP-0 et IP-3 (PR-SAUVEGARDE, tranche S3a).

SAUV-D4 : la table des chemins sauvegardés vit une seule fois, dans `instantane.py` (F2), et `instantane-v2.sh` comme
`restaurer-v2.sh` la lisent par la sous-commande `table`. IP-0 relève dans le code (`tools/`, `deploy/venus-v2/`,
`src/`) tout chemin de `output/` écrit, et refuse celui que la table ne nomme pas. IP-3 joue la copie de la
télémétrie : base ouverte en lecture seule, copie par l'API de sauvegarde de `sqlite3`, intégrité vérifiée. Le
module est importé par son chemin, comme `horaire.py`. Les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import importlib.util
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

RACINE = Path(__file__).resolve().parents[1]
CHEMIN = RACINE / "deploy" / "venus-v2" / "instantane.py"
_spec = importlib.util.spec_from_file_location("instantane_v2", CHEMIN)
instantane = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(instantane)

# Les trois façons dont le code écrit sous `output/` : `OUTPUT_DIR / "x"` et `"output" / "x"` (Python), `output/x`
# (scripts de l'hôte), `join(sortieChaine, 'x')` et `'output', 'x'` (TypeScript).
MOTIFS = (r'OUTPUT_DIR\s*/\s*"([^"]+)"', r'"output"\s*/\s*"([^"]+)"', r"output/([A-Za-z_][\w.-]*)",
          r"sortieChaine,\s*'(\w[\w.-]*)'", r"'output',\s*'([^']+)'")
SUFFIXES = {".py", ".sh", ".yml", ".ts", ".mjs"}
# Citations qui ne sont pas des écritures, par (chemin, fichier) : un autre fichier qui citerait le même chemin
# reste relevé. `construire_table_hebergeurs.py` (copie de la V1 sous empreinte, BV-1, 7/12/2026) nomme dans sa
# docstring la liste `output/datacenter/ipv4.txt` du dépôt X4BNet, qu'il n'utilise pas et n'écrit pas.
CITATIONS = {("datacenter", "tools/construire_table_hebergeurs.py")}


def chemins_ecrits_sous_output() -> dict[str, set[str]]:
    """Le premier segment de chaque chemin de `output/` cité par le code, avec les fichiers qui le citent."""
    trouves: dict[str, set[str]] = {}
    for dossier in ("tools", "deploy/venus-v2", "src"):
        for f in (RACINE / dossier).rglob("*"):
            relatif = f.relative_to(RACINE).as_posix()
            if (f.suffix not in SUFFIXES or not f.is_file() or relatif.startswith("tools/output/")
                    or "node_modules" in f.parts or relatif == "deploy/venus-v2/instantane.py"):
                continue
            for motif in MOTIFS:
                for m in re.findall(motif, f.read_text(encoding="utf-8")):
                    if (m, relatif) not in CITATIONS:
                        trouves.setdefault(m, set()).add(relatif)
    return trouves


def couvert(nom: str) -> bool:
    return any(c == f"output/{nom}" or c.startswith(f"output/{nom}/")
               for sort in instantane.TABLE.values() for c in sort)


# IP-0 : l'inventaire.

def test_ip0_tout_chemin_de_output_ecrit_par_le_code_est_dans_la_table() -> None:
    trouves = chemins_ecrits_sous_output()
    # le relevé n'est pas vide : il voit le journal des identifiants (src), la chaîne (tools) et le tour (hôte)
    assert {"publication", "pipeline", "tour", "telemetry"} <= set(trouves)
    absents = {n: sorted(f) for n, f in trouves.items() if not couvert(n)}
    assert absents == {}


def test_ip0_la_table_ne_nomme_aucun_chemin_deux_fois_et_ne_connait_que_cinq_sorts() -> None:
    assert set(instantane.TABLE) == {"copie", "facultatif", "sqlite", "brut", "non"}
    tous = [c for sort in instantane.TABLE.values() for c in sort]
    assert sorted(tous) == sorted(set(tous))


def test_ip0_la_table_range_le_journal_des_identifiants_dans_la_copie() -> None:
    # 31/12/2026 : seuls sont obligatoires les chemins qu'un hôte neuf a déjà ; les autres n'existent qu'après leur première écriture.
    assert instantane.TABLE["copie"] == ("editorial", "publication", "vignettes", "arbitrages", "donnees-outils", "output/pipeline",
                                         "output/transcripts")
    assert "output/tour" in instantane.TABLE["brut"]
    assert instantane.TABLE["sqlite"] == ("output/telemetry/reco_metrics.sqlite",)
    assert set(instantane.TABLE["facultatif"]) == {
        "output/liens", "output/curation", "output/youtube", "output/reconciliation", "output/bandeaux", "output/rapprochement",
        "output/graphies", "output/voix", "output/types_proposes.json", "output/rss", "output/review-undo", "output/dedup-backup",
        "output/match_audit", "output/enrich_audit", "output/publication"}  # facultatif : n'existe qu'après la première écriture (RV1-1, 31/12/2026)
    assert "data" in instantane.TABLE["non"]


def test_ip0_le_bord_de_la_chaine_est_en_brut_a_cote_de_celui_du_site() -> None:
    # BV-4a, T7 (plan § 6, R-12) : `distant.json`, `envoi.json`, `alertes/`… se refont au prochain envoi ; deux sorts distincts
    # de `output/bord-site` (le serveur du site), jamais un préfixe de texte de l'un pour l'autre.
    assert "output/bord" in instantane.TABLE["brut"] and "output/bord-site" in instantane.TABLE["brut"]
    assert "tools/bord_distant.py" in chemins_ecrits_sous_output()["bord"]  # le relevé voit l'écrivain


def test_ip0_la_sous_commande_table_imprime_un_sort_et_un_chemin_par_ligne(capsys) -> None:
    assert instantane.main(["table"]) == 0
    lignes = capsys.readouterr().out.splitlines()
    assert "copie\teditorial" in lignes
    assert "sqlite\toutput/telemetry/reco_metrics.sqlite" in lignes
    assert "non\tdata" in lignes
    assert len(lignes) == sum(len(s) for s in instantane.TABLE.values())


@pytest.mark.parametrize("arguments", [["inconnue"], []])  # sans argument : la sous-commande est exigée (mutation M6)
def test_ip0_un_appel_faux_est_refuse_par_le_code_2(arguments: list[str]) -> None:
    r = subprocess.run([sys.executable, "-B", str(CHEMIN), *arguments], capture_output=True, text=True, check=False,
                       timeout=60)
    assert r.returncode == 2


# IP-3 : la télémétrie.

def base(chemin: Path) -> Path:
    c = sqlite3.connect(chemin)
    c.execute("create table t(a integer, b text)")
    c.execute("create index i on t(b)")
    c.executemany("insert into t values(?, ?)", [(n, f"x{n:05d}") for n in range(2000)])
    c.commit()
    c.close()
    return chemin


def lignes(chemin: Path) -> list[tuple]:
    c = sqlite3.connect(f"file:{chemin}?mode=ro", uri=True)
    try:
        return c.execute("select a, b from t order by a").fetchall()
    finally:
        c.close()


def test_ip3_copie_integre_dans_un_dossier_qui_n_existe_pas_encore(tmp_path, capsys) -> None:
    source = base(tmp_path / "s.sqlite")
    avant = source.read_bytes()
    dest = tmp_path / "copie" / "output" / "telemetry" / "reco_metrics.sqlite"
    assert instantane.main(["telemetrie", str(source), str(dest)]) == 0
    assert capsys.readouterr().out == "copiee\n"
    assert lignes(dest) == [(n, f"x{n:05d}") for n in range(2000)]
    assert source.read_bytes() == avant


def test_ip3_base_qui_n_est_pas_une_base_refusee_sans_copie(tmp_path, capsys) -> None:
    source = tmp_path / "s.sqlite"
    source.write_bytes(b"ceci n'est pas une base SQLite " * 200)
    dest = tmp_path / "copie" / "reco_metrics.sqlite"
    assert instantane.main(["telemetrie", str(source), str(dest)]) == 1
    sortie = capsys.readouterr()
    assert sortie.out == ""
    assert "telemetrie" in sortie.err
    assert not dest.exists()


def test_ip3_base_dont_l_index_est_abime_copiee_par_sqlite_mais_refusee_a_l_integrite(tmp_path, capsys) -> None:
    source = base(tmp_path / "s.sqlite")
    octets = bytearray(source.read_bytes())
    octets[octets.index(b"x00500") + 5] = ord("9")  # la ligne 501 n'est plus celle de l'index : la sauvegarde passe
    source.write_bytes(octets)
    dest = tmp_path / "copie.sqlite"
    assert instantane.main(["telemetrie", str(source), str(dest)]) == 1
    assert "row 501 missing from index i" in capsys.readouterr().err
    assert not dest.exists()


def test_ip3_source_absente_notee_et_rien_n_est_cree_ni_a_la_source_ni_a_la_destination(tmp_path, capsys) -> None:
    dossier = tmp_path / "telemetry"
    dossier.mkdir()
    dest = tmp_path / "copie" / "reco_metrics.sqlite"
    assert instantane.main(["telemetrie", str(dossier / "reco_metrics.sqlite"), str(dest)]) == 0
    assert capsys.readouterr().out == "absente\n"
    assert list(dossier.iterdir()) == []
    assert not dest.parent.exists()


def test_ip3_une_source_illisible_n_est_pas_prise_pour_une_source_absente(tmp_path, capsys) -> None:
    source = tmp_path / "s.sqlite"
    source.mkdir()  # existe, mais SQLite ne peut pas l'ouvrir : ce n'est pas « absente »
    dest = tmp_path / "copie.sqlite"
    assert instantane.main(["telemetrie", str(source), str(dest)]) == 1
    sortie = capsys.readouterr()
    assert sortie.out == ""
    assert "telemetrie" in sortie.err
    assert not dest.exists()
