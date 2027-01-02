"""
liens_reunion.py — la réunion des liens des cartes sur la fiche de l'œuvre, à la finalisation.

CE QUE LE MODULE PORTE (O2-5 A, 11/11 ; plan `plans/2c-3-reunion.md`, § 6.2, 2c-3b, 14/11 ; `02` § 8)
---------------------------------------------------------------------------------------------------
`reunir` est appelée par la finalisation (`_finaliser_un`) et par `publier_episode
--apply`, après la publication de l'épisode. Sans `RECO_LIENS_REGLES`, elle ne
fait que la purge d'avant (C9) : aucune autre lecture, aucune requête Git,
aucune ligne de message. Avec la variable, sous le verrou de la chaîne :
1. la purge des liens rejetés (D14 à D17) ;
2. les mentions et les cartes de l'épisode, lues sans mémoire (la purge vient
   d'écrire) ;
3. les fiches des cartes prises de l'épisode, et elles seules (D28) ;
4. leur suivi par Git, en une requête (C7) : tant que la publication passe par
   Git, une fiche suivie n'est pas écrite ; un suivi illisible n'empêche que
   l'écriture (D23) ;
5. pour chaque fiche, la fusion de la construction (`liens_oeuvre`), ses
   signalements, que la fiche soit écrite ou non (I1) ; puis elle est différée
   si elle ne se lit pas (D22), si un libellé ou un attribut reste à trancher
   (D27), si une forme fixe changerait de plateforme ou de clé (D20), ou si le
   schéma refuserait un lien (D21), une fois `etat` et `verifieLe` de la fiche
   reportés sur la liste réunie (`reporter_etat`, E7, PRIMP-D6, plan
   `plans/pr-import.md`, 24/11/2026 : la lecture de la fiche les perd, et une
   fiche dont seul l'état diffère serait réécrite sans lui) ; rien n'est écrit
   quand rien ne change, ce qui passe avant le refus d'écrire une fiche suivie
   (§ 14, point 3) ; puis la
   commande simule l'écriture, les journaux s'écrivent (C10, D24), et la fiche.
En mode à blanc (`simuler`, PRIMP-D5, plan `plans/pr-import.md` § 4.5, A7a,
24/11/2026 ; `reunion_a_blanc.py`), tout est lu par le `depot` donné : ni
verrou, ni purge, ni Git (toutes les fiches inscriptibles), ni journaux ; la
simulation de l'écriture juge, puis la fiche est comptée « à écrire »
(`a_ecrire`), sans rien écrire.
Une fiche ne bloque jamais la suivante. La réunion n'a pas d'état d'une
tentative à l'autre : elle relit, recalcule et écrit en valeur (C6), seuls les
journaux restent, et se dédoublonnent.

LES ERREURS (C4, D26)
---------------------
Une panne de lecture ou d'écriture (`LectureEnPanne`, `OSError`) : `ok` est
faux, et la chaîne reprend l'épisode. Une donnée illisible ou refusée
(`ValueError`, `LookupError`) : la fiche est différée, l'épisode finalisé.
`VerrouAbsent` remonte.

O2-7 : le module est importé en tête de `traiter_nouveaux_episodes.py` ; il
n'importe les modules des règles (`liens_oeuvre`, `liens_fusion`,
`liens_journaux`) que dans ses fonctions, avec la variable.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

import common
import liens_avant_relecture as _liens_avant
import publication

#: Le dépôt Git du site, résolu à l'appel ; les tests le remplacent (`conftest.py`, I4).
_git = lambda: publication.Git(common.PROJECT_ROOT)
_PLAFOND = 5


def _liste(entrees: Iterable[str]) -> str:
    """P13 : 5 entrées au plus, suivies de « … »."""
    vues = list(dict.fromkeys(entrees))
    return ", ".join(vues[:_PLAFOND]) + (", …" if len(vues) > _PLAFOND else "")


@dataclass
class Reunion:
    """Ce que la réunion d'un épisode a fait et ce qu'elle signale ; `lignes()` donne les lignes du message."""

    ok: bool = True
    purges: int = 0
    ecrites: list[str] = field(default_factory=list)
    #: À blanc : `(fiche, champs)` des fiches que la réunion écrirait.
    a_ecrire: list[tuple[str, list[str]]] = field(default_factory=list)
    #: R-L5 : `(fiche, avant, après)` des fiches écrites, à vérifier dans un navigateur.
    adresses_reecrites: list[tuple[str, str, str]] = field(default_factory=list)
    #: B1 : `(fiche, adresse, cartes qui rejettent sa forme fixe)`.
    formes_ecartees: list[tuple[str, str, str]] = field(default_factory=list)
    #: R-L2 : les fiches dont une recherche sort devant un lien direct, et le nombre de recherches sorties.
    retraits: list[str] = field(default_factory=list)
    recherches_retirees: int = 0
    #: R-L4 : `(fiche, plateforme, libellé)`.
    contradictions: list[tuple[str, str, str]] = field(default_factory=list)
    #: D18 : `(fiche, adresse, cartes qui la rejettent, carte qui la porte)`.
    rejets_autres: list[tuple[str, str, str, str]] = field(default_factory=list)
    #: D27 : `(fiche, cause)`, une décision attendue.
    a_trancher: list[tuple[str, str]] = field(default_factory=list)
    #: D20 à D22, fiche absente, illisible ou refusée : `(fiche, cause)`.
    a_corriger: list[tuple[str, str]] = field(default_factory=list)
    #: C7 : les fiches suivies par Git, calculées et signalées, non écrites.
    deja_publiees: list[str] = field(default_factory=list)
    #: D23 : le motif d'un suivi Git illisible, et les fiches qu'il a empêché d'écrire (pour `--json`).
    suivi_illisible: str = ""
    suivi_inconnu: list[str] = field(default_factory=list)
    rejets_illisibles: list[str] = field(default_factory=list)
    liens_illisibles: list[str] = field(default_factory=list)
    #: `(fiche ou « * », erreur)` : une panne, qui fait reprendre l'épisode.
    pannes: list[tuple[str, str]] = field(default_factory=list)

    @property
    def differees(self) -> list[tuple[str, str]]:
        """Les fiches non réunies, avec leur cause (pour `publier_episode --json`)."""
        suivi = [(f, "déjà publiée") for f in self.deja_publiees]
        return [*self.a_trancher, *self.a_corriger, *suivi, *((f, "suivi Git illisible") for f in self.suivi_inconnu)]

    def lignes_r_l5(self) -> list[str]:
        if not self.adresses_reecrites:
            return []
        return [f"R-L5 : {len(self.adresses_reecrites)} adresse(s) réécrite(s) en forme fixe sur la fiche, à vérifier "
                "dans un navigateur : " + _liste(f"`{f}` `{a}` → `{b}`" for f, a, b in self.adresses_reecrites)]

    def lignes(self) -> list[str]:
        """Les lignes du message de fin d'épisode, chacune seulement si elle n'est pas vide (§ 6.2 du plan)."""
        out = []
        if self.ecrites:
            out.append(f"Réunion des liens : {len(self.ecrites)} fiche(s) écrite(s) : "
                       + _liste(f"`{f}`" for f in self.ecrites))
        out += self.lignes_r_l5()
        if self.formes_ecartees:
            out.append("R-L5 : forme fixe non écrite, elle retomberait sur une adresse retirée par l'éditeur : "
                       + _liste(f"`{f}` `{u}` (rejetée par {par})" for f, u, par in self.formes_ecartees))
        if self.retraits:
            out.append(f"R-L2 : {self.recherches_retirees} recherche(s) retirée(s) de la fiche devant un lien direct : "
                       + _liste(f"`{f}`" for f in self.retraits))
        if self.contradictions:
            out.append("R-L4 : adresses contradictoires gardées toutes deux, à trancher : "
                       + _liste(f"`{f}` {p} « {l} »" for f, p, l in self.contradictions))
        if self.rejets_autres:
            out.append("Rejet qui retire le lien d'une autre carte : "
                       + _liste(f"`{f}` `{u}` (rejeté par {par}, porté par {porte})"
                                for f, u, par, porte in self.rejets_autres))
        if self.a_trancher:
            out.append("Fiche(s) non réunie(s), liens à trancher : " + _liste(f"`{f}` ({c})" for f, c in self.a_trancher))
        if self.a_corriger:
            out.append("Fiche(s) non réunie(s), à corriger : " + _liste(f"`{f}` ({c})" for f, c in self.a_corriger))
        if self.deja_publiees:
            out.append(f"{len(self.deja_publiees)} fiche(s) déjà publiée(s) : réunion différée tant que la "
                       "publication passe par Git.")
        if self.suivi_illisible:
            out.append(f"Réunion différée : suivi Git illisible ({self.suivi_illisible}).")
        if self.rejets_illisibles:
            out.append(f"{len(self.rejets_illisibles)} rejet(s) illisible(s) ignoré(s) : " + _liste(self.rejets_illisibles))
        if self.liens_illisibles:
            out.append(f"{len(self.liens_illisibles)} lien(s) de carte illisible(s), ignoré(s) : "
                       + _liste(self.liens_illisibles))
        return out


def reunir(source_id: str, ids: Iterable[str], *, regles: bool = False, ajoutes: Mapping[str, Any] | None = None,
           depot: Any = None, simuler: bool = False) -> Reunion:
    """La purge des liens rejetés, puis, avec la variable, la réunion des liens sur les fiches de l'épisode."""
    ids = set(ids)
    if not regles:
        return Reunion(purges=_liens_avant.purger_rejetes(source_id, ids, regles=False, ajoutes=None))
    from depot_oeuvres import DepotJson, LectureEnPanne
    from requalifier_mention import exiger_verrou

    if not simuler:
        exiger_verrou("Réunion des liens")
    r = Reunion(purges=0 if simuler else _liens_avant.purger_rejetes(source_id, ids, regles=True, ajoutes=ajoutes))
    depot = depot or DepotJson()  # sans mémoire : la purge vient d'écrire des cartes
    try:
        mentions = depot.mentions(source_id)
        cartes_ep = {k: doc for k, (_p, doc) in depot.cartes(source_id, ids).items()}
    except (LectureEnPanne, OSError) as exc:
        r.pannes.append(("*", str(exc)))
        r.ok = False
        return r
    except ValueError as exc:
        r.a_corriger.append(("*", f"mentions ou cartes illisibles : {exc}"))
        return r
    import liens_oeuvre as lo
    uniques = lo.mentions_uniques(mentions)
    de_l_episode = [m for m in uniques if m["id"] in ids]
    fiches = sorted({m["itemId"] for m in de_l_episode if isinstance(m.get("itemId"), str)
                     and lo.cartes_prises(de_l_episode, cartes_ep, m["itemId"])})
    if fiches:
        _reunir_les_fiches(source_id, fiches, mentions, uniques, depot, r, simuler)
    r.ok = not r.pannes
    return r


