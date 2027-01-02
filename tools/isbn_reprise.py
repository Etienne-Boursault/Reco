"""La reprise des livres déjà validés, qui n'ont qu'un ISBN : leur liste d'éditions (« ISBN-1 B », 16/12/2026).

Décision « ISBN-MULTI A » (14/12/2026) : un livre peut avoir plusieurs ISBN (`externalIds.isbns`). La passe des livres
ne revoit jamais un livre qui a déjà un lien libraire, et, avec un `isbn` présent, `livres_libraire.chercher` ne juge
que celui-là : les livres validés avant cette décision resteraient à un seul ISBN, et une nouvelle carte du même livre,
sous une autre édition, ferait un C3 qui bloque la publication (plan `pr-liens-isbn` § 9, Q1 ; réponse « ISBN-1 B »).

L'outil se lance une fois, par `outil-v2.sh --outil isbn_reprise.py [--ecrire]` (sous le verrou du tour). Pour chaque
œuvre qui a une carte de livre validée avec un `isbn` et sans `isbns`, il cherche ses éditions comme la passe le fait
sans ISBN (`livres_libraire.chercher`, par la préparation de `sources_liens.LIVRES` : F2, aucune règle recopiée), puis
écrit l'ensemble, l'ISBN actuel en tête, sur la fiche et sur ses cartes par `ecrire_oeuvre` : jamais à la main.

Table d'états d'un livre (F10) ; la ligne qui joue est la première qui convient :

| Cas                                                         | Écrit | Le rapport             |
|-------------------------------------------------------------|-------|------------------------|
| fichier de carte illisible, mention illisible ou sans fiche | rien  | refusé, nommé          |
| `isbn` différents sur la fiche et ses cartes                | rien  | refusé, nommé          |
| une copie a déjà une liste `isbns`                          | rien  | inchangé               |
| recherche en panne (réseau, ou liste incomplète)            | rien  | panne réseau, nommée   |
| l'ISBN actuel n'est pas parmi les éditions jugées justes    | rien  | absent, nommé          |
| une liste mal formée (F17, avant l'écriture)                | rien  | refusé, nommé          |
| l'actuel est la seule édition                               | rien  | inchangé               |
| l'actuel et d'autres                                        | liste | enrichi, fichiers écrits |

Un ISBN actuel absent des éditions n'est jamais remplacé : la liste ne dit pas pourquoi (autre édition, recherche
muette), l'éditeur tranche. Une panne sur un livre le saute et le nomme, les autres continuent ; la reprise se
rejoue, puisqu'un livre enrichi n'est plus un candidat. Par défaut un aperçu : tout est lu et contrôlé, y compris par
`ecrire_oeuvre(simuler=True)`, et rien n'est écrit. `--ecrire` prend le verrou de la chaîne et écrit. Code rendu : 0,
ou 1 s'il reste une panne ou un refus à lire, 2 si le verrou est pris.

Le message compte ce qui est écrit réellement (F8) : les fichiers viennent de `Ecriture`, pas du nombre de livres.
raccourci : une écriture interrompue entre la fiche et ses cartes (`CorrectionPartielle`) est nommée sans compter la
fiche déjà écrite ; relancer l'outil suffit, la carte restée sans liste est de nouveau candidate.
Le corpus réel n'est pas dans le dépôt : l'outil n'y a jamais tourné (F12 : le temps se note après sa première passe).
"""
from __future__ import annotations

import argparse
import contextlib
import logging
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

import requests

import common
import ecrire_oeuvre as eo
import livres_libraire
import sources_liens
from depot_oeuvres import Depot, DepotJson
from enrich_creators import iter_reco_paths
from isbn_accord import controler_isbns
from requalifier_mention import exiger_verrou
from wikidata_matching import RAISON_HTTP_ERROR

log = logging.getLogger("isbn_reprise")
SOURCE = "un-bon-moment"


