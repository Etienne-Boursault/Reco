"""voix.py — suggérer le recommandeur d'une carte par la voix : interrupteur, fichiers, garde du texte, affichage (PR-VOIX, tranche A).

Demande d'Étienne du 14/12/2026 (« il faut vérifier et si c'est bon, tu l'implémentes », VOIX-V2). Plan :
`_shared/docs/reco-v2/plans/pr-voix.md`, § 3. Une simple suggestion : rien ici n'écrit `recommendedBy` ni ne coche une case.

Fichier `output/voix/<source>/<guid>.json` (clé = guid, comme les bandeaux) :
`{"v": 1, "etat": "fait" | "sans" | "a-reprendre", "essais": n, "raison": str | None, "references": str | None,
"cartes": {id: {"horodatage", "secondes", "tranches", "votes", "ponderes", "gagnant", "marge"}}}`. On garde les votes, pas le
texte à afficher : `suggestion` décide à la lecture, sans recalcul si une règle change.

Les règles d'affichage de VOIX-2 sont réglables ici seulement : `MARGE_POUR_NOMMER`. Valeurs par défaut du plan, Étienne n'a
pas encore répondu (« Navo » seulement au-delà de 0,65, sinon « un animateur » ; réglée sur 32 cas, elle peut se tromper).
"""
from __future__ import annotations

import json
import os
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from typing import Any

import numpy as np

import common
import voix_calcul
from review_render_common import _ts_seconds

# F2 : `_ts_seconds` est l'unique lecture d'horodatage de la V2 ; `caler_citations.secondes` est la copie de la V1.
VARIABLE = "RECO_VOIX"
VERSION = 1
ETATS = ("fait", "sans", "a-reprendre")

#: VOIX-2 : la marge au-delà de laquelle (strictement) le nom d'un animateur s'affiche ; `None` : toujours nommé. Un animateur
#: absent de la table n'est jamais nommé (« un animateur »).
MARGE_POUR_NOMMER: dict[str, float | None] = {"Kyan": None, "Navo": 0.65}

#: Seule table des animateurs (F2) : `recommendedBy` tel qu'il est écrit sur les cartes (et dans les `hosts` de la source, donc
#: dans la valeur des cases « Qui recommande ? ») -> clé du centre et de `MARGE_POUR_NOMMER`. Lue par l'apprentissage
#: (`voix_apprendre`) et par la carte (`review_voix`) ; elle vit ici parce que `voix_apprendre` importe numpy et le modèle.
ANIMATEURS = {"Kyan Khojandi": "Kyan", "Navo": "Navo"}
NOMS_COMPLETS = {cle: nom for nom, cle in ANIMATEURS.items()}


class FichierVoixIllisible(ValueError):
    """Le fichier existe, mais n'est ni du JSON, ni de la forme attendue : l'étape saute l'épisode (F4 : jamais un défaut muet)."""


def actif(env: Mapping[str, str] = os.environ) -> bool:
    return env.get(VARIABLE) == "1"


def chemin(source_id: str, guid: str):
    return common.OUTPUT_DIR / "voix" / source_id / f"{common.slugify(guid)}.json"


_CLES_ENTREE = {"horodatage", "secondes", "tranches", "votes", "ponderes", "gagnant", "marge"}


def _entier(x: Any) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def _nombre(x: Any) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def _decompte(x: Any) -> bool:
    return isinstance(x, dict) and all(isinstance(k, str) and _entier(v) for k, v in x.items())


def _entree_valide(e: Any) -> bool:
    """Une entrée de carte : les sept clés, du bon type, et un gagnant qui est une clé des votes (ou `None`). `proposition` lit
    `votes[gagnant]` et compare `marge` : une entrée à la forme fausse casserait la page de relecture (revue de PR-VOIX, 15/12/2026)."""
    return (isinstance(e, dict) and set(e) == _CLES_ENTREE and _entier(e["tranches"]) and _decompte(e["votes"])
            and _decompte(e["ponderes"]) and _nombre(e["marge"]) and (e["secondes"] is None or _nombre(e["secondes"]))
            and (e["gagnant"] is None or (isinstance(e["gagnant"], str) and e["gagnant"] in e["votes"])))


def _verifier(doc: Any) -> dict:
    if (not isinstance(doc, dict) or doc.get("v") != VERSION or doc.get("etat") not in ETATS
            or not _entier(doc.get("essais")) or not isinstance(doc.get("cartes"), dict)
            or not all(_entree_valide(e) for e in doc["cartes"].values())):
        raise FichierVoixIllisible("forme inattendue")
    return doc


