"""Plusieurs ISBN par livre : l'ensemble d'une copie, l'accord entre deux copies, la forme et la suite.

Décision « ISBN-MULTI A » du 14/12/2026 (PR 4b des liens) : une carte de livre retient tous les ISBN des
éditions imprimées vues valides, `externalIds.isbn` (le premier, celui du lien libraire) et
`externalIds.isbns` (un texte d'ISBN-13 séparés par une espace). Une règle, une fonction (F2) : ce module en
est l'unique version Python ; `src/lib/catalog/accordIsbn.ts` en est la version TS, et les deux jouent la
même table de cas, `tests/fixtures/isbn/accord.json`.

Accord d'une carte avec sa fiche (plan `pr-liens-isbn` § 3) : « aucun » écart si l'un des côtés est vide
(sauf C2) ou si les ensembles ont un ISBN commun, « C2 » si la carte en a et que la fiche n'en a pas, « C3 »
si les deux en ont sans aucun commun. Les autres clés d'`externalIds` gardent l'égalité stricte.

La référence (« ISBN-MULTI A », revue, tour 1, R2) : plusieurs cartes d'une même œuvre se jugent contre une même
référence, l'ensemble de la fiche, ou à défaut celui de la première carte qui a des ISBN (`cartes_en_ecart`).
Sans elle, deux cartes de deux éditions d'un livre, face à une fiche vide, seraient chacune un C2 puis, par leurs
têtes différentes, un C3 que personne ne peut lever.

Module pur, sans entrée-sortie : le domaine (`domain.services.compatibility`) l'importe.
"""
from __future__ import annotations

from collections.abc import Iterable

AUCUN = "aucun"
C2 = "C2"
C3 = "C3"


def ensemble_isbn(isbn: str | None, isbns: str | None) -> list[str]:
    """Les ISBN d'une copie : `isbn` d'abord, puis les mots de `isbns`, sans doublon, dans cet ordre."""
    tete = (isbn or "").strip()
    mots = [*([tete] if tete else []), *(isbns or "").split()]
    return list(dict.fromkeys(mots))


def accord_isbn(carte: Iterable[str], fiche: Iterable[str]) -> str:
    """`AUCUN`, `C2` ou `C3` : l'accord de l'ensemble d'ISBN d'une carte avec celui de sa fiche."""
    c, f = set(carte), set(fiche)
    if not c:
        return AUCUN  # une carte sans ISBN ne dit rien
    if not f:
        return C2
    return AUCUN if c & f else C3


def reference_isbn(fiche: Iterable[str], cartes: Iterable[Iterable[str]]) -> list[str]:
    """La référence de plusieurs cartes d'une œuvre (« ISBN-MULTI A », revue, tour 1, R2) : l'ensemble de la fiche, à
    défaut celui de la première carte qui a des ISBN, à défaut rien. Une seule règle pour `cartes_en_ecart` et pour
    `rattachement_choix.union_isbn` ; jumelle de la référence de `cartesEnEcart` (TS).

    raccourci : la référence dépend de l'ordre des cartes ; deux ordres peuvent donner deux références, donc deux
    ensembles de candidates, mais jamais un C3 entre deux cartes d'accord."""
    return list(fiche) or next((list(c) for c in cartes if c), [])


def cartes_en_ecart(fiche: Iterable[str], cartes: list[list[str]]) -> list[bool]:
    """Pour chaque carte, dans l'ordre : vrai si elle est candidate à un écart d'ISBN (C2 ou C3).

    La référence est `reference_isbn`. Cette première carte reste candidate quand la fiche est vide (elle donne le
    C2) ; une carte d'accord avec la référence ne l'est plus ; une carte sans rien de commun avec elle l'est (C3) ;
    une carte sans ISBN ne l'est jamais. « ISBN-MULTI A », revue, tour 1, R2 : jumelle de `cartesEnEcart`
    (`src/lib/catalog/accordIsbn.ts`)."""
    fiche = list(fiche)
    reference = reference_isbn(fiche, cartes)
    premiere = next((i for i, c in enumerate(cartes) if c), None)
    return [accord_isbn(c, fiche if fiche or i == premiere else reference) != AUCUN for i, c in enumerate(cartes)]


def controler_isbns(isbns: object) -> None:
    """Refuse un `isbns` mal formé, avant toute écriture (F17) : ISBN-13 à clé juste, une seule espace entre
    deux, aucun doublon. Lève `ValueError`, nommant `isbns`."""
    # Importé ici : le domaine n'a pas à tirer `boutique_matching` (et ce qu'il importe) pour comparer.
    from boutique_matching import cle_ean13

    if not isinstance(isbns, str):
        raise ValueError(f"isbns doit être un texte, reçu {isbns!r}")
    mots = isbns.split(" ")
    for mot in mots:
        if len(mot) != 13 or not mot.isascii() or not mot.isdigit() or int(mot[12]) != cle_ean13(mot[:12]):
            raise ValueError(f"isbns : « {mot} » n'est pas un ISBN-13 à clé juste (dans {isbns!r})")
    if len(set(mots)) != len(mots):
        raise ValueError(f"isbns : un ISBN en double dans {isbns!r}")


def suivre_isbn(isbns: str | None, nouvel_isbn: str | None) -> str | None:
    """La règle de suite : le nouvel `isbns` d'une copie dont l'`isbn` change ou s'efface.

    `isbn` effacé : `isbns` est effacé. Nouvel `isbn` présent dans la liste : il passe en tête, les autres
    gardent leur ordre. Sinon la liste est effacée : elle ne décrirait plus ce livre."""
    mots = (isbns or "").split()
    if not nouvel_isbn or nouvel_isbn not in mots:
        return None
    return " ".join([nouvel_isbn, *(m for m in mots if m != nouvel_isbn)])
