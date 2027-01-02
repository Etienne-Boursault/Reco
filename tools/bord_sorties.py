"""bord_sorties.py — le bloc `sorties` du résumé du `/bord` (BV-4b-2, T2 ; décision Q-B4a-3 A, 7/12/2026).

Lit `sorties.json` (`bord_distant.dossier()`, écrit une fois par jour par `sorties_tmdb.py`) et rend, dans la forme de `sorties` de
`validerResume` (`src/lib/bord/resume-recu.mjs`) : `{liste (≤ 10), total, interroges, echecs, illisibles}`. La liste garde les
sorties de J-7 à J+60 (jour de Paris) ; les à venir passent d'abord, la plus proche en tête, puis les passées, la plus récente en tête.
Chaque entrée porte `jours` (l'écart au jour de Paris) et `relancee` : la reco est-elle dans l'état des sorties annoncées
(`sorties_annoncees.etat_path`, clé `source/id`) ; `None` si cet état ne se lit pas (F4 : ni « oui » ni « non » inventé).

Le site n'a pas de champ `complet` : une coupure de l'échéance du producteur laisse les fiches non vérifiées dans `echecs`
(« N fiches non vérifiées »), ce que le site dit déjà.

Un fichier qui n'a pas été renouvelé passe pour celui du jour : le producteur écrit son `jour` à chaque passage, au premier de la journée à partir de
6 h (Paris). Un `jour` plus ancien que la veille (ou absent, ou qui n'est pas `AAAA-MM-JJ`) dit que le producteur ne passe plus (clé absente, TMDB en
panne, étape coupée) : `interroges` et `echecs` valent alors `None` (« inconnu », jamais « 0 fiche non vérifiée » d'il y a des semaines), avec un
avertissement qui dit l'âge ; la liste reste, ses dates se situent au jour de Paris (revue de BV-4b-2, tour 1, constat 4, F4).

Un fichier absent ou illisible donne `None` (« inconnu », jamais « aucune sortie », F4) ; l'absence se dit au journal en info
(la clé TMDB peut manquer, ou l'étape n'avoir pas encore tourné), la panne en avertissement, sans jamais citer le contenu du fichier.
Une entrée mal formée est comptée dans `illisibles`, jamais écartée en silence (F22). Ce qui part au site est borné comme il le
compte (unités UTF-16, `bord_propre.titre`) et une date n'est recopiée qu'au format `AAAA-MM-JJ` : `date.fromisoformat` en accepte
d'autres (`20261210`, `2026-W50-4`), que le site refuserait en refusant le résumé entier.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import date, datetime
from typing import Any

import bord_distant
import date_sortie
import sorties_annoncees
import sorties_plan
from bord_propre import titre as titre_borne

# La fenêtre des sorties est celle du producteur, une seule copie (F2 ; revue de BV-4b-2, tour 2, constat 3 : elle était redéfinie ici).
from sorties_tmdb import APRES_JOURS, AVANT_JOURS

log = logging.getLogger("reco.bord_sorties")

VIEUX_JOURS = 1  # un fichier plus vieux que la veille (jour de Paris) n'est plus celui du dernier passage du producteur
LISTE_MAX = 10  # `liste(…, 10)` du site
_JOUR = re.compile(r"\d{4}-\d{2}-\d{2}")


def _entier(valeur: Any) -> bool:
    return type(valeur) is int and 0 <= valeur <= 1_000_000_000  # `entier()` du site ; `True` n'est pas un compte


def _lire() -> dict[str, Any] | None:
    chemin = bord_distant.dossier() / "sorties.json"
    try:
        brut = json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:
        log.info("bord : sorties.json absent, bloc « sorties » envoyé à null")
        return None
    except (OSError, ValueError) as exc:
        log.warning("bord : sorties.json illisible (%s), bloc « sorties » envoyé à null", type(exc).__name__)
        return None
    if not isinstance(brut, dict) or not isinstance(brut.get("liste"), list) or not _entier(brut.get("illisibles")):
        log.warning("bord : sorties.json de forme inattendue, bloc « sorties » envoyé à null")
        return None
    return brut


def _entree(brut: Any, aujourdhui: date) -> tuple[str, str, date] | None:
    """`(id, titre, jour)` d'une entrée du fichier, ou `None` si elle est mal formée."""
    if not isinstance(brut, dict):
        return None
    ident, titre, jour = brut.get("id"), brut.get("titre"), brut.get("date")
    if not (isinstance(ident, str) and ident and isinstance(titre, str) and isinstance(jour, str) and _JOUR.fullmatch(jour)):
        return None
    try:
        return ident, titre, date.fromisoformat(jour)
    except ValueError:
        return None


def _comptes_frais(brut: dict[str, Any], aujourdhui: date) -> bool:
    """Le fichier est-il celui du dernier passage du producteur ? Sinon l'avertissement dit pourquoi (F4)."""
    jour = brut.get("jour")
    try:
        ecrit = date.fromisoformat(jour) if isinstance(jour, str) and _JOUR.fullmatch(jour) else None
    except ValueError:
        ecrit = None
    if ecrit is None:
        log.warning("bord : sorties.json sans jour lisible, comptes « inconnus » envoyés à null")
        return False
    age = (aujourdhui - ecrit).days
    if age > VIEUX_JOURS:
        log.warning("bord : sorties.json écrit il y a %d jours (le producteur ne passe plus ?), comptes « inconnus » envoyés à null", age)
        return False
    return True


def construire_bloc(source_id: str, maintenant: datetime) -> dict[str, Any] | None:
    """Le bloc `sorties` à l'instant `maintenant` (avec fuseau), ou `None` si le fichier est absent ou ne se lit pas."""
    brut = _lire()
    if brut is None:
        return None
    try:
        relancees: set[str] | None = set(sorties_plan.lire_etat(sorties_annoncees.etat_path())["relancees"])
    except sorties_plan.EtatIllisible:
        log.warning("bord : état des sorties annoncées illisible, « relancée » envoyé à null")
        relancees = None
    aujourdhui, trouvees, illisibles = date_sortie.jour_a_paris(maintenant), [], brut["illisibles"]
    frais = _comptes_frais(brut, aujourdhui)
    for entree in brut["liste"]:
        lue = _entree(entree, aujourdhui)
        if lue is None:
            illisibles += 1
            continue
        ident, titre, jour = lue
        jours = (jour - aujourdhui).days
        if -AVANT_JOURS <= jours <= APRES_JOURS:
            trouvees.append({"id": titre_borne(ident, 120), "titre": titre_borne(titre, 200) or "", "date": jour.isoformat(), "jours": jours,
                             "relancee": None if relancees is None else f"{source_id}/{ident}" in relancees})
    # Les à venir (le jour même compris) d'abord, la plus proche en tête, puis les passées, la plus récente en tête (F23 de la V1).
    trouvees.sort(key=lambda s: (0, s["jours"], s["id"]) if s["jours"] >= 0 else (1, -s["jours"], s["id"]))
    return {"liste": trouvees[:LISTE_MAX], "total": len(trouvees),
            "interroges": brut.get("interroges") if frais and _entier(brut.get("interroges")) else None,
            "echecs": brut.get("echecs") if frais and _entier(brut.get("echecs")) else None,
            "illisibles": illisibles}