def _suivies(source_id: str, fiches: list[str], r: Reunion) -> set[str] | None:
    """C7 : les fiches suivies par Git, en une requête ; `None` si toutes sont non inscriptibles (D23)."""
    if not publication.PAR_GIT:
        return set()
    chemins = {common.ITEMS_DIR / source_id / f"{f}.json": f for f in fiches}
    try:
        suivis = _git().suivis(list(chemins))
    except (publication.ErreurGit, OSError) as exc:
        r.suivi_illisible = str(exc)
        return None
    return {chemins[p] for p in suivis}


def _reunir_les_fiches(source_id: str, fiches: list[str], mentions: list[Any], uniques: list[Any], depot: Any,
                       r: Reunion, simuler: bool) -> None:
    import liens_journaux as lj
    suivies = set() if simuler else _suivies(source_id, fiches, r)
    inscriptibles = [] if suivies is None else [f for f in fiches if f not in suivies]
    etat = None
    if inscriptibles and not simuler:
        try:
            etat = lj.etat_des_journaux()
        except OSError as exc:
            r.pannes.append(("*", f"journaux des liens illisibles : {exc}"))
            return
    for f in fiches:
        _reunir_une(source_id, f, mentions, uniques, depot, r, f in inscriptibles, etat)


def _perte(brut: Any) -> bool:
    """D22 : un élément non nul des liens de la fiche que la lecture perdrait (illisible, attribut, clé inconnue)."""
    import liens_fusion as lf
    import liens_oeuvre as lo
    lecture = lf.lire_lien(brut)
    return lecture.lien is None or lecture.attributs_illisibles > 0 or bool(set(brut) - lo.CLES_LIEN)


