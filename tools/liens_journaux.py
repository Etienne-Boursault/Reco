"""
liens_journaux.py — les journaux des liens : retraits (R-L2) et adresses à vérifier (R-L5).

CE QUE LE MODULE PORTE (plan 2c-2, § 5 ; `04` § 4 ; O2-5 A, 11/11)
-------------------------------------------------------------------
Deux journaux en lignes JSON, sous `tools/output/liens/` :
- `retraits.jsonl` : chaque recherche qu'un lien direct fait sortir (R-L2) ;
- `adresses.jsonl` : chaque adresse réécrite en forme fixe, marquée
  `non-verifie` jusqu'à sa vérification dans un navigateur (R-L5), puis ses
  vérifications (`ok`, `mort`, `douteux`). Jusqu'à PR-IMPORT, l'état d'une
  adresse est son dernier événement.
`chercher-liens` les écrit avec `RECO_LIENS_REGLES` (2c-2b) ; la réunion le
fera en 2c-3.

POURQUOI LÀ
-----------
`tools/output/` est hors de Git et de `src/content` : sous `src/content`, ces
fichiers seraient suivis hors de l'épisode et la publication par Git les
refuserait (PUB27 A). La copie de la nuit les emporte (`04` § 2.2).

L'ÉCRITURE (§ 5 du plan)
------------------------
Ajout seul, en un tampon et un appel d'écriture (répété jusqu'au dernier
octet), suivi d'un `fsync` du fichier, et sous POSIX du dossier à la création
du fichier (et d'`output/` à la création de `liens/`). Une dernière ligne sans
saut de ligne, laissée par une panne, est lue comme les autres : complète et
valide, elle compte, y compris pour le dédoublonnage (sans quoi elle finirait
en double, revue 1 de 2c-2a) ; tronquée, elle est sautée. Dans les deux cas, le
tampon suivant commence par le saut qui la ferme. Toutes les lignes sont validées avant
d'écrire : une seule fausse, et rien n'est écrit. Le schéma est fermé : des
textes non vides, sauf `label` (que `lire_lien` admet vide), et un `le` qui
est un instant réel, pas seulement sa forme (A3, ménage de 2c-2a, 15/11). La plage écrite n'est notée
dans `_TRACE`, que les tests contrôlent, qu'une fois l'écriture complète.

LE DÉDOUBLONNAGE
----------------
- Retraits : une ligne par (`carte` ou `oeuvre`, `cle`, `region`, jour UTC) ;
  une reprise le lendemain double la ligne, ce que dit `04` § 4.
- Adresses (D11) : seul `non-verifie` se dédoublonne, si le dernier événement
  de l'adresse est déjà `non-verifie` ; `ok`, `mort` et `douteux` s'ajoutent
  toujours, pour que `verifieLe` soit la date de la dernière vérification.

L'ÉTAT LU UNE FOIS PAR ÉPISODE (2c-2b, remarque 15 de la relecture ciblée, 13/11)
--------------------------------------------------------------------------------
`etat_des_journaux()` lit les deux journaux une fois ; `ajouter_*(..., etat=)`
s'en sert sans relire le fichier, et ne le met à jour qu'après une écriture
réussie, en complétant ses ensembles sans les recopier (E3, ménage de 2c-2b,
15/11). `chercher-liens` le lit une fois par épisode, avant ses cartes : la
fenêtre de D2, entre la seconde lecture d'une carte et l'écriture de son
brouillon, ne contient plus de lecture des journaux. Sans `etat`, chaque appel
relit le journal, comme en 2c-2a.
"""
from __future__ import annotations

import json
import os
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import common
from common import log

RETRAITS = "retraits.jsonl"
ADRESSES = "adresses.jsonl"
#: Le dossier des journaux ; `None` : `common.OUTPUT_DIR / "liens"`, résolu à l'appel.
DOSSIER: Path | None = None
#: Remplaçable dans les tests, qui font passer les deux branches sous Windows.
_POSIX = os.name != "nt"
#: Les plages `(chemin, début, fin)` écrites par ce processus, contrôlées par les tests (`04` § 4).
_TRACE: list[tuple[Path, int, int]] = []

