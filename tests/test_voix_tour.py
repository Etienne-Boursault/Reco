"""Tests de `tools/voix_tour.py` : la sonde, l'étape du tour et le son des références (PR-VOIX, tranche C1, 15/12/2026).

Plan `_shared/docs/reco-v2/plans/pr-voix.md`, § 3 : une ligne de la table d'états par test (le nom dit laquelle). Sans torch : un
décodeur, un encodeur et des k-moyennes factices. Attendus écrits en dur (F6). Test voisin cherché avant d'en écrire un :
`test_voix_apprendre.py` (même monde de fichiers) ; il ne pouvait pas l'étendre : ici la table d'états d'un épisode et ses codes.
"""
from __future__ import annotations

import importlib
import json
import logging
import sys
from pathlib import Path

import numpy as np
import pytest

import common
import test_traiter_nouveaux_episodes as tt
import traiter_nouveaux_episodes as tne
import transcribe
import voix
import voix_tour as vt
from review_lock import LockBusy

MIS = {"RECO_VOIX": "1"}
SOURCE = "src"


@pytest.fixture
def monde(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    for nom, dossier in (("OUTPUT_DIR", "output"), ("AUDIO_DIR", "output/audio"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    monkeypatch.delenv("RECO_BANDEAUX", raising=False)
    return tmp_path


def _signal() -> np.ndarray:
    """120 s : valeur 1 avant 35 s (Kyan), 2 jusqu'à 60 s (Navo), 3 ensuite (une voix inconnue : l'invité)."""
    t = np.arange(16000 * 120)
    return np.where(t < 16000 * 35, 1.0, np.where(t < 16000 * 60, 2.0, 3.0)).astype(np.float32)


def _encoder(lot: np.ndarray) -> np.ndarray:
    m = lot.mean(axis=1)
    return np.where((m < 1.5)[:, None], [[1.0, 0.0]], np.where((m < 2.5)[:, None], [[0.0, 1.0]], [[1.0, 1.0]]))


def _ressources(source_id: str, saison: object) -> vt.Ressources:
    return vt.Ressources({"Kyan": np.array([1.0, 0.0]), "Navo": np.array([0.0, 1.0])}, 6, _encoder, lambda _p: _signal(),
                         lambda x, _k: x.mean(axis=0, keepdims=True))


def _ep(guid: str, saison: int = 6, numero: int = 1, **champs) -> dict:
    return {"guid": guid, "season": saison, "number": numero, "guests": ["Un invité"], **champs}


def _son(guid: str, nom: str = "-yt.m4a", dossier: str = SOURCE) -> Path:
    p = common.AUDIO_DIR / dossier / f"{common.slugify(guid)}{nom}"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(b"x")
    return p


def _carte(monde: Path, guid: str, ident: str, ts: str, **champs) -> Path:
    p = monde / "recos" / SOURCE / f"{guid}-{ident}.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({"id": ident, "episodeGuid": guid, "timestamp": ts, **champs}), encoding="utf-8")
    return p


def _fichier(guid: str, etat: str, essais: int = 1) -> None:
    voix.ecrire(SOURCE, guid, {"v": 1, "etat": etat, "essais": essais, "raison": None, "references": None, "cartes": {}})


def _etat(*extraits: str, finalises: tuple[str, ...] = ()) -> dict:
    return {"extracted": list(extraits), "finalized": list(finalises)}


def _liste(*episodes: dict) -> list[tuple[Path, dict]]:
    return [(Path(e["guid"]), e) for e in episodes]


# ===== la sonde et la table d'états (§ 3) ==========================================================================

def test_la_sonde_n_importe_ni_torch_ni_le_modele(monkeypatch: pytest.MonkeyPatch, monde: Path) -> None:
    for nom in ("voix_tour", "voix_modele", "voix_apprendre"):
        monkeypatch.delitem(sys.modules, nom, raising=False)
    for nom in ("torch", "speechbrain", "sklearn"):
        monkeypatch.setitem(sys.modules, nom, None)  # un `import torch` lèverait
    neuf = importlib.import_module("voix_tour")
    ep = _ep("yt-a")
    assert neuf.sonde(SOURCE, _etat("yt-a"), _liste(ep), env=MIS) == _liste(ep)
    assert "voix_modele" not in sys.modules and "voix_apprendre" not in sys.modules


@pytest.mark.parametrize(("extrait", "finalise", "fichier", "essais", "son", "attendu"), [
    (False, False, None, 0, True, "rien"),             # pas encore extrait : rien
    (True, False, None, 0, True, "calculer"),          # extrait, fichier absent, son là
    (True, False, None, 0, False, "sans-son"),         # extrait, fichier absent, son absent
    (True, False, "a-reprendre", 2, True, "calculer"),  # deux essais : un troisième
    (True, False, "a-reprendre", 3, True, "sans-essais"),  # trois essais comptés : sans
    (True, False, "a-reprendre", 3, False, "sans-essais"),
    (True, False, "fait", 1, True, "effacer"),         # fait, son resté : on l'efface
    (True, False, "fait", 1, False, "rien"),
    (True, False, "sans", 0, True, "effacer"),
    (True, False, "sans", 0, False, "rien"),
    (True, True, None, 0, True, "effacer"),            # finalisé sans fichier : le son s'efface
    (True, True, None, 0, False, "rien"),
    (True, True, "illisible", 0, True, "effacer"),     # finalisé : le fichier n'est pas lu
    (True, True, "illisible", 0, False, "rien"),
    (True, False, "illisible", 0, True, "illisible"),
    (True, False, "illisible", 0, False, "illisible"),
])
def test_la_table_d_etats_une_ligne_par_cas(monde: Path, extrait, finalise, fichier, essais, son, attendu) -> None:
    if fichier == "illisible":
        voix.chemin(SOURCE, "yt-a").parent.mkdir(parents=True)
        voix.chemin(SOURCE, "yt-a").write_text("{pas du json", encoding="utf-8")
    elif fichier:
        _fichier("yt-a", fichier, essais)
    if son:
        _son("yt-a")
    state = _etat(*(["yt-a"] if extrait else []), finalises=("yt-a",) if finalise else ())
    assert vt.juger(SOURCE, _ep("yt-a"), state).action == attendu
    assert bool(vt.sonde(SOURCE, state, _liste(_ep("yt-a")), env=MIS)) is (attendu != "rien")


def test_interrupteur_coupe_la_sonde_ne_lit_rien_et_l_etape_rend_0(monde: Path) -> None:
    voix.chemin(SOURCE, "yt-a").parent.mkdir(parents=True)
    voix.chemin(SOURCE, "yt-a").write_text("{pas du json", encoding="utf-8")  # illisible : la sonde y verrait du travail
    son = _son("yt-a")
    liste = _liste(_ep("yt-a"))
    assert vt.sonde(SOURCE, _etat("yt-a"), liste, env={}) == []
    assert vt.etape(SOURCE, liste, _etat("yt-a"), env={"RECO_VOIX": "0"}, ressources=_ressources) == 0
    assert son.exists() and voix.chemin(SOURCE, "yt-a").read_text(encoding="utf-8") == "{pas du json"


def test_la_sonde_range_du_plus_ancien_au_plus_recent(monde: Path) -> None:
    eps = [_ep("yt-a", 6, 2), _ep("yt-b", 5, 9), _ep("yt-c", 6, 1)]  # l'ordre des guids n'est pas celui des épisodes
    for e in eps:
        _son(e["guid"])
    vus = [e["guid"] for _, e in vt.sonde(SOURCE, _etat("yt-a", "yt-b", "yt-c"), _liste(*eps), env=MIS)]
    assert vus == ["yt-b", "yt-c", "yt-a"]


# ===== l'étape =====================================================================================================

def test_calculer_ecrit_fait_pour_toutes_les_cartes_puis_efface_le_son(monde: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RECO_BANDEAUX", "1")  # les cartes de bandeau comptent aussi, quoi que dise ce filtre
    brouillon = _carte(monde, "yt-a", "r1", "0:00:20", status="draft")
    validee = _carte(monde, "yt-a", "r2", "0:00:40", status="validated")
    bandeau = _carte(monde, "yt-a", "r3", "0:00:20", status="draft", extractors=["bandeau"])
    avant = [p.read_bytes() for p in (brouillon, validee, bandeau)]
    son = _son("yt-a")
    assert vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=_ressources) == 0
    doc = voix.lire(SOURCE, "yt-a")
    assert doc["etat"] == "fait" and doc["essais"] == 1 and doc["references"] is None
    assert sorted(doc["cartes"]) == ["r1", "r2", "r3"]  # trois cartes, un seul fichier de son
    assert doc["cartes"]["r1"]["gagnant"] == "Kyan" and doc["cartes"]["r1"]["tranches"] == 15
    assert doc["cartes"]["r1"]["ponderes"] == {"Kyan": 23, "Navo": 0, "invité": 0}
    assert doc["cartes"]["r2"]["gagnant"] == "Navo"  # 0:00:40 : tranches de 39 s à 50 s
    assert not son.exists()
    assert [p.read_bytes() for p in (brouillon, validee, bandeau)] == avant  # aucune carte touchée


def test_references_d_une_autre_saison_se_notent(monde: Path) -> None:
    _carte(monde, "yt-a", "r1", "0:00:20")
    _son("yt-a")
    vt.etape(SOURCE, _liste(_ep("yt-a", saison=7)), _etat("yt-a"), env=MIS, ressources=_ressources)
    assert voix.lire(SOURCE, "yt-a")["references"] == "saison 6"


def test_l_essai_est_compte_avant_un_calcul_qui_leve_et_le_son_reste(monde: Path) -> None:
    _carte(monde, "yt-a", "r1", "0:00:20")
    son = _son("yt-a")

    def casse(_s, _saison):
        return vt.Ressources({"Kyan": np.array([1.0, 0.0])}, 6, _encoder, lambda _p: (_ for _ in ()).throw(RuntimeError("décodage")), None)

    with pytest.raises(RuntimeError, match="décodage"):
        vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=casse)
    assert voix.lire(SOURCE, "yt-a")["etat"] == "a-reprendre" and voix.lire(SOURCE, "yt-a")["essais"] == 1
    assert son.exists()


def test_f17_le_fichier_fait_qui_ne_s_ecrit_pas_laisse_le_son(monde: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _carte(monde, "yt-a", "r1", "0:00:20")
    son = _son("yt-a")
    vraie = voix.ecrire

    def ecrire(source_id, guid, doc):
        if doc["etat"] == "fait":
            raise OSError("disque plein")
        vraie(source_id, guid, doc)

    monkeypatch.setattr(voix, "ecrire", ecrire)
    with pytest.raises(OSError, match="disque plein"):
        vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=_ressources)
    assert son.exists()


def test_f17_un_fichier_relu_autrement_est_une_note_et_le_son_reste(monde: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _carte(monde, "yt-a", "r1", "0:00:20")
    son = _son("yt-a")
    vraie = voix.lire
    appels = []

    def lire(source_id, guid):
        appels.append(1)
        doc = vraie(source_id, guid)
        return {**doc, "essais": 9} if doc and doc["etat"] == "fait" else doc

    monkeypatch.setattr(voix, "lire", lire)
    assert vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=_ressources) == 4
    assert son.exists()


def test_references_ou_modele_absents_sont_une_note_sans_rien_ecrire_et_l_episode_suivant_passe(monde: Path) -> None:
    vieux, neuf = _ep("yt-a", 5, 1), _ep("yt-b", 6, 1)
    _carte(monde, "yt-b", "r1", "0:00:20")
    s_vieux, s_neuf = _son("yt-a"), _son("yt-b")

    def ressources(source_id, saison):
        if saison == 5:
            raise vt.RessourcesAbsentes("ReferencesInsuffisantes: saison 5")
        return _ressources(source_id, saison)

    assert vt.etape(SOURCE, _liste(vieux, neuf), _etat("yt-a", "yt-b"), env=MIS, ressources=ressources) == 4
    assert voix.lire(SOURCE, "yt-a") is None and s_vieux.exists()
    assert voix.lire(SOURCE, "yt-b")["etat"] == "fait" and not s_neuf.exists()


def test_un_fichier_illisible_est_saute_sans_etre_touche(monde: Path) -> None:
    vieux, neuf = _ep("yt-a", 5, 1), _ep("yt-b", 6, 1)
    p = voix.chemin(SOURCE, "yt-a")
    p.parent.mkdir(parents=True)
    p.write_text("{pas du json", encoding="utf-8")
    s_vieux, _ = _son("yt-a"), _son("yt-b")
    assert vt.etape(SOURCE, _liste(vieux, neuf), _etat("yt-a", "yt-b"), env=MIS, ressources=_ressources) == 4
    assert p.read_text(encoding="utf-8") == "{pas du json" and s_vieux.exists()
    assert voix.lire(SOURCE, "yt-b")["etat"] == "fait"


def test_plusieurs_sons_sont_une_note_sans_rien_ecrire(monde: Path) -> None:
    a, b = _son("yt-a", "-yt.m4a"), _son("yt-a", ".mp3")
    assert vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=_ressources) == 4
    assert voix.lire(SOURCE, "yt-a") is None and a.exists() and b.exists()


def test_trois_essais_comptes_donnent_sans_et_le_son_s_efface(monde: Path) -> None:
    _fichier("yt-a", "a-reprendre", 3)
    son = _son("yt-a")
    assert vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=_ressources) == 0
    assert voix.lire(SOURCE, "yt-a") == {"v": 1, "etat": "sans", "essais": 3, "raison": "trois essais", "references": None, "cartes": {}}
    assert not son.exists()


