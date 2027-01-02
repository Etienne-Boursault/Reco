"""
rattachement_etat.py — l'état du registre vu par la relecture du rattachement
(PR-MC-outils-2, 2b), et le mémo d'une requête.

Le registre courant (le registre fichier, lu par `registre_chaine.lire_en_memoire`
depuis B2a, 24/11/2026 ; sans lui, `registre_oeuvres.registre_courant`) ne se
recalcule que quand le commit, les fiches, le registre fichier ou le journal
changent, l'historique (`deriver`, plus d'une seconde) que quand le commit change ; et, le temps d'une requête de la
relecture (`une_requete`), ce qui ne dépend pas de la carte ne se calcule
qu'une fois. Séparé de `rattachement_relecture` pour rester sous 500 lignes.
"""

from __future__ import annotations

import contextlib
import contextvars
import copy
import hashlib
import os
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import common
import registre_chaine
import reprise_v1
import telemetry.context
from depot_oeuvres import RECENT_NS, signature_fichier
from domain import journal_identifiants, registre_fichier, registre_oeuvres
from domain.registre_oeuvres import registre_courant
from repository.item_repo import ItemRepoJson

_ETAT: dict[str, tuple[tuple[Any, ...], Any]] = {}
#: L'historique du registre (`deriver`, plus d'une seconde), par dépôt et commit seulement.
_DERIVE: dict[tuple[Path, str], tuple[str, Any]] = {}
#: C1b-2 : les fiches du clone de la V1 par clé, avec la signature du clone (`_clone`) qui les a lues.
_CLONE: dict[str, tuple[tuple[Any, ...], Any]] = {}
#: Une variable de contexte : chaque fil du serveur de relecture a sa requête.
_REQUETE: contextvars.ContextVar[dict[Any, Any] | None] = contextvars.ContextVar("rattachement_requete", default=None)


@contextlib.contextmanager
def une_requete() -> Iterator[None]:
    """Le temps d'une requête, ce qui ne dépend pas de la carte (registre, mentions,
    cartes, finalisation à blanc de chaque épisode) ne se calcule qu'une fois."""
    jeton = _REQUETE.set({})
    try:
        yield
    finally:
        _REQUETE.reset(jeton)


def memo_requete(cle_memo: Any, calcul: Callable[[], Any]) -> Any:
    """Le calcul, une fois par requête ; un échec aussi : il ne se recalcule pas pour
    chaque carte de la page."""
    memo = _REQUETE.get()
    if memo is None:
        return calcul()
    if cle_memo not in memo:
        try:
            memo[cle_memo] = calcul()
        except Exception as exc:  # noqa: BLE001 — gardé tel quel, relevé à chaque appel
            memo[cle_memo] = _Echec(exc)
    if isinstance(memo[cle_memo], _Echec):
        raise memo[cle_memo].exc
    return memo[cle_memo]


class _Echec:
    def __init__(self, exc: Exception) -> None:
        self.exc = exc


def _tete(racine: Path) -> str:
    """Le commit courant, lu dans `.git` sans lancer git, comme la télémétrie
    (`telemetry.context.lire_tete`), ou dans le dossier d'un worktree ; git en
    dernier recours (rien de lisible). Sans `.git` du tout, une chaîne vide : la V2 garde son
    corpus hors de Git et rattache par le registre fichier (S6-E11, 27/11/2026, où git refusait
    chaque carte) ; sans registre fichier, `registre_fichier.lire` refuse un corpus que Git ne
    suit pas, et le refus reste nommé (« amorcer d'abord »)."""
    if not (racine / ".git").exists():
        return ""
    return _tete_lue(racine) or registre_oeuvres._git(racine, "rev-parse", "HEAD").decode().strip()


def _tete_lue(racine: Path) -> str | None:
    """Le commit lu sans git, dépôt ou worktree (`.git` fichier) ; None si rien n'est lisible (F-8 : `_clone` aussi)."""
    git = racine / ".git"
    return telemetry.context.lire_tete(git) or _tete_worktree(git)


def _tete_worktree(git: Path) -> str | None:
    """B8 (ménage M1 de PR-MC-outils-2, 15/11) : dans un worktree, `.git` est un fichier
    `gitdir: <dossier>` ; HEAD se lit dans ce dossier, une branche dans le dossier commun
    (`commondir`, relatif au dossier du worktree), puis dans son `packed-refs`. None
    sinon : git, lancé à chaque requête avant B8, ne sert plus qu'en dernier recours."""
    try:
        lien = git.read_text(encoding="utf-8").strip()
        if not lien.startswith("gitdir: "):
            return None
        dossier = git.parent / lien.removeprefix("gitdir: ")
        tete = (dossier / "HEAD").read_text(encoding="utf-8").strip()
        if not tete.startswith("ref: "):
            return tete or None
        commun, ref = dossier / (dossier / "commondir").read_text(encoding="utf-8").strip(), tete[5:]
        if (commun / ref).exists():
            return (commun / ref).read_text(encoding="utf-8").strip() or None
        for ligne in (commun / "packed-refs").read_text(encoding="utf-8").splitlines():
            if ligne.endswith(" " + ref):
                return ligne.split(" ", 1)[0]
    except (OSError, UnicodeDecodeError):  # un fichier hors UTF-8 se lit par git (revue de M1, 15/11)
        return None
    return None


def _entree(e: os.DirEntry[str]) -> tuple[Any, ...] | None:
    """Le nom et la signature d'une fiche ; None si elle ne se lit plus depuis le parcours."""
    try:
        return (e.name, *signature_fichier(e))
    except OSError:  # disparue, ou verrouillée par un remplacement en cours (Windows)
        return None


