"""PUB-1, PUB-2, SON-1 à SON-5 et REG-1 : la chaîne Python de l'atelier (PR-ATELIER, tranche B2, plan du 25/11/2026).

- PUB-1, PUB-2 (ATELIER-D11) : `publication.PAR_GIT` se lit dans `RECO_PUBLICATION_PAR_GIT` (« 0 » : faux ; absente : vrai),
  et avec faux, `publier_episode` refuse avant tout appel à Git.
- SON-1 à SON-5 (ATELIER-D8, T7, T9 à T11, N-2) : `a-transcrire`, la sonde de la V1, que `transcrire` rejoue par la même
  fonction (F2) ; `transcrire --une` ; `--exiger-episodes` ; une sonde qui lève rend 2.
- REG-1 : `python tools/registre_chaine.py consolider --source <id>`, sous le verrou de la chaîne.
Aucun Docker, aucun réseau : un sous-processus seulement là où le plan exige un vrai code de sortie (SON-1, PUB-1).
"""
# ruff: noqa: F811 (les fixtures `content`, `depot` et `fichier` viennent des tests de la chaîne et du registre, importées)
from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
from pathlib import Path

import pytest

import publication
import registre_chaine
import review_lock
import sonde_chaine
import traiter_nouveaux_episodes as tne
from domain import registre_fichier as rf
from garde_ecriture import EcritureRefusee
from test_rattachement_relecture import SOURCE as SOURCE_REG
from test_rattachement_relecture import depot  # noqa: F401
from test_registre_chaine import _fiches, _journal, _mentions, _registre, fichier  # noqa: F401
from test_traiter_nouveaux_episodes import SOURCE, _episode, content  # noqa: F401

RACINE = Path(__file__).resolve().parents[1]
OUTILS = RACINE / "tools"


def _python(*args: str, variable: dict[str, str | None] | None = None, cwd: Path | None = None
            ) -> subprocess.CompletedProcess[str]:
    """Un vrai Python, `tools/` sur le chemin ; `variable` pose (ou, avec `None`, retire) des variables d'environnement."""
    env = {**os.environ, "PYTHONPATH": str(OUTILS), "PYTHONDONTWRITEBYTECODE": "1"}
    for nom, valeur in (variable or {}).items():
        if valeur is None:
            env.pop(nom, None)
        else:
            env[nom] = valeur
    return subprocess.run([sys.executable, *args], env=env, cwd=cwd, capture_output=True, text=True, timeout=60,
                          check=False)


# ===== PUB-1, PUB-2 : PAR_GIT ==============================================================================

@pytest.mark.parametrize(("valeur", "attendu"), [("0", "False"), (None, "True"), ("1", "True")],
                         ids=["zero", "absente", "un"])
def test_pub1_par_git_se_lit_dans_la_variable_et_vaut_vrai_sans_elle(valeur, attendu):
    r = _python("-c", "import publication; print(publication.PAR_GIT)",
                variable={"RECO_PUBLICATION_PAR_GIT": valeur})
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == attendu


class _GitInterdit:
    """Un faux Git que tout appel fait échouer : la publication coupée ne doit pas y toucher."""

    def __getattr__(self, nom):
        raise AssertionError(f"Git appelé ({nom}) alors que la publication par Git est coupée")


def test_pub1_publier_refuse_avant_tout_git_quand_la_publication_par_git_est_coupee(monkeypatch, tmp_path):
    monkeypatch.setattr(publication, "PAR_GIT", False)
    resultat = publication.publier_episode("s", "yt-1", "Titre", tmp_path / "e.json", git=_GitInterdit())
    assert resultat.refuse and "RECO_PUBLICATION_PAR_GIT" in resultat.refus and "révisions" in resultat.refus
    rapports, etat = [], {}
    code = publication.publier_les_episodes(
        "s", [(tmp_path / "e.json", {"guid": "yt-1", "title": "Titre"})], lambda _t: None, etat,
        rapporter=lambda _s, cle, texte, _n: rapports.append((cle, texte)), oublier=lambda *_a: None,
        git=_GitInterdit())
    assert code == 0 and etat.get("published", []) == []  # l'épisode reste à publier : le publieur le reprendra
    assert rapports and "Publication refusée" in rapports[0][1]


