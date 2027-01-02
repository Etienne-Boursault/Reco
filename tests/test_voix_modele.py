"""Tests de `tools/voix_modele.py` : empreintes par lots, k-moyennes, téléchargement, chargement (PR-VOIX, tranche B, 15/12/2026).

Plan § 3 et § 5. Sans torch ni SpeechBrain : un encodeur factice, des signaux écrits à la main. Le vrai modèle se joue sur le PC de
tests (H1). Test voisin cherché avant d'en écrire un : `test_voix.py` (même sujet, mais le `plongeur` y est factice et le module
`voix_modele` n'existait pas) ; il ne pouvait pas l'étendre.
"""
from __future__ import annotations

import subprocess
import sys
import types
from pathlib import Path

import numpy as np
import pytest

import voix_modele as vm

TOOLS = Path(vm.__file__).resolve().parent


def _encodeur_factice(vus: list[int]):
    """Une empreinte (premier échantillon de la tranche, 4) par tranche ; garde la taille de chaque lot reçu."""
    def encoder(lot: np.ndarray) -> np.ndarray:
        vus.append(len(lot))
        return np.stack([lot[:, 0], np.full(len(lot), 4.0)], axis=1)
    return encoder


def test_le_plongeur_rend_des_empreintes_de_norme_1_par_lots_de_64() -> None:
    signal = np.zeros(16000 * 200, dtype=np.float32)
    signal[0] = 3.0  # début de la 1re tranche : (3, 4) -> (0,6 ; 0,8) ; la 2e commence à 12000 : (0, 4) -> (0 ; 1)
    vus: list[int] = []
    tranches = [(i * 0.75, i * 0.75 + 1.5) for i in range(150)]
    e = vm.plongeur(signal, _encodeur_factice(vus))(tranches)
    assert vus == [64, 64, 22]
    assert e.shape == (150, 2)
    np.testing.assert_allclose(e[:2], [[0.6, 0.8], [0.0, 1.0]], atol=1e-6)
    np.testing.assert_allclose(np.linalg.norm(e, axis=1), 1.0, atol=1e-6)


def test_la_tranche_est_lue_a_son_debut_dans_le_son() -> None:
    signal = np.zeros(16000 * 10, dtype=np.float32)
    signal[16000 * 5] = 3.0  # la tranche (5,0 ; 6,5) commence là ; une lecture décalée verrait (0, 4)
    e = vm.plongeur(signal, _encodeur_factice([]))([(5.0, 6.5)])
    np.testing.assert_allclose(e, [[0.6, 0.8]], atol=1e-6)


def test_une_tranche_hors_du_son_leve_au_lieu_de_deviner() -> None:
    plonger = vm.plongeur(np.zeros(16000 * 10, dtype=np.float32), _encodeur_factice([]))
    with pytest.raises(ValueError, match="dépasse le son décodé"):
        plonger([(9.0, 10.5)])  # finit à 10,5 s pour un son de 10 s
    assert plonger([]).shape[0] == 0


def test_kmeans_est_deterministe_et_rend_les_centres() -> None:
    pytest.importorskip("sklearn")
    x = np.array([[0.0, 0.0], [0.0, 2.0], [10.0, 0.0], [10.0, 2.0]])
    c = vm.kmeans(x, 2)
    assert sorted(c.tolist()) == [[0.0, 1.0], [10.0, 1.0]]
    np.testing.assert_array_equal(c, vm.kmeans(x, 2))


def test_telecharger_leve_l_interrupteur_hors_ligne_et_lui_seul(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    vu: dict = {}
    faux = types.ModuleType("huggingface_hub")
    faux.snapshot_download = lambda depot, local_dir, revision: vu.update(
        depot=depot, dossier=local_dir, revision=revision, hors_ligne=vm.os.environ.get("HF_HUB_OFFLINE"))
    monkeypatch.setitem(sys.modules, "huggingface_hub", faux)
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    assert vm.main(["telecharger"]) == 0
    # la révision de l'essai vérifié, écrite en dur : le modèle est épinglé (revue de PR-VOIX, constat 8)
    assert vu == {"depot": "speechbrain/spkrec-ecapa-voxceleb", "dossier": str(vm.MODELE),
                  "revision": "0f99f2d0ebe89ac095bcc5903c4dd8f72b367286", "hors_ligne": None}
    assert vm.main(["autre"]) == 2  # aucune autre commande, donc aucun autre moyen de lever l'interrupteur


def test_charger_sans_modele_dit_quoi_faire(tmp_path: Path) -> None:
    with pytest.raises(vm.ModeleAbsent, match="telecharger"):
        vm.charger(tmp_path / "ecapa")


def test_charger_lit_les_poids_dans_le_cache_et_pas_sur_le_depot(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Le `hyperparams.yaml` du modèle nomme ses poids par le dépôt (`pretrained_path: speechbrain/spkrec-ecapa-voxceleb`) :
    sans `overrides`, SpeechBrain les demandait à Hugging Face, hors ligne, et l'apprentissage est tombé sur venus le 16/12/2026."""
    (tmp_path / "hyperparams.yaml").write_text("pretrained_path: speechbrain/spkrec-ecapa-voxceleb\n", encoding="utf-8")
    vu: dict = {}

    class FauxEncodeur:
        @staticmethod
        def from_hparams(**kw):
            vu.update(kw)
            return "modele"

    for nom in ("speechbrain", "speechbrain.inference"):
        monkeypatch.setitem(sys.modules, nom, types.ModuleType(nom))
    faux = types.ModuleType("speechbrain.inference.speaker")
    faux.EncoderClassifier = FauxEncodeur
    monkeypatch.setitem(sys.modules, "speechbrain.inference.speaker", faux)
    assert vm.charger(tmp_path) == "modele"
    assert vu == {"source": str(tmp_path), "savedir": str(tmp_path), "run_opts": {"device": "cpu"},
                  "overrides": {"pretrained_path": str(tmp_path)}}


def test_le_module_se_charge_sans_torch_ni_speechbrain_ni_sklearn() -> None:
    code = ("import sys; sys.path.insert(0, sys.argv[1]); import voix_modele, voix_apprendre; "
            "print(sorted({'torch', 'speechbrain', 'sklearn', 'faster_whisper'} & set(sys.modules)))")
    sortie = subprocess.run([sys.executable, "-c", code, str(TOOLS)], capture_output=True, text=True, timeout=120, check=True)
    assert sortie.stdout.strip() == "[]"