def _signature(source_id: str) -> tuple[Any, ...]:
    """Ce dont dépend le registre : le commit courant et les fiches du disque. Un
    fichier modifié depuis moins de deux secondes la rend unique : sa date ne
    prouve pas qu'il n'a pas changé (même règle que `depot_oeuvres`)."""
    dossier = common.CONTENT_DIR / "items" / source_id
    fiches: list[tuple[str, int, int, int]] = []
    if dossier.is_dir():
        with os.scandir(dossier) as parcours:  # fermé tout de suite : Windows garde le dossier ouvert sinon
            fiches = sorted(f for e in parcours if e.name.endswith(".json") and (f := _entree(e)) is not None)
    # B2a : le registre fichier et le journal comptent comme les redirections (LE-5).
    annexes = (common.CONTENT_DIR / "redirections-oeuvres.json", common.CONTENT_DIR / registre_fichier.NOM,
               journal_identifiants.chemin_par_defaut(), reprise_v1.chemin_pris())
    dates = tuple(_date(p) for p in annexes)
    chemins = [(dossier / n, m) for n, m, *_ in fiches] + [(p, d) for p, d in zip(annexes, dates, strict=True) if d is not None]
    maintenant = time.time_ns()
    # Le contenu des seuls fichiers récents : une requête qui suit une écriture
    # ne recalcule pas tout l'état tant que rien n'a changé depuis.
    recents = tuple(e for p, m in chemins if maintenant - m < RECENT_NS and (e := _empreinte(p)) is not None)
    return (_tete(common.CONTENT_DIR.parent.parent), tuple(fiches), dates, recents, _clone(source_id))


def _clone(source_id: str) -> tuple[Any, ...]:
    """C1b-1 (PRIMP-D12, 25/11/2026) : le clone de la V1, dont la relecture tire ses candidates, compte aussi.
    raccourci : son commit et la date de son dossier de fiches, pas chaque fiche : le clone ne change que par Git
    (lecture seule, PRIMP-D11) ; à revoir si une fiche du clone se modifie un jour en place."""
    valeur = os.environ.get(reprise_v1.VARIABLE)
    if not valeur:
        return ()
    contenu = Path(valeur)
    return (valeur, _tete_lue(contenu.parent.parent), _date(contenu / "items" / source_id))


def clone_courant(source_id: str) -> Any:
    """C1b-2 : les fiches du clone de la V1 par clé (`reprise_v1.index_du_clone`), relues seulement quand `_clone`
    change, une fois par requête ; un clone illisible lève `RuntimeError` à chaque requête, rien n'est gardé."""
    def lire() -> Any:
        signature, deja = _clone(source_id), _CLONE.get(source_id)
        if deja is None or deja[0] != signature:
            _CLONE[source_id] = deja = (signature, reprise_v1.index_du_clone(source_id))
        return deja[1]
    return memo_requete(("clone", source_id), lire)


def _date(p: Path) -> int | None:
    try:
        return p.stat().st_mtime_ns
    except FileNotFoundError:
        return None


def _empreinte(p: Path) -> tuple[str, str] | None:
    """Le contenu d'un fichier récent ; None s'il ne se lit plus depuis le parcours."""
    try:
        return (p.name, hashlib.sha256(p.read_bytes()).hexdigest())
    except OSError:  # disparu, ou verrouillé par un remplacement en cours (Windows)
        return None


def etat_registre(source_id: str) -> tuple[Any, dict[str, tuple[Any, ...]], dict[str, list[str]], dict[str, Any], int]:
    """Le registre courant, les types de chaque fiche vivante, les fiches par titre
    replié, l'index des fiches, et le nombre de fichiers de fiche que l'index n'a
    pas pu lire (comptés par la même lecture) ; recalculés
    seulement quand le commit ou les fiches changent, l'historique seulement quand
    le commit change."""
    # Un échec aussi se garde pour la requête (`memo_requete`) : il ne se recalcule pas pour chaque carte.
    return memo_requete(("etat", source_id), lambda: _etat_courant(source_id))  # type: ignore[no-any-return]


def _etat_courant(source_id: str) -> tuple[Any, ...]:
    signature = memo_requete(("signature", source_id), lambda: _signature(source_id))
    deja = _ETAT.get(source_id)
    if deja is None or deja[0] != signature:
        existant, alias, illisibles = ItemRepoJson(common.CONTENT_DIR / "items", source_id).index_et_alias()
        racine = common.CONTENT_DIR.parent.parent
        registre, types = registre_chaine.lire_en_memoire(source_id, sans_verrou=True), {i: t for i, (_c, t) in existant.items()}
        if registre is None:  # RF-1 : l'historique Git, à l'identique
            derive = _DERIVE.get((racine, source_id))
            if derive is None or derive[0] != signature[0]:
                _DERIVE[(racine, source_id)] = derive = (signature[0], registre_oeuvres.deriver(racine, source_id))
            registre, types = registre_courant(existant, depot=racine, source=source_id, derive=copy.deepcopy(derive[1]),
                                               alias=alias)
        par_titre: dict[str, list[str]] = {}
        for item_id, (canonical, _types) in existant.items():
            par_titre.setdefault(canonical.split("\x00", 1)[0], []).append(item_id)
        _ETAT[source_id] = deja = (signature, (registre, dict(types), par_titre, existant, illisibles))
    return deja[1]


__all__ = ["clone_courant", "etat_registre", "memo_requete", "une_requete"]