ETAPES = ("chercher-liens", "reunion")
ETATS = ("non-verifie", "ok", "mort", "douteux")
_LISTES = {"etape": ETAPES, "regle": ("R-L2",), "etat": ETATS}
_LE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z", re.ASCII)
#: Schéma fermé de chaque journal : clés requises, et facultatives (`04` § 4).
_SCHEMAS: dict[str, tuple[frozenset[str], frozenset[str]]] = {
    RETRAITS: (frozenset({"le", "etape", "regle", "sourceId", "plateforme", "url", "cle", "label", "direct"}),
               frozenset({"region"})),
    ADRESSES: (frozenset({"le", "etape", "sourceId", "cle", "url", "etat"}), frozenset({"region", "avant"})),
}
_PORTEURS = frozenset({"carte", "oeuvre"})


def dossier() -> Path:
    return DOSSIER if DOSSIER is not None else common.OUTPUT_DIR / "liens"


def valider(journal: str, ligne: object) -> None:
    """Lève `ValueError` si `ligne` n'est pas une ligne de `journal` selon son schéma fermé."""
    if journal not in _SCHEMAS:
        raise ValueError(f"journal inconnu : {journal}")
    if not isinstance(ligne, dict):
        raise ValueError(f"{journal} : la ligne n'est pas un objet")
    requises, facultatives = _SCHEMAS[journal]
    cles = set(ligne)
    if cles - requises - facultatives - _PORTEURS or requises - cles:
        raise ValueError(f"{journal} : clés {sorted(cles)} hors du schéma")
    if len(cles & _PORTEURS) != 1:
        raise ValueError(f"{journal} : une et une seule de « carte » et « oeuvre »")
    for cle, valeur in ligne.items():
        if not isinstance(valeur, str):
            raise ValueError(f"{journal} : « {cle} » n'est pas du texte")
        if valeur == "" and cle != "label":  # A3 : seul le libellé peut être vide, comme dans `lire_lien`
            raise ValueError(f"{journal} : « {cle} » est vide")
        if cle in _LISTES and valeur not in _LISTES[cle]:
            raise ValueError(f"{journal} : « {cle} » vaut {valeur!r}, hors de sa liste")
    if "avant" in ligne and ligne["etat"] != "non-verifie":
        raise ValueError(f"{journal} : « avant » ne va qu'avec non-verifie")
    if not est_instant(ligne["le"]):
        raise ValueError(f"{journal} : « le » n'est pas un instant UTC à la milliseconde")


def est_instant(valeur: object) -> bool:
    """A3 : la forme d'un instant UTC à la milliseconde, puis un instant qui existe (ni mois 13 ni 25 h) ;
    aussi `verifieLe` des liens de la fiche (E7, `liens_oeuvre.controler_liens_de_fiche`)."""
    if not isinstance(valeur, str) or not _LE.fullmatch(valeur):
        return False
    try:
        datetime.strptime(valeur, "%Y-%m-%dT%H:%M:%S.%fZ")
    except ValueError:
        return False
    return True


def lire(journal: str) -> tuple[list[dict[str, Any]], int]:
    """Les lignes valides de `journal`, et le nombre des autres, sautées avec un avertissement."""
    if journal not in _SCHEMAS:
        raise ValueError(f"journal inconnu : {journal}")
    chemin = dossier() / journal
    if not chemin.exists():
        return [], 0
    morceaux = chemin.read_bytes().split(b"\n")
    lues, autres = [], 0
    for n, brute in enumerate(morceaux, start=1):
        if n == len(morceaux) and brute == b"":
            break  # le fichier finit par un saut de ligne
        try:  # une dernière ligne sans saut, complète et valide, compte (revue 1 de 2c-2a)
            ligne = json.loads(brute.decode("utf-8"))
            valider(journal, ligne)
        except ValueError as exc:  # UnicodeDecodeError et JSONDecodeError en sont
            autres += 1
            tronquee = " (dernière ligne, sans saut : tronquée)" if n == len(morceaux) else ""
            log.warning("journal des liens %s, ligne %d sautée%s : %s", journal, n, tronquee, exc)
            continue
        lues.append(ligne)
    return lues, autres


def _porteur(ligne: Mapping[str, Any]) -> tuple[str, str]:
    return ("carte", ligne["carte"]) if "carte" in ligne else ("oeuvre", ligne["oeuvre"])


def _cle_retrait(ligne: Mapping[str, Any]) -> tuple[Any, ...]:
    return (*_porteur(ligne), ligne["cle"], ligne.get("region"), ligne["le"][:10])


def _cle_adresse(ligne: Mapping[str, Any]) -> tuple[Any, ...]:
    return (*_porteur(ligne), ligne["cle"], ligne.get("region"))


