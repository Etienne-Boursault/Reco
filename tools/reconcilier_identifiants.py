"""
reconcilier_identifiants.py — la réconciliation des identifiants d'œuvre de la V1 et de la V2 pendant l'essai (plan
PR-IMPORT § 4.3, partie C). Tranche C2a (25/11/2026) : la lecture du clone de la V1 et la table, sans rien écrire ; la
commande (verrous, rapport, `pris-par-la-v1.json`, `propositions.json`, blocage BL-0 à BL-3, message) est de C2b.

Choix qui peuvent surprendre :
- PRIMP-D28 (25/11/2026) : `lire_v1` reçoit le dossier `src/content` du clone (`RECO_V1_CONTENU`) ; le dépôt Git est
  `.parent.parent`. `HEAD` est résolu une fois, tout est lu à ce commit par `deriver` (F2), puis relu : un commit qui a
  changé pendant la lecture, un clone superficiel (`ClonePartiel`), un Git illisible ou un registre sans aucune fiche de
  la source (la variable posée sur la racine du clone) sont des `RuntimeError`, l'arrêt ; rien n'est écrit.
- PRIMP-D23 : « clé commune » = les ensembles de clés des deux entrées se croisent, comparées telles que
  `registre_oeuvres.cle` les a calculées (F11) ; côté V1 celles de toutes les versions (`deriver`), anciens titres et
  alias compris : un titre corrigé dans la V1 après l'amorçage reste R-A1.
- PRIMP-D16 : conflits (seuls à bloquer), propositions, listes. Décision de C2a : `pris` porte tout identifiant connu de
  la V1 et absent de la V2 (R-A5 à R-A7, R-B5, R-C4), pas seulement R-A7, R-B5 et R-C4 : la V2 n'émet jamais un
  identifiant de la V1, même quand la variable du clone manque à une émission (PRIMP-D11).
- R-B1 : `c` est la fiche gardée au bout de la chaîne de la V1 (`Registre.gardee`) ; proposée si elle vit dans la V2,
  listée sinon (le bout de la chaîne, `_bout`, est alors nommé). R-B2 et R-B3 comparent le bout de chaque chaîne.
- PRIMP-D33 (25/11/2026) : R-A5, R-A6 et R-B5 ne comptent comme proches que les fiches de la V2 absentes de la V1 (émises
  par la V2 seule, R-D1). Si une fiche vivante de clé commune est connue de la V1 (le film « LOTR » `i`, alias du livre
  `v`), c'est une autre œuvre : `i` est pris, aucune proposition, et la ligne R-A8 va dans `listes` (N-2 : avec `neuves`,
  les voisines émises par la V2 seule, que la confirmation ne retient pas mais que le rapport garde).
- IMP-V7 : un identifiant de la V1 hors `FORMATS.oeuvre`, ou une fiche vivante sans aucune clé lisible, est ignoré et
  compté (`hors_format`).

La commande, tranche C2b (25/11/2026), `python tools/reconcilier_identifiants.py --source <id>` :
- les deux verrous : celui de la chaîne (`acquire_pipeline_lock`), et celui du publieur, un `flock` que prend le script
  de l'hôte, comme le lanceur du publieur (PR07v-D4) : la commande exige `RECO_PUBLICATION_VERROU=1` (code 2 sinon) ;
  puis les attentes de CF-0 (§ 4.4) : `RECUPERATION-EN-ATTENTE`, un envoi sous `publication/envois/` (code 1) ; depuis
  C3a (25/11/2026), dans `sous_les_verrous`, que la confirmation (`reconcilier_confirmer`) joue aussi (F2) ;
- la V2 lue par `registre_chaine.lire_en_memoire` sous le verrou ; sans registre fichier, arrêt (code 1) ;
- les écritures dans l'ordre du § 4.3, chacune d'un coup, en LF (F13) : le rapport, `pris-par-la-v1.json` (PRIMP-D29),
  `propositions.json`, puis le blocage (BL-0 à BL-3), dans la forme de `poser` (`blocages.ts`, F1). Le blocage passe
  par un provisoire dont le nom commence par un point : `blocagePresent` verrait `BLOQUE-IDENTIFIANTS.tmp` comme un
  blocage de plus. Un arrêt avant le blocage le laisse tel qu'il était ; la relance refait tout ;
- le message au salon de la chaîne (`build_notify`) part après la dernière écriture ; un envoi en échec est dit au
  journal par `MatrixSender` et ne change pas le code (0). BL-3 : la chaîne Python n'a pas de rythme « un jour » (seul
  le publieur en a un, `rythmer` d'`alertes.ts`) ; un motif inchangé ne repart pas.
- M-3 (25/11/2026) : « neuf » se juge contre ce qui a été **annoncé** (champ `annonce` de `propositions.json`, avec le motif
  annoncé), réécrit seulement après l'envoi réussi : un arrêt entre les écritures et le message ne perd rien, la relance
  annonce. Sans ce champ (fichier d'avant), ce qui est posé compte pour annoncé.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NamedTuple

import common
import registre_chaine

# F2 : `FORMATS.source`, déjà jouée contre le TypeScript
from client_publieur import _SOURCE as FORME_SOURCE
from domain import journal_identifiants, registre_fichier
from domain.journal_identifiants import _OEUVRE
from domain.registre_fichier import ATTENTE, _bout
from domain.registre_oeuvres import FUSIONNE, SUPPRIME, VIVANT, Cle, Registre, _git, deriver
from reprise_v1 import VARIABLE, chemin_pris
from review_lock import LockBusy, acquire_pipeline_lock

log = logging.getLogger(__name__)
BLOCAGE = "BLOQUE-IDENTIFIANTS"
_RIEN = "rien n'est écrit"
_RESTE = f"{BLOCAGE} reste tel qu'il était ; relancer la réconciliation"

# Les cases qui ne sont qu'un conflit, quelles que soient les clés.
_CONFLITS = {(VIVANT, FUSIONNE): "R-A3", (VIVANT, SUPPRIME): "R-A4", (FUSIONNE, SUPPRIME): "R-B4"}


class Reconciliation(NamedTuple):
    """Ce que la table rend, chaque élément `{"ligne": "R-xx", "id": i, …}` dans l'ordre des identifiants (§ 4.3)."""
    conflits: list[dict[str, Any]]
    propositions: list[dict[str, Any]]
    listes: list[dict[str, Any]]
    pris: list[str]
    hors_format: int