@dataclass
class Rapport:
    """Chaque livre traité tombe dans une seule liste ; les fichiers sont ceux que `ecrire_oeuvre` rend."""

    enrichis: list[str] = field(default_factory=list)
    inchanges: list[str] = field(default_factory=list)
    absents: list[str] = field(default_factory=list)
    pannes: list[str] = field(default_factory=list)
    refus: list[str] = field(default_factory=list)
    fiches: int = 0
    cartes: int = 0

    @property
    def vus(self) -> int:
        return len(self.enrichis) + len(self.inchanges) + len(self.absents) + len(self.pannes) + len(self.refus)


def _ids(doc: dict[str, Any]) -> dict[str, Any]:
    ids = doc.get("externalIds")
    return ids if isinstance(ids, dict) else {}


def _candidats(source: str, rapport: Rapport) -> dict[str, dict[str, Any]]:
    """Une carte par œuvre : la première carte de livre validée qui a un `isbn` et pas de `isbns`."""
    livres: dict[str, dict[str, Any]] = {}
    for chemin in iter_reco_paths(common.RECOS_DIR, source):
        try:
            reco = common.read_json(chemin)
        except (ValueError, OSError) as exc:
            rapport.refus.append(f"{chemin.name} : fichier illisible ({exc})")  # F4 : dit, jamais sauté en silence
            continue
        ids = _ids(reco)
        if (reco.get("status") != "validated" or "livre" not in (reco.get("types") or [])
                or not ids.get("isbn") or ids.get("isbns")):
            continue
        try:
            item_id = eo.oeuvre_de(source, str(reco.get("id")))
        except (ValueError, OSError) as exc:
            rapport.refus.append(f"{reco.get('id')} : mention illisible ({exc})")
            continue
        if item_id is None:
            rapport.refus.append(f"{reco.get('id')} : aucune fiche (pas de mention) : rien d'écrit")
            continue
        livres.setdefault(item_id, reco)
    return livres


def _un_livre(item_id: str, reco: dict[str, Any], *, source: str, depot: Depot, session: requests.Session,
              chercher: sources_liens.Chercher, ecrire: bool, rapport: Rapport) -> None:
    rid = str(reco.get("id"))
    try:
        fiche = depot.lire_fiche(source, item_id)
        docs = [fiche or {}, *(d for _, d in eo.copies(depot, source, item_id).values())]
    except (ValueError, OSError) as exc:
        rapport.refus.append(f"{rid} : copies illisibles ({exc})")
        return
    if fiche is None:
        rapport.refus.append(f"{rid} : fiche {item_id} absente : rien d'écrit")
        return
    actuels = sorted({str(_ids(d)["isbn"]) for d in docs if _ids(d).get("isbn")})
    if len(actuels) != 1:  # une liste « isbn en tête » n'a pas de sens sur des copies qui ne s'accordent pas
        rapport.refus.append(f"{rid} : ISBN différents sur la fiche et ses cartes ({', '.join(actuels)}) : rien d'écrit")
        return
    if any(_ids(d).get("isbns") for d in docs):
        rapport.inchanges.append(f"{rid} : une liste existe déjà")
        return
    actuel = actuels[0]
    res = chercher(session, str(reco.get("title") or ""), reco.get("creator") or None, "livre", {})
    panne = getattr(res, "panne", "")
    # Liste incomplète : jamais écrite. « ISBN-MULTI A », revue, tour 1, R1 : une source d'ISBN muette rend `ok` avec une
    # liste tronquée, que la raison seule ne dit pas ; `incomplete` la dit (la panne de fiche ou celle d'une source).
    if res.raison in (RAISON_HTTP_ERROR, livres_libraire.RAISON_PARTIEL) or getattr(res, "incomplete", False):
        rapport.pannes.append(f"{rid} : {panne or res.detail or res.raison}")
        return
    trouves = list(getattr(res, "isbn", ()))
    if actuel not in trouves:
        rapport.absents.append(f"{rid} : {actuel} absent des éditions trouvées ({', '.join(trouves) or res.raison})")
        return
    ensemble = [actuel, *(i for i in trouves if i != actuel)]
    try:
        controler_isbns(" ".join(ensemble))  # F17 : avant l'écriture
    except ValueError as exc:
        rapport.refus.append(f"{rid} : liste refusée ({exc}) : rien d'écrit")
        return
    if len(ensemble) == 1:
        rapport.inchanges.append(f"{rid} : l'ISBN actuel est la seule édition")
        return
    try:
        ecriture = eo.ecrire_oeuvre(item_id, {"externalIds.isbn": actuel, "externalIds.isbns": " ".join(ensemble)},
                                    source_id=source, depot=depot, simuler=not ecrire)
    except (OSError, ValueError, LookupError) as exc:
        rapport.refus.append(f"{rid} : écriture refusée ou interrompue ({exc}) : relancer l'outil")
        return
    rapport.enrichis.append(f"{rid} : {' '.join(ensemble)}")
    rapport.fiches += int(ecriture.fiche_ecrite)
    rapport.cartes += len(ecriture.cartes_ecrites)


