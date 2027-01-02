"""bord_envoi.py — envoie le résumé de la chaîne au `/bord` du site : `POST /api/bord/resume` (BV-4a, T9, plan § 3).

Codes de sortie (la table d'états du § 3) :
  0  le site a gardé le résumé (ou l'avait déjà) ;
  1  panne qui se retente au prochain tour : réseau, délai, 5xx, 429, 409 (le site a mieux), réponse illisible,
     coupure (un verdict qui n'est pas « gardé » garde son code même si `envoi.json` ne s'écrit pas) ;
  2  refus qui ne se retente pas sans qu'on agisse : adresse, résumé trop gros, horloge en arrière, 400, 401/403/404,
     3xx, défaut de code (C6) ;
  3  clé `RECO_AUDIENCE_KEY` absente : rien n'est lu ni écrit ;
  4  site indisponible (503 d'une page de maintenance) ;
  5  le site a GARDÉ le résumé, mais `envoi.json` ou `resume-envoye.json` ne s'écrit pas (revue de BV-4a, dernier tour, constat 3) :
     ce n'est pas un échec de l'envoi ; `bord-v2.sh` ne le compte pas et lève une alerte à part (`bord-note`).
70, 75, 124 et 137 sont réservés à `lancer_etape` et à la borne du shell (T10) ; pas de gestion de SIGTERM ici.

TOUS LES CONTRÔLES JOUENT AVANT LE `POST` (F17)
-----------------------------------------------
C1 la clé ; C2 l'adresse (`bord_url`) ; C3 chaque bloc du résumé tient seul (`bord_resume`) ; C4 le corps tient en 64 Kio
(listes coupées, sinon refus) ; C5 `genere` n'est pas plus ancien que celui du dernier envoi gardé (`resume-envoye.json` :
le site répondrait 409 pour toujours) ; C6 aucun bouton interrupteur coupé (`garde_q_b4a_5`). Un refus avant l'envoi écrit
`envoi.json` (état `refuse`) et ne touche pas `resume-envoye.json`.

CE QUE DIT `envoi.json`, CE QU'IL NE DIT JAMAIS
------------------------------------------------
`{etat, quand, raison}` et, si le shell a donné `RECO_BORD_PASSAGE`, `passage` (son identifiant, que `bord-v2.sh` relit pour savoir
que la note est de ce passage : constat 8, plus de comparaison entre deux horloges), relu au résumé suivant (bloc `envoi`). Les raisons sont des phrases fixes (`RAISONS`) : jamais un
texte venu du site, jamais la clé. La clé ne s'écrit ni dans un fichier, ni au journal, ni à l'écran.

R-7 (relecture du 8/12/2026) : un site qui répond 404 ou 413 avec `Connection: close` sans lire le corps peut faire
recevoir à `urllib` une coupure (`ConnectionResetError`, `BrokenPipeError`, `RemoteDisconnected`) au lieu du code. Les deux
issues sont prévues : le code reçu suit la table ; la coupure est une panne qui se retente (code 1), dont la raison nomme
les deux causes probables. `tests/test_bord_envoi.py` observe ce que `urllib` reçoit réellement.

Q-B4a-5, option A (8/12/2026) : interrupteur `RECO_BORD_CLICS` coupé (le défaut), BV-4a n'applique aucun clic. Si le site remet
pourtant des clics dans sa réponse, la chaîne n'écrit rien : une alerte (`ALERTE_CLICS`) et le nombre dans `raison`.

LES CLICS REMIS, INTERRUPTEUR ALLUMÉ (BV-4b-1, T3, plan de BV-4b § 2 et § 3, constats 1, 5 et 6)
-------------------------------------------------------------------------------------------
Sur un 200 qui porte une LISTE `actions`, la chaîne écrit `remises.json` (atomique, LF, F13) : `{id, type, cible, vu}` par clic
valide, `vu` étant l'instant où la chaîne l'a vu pour la première fois (repris d'un envoi à l'autre : le site ne date pas ses
clics). Une liste vide l'écrase : le site n'a plus rien en attente. Sur `actions: null` (le site n'a pas lu sa file), le fichier
reste tel quel et rien n'alerte. Le résumé suivant (`bord_resume`) y lit les clics à juger. Une écriture ratée rend 5, comme
`resume-envoye.json`. L'alerte `bord-clics` (la raison contient « clic », le shell la relaie) joue pour un clic remis sans rapport :
un `youtube-fait` depuis plus de `PERIME_APRES` ; un `retirer-lien` seulement si une étape `bord-clics` du tour a tourné depuis
sa remise (bloc `passages` du résumé) et qu'il attend encore. Le nombre est celui des CLICS, pas des fichiers qu'ils touchent (F8).

LA CASE YOUTUBE (BV-4b-1, T5 ; revue, tour 1, constat 4) : l'envoi construit d'abord le résumé SANS écrire de case, joue C6, C4 et C5, puis,
s'il y a un clic `youtube-fait` remis, le reconstruit avec `appliquer_cases=True` : la case se coche dans `reseaux.json`
(`bord_reseaux.appliquer`, sous `reseaux.lock`) AVANT que le rapport du clic soit jugé, donc avant le `POST` (F17), et seulement une fois
les contrôles passés ; le résumé rejugé se contrôle à nouveau (il porte un rapport de plus). Raccourci : un refus du second contrôle
(taille) laisse la case posée, sans effet (le clic suivant la verra « déjà » faite) ; ni rapport ni envoi ne sont partis. Une case qui ne
s'écrit pas laisse le clic sans rapport ; l'alerte des 48 h le dit si cela dure.

Le relais de l'alerte `bord-clics` vers Element est au shell (`bord-v2.sh`, T10 : `alerter`, comme le tour) ; ici, elle est au
journal et dans `envoi.json`, dont le shell relit la raison.
"""
from __future__ import annotations