def lire_v1(contenu: Path, source: str) -> tuple[str, Registre]:
    """Le commit lu et le registre de `source` à ce commit, dans le clone de la V1 ; `RuntimeError` : l'arrêt."""
    depot = contenu.parent.parent  # PRIMP-D28
    tete = lambda: _git(depot, "rev-parse", "--verify", "HEAD^{commit}").decode("ascii").strip()
    commit = tete()
    registre = deriver(depot, source, commit)
    if (apres := tete()) != commit:
        raise RuntimeError(f"le clone de la V1 a changé de commit pendant la lecture ({commit} puis {apres}) : relancer")
    if not registre.ids:
        raise RuntimeError(f"le clone de la V1 n'a aucune fiche de {source} à {commit} : {contenu} est-il son src/content ?")
    return commit, registre


def croiser(v1: Registre, v2: Registre) -> Reconciliation:
    """R-A1 à R-D3 pour chaque identifiant de la V1 ou de la V2 ; ne change ni `v1` ni `v2`."""
    hors = {i for i, e in v1.ids.items() if not _OEUVRE.fullmatch(i) or (e.etat == VIVANT and not e.cles)}
    par_cle: dict[Cle, set[str]] = {}
    for v, e in v2.ids.items():
        if e.etat == VIVANT:
            for c in e.cles:
                par_cle.setdefault(c, set()).add(v)
    conflits: list[dict[str, Any]] = []
    propositions: list[dict[str, Any]] = []
    listes: list[dict[str, Any]] = []
    pris: list[str] = []
    for i in sorted((set(v1.ids) - hors) | set(v2.ids)):
        a, b = v1.ids.get(i) if i not in hors else None, v2.ids.get(i)
        if a is None:  # R-D1 à R-D3 : émis par la V2
            continue
        if b is None:  # R-A5 à R-A7, R-B5, R-C4
            pris.append(i)
            voisines = set().union(*(par_cle.get(c, ()) for c in a.cles))
            # PRIMP-D33 (E-1) : une fiche de la V2 connue de la V1 est une autre œuvre ; seules celles émises par la V2 seule (R-D1) se proposent.
            proches, connues = sorted(voisines - set(v1.ids)), sorted(voisines & set(v1.ids))
            if a.etat == VIVANT and connues:
                cles = sorted(set(a.cles) & {c for v in connues for c in v2.ids[v].cles})
                listes.append({"ligne": "R-A8", "id": i, "avec": connues, "cles": cles, "neuves": proches})  # N-2 : `proches` est trié
            elif a.etat == VIVANT and len(proches) == 1:
                propositions.append({"ligne": "R-A5", "id": i, "rediriger": proches[0]})
            elif a.etat == VIVANT and proches:
                propositions.append({"ligne": "R-A6", "id": i, "candidates": proches})
            elif a.etat == VIVANT:
                listes.append({"ligne": "R-A7", "id": i})
            elif a.etat == FUSIONNE and proches:
                listes.append({"ligne": "R-B5", "id": i, "a_classer": proches})
        elif a.etat == b.etat == VIVANT:
            if not set(a.cles) & set(b.cles):
                conflits.append({"ligne": "R-A2", "id": i})
        elif a.etat == b.etat == FUSIONNE:
            if (bouts := (_bout(v1, {}, i), _bout(v2, {}, i)))[0] != bouts[1]:
                conflits.append({"ligne": "R-B3", "id": i, "v1": bouts[0], "v2": bouts[1]})
        elif a.etat == FUSIONNE and b.etat == VIVANT:
            c = v1.gardee(i)
            vivante = c is not None and (x := v2.ids.get(c)) is not None and x.etat == VIVANT
            (propositions if vivante else listes).append({"ligne": "R-B1", "id": i, "vers": c or _bout(v1, {}, i)})
        elif a.etat == SUPPRIME and b.etat == VIVANT:
            propositions.append({"ligne": "R-C1", "id": i})
        elif ligne := _CONFLITS.get((a.etat, b.etat)):
            conflits.append({"ligne": ligne, "id": i})
        # R-C2, R-C3 : rien
    return Reconciliation(conflits, propositions, listes, pris, len(hors))


