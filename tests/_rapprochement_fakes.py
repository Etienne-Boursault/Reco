"""Aides des tests de l'étape `rapprocher` (`test_rapprochement_etape.py`, `test_rapprochement_pannes.py`) : l'état de la
chaîne, un passage de l'étape à une heure donnée, la marque lue en clair. S'ajoutent aux doublons de `_reecoute_fakes`."""
from __future__ import annotations

import contextlib
import json
from datetime import UTC, datetime, timedelta

import bandeaux_v2
import common
import rapprochement_bandeaux as rap
import sonde_chaine
from _reecoute_fakes import GUID, MODELE, SOURCE

T0 = datetime(2026, 12, 2, 10, 0, tzinfo=UTC)
URL = "http://relecture.test"
TITRE = "Titre yt-a"  # celui de l'épisode de `monter_depot`


def plus(minutes: int) -> datetime:
    return T0 + timedelta(minutes=minutes)


def etat_chaine(**champs) -> dict:
    """L'état de la chaîne d'un épisode extrait dont les liens ont déjà été cherchés."""
    return {"extracted": [GUID], "finalized": [], "published": [], "lastErrors": {}, "liensCherches": [GUID], **champs}


def episodes() -> list:
    return [(p, json.loads(p.read_text(encoding="utf-8"))) for p in common.list_episode_files(SOURCE)]


def passer(client, state: dict, maintenant: datetime = T0, **options) -> tuple[int, list[str]]:
    """Un passage de l'étape sous un verrou toujours libre : (le code, les messages envoyés). Un épisode inconnu ou une panne
    sont dits dans `state["lastErrors"]`, que la sonde lit ensuite."""
    messages: list[str] = []
    options = {"client_factory": lambda: client, "lock": contextlib.nullcontext, **options}
    code = rap.executer(SOURCE, messages.append, state, episodes(), review_url=URL, model=MODELE,
                        maintenant=maintenant, **options)
    return code, messages


def sonde(state: dict, maintenant: datetime = T0) -> int:
    """Le code de la sonde `a-rapprocher`, rendu par `sonde_chaine` comme au tour : 0 travail, 1 rien, 2 panne (V1 : 0, 3, 2)."""
    sondes = {"a-rapprocher": ("à rapprocher", lambda s, st: bandeaux_v2.a_rapprocher(
        s, episodes(), st, maintenant=maintenant))}
    return sonde_chaine.executer("a-rapprocher", SOURCE, sondes, lambda _s: state)


def octets() -> bytes:
    return rap.chemin(SOURCE, GUID).read_bytes()


def vus() -> dict[str, tuple[str, int]]:
    """Ce que la marque retient : titre du bandeau -> (état, essais)."""
    entrees = json.loads(octets())["bandeaux"]
    return {json.loads(cle)[2]: (e["etat"], e["essais"]) for cle, e in entrees.items()}


def entree(bandeau: dict) -> dict:
    return json.loads(octets())["bandeaux"][rap.cle(bandeau)]


def marquer(*vus_: tuple[dict, str, int, datetime]) -> None:
    """Écrit une marque : chaque (bandeau, état, essais, heure du dernier essai)."""
    rap.inscrire(SOURCE, GUID)
    marque = rap.lire(SOURCE, GUID)
    for bandeau, etat, essais, heure in vus_:
        rap.noter(marque, bandeau, etat, essais=essais, maintenant=heure)
    rap.ecrire(SOURCE, GUID, marque)