def _horodatage(maintenant: datetime | None) -> str:
    instant = (maintenant or datetime.now(UTC)).astimezone(UTC)
    return instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _preparer(journal: str, lignes: Iterable[Mapping[str, Any]], maintenant: datetime | None) -> list[dict[str, Any]]:
    le = _horodatage(maintenant)
    prets = [{**ligne, "le": le} for ligne in lignes]
    for ligne in prets:
        valider(journal, ligne)
    return prets


@dataclass
class EtatJournaux:
    """Les clés de retrait déjà notées, et le dernier `etat` de chaque adresse (remarque 15)."""

    retraits: set[tuple[Any, ...]] = field(default_factory=set)
    adresses: dict[tuple[Any, ...], str] = field(default_factory=dict)


def etat_des_journaux() -> EtatJournaux:
    """Lit une fois les deux journaux, pour les ajouts d'un épisode entier."""
    return EtatJournaux({_cle_retrait(l) for l in lire(RETRAITS)[0]},
                        {_cle_adresse(l): l["etat"] for l in lire(ADRESSES)[0]})


def ajouter_retraits(lignes: Iterable[Mapping[str, Any]], *, maintenant: datetime | None = None,
                     etat: EtatJournaux | None = None) -> int:
    """Ajoute les retraits (R-L2) absents du jour ; rend le nombre de lignes écrites. `le` est posé ici."""
    prets = _preparer(RETRAITS, lignes, maintenant)
    if etat is not None:
        vues = etat.retraits  # E3 : comparé sans être recopié, complété après l'écriture seulement
    else:
        vues = {_cle_retrait(l) for l in lire(RETRAITS)[0]} if prets else set()
    nouvelles: set[tuple[Any, ...]] = set()
    gardees = []
    for ligne in prets:
        cle = _cle_retrait(ligne)
        if cle not in vues and cle not in nouvelles:
            nouvelles.add(cle)
            gardees.append(ligne)
    n = _ecrire(RETRAITS, gardees)
    if etat is not None:
        etat.retraits |= nouvelles
    return n


def ajouter_adresses(lignes: Iterable[Mapping[str, Any]], *, maintenant: datetime | None = None,
                     etat: EtatJournaux | None = None) -> int:
    """Ajoute les événements d'adresse (R-L5, D11) ; rend le nombre de lignes écrites. `le` est posé ici."""
    prets = _preparer(ADRESSES, lignes, maintenant)
    if etat is not None:
        derniers = etat.adresses  # E3 : comparé sans être recopié, complété après l'écriture seulement
    else:
        derniers = {_cle_adresse(l): l["etat"] for l in lire(ADRESSES)[0]} if prets else {}
    maj: dict[tuple[Any, ...], str] = {}
    gardees = []
    for ligne in prets:
        cle = _cle_adresse(ligne)
        if ligne["etat"] == "non-verifie" and maj.get(cle, derniers.get(cle)) == "non-verifie":
            continue
        maj[cle] = ligne["etat"]
        gardees.append(ligne)
    n = _ecrire(ADRESSES, gardees)
    if etat is not None:
        etat.adresses.update(maj)
    return n


def _fsync_dossier(chemin: Path) -> None:
    fd = os.open(chemin, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _finit_par_saut(chemin: Path) -> bool:
    with open(chemin, "rb") as f:
        f.seek(0, os.SEEK_END)
        if f.tell() == 0:
            return True
        f.seek(-1, os.SEEK_END)
        return f.read(1) == b"\n"


def _ecrire(journal: str, lignes: list[dict[str, Any]]) -> int:
    if not lignes:
        return 0
    d = dossier()
    cree_dossier = not d.exists()
    d.mkdir(parents=True, exist_ok=True)
    chemin = d / journal
    existait = chemin.exists()
    reparation = b"" if not existait or _finit_par_saut(chemin) else b"\n"
    texte = "".join(json.dumps(l, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n" for l in lignes)
    tampon = reparation + texte.encode("utf-8")
    fd = os.open(chemin, os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_BINARY", 0), 0o644)
    try:
        debut = os.fstat(fd).st_size + len(reparation)
        vue = memoryview(tampon)
        while vue:
            n = os.write(fd, vue)
            if n <= 0:
                raise OSError(f"journal des liens {journal} : écriture de 0 octet")
            vue = vue[n:]
        os.fsync(fd)
    finally:
        os.close(fd)
    if _POSIX:
        if not existait:
            _fsync_dossier(d)
        if cree_dossier:
            _fsync_dossier(d.parent)
    _TRACE.append((chemin, debut, debut - len(reparation) + len(tampon)))
    return len(lignes)