# --- La commande (C2b) --------------------------------------------------------------------------------------------------

_CONFLIT = {"R-A2": "même identifiant, deux œuvres", "R-A3": "vivant dans la V1, fusionné dans la V2",
            "R-A4": "vivant dans la V1, supprimé dans la V2", "R-B4": "fusionné dans la V1, supprimé dans la V2"}


def _n(n: int, mot: str) -> str:
    return f"{n} {mot}{'s' if n > 1 else ''}"


def _conflit(c: dict[str, Any]) -> str:
    if c["ligne"] == "R-B3":
        return f"R-B3 {c['id']} (fusionné vers {c['v1']} dans la V1, vers {c['v2']} dans la V2)"
    return f"{c['ligne']} {c['id']} ({_CONFLIT[c['ligne']]})"


def _proposition(p: dict[str, Any], source: str) -> str:
    i = p["id"]
    if p["ligne"] == "R-A5":  # PRIMP-D17 : le message donne la commande en entier
        return (f"garder {i} de la V1, rediriger {p['rediriger']} : "
                f"python tools/reconcilier_confirmer.py --source {source} {p['rediriger']} {i}")
    if p["ligne"] == "R-A6":
        return f"garder {i} de la V1 : plusieurs fiches de la V2 de même clé ({', '.join(p['candidates'])}), à choisir"
    if p["ligne"] == "R-B1":
        return f"fusionner {i} vers {p['vers']} dans la V2 (fusionnée dans la V1)"
    return f"supprimer {i} dans la V2 (supprimée dans la V1)"  # R-C1


def _ecrire(chemin: Path, texte: str) -> None:
    common.atomic_write_text(chemin, texte, newline="\n")  # d'un coup, en LF (F13)


def _json(doc: dict[str, Any]) -> str:
    return json.dumps(doc, ensure_ascii=False, indent=1) + "\n"


