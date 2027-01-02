"""
reprise_v1.py — le clone de la V1, lu sans jamais être écrit, pendant l'essai (plan PR-IMPORT, partie C, tranche C1a).

- PRIMP-D11 (24/11/2026) : `RECO_V1_CONTENU` désigne le dossier `src/content` du clone de la V1 (son dépôt Git est
  `.parent.parent`, comme `registre_chaine._depot`). Ses fiches et `pris-par-la-v1.json`, que la réconciliation écrit
  sous la sortie de la chaîne, donnent les identifiants qu'aucune émission de la V2 ne prend. Variable absente : la
  chaîne de la V2 fait comme avant l'essai, et le dit une fois par processus, soit une fois par tour de la chaîne.
  Illisible : `RuntimeError`, l'émission s'arrête avant toute écriture (F4).
- IMP-V7 : un fichier de fiche du clone dont le nom n'est pas un identifiant (`FORMATS.oeuvre`) est ignoré et compté.
- PRIMP-D12 (Q1 A, 24/11/2026) : le choix `v1:<id>` posé à la relecture fait naître la fiche de la V2 sous
  l'identifiant de la V1 ; `juger_choix` en est le contrôle de la finalisation (EM-5, EM-6 du plan § 4.2), et
  `juger_a_la_relecture` celui de `poser_choix` (tranche C1b-1, 25/11/2026), le même, pour qu'un choix accepté à la
  relecture ne soit pas refusé à la finalisation sans que rien ait changé.
- PRIMP-D12, tranche C1b-2 (25/11/2026) : `proposer` donne à la relecture, comme candidates de plus, les fiches du
  clone de la clé de la carte que le registre de la V2 ne connaît pas (`index_du_clone`, relu par
  `rattachement_etat.clone_courant` seulement quand le clone change).
- PR-MENAGE-IMPORT, C-1 et C-3 (25/11/2026) : « hors format » se dit une fois par dossier et par nombre, la relecture
  refaisant une finalisation à blanc à chaque requête. MENAGE-D2 : une source dont le clone lisible n'a ni
  `items/<source>` ni `sources/<source>.json` (une source que la V2 ajoute) donne un ensemble vide, dit une fois ; si la
  V1 connaît la source, ou si `items` manque, le clone est incomplet ou mal désigné, et l'arrêt reste.
"""

from __future__ import annotations

import json
import logging
import os
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import common
from domain.journal_identifiants import _OEUVRE
from domain.registre_oeuvres import VIVANT, Cle, Registre, cles_de_fiche

VARIABLE = "RECO_V1_CONTENU"
PREFIXE = "v1:"
_REMEDE = "corriger, puis relancer la finalisation ; rien n'est émis"

log = logging.getLogger(__name__)
#: raccourci : « une fois par tour » vaut une fois par processus ; un processus long (la relecture) ne le dit qu'une fois.
_absence_dite = False
#: raccourci : les avertissements déjà dits (C-1, C-3) vivent autant que le processus ; remis à vide par les tests.
_dits: set[str] = set()


def _dire_une_fois(texte: str) -> None:
    if texte not in _dits:
        _dits.add(texte)
        log.warning("%s", texte)


def chemin_pris() -> Path:
    """`pris-par-la-v1.json`, sous la sortie de la chaîne (résolu à l'appel : les tests redirigent `OUTPUT_DIR`)."""
    return common.OUTPUT_DIR / "reconciliation" / "pris-par-la-v1.json"