def _cause_d_attente(fusion: Any) -> str:
    if fusion.libelles_divergents:
        return "libellés divergents : " + ", ".join(f"`{x['url']}`" for x in fusion.libelles_divergents)
    return "attribut divergent : " + ", ".join(f"`{x['url']}` {x['attribut']}" for x in fusion.attributs_divergents)


def _reunir_une(source_id: str, f: str, mentions: list[Any], uniques: list[Any], depot: Any, r: Reunion,
                inscriptible: bool, etat: Any) -> None:
    """Une fiche, étapes 6.1 à 6.11 du § 6.2 du plan ; elle ne bloque jamais la suivante."""
    import liens_fusion as lf
    import liens_oeuvre as lo
    from depot_oeuvres import LectureEnPanne
    try:
        fiche = depot.lire_fiche(source_id, f)
        cartes = {k: doc for k, (_p, doc) in depot.cartes(
            source_id, [m["id"] for m in uniques if m.get("itemId") == f]).items()}
    except (LectureEnPanne, OSError) as exc:
        r.pannes.append((f, str(exc)))
        return
    except ValueError as exc:
        r.a_corriger.append((f, f"fiche ou cartes illisibles : {exc}"))
        return
    if fiche is None:
        r.a_corriger.append((f, "fiche absente"))
        return
    brut = fiche.get("links")
    if (brut is not None and not isinstance(brut, list)) or any(x is not None and _perte(x) for x in brut or []):
        r.a_corriger.append((f, "liens de la fiche illisibles"))
        return
    prises = lo.cartes_prises(mentions, cartes, f)
    if not prises:
        return
    nette = lo.nettoyer(fiche)
    chaine = lo.identifiant_de_chaine(nette.get("externalIds"), [c.get("externalIds") for _, c in prises])
    reunie = lo.fusion_de_l_oeuvre(f, lo.liens_lus_de_fiche(nette), chaine, prises)
    fusion, ctx = reunie.fusion, reunie.contexte
    _signaler(f, prises, fusion, ctx, r)
    if lo.en_attente(fusion):
        r.a_trancher.append((f, _cause_d_attente(fusion)))
        return
    if any(lf.garde_joue(x["avant"], ctx) for x in fusion.formes_reecrites):
        r.a_corriger.append((f, "forme fixe qui changerait de plateforme ou de clé"))
        return
    fusion.liens = lo.reporter_etat(brut or [], fusion.liens, ctx)  # E7 : la lecture de la fiche a perdu l'état
    # T1-5 : une adresse réécrite en forme fixe est journalisée `non-verifie` (`_ecrire`) ; la fiche le dit aussi, avec son `verifieLe`
    reecrites = {(x["apres"], x.get("region")) for x in fusion.formes_reecrites}
    fusion.liens = [{**x, "etat": "non-verifie"} if (x.get("url"), x.get("region")) in reecrites else x for x in fusion.liens]
    try:
        lo.controler_liens_de_fiche(fusion.liens)
    except ValueError:
        r.a_corriger.append((f, "lien refusé par le schéma"))
        return
    if fusion.liens == (brut or []):  # 6.8 avant 6.7 (§ 14, point 3) : rien ne change
        return
    if not inscriptible:
        (r.suivi_inconnu if r.suivi_illisible else r.deja_publiees).append(f)
        return
    _ecrire(source_id, f, fusion, ctx, depot, r, etat)