def test_son_absent_donne_sans_sans_calcul(monde: Path) -> None:
    def interdit(*_a):
        raise AssertionError("aucune ressource sans son")

    assert vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=interdit) == 0
    assert voix.lire(SOURCE, "yt-a") == {"v": 1, "etat": "sans", "essais": 0, "raison": "son absent", "references": None, "cartes": {}}


@pytest.mark.parametrize("etat", ["fait", "sans"])
def test_fait_ou_sans_avec_un_son_resté_n_efface_que_le_son(monde: Path, etat: str) -> None:
    _fichier("yt-a", etat, 1)
    avant = voix.chemin(SOURCE, "yt-a").read_bytes()
    son = _son("yt-a")
    assert vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=_ressources) == 0
    assert not son.exists() and voix.chemin(SOURCE, "yt-a").read_bytes() == avant


def test_un_son_qui_ne_s_efface_pas_est_journalise_avec_son_compte(monde: Path, monkeypatch: pytest.MonkeyPatch,
                                                                    caplog: pytest.LogCaptureFixture) -> None:
    _fichier("yt-a", "fait")
    tenace = _son("yt-a", "-yt.m4a")
    _son("yt-a", ".mp3")  # deux fichiers touchés, un seul reste
    vraie = Path.unlink

    def unlink(self, *a, **k):
        if self == tenace:
            raise PermissionError("verrouillé")
        vraie(self, *a, **k)

    monkeypatch.setattr(Path, "unlink", unlink)
    with caplog.at_level(logging.WARNING):
        assert vt.etape(SOURCE, _liste(_ep("yt-a")), _etat("yt-a"), env=MIS, ressources=_ressources) == 0
    assert "1 fichier(s) de son non effacé(s) pour yt-a : ['yt-a-yt.m4a']" in caplog.text


