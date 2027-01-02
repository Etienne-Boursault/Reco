"""bord_distant.py — l'audience du site, lue par la chaîne pour titrer le résumé du `/bord` (BV-4a, T7).

Le site rend son résumé d'audience par `GET /api/bord` (forme : `src/lib/bord/resume.ts`), avec la clé
`RECO_AUDIENCE_KEY` dans l'en-tête `X-Reco-Cle`, jamais dans l'URL. La chaîne y prend `pagesATitrer` et
`signalements.enAttente`, pour la brique `titres` du résumé (T9). Aucune action, aucun clic : cette route n'en rend pas,
donc rien à isoler ici de l'option A de Q-B4a-5 (les clics n'arrivent que dans la réponse de l'envoi, T9).

L'ADRESSE (plan § 3, C2 ; décision Q5 A du 7/12/2026)
-----------------------------------------------------
`adresse()` ajoute `/api/bord` à celle que contrôle `bord_url.adresse_envoi` (F2, aucune règle recopiée) : `https://`,
ou `http://` seulement sous `RECO_BORD_ESSAI_HTTP=1` et vers la boucle locale. Une adresse refusée n'envoie rien, et
la clé reste chez nous. Le V1 lisait `SITE_URL` ; dans la V2, `SITE_URL` est l'argument de construction du site.

QUI RAFRAÎCHIT LE CACHE
-----------------------
`lire()` ne lit que `<RECO_BORD_DIR>/distant.json` (par défaut `output/bord`, sort « brut » de la sauvegarde, R-12) et ne
touche jamais le réseau ; `rafraichir()` relit le site si le cache a plus de `FRAICHEUR`, sous `distant.lock`, qu'il
attend au plus `_ATTENTE_VERROU` : deux ne tournent jamais ensemble. Après un échec, on ne réessaie pas avant 10 min, et
la dernière valeur lue reste, avec son heure. L'écriture passe par `common.write_json_if_changed`, que la garde
d'écriture laisse passer sous `output/bord` (G1b, constat R-2 du 8/12/2026) : le service `bord` n'a pas de preuve du tour.

F4 : une panne, une réponse hors forme ou trop grosse donne un état (`panne`, `cle-refusee`, `reponse-illisible`…) dit
au journal, jamais une valeur vide : les données d'avant sont gardées, un cache abîmé n'est jamais réécrit.

POURQUOI AUCUNE REDIRECTION
---------------------------
urllib recopie les en-têtes, `X-Reco-Cle` compris, vers la cible d'une redirection. `_SansRedirection` les refuse toutes :
un 3xx compte comme une panne, et la réponse doit venir exactement de l'hôte du site.

La clé n'apparaît dans aucun journal, message, état ni cache : les erreurs ne sont décrites que par leur type ou leur code
HTTP (jamais `str(exc)`, qui peut la citer).
"""
from __future__ import annotations

import http.client
import json
import os
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import filelock

import common
import garde_ecriture
from bord_url import AdresseBordRefusee, adresse_envoi, cle_refusee
from common import log

SOURCE = "audience"
CHEMIN = "/api/bord"
VARIABLE_CLE = "RECO_AUDIENCE_KEY"
#: Au-delà, le cache est relu sur le site (succès comme échec : pas de boucle sur un site en panne).
FRAICHEUR = timedelta(minutes=10)
_DELAI = 10
#: Échéance de toute la lecture de la réponse : `_DELAI` ne vaut que pour chaque lecture, donc une réponse goutte à goutte
#: tiendrait le verrou.
_ECHEANCE = 30
#: Attente du verrou. Un autre rafraîchissement dure au plus `_ECHEANCE` + `_DELAI`. Un verrou encore tenu après l'attente
#: rend « occupe » sans noter d'essai : écrire sans le verrou risquerait d'écraser l'entrée de l'autre ; le suivant relit.
_ATTENTE_VERROU = 60
_TAILLE_MAX = 2_000_000
LIBELLES = {"ok": "à jour", "inconnu": "inconnu", "cle-absente": "clé absente", "cle-refusee": "clé refusée",
            "panne": "panne", "reponse-illisible": "réponse illisible", "cache-illisible": "cache illisible"}


class CacheIllisible(Exception):
    """`distant.json` existe mais ne se lit pas : on ne l'écrase pas."""


