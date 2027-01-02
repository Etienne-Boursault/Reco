"""rappel_dimanche.py — le message du dimanche soir : ce qu'il reste à faire (BV-4b-2, T3 ; plan de BV-4b § 1, § 3 et § 4).

Port de `tools/rappel_dimanche.py` de la V1 (décisions « R2 B » du 27/11/2026, « TB-1 C » et « TB-2 B » du 28/11/2026), avec le partage du travail
de la V2 : Python ne parle pas à Matrix. Deux sous-commandes, lancées par `deploy/venus-v2/bord-v2.sh` (étape du rappel, après les sorties) :

- `texte` : si l'interrupteur `RECO_RAPPEL_DIMANCHE` vaut exactement `1`, si c'est dimanche à partir de 20 h (heure de Paris) et si la semaine
  ISO n'est pas déjà marquée dans `rappel.json`, construit le texte et le laisse dans `output/bord/rappel-texte.txt` (la semaine ISO en première
  ligne, le texte en seconde, octets LF) ; code `A_ENVOYER` (10). Rien à dire, ou pas l'heure : aucun fichier (celui d'un passage précédent est
  effacé d'abord, pour que le shell n'envoie jamais le texte d'hier) ; code 0. Code 1 si l'état est illisible ou le résumé ne se construit pas
  (le shell alerte, `bord-rappel`).
  Le texte est TOUJOURS dans `common.OUTPUT_DIR/bord`, que `RECO_BORD_DIR` soit posée ou non : l'hôte le lit à `$ETAT/rappel-texte.txt`
  (`output/bord`) et ne peut pas suivre une variable du conteneur. `rappel.json`, lui, reste dans `bord_distant.dossier()`. Le code 10 dit
  « un texte t'attend » : un fichier absent alors que le code est 10 est une perte, que l'hôte alerte au lieu de la prendre pour « rien à dire »
  (revue de BV-4b-2, tour 2, constat 8).
- `marquer --semaine AAAA-Wss` : écrit `rappel.json`. Le shell l'appelle **après** un envoi réussi seulement (F17 : un envoi en échec laisse la semaine
  non marquée, le rappel repart au passage suivant), avec la semaine du TEXTE : elle ne se recalcule pas à la fin de l'envoi, où minuit dimanche
  a pu passer.
- `apercu` : affiche le texte tel qu'il partirait, sans interrupteur, jour, heure ni état, et n'écrit rien ; un résumé qui ne se construit pas
  rend 1 et le dit au journal, comme `texte` (revue de BV-4b-2, tour 1, constat 10).

Aucun jeton ni variable Matrix ici (constat 11 du § 7 : le service `bord` n'a pas le salon) ; `envoyer_salon` est dans l'hôte.

LE CONTENU. C'est le bloc `afaire` du résumé du `/bord` (`bord_resume.construire`, la même lecture que l'envoi, rien d'écrit), avec les lignes `reseaux`
et `sorties` que `bord_afaire` y met interrupteur `RECO_BORD_CLICS` allumé. Sans la ligne des signalements de la V1 (constat 13, écart voulu du § 1) :
les signalements sont au site, que le `/bord` montre, et le bloc de la V2 n'en a pas. Le plafond du bloc est de 30 lignes : au-delà, le texte finit par
« … et N autres », N étant le total moins les lignes dites (F8).

Des lignes « inconnu » seules partent quand même, sous une autre forme (« Rien de sûr cette semaine : … ») : se taire se lirait « rien à faire ». Seule
une liste vide reste silencieuse. Un bloc `afaire` absent du résumé (en panne, `null`) est lui-même « à faire : inconnu ».

L'ÉTAT. `rappel.json` (`bord_distant.dossier()`, `{"semaine": "2026-W50", "envoye": "<instant de Paris>"}`, octets LF, écriture atomique). Illisible,
il n'est ni remplacé ni contourné : `texte` ne laisse rien et rend 1, `marquer` refuse d'écrire et rend 1 (F4, F22). Il n'est lu que le dimanche soir
d'un interrupteur allumé : un état abîmé n'alerte pas le reste de la semaine. La sauvegarde l'a déjà (IP-0 : `output/bord` est « brut »).

L'HEURE. Paris, `zoneinfo` ; sans `tzdata` (le poste de développement), UTC avec le seuil de décembre (19 h pour 20 h) : le même verdict en hiver, et
le journal le dit (la machine de production a `tzdata`).
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
from collections.abc import Callable, Mapping
from datetime import UTC, date, datetime, tzinfo
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import bord_distant
import common

log = logging.getLogger("reco.rappel_dimanche")

VARIABLE = "RECO_RAPPEL_DIMANCHE"
HEURE = 20
FICHIER = "rappel.json"
TEXTE = "rappel-texte.txt"
#: Le code de `texte` quand un texte est laissé à envoyer ; `bord-v2.sh` l'attend en dur (0 : rien à dire ; 1 : échec ; 124, 137, 70 : la borne).
A_ENVOYER = 10
DIMANCHE = 7
_SEMAINE = re.compile(r"(\d{4})-W(\d{2})")


class EtatIllisible(Exception):
    """`rappel.json` existe mais ne se lit pas : ni remplacé ni contourné."""


def _paris() -> tuple[tzinfo, int]:
    """Le fuseau de Paris et l'heure d'ouverture dans ce fuseau ; sans `tzdata`, UTC et 19 h (20 h de Paris en hiver)."""
    try:
        return ZoneInfo("Europe/Paris"), HEURE
    except ZoneInfoNotFoundError:
        log.warning("rappel : tzdata absent, l'heure se compte en UTC (ouverture à %d h)", HEURE - 1)
        return UTC, HEURE - 1


def _semaine(paris: datetime) -> str:
    annee, semaine, _ = paris.isocalendar()
    return f"{annee}-W{semaine:02d}"


def _etat_chemin() -> Any:
    return bord_distant.dossier() / FICHIER


def _semaine_envoyee() -> str | None:
    """La semaine ISO déjà marquée ; `None` sans fichier ; `EtatIllisible` s'il est abîmé."""
    chemin = _etat_chemin()
    if not chemin.exists():
        return None
    try:
        semaine = json.loads(chemin.read_bytes().decode("utf-8"))["semaine"]
    except (OSError, ValueError, KeyError, TypeError) as exc:  # `[]["semaine"]` lève `TypeError`
        raise EtatIllisible(f"{chemin.name} illisible ({type(exc).__name__})") from exc
    if not isinstance(semaine, str):
        raise EtatIllisible(f"{chemin.name} illisible (la semaine n'est pas un texte)")
    return semaine