def test_un_seul_episode_par_passage_le_plus_ancien_d_abord(monde: Path) -> None:
    eps = [_ep("yt-a", 6, 2), _ep("yt-b", 6, 1)]  # yt-b est le plus ancien malgré son guid
    for e in eps:
        _carte(monde, e["guid"], "r" + e["guid"][-1], "0:00:20")
        _son(e["guid"])
    assert vt.etape(SOURCE, _liste(*eps), _etat("yt-a", "yt-b"), env=MIS, ressources=_ressources) == 0
    assert voix.lire(SOURCE, "yt-b")["etat"] == "fait" and voix.lire(SOURCE, "yt-a") is None
    assert transcribe.fichiers_audio(SOURCE, "yt-a") and not transcribe.fichiers_audio(SOURCE, "yt-b")


def test_le_verrou_pris_rend_75(monde: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import traiter_nouveaux_episodes as tne

    def refuse(*_a, **_k):
        raise LockBusy("tenu")

    monkeypatch.setattr(tne, "_youtube_episodes", lambda _s: [])
    monkeypatch.setattr(tne, "load_state", lambda _s: _etat())
    monkeypatch.setattr(vt, "etape", refuse)
    assert vt.main(["voix", "--source", SOURCE]) == 75


# ===== le son des références =======================================================================================

def test_son_references_choisit_les_saisons_les_mieux_connues_et_saute_le_son_deja_la(monde: Path,
                                                                                       capsys: pytest.CaptureFixture) -> None:
    (monde / "episodes" / SOURCE).mkdir(parents=True)
    for guid, saison, nb in (("g1", 6, 3), ("g2", 6, 2), ("g3", 6, 1), ("g4", 5, 9), ("g5", 6, 0)):
        (monde / "episodes" / SOURCE / f"{guid}.json").write_text(json.dumps(_ep(guid, saison)), encoding="utf-8")
        for i in range(nb):
            _carte(monde, guid, f"{guid}-{i}", "0:00:20", recommendedBy="Kyan Khojandi", status="validated")
    for i in range(8):  # des brouillons à recommandeur : ils ne comptent pas (g5 n'a que cela)
        _carte(monde, "g5", f"g5-brouillon-{i}", "0:00:20", recommendedBy="Navo", status="draft")
    _son("g1", dossier="voix-references/" + SOURCE)  # déjà là, dans le dossier des références : pas retéléchargé
    _son("g2")  # le son de l'étape, dans le dossier ordinaire : ce n'est pas un son de référence
    pris = []
    choisis = vt.son_references(SOURCE, 6, telecharger=lambda _s, e: pris.append(e["guid"]) or Path(), nombre=2)
    assert choisis == ["g1", "g2"] and pris == ["g2"]
    assert "voix : saison 6, 2 épisode(s) choisi(s) sur 3 avec des recommandeurs connus, 1 son(s) téléchargé(s)" in capsys.readouterr().out


def test_le_son_des_references_se_telecharge_hors_du_dossier_de_l_etape(monde: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    vus = []
    monkeypatch.setattr(transcribe, "_resolve_audio", lambda source, episode: vus.append(source) or (Path("x"), "youtube"))
    vt._telecharger_son(SOURCE, _ep("g1"))
    assert vus == ["voix-references/src"]


def test_l_etape_n_efface_pas_le_son_des_references_d_un_episode_finalise(monde: Path) -> None:
    """Revue de PR-VOIX, constat 3 : `juger` rend `effacer` pour tout épisode finalisé qui a du son ; le son téléchargé pour
    l'apprentissage ne doit être ni vu par la sonde ni effacé par l'étape."""
    reference = _son("yt-a", dossier="voix-references/" + SOURCE)
    ep, etat = _ep("yt-a"), _etat("yt-a", finalises=("yt-a",))
    assert vt.juger(SOURCE, ep, etat).action == "rien" and vt.sonde(SOURCE, etat, _liste(ep), env=MIS) == []
    assert vt.etape(SOURCE, _liste(ep), etat, env=MIS, ressources=_ressources) == 0
    assert reference.exists()
    ordinaire = _son("yt-a")  # le son de l'étape, lui, s'efface toujours
    assert vt.etape(SOURCE, _liste(ep), etat, env=MIS, ressources=_ressources) == 0
    assert not ordinaire.exists() and reference.exists()


# ===== le son : règle commune et accroche dans la chaîne (voisins : test_transcribe, test_traiter_nouveaux_episodes, ===
# test_voix_apprendre ; leurs fichiers ont un plafond de longueur figé, qui ne peut que baisser, d'où ces tests ici) ====

content, inbox = tt.content, tt.inbox  # les fixtures de la chaîne, réutilisées (F2)


def test_retirer_audio_efface_les_deux_formes_de_nom_et_laisse_les_autres(monde: Path) -> None:
    _son("yt-a", "-yt.m4a"), _son("yt-a", ".mp3"), _son("yt-b", "-yt.m4a")
    assert [p.name for p in transcribe.fichiers_audio(SOURCE, "yt-a")] == ["yt-a-yt.m4a", "yt-a.mp3"]
    assert transcribe.retirer_audio(SOURCE, "yt-a") == []
    assert [p.name for p in (common.AUDIO_DIR / SOURCE).iterdir()] == ["yt-b-yt.m4a"]
    assert transcribe.retirer_audio(SOURCE, "yt-a") == []  # déjà retiré : rien à rendre, rien à lever


def test_un_son_qui_ne_s_efface_pas_est_journalise_par_l_apprentissage(monde: Path, monkeypatch: pytest.MonkeyPatch,
                                                                        caplog: pytest.LogCaptureFixture) -> None:
    import voix_apprendre as va
    son = _son("g1", ".mp3", dossier="voix-references/" + SOURCE)
    vraie = Path.unlink
    monkeypatch.setattr(Path, "unlink", lambda self, *a, **k: (_ for _ in ()).throw(PermissionError("x")) if self == son else vraie(self, *a, **k))
    va.enregistrer(SOURCE, 6, {"centres": {"Kyan": [1.0, 0.0]}}, [son])
    assert son.exists() and "voix : 1 fichier(s) de son non effacé(s) : ['g1.mp3']" in caplog.text


@pytest.mark.parametrize(("env", "reste"), [("", False), ("1", True)])
def test_le_son_reste_pour_l_etape_voix_interrupteur_mis(content, inbox, monkeypatch: pytest.MonkeyPatch, env: str, reste: bool) -> None:
    monkeypatch.setenv("RECO_VOIX", env)
    tt._episode(content, "yt-ready", status="auto", transcript=True)
    audio = common.AUDIO_DIR / tt.SOURCE / "yt-ready-yt.m4a"
    audio.parent.mkdir(parents=True)
    audio.write_bytes(b"x")
    tne.extraire(tt.SOURCE, inbox, tne.load_state(tt.SOURCE), review_url="u", client_factory=lambda: "c",
                 extractor=lambda *a, **k: 4, lock=tt._no_lock, model="m", preciseur=tt._sans_precision)
    assert audio.exists() is reste


def test_la_sonde_a_voix_est_enregistree_et_suit_l_interrupteur(content, monkeypatch: pytest.MonkeyPatch) -> None:
    tt._episode(content, "yt-ready", status="auto", transcript=True)
    audio = common.AUDIO_DIR / tt.SOURCE / "yt-ready-yt.m4a"
    audio.parent.mkdir(parents=True)
    audio.write_bytes(b"x")
    state = {**tne.load_state(tt.SOURCE), "extracted": ["yt-ready"]}
    sonde = tne.SONDES["a-voix"][1]
    monkeypatch.delenv("RECO_VOIX", raising=False)
    assert "a-voix" in tne.STEPS and sonde(tt.SOURCE, state) == []
    monkeypatch.setenv("RECO_VOIX", "1")
    assert [e["guid"] for _, e in sonde(tt.SOURCE, state)] == ["yt-ready"]