import argparse
import http.client
import json
import os
import sys
import urllib.error
import urllib.request
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Any

import bord_clics
import bord_distant
import bord_resume
import common
from bord_url import AdresseBordRefusee, adresse_envoi, cle_refusee
from common import log

CHEMIN = "/api/bord/resume"
DELAI = 10  # secondes par opération réseau ; la borne de l'ensemble vient du shell (T10)
REPONSE_MAX = 100_000  # octets lus dans la réponse du site : elle tient en quelques dizaines
ALERTE_CLICS = "bord-clics"  # Q-B4a-5, option A : le motif de l'alerte quand le site remet des clics
CODE_NOTE_RATEE = 5  # constat 3 : le site a gardé le résumé, mais `envoi.json` ou `resume-envoye.json` ne s'écrit pas
PERIME_APRES = timedelta(hours=48)  # un `youtube-fait` remis depuis plus longtemps sans rapport alerte (constat 5)
VARIABLE_PASSAGE = "RECO_BORD_PASSAGE"  # constat 8 : l'identifiant du passage, posé par `bord-v2.sh`
RAISONS = {
    "adresse": "adresse refusée",
    "trop_gros": "résumé trop gros",
    "horloge": "horloge en arrière",
    "garde": "défaut de code : un bouton de retrait est annoncé, clics coupés",
    "plus_recent": "le site a un résumé plus récent",
    "format": "format refusé : version du résumé inconnue du site",
    "refus_400": "résumé refusé par le site",
    "refus_413": "résumé trop gros pour le site",
    "cle": "adresse inconnue ou clé refusée",
    "maintenance": "site indisponible (maintenance, ou clé refusée avant la bascule)",
    "ecriture": "site : écriture impossible",
    "trop_d_envois": "trop d'envois",
    "redirection": "redirection : RECO_BORD_URL à corriger",
    "illisible": "réponse illisible",
    "reponse_grosse": "réponse trop grosse",
    "delai": "délai dépassé",
    "coupure": "connexion coupée pendant l'envoi : clé refusée ou corps trop gros ?",
}
_COUPURES = (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, http.client.RemoteDisconnected)


def _noter(etat: str, raison: str | None, maintenant: datetime) -> bool:
    """Écrit `envoi.json` ; `False` (journalisé) s'il ne s'écrit pas : voir `_fin` pour le code rendu."""
    try:
        dossier = bord_distant.dossier()
        dossier.mkdir(parents=True, exist_ok=True)
        note = {"etat": etat, "quand": maintenant.isoformat(timespec="seconds"), "raison": raison}
        passage = os.environ.get(VARIABLE_PASSAGE)
        if passage:  # constat 8 : l'identifiant que le shell a donné à ce passage, relu par lui à la place d'une comparaison d'horloges
            note["passage"] = passage
        common.atomic_write_text(dossier / "envoi.json", json.dumps(note, ensure_ascii=False) + "\n", newline="\n")  # F13 : LF
    except OSError as exc:
        log.error("bord : envoi.json non écrit (%s)", type(exc).__name__)
        return False
    return True