def fiches_du_clone(source: str, environ: Mapping[str, str] | None = None, remede: str = _REMEDE) -> frozenset[str] | None:
    """Les identifiants des fiches de `source` dans le clone de la V1 ; `None` sans la variable."""
    global _absence_dite  # noqa: PLW0603 — dit une fois par processus, remis à faux en test
    valeur = (os.environ if environ is None else environ).get(VARIABLE)
    if not valeur:
        if not _absence_dite:
            log.warning("%s absente : les émissions de la V2 n'évitent pas les fiches du clone de la V1", VARIABLE)
            _absence_dite = True
        return None
    dossier = Path(valeur) / "items" / source
    try:
        noms = [p.name[:-5] for p in dossier.iterdir() if p.name.endswith(".json")]
    except OSError as exc:
        # C-3, MENAGE-D2 : une source que la V1 n'a jamais eue ; `items` absent, c'est une variable mal posée (C2a).
        jamais_eue = (isinstance(exc, FileNotFoundError) and dossier.parent.is_dir()
                      and (Path(valeur) / "sources").is_dir()  # T1-F2 : un clone partiel sans `sources/` arrête
                      and not (Path(valeur) / "sources" / f"{source}.json").exists())
        if not jamais_eue:
            raise RuntimeError(f"le clone de la V1 ({VARIABLE}) est illisible : {exc} ; {remede}") from exc
        _dire_une_fois(f"la V1 n'a aucune fiche de {source}")
        return frozenset()
    ids = frozenset(n for n in noms if _OEUVRE.fullmatch(n))  # F2 : `FORMATS.oeuvre`, comme le journal le juge
    if len(ids) < len(noms):  # C-1 : chaque finalisation à blanc de la relecture le redirait
        _dire_une_fois(f"clone de la V1 : {len(noms) - len(ids)} fichier(s) hors format ignoré(s) dans {dossier}")
    return ids


def pris_par_la_v1(source: str) -> frozenset[str]:
    """Les identifiants que la réconciliation a vus pris par la V1 sans fiche (vide tant qu'elle n'a pas tourné)."""
    chemin = chemin_pris()
    if not chemin.exists():
        return frozenset()
    try:
        doc: Any = json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"{chemin.name} est illisible : {exc} ; {_REMEDE}") from exc
    ids = doc.get("ids") if isinstance(doc, dict) and doc.get("v") == 1 and doc.get("source") == source else None
    if not isinstance(ids, list) or not all(isinstance(i, str) and _OEUVRE.fullmatch(i) for i in ids):
        raise RuntimeError(f"{chemin.name} n'a pas la forme {{v: 1, source: {source}, ids: [...]}} ; {_REMEDE}")
    return frozenset(ids)


def _fiche_du_clone(dossier: Path, identifiant: str) -> dict[str, Any] | None:
    """IMP-V7, N-5 : la fiche du clone ; `None` si elle est illisible, n'est pas un objet, ou si son titre ou son créateur
    n'est pas du texte (la règle de l'index, F2)."""
    try:
        doc = json.loads((dossier / f"{identifiant}.json").read_bytes())
    except (OSError, ValueError):  # ValueError : JSON ou UTF-8 invalides
        return None
    if not isinstance(doc, dict) or not isinstance(doc.get("title"), str) or not isinstance(doc.get("creator"), str | None):
        return None
    return doc


def index_du_clone(source: str) -> dict[Cle, list[tuple[str, str, str | None]]]:
    """C1b-2 (PRIMP-D12, 25/11/2026) : les fiches du clone de la V1 par clé (`cles_de_fiche`, F2), pour la relecture ;
    vide sans la variable, `RuntimeError` s'il est illisible. IMP-V7 : une fiche illisible, qui n'est pas un objet, ou
    dont le titre ou le créateur n'est pas du texte, est ignorée et comptée."""
    ids = fiches_du_clone(source, remede="corriger, puis relancer la relecture") or frozenset()  # C-1
    dossier, hors = Path(os.environ.get(VARIABLE, "")) / "items" / source, 0
    index: dict[Cle, list[tuple[str, str, str | None]]] = {}
    for i in sorted(ids):
        doc = _fiche_du_clone(dossier, i)
        if doc is None:
            hors += 1
            continue
        for c in cles_de_fiche(doc):
            index.setdefault(c, []).append((i, doc["title"], doc.get("creator")))
    if hors:
        log.warning("clone de la V1 : %d fiche(s) hors format ignorée(s) dans %s", hors, dossier)
    return index


def cle_prise_par(registre: Registre, identifiant: str, cles: list[Cle]) -> str | None:
    """M-1 (PRIMP-D27) : l'identifiant vivant du registre dont une de `cles` est la clé, hors `identifiant` ; la règle
    d'`emettre` (F2), que la finalisation joue (`cles_prises`). Les appelants passent la clé de la carte (N-1), la seule
    que la finalisation émettra. Import local : `registre_fichier` importe ce module."""
    from domain import registre_fichier

    try:
        registre_fichier._exiger_cles_libres(registre, identifiant, cles)
    except registre_fichier.Arret as exc:
        return exc.cle_prise[1] if exc.cle_prise else None
    return None


