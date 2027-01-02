"""bord_clics_tour.py — l'étape `bord-clics` du tour : appliquer les clics « retirer ce lien » du `/bord` (BV-4b-1, T4).

Décision « Q-B4b-1 A » (9/12/2026, plan v2 de BV-4b, § 2 et § 3) : le service `bord` ne peut écrire aucune carte (garde G5) ;
seul le tour, qui tient le verrou de la chaîne, les écrit. L'étape lit les clics remis (`output/bord/remises.json`) ; pour chaque
`retirer-lien` que `bord_clics.juger(…, TOUR, …)` décide d'appliquer (adresse au dernier rapport de liens, retirable, pas encore
écartée), elle appelle `lien_retire.retirer_lien` (F2 : la règle de la relecture) avec **toutes les cartes prises de l'œuvre**
(constat 9) : le rejet se pose sur chaque carte prise qui porte l'adresse, jamais sur la seule carte ouverte. La fiche n'est jamais
écrite. Une fois les cartes écrites, la relecture écarte l'adresse au passage suivant du contrôle des liens ; en attendant, l'état
« écartée » que lit le résumé donne `en-attente-publication` au bord (BV-4b-1, T3).

Derrière `RECO_BORD_CLICS=1` exact (`bord_clics.actif`) : coupé, l'étape ne fait rien et le dit au journal.

F17, ordre des contrôles : tout ce qui peut changer se contrôle **juste avant** la première écriture (`_controler`), pas au moment de
la lecture : le clic est encore remis, son identifiant est son empreinte, l'état relu donne encore « à écarter », chaque carte à
écrire est encore celle que le plan a lue (octet pour octet), la garde d'écriture accepte chaque chemin. Un contrôle qui échoue
n'écrit rien : une ligne au journal, le clic reste remis et le tour suivant le reprend (F4). Le verrou de la chaîne se prend avant
toute lecture (`review_lock.acquire_pipeline_lock`) et refuse si la relecture tourne : le tour l'a arrêtée pour cette étape.

Un clic dont une carte ou la fiche est illisible (`ValueError` à la planification) attend, avec une ligne au journal ; les clics des autres
œuvres passent (BV-4b-1, revue, tour 1, constat 7).

Codes : 0 fait, ou rien à faire, ou clic en attente (carte illisible, état changé, défaut inattendu journalisé) ; 75 verrou tenu,
relecture en marche ou garde refusée AVANT tout clic jugé (T13 du tour : fin sans alerte, le tour suivant reprend) ; 1 écriture en
panne (les cartes déjà écrites ont repris leurs octets ; le pire code est gardé, un verrou refusé après un clic jugé ne le remplace
pas : revue de BV-4b-1, tour 2, constat 6) ; 3 `remises.json` illisible (constat 7 : « lecture ratée », alerte une fois, le tour continue).
La table F10 de la sonde et de l'étape est au journal de BV-4b (« BV-4b-1, revue, tour 2 »).

Constat 15 (relecture du plan) : la relecture arrêtée par le tour repart sans cache et relit les cartes ; une relecture restée en
marche les relit à la date des fichiers (`tests/test_bord_clics_tour.py`, dernier test).

raccourci : une carte n'est comparée à celle du plan que par son contenu JSON (pas par sa date) ; une écriture concurrente identique
passe donc inaperçue, ce qui est sans effet puisque le résultat écrit serait le même.
"""
from __future__ import annotations

import argparse
import sys
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NamedTuple

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bord_clics as bc
import bord_distant
import common
import garde_ecriture
import liens_oeuvre as lo
import review_lock
from bord_contenu import morts_du_dernier_rapport
from bord_passages import lire_passages
from bord_resume import REMISES, etat_des_liens
from common import log
from depot_oeuvres import DepotJson
from lien_retire import retirer_lien