def _fin(etat: str, raison: str | None, code: int, maintenant: datetime, *, note_locale_ratee: bool = False) -> int:
    """Note l'issue et rend le code. Revue de BV-4a, dernier tour, constat 3 : un résumé que le site a gardé (code 0) dont une
    note locale ne s'écrit pas rend 5, jamais 1 : ce n'est pas un échec de l'envoi, et le shell ne le compte pas comme tel.
    Un verdict qui n'est pas « gardé » garde son code, que `envoi.json` s'écrive ou non."""
    log.log(30 if code else 20, "bord : envoi %s (%s), code %d", etat, raison or "-", code)
    ecrite = _noter(etat, raison, maintenant)
    if code == 0 and not (ecrite and not note_locale_ratee):
        log.error("bord : le site a gardé le résumé, mais une note locale n'est pas écrite : code %d", CODE_NOTE_RATEE)
        return CODE_NOTE_RATEE
    return code


def _dernier_genere() -> datetime | None:
    """Le `genere` du dernier résumé que le site a gardé ; `None` sans fichier, et un fichier illisible n'empêche pas d'envoyer."""
    chemin = bord_distant.dossier() / "resume-envoye.json"
    try:
        dernier = datetime.fromisoformat(json.loads(chemin.read_text(encoding="utf-8"))["genere"])
    except FileNotFoundError:
        return None
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log.warning("bord : resume-envoye.json illisible (%s) : horloge non contrôlée", type(exc).__name__)
        return None
    if dernier.tzinfo is None:  # revue de BV-4a, tour 1, constat 5 : comparée à un instant avec fuseau, une date naïve lève `TypeError`
        log.warning("bord : resume-envoye.json : `genere` sans fuseau : horloge non contrôlée")
        return None
    return dernier


def _raison_reseau(exc: BaseException) -> str:
    cause = exc.reason if isinstance(exc, urllib.error.URLError) else exc
    if isinstance(cause, TimeoutError):
        return RAISONS["delai"]
    if isinstance(cause, _COUPURES):
        return RAISONS["coupure"]
    return f"réseau : {type(cause).__name__}"  # le type seul : un message pourrait citer l'adresse


def _poster(url: str, corps: bytes, cle: str) -> tuple[int, bytes, Any]:
    """Le `POST` : (code HTTP, corps de réponse borné, en-têtes). Les erreurs HTTP sont rendues comme des réponses."""
    requete = urllib.request.Request(url, data=corps, method="POST", headers={  # noqa: S310 — adresse contrôlée par `bord_url`
        "X-Reco-Cle": cle, "Content-Type": "application/json; charset=utf-8", "Accept": "application/json",
        "User-Agent": "reco-chaine-bord"})
    try:
        with bord_distant._ouvreur().open(requete, timeout=DELAI) as reponse:
            return reponse.status, reponse.read(REPONSE_MAX + 1), reponse.headers
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, exc.read(REPONSE_MAX + 1), exc.headers
        except (OSError, http.client.HTTPException):
            return exc.code, b"", exc.headers
        finally:
            exc.close()


def _remises_d_avant() -> tuple[list[bord_clics.Clic], dict[str, str]]:
    """Une seule lecture de `remises.json` par envoi (revue de BV-4b-1, tour 2, constat 9) : les clics remis, et le `vu` de chacun."""
    chemin = bord_distant.dossier() / bord_resume.REMISES
    try:
        brut = json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return [], {}
    except (OSError, ValueError) as exc:
        log.warning("bord : remises.json illisible (%s) : aucun clic remis, les clics seront vus à nouveau", type(exc).__name__)
        return [], {}
    return bord_clics.valider_remises(brut), bord_clics.vus(brut)


def _ecrire_remises(liste: list[Any], maintenant: datetime, vus: Mapping[str, str]) -> list[dict[str, str]]:
    """Écrit `remises.json` : les clics valides de `liste`, chacun avec son `vu` (`vus`, lu avant l'envoi). Lève `OSError` si le fichier ne s'écrit pas."""
    chemin = bord_distant.dossier() / bord_resume.REMISES
    maintenant_iso = maintenant.isoformat(timespec="seconds")
    entrees = [{"id": c.id, "type": c.type, "cible": c.cible, "vu": vus.get(c.id, maintenant_iso)}
               for c in bord_clics.valider_remises(liste)]
    chemin.parent.mkdir(parents=True, exist_ok=True)
    common.atomic_write_text(chemin, json.dumps(entrees, ensure_ascii=False) + "\n", newline="\n")  # F13 : LF, comparé en octets
    return entrees


