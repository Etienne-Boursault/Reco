"""
registre_chaine.py — le registre des identifiants d'œuvre tel que la chaîne le lit et le tient (plan PR-IMPORT, partie B).

- B2a (24/11/2026) : le résolveur de la finalisation sort de `publier_episode`, qui
  touchait son plafond de 500 lignes (plan § 7.3), sans changer de comportement.
- B2a, plan § 4.2 : la finalisation et la relecture lisent le registre fichier
  (`registre_fichier.lire`, puis `comparer` en mémoire, sans rien écrire) ; sans lui
  (RF-1), l'historique Git (`registre_courant`), à l'identique. Un arrêt devient un
  `RuntimeError`, que chaque appelant dit déjà « registre incalculable ». Table des
  appelants (LE-1 à LE-6) : journal du plan, « ## B2a ».
- PRIMP-D27 (24/11/2026) : une fiche neuve dont une clé est celle d'une œuvre vivante
  est refusée avant d'être écrite ; `consolider` l'arrêterait après les `upsert`.
- PR-MENAGE-IMPORT, C-2 (25/11/2026) : sans `RECO_REGISTRE_IDS=1`, la finalisation ne lit ni le clone de la V1 ni
  `pris-par-la-v1.json`, que `resolveur` n'utiliserait pas ; un choix `v1:` y est refusé par `resoudre_avant`
  (« exige RECO_REGISTRE_IDS=1 », F2), même quand `publier_episode` passe le registre fichier en `courant`.
- PR-ATELIER, B2 (25/11/2026) : `python tools/registre_chaine.py consolider --source <id>`, l'étape `consolider` du tour
  (T14) : le verrou de la chaîne, `consolider`, rend 0 ; un arrêt du registre rend 1, un verrou pris ou une écriture
  refusée 75 (T1-8), le message sur stderr (un arrêt d'avant l'écriture n'écrit rien : REG-1). Le tour l'attend relecture arrêtée (§ 3.2), sans quoi
  le verrou de la relecture serait pris.
"""

from __future__ import annotations

import argparse
import copy
import sys
from collections.abc import Callable, Iterable
from typing import Any

import common
import reprise_v1
import review_lock
from domain import journal_identifiants, registre_fichier
from domain.registre_oeuvres import Registre, actif, cle, cles_de_fiche, registre_courant, resolveur

#: B1b bis : la garde de vague (DI-13) vue sans verrou est souvent une opération à mi-chemin, pas un défaut du registre.
_VAGUE_SANS_VERROU = "une opération est peut-être en cours : relancer la relecture"


def _depot() -> Any:
    return common.CONTENT_DIR.parent.parent  # `src/content` → la racine du dépôt (les tests redirigent CONTENT_DIR)


def en_fichier() -> bool:
    """Le registre vient du fichier : `lire` le lit, ou arrête (RF-0 à RF-7) ; sinon RF-1 ou RF-2."""
    return (common.CONTENT_DIR / registre_fichier.NOM).exists()


def lire_en_memoire(source_id: str, *, sans_verrou: bool = False) -> Registre | None:
    """Le registre fichier, le journal rejoué puis le disque comparé, en mémoire ; `None` (RF-1) : l'historique Git."""
    try:
        lecture = registre_fichier.lire(common.CONTENT_DIR, journal_identifiants.chemin_par_defaut(), source_id,
                                        depot=_depot())
        if lecture is None:
            return None
        registre_fichier.comparer(lecture, common.CONTENT_DIR)
    except registre_fichier.Arret as exc:
        transitoire = sans_verrou and exc.transitoire  # T1-B14 : DI-1, DI-3, DI-10, DI-13
        raise RuntimeError(f"{exc} ; {_VAGUE_SANS_VERROU}" if transitoire else str(exc)) from exc
    return lecture.registre


def registre_en_service(existant: Any, source_id: str, alias: Any = None) -> tuple[Registre, dict[str, Any]]:
    """Le registre et les types des fiches vivantes, pour la finalisation (LE-1, LE-3)."""
    registre = lire_en_memoire(source_id)
    if registre is None:
        return registre_courant(existant, depot=_depot(), source=source_id, alias=alias)
    return registre, {i: t for i, (_c, t) in existant.items()}


def consolider(source_id: str, annonces: Iterable[str] = ()) -> int | None:
    """`registre_fichier.consolider` sous le verrou que tient l'appelant ; un arrêt devient un `RuntimeError`."""
    if review_lock.role_tenu() not in ("pipeline", "force"):  # T1-B8 : `--force` sans verrou obtenu ne tient rien
        raise RuntimeError("le verrou de la chaîne n'est pas tenu par ce processus : le registre n'est pas écrit")
    try:
        return registre_fichier.consolider(common.CONTENT_DIR, journal_identifiants.chemin_par_defaut(), source_id,
                                           depot=_depot(), annonces=annonces)
    except registre_fichier.Arret as exc:
        raise RuntimeError(str(exc)) from exc
    except (ValueError, OSError) as exc:  # T1-B12 : `noter` (schéma) ou l'écriture, refus nommé plutôt qu'une trace
        raise RuntimeError(f"le registre n'a pas pu être noté : {exc}") from exc


