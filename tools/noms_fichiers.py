"""
noms_fichiers.py — les noms des fichiers de cartes (recos) et d'épisodes, une seule règle (F2) pour `extract_recos.py`,
`fetch_episodes.py` et l'écrivain de la récupération (`importer_publication*.py`) : R-2 et R-5 de la revue 1 de
PR-07v-6 (20/11). Le compteur d'index de la chaîne (`nouvelle_reco._plus_grand_numero`, appelé par `allouer` et par
`extract_recos._next_reco_index`) lit le nom du fichier ET l'`id` : une carte créée sous un autre nom que `{index:04d}.json`
ne compte plus que par son `id`, et si elle est illisible le compteur ne la voit pas et réattribue l'identifiant ; un
épisode créé sous un autre nom que celui de `fetch_episodes` existe en double dès le passage suivant de la chaîne.
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from common import read_json, slugify

# L6 (revue 2026-07-19) : les cartes sont nommées « {index:04d}.json », le numéro est TOUJOURS un préfixe ; ancré en
# tête, un stem non numérique (« manual-note ») ou à chiffres internes (« take-2 ») ne fausse pas le compteur d'index.
_RE_STEM_DIGITS = re.compile(r"^(\d+)")


def reco_filename(index: int) -> str:
    """Le nom du fichier de la carte d'index `index`."""
    return f"{index:04d}.json"


def reco_id(prefix: str, index: int) -> str:
    """L'identifiant de la reco d'index `index` : « <préfixe>-<index sur 4 chiffres> »."""
    return f"{prefix}-{index:04d}"


def reco_stem_index(stem: str) -> int | None:
    """L'index que porte le nom d'une carte (`_next_reco_index` le compte), `None` s'il ne commence pas par des chiffres."""
    m = _RE_STEM_DIGITS.match(stem)
    return int(m.group(1)) if m else None


def reco_index_of_id(identifiant: str, prefix: str) -> int | None:
    """L'index d'un identifiant, `None` pour toute autre forme que `reco_id(préfixe, index)` (T2-10 : « un-124 » et
    « un-00124 » ne sont pas « un-0124 », que la chaîne attribue ; ils se disputeraient le même fichier `0124.json`)."""
    m = re.fullmatch(rf"{re.escape(prefix)}-(\d+)", identifiant)
    return int(m.group(1)) if m and reco_id(prefix, int(m.group(1))) == identifiant else None


def episode_filename(episode: dict[str, Any]) -> str:
    """Nom de fichier déterministe d'un épisode : « ep-<number>.json », sinon le guid slugifié."""
    number = episode.get("number")
    if isinstance(number, int):
        return f"ep-{number:03d}.json"
    return f"{slugify(episode['guid'])}.json"


def episode_path(dossier: Path, episode: dict[str, Any]) -> Path:
    """Où écrire un épisode neuf : son nom, ou le guid slugifié si ce fichier porte déjà un autre guid (numéros dupliqués)."""
    path = dossier / episode_filename(episode)
    if path.exists() and read_json(path).get("guid") != episode["guid"]:
        return dossier / f"{slugify(episode['guid'])}.json"
    return path


__all__ = ["episode_filename", "episode_path", "reco_filename", "reco_id", "reco_index_of_id", "reco_stem_index"]
