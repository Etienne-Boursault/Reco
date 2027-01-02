"""
lien_retire.py — retirer un lien d'une œuvre sans qu'il revienne : la règle, une seule fois (F2).

Appelée par la relecture (`/retirer-lien`, `review_routes_reco.py`) et, plus tard, par l'étape
`bord-clics` du tour (BV-4b-1, T4), qui applique le clic « retirer » du `/bord`. Pure : elle ne lit
ni n'écrit rien ; l'appelant lit les cartes et écrit celles qu'elle rend.

CE QU'ELLE FAIT (BV-4b, plan v2 du 9/12/2026, § 3 ; constats 3 et 9 de la relecture du plan, 9/12/2026)
- Constat 3 : avant, la relecture comparait l'adresse par `==`. Une forme équivalente (`/fr/album/4`
  pour `/album/4`) restait sur la carte, et la construction la gardait, non réécrite (B1). Les liens
  de chaque carte se comparent maintenant par `cle_sure` (F11), dans le contexte de l'œuvre
  (`fusion_de_l_oeuvre`, comme la construction : `fusionDeLOeuvre`, D19) : toutes les formes
  équivalentes sortent de `links`, et l'adresse demandée entre dans `linksRejected`.
- Constat 9 : le rejet se pose sur **chaque carte prise qui porte l'adresse** (une carte qui cesserait
  d'être prise ne ferait pas revenir le lien par les autres). Si seule la **fiche** la porte, il se
  pose sur la **première carte prise dans l'ordre de la fusion** : la construction applique le rejet
  d'une carte à toutes les listes, fiche comprise (D18). La fiche ne s'écrit jamais : ses `links`
  sont écrits par la réunion seule (`02`, PR-MC-outils-2).
- Une carte dont `linksRejected` n'est pas une liste refuse : `ValueError`, rien n'est rendu (F4).

JUGER PAR ŒUVRE, DANS SON CONTEXTE (BV-4b-1, revue, tour 1, constats 1, 3 et 11)
`etat_de_l_oeuvre` rend, pour une œuvre, les clés (`cle_sure` dans SON contexte : `@poignée`, `youtubeChannelId`, F11) des
liens que ses cartes prises et sa fiche portent, et de ceux que ses cartes ont rejetés : la même préparation que `retirer_lien`
(F2). Le résumé du `/bord` et l'étape `bord-clics` jugent « écartée » et « portée » avec elle, œuvre par œuvre : un rejet posé par
une œuvre n'écarte pas l'adresse d'une autre, et une clé calculée sans le contexte de l'œuvre ne rate pas la forme équivalente.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any, NamedTuple

import liens_fusion as lf
import liens_oeuvre as lo
from ids_suivent_liens import ids_sans_lien_retire


class Retrait(NamedTuple):
    """`trouve` : l'adresse est sur une carte ou sur la fiche ; `cartes` : les cartes à réécrire, par identifiant."""

    trouve: bool
    cartes: dict[str, dict[str, Any]]


def _rejeter(carte: Mapping[str, Any], url: str) -> dict[str, Any]:
    rejetes = carte.get("linksRejected")
    if rejetes is None:
        rejetes = []
    if not isinstance(rejetes, list):
        raise ValueError("linksRejected n'est pas une liste")
    return {**carte, "linksRejected": rejetes if url in rejetes else [*rejetes, url]}


class EtatOeuvre(NamedTuple):
    """Ce qu'une œuvre porte et a rejeté, en clés `cle_sure` de son contexte : `portees` (cartes prises et fiche), `rejetees` (cartes prises)."""

    contexte: dict[str, Any]
    portees: frozenset[str]
    rejetees: frozenset[str]

    def cle(self, url: object) -> str | None:
        return lf.cle_sure(url, self.contexte)

    def porte(self, url: object) -> bool:
        cle = self.cle(url)
        return cle is not None and cle in self.portees

    def a_rejete(self, url: object) -> bool:
        cle = self.cle(url)
        return cle is not None and cle in self.rejetees


def _reunir(oeuvre: str, cartes: list[tuple[str, Mapping[str, Any]]], fiche: Mapping[str, Any] | None) -> tuple[dict[str, Any], lo.FusionOeuvre]:
    nette = lo.nettoyer(fiche) or {}
    nettes = [(rid, lo.nettoyer(c) or {}) for rid, c in cartes]
    chaine = lo.identifiant_de_chaine(nette.get("externalIds"), [c.get("externalIds") for _, c in nettes])
    return nette, lo.fusion_de_l_oeuvre(oeuvre, lo.liens_lus_de_fiche(nette), chaine, nettes)


def etat_de_l_oeuvre(oeuvre: str, cartes: Iterable[tuple[str, Mapping[str, Any]]], fiche: Mapping[str, Any] | None = None) -> EtatOeuvre:
    """Les liens portés et rejetés par l'œuvre ; `cartes` : ses cartes prises `(identifiant, carte brute)`, `fiche` : sa fiche si lue."""
    cartes = list(cartes)
    nette, reunie = _reunir(oeuvre, cartes, fiche)
    portees: set[str | None] = set()
    rejetees: set[str] = set()
    for _, carte in cartes:
        liens = carte.get("links")
        if isinstance(liens, list):
            portees |= {lf.cle_sure(lien.get("url"), reunie.contexte) for lien in liens if isinstance(lien, dict)}
        rejetees |= lf.rejets_de(carte.get("linksRejected"), reunie.contexte)[0]
    portees |= {lf.cle_sure(lien.get("url"), reunie.contexte) for lien in lo.liens_lus_de_fiche(nette) if isinstance(lien, dict)}
    return EtatOeuvre(reunie.contexte, frozenset(c for c in portees if c is not None), frozenset(rejetees))


def retirer_lien(oeuvre: str, url: str, cartes: Iterable[tuple[str, Mapping[str, Any]]],
                 fiche: Mapping[str, Any] | None = None) -> Retrait:
    """`cartes` : les cartes prises de l'œuvre `(identifiant, carte brute)` ; `fiche` : sa fiche, si l'appelant la lit."""
    cartes = list(cartes)
    nette, reunie = _reunir(oeuvre, cartes, fiche)
    cle = lf.cle_sure(url, reunie.contexte)
    if cle is None:
        return Retrait(False, {})
    def est_la(lien: Any) -> bool:
        return isinstance(lien, dict) and lf.cle_sure(lien.get("url"), reunie.contexte) == cle

    ecrites: dict[str, dict[str, Any]] = {}
    for rid, carte in cartes:
        liens = carte.get("links")
        if isinstance(liens, list) and any(est_la(x) for x in liens):
            nouvelle = dict(carte)
            nouvelle["links"] = [x for x in liens if not est_la(x)]  # écrivain classé : test_ecrivains_oeuvre.py
            ecrites[rid] = rejetee = _rejeter(nouvelle, url)
            if isinstance(rejetee.get("externalIds"), dict):  # T4 : l'ISBN (et l'identifiant de chaîne) suivent leur lien
                rejetee["externalIds"] = ids_sans_lien_retire(
                    rejetee["externalIds"], [x for x in liens if est_la(x)], nouvelle["links"], rejetee["linksRejected"])
    if ecrites:
        return Retrait(True, ecrites)
    if any(est_la(x) for x in lo.liens_lus_de_fiche(nette)) and reunie.cartes:
        premiere = reunie.cartes[0]
        carte = dict(cartes)[premiere]
        nouvelle = _rejeter(carte, url)
        return Retrait(True, {} if nouvelle == carte else {premiere: nouvelle})
    return Retrait(False, {})