def message(lignes: list[dict[str, Any]], total: int) -> str:
    """Le texte, sans lien (le `/bord` demande la clé, qu'un message ne porte pas).

    Sans aucune vraie tâche, il dit qu'on ne sait rien de sûr (M1), jamais « rien à faire ». `total` : le nombre de lignes du bloc ; celles que son
    plafond a laissées tomber se disent (F8).
    """
    taches = sum(1 for i in lignes if not i["inconnu"])
    textes = [i["texte"] for i in lignes]
    if total > len(lignes):
        reste = total - len(lignes)
        textes.append(f"… et {reste} autre{'s' if reste > 1 else ''}")
    return ("🗒️ Il te reste : " if taches else "🗒️ Rien de sûr cette semaine : ") + " · ".join(textes)


def _lire_resume(source_id: str, maintenant: datetime) -> dict[str, Any]:
    import bord_resume  # tard : le passage de chaque demi-heure ne charge le résumé que le dimanche soir, quand il est dû
    return bord_resume.construire(source_id, maintenant=maintenant)


def _lignes(resume: Mapping[str, Any]) -> tuple[list[dict[str, Any]], int]:
    afaire = resume.get("afaire")
    if not isinstance(afaire, Mapping):
        return [{"bloc": "afaire", "texte": "à faire : inconnu", "inconnu": True}], 1
    liste = afaire["liste"]
    return liste, max(afaire["total"], len(liste))


def _construire(source_id: str, maintenant: datetime, lire_resume: Callable[[str, datetime], dict[str, Any]]) -> str | None:
    lignes, total = _lignes(lire_resume(source_id, maintenant))
    if not lignes:
        return None
    return message(lignes, total)


_ECHEC: Any = object()


def _construire_ou_echec(source_id: str, maintenant: datetime, lire_resume: Callable[[str, datetime], dict[str, Any]]) -> str | None:
    """`_construire`, ou `_ECHEC` si le résumé ne se construit pas (revue de BV-4b-2, tour 1, constat 10 : `texte` et `apercu` le traitent pareil)."""
    try:
        return _construire(source_id, maintenant, lire_resume)
    except Exception as exc:  # F4 : un résumé qui ne se construit pas se dit (le shell alerte), il ne passe pas pour « rien à dire »
        log.exception("rappel : le texte ne se construit pas (%s)", type(exc).__name__)
        return _ECHEC


