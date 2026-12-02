"""bord_envoi.py — l'envoi du résumé de la chaîne au site, à la fin de chaque passage.

Décision du 2026-12-01 (tableau de bord sur le site) : le site ne peut pas joindre la machine de la chaîne, c'est
donc elle qui lui poste son résumé (`bord_resume.construire`) sur `POST <site>/api/bord/resume`, avec la clé
`RECO_AUDIENCE_KEY` dans l'en-tête `X-Reco-Cle` (jamais dans l'adresse : une adresse finit dans les journaux).
Le site est celui de `SITE_URL`, comme pour la lecture de l'audience (`bord_distant`).

CE QUE FAIT UN ENVOI, DANS L'ORDRE
----------------------------------
1. Sans clé : code 3, « rien à faire », aucun appel et aucun fichier.
2. GitHub est rafraîchi (`bord_github.rafraichir`, qui ne relit que si son cache a plus de 10 min). En panne, le
   résumé part quand même, avec les anciennes données de GitHub et leur heure.
3. Le résumé est assemblé avec `envoi` (l'issue du dernier envoi, lue dans `envoi.json`) et `actions` (ce que la
   chaîne a décidé des clics reçus, lu dans `actions-recues.json`), puis posté. Chaque envoi a son instant `genere` :
   le site refuse un résumé qui n'est pas plus récent que le gardé.
4. L'issue est écrite dans `envoi.json` et dite au résumé suivant : `{etat, quand, raison}`, avec `etat` parmi
   `ok`, `refuse` (le site a dit non), `panne` (il n'a pas répondu comme prévu). Les raisons sont des phrases
   fixes ou un code HTTP, jamais un texte du site : il irait dans le résumé suivant, où le site refuserait une
   forme d'infrastructure. Une réponse 400 « format refusé » veut dire « version » et se dit telle quelle ; un 409
   veut dire « déjà reçu », sans panne.

LES CLICS REÇUS
---------------
La réponse porte les clics de l'éditeur que la chaîne n'a pas encore pris en compte : `actions` est une liste, ou
`null` quand le site ne sait pas les lire. `null` veut dire « inconnu », jamais « aucun clic » (F22) : le fichier
n'est alors pas touché, et aucune décision n'y est marquée `envoyee` (le site n'a rien acquitté : il renverrait
le clic en attente une fois réparé). Une liste s'écrit dans `actions-recues.json`, `{"actions": [...]}`, 200 entrées au plus,
purgées à 90 jours (le site, qui renvoie tout clic encore en attente, rend ceux qu'une coupe aurait perdus) :
`{id, type, cible, recu, etat, raison, pr, envoyee}`. `etat` vaut `null` (en attente) tant que l'application des
clics ne l'a pas décidé, puis `appliquee`, `refusee` ou `pr-ouverte` ; `envoyee` est l'instant où un envoi accepté
l'a dit au site (le site l'acquitte alors, et on ne le renvoie plus). Un clic déjà acquitté que l'éditeur refait
revient en attente. Un fichier illisible n'est jamais réécrit.

CODES DE SORTIE
---------------
0 : envoyé (409 compris) ; 3 : pas de clé ; 1 : tout le reste, noté dans `envoi.json`. La borne de temps de
l'étape (`timeout` de `tick.sh`, qui envoie TERM) est notée aussi.

shortcut : la clé et le site se lisent dans l'environnement du conteneur, comme pour la lecture de l'audience ;
un site qui répondrait lentement au goutte-à-goutte est coupé à `_ECHEANCE` de `bord_distant`.
"""
from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import signal
import sys
import urllib.error
import urllib.request
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple

import bord_distant as bd
import bord_github
import bord_resume
import common
from bord_reseaux import dossier
from common import log

VARIABLE_CLE = bd.VARIABLE_CLE
_CHEMIN = "/resume"
_DELAI = 10
#: La réponse du site tient en quelques centaines d'octets : au-delà, ce n'est pas lui.
_TAILLE_MAX = 100_000
MAX_RECUES = 200
JOURS_RECUES = 90
MAX_LISTE = 50
_ETATS = ("appliquee", "refusee", "pr-ouverte")
_ID = re.compile(r"[0-9a-f]{8,64}")


class _Borne(BaseException):
    """La borne de temps de l'étape (TERM) : ne doit pas être avalée par un `except Exception`."""


class Issue(NamedTuple):
    etat: str
    raison: str | None
    actions: list[Any] | None = None
    accepte: bool = False  # un 200 : le site a gardé le résumé et acquitté ce qu'il disait des clics


def adresse() -> str:
    """`https://<site>/api/bord/resume` ; `ValueError` si `SITE_URL` n'est pas un https:// net."""
    return bd.adresse() + _CHEMIN


def _ecrire(nom: str, donnees: Any) -> None:
    chemin = dossier() / nom
    chemin.parent.mkdir(parents=True, exist_ok=True)
    common.atomic_write_text(chemin, json.dumps(donnees, ensure_ascii=False, indent=2) + "\n")