def lire(source_id: str, guid: str) -> dict | None:
    """Le fichier de l'épisode, ou `None` s'il n'existe pas. Illisible : `FichierVoixIllisible`, avec le chemin."""
    p = chemin(source_id, guid)
    if not p.exists():
        return None
    try:
        return _verifier(json.loads(p.read_text(encoding="utf-8")))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, FichierVoixIllisible) as e:
        raise FichierVoixIllisible(f"{p} : {e}") from e


def ecrire(source_id: str, guid: str, doc: dict) -> None:
    """Écrit le fichier en LF (F13), atomiquement ; une forme fausse n'est jamais écrite."""
    common.atomic_write_text(chemin(source_id, guid), common._serialize(_verifier(doc)), newline="\n")


def calculer(cartes: Iterable[Mapping[str, Any]], duree: float,
             plongeur: Callable[[list[tuple[float, float]]], np.ndarray],
             centres: dict[str, np.ndarray], nb_invites: int,
             kmeans: Callable[[np.ndarray, int], np.ndarray]) -> dict[str, dict]:
    """Une entrée par carte de l'épisode (toutes : brouillons, validées, bandeaux). Un horodatage illisible ou hors de
    l'épisode donne zéro tranche, sans appeler le modèle. Les groupes d'invités se calculent une fois, à la première carte
    qui a des tranches (l'essai les calcule par épisode, non par carte) ; trop peu d'échantillons : `ValueError`."""
    sortie, groupes = {}, None
    for carte in cartes:
        brut = carte.get("timestamp")
        s = _ts_seconds(brut)
        tr = voix_calcul.tranches(s, duree) if s is not None else []
        if tr and groupes is None:
            ech = voix_calcul.echantillons(duree)
            groupes = voix_calcul.groupes_invites(plongeur(ech) if ech else np.empty((0, 0)), centres, nb_invites, kmeans)
        res = voix_calcul.voter(plongeur(tr), centres, groupes) if tr else voix_calcul.vide(list(centres))
        sortie[carte["id"]] = {"horodatage": brut, "secondes": s, **res}
    return sortie


def _question(citation: str | None) -> bool:
    return (citation or "").rstrip().rstrip("\"'«»“”’ ").endswith("?")


def _nomme(citation: str | None, invites: Sequence[str]) -> bool:
    """Un invité est nommé dans la citation : son nom entier ou l'un de ses mots de 3 lettres et plus."""
    texte = (citation or "").casefold()
    mots = {m for nom in invites for m in [nom, *nom.split()] if len(m) >= 3}
    return any(re.search(rf"(?<!\w){re.escape(m.casefold())}(?!\w)", texte) for m in mots)


def proposition(fichier: dict | None, carte: Mapping[str, Any], invites: Sequence[str] = (), *,
                env: Mapping[str, str] = os.environ) -> tuple[str | None, str | None]:
    """`(texte, nom)` : le texte sous « Qui recommande ? » (`None` : rien à afficher) et l'animateur que ce texte nomme, dont la
    case est soulignée (`None` : aucun). Table d'affichage du plan, § 3, ligne par ligne.

    `fichier` est lu une fois par épisode par l'appelant (`lire`) ; `invites` sont les `guests` de l'épisode."""
    if not actif(env):
        return None, None
    if fichier is None or fichier["etat"] == "a-reprendre":
        return "Voix : pas encore calculée", None
    if fichier["etat"] == "sans":
        return f"Voix : pas de suggestion ({fichier.get('raison') or 'raison non notée'})", None
    entree = fichier["cartes"].get(carte.get("id"))
    if entree is None:
        return "Voix : carte créée après le calcul", None
    if _ts_seconds(carte.get("timestamp")) != entree["secondes"]:  # en secondes : « 0:01:05 » et « 00:01:05 » sont la même carte
        return "Voix : horodatage changé, pas de suggestion", None
    citation, gagnant = carte.get("quote"), entree["gagnant"]
    if _question(citation):
        return "Voix : ne sait pas (la citation est une question)", None
    if gagnant == voix_calcul.INVITE and _nomme(citation, invites):
        return "Voix : ne sait pas (l'invité est nommé dans la citation)", None
    if gagnant is None:
        return "Voix : ne sait pas", None
    if gagnant == voix_calcul.INVITE:
        return "Voix : un invité", None  # jamais de nom : un invité hors liste est absorbé par un groupe (réserve 3)
    seuil = MARGE_POUR_NOMMER.get(gagnant, 1.0)
    if seuil is not None and not entree["marge"] > seuil:
        return "Voix : un animateur", None
    return f"Voix : {gagnant} ({entree['votes'][gagnant]} tranches sur {entree['tranches']})", gagnant


def suggestion(fichier: dict | None, carte: Mapping[str, Any], invites: Sequence[str] = (), *,
               env: Mapping[str, str] = os.environ) -> str | None:
    """Le seul texte de `proposition`."""
    return proposition(fichier, carte, invites, env=env)[0]