LECTURE_RATEE = 3  # `remises.json` illisible : le tour note « bord-clics : lecture ratée » (comme `graphies`), une alerte une fois, et continue
ILLISIBLES = bc.Clic("remises-illisibles", bc.RETIRER, "remises.json")  # ce que la sonde rend pour des remises illisibles : l'étape se lance


class Ecriture(NamedTuple):
    """Une carte à réécrire : son chemin, la carte telle que le plan l'a lue, et la carte à écrire."""

    chemin: Path
    avant: dict[str, Any]
    apres: dict[str, Any]


class Plan(NamedTuple):
    clic: bc.Clic
    ecritures: list[Ecriture]


def _etat(source: str, dossier_liens: Path, clics: list[bc.Clic]) -> bc.Etat | None:
    """L'état que `juger` lit pour le tour ; `None` sans rapport de liens lisible (« inconnu » n'est pas « aucun lien mort », F4)."""
    morts = morts_du_dernier_rapport(dossier_liens)
    if morts is None:
        return None
    cibles = [c.cible for c in clics]
    ecartees, portees = etat_des_liens(source, morts, cibles) if morts or cibles else (set(), set())
    return bc.Etat(morts=morts, ecartees=ecartees, portees=portees)


def _a_ecarter(clic: bc.Clic, etat: bc.Etat | None) -> bool:
    return etat is not None and bc.juger(clic, bc.TOUR, etat).appliquer == bc.ECARTER_LIEN


def _planifier(source: str, clic: bc.Clic, morts: Mapping[str, Any], depot: DepotJson) -> Plan:
    """Les cartes à écrire, pour chaque œuvre dont une reco citée au rapport porte l'adresse ; lève si une carte est illisible."""
    mentions = depot.mentions(source)
    oeuvre_de = {m["id"]: m["itemId"] for m in mentions if isinstance(m["itemId"], str)}
    oeuvres = sorted({oeuvre_de[r] for r in morts[clic.cible] if r in oeuvre_de})
    bruts = depot.cartes(source, [i for i, o in oeuvre_de.items() if o in oeuvres])
    ecritures: list[Ecriture] = []
    for oeuvre in oeuvres:
        prises = lo.cartes_prises(mentions, {i: doc for i, (_, doc) in bruts.items()}, oeuvre)  # les ids : les cartes que la construction prend
        retrait = retirer_lien(oeuvre, clic.cible, [(i, bruts[i][1]) for i, _ in prises], depot.lire_fiche(source, oeuvre))
        ecritures += [Ecriture(bruts[i][0], bruts[i][1], carte) for i, carte in retrait.cartes.items()]
    return Plan(clic, ecritures)


def _plan_du_clic(source: str, clic: bc.Clic, etat: bc.Etat, depot: DepotJson) -> Plan | None:
    """Le plan d'un clic que l'état demande d'écarter, ou `None` : le clic attend (une ligne au journal, F4).

    La règle commune de l'étape et de sa sonde (F2) : la sonde ne compte que les clics que l'étape écrirait.
    """
    if not _a_ecarter(clic, etat):
        return None
    try:
        plan = _planifier(source, clic, etat.morts or {}, depot)
    except ValueError as exc:  # une carte ou une fiche de CETTE œuvre illisible : ce clic attend, les autres passent (revue de BV-4b-1, tour 1, constat 7 ; F4)
        log.warning("bord-clics : le clic %s ne peut pas être planifié (%s : %s) : rien d'écrit pour lui, il attend", clic.id, type(exc).__name__, exc)
        return None
    if not plan.ecritures:
        log.warning("bord-clics : le clic %s ne change aucune carte : il attend", clic.id)
        return None
    return plan