def proposer(cle_carte: Cle, index: Mapping[Cle, list[tuple[str, str, str | None]]],
             registre: Registre) -> list[tuple[str, str, str | None]]:
    """PRIMP-D12 : les fiches du clone de la clé de la carte que le registre de la V2 ne connaît pas (elles peuvent être
    dans `pris-par-la-v1.json`), en `v1:<id>`, la valeur du choix ; seule la finalisation les écrira. M-1 : sauf une
    dont la clé de la carte est celle d'une fiche vivante de la V2 (la finalisation la refuserait : confirmation R-A5).
    N-1 : seule cette clé compte, la finalisation n'émet que celle de la fiche neuve, bâtie sur la carte."""
    return [(PREFIXE + i, titre, createur) for i, titre, createur in index.get(cle_carte, [])
            if i not in registre.ids and cle_prise_par(registre, i, [cle_carte]) is None]


def juger_choix(identifiant: str, clone: frozenset[str] | None, courant: tuple[Registre, Mapping[str, Any]] | None,
                cle_carte: Cle, source: str) -> bool:
    """Le choix `v1:<identifiant>` à la finalisation : `False`, la fiche naît sous cet identifiant (EM-5) ; `True`,
    une finalisation coupée l'a déjà écrite (vivante, sa fiche là, de la clé de la carte), rattachée comme une fiche
    existante (EM-6, F-9 : avant de regarder le clone, que la V1 a pu changer depuis) ; `ValueError` sinon (EM-6), avant
    toute écriture, et le choix est à refaire à la relecture. F-5 : la fiche du clone porte une clé de la carte ; M-1, N-1 :
    cette clé de la carte n'est pas celle d'une autre fiche vivante de la V2 (remède : choisir celle-là) ; les alias du
    clone ne comptent pas, la finalisation n'émet que la clé de la carte."""
    if courant is None:
        raise ValueError("un choix de la V1 exige le registre des identifiants")
    nom = f"la fiche de la V1 choisie à la relecture, {identifiant},"
    registre, types_vivants = courant
    entree = registre.ids.get(identifiant)
    if entree and entree.etat == VIVANT and identifiant in types_vivants and cle_carte in entree.cles:
        return True
    if clone is None or identifiant not in clone:
        raise ValueError(f"{nom} n'est pas (ou plus) une fiche du clone de la V1 : refaire le choix à la relecture")
    if entree is not None:
        raise ValueError(f"{nom} est déjà au registre de la V2 ({entree.etat}) : refaire le choix à la relecture")
    if (doc := _fiche_du_clone(Path(os.environ.get(VARIABLE, "")) / "items" / source, identifiant)) is None:  # N-5
        raise ValueError(f"la fiche {PREFIXE}{identifiant} du clone de la V1 est illisible ou hors forme : la corriger dans la V1, "
                         "ou choisir une autre fiche ; refaire le choix à la relecture")
    if cle_carte not in cles_de_fiche(doc):
        raise ValueError(f"{nom} n'a aucune clé commune avec la carte : choisir une fiche de la V1 qui porte sa clé ; "
                         "refaire le choix à la relecture")
    if (autre := cle_prise_par(registre, identifiant, [cle_carte])) is not None:  # N-1 : la clé de la carte, pas les alias du clone
        raise ValueError(f"{nom} porte une clé qui est déjà celle de {autre}, vivante au registre de la V2 : choisir {autre}, "
                         "qui porte déjà cette clé ; refaire le choix à la relecture")
    return False


def juger_a_la_relecture(source: str, choix: str, etat: Callable[[], tuple[Registre, Mapping[str, Any]]],
                         cle_carte: Cle) -> None:
    """C1b-1 : `poser_choix` juge `v1:<id>` comme la finalisation le jugera (`juger_choix`, F2), sans rien écrire ;
    un refus, clone ou registre illisibles compris, est une `ValueError` nommée, que la relecture affiche."""
    try:
        clone, courant = fiches_du_clone(source, remede="corriger, puis refaire le choix"), etat()
    except RuntimeError as exc:
        raise ValueError(str(exc)) from exc
    juger_choix(choix[len(PREFIXE):], clone, courant, cle_carte, source)