def _annonce(chemin: Path, motif_pose: str | None) -> dict[str, Any]:
    """Ce que le salon a déjà reçu : `{"propositions": [...], "motif": <motif du blocage ou None>}`, le champ `annonce` de
    `propositions.json` (M-3, 25/11/2026). Sans lui (fichier absent ou d'avant M-3), ce qui est posé compte pour annoncé ;
    illisible, toutes les propositions seront dites neuves (F4)."""
    try:
        doc = json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else {}
        if "annonce" not in doc:
            return {"propositions": doc.get("propositions", []), "motif": motif_pose}
        a = doc["annonce"]  # N-4 : la forme écrite par la commande, sinon c'est le repli « illisible »
        if not (isinstance(a, dict) and isinstance(a.get("propositions"), list) and isinstance(a.get("motif"), str | None)
                and "motif" in a):
            raise TypeError("le champ annonce n'a pas la forme {propositions: [...], motif: texte ou null}")
        return a
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        log.warning("%s illisible (%s) : toutes les propositions sont dites neuves", chemin.name, exc)
        return {"propositions": [], "motif": motif_pose}


def _motif_pose(chemin: Path) -> str | None:
    """Le motif du blocage posé ; `None` s'il n'est pas posé ; illisible, un motif vide, qui sera réécrit."""
    try:
        doc = json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        log.warning("%s illisible (%s) : son motif est dit vide, il sera réécrit", chemin.name, exc)  # F-2 (F4)
        return ""
    if not isinstance(doc, dict):
        log.warning("%s illisible (ce n'est pas un objet JSON) : son motif est dit vide, il sera réécrit", chemin.name)
        return ""
    return doc.get("motif", "")


def source_fausse(source: str) -> str:
    """Le refus (code 2) d'un `--source` hors `FORME_SOURCE`, commun aux deux commandes (F2)."""
    return f"--source « {source} » n'a pas la forme d'une source (minuscules, chiffres et tirets) ; {_RIEN}"


def chemin_propositions() -> Path:
    """`propositions.json`, à côté de `pris-par-la-v1.json` ; relu par la confirmation (`reconcilier_confirmer`)."""
    return registre_fichier.chemin_propositions()  # F2 : lue aussi à l'arrêt de la chaîne (M-2)


def sous_les_verrous(faire: Callable[[], tuple[int, str]], reste: str) -> tuple[int, str]:
    """CF-0 (§ 4.4), commun à la réconciliation et à sa confirmation (F2) : le verrou du publieur exigé (PRIMP-D31), celui
    de la chaîne pris, les attentes ; `faire` ne joue qu'ensuite. Son `RuntimeError` ou `OSError` : 1, suivi de `reste`."""
    if os.environ.get("RECO_PUBLICATION_VERROU") != "1":
        return 2, f"RECO_PUBLICATION_VERROU ne vaut pas 1 : le lanceur n'a pas pris le verrou de publication/ (PR07v-D4) ; {_RIEN}"
    try:
        with acquire_pipeline_lock():
            journal = journal_identifiants.chemin_par_defaut()
            dossier = registre_fichier.dossier_publieur(journal)
            if registre_fichier.en_attente(journal):
                return 1, f"{ATTENTE} est posé : finir la récupération, puis relancer ; {_RIEN}"
            if envois := sorted(p.stem for p in (dossier / "envois").glob("*.json")):
                return 1, f"un envoi est en cours sous publication/envois/ ({', '.join(envois)}) : attendre sa fin, puis relancer ; {_RIEN}"
            return faire()
    except LockBusy as exc:  # avant `RuntimeError`, dont elle hérite
        return 1, f"{exc} ; attendre que la chaîne ou la relecture finisse, puis relancer ; {_RIEN}"
    except (RuntimeError, OSError) as exc:
        return 1, f"{exc} ; {reste}"