def test_pub2_sans_la_publication_par_git_la_reunion_et_la_garde_lisent_la_valeur(monkeypatch):
    import liens_reunion

    monkeypatch.setattr(liens_reunion, "_git", _GitInterdit)
    monkeypatch.setattr(publication, "PAR_GIT", False)
    assert liens_reunion._suivies("s", ["f1"], liens_reunion.Reunion()) == set()
    publication.exiger_perimetre({"RECO_RATTACHEMENT": "1", "RECO_OEUVRE_RELECTURE": "1"})
    monkeypatch.setattr(publication, "PAR_GIT", True)  # le même test, vrai : la garde joue, la réunion interroge Git
    with pytest.raises(publication.HorsPerimetre):
        publication.exiger_perimetre({"RECO_RATTACHEMENT": "1"})
    with pytest.raises(AssertionError, match="Git appelé"):
        liens_reunion._suivies("s", ["f1"], liens_reunion.Reunion())


# ===== SON-1 : une sonde qui lève rend 2 ===================================================================

def _sonde(corps: str) -> subprocess.CompletedProcess[str]:
    """`main` d'une vraie ligne de commande, la sonde `a-extraire` remplacée par `corps` (une expression)."""
    code = ("import sys, traiter_nouveaux_episodes as t\n"
            f"t.SONDES['a-extraire'] = ('à extraire', lambda s, st: {corps})\n"
            "sys.exit(t.main(['a-extraire', '--source', 'demo']))\n")
    return _python("-c", code)


def test_son1_une_sonde_qui_leve_rend_2_et_le_dit_une_vide_rend_1_une_pleine_0():
    panne = _sonde("(_ for _ in ()).throw(RuntimeError('lecture impossible'))")
    assert panne.returncode == 2, panne.stdout + panne.stderr  # et non 1, le code d'une exception non rattrapée
    assert "[ERROR]" in panne.stdout and "a-extraire" in panne.stdout and "lecture impossible" in panne.stdout
    assert _sonde("[]").returncode == 1
    assert _sonde("[1]").returncode == 0


def test_son1_la_panne_d_une_sonde_est_au_journal_avec_l_etape_la_source_et_la_cause(caplog):
    """Le même cas, dans ce processus : la mesure de couverture ne voit pas le sous-processus."""
    def leve(_source, _etat):
        raise RuntimeError("lecture impossible")

    assert sonde_chaine.executer("a-extraire", "demo", {"a-extraire": ("à extraire", leve)}, lambda _s: {}) == 2
    assert "Sonde a-extraire en panne pour demo : RuntimeError: lecture impossible" in caplog.text


# ===== SON-2 à SON-5 : a-transcrire, --une, --exiger-episodes ===============================================

def _guids(pending) -> list[str]:
    return [e["guid"] for _p, e in pending]


def test_son2_a_transcrire_prend_les_yt_a_transcriptstatus_absent_ou_none_pas_auto_ni_acast(content):
    sans_statut = _episode(content, "yt-sans")
    texte = json.loads(sans_statut.read_text(encoding="utf-8"))
    del texte["transcriptStatus"]
    sans_statut.write_text(json.dumps(texte), encoding="utf-8")
    _episode(content, "yt-none", status="none")
    _episode(content, "yt-auto", status="auto")
    _episode(content, "acast-1", status="none")
    assert sorted(_guids(tne.a_transcrire(SOURCE))) == ["yt-none", "yt-sans"]


def test_son3_transcrire_passe_par_a_transcrire_et_pas_par_sa_propre_condition(content, monkeypatch):
    _episode(content, "yt-a", status="none")
    choisi = _episode(content, "yt-b", status="none")
    vus = []
    monkeypatch.setattr(tne, "a_transcrire", lambda source_id: [(choisi, json.loads(choisi.read_text(encoding="utf-8")))])
    tne.transcrire(SOURCE, lambda _t: None, tne.load_state(SOURCE), transcriber=lambda s, p, *_a, **_k: vus.append(p))
    assert vus == [choisi]


def _faux_transcripteur(vus: list[str]):
    def transcripteur(_source, chemin, *_a, **_k):
        vus.append(chemin.stem)
        texte = json.loads(chemin.read_text(encoding="utf-8"))
        texte["transcriptStatus"] = "auto"
        chemin.write_text(json.dumps(texte), encoding="utf-8")
    return transcripteur


def test_son4_une_ne_transcrit_qu_un_episode_et_sans_elle_tous(content):
    for guid in ("yt-1", "yt-2", "yt-3"):
        _episode(content, guid, status="none")
    vus: list[str] = []
    tne.transcrire(SOURCE, lambda _t: None, tne.load_state(SOURCE), transcriber=_faux_transcripteur(vus), une=True)
    assert len(vus) == 1
    assert len(tne.a_transcrire(SOURCE)) == 2  # les deux autres restent `none`
    tne.transcrire(SOURCE, lambda _t: None, tne.load_state(SOURCE), transcriber=_faux_transcripteur(vus))
    assert len(vus) == 3 and tne.a_transcrire(SOURCE) == []  # sans `--une`, comme avant : tous les restants


