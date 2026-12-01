"""titres.py — la règle « ces deux titres sont-ils la même œuvre ? ».

Déplacée de `banc_modeles.py` le 30/11/2026 (PR-BANDEAUX, B1, décision D6 : l'appariement des
bandeaux et des cartes suit la règle du banc). Le banc importe des clients de modèles ; la
relecture et `bandeaux.py` n'en ont pas besoin : d'où ce module léger, qui n'importe que `common`
(F2 : une règle, une fonction, aucune copie).
"""
from __future__ import annotations

from difflib import SequenceMatcher

from common import normalize_text

SEUIL_RESSEMBLANCE = 0.85


def meme_titre(a: str, b: str, *, exact: bool = False) -> bool:
    """Titres équivalents : égaux une fois normalisés, très proches, ou l'un
    contenant TOUS les mots de l'autre et au moins la moitié des siens
    (« Fleabag » / « Fleabag (série) », mais pas « Alien » / « Aliens vs
    Predator »). `exact` : seulement égaux une fois normalisés."""
    na, nb = normalize_text(a), normalize_text(b)
    if not na or not nb:
        return False
    if na == nb:
        return True
    if exact:
        return False
    if SequenceMatcher(None, na, nb).ratio() >= SEUIL_RESSEMBLANCE:
        return True
    court, long_ = sorted((set(na.split()), set(nb.split())), key=len)
    return court <= long_ and len(court) * 2 >= len(long_)