def _controler(source: str, plan: Plan, chemin_remises: Path, dossier_liens: Path) -> str | None:
    """Les contrôles de la table d'états, juste avant la première écriture (F17) ; la raison du refus, ou `None`.

    La garde d'écriture lève `EcritureRefusee` (un `LockBusy` : le code 75 de l'appelant).
    """
    remis = [c for c in bc.lire_remises(chemin_remises) if c.id == plan.clic.id]  # `lire_remises` ne rend que les clics dont l'id est l'empreinte
    if not remis or bc.empreinte(remis[0].type, remis[0].cible) != plan.clic.id:
        return "le clic n'est plus remis, ou son identifiant n'est plus son empreinte"
    if not _a_ecarter(remis[0], _etat(source, dossier_liens, remis)):
        return "l'état relu ne demande plus d'écarter cette adresse"
    for e in plan.ecritures:
        try:
            lue = common.read_json(e.chemin)
        except (OSError, ValueError) as exc:
            return f"carte {e.chemin.name} illisible ({type(exc).__name__})"
        if lue != e.avant:
            return f"carte {e.chemin.name} modifiée depuis la lecture"
    for e in plan.ecritures:
        garde_ecriture.exiger(e.chemin)
    return None


def _ecrire(plan: Plan) -> bool:
    """Écrit toutes les cartes du plan, ou aucune : une écriture en panne rend leurs octets aux cartes déjà écrites. Vrai si tout est écrit."""
    anciens: list[tuple[Path, bytes]] = []
    try:
        for e in plan.ecritures:
            octets = e.chemin.read_bytes()
            common.write_json_if_changed(e.chemin, e.apres)
            anciens.append((e.chemin, octets))
    except (OSError, review_lock.LockBusy) as exc:  # la garde qui refuse en route (course) est traitée comme une panne : on rend, puis on remonte
        log.error("bord-clics : écriture en panne (%s) : les %d carte(s) déjà écrites reprennent leurs octets", type(exc).__name__, len(anciens))
        for chemin, octets in reversed(anciens):
            try:
                common.atomic_write_text(chemin, octets.decode("utf-8"), newline="")
            except (OSError, UnicodeDecodeError) as autre:
                log.error("bord-clics : %s n'a pas pu être rendue (%s) : à rétablir à la main", chemin.name, type(autre).__name__)
        if isinstance(exc, review_lock.LockBusy):
            raise
        return False
    return True


def _traiter(source: str, clic: bc.Clic, etat: bc.Etat, depot: DepotJson, chemin_remises: Path, dossier_liens: Path) -> int:
    """Le jugement d'un clic : 1 si son écriture est en panne, sinon 0 (écrit, ou il attend). Lève `LockBusy` (garde d'écriture)."""
    plan = _plan_du_clic(source, clic, etat, depot)
    if plan is None:
        return 0
    raison = _controler(source, plan, chemin_remises, dossier_liens)
    if raison is not None:
        log.warning("bord-clics : rien d'écrit pour le clic %s (%s) : il attend", clic.id, raison)
        return 0
    if _ecrire(plan):
        log.info("bord-clics : lien retiré de %d carte(s), clic %s", len(plan.ecritures), clic.id)
        return 0
    return 1


def _passage(source: str, clics: list[bc.Clic], chemin_remises: Path, dossier_liens: Path) -> int:
    """Juge les clics l'un après l'autre et rend le PIRE code (0 ou 1).

    Un `LockBusy` avant tout clic jugé remonte (le 75 de l'appelant : rien n'a été jugé, le passage n'est pas « lancée »). Après un clic
    jugé, il arrête la boucle sans rendre 75 : le code déjà acquis (un 1) ne se perd pas et le passage reste noté (revue de BV-4b-1,
    tour 2, constat 6) ; les clics restants attendent, une ligne au journal (F4).
    """
    etat = _etat(source, dossier_liens, clics)
    if etat is None:
        log.info("bord-clics : aucun rapport de liens lisible : les clics attendent")
        return 0
    depot, code, juges = DepotJson(), 0, 0
    for clic in clics:
        try:
            code = max(code, _traiter(source, clic, etat, depot, chemin_remises, dossier_liens))
        except review_lock.LockBusy as exc:
            if not juges:
                raise
            log.warning("bord-clics : verrou refusé après %d clic(s) jugé(s) (%s) : les %d clic(s) restants attendent, code %d",
                        juges, exc, len(clics) - juges, code)
            break
        juges += 1
    return code


