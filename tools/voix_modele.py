"""voix_modele.py — le modèle de voix (ECAPA) et ce qui en dépend : chargement, son, empreintes, k-moyennes (PR-VOIX, tranche B, 15/12/2026).

Demande d'Étienne du 14/12/2026 (VOIX-V2). Plan `_shared/docs/reco-v2/plans/pr-voix.md`, § 3 : seul le service `voix` a torch, SpeechBrain
et scikit-learn ; tout s'importe **dans les fonctions**, pour que ce module et ceux qui l'importent (la sonde, les tests) se chargent
sans eux. Le modèle vit hors du dépôt, dans `/cache/voix/ecapa`, et se charge sans réseau (`HF_HUB_OFFLINE=1` dans le service) ;
`telecharger` est la seule commande qui lève cet interrupteur.

Le calcul reste dans `voix_calcul.py` : ici, seulement ce qui touche au modèle et au son. Le décodeur du son est celui de la chaîne
(`faster_whisper.decode_audio`, remarque 15 du journal du plan : le même que celui qui a transcrit l'épisode).
"""
from __future__ import annotations

import os
import sys
from collections.abc import Callable, Sequence
from pathlib import Path

import numpy as np

from voix_calcul import TRANCHE_S

MODELE = Path("/cache/voix/ecapa")
DEPOT = "speechbrain/spkrec-ecapa-voxceleb"
#: Révision de l'essai vérifié, relevée dans les métadonnées du modèle sur le PC de tests (revue de PR-VOIX, 15/12/2026). Sans elle,
#: `snapshot_download` suivrait la tête de la branche principale et le calcul vérifié pourrait changer sans qu'on le voie.
#: Risque accepté : torch 2.5.1 est touché par CVE-2025-32434 (`torch.load`, exécution de code à la lecture d'un fichier de poids
#: piégé) ; on le garde parce que le calcul vérifié en dépend. Il ne lit que ce modèle épinglé, venu d'un dépôt connu, dans un
#: conteneur sans réseau (`network_mode: none`).
REVISION = "0f99f2d0ebe89ac095bcc5903c4dd8f72b367286"
HZ = 16000
LOT = 64  # tranches encodées ensemble : la mémoire du service est bornée (plan § 6 : lots de 64 puis 16)


class ModeleAbsent(RuntimeError):
    """Le modèle n'est pas dans le cache : `telecharger` n'a pas été lancé (F4 : l'étape le dit, elle ne devine rien)."""


def charger(chemin: Path = MODELE):
    """Le modèle ECAPA du cache, sans réseau : `savedir` = `source`, SpeechBrain ne télécharge rien.

    `pretrained_path` est remplacé par le cache : le `hyperparams.yaml` du modèle nomme ses poids par le dépôt
    (`speechbrain/spkrec-ecapa-voxceleb`), et SpeechBrain les demandait alors à Hugging Face. Sur venus, le 16/12/2026, l'apprentissage
    est tombé là (`hf_hub_download() got an unexpected keyword argument 'use_auth_token'`, huggingface_hub 2.7 dans l'image) ;
    l'essai de l'Acer, qui avait huggingface_hub 0.25, ne l'avait pas vu. SpeechBrain pose dans le cache un lien
    `label_encoder.ckpt` : le service `voix` monte `/cache` en écriture."""
    if not (chemin / "hyperparams.yaml").is_file():
        raise ModeleAbsent(f"voix : modèle absent de {chemin} (lancer « voix_modele.py telecharger »)")
    from speechbrain.inference.speaker import EncoderClassifier
    return EncoderClassifier.from_hparams(source=str(chemin), savedir=str(chemin), run_opts={"device": "cpu"},
                                          overrides={"pretrained_path": str(chemin)})


def encodeur(modele) -> Callable[[np.ndarray], np.ndarray]:
    """Un lot de sons (n, échantillons) vers des empreintes (n, d) : l'enveloppe de torch autour du modèle."""
    import torch

    def encoder(lot: np.ndarray) -> np.ndarray:
        with torch.no_grad():
            return modele.encode_batch(torch.from_numpy(lot)).squeeze(1).numpy()
    return encoder


def lire_son(chemin: Path) -> np.ndarray:
    """Le son en mono, à 16 kHz, décodé comme la chaîne le décode (PyAV)."""
    from faster_whisper import decode_audio
    return decode_audio(str(chemin), sampling_rate=HZ)


def plongeur(signal: np.ndarray, encoder: Callable[[np.ndarray], np.ndarray],
             lot: int = LOT) -> Callable[[Sequence[tuple[float, float]]], np.ndarray]:
    """Le `plongeur` de `voix.calculer` : des tranches (début, fin) vers des empreintes de norme 1, `lot` à la fois.

    Une tranche qui déborde du son décodé lève (F4) : la durée de l'épisode et le son ne s'accordent pas, rien à deviner."""
    taille = round(TRANCHE_S * HZ)

    def plonger(tranches: Sequence[tuple[float, float]]) -> np.ndarray:
        if not tranches:
            return np.empty((0, 0))
        morceaux = []
        for debut, _ in tranches:
            i = round(debut * HZ)
            if i + taille > len(signal):
                raise ValueError(f"voix : la tranche de {debut} s dépasse le son décodé ({len(signal) / HZ:.1f} s)")
            morceaux.append(signal[i:i + taille])
        e = np.concatenate([encoder(np.stack(morceaux[i:i + lot])) for i in range(0, len(morceaux), lot)])
        return e / np.linalg.norm(e, axis=1, keepdims=True)
    return plonger


def kmeans(x: np.ndarray, k: int) -> np.ndarray:
    """Les k centres, déterministes (graine fixe) : ceux de l'essai, à passer à `voix_calcul.groupes_invites`."""
    from sklearn.cluster import KMeans
    return KMeans(n_clusters=k, n_init=10, random_state=0).fit(x).cluster_centers_


def telecharger(chemin: Path = MODELE) -> None:
    """Télécharge le modèle une fois. Seule commande qui lève `HF_HUB_OFFLINE` ; `huggingface_hub` lit la variable à son import,
    d'où le retrait avant l'import, dans un processus qui ne fait que cela (ce module ne l'importe pas en tête)."""
    os.environ.pop("HF_HUB_OFFLINE", None)
    from huggingface_hub import snapshot_download
    snapshot_download(DEPOT, local_dir=str(chemin), revision=REVISION)


def main(argv: Sequence[str]) -> int:
    if list(argv) != ["telecharger"]:
        print("usage : voix_modele.py telecharger", file=sys.stderr)
        return 2
    telecharger()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