class _SansRedirection(urllib.request.HTTPRedirectHandler):
    """Refuse toute redirection : urllib lève alors une `HTTPError` 3xx."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _ouvreur() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(_SansRedirection)


def dossier() -> Path:
    """Le dossier du bord, résolu à l'appel (les tests le déplacent). Sous la garde d'écriture (RECO_GARDE_ECRITURE=1), il tient
    dans `garde_ecriture.dossier_bord()`, le seul que G1b laisse écrire : une variable qui n'y tient pas (une fois résolue) est
    refusée et dite au journal, et le dossier par défaut sert (revue de BV-4a, dernier tour, constat 6 : sinon chaque écriture du
    service `bord` était refusée par G5 et le tour comptait un échec). Garde éteinte, la variable est suivie telle quelle."""
    voulu = os.environ.get("RECO_BORD_DIR")
    if not voulu:
        return common.OUTPUT_DIR / "bord"
    if os.environ.get("RECO_GARDE_ECRITURE") == "1" and not Path(voulu).resolve().is_relative_to(garde_ecriture.dossier_bord()):
        log.error("bord : RECO_BORD_DIR refusée (hors de output/bord, que la garde d'écriture laisse écrire) : output/bord sert")
        return common.OUTPUT_DIR / "bord"
    return Path(voulu)


def adresse() -> str:
    """`<adresse du site>/api/bord` ; `AdresseBordRefusee` (une `ValueError`) si `RECO_BORD_URL` est refusée."""
    return adresse_envoi() + CHEMIN


def _forme_attendue(donnees: Any) -> bool:
    """Ce que T9 lit : les deux fenêtres, les jours, les signalements en attente et les pages à titrer."""
    signalements = donnees.get("signalements") if isinstance(donnees, dict) else None
    return (isinstance(donnees, dict) and isinstance(donnees.get("genere"), str)
            and all(k in donnees and (donnees[k] is None or isinstance(donnees[k], dict)) for k in ("sept", "trente"))
            and isinstance(donnees.get("jours"), list)
            and isinstance(signalements, dict) and isinstance(signalements.get("enAttente"), list)
            and isinstance(donnees.get("pagesATitrer"), list)
            and all(isinstance(p, str) for p in donnees["pagesATitrer"]))


def _lire_borne(reponse: Any) -> bytes:
    """Le corps, par morceaux : au plus `_TAILLE_MAX` + 1 octets, en `_ECHEANCE` s (`TimeoutError` à l'échéance)."""
    fin = time.monotonic() + _ECHEANCE
    morceaux: list[bytes] = []
    total = 0
    while total <= _TAILLE_MAX:
        if time.monotonic() > fin:
            raise TimeoutError("échéance de lecture dépassée")
        morceau = reponse.read(min(8192, _TAILLE_MAX + 1 - total))
        if not morceau:
            break
        morceaux.append(morceau)
        total += len(morceau)
    return b"".join(morceaux)


def _appeler() -> tuple[str, str | None, dict[str, Any] | None]:
    """Un appel au site : (état, détail sans secret, résumé ou None)."""
    cle = os.environ.get(VARIABLE_CLE)
    if not cle:
        return "cle-absente", None, None
    try:
        url = adresse()
    except AdresseBordRefusee:
        return "panne", "adresse refusée", None
    # `adresse()` n'admet que http(s) contrôlé par `bord_url` : ni file:, ni schéma maison.
    requete = urllib.request.Request(url, headers={"X-Reco-Cle": cle, "Accept": "application/json"})  # noqa: S310
    try:
        with _ouvreur().open(requete, timeout=_DELAI) as reponse:
            if urlsplit(reponse.geturl()).hostname != urlsplit(url).hostname:
                return "panne", "autre hôte", None
            corps = _lire_borne(reponse)
    except urllib.error.HTTPError as exc:
        exc.close()
        return ("cle-refusee" if cle_refusee(exc.code) else "panne"), f"HTTP {exc.code}", None
    except (OSError, http.client.HTTPException) as exc:
        return "panne", type(exc).__name__, None
    if len(corps) > _TAILLE_MAX:
        return "reponse-illisible", "trop longue", None
    try:
        donnees = json.loads(corps)
    except ValueError:
        return "reponse-illisible", "JSON invalide", None
    if not _forme_attendue(donnees):
        return "reponse-illisible", "forme inattendue", None
    return "ok", None, donnees


def _chemin() -> Path:
    return dossier() / "distant.json"


def _date(valeur: Any) -> datetime:
    if not isinstance(valeur, str):
        raise ValueError("date absente")
    date = datetime.fromisoformat(valeur)
    if date.tzinfo is None:
        raise ValueError("date sans fuseau")
    return date


def _lire_cache() -> dict[str, Any]:
    """Tout `distant.json` ; `{}` sans fichier ; `CacheIllisible` s'il est abîmé."""
    chemin = _chemin()
    if not chemin.exists():
        return {}
    try:
        cache = common.read_json(chemin)
        entree = cache.get(SOURCE) if isinstance(cache, dict) else None
        if not isinstance(cache, dict) or (entree is not None and not (
                isinstance(entree, dict) and isinstance(entree.get("etat"), str) and _date(entree.get("essai"))
                and (entree.get("lu") is None or _date(entree["lu"]))
                and (entree.get("donnees") is None or isinstance(entree["donnees"], dict)))):
            raise ValueError("forme inattendue")
    except (OSError, ValueError) as exc:
        raise CacheIllisible(f"{chemin.name} illisible ({type(exc).__name__})") from exc
    return cache


def _essai_recent(entree: dict[str, Any], maintenant: datetime) -> bool:
    """Vrai si le dernier essai date de moins de `FRAICHEUR`. Un essai absent ou illisible vaut périmé, dit au journal (F4) :
    relire le site est le remède, et la levée (`KeyError`, `ValueError`) laissait `rafraichir` sans état (revue de BV-4a, tour 1,
    constat 6). `_lire_cache` valide déjà la forme ; ceci tient aussi pour une entrée qui ne serait pas passée par lui."""
    try:
        age = maintenant - _date(entree["essai"])
    except (KeyError, ValueError, TypeError) as exc:
        log.warning("bord : essai du cache de l'audience absent ou illisible (%s) : relu sur le site", type(exc).__name__)
        return False
    if age < timedelta(0):
        # Revue de BV-4a, dernier tour, constat 5 : un essai dans le futur (horloge en avance un jour, fichier posé à la main) restait
        # « frais » jusqu'à ce que l'horloge le rattrape, et le site n'était plus relu. Il vaut périmé ; la relecture écrit l'heure présente.
        log.warning("bord : essai du cache de l'audience dans le futur (%d s d'avance) : relu sur le site", -int(age.total_seconds()))
        return False
    return age < FRAICHEUR


def rafraichir(*, maintenant: datetime | None = None) -> str:
    """Relit le site si le cache est périmé, sous verrou ; rend l'état obtenu, ou `frais`, `occupe`, `cache-illisible`."""
    maintenant = maintenant or datetime.now(UTC)
    dossier().mkdir(parents=True, exist_ok=True)
    try:
        with filelock.FileLock(str(dossier() / "distant.lock"), timeout=_ATTENTE_VERROU):
            try:
                cache = _lire_cache()
            except CacheIllisible as exc:
                log.warning("bord : %s, rafraîchissement de l'audience abandonné", exc)
                return "cache-illisible"
            avant = cache.get(SOURCE) or {}
            if avant and _essai_recent(avant, maintenant):
                return "frais"
            try:
                etat, detail, donnees = _appeler()
            except Exception as exc:  # noqa: BLE001
                # Une `ValueError` (clé finie par un retour chariot), une `RecursionError` (JSON très imbriqué)... Jamais
                # le message (la clé a pu y passer), et `essai` s'écrit toujours : sinon on retenterait aussitôt.
                etat, detail, donnees = "panne", type(exc).__name__, None
            quand = maintenant.isoformat(timespec="seconds")
            cache[SOURCE] = {"etat": etat, "detail": detail, "essai": quand,
                             "lu": quand if etat == "ok" else avant.get("lu"),
                             "donnees": donnees if etat == "ok" else avant.get("donnees")}
            common.write_json_if_changed(_chemin(), cache)
            if etat == "ok":
                log.info("bord : l'audience relue sur le site")
            else:
                log.warning("bord : l'audience n'a pas pu être relue, état %s (%s)", etat, detail or "-")
            return etat
    except filelock.Timeout:
        return "occupe"


def lire(*, maintenant: datetime | None = None) -> dict[str, Any]:
    """L'état de l'audience lu dans le cache, sans jamais toucher le réseau.

    `{"source", "etat", "libelle", "detail", "donnees", "lu", "essai", "age"}` : `donnees` est le dernier résumé lu (gardé
    après une panne), `lu` son heure et `age` ses secondes ; `essai` l'heure du dernier appel.
    """
    maintenant = maintenant or datetime.now(UTC)
    try:
        entree = _lire_cache().get(SOURCE)
    except CacheIllisible as exc:
        log.warning("bord : %s", exc)
        entree, etat = None, "cache-illisible"
    else:
        etat = "cle-absente" if not os.environ.get(VARIABLE_CLE) else (entree or {}).get("etat", "inconnu")
    entree = entree or {}
    lu = entree.get("lu")
    return {"source": SOURCE, "etat": etat, "libelle": LIBELLES.get(etat, etat), "detail": entree.get("detail"),
            "donnees": entree.get("donnees"), "lu": lu, "essai": entree.get("essai"),
            "age": int((maintenant - _date(lu)).total_seconds()) if lu else None}