def test_son4_une_transcription_qui_echoue_compte_comme_la_tentative_de_l_etape(content):
    """N-2 : `--une` tente un seul épisode, même en échec ; sinon le même échec boucherait les suivants sans fin."""
    _episode(content, "yt-1", status="none")
    _episode(content, "yt-2", status="none")
    appels, dits = [], []

    def echoue(_source, chemin, *_a, **_k):
        appels.append(chemin.stem)
        raise RuntimeError("whisper")

    code = tne.transcrire(SOURCE, dits.append, tne.load_state(SOURCE), transcriber=echoue, une=True)
    assert code == 0 and len(appels) == 1 and len(dits) == 1 and "whisper" in dits[0]


def _transcripteur_qui_echoue_sur(vus: list[str], defectueux: set[str]):
    def transcripteur(_source, chemin, *_a, **_k):
        vus.append(chemin.stem)
        if chemin.stem in defectueux:
            raise RuntimeError("whisper")
    return transcripteur


def test_son4_t1_4_une_prend_le_premier_episode_sans_echec_note_et_non_celui_qui_echoue_sans_fin(content):
    """T1-4 : sinon un épisode qui échoue à chaque tour est repris le premier, et les suivants n'ont jamais leur tour."""
    for guid in ("yt-1", "yt-2"):
        _episode(content, guid, status="none")
    etat = tne.load_state(SOURCE)
    etat["lastErrors"]["transcription:yt-1"] = "⚠️ Transcription impossible"  # le premier a déjà échoué
    vus: list[str] = []
    tne.transcrire(SOURCE, lambda _t: None, etat, transcriber=_transcripteur_qui_echoue_sur(vus, set()), une=True)
    assert vus == ["yt-2"]  # le second est passé au transcripteur, lui seul


def test_son4_t2_1_une_fait_tourner_les_episodes_en_echec_le_moins_recemment_tente_d_abord(content):
    """T2-1 : sinon `yt-1` (vidéo supprimée) est repris à chaque tour et `yt-2` (panne passagère) n'est plus jamais retenté."""
    for guid in ("yt-1", "yt-2"):
        _episode(content, guid, status="none")
    vus: list[str] = []
    for _tour in range(4):  # l'état passe par le disque entre deux tours, comme `tick.sh`
        etat = tne.load_state(SOURCE)
        etat["lastErrors"].update({"transcription:yt-1": "x", "transcription:yt-2": "x"})
        tne.transcrire(SOURCE, lambda _t: None, etat, transcriber=_transcripteur_qui_echoue_sur(vus, {"yt-1", "yt-2"}), une=True)
        tne.save_state(SOURCE, etat)
    assert vus == ["yt-1", "yt-2", "yt-1", "yt-2"]


def test_son4_t2_1_une_sans_episode_a_transcrire_ne_tente_rien(content):
    vus: list[str] = []
    assert tne.transcrire(SOURCE, lambda _t: None, tne.load_state(SOURCE), transcriber=_transcripteur_qui_echoue_sur(vus, set()), une=True) == 0
    assert vus == []