def cles_prises(registre: Registre, neuves: dict[str, Any]) -> list[tuple[str, str]]:
    """PRIMP-D27 : chaque fiche neuve (`Item`) dont une clé est celle d'une autre œuvre vivante, et le refus à dire.
    T1-B3 : jugé comme `consolider` le jouera, dans l'ordre des identifiants, chaque fiche acceptée ajoutée à une copie
    du registre avant la suivante (deux fiches neuves de même clé : la seconde est refusée)."""
    refus, registre = [], copy.deepcopy(registre)
    for item_id in neuves:  # le résolveur a déjà réservé ces identifiants dans le registre en mémoire : `consolider` les verra émis un à un
        registre.ids.pop(item_id, None)
    for item_id, item in sorted(neuves.items()):
        cles = cles_de_fiche({"title": item.title, "creator": item.creator, "aliases": list(item.aliases)})
        try:
            registre_fichier.rejouer(registre, {"type": "emettre", "id": item_id, "cles": [list(c) for c in cles]})  # F2
        except registre_fichier.Arret as exc:
            refus.append((item_id, f"{exc} : rattacher la carte à cette œuvre, ou changer son titre ou son alias (PRIMP-D27)"))
    return refus


def resolveur_finalisation(existant: Any, source_id: str, signaler: Callable[[str], None],
                           courant: Any = None, *, par_type: bool = False) -> tuple[Callable[..., str], set[str]]:
    """Rattache une reco à une œuvre existante, ou réserve un identifiant neuf.

    Le registre des identifiants décide (R-ID-8). Sans `RECO_REGISTRE_IDS=1`, il
    garde la politique de la migration : même clé canonique ET au moins un type
    en commun, sans `IdentityRegistry.seed`, qui refuse deux fiches de même clé
    alors que le corpus en contient (« game of thrones » sans créateur, 10e6e524
    et 4effb9f7). Les identifiants neufs évitent tous ceux déjà sur disque.
    `existant` : l'index des fiches (`existing_index`, lu une fois par finalisation) ;
    `courant` : le registre lu par `registre_en_service`, que la finalisation garde aussi
    pour y chercher les doubles ; `par_type` : le rattachement (2b), plus lié à `courant` (LE-3).
    C1a (PRIMP-D11, D12) : aucune émission ne prend un identifiant du clone de la V1 ni de `pris-par-la-v1.json` ;
    un clone illisible lève `RuntimeError` avant tout calcul. Le choix `v1:<id>` rend `<id>` sans passer par
    `resolveur`, qui refuserait un identifiant inconnu du registre, après le contrôle de `reprise_v1.juger_choix`.
    C1b-1 (25/11/2026) : le résolveur de l'épisode apprend cet `<id>`, sans quoi une autre carte de même clé émettrait
    un second identifiant, que PRIMP-D27 refuserait.
    """
    registre_actif = actif()
    if registre_actif:
        clone = reprise_v1.fiches_du_clone(source_id)
        ailleurs = (clone or frozenset()) | reprise_v1.pris_par_la_v1(source_id)
    else:  # C-2 : `resolveur` inactif n'utilise pas `pris_ailleurs` ; rien n'est lu
        clone, ailleurs = None, frozenset()
    resoudre, reused = resolveur(existant, depot=_depot(), source=source_id, signaler=signaler, pris_ailleurs=ailleurs,
                                 courant=courant, par_type=par_type)

    choisies: dict[str, list[tuple[str, set[Any]]]] = {}  # C1b-1 : les fiches de la V1 choisies dans l'épisode, par clé

    def avec_la_v1(canonical: str, createur: str | None, types: tuple[Any, ...], *, choix: str | None = None,
                   **plus: Any) -> str:
        # Comme une fiche « nouvelle » (`rejoindre`) : elle emporte les cartes sans choix de même clé et d'un type commun,
        # que le registre en mémoire ne lui rattacherait pas (il ne l'a pas émise) ; `rr.ordre` les fait passer après elle.
        for identifiant, deja in choisies.get(canonical, []) if choix is None else []:
            if deja & set(types):
                deja.update(() if plus.get("ecartee") else types)
                return identifiant
        if not registre_actif or not (choix or "").startswith(reprise_v1.PREFIXE):  # C-2 : `resoudre_avant` refuse le choix
            return resoudre(canonical, createur, types, choix=choix, **plus)
        identifiant = choix[len(reprise_v1.PREFIXE):]  # type: ignore[index]
        if reprise_v1.juger_choix(identifiant, clone, courant, cle(canonical.split("\x00", 1)[0], createur), source_id):
            reused.add(identifiant)
        choisies.setdefault(canonical, []).append((identifiant, set(types)))
        return identifiant

    return avec_la_v1, reused


def main(argv: list[str] | None = None) -> int:
    """`consolider --source <id>` sous le verrou de la chaîne : 0 ; 1 avec la raison sur stderr (un arrêt) ; 75 (un verrou pris, une écriture refusée)."""
    p = argparse.ArgumentParser(description="Le registre des identifiants d'œuvre, consolidé hors de toute finalisation.")
    p.add_argument("commande", choices=("consolider",))
    p.add_argument("--source", required=True)
    a = p.parse_args(argv)
    try:
        with review_lock.acquire_pipeline_lock():
            consolider(a.source)
    except review_lock.LockBusy as exc:  # T1-8 (T13) : 75 finit le tour en silence ; l'écriture refusée en hérite (T-GARDE)
        sys.stderr.write(f"{exc}\n")
        return 75
    except RuntimeError as exc:  # `consolider` y met chaque arrêt
        sys.stderr.write(f"{exc}\n")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