def _texte(source_id: str, maintenant: datetime, env: Mapping[str, str], lire_resume: Callable[[str, datetime], dict[str, Any]]) -> int:
    fuseau, heure = _paris()
    paris = maintenant.astimezone(fuseau)
    chemin = common.OUTPUT_DIR / "bord" / TEXTE  # pas `bord_distant.dossier()` : l'hôte lit ce fichier-là (voir l'en-tête)
    try:
        chemin.unlink(missing_ok=True)  # le texte d'un passage précédent ne part jamais
    except OSError as exc:
        log.error("rappel : %s ne s'efface pas (%s) : rien n'est laissé", chemin.name, type(exc).__name__)
        return 1
    if env.get(VARIABLE) != "1" or paris.isoweekday() != DIMANCHE or paris.hour < heure:
        return 0
    semaine = _semaine(paris)
    try:
        if _semaine_envoyee() == semaine:
            return 0
    except EtatIllisible as exc:
        log.error("rappel : %s, rien n'est envoyé ni écrit", exc)
        return 1
    texte = _construire_ou_echec(source_id, maintenant, lire_resume)
    if texte is _ECHEC:
        return 1
    if texte is None:
        log.info("rappel : rien à dire, semaine %s non marquée", semaine)
        return 0
    try:
        chemin.parent.mkdir(parents=True, exist_ok=True)
        common.atomic_write_text(chemin, f"{semaine}\n{texte}\n", newline="\n")
    except OSError as exc:
        log.error("rappel : %s ne s'écrit pas (%s)", chemin.name, type(exc).__name__)
        return 1
    log.info("rappel : texte prêt pour la semaine %s", semaine)
    return A_ENVOYER


def _marquer(semaine: str, maintenant: datetime) -> int:
    fuseau, _ = _paris()
    try:
        _semaine_envoyee()  # un état illisible ne s'écrase pas en silence
    except EtatIllisible as exc:
        log.error("rappel : %s, semaine %s non marquée", exc, semaine)
        return 1
    try:
        common.atomic_write_text(_etat_chemin(), json.dumps(
            {"semaine": semaine, "envoye": maintenant.astimezone(fuseau).isoformat(timespec="seconds")}) + "\n", newline="\n")
    except OSError as exc:
        log.error("rappel : message envoyé mais %s non écrit (%s) : il repartira au prochain passage", FICHIER, type(exc).__name__)
        return 1
    log.info("rappel : semaine %s marquée", semaine)
    return 0


def _semaine_iso(valeur: str) -> str:
    """Une semaine `AAAA-Wss` qui existe au calendrier ISO (argument de `marquer`)."""
    trouve = _SEMAINE.fullmatch(valeur)
    try:
        if trouve is None:
            raise ValueError(valeur)
        date.fromisocalendar(int(trouve[1]), int(trouve[2]), 1)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"« {valeur} » n'est pas une semaine ISO (AAAA-Wss)") from exc
    return valeur


def main(argv: list[str] | None = None, *, maintenant: datetime | None = None, env: Mapping[str, str] | None = None,
         lire_resume: Callable[[str, datetime], dict[str, Any]] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Le message du dimanche soir : ce qu'il reste à faire.")
    sous = parser.add_subparsers(dest="commande", required=True)
    for nom, aide in (("texte", "laisse le texte du rappel s'il est dû (dimanche dès 20 h, une fois par semaine ISO)"),
                      ("apercu", "affiche le texte : ni interrupteur, ni jour, ni état, aucune écriture")):
        sous.add_parser(nom, help=aide).add_argument("--source", default="un-bon-moment")
    sous.add_parser("marquer", help="marque la semaine envoyée (après un envoi réussi)").add_argument(
        "--semaine", required=True, type=_semaine_iso)
    args = parser.parse_args(argv)
    maintenant = maintenant or datetime.now(UTC)
    if args.commande == "marquer":
        return _marquer(args.semaine, maintenant)
    lire = lire_resume or _lire_resume
    if args.commande == "apercu":
        texte = _construire_ou_echec(args.source, maintenant, lire)
        if texte is _ECHEC:
            return 1
        print(texte if texte is not None else "rien à dire : aucun message ne partirait")
        return 0
    return _texte(args.source, maintenant, os.environ if env is None else env, lire)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