def _sans_rapport(entrees: list[dict[str, str]], resume: dict[str, Any], maintenant: datetime) -> int:
    """Le nombre de CLICS remis sans rapport qui méritent l'alerte (constat 5), pas celui des fichiers qu'ils touchent (F8)."""
    tours = bord_clics.debuts_des_passages_lances(resume.get("passages"))
    n = 0
    for entree in entrees:
        vu = bord_clics.instant(entree["vu"])
        if vu is None:
            continue
        if entree["type"] == bord_clics.YOUTUBE:
            n += maintenant - vu > PERIME_APRES
        else:  # `retirer-lien` : il attend le tour, et c'est un tour qui a tourné après sa remise que l'on attend
            n += bord_clics.passage_apres(vu, tours)
    return n


def _json_dict(brut: bytes) -> dict[str, Any] | None:
    try:
        donnees = json.loads(brut)
    except ValueError:
        return None
    return donnees if isinstance(donnees, dict) else None


def _liste_remise(brut: bytes) -> list[Any] | None:
    """La liste `actions` d'un 200 déjà jugé ; `None` si le site n'a pas lu sa file (`actions: null`)."""
    corps = _json_dict(brut)
    actions = corps.get("actions") if corps else None
    return actions if isinstance(actions, list) else None


def _juger(statut: int, brut: bytes) -> tuple[str, str, int, int]:
    """La table des réponses du § 3 : (état d'`envoi.json`, raison, code de sortie, nombre de clics remis)."""
    corps = _json_dict(brut) if statut in (200, 400, 503) else None
    if statut == 200:
        if len(brut) > REPONSE_MAX:
            return "panne", RAISONS["reponse_grosse"], 1, 0
        actions = corps.get("actions") if corps else None
        if corps is None or corps.get("ok") is not True or not (actions is None or isinstance(actions, list)):
            return "panne", RAISONS["illisible"], 1, 0
        n = len(actions or [])
        if n:
            return "ok", f"{n} clic{'s' if n > 1 else ''} remis sans être appliqué{'s' if n > 1 else ''}", 0, n
        return "ok", "", 0, 0
    if statut == 409:
        return "refuse", RAISONS["plus_recent"], 1, 0
    if statut == 400:
        precis = corps is not None and corps.get("erreur") == "format refusé"
        return "refuse", RAISONS["format" if precis else "refus_400"], 2, 0
    if statut == 413:
        return "refuse", RAISONS["refus_413"], 2, 0
    if cle_refusee(statut):
        return "refuse", RAISONS["cle"], 2, 0
    if statut == 503:
        if corps is not None and corps.get("erreur") == "écriture impossible":
            return "panne", RAISONS["ecriture"], 1, 0
        return "panne", RAISONS["maintenance"], 4, 0
    if statut == 429:
        return "panne", RAISONS["trop_d_envois"], 1, 0
    if 300 <= statut < 400:  # code 2 : rien ne se retente sans corriger RECO_BORD_URL, donc « refuse » (revue de BV-4a, tour 1, constat 8)
        return "refuse", RAISONS["redirection"], 2, 0
    return "panne", f"HTTP {statut}", 1, 0


def _controler(resume: dict[str, Any], maintenant: datetime) -> bytes | int:
    """C6, C4, C5 : le corps à envoyer, ou le code de sortie d'un refus (`envoi.json` est écrit). Rien ne s'écrit d'autre (F17)."""
    try:  # C6
        bord_resume.garde_q_b4a_5(resume)
    except AssertionError as exc:
        log.error("bord : %s", exc)
        return _fin("refuse", RAISONS["garde"], 2, maintenant)
    try:  # C4
        corps = bord_resume.serialiser(resume)
    except bord_resume.TropGros as exc:
        log.error("bord : %s", exc)
        return _fin("refuse", RAISONS["trop_gros"], 2, maintenant)
    dernier = _dernier_genere()  # C5
    if dernier is not None and datetime.fromisoformat(resume["genere"]) < dernier:
        log.error("bord : l'horloge est en arrière du dernier envoi gardé")
        return _fin("refuse", RAISONS["horloge"], 2, maintenant)
    return corps