def _lire_json(nom: str) -> Any:
    """Le JSON du fichier ; `None` s'il est absent ; `ValueError` ou `OSError` s'il est abîmé."""
    chemin = dossier() / nom
    if not chemin.exists():
        return None
    return json.loads(chemin.read_text(encoding="utf-8"))


def _date(texte: Any) -> datetime:
    try:
        instant = datetime.fromisoformat(texte)
    except (TypeError, ValueError):
        return datetime.min.replace(tzinfo=UTC)
    return instant if instant.tzinfo else instant.replace(tzinfo=UTC)  # sans fuseau : UTC, jamais de `TypeError`


# --- L'issue du dernier envoi ---------------------------------------------------------------------
def _lire_envoi() -> dict[str, Any] | None:
    """L'issue du dernier envoi ; `None` (inconnue) s'il n'y en a pas ou si le fichier est abîmé."""
    try:
        bloc = _lire_json("envoi.json")
    except (OSError, ValueError):
        log.warning("bord : envoi.json illisible, l'issue du dernier envoi est dite inconnue")
        return None
    if (isinstance(bloc, dict) and bloc.get("etat") in ("ok", "refuse", "panne", "inconnu")
            and isinstance(bloc.get("quand"), str | None) and isinstance(bloc.get("raison"), str | None)):
        return {"etat": bloc["etat"], "quand": bloc["quand"], "raison": bloc["raison"]}
    return None


def _noter(issue: Issue, quand: str) -> None:
    try:
        _ecrire("envoi.json", {"etat": issue.etat, "quand": quand, "raison": issue.raison})
    except OSError as exc:
        log.warning("bord : envoi.json impossible à écrire (%s)", type(exc).__name__)


# --- Les clics reçus ------------------------------------------------------------------------------
def _lire_recues() -> list[dict[str, Any]] | None:
    """Les clics gardés ; `[]` sans fichier ; `None` (inconnus) si le fichier est abîmé."""
    try:
        donnees = _lire_json("actions-recues.json")
    except (OSError, ValueError):
        donnees = False
    if donnees is None:
        return []
    liste = donnees.get("actions") if isinstance(donnees, dict) else None
    if isinstance(liste, list) and all(isinstance(a, dict) and isinstance(a.get("id"), str) for a in liste):
        return liste
    log.warning("bord : actions-recues.json illisible, il n'est pas réécrit")
    return None


def _bloc_actions(recues: list[dict[str, Any]] | None) -> dict[str, Any] | None:
    """Ce que la chaîne a décidé des clics et que le site ne sait pas encore ; `None` si on ne sait pas."""
    if recues is None:
        return None
    decides = [a for a in recues if a.get("etat") in _ETATS and not a.get("envoyee")]
    return {"liste": [{"id": a["id"], "etat": a["etat"], "raison": a.get("raison"), "pr": a.get("pr")}
                      for a in decides[:MAX_LISTE]], "total": len(decides)}


def _entree(brut: Any, recu: str) -> dict[str, Any] | None:
    """Un clic de la réponse du site, ou `None` s'il est mal formé (il reviendra tel quel au passage suivant)."""
    if not isinstance(brut, dict):
        return None
    id_, type_, cible = brut.get("id"), brut.get("type"), brut.get("cible")
    if not (isinstance(id_, str) and _ID.fullmatch(id_) and isinstance(type_, str) and 0 < len(type_) <= 40
            and isinstance(cible, str) and 0 < len(cible) <= 2000):
        return None
    return {"id": id_, "type": type_, "cible": cible, "recu": recu, "etat": None, "raison": None,
            "pr": None, "envoyee": None}


def _fusionner(recues: list[dict[str, Any]], nouvelles: list[Any], envoyees: set[str],
               maintenant: datetime) -> list[dict[str, Any]]:
    """Les clics gardés après un envoi accepté : acquittés, nouveaux, purgés, bornés."""
    quand = maintenant.isoformat(timespec="seconds")
    par_id = {a["id"]: dict(a) for a in recues}
    for id_ in envoyees & par_id.keys():
        par_id[id_]["envoyee"] = quand
    for brut in nouvelles:
        entree = _entree(brut, quand)
        # Un clic encore à traiter, ou décidé mais pas encore dit, garde son entrée ; un clic déjà acquitté
        # que l'éditeur refait revient en attente.
        if entree and (entree["id"] not in par_id or par_id[entree["id"]].get("envoyee")):
            par_id[entree["id"]] = entree
    limite = maintenant - timedelta(days=JOURS_RECUES)
    gardees = sorted((a for a in par_id.values() if _date(a.get("recu")) >= limite),
                     key=lambda a: _date(a.get("recu")))
    return gardees[-MAX_RECUES:]


# --- L'appel --------------------------------------------------------------------------------------
def _raison_reseau(exc: BaseException) -> str:
    cause = exc.reason if isinstance(exc, urllib.error.URLError) and isinstance(exc.reason, BaseException) else exc
    return "délai dépassé" if isinstance(cause, TimeoutError) else f"réseau : {type(cause).__name__}"


