"""bandeaux_v1.py — les bandeaux de l'écran dans la chaîne de la V1 : l'interrupteur, la sonde et l'attente bornée.

Demande d'Étienne du 1/12/2026 (« Tu peux ajouter la lecture des bandeaux à la v1 aussi ? », décision « BV1 B » du
1/12/2026 : tout le chantier, comme dans la V2), consigne : « j'ai toujours
vu les bandeaux comme un complément pas comme un remplacement ». Dans la V1, fusionner met en service (le passage tire
`main`) : tout ce qui touche l'utilisateur passe donc par `RECO_BANDEAUX=1`, lu comme `RECO_SORTIES_ANNONCEES`
(seule la valeur « 1 » compte). Interrupteur coupé, la chaîne se comporte comme avant : la sonde répond 3, l'étape ne
lit rien, l'extraction n'attend rien.

L'attente est bornée : une panne qui tombe avant Python (Docker refusé, image absente) n'écrit rien dans le fichier de
bandeaux, et sans borne l'extraction attendrait sans fin. Interrupteur mis, un épisode n'attend donc jamais ses bandeaux
plus de 30 min après la fin de sa transcription (heure de modification du fichier de transcription). Passé ce délai, ou
si l'âge est inconnu, il part sans bandeaux et le journal dit pourquoi (F4). Hors lecture et hors délai, la règle est celle
de `lire_bandeaux.attend` : absent, « à reprendre » ou abîmé fait attendre ; `lu`, `sans` ou inaccessible laissent partir.
"""
from __future__ import annotations

import os
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import common
import lire_bandeaux
from common import log

VARIABLE = "RECO_BANDEAUX"
ATTENTE_MAX = timedelta(minutes=30)
#: Le code de la sonde `a-lire-bandeaux` quand il n'y a rien à lire (0 : un épisode à lire). Ni 1, que `docker compose run`
#: rend quand le démon ne répond pas, ni 2, celui d'une panne de la sonde : tout autre code est un échec (T1-3).
RIEN_A_LIRE = 3


def actif(env: Mapping[str, str] = os.environ) -> bool:
    return env.get(VARIABLE) == "1"


def _maintenant() -> datetime:
    return datetime.now(UTC)


def _age(source_id: str, guid: str, maintenant: datetime) -> timedelta | None:
    """Depuis la fin de la transcription ; `None` si le fichier est illisible ou daté du futur.

    raccourci : un âge négatif vaut « inconnu » (l'épisode part), même pour une seconde d'écart ; à revoir si un jour la
    transcription s'écrit depuis une autre machine que celle qui lit l'âge."""
    try:
        age = maintenant - datetime.fromtimestamp(common.transcript_path_for(source_id, guid).stat().st_mtime, UTC)
    except (OSError, OverflowError, ValueError):
        return None
    return age if age >= timedelta(0) else None


def _cause(source_id: str, guid: str) -> str:
    """Pourquoi l'épisode attendait : fichier absent, à reprendre (avec ses essais) ou abîmé (illisible, hors forme)."""
    donnees, raison = lire_bandeaux._etat(source_id, guid)
    return raison or (f"à reprendre après {donnees['essais']} essai{'s' * (donnees['essais'] > 1)}" if donnees else "fichier absent")


def _patiente(age: timedelta | None) -> bool:
    """L'extraction attend encore : l'âge est connu et sous la borne (un âge inconnu n'attend pas)."""
    return age is not None and age < ATTENTE_MAX


def attend(source_id: str, guid: str, *, env: Mapping[str, str] = os.environ, maintenant: datetime | None = None) -> bool:
    """La règle de `a_extraire` (docstring du module, section « Les bornes » de `deploy/venus/README.md`) : `True` si l'épisode transcrit doit encore attendre ses bandeaux."""
    if not actif(env) or not lire_bandeaux.attend(source_id, guid):
        return False
    age = _age(source_id, guid, maintenant or _maintenant())
    if _patiente(age):
        return True
    dit = f"attente des bandeaux dépassée ({_cause(source_id, guid)})" if age is not None else "âge de la transcription inconnu"
    log.warning("Bandeaux de %s : %s, extrait sans bandeaux", guid, dit)
    return False


def attente(source_id: str, guid: str, *, env: Mapping[str, str] = os.environ, maintenant: datetime | None = None) -> str | None:
    """La cause si l'épisode transcrit attend encore ses bandeaux (même règle que `attend`), sinon `None`.

    Pour le tableau de bord, qui l'appelle à chaque affichage : rien n'est écrit ni journalisé (`attend` journalise)."""
    if not actif(env) or lire_bandeaux._en_attente(*lire_bandeaux._etat(source_id, guid)) is None:
        return None
    return _cause(source_id, guid) if _patiente(_age(source_id, guid, maintenant or _maintenant())) else None