def test_son4_la_ligne_de_commande_passe_une_a_transcrire(content, monkeypatch):
    recu = []
    monkeypatch.setattr(tne, "transcrire", lambda *_a, **k: recu.append(k.get("une")) or 0)
    assert tne.main(["transcrire", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert tne.main(["transcrire", "--source", SOURCE, "--notify", "none"]) == 0
    assert recu == [True, False]


def test_la_sonde_a_bord_clics_se_lance_par_la_ligne_de_commande_de_la_chaine(content, monkeypatch):
    """BV-4b-1, mutation P149 : `a-bord-clics` figure parmi les étapes de la ligne de commande ; sans elle, argparse refuse (code 2) l'appel du tour."""
    import bord_clics_tour
    monkeypatch.setattr(bord_clics_tour, "a_appliquer", lambda **_k: [object()])
    assert tne.main(["a-bord-clics", "--source", SOURCE]) == 0
    monkeypatch.setattr(bord_clics_tour, "a_appliquer", lambda **_k: [])
    assert tne.main(["a-bord-clics", "--source", SOURCE]) == 1


def test_son5_exiger_episodes_rend_2_sur_un_dossier_absent_ou_vide_sinon_1(content, caplog):
    dossier = content / "episodes" / SOURCE
    assert dossier.is_dir() and not list(dossier.iterdir())  # vide
    assert tne.main(["a-transcrire", "--source", SOURCE, "--exiger-episodes"]) == 2
    assert "aucun épisode" in caplog.text.lower() and SOURCE in caplog.text
    dossier.rmdir()  # absent
    assert tne.main(["a-transcrire", "--source", SOURCE, "--exiger-episodes"]) == 2
    assert tne.main(["a-transcrire", "--source", SOURCE]) == 1  # sans l'option : « rien à faire »
    dossier.mkdir()
    _episode(content, "yt-auto", status="auto")
    assert tne.main(["a-transcrire", "--source", SOURCE, "--exiger-episodes"]) == 1  # des épisodes, rien à transcrire
    _episode(content, "yt-neuf", status="none")
    assert tne.main(["a-transcrire", "--source", SOURCE, "--exiger-episodes"]) == 0


# ===== REG-1 : registre_chaine.py consolider ===============================================================

def test_reg1_consolider_prend_le_verrou_de_la_chaine_et_rend_0(fichier, monkeypatch):
    vrai, roles = registre_chaine.consolider, []

    def espion(*args, **kw):
        roles.append(review_lock.role_tenu())
        return vrai(*args, **kw)

    monkeypatch.setattr(registre_chaine, "consolider", espion)
    assert registre_chaine.main(["consolider", "--source", SOURCE_REG]) == 0
    assert roles == ["pipeline"]
    assert review_lock.role_tenu() is None  # le verrou est rendu


def test_reg1_un_registre_faux_rend_1_avec_le_message_de_l_arret_et_n_ecrit_rien(fichier, capsys):
    _registre(fichier, {})
    chemin = fichier / rf.NOM
    doc = json.loads(chemin.read_text(encoding="utf-8"))
    doc["jusqua"] = 5  # « au-delà du journal » : un arrêt de `registre_fichier`
    chemin.write_text(json.dumps(doc), encoding="utf-8")
    avant = chemin.read_bytes()
    assert registre_chaine.main(["consolider", "--source", SOURCE_REG]) == 1
    assert "jusqua 5 au-delà du journal" in capsys.readouterr().err
    assert chemin.read_bytes() == avant and _journal() == [] and _fiches(fichier) == [] and _mentions(fichier) == []


@pytest.mark.parametrize("busy", [review_lock.PipelineLockBusy, review_lock.ServerLockBusy, EcritureRefusee])
def test_reg1_t1_8_un_verrou_pris_ou_une_ecriture_refusee_rend_75_et_pas_1(fichier, monkeypatch, capsys, busy):
    """T13 : 75 finit le tour en silence ; 1 déclencherait une alerte pour un « pas maintenant ». Table T-GARDE (§ 3.6) :
    `EcritureRefusee` hérite de `LockBusy`, que chaque appelant lit comme « pas maintenant, rien d'écrit »."""
    def occupe(**_k):
        raise busy("pas maintenant")

    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", occupe)
    assert registre_chaine.main(["consolider", "--source", SOURCE_REG]) == 75
    assert "pas maintenant" in capsys.readouterr().err  # la raison reste au journal


def test_reg1_le_script_se_lance_seul_et_exige_la_source():
    r = _python(str(OUTILS / "registre_chaine.py"), "consolider")
    assert r.returncode == 2 and "--source" in r.stderr  # argparse : le script a une ligne de commande


def test_constat_8_une_sonde_peut_donner_sa_propre_unite_et_les_autres_gardent_les_episodes(caplog: pytest.LogCaptureFixture) -> None:
    """Revue de BV-4b-1, tour 2, constat 8 : « 1 clic(s) du bord à appliquer », pas « 1 épisode(s) clic(s) du bord à appliquer » ;
    `nombre_a_transcrire` du tour relit encore « N épisode(s) à transcrire »."""
    sondes = {"a-bord-clics": ("à appliquer", lambda _s, _st: [1], "clic(s) du bord"), "a-transcrire": ("à transcrire", lambda _s, _st: [1, 2])}
    with caplog.at_level(logging.INFO, logger="reco"):
        assert sonde_chaine.executer("a-bord-clics", "demo", sondes, lambda _s: {}) == 0
        assert sonde_chaine.executer("a-transcrire", "demo", sondes, lambda _s: {}) == 0
    assert [m for m in caplog.messages if "à appliquer" in m or "à transcrire" in m] == ["1 clic(s) du bord à appliquer.", "2 épisode(s) à transcrire."]
    assert tne.SONDES["a-bord-clics"][2:] == ("clic(s) du bord",) and len(tne.SONDES["a-transcrire"]) == 2  # la vraie table