def _clics_remis(dossier_liens: Path | None) -> tuple[list[bc.Clic], Path, Path]:
    """Les clics « retirer » remis, le fichier des remises (celui du service `bord`) et le dossier des rapports de liens.

    Lève `OSError` ou `ValueError` si `remises.json` est illisible ou n'est pas une liste ; un fichier absent n'est pas une panne.
    """
    chemin = bord_distant.dossier() / REMISES
    dossier_liens = dossier_liens or common.OUTPUT_DIR / "liens"
    return [c for c in bc.lire_remises(chemin, strict=True) if c.type == bc.RETIRER], chemin, dossier_liens


def _attend_encore_son_tour(clic: bc.Clic, vus: Mapping[str, str], debuts: list[Any] | None) -> bool:
    """Vrai si ce clic qui n'écrit rien doit encore lancer l'étape : aucun passage où elle a tourné n'a commencé à son `vu` ou après.

    La règle de « sans suite » de l'envoi (`bord_clics.passage_apres`, F2). Un `vu` absent ou illisible, ou des passages illisibles :
    on ne sait pas, donc on lance, et le journal le dit (F4).
    """
    vu = bc.instant(vus.get(clic.id))
    if vu is None or debuts is None:
        log.warning("bord-clics : le clic %s attend et on ne sait pas s'il a eu son tour (%s) : l'étape est lancée",
                    clic.id, "instant de remise absent ou illisible" if vu is None else "passages du tour illisibles")
        return True
    return not bc.passage_apres(vu, debuts)


def a_appliquer(*, source: str, env: Mapping[str, str] | None = None, dossier_liens: Path | None = None,
                dossier_tour: Path | None = None, maintenant: datetime | None = None) -> list[bc.Clic]:
    """La sonde `a-bord-clics` du tour : les clics que l'étape doit juger, sans rien écrire ni prendre le verrou.

    Revue de BV-4b-1, tour 1, constats 2 et 8 : le tour arrêtait la relecture dès qu'un `retirer-lien` figurait dans un fichier lu
    par un `grep` de l'hôte, même interrupteur coupé ou clic déjà appliqué, et à un chemin qui ne suivait pas `RECO_BORD_DIR`.
    Revue, tour 2 (table F10 du journal, `pr-bord-v2.journal.md`) :
    - constat 2 : un clic que le bord n'a pas encore rapporté (`juger(BORD).etat` vaut `None`) compte s'il est à écrire (`_plan_du_clic`
      non `None`), et toujours. Un clic qui attend (pas de rapport, plan vide, carte malformée) ne compte que tant qu'AUCUN passage du
      tour où l'étape a tourné n'a commencé à son `vu` ou après : seule une étape lancée est notée « lancée », et seule elle laisse
      partir l'alerte « sans suite » de `bord_envoi` ; une fois ce passage noté, la relecture n'est plus arrêtée pour lui, tour après
      tour (revue de la session principale, constat 2, relecture). Un clic déjà rapportable (écarté, refusé) ne compte pas ;
    - constat 7 : des remises illisibles ou qui ne sont pas une liste rendent un clic sentinelle (`ILLISIBLES`) : l'étape se lance
      et rend 3 (« lecture ratée », alerte une fois) ; un fichier absent rend `[]` ;
    - constat 1 : toute exception est journalisée (`log.exception`) et la sonde rend tous les clics lus, jamais un code 2 qui arrêterait
      la chaîne ; l'étape les juge et l'alerte « sans suite » finit par partir.
    Une lecture sans verrou peut voir une carte en cours d'écriture : le clic attend alors, l'étape recontrôle avant d'écrire.
    `dossier_tour` (défaut `output/tour`) et `maintenant` : les passages lus, comme le bloc `passages` du résumé.
    """
    if not bc.actif(env):
        log.info("bord-clics : étape inactive (%s n'est pas à 1) : aucun clic à appliquer", bc.VARIABLE)
        return []
    try:
        clics, chemin, dossier_liens = _clics_remis(dossier_liens)
    except (OSError, ValueError) as exc:
        log.warning("bord-clics : remises illisibles (%s : %s) : l'étape les signale", type(exc).__name__, exc)
        return [ILLISIBLES]
    except Exception:  # noqa: BLE001 — constat 1 : la sonde ne bloque jamais la boucle ; la trace est au journal
        log.exception("bord-clics : lecture des remises en défaut : l'étape les jugera")
        return [ILLISIBLES]
    try:
        etat = _etat(source, dossier_liens, clics) if clics else None
        sans_rapport = clics if etat is None else [c for c in clics if bc.juger(c, bc.BORD, etat).etat is None]
        if not sans_rapport:
            return []
        passages = lire_passages(dossier_tour or common.OUTPUT_DIR / "tour", maintenant or datetime.now(UTC))
        debuts = None if passages is None else bc.debuts_des_passages_lances(passages)
        vus, depot = bc.vus_du_fichier(chemin), DepotJson()
        return [c for c in sans_rapport
                if (etat is not None and _plan_du_clic(source, c, etat, depot) is not None) or _attend_encore_son_tour(c, vus, debuts)]
    except Exception:  # noqa: BLE001 — constat 1 : idem ; tous les clics lus, l'étape juge
        log.exception("bord-clics : jugement des clics en défaut : l'étape les jugera, l'alerte « sans suite » finira par partir")
        return clics