def _reconcilier(source: str, contenu: Path, notifier: Callable[[str], None] | None, instant: datetime) -> tuple[int, str]:
    dossier = registre_fichier.dossier_publieur(journal_identifiants.chemin_par_defaut())
    commit, v1 = lire_v1(contenu, source)
    v2 = registre_chaine.lire_en_memoire(source)
    if v2 is None:
        return 1, f"la V2 n'a pas de registre fichier ({registre_fichier.NOM}) : lancer l'amorçage avant la réconciliation ; {_RIEN}"
    r = croiser(v1, v2)
    sortie = chemin_pris().parent
    avant = _motif_pose(dossier / BLOCAGE)
    annonce = _annonce(chemin_propositions(), avant)
    neuves = [p for p in r.propositions if p not in annonce["propositions"]]
    doc = {"v": 1, "source": source, "commit": commit, "propositions": r.propositions}
    le = instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")  # la forme de `toISOString`, celle de `poser`
    _ecrire(sortie / f"{instant:%Y%m%dT%H%M%SZ}.json", _json({"v": 1, "source": source, "commit": commit, "le": le, **r._asdict()}))
    _ecrire(chemin_pris(), _json({"v": 1, "source": source, "ids": r.pris}))
    _ecrire(chemin_propositions(), _json({**doc, "annonce": annonce}))  # l'annonce d'avant, tant que rien n'est envoyé
    lignes, bl = [], "BL-0"
    motif = (f"conflits d'identifiants entre la V1 et la V2 : {' ; '.join(map(_conflit, r.conflits))} ; corriger dans la "
             "V1 ou dans la V2, puis relancer la réconciliation, qui efface ce blocage") if r.conflits else None
    if motif is None:
        if avant is not None:
            (dossier / BLOCAGE).unlink()
        if annonce["motif"] is not None:  # M-3 : jugé sur ce qui a été annoncé, pas sur le fichier (coupure avant le message)
            lignes, bl = ["réconciliation terminée : plus aucun conflit d'identifiants entre la V1 et la V2, BLOQUE-IDENTIFIANTS effacé"], "BL-1"
    else:
        bl = "BL-2" if annonce["motif"] is None else "BL-3"
        if motif != avant:
            provisoire = dossier / f".{BLOCAGE}"
            _ecrire(provisoire, json.dumps({"le": le, "motif": motif, "v": 1}, ensure_ascii=False, separators=(",", ":")) + "\n")
            os.replace(provisoire, dossier / BLOCAGE)
        if motif != annonce["motif"] or avant is None:
            lignes = [f"{BLOCAGE} {'posé' if annonce['motif'] is None else 'réécrit'}, aucune publication ne part : {motif}"]
    if neuves:
        s = "s" if len(neuves) > 1 else ""
        lignes += [f"{len(neuves)} proposition{s} neuve{s} :", *(f"- {_proposition(p, source)}" for p in neuves)]
    if lignes:
        if notifier is None:
            from traiter_nouveaux_episodes import build_notify
            notifier = build_notify("matrix")
        notifier("\n".join([f"Réconciliation des identifiants ({source}, V1 à {commit[:8]})", *lignes]))
    if (nouvelle := {"propositions": r.propositions, "motif": motif}) != annonce:  # M-3 : seulement après l'envoi réussi
        _ecrire(chemin_propositions(), _json({**doc, "annonce": nouvelle}))
    return 0, (f"réconciliation de {source} à {commit} : {_n(len(r.conflits), 'conflit')}, "
               f"{_n(len(r.propositions), 'proposition')}, {len(r.listes)} à lister, {len(r.pris)} pris par la V1 ; {bl}")


def main(argv: list[str] | None = None, *, notifier: Callable[[str], None] | None = None,
         maintenant: Callable[[], datetime] = lambda: datetime.now(UTC)) -> int:
    """0 la réconciliation écrite (le blocage dit les conflits) ; 1 une attente ou un arrêt ; 2 une faute d'usage."""
    p = argparse.ArgumentParser(prog="reconcilier_identifiants.py", description="La réconciliation des identifiants de la V1 et de la V2.")
    p.add_argument("--source", required=True)
    o = p.parse_args(argv)
    if not FORME_SOURCE.fullmatch(o.source):  # F-12 : `--source` entre dans des chemins
        code, texte = 2, source_fausse(o.source)
    elif not os.environ.get(VARIABLE):
        code, texte = 2, f"{VARIABLE} absente : la réconciliation n'a pas de clone de la V1 à lire ; {_RIEN}"
    else:
        code, texte = sous_les_verrous(lambda: _reconcilier(o.source, Path(os.environ[VARIABLE]), notifier, maintenant()), _RESTE)
    print(texte)
    return code


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