def _signaler(f: str, prises: list[Any], fusion: Any, ctx: Mapping[str, Any], r: Reunion) -> None:
    """6.5 : R-L4, les rejets d'une autre carte (D18), B1, les rejets et liens de carte illisibles."""
    import liens_fusion as lf
    r.contradictions += [(f, c["plateforme"], c["label"]) for c in fusion.contradictions]
    for x in fusion.rejetes:
        autres = [s for s in x["par"] if s != x["source"]]
        if x["source"] != lf.SOURCE_OEUVRE and autres:
            r.rejets_autres.append((f, x["url"], ", ".join(autres), x["source"]))
    r.formes_ecartees += [(f, x["url"], ", ".join(x["par"])) for x in fusion.formes_fixes_ecartees]
    for rid, c in prises:
        if lf.rejets_de(c.get("linksRejected"), ctx)[1]:
            r.rejets_illisibles.append(rid)
        liens = c.get("links")
        if (liens is not None and not isinstance(liens, list)) or any(
                (lu := lf.lire_lien(x)).lien is None or lu.attributs_illisibles for x in liens or []):
            r.liens_illisibles.append(rid)


def _ecrire(source_id: str, f: str, fusion: Any, ctx: Mapping[str, Any], depot: Any, r: Reunion, etat: Any) -> None:
    """6.9 à 6.11 : la simulation, les journaux (C10, D24), puis la fiche."""
    import ecrire_oeuvre
    import liens_fusion as lf
    import liens_journaux as lj
    from depot_oeuvres import LectureEnPanne
    from requalifier_mention import ABSENT
    champs = {"links": fusion.liens or ABSENT}
    try:
        jugee = ecrire_oeuvre.ecrire_oeuvre(f, champs, source_id=source_id, depot=depot, simuler=True)
    except (LectureEnPanne, OSError) as exc:
        r.pannes.append((f, str(exc)))
        return
    except (ValueError, LookupError) as exc:
        r.a_corriger.append((f, f"fiche refusée : {exc}"))
        return
    if etat is None:  # à blanc : seul `simuler` laisse l'état des journaux non lu devant une fiche à écrire
        r.a_ecrire.append((f, list(jugee.champs)))
        return
    notes = {k[:-1] for k in etat.retraits}
    retraits = []
    for x in fusion.retraits:
        cle = lf.cle_sure(x["url"], ctx)
        if ("oeuvre", f, cle, x.get("region")) in notes:  # D24 : une fois par œuvre, quel que soit le jour
            continue
        retraits.append({"etape": "reunion", "regle": "R-L2", "sourceId": source_id, "oeuvre": f,
                         "plateforme": x["plateforme"], "url": x["url"], "cle": cle, "label": x["label"],
                         "direct": x["direct"], **({"region": x["region"]} if x.get("region") else {})})
    adresses = [{"etape": "reunion", "sourceId": source_id, "oeuvre": f, "cle": lf.cle_sure(x["apres"], ctx),
                 "url": x["apres"], "etat": "non-verifie", "avant": x["avant"],
                 **({"region": x["region"]} if x.get("region") else {})} for x in fusion.formes_reecrites]
    try:
        lj.ajouter_retraits(retraits, etat=etat)
        lj.ajouter_adresses(adresses, etat=etat)
    except OSError as exc:
        r.pannes.append((f, f"journal des liens : {exc}"))
        return
    try:
        ecrire_oeuvre.ecrire_oeuvre(f, champs, source_id=source_id, depot=depot)
    except (LectureEnPanne, OSError) as exc:
        r.pannes.append((f, str(exc)))
        return
    r.ecrites.append(f)
    if fusion.retraits:
        r.retraits.append(f)
        r.recherches_retirees += len(fusion.retraits)
    r.adresses_reecrites += [(f, x["avant"], x["apres"]) for x in fusion.formes_reecrites]


__all__ = ["Reunion", "reunir"]
