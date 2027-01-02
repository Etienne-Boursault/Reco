"""creator_flags.py — Signalements « situation de l'artiste » (côté relecture).

Lit le MÊME fichier curé que le site public — ``tools/data/creator-flags.json`` —
et expose une recherche par nom de créateur + un rendu HTML de badge ⚠️ pour
l'outil de relecture (/doutes, /ep). Règle et normalisation identiques à
``src/lib/catalog/creatorFlags.ts``, qui fait foi (table commune :
``tests/fixtures/creator-flags-cas.json``).

Ce sont des accusations contre des personnes : un fichier absent ou faux donne un
journal d'erreur et un bandeau, jamais « aucun signalement » en silence
(PR-SIGNALEMENTS, SIG-D4 ; « SD-Q1 B » d'Étienne, 1/1/2027).

N'invente RIEN : n'affiche que ce qui est déclaré et sourcé dans le fichier. Le
fichier est curé à la main (cf. ``tools/data/creator-flags.README.md``).
"""
from __future__ import annotations

import html
import json
import re
import unicodedata
from pathlib import Path

from common import TOOLS_DIR, log

_FLAGS_PATH: Path = TOOLS_DIR / "data" / "creator-flags.json"
_CLES = ("names", "situation", "source", "severity")
_SEVERITES = ("accusation", "condamnation")
_SOURCE = re.compile(r"https://[^\s/]\S*")
# Commandes, mise en forme invisible, séparateurs de ligne : ce qu'Étienne lirait ne serait pas ce qui sera publié.
_TROMPEURS = ("Cc", "Cf", "Zl", "Zp")

# Cache indexé sur la mtime : le fichier est curé à la main et change rarement,
# mais on veut que l'édition soit prise en compte sans redémarrer le serveur.
_cache: dict = {}


def _norm(s: str | None) -> str:
    """Minuscules, sans accents ni ponctuation (comme ``normalizeName`` en TS)."""
    s = re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", s or ""))
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _code(c: str) -> str:
    return f"U+{ord(c):04X}"


def _trompeur(valeur: object) -> str | None:
    """Le code du premier caractère trompeur d'un texte, sinon None."""
    if not isinstance(valeur, str):
        return None
    return next((_code(c) for c in valeur if unicodedata.category(c) in _TROMPEURS), None)


def _valider(data: object) -> tuple[dict[str, dict], list[str]]:
    """(index par nom normalisé, problèmes) ; au moindre problème, index vide."""
    if not (isinstance(data, dict) and list(data) == ["flags"]
            and isinstance(data["flags"], list) and data["flags"]):
        return {}, ['forme inattendue : `{ "flags": [...] }` avec au moins une entrée attendu']
    problemes: list[str] = []
    index: dict[str, dict] = {}
    rangs: dict[str, int] = {}
    for rang, flag in enumerate(data["flags"], 1):
        if not isinstance(flag, dict):
            problemes.append(f"entrée {rang} : n’est pas un objet")
            continue
        quoi = [f"clé inconnue « {''.join(_trompeur(c) or c for c in cle)} »" for cle in flag if cle not in _CLES]
        names = flag.get("names")
        if not isinstance(names, list) or not names:
            quoi.append("`names` vide ou absent")
        else:
            for j, name in enumerate(names, 1):
                if code := _trompeur(name):
                    quoi.append(f"nom {j} : caractère de commande ou invisible ({code})")
                    continue
                key = _norm(name) if isinstance(name, str) else ""
                if not key:
                    quoi.append(f"nom {j} vide une fois normalisé, ou pas un texte")
                elif rangs.get(key, rang) != rang:
                    quoi.append(f"nom {j} déjà déclaré par l’entrée {rangs[key]}")
                else:
                    rangs[key] = rang
                    index[key] = flag
        situation, source = flag.get("situation"), flag.get("source")
        if code := _trompeur(situation):
            quoi.append(f"`situation` : caractère de commande ou invisible ({code})")
        elif not isinstance(situation, str) or not situation.strip():
            quoi.append("`situation` vide ou absente")
        if code := _trompeur(source):
            quoi.append(f"`source` : caractère de commande ou invisible ({code})")
        elif not isinstance(source, str) or not _SOURCE.fullmatch(source):
            quoi.append("`source` absente ou non https")
        if flag.get("severity") not in _SEVERITES:
            quoi.append("`severity` doit valoir « accusation » ou « condamnation »")
        problemes += [f"entrée {rang} : {q}" for q in quoi]
    return ({}, problemes) if problemes else (index, [])


def lire_signalements(chemin: Path) -> tuple[dict[str, dict], list[str]]:
    """Lit et juge le fichier : absent ou illisible est un problème comme un autre."""
    try:
        data = json.loads(chemin.read_bytes().decode("utf-8"))
    except (OSError, ValueError) as exc:
        return {}, [f"fichier absent ou illisible ({type(exc).__name__})"]
    return _valider(data)


def _etat() -> tuple[dict[str, dict], list[str]]:
    """Le fichier lu, relu quand sa mtime change ; le refus est journalisé une fois."""
    try:
        mtime = _FLAGS_PATH.stat().st_mtime_ns
    except OSError:
        mtime = None  # absent : ``lire_signalements`` le dira
    if "lu" not in _cache or _cache["mtime"] != mtime:
        _cache["lu"] = lire_signalements(_FLAGS_PATH)
        _cache["mtime"] = mtime
        if _cache["lu"][1]:
            log.error("creator-flags.json refusé, aucun ⚠️ ne s'affiche : %s",
                      " ; ".join(_cache["lu"][1]))
    return _cache["lu"]


def flag_for(creator: str | None) -> dict | None:
    """Signalement pour un créateur, ou None si aucun."""
    if not creator:
        return None
    return _etat()[0].get(_norm(creator))


def flag_error_banner_html() -> str:
    """Bandeau que les écrans affichent quand le fichier est refusé ; "" s'il est juste."""
    problemes = _etat()[1]
    if not problemes:
        return ""
    lignes = "".join(f"<li>{html.escape(p)}</li>" for p in problemes)
    return (
        '<div class="cflag-erreur" role="alert"><p>⚠️ Signalements indisponibles : '
        'tools/data/creator-flags.json est refusé. Aucun créateur n’est signalé '
        f'sur cet écran.</p><ul>{lignes}</ul></div>'
    )


def flag_badge_html(creator: str | None) -> str:
    """Badge ⚠️ + bulle (situation + source) pour l'UI de relecture. Chaîne vide
    si le créateur n'est pas signalé. <details> : la source reste cliquable."""
    flag = flag_for(creator)
    if not flag:
        return ""
    sev = flag["severity"]
    label = ("Créateur condamné — voir la situation"
             if sev == "condamnation"
             else "Créateur mis en cause — voir la situation")
    return (
        f'<details class="cflag" data-severity="{sev}">'
        f'<summary title="{html.escape(label)}" '
        f'aria-label="{html.escape(label)}">⚠️</summary>'
        f'<div class="cflag-panel"><p class="cflag-sit">{html.escape(flag["situation"])}</p>'
        f'<a class="cflag-src" href="{html.escape(flag["source"])}" '
        f'target="_blank" rel="noopener noreferrer">Source ↗</a></div></details>'
    )