def lecture_abandonnee(source_id: str, guid: str, ep: dict[str, Any], *, maintenant: datetime | None = None) -> str | None:
    """Pourquoi la lecture n'aura plus lieu, ou `None` (T1-2) : un épisode transcrit depuis YouTube dont le fichier est
    abîmé ou « à reprendre » (une tentative a laissé sa trace), et qui n'attend plus (30 min passées, ou âge inconnu) :
    il est parti sans bandeaux et la chaîne ne le relira pas. La relecture le dit au lieu de promettre une reprise.
    Fichier absent : rien, comme la copie de la V2 (aucune tentative, T2-1 : un épisode d'avant la mise en service
    n'est pas une panne). Appelée interrupteur mis seulement (la page le teste avant)."""
    if ep.get("transcriptSource") != "youtube":
        return None
    donnees, raison = lire_bandeaux._etat(source_id, guid)
    if not (donnees or raison) or lire_bandeaux._en_attente(donnees, raison) is None:
        return None
    if _patiente(_age(source_id, guid, maintenant or _maintenant())):
        return None
    return raison or donnees["raison"]


def a_lire(source_id: str, episodes: list[tuple[Path, dict[str, Any]]], state: dict[str, Any],
           guid: str | None = None, env: Mapping[str, str] = os.environ) -> list[tuple[Path, dict[str, Any]]]:
    """La sonde `a-lire-bandeaux` : rien interrupteur coupé ; avec `guid`, la mesure passe outre l'interrupteur.

    La transcription la plus ancienne d'abord (T1-5) : c'est elle qui approche de la borne de 30 min, après laquelle
    l'épisode part sans bandeaux ; l'ordre des essais de `lire_bandeaux.a_lire` ne compte plus."""
    if not guid and not actif(env):
        return []
    voulus = lire_bandeaux.a_lire(source_id, episodes, state, guid)
    maintenant = _maintenant()
    ages = {e["guid"]: _age(source_id, e["guid"], maintenant) or timedelta(0) for _, e in voulus}  # âge inconnu : en dernier
    return sorted(voulus, key=lambda c: -ages[c[1]["guid"]])


def lire(source_id: str, state: dict[str, Any], episodes: list[tuple[Path, dict[str, Any]]], *,
         une: bool = False, guid: str | None = None, env: Mapping[str, str] = os.environ) -> int:
    """L'étape `lire-bandeaux` : inerte interrupteur coupé, sauf avec `--guid` (la mesure d'une lecture)."""
    if not guid and not actif(env):
        log.info("étape inactive (%s absent)", VARIABLE)
        return 0
    if une and not guid:  # un seul épisode : le plus ancien (T1-5), pas le premier de l'ordre des essais
        episodes = a_lire(source_id, episodes, state, env=env)[:1]
    return lire_bandeaux.lire(source_id, state, episodes, une=une, guid=guid)


def joints(source_id: str, guid: str, *, env: Mapping[str, str] = os.environ) -> bool:
    """Des lignes `[À L'ÉCRAN]` seront-elles jointes ? Le même oui que `texte_remis`, sans lire la transcription : la
    version de la consigne se note à l'ouverture de l'étape d'extraction, et la lecture de la transcription (qui peut
    échouer) reste dans l'étape (T1-6)."""
    return actif(env) and common.transcript_path_for(source_id, guid).exists() and bool(lire_bandeaux.bandeaux_lus(source_id, guid))


def texte_remis(source_id: str, guid: str, *, env: Mapping[str, str] = os.environ) -> tuple[str, str, int | None] | None:
    """(la transcription, le texte que le modèle reçoit, les lignes `[À L'ÉCRAN]` jointes), ou `None` sans transcription.

    Interrupteur coupé : le texte est la transcription, et le nombre de lignes `None` (rien à mesurer, rien au journal).
    Mis : `lire_bandeaux.texte_a_extraire`, qui garde la ligne « extrait sans bandeaux (raison) » d'un fichier pas lu."""
    chemin = common.transcript_path_for(source_id, guid)
    if not chemin.exists():
        return None
    brut = chemin.read_text(encoding="utf-8")
    if not actif(env):
        return brut, brut, None
    texte, lignes = lire_bandeaux.texte_a_extraire(source_id, guid, brut)
    return brut, texte, lignes