def appliquer(*, source: str, env: Mapping[str, str] | None = None, dossier_liens: Path | None = None) -> int:
    """L'étape : rend 0, 1, 3 ou 75 (voir l'en-tête). `env` : celui de l'interrupteur (`None` : le processus).

    Revue de BV-4b-1, tour 2, constat 1 : toute exception hors verrou est journalisée (`log.exception`) et rend 0, les clics attendent ;
    elle ne rend ni 1 ni 2, qui arrêteraient la chaîne pour un clic.
    """
    try:
        return _appliquer(source=source, env=env, dossier_liens=dossier_liens)
    except Exception:  # noqa: BLE001
        log.exception("bord-clics : défaut inattendu : rien d'écrit pour la suite, les clics attendent")
        return 0


def _appliquer(*, source: str, env: Mapping[str, str] | None, dossier_liens: Path | None) -> int:
    if not bc.actif(env):
        log.info("bord-clics : étape inactive (%s n'est pas à 1) : aucun clic appliqué", bc.VARIABLE)
        return 0
    try:
        clics, chemin, dossier_liens = _clics_remis(dossier_liens)
    except (OSError, ValueError) as exc:  # constat 7 : illisible n'est pas absent ; le 3 du tour alerte une fois (« lecture ratée »)
        log.warning("bord-clics : remises illisibles (%s : %s) : rien d'écrit, lecture ratée", type(exc).__name__, exc)
        return LECTURE_RATEE
    if not clics:
        log.info("bord-clics : aucun clic « retirer » remis")
        return 0
    try:
        with review_lock.acquire_pipeline_lock():  # CR-3 : ni review_server ni relecture ne tiennent les cartes
            return _passage(source, clics, chemin, dossier_liens)
    except review_lock.LockBusy as exc:  # le verrou tenu, la relecture en marche, la garde qui refuse (elle en hérite) : T13, le clic attend
        log.warning("bord-clics : rien d'écrit, les clics attendent : %s", exc)
        return 75
    except (OSError, ValueError) as exc:  # une carte, la fiche ou le rapport illisible : jamais écrit, jamais un défaut muet (F4)
        log.warning("bord-clics : lecture impossible (%s : %s) : rien d'écrit, les clics attendent", type(exc).__name__, exc)
        return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Applique les clics « retirer ce lien » remis par le /bord (étape bord-clics du tour).")
    parser.add_argument("--source", default="un-bon-moment")
    return appliquer(source=parser.parse_args(argv).source)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