def envoyer(*, source: str = bord_resume.SOURCE, maintenant: datetime | None = None) -> int:
    """Construit et envoie le résumé ; rend le code de sortie (voir l'en-tête du module)."""
    maintenant = maintenant or datetime.now(UTC)
    cle = os.environ.get(bord_distant.VARIABLE_CLE)
    if not cle:  # C1 : rien n'est lu, rien n'est écrit
        log.error("bord : %s absente, rien envoyé", bord_distant.VARIABLE_CLE)
        return 3
    try:  # C2
        url = adresse_envoi() + CHEMIN
    except AdresseBordRefusee as exc:
        log.error("bord : %s", exc)  # le message nomme la variable, jamais sa valeur
        return _fin("refuse", RAISONS["adresse"], 2, maintenant)
    try:
        bord_distant.rafraichir(maintenant=maintenant)
        audience = bord_distant.lire(maintenant=maintenant)["donnees"]
    except Exception as exc:  # noqa: BLE001 — sans audience, le résumé part sans titres
        log.warning("bord : audience non lue (%s) : résumé sans titres", type(exc).__name__)
        audience = None
    clics_actifs = bord_clics.actif()
    remises, vus = _remises_d_avant() if clics_actifs else ([], {})  # une seule lecture du fichier (constat 9)
    posees: dict[str, str] | None = {} if any(c.type == bord_clics.YOUTUBE for c in remises) else None
    try:  # C3 : chaque bloc se rattrape dans `construire` ; ce qui lève ici est un défaut
        # Un clic `youtube-fait` remis : le résumé se construit tel qu'il partira une fois la case posée, SANS l'écrire (`simuler_cases`, constat 5).
        resume = bord_resume.construire(source, maintenant=maintenant, audience=audience, simuler_cases=posees)
    except Exception as exc:  # noqa: BLE001
        log.exception("bord : construction du résumé en défaut")
        return _fin("panne", f"erreur interne : {type(exc).__name__}", 1, maintenant)
    corps = _controler(resume, maintenant)  # C6, C4, C5 : avant tout ce qui s'écrit (F17), la case YouTube comprise
    if isinstance(corps, int):
        return corps
    if posees:
        # La case est l'écriture irréversible : elle se pose APRÈS les contrôles du résumé complet, puis le résumé se reconstruit sur ce qui est écrit.
        try:
            resume = bord_resume.construire(source, maintenant=maintenant, audience=audience, appliquer_cases=True)
        except Exception as exc:  # noqa: BLE001
            log.exception("bord : construction du résumé en défaut (cases)")
            return _fin("panne", f"erreur interne : {type(exc).__name__}", 1, maintenant)
        corps = _controler(resume, maintenant)  # ce que la case a écrit se recontrôle (deuxième ligne de défense)
        if isinstance(corps, int):
            return corps
    try:
        statut, brut, _entetes = _poster(url, corps, cle)
    except (OSError, http.client.HTTPException) as exc:  # `URLError`, coupure, délai
        return _fin("panne", _raison_reseau(exc), 1, maintenant)
    except Exception as exc:  # noqa: BLE001 — une clé mal formée (`ValueError`) : jamais son message
        return _fin("panne", f"erreur interne : {type(exc).__name__}", 1, maintenant)
    etat, raison, code, clics = _juger(statut, brut)
    note_ratee = False
    if etat == "ok":
        liste = _liste_remise(brut) if clics_actifs else None
        if clics_actifs:  # interrupteur allumé : `remises.json` remplace l'alerte « remis sans être appliqués » de BV-4a
            raison, clics = "", 0
        if liste is not None:  # `actions: null` : le fichier reste tel quel, rien n'alerte
            try:
                clics = _sans_rapport(_ecrire_remises(liste, maintenant, vus), resume, maintenant)
            except OSError as exc:
                log.error("bord : remises.json non écrit (%s)", type(exc).__name__)
                note_ratee = True
            if clics:
                raison = f"{clics} clic{'s' if clics > 1 else ''} sans rapport après 48 h ou après un passage du tour"
        try:
            common.atomic_write_text(bord_distant.dossier() / "resume-envoye.json", corps.decode("utf-8") + "\n", newline="\n")
        except OSError as exc:
            log.error("bord : resume-envoye.json non écrit (%s)", type(exc).__name__)
            note_ratee = True
        if clics:
            log.warning("%s : %s", ALERTE_CLICS, raison)
    return _fin(etat, raison or None, code, maintenant, note_locale_ratee=note_ratee)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Envoie le résumé du tableau de bord au site.")
    parser.add_argument("--source", default=bord_resume.SOURCE)
    return envoyer(source=parser.parse_args(argv).source)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