def _erreur_http(exc: urllib.error.HTTPError) -> Issue:
    code = exc.code
    erreur = None
    if code == 400:  # le site dit pourquoi ; on ne garde que s'il parle de la version
        try:
            erreur = json.loads(bd._lire_borne(exc, 2000)).get("erreur")
        except (OSError, ValueError, AttributeError, http.client.HTTPException):
            erreur = None
    exc.close()
    if 300 <= code < 400:
        return Issue("panne", "redirection refusée")
    if code == 404:
        return Issue("refuse", "clé ou adresse refusée")
    if code == 409:
        return Issue("ok", "déjà reçu")
    if code == 400:
        log.warning("bord : résumé refusé par le site : %s", str(erreur)[:120])
        return Issue("refuse", "format refusé" if erreur == "format refusé" else "résumé refusé")
    return Issue("panne", f"HTTP {code}")


def _poster(url: str, cle: str, corps: bytes) -> Issue:
    """Un POST : l'issue, sans la clé ni aucun texte du site. Aucune redirection n'est suivie."""
    # `adresse()` n'admet que https:// (les essais passent par une adresse locale) : ni file:, ni schéma maison.
    requete = urllib.request.Request(url, data=corps, method="POST", headers={  # noqa: S310
        "X-Reco-Cle": cle, "Content-Type": "application/json; charset=utf-8", "Accept": "application/json",
        "User-Agent": "reco-bord"})
    try:
        with bd._ouvreur().open(requete, timeout=_DELAI) as reponse:
            brut = bd._lire_borne(reponse, _TAILLE_MAX)
    except urllib.error.HTTPError as exc:
        return _erreur_http(exc)
    except (OSError, http.client.HTTPException) as exc:
        return Issue("panne", _raison_reseau(exc))
    if len(brut) > _TAILLE_MAX:
        return Issue("panne", "réponse trop grosse")
    try:
        donnees = json.loads(brut)
        actions = donnees["actions"]
        if donnees.get("ok") is not True or not (actions is None or isinstance(actions, list)):
            raise ValueError
    except (ValueError, KeyError, TypeError):
        return Issue("panne", "réponse illisible")
    return Issue("ok", None, actions, accepte=True)


def _tenter(cle: str, maintenant: datetime, url: str | None, source: str) -> Issue:
    try:
        url = url or adresse()
    except ValueError:
        return Issue("panne", "adresse refusée")
    try:
        bord_github.rafraichir(maintenant=maintenant)
    except Exception as exc:  # noqa: BLE001 — l'envoi ne tombe jamais sur une panne annexe
        log.warning("bord : GitHub non rafraîchi (%s), ses anciennes données restent", type(exc).__name__)
    recues = _lire_recues()
    bloc = _bloc_actions(recues)
    resume = bord_resume.construire(source, maintenant=maintenant, envoi=_lire_envoi(), actions=bloc)
    issue = _poster(url, cle, json.dumps(resume, ensure_ascii=False).encode("utf-8"))
    if not issue.accepte:
        return issue
    if recues is None:
        return issue._replace(raison="clics reçus non gardés")
    if issue.actions is None:
        # « Inconnu » : le site n'a rien acquitté, aucune décision n'est marquée envoyée et le fichier n'est pas touché.
        return issue
    nouveau = _fusionner(recues, issue.actions, {a["id"] for a in (bloc or {}).get("liste", [])}, maintenant)
    if nouveau != recues:
        try:
            _ecrire("actions-recues.json", {"actions": nouveau})
        except OSError as exc:
            log.warning("bord : actions-recues.json impossible à écrire (%s)", type(exc).__name__)
            return issue._replace(raison="clics reçus non gardés")
    return issue


def _terme(signum: int, frame: Any) -> None:
    raise _Borne


def envoyer(*, source: str = "un-bon-moment", maintenant: datetime | None = None, url: str | None = None) -> int:
    """Un envoi complet ; le code de sortie (voir plus haut). `url` ne sert qu'aux essais."""
    cle = os.environ.get(VARIABLE_CLE)
    if not cle:
        return 3
    maintenant = maintenant or datetime.now(UTC)
    ancien = signal.signal(signal.SIGTERM, _terme)
    try:
        issue = _tenter(cle, maintenant, url, source)
    except _Borne:
        issue = Issue("panne", "arrêté par la borne de temps")
    except Exception as exc:  # noqa: BLE001 — toute panne se note dans envoi.json
        log.warning("bord : envoi du résumé en échec (%s)", type(exc).__name__)
        issue = Issue("panne", f"erreur interne : {type(exc).__name__}")
    finally:
        signal.signal(signal.SIGTERM, ancien or signal.SIG_DFL)
    _noter(issue, maintenant.isoformat(timespec="seconds"))
    log.info("bord : envoi du résumé : %s%s", issue.etat, f" ({issue.raison})" if issue.raison else "")
    return 0 if issue.etat == "ok" else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Envoie le résumé du tableau de bord au site.")
    parser.add_argument("--source", default="un-bon-moment")
    return envoyer(source=parser.parse_args(argv).source)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