def reprendre(*, source: str = SOURCE, ecrire: bool = False, chercher: sources_liens.Chercher | None = None,
              session: requests.Session | None = None, depot: Depot | None = None) -> Rapport:
    """Les livres à reprendre, un par œuvre, l'un après l'autre ; `ecrire` exige le verrou, avant tout appel réseau."""
    if ecrire:
        exiger_verrou("Reprise des ISBN")
    session = session or requests.Session()
    depot = depot or DepotJson()
    if chercher is None:
        assert sources_liens.LIVRES.preparer is not None
        chercher = sources_liens.LIVRES.preparer(session)  # une recherche d'ISBN par passage, comme la passe
    rapport = Rapport()
    for item_id, reco in _candidats(source, rapport).items():
        _un_livre(item_id, reco, source=source, depot=depot, session=session, chercher=chercher, ecrire=ecrire,
                  rapport=rapport)
    return rapport


def message(r: Rapport, *, ecrire: bool) -> str:
    """Le compte, et chaque livre nommé là où il n'a rien reçu ou n'a pas été écrit."""
    fichiers = f"{r.fiches} fiche(s) et {r.cartes} carte(s)"
    compte = (f"Reprise des ISBN : {r.vus} livre(s) vu(s) ; {len(r.enrichis)} enrichi(s) ; {len(r.inchanges)} inchangé(s) ; "
              f"{len(r.absents)} dont l'ISBN actuel manque aux éditions ; {len(r.pannes)} en panne réseau ; "
              f"{len(r.refus)} refusé(s).")
    ecrit = f"Écrit : {fichiers}." if ecrire else f"Aperçu, rien n'a été écrit : {fichiers} le seraient (--ecrire)."
    lignes = [compte, ecrit]
    for titre, noms in (("enrichi", r.enrichis), ("ISBN actuel absent", r.absents), ("panne réseau", r.pannes),
                        ("refusé", r.refus)):
        lignes += [f"  {titre} : {nom}" for nom in noms]
    return "\n".join(lignes)


def main(argv: Sequence[str] | None = None, *, chercher: sources_liens.Chercher | None = None) -> int:
    parser = argparse.ArgumentParser(description="Cherche les éditions des livres validés qui n'ont qu'un ISBN et "
                                                 "écrit leur liste d'ISBN (aperçu par défaut).")
    parser.add_argument("--source", default=SOURCE)
    parser.add_argument("--ecrire", action="store_true", help="écrit réellement (défaut : aperçu, rien n'est écrit)")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    from review_lock import LockBusy, acquire_pipeline_lock
    try:
        with acquire_pipeline_lock() if args.ecrire else contextlib.nullcontext():
            rapport = reprendre(source=args.source, ecrire=args.ecrire, chercher=chercher)
    except LockBusy as exc:
        log.error("%s", exc)
        return 2
    print(message(rapport, ecrire=args.ecrire))
    return 1 if rapport.pannes or rapport.refus else 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
