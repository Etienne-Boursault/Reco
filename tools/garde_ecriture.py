"""garde_ecriture.py — la garde d'écriture de la V2 (PR-ATELIER, plan du 25/11/2026, table T-GARDE, § 3.6 ; M-05).

ATELIER-D5 : la garde M-05 a deux couches, l'entrée `deploy/venus-v2/entree.sh` des conteneurs d'étape (couche 1), et
celle-ci, dans les outils Python (couche 2). Elle n'est active que sous `RECO_GARDE_ECRITURE=1`, que pose le `compose` de
la V2, et lui seul : sur le poste, dans les tests et pour la V1, rien ne change.
ATELIER-D22 : elle joue aussi à la prise du verrou de la chaîne (`review_lock.acquire_pipeline_lock`, `force` ou non),
et son refus `EcritureRefusee` hérite de `LockBusy` : un outil sans droit s'arrête avant sa première écriture, et
l'écrivain du publieur rend son code 4 (« attendre ») hors d'un tour, par son chemin d'aujourd'hui (D226).

  G0  RECO_GARDE_ECRITURE absente ou autre que « 1 »                  -> rien ne change
  G1  chemin réel hors de CONTENT_DIR, OUTPUT_DIR et des vignettes     -> écrit
  G1b chemin réel sous OUTPUT_DIR/bord (le service `bord`, BV-4a, R-2)  -> écrit, sans preuve du tour
  G2  ce processus tient le rôle `server` (la relecture)              -> écrit, ou prend le verrou
  G3  la preuve du tour tient                                          -> écrit, ou prend le verrou
  G4  RECO_TOUR_VERROU=1, mais la preuve ne tient pas                  -> refus, journalisé (F4)
  G5  sinon : `pipeline` ou `force` sans preuve, ou aucun rôle         -> refus, journalisé (F4)

La preuve, vérifiée une fois par processus : RECO_TOUR_VERROU=1, le descripteur 7 ouvert sur L3 et le 9 sur L1 (même
périphérique, même inode que les chemins d'`entree.sh`), et un `flock` non bloquant qui réussit sur chacun. Tant que
l'entrée vit, il ne réussit que sur la description de fichier qu'elle a ouverte, et dont ce processus a hérité : la
preuve dit « ce processus a hérité les verrous du tour », et non « quelqu'un tient L3 ». Qui ouvrirait lui-même les deux
fichiers sur 7 et 9, verrous libres, passerait : un geste voulu, hors de la portée de la garde (AT-Q2).
Le trou qui reste : une écriture directe (`Path.write_text`, `open(…, "w")`) n'appelle pas la garde (§ 3.6).
"""
from __future__ import annotations

import contextlib
import functools
import os
from pathlib import Path

import common
import vignettes_episodes
from review_lock import LockBusy, role_tenu

REMEDE = "lancer l'outil par outil-v2.sh, qui le fait tourner dans un tour de la chaîne"


def dossier_bord() -> Path:
    """Le dossier du bord que G1b laisse écrire : `OUTPUT_DIR/bord`, résolu à l'appel. Source unique (revue de BV-4a, dernier tour,
    constat 6) : la garde le lit, et `bord_distant.dossier()` ne suit `RECO_BORD_DIR` sous la garde que s'il y tient."""
    return Path(common.OUTPUT_DIR).resolve() / "bord"


class EcritureRefusee(LockBusy):
    """La garde refuse : pas maintenant, rien n'est écrit (ATELIER-D22)."""


def preuve_du_tour() -> bool:
    """G3 : les descripteurs 7 (L3) et 9 (L1) hérités d'`entree.sh`, verrous compris. Jamais sous Windows."""
    prefixe = os.environ.get("RECO_ENTREE_VERROUS", "")  # celui des tests d'`entree.sh` ; vide en service
    pris: list[int] = []  # T1-12 : les verrous que cette preuve a pris elle-même, à rendre si la suite échoue
    try:
        import fcntl  # ici : ce module n'existe pas sous Windows
        couples = ((7, prefixe + "/verrous/etape.lock"), (9, prefixe + "/verrous-v1/reco-tick.lock"))
        for fd, chemin in couples:  # les deux identités avant tout `flock` : un refus ne doit rien prendre
            if not os.path.samestat(os.fstat(fd), os.stat(chemin)):
                raise OSError(f"le descripteur {fd} n'est pas ouvert sur {chemin}")
        for fd, chemin in couples:
            libre = _libre(chemin)  # libre avant : ce `flock` le prendra, et il faudra le rendre ; pris avant : hérité
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if libre:
                pris.append(fd)
    except (ImportError, OSError) as exc:  # F4 : la raison au journal ; le refus G4 suit
        for fd in pris:
            with contextlib.suppress(OSError):
                fcntl.flock(fd, fcntl.LOCK_UN)
        common.log.warning("garde d'écriture : la preuve du tour ne tient pas : %s", exc)
        return False
    return True


def _libre(chemin: str) -> bool:
    """Personne ne tient `chemin` : un `flock` non bloquant sur une ouverture neuve, rendu aussitôt par la fermeture."""
    import fcntl
    with open(chemin, "rb") as autre:
        try:
            fcntl.flock(autre, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        return True


@functools.cache
def _tour_prouve() -> bool:
    return preuve_du_tour()


def exiger(chemin: Path | None) -> None:
    """Lève `EcritureRefusee`, journalisée, si ce processus ne peut écrire `chemin` (None : prendre le verrou)."""
    if os.environ.get("RECO_GARDE_ECRITURE") != "1":
        return  # G0
    quoi = "prise du verrou de la chaîne"
    if chemin is not None:
        reel = Path(chemin).resolve()
        gardes = (common.CONTENT_DIR, common.OUTPUT_DIR, vignettes_episodes.DOSSIER)
        racine = next((r for r in map(Path.resolve, gardes) if reel.is_relative_to(r)), None)
        if racine is None:
            return  # G1
        if reel.is_relative_to(dossier_bord()):
            return  # G1b : chemins résolus, jamais un préfixe de texte (`bord-x`, `bord/../x`, lien qui sort restent jugés)
        quoi = reel.relative_to(racine.parent).as_posix()
    if role_tenu() == "server":
        return  # G2
    tour = os.environ.get("RECO_TOUR_VERROU") == "1"
    if tour and _tour_prouve():
        return  # G3
    ligne = ("G4 : RECO_TOUR_VERROU=1 sans les verrous hérités d'entree.sh" if tour
             else "G5 : ni la relecture, ni un tour de la chaîne")
    message = f"garde d'écriture : refus ({ligne}) pour « {quoi} » ; {REMEDE}"
    common.log.error(message)
    raise EcritureRefusee(message)
