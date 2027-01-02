"""
importer_publication.py — l'écrivain des données de travail de la récupération : un plan d'import appliqué champ par
champ, puis ses événements d'identifiants rejoués dans le registre (plan PR-07v § 4.6.4, étapes 3 et 5 ; `03` § 7.3 ;
les tables IP1 à IP19, ID0 à ID5 et F17-W1 à W6 au journal du plan, § 25.1.0 ; PR-07v-6, 20/11).

LA COMMANDE (ce que lance le port `EcrivainDeTravail` du publieur, un processus fils)
-------------------------------------------------------------------------------------
    cd tools && python importer_publication.py --etape champs --plan <publication>/imports/<n>.json \
        --contenu <données de travail> --source <id> [--sortie-chaine <sortie de la chaîne>]
    cd tools && python importer_publication.py --etape identifiants --plan … --contenu … --source … \
        --registre <données de travail>/registre-oeuvres.json --sortie-chaine <sortie de la chaîne>

Elle écrit une seule ligne JSON sur la sortie standard, `{"fait", "texte", …le résumé}`, et rend :
0 fait (ou déjà fait) ; 1 arrêt avant toute écriture (un conflit né depuis le plan, un champ sans écrivain, une entité
disparue, un identifiant émis pour une autre entité) ; 2 une option, le plan, le registre ou les données illisibles ;
3 une panne après une première écriture : ce qui est écrit vaut l'après, rejouer le même plan suffit ; 4 le verrou de
la chaîne tenu ailleurs (la page de validation, un tour de la chaîne), rien n'est lu ni écrit : le port attend
(PR07v-D226, 07v-6b, 20/11).

Choix qui peuvent surprendre :
- la règle (§ 4.6.4, étape 3) : un champ s'écrit seulement si sa valeur actuelle est l'avant ; à l'après, il est déjà
  fait ; autrement, rien n'est écrit du tout. Tout est jugé avant la première écriture (F17), puis écrit dans l'ordre
  de F17-W6 : fiches neuves, redirections, citations neuves, œuvres (`ecrire_oeuvre`, fiche et miroirs), citations
  (`requalifier_mention` pour ses quatre champs, la mention puis la carte pour les autres), épisodes et sources, les
  marques « finalisé » en dernier (`save_state`) ;
- PR07v-D209 (07v-6, 20/11) : la commande prend elle-même le verrou de la chaîne (`acquire_pipeline_lock`, comme
  `fusionner_fiche.py`) ; le module est coupé en trois (`importer_publication_donnees.py` lit, `…_jugement.py` juge,
  celui-ci écrit et rejoue) pour tenir sous 500 lignes chacun ;
- PR07v-D210 : le registre est le fichier `--registre`, à la forme de `Registre.en_json` (`02` § 7.2) ; chaque
  identifiant déjà dans l'état que vise sa suite d'événements est sauté (ID0 : une reprise), sinon la suite se rejoue
  sur une copie, jamais par `Registre.emettre`, qui tirerait un identifiant neuf ; un conflit arrête avant d'écrire ;
  le fichier se réécrit en LF (F13), seulement s'il change. Sans registre (avant PR-IMPORT), l'étape s'arrête (code 2) ;
- PR07v-D211 : une citation créée (DV-07v-3 A) reçoit sa mention et sa carte, alignée sur la fiche par
  `aligner_sur_fiche` (F2) ; une fiche neuve reçoit ses liens créés du même plan, sans miroir à écrire.
- PR07v-D217 (revue 1, 20/11) : le rejeu suit `TRANSITIONS` (la table d'`evenements.ts`, jouée des deux côtés sur
  `src/lib/catalog/vecteurs-transitions.json`) : une fusion ou une scission vers une cible supprimée ou fusionnée est un
  conflit ; un `emettre` dont une clé est au registre ajoute les autres ; chaque identifiant nommé figure dans `rejoues`
  ou `dejaFaits` ; le registre s'écrit par `common.atomic_write_text` en LF, garde ses clés de tête, `etat` contrôlé ;
  depuis PR-IMPORT (B1a, 24/11/2026), le rejeu, `TRANSITIONS`, `Arret` et la lecture du fichier vivent dans
  `domain/registre_fichier.py`, que la lecture du registre en service partage (F2) ;
- PR07v-D219 : une exception imprévue sort par la ligne JSON (code 2 avant l'écriture, 3 dans `_ecrire`) ; `--sortie-chaine`
  est exigée pour `champs` ; l'état de la chaîne ne se lit que s'il y a une marque ; les index des cartes et des mentions
  se relisent entre les phases qui écrivent (D218).
- PR07v-D221 (revue 1, tour 2, 20/11) : un `emettre` qui reconnaît l'identifiant par une clé commune n'ajoute des clés qu'à une
  entrée vivante et qu'à des clés qu'aucun autre identifiant ne porte (ID1, P-03) ; PR07v-D225 (tour 3) : seuls les
  propriétaires vivants d'une clé comptent, le registre garde par conception les clés des entrées supprimées ou fusionnées.
- PR07v-D234 (07v-6b, revue 1, 22/11) : l'écrivain juge une émission comme K8 la jugera, avant d'écrire : un `emettre` sur une
  entrée supprimée ou fusionnée arrête même sans clé neuve, et une entrée créée refuse une clé d'un autre identifiant vivant ;
  la sortie standard ne porte que la ligne JSON, le journal du dépôt va sur la sortie d'erreur.
- PRIMP-D26 (PR-IMPORT, B1c, 24/11/2026) : l'étape 5 lit le registre par `registre_fichier.lire`, donc après le rejeu des lignes
  du journal de la V2 au-delà de `jusqua` (`<--sortie-chaine>/publication/evenements-identifiants.jsonl`, celui de `noter`),
  et le réécrit avec `jusqua` = ces lignes, même si la publication ne change rien ; ses événements ne vont jamais au
  journal de la V2 (le poste les a déjà envoyés au site). Les refus de `lire` sont des codes 2 (table IM au journal du plan).
- T1-B5 (PR-IMPORT, partie B, tour 1, 25/11/2026) : l'étape 5 efface aussi la fiche de la V2 qu'une fusion ou une suppression
  rejouée retire (`registre_operations.effacer_retirees`, avant l'écriture du registre, sans rien au journal : PRIMP-D26) ; une
  fiche encore citée, ou dont la gardée manque, arrête (code 1) avant toute écriture. T1-B10 : la lecture du registre n'exige
  pas `RECO_REGISTRE_IDS` (la récupération n'émet rien).
Les autres décisions (D207, la valeur actuelle lue sur le propriétaire ; D208, les champs sans écrivain ; D213 à D216) sont
dans les en-têtes des deux autres modules.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import logging
import sys
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import common
from domain.journal_identifiants import chemin_par_defaut
from domain.registre_fichier import NOM, TRANSITIONS, Arret, Lecture, lire
from domain.registre_fichier import rejouer as _rejouer
from domain.registre_operations import effacer_retirees
from importer_publication_donnees import REQUALIFIES, Donnees, cle_lien
from importer_publication_jugement import Jugement
from review_lock import LockBusy, acquire_pipeline_lock

#: Les clés de `SCHEMA_PLAN` (`src/publieur/recuperer.ts`), strict ; `correspondance` est facultative.
CLES_PLAN = frozenset({"v", "numero", "envoiId", "lotSha256", "type", "motif", "classe", "genre", "verdicts", "evenements", "basculent"})
#: Les clés propres à chaque forme de verdict (D185).
FORMES = {"importer": {"champs", "dejaFaits", "marquer"}, "creer": {"creer", "marquer"}, "retirer-lien": {"avant"},
          "evenement": set(), "sans-effet": {"horsCorriger"}, "rien": set(), "conflit": {"champs"}, "impossible": {"raison"}}
#: Les événements d'identifiants (`03` § 2.3) et leurs clés, comme `CLES` de `journal_identifiants.py`.
IDENTITE = {"emettre": {"id", "cles"}, "fusionner": {"id", "vers"}, "scinder": {"id", "depuis"}, "supprimer": {"id"}}


class PlanIllisible(ValueError):
    """Une option, le plan ou le registre ne se lisent pas : rien n'est fait (code 2)."""


class EcriturePartielle(RuntimeError):
    """Une panne après une première écriture (code 3) : rejouer le même plan suffit."""


def lire_plan(chemin: Path) -> dict[str, Any]:
    """Le plan, s'il a exactement la forme de `SCHEMA_PLAN` pour ce que l'écrivain lit (F17-W1) ; `PlanIllisible` sinon."""
    nom = f"{chemin.parent.name}/{chemin.name}"
    try:
        plan = json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise PlanIllisible(f"{nom} illisible : {exc}") from exc
    if not isinstance(plan, dict) or not CLES_PLAN <= set(plan) <= CLES_PLAN | {"correspondance"} or plan["v"] != 1:
        raise PlanIllisible(f"{nom} : pas la forme d’un plan d’import (v 1, clés {sorted(CLES_PLAN)})")
    for i, v in enumerate(plan["verdicts"] if isinstance(plan["verdicts"], list) else [None]):
        quoi = v.get("quoi") if isinstance(v, dict) else None
        if quoi not in FORMES or not FORMES[quoi] | {"table", "cle", "ligne"} <= set(v) or not isinstance(v["cle"], str) \
                or (quoi == "importer" and not all(isinstance(c, dict) and isinstance(c.get("champ"), str) for c in v["champs"])):
            raise PlanIllisible(f"{nom} : le verdict {i} n’a pas sa forme")
    evenements = plan["evenements"] if isinstance(plan["evenements"], list) else [None]
    if not all(isinstance(e, dict) and isinstance(e.get("type"), str) and IDENTITE.get(e["type"], set()) <= set(e)
               and all(isinstance(e[k], str) for k in IDENTITE.get(e["type"], set()) - {"cles"}) for e in evenements):
        raise PlanIllisible(f"{nom} : les événements n’ont pas leur forme")
    return plan


# --- L'étape 3 : les champs ---------------------------------------------------------------------------------------

def _ecrire(d: Donnees, t: Any) -> None:
    """F17-W6 : tout est jugé ; une panne en chemin laisse des fichiers à l'après, d'autres à l'avant (code 3)."""
    import traiter_nouveaux_episodes as tne
    from ecrire_oeuvre import aligner_sur_fiche, ecrire_oeuvre
    from requalifier_mention import ABSENT, chemin_mention, requalifier_mention
    src, mentions = d.source, d.contenu / "mentions"
    try:
        for iid, fiche in t.fiches_neuves.items():
            d.depot.ecrire_fiche(src, iid, fiche)
        if t.redirections is not None and t.redirections != d.table_redirections:
            from redirections_oeuvres import ecrire as ecrire_redirections
            ecrire_redirections(d.fichier_redirections, t.redirections)
        for mid, (mention, carte) in t.citations_neuves.items():
            if mention is not None:
                common.write_json_if_changed(chemin_mention(src, mid, mentions), mention)
            aligner_sur_fiche(src, carte, d.depot)
            common.write_json_if_changed(d.chemin_carte(mid), carte)
        d.oublier()  # R-8 : le jugement et les créations ont fini ; chaque œuvre ne change que ses propres cartes
        for iid, champs in t.oeuvres.items():
            ecrire_oeuvre(iid, champs, source_id=src, depot=d.depot)
        d.oublier()  # les cartes que `ecrire_oeuvre` vient d'écrire se relisent fraîches
        for mid, champs in t.citations.items():
            carte = d.carte(mid)
            plats = {k: v for k, v in champs.items() if k not in REQUALIFIES}
            if plats:
                m = d.mention(mid) or {}
                for doc, chemin in ((m, chemin_mention(src, mid, mentions)), *([(carte[1], carte[0])] if carte else [])):
                    for k, v in plats.items():
                        cible = doc.setdefault("sourceRef", {}) if doc is m and k in ("timestamp", "transcriptSource") else doc
                        cible.pop(k, None) if v is ABSENT else cible.update({k: v})
                    common.write_json_if_changed(chemin, doc)
            requalifies = {k: v for k, v in champs.items() if k in REQUALIFIES}
            if requalifies:
                requalifier_mention(mid, requalifies, source_id=src, auteur="lot", chemin_reco=carte[0] if carte else None,
                                    journaliser=False, dossier_mentions=mentions)
        for chemin, doc in t.documents.items():
            common.write_json_if_changed(chemin, doc)
        if t.marques:
            etat = tne.load_state(src)
            etat["finalized"] += [g for g in t.marques if g not in etat["finalized"]]
            tne.save_state(src, etat)
    except Exception as exc:  # F-1 : toute panne d'écriture, même imprévue, est un code 3 et se rejoue
        raise EcriturePartielle(f"panne pendant l’écriture ({type(exc).__name__} : {exc}) : ce qui est écrit vaut l’après ; rejouer suffit") from exc


def appliquer(plan: dict[str, Any], *, contenu: Path, source: str) -> dict[str, list[str]]:
    """L'étape 3 : chaque verdict jugé sur l'état trouvé (F17-W3, W4), puis tout écrit ; rend le résumé.
    Exige le verrou de la chaîne (`ecrire_oeuvre`, `requalifier_mention`) et `common.MENTIONS_DIR` sur `contenu`
    (`aligner_sur_fiche` y lit la mention) : la commande les pose."""
    import traiter_nouveaux_episodes as tne
    d = Donnees(contenu, source)
    marque = any(v.get("marquer") is True for v in plan["verdicts"])  # F17-W4 : l'état de la chaîne se lit s'il y a une marque
    j = Jugement(d, set(tne.load_state(source)["finalized"]) if marque else set())
    for v in plan["verdicts"]:
        j.verdict(v)
    t = j.finir()
    _ecrire(d, t)
    return t.resume


# --- L'étape 5 : les identifiants ---------------------------------------------------------------------------------

def _lire_registre(contenu: Path, journal: Path, source: str, depot: Path, environ: Mapping[str, str] | None) -> Lecture:
    """Le registre de `contenu` après le rejeu du journal de la V2 au-delà de `jusqua` (`registre_fichier.lire`, F2 ;
    PRIMP-D26) ; ses refus (IM-0 à IM-5) et l'absence suivie par Git (IM-1, RF-1) rendus en code 2."""
    try:
        lecture = lire(contenu, journal, source, depot=depot, environ=environ, emission=False)  # T1-B10 : sans RECO_REGISTRE_IDS
    except Arret as exc:
        raise PlanIllisible(str(exc)) from exc
    if lecture is None:
        raise PlanIllisible(f"registre absent ({NOM}) : PR-IMPORT l’écrit ; rien n’est rejoué")
    return lecture


def rejouer_identifiants(plan: dict[str, Any], *, contenu: Path, source: str, journal: Path, depot: Path = common.PROJECT_ROOT,
                         environ: Mapping[str, str] | None = None) -> dict[str, list[str]]:
    """L'étape 5 (F17-W5) : les événements d'identifiants du plan rejoués sur une copie du registre, puis écrits.
    Chaque identifiant nommé figure dans `rejoues` (un événement a changé l'entrée) ou dans `dejaFaits` (ID0 ; ID6 retirée par D234 : une suite sans effet hors ID0 est un arrêt).
    PRIMP-D26 (B1c) : les lignes du journal au-delà de `jusqua` sont rejouées d'abord ; le registre se réécrit avec `jusqua` = J,
    même si la publication ne change rien (IM-8), et ses événements ne vont jamais au journal de la V2."""
    lecture = _lire_registre(contenu, journal, source, depot, environ)
    reg, extra = lecture.registre, lecture.entete
    avant = reg.en_json()
    par_id: dict[str, list[dict[str, Any]]] = {}
    for e in sorted(plan["evenements"], key=lambda x: x.get("rang", 0)):
        if e["type"] in IDENTITE:
            par_id.setdefault(e["id"], []).append(e)
    resume: dict[str, list[str]] = {"rejoues": [], "dejaFaits": []}
    for i, evs in par_id.items():
        x, dernier = reg.ids.get(i), evs[-1]
        cles = [(c[0], c[1]) for e in evs if e["type"] == "emettre" for c in e["cles"]]
        if x is not None and x.etat == TRANSITIONS[dernier["type"]][1] and x.vers == dernier.get("vers") and all(c in x.cles for c in cles):
            resume["dejaFaits"].append(i)  # ID0 : une reprise
            continue
        faits = [f"{e['type']} {i}" for e in evs if _rejouer(reg, e)]
        # ID6 (D234) : plus de branche « aucun événement n'a changé l'entrée » hors ID0 : un `emettre` sur une entrée retirée arrête,
        # et les autres suites sans effet (entrée vivante avec ses clés, fusionnée vers la même cible, supprimée) sont celles d'ID0.
        resume["rejoues"] += faits
    # T1-B5 : la fiche de la V2 part avec la fusion ou la suppression rejouée, avant le registre : une coupure entre les deux se rejoue
    retraits = [(i, e[-1].get("vers")) for i, e in par_id.items() if e[-1]["type"] in ("fusionner", "supprimer")]
    try:
        effacer_retirees(contenu, source, retraits)
    except ValueError as exc:
        raise Arret(str(exc)) from exc
    if reg.en_json() != avant or lecture.rejouees:
        # F-7 : l'écriture atomique du dépôt (le `.tmp` retiré en cas de panne, les essais de Windows), en LF (F13)
        common.atomic_write_text(contenu / NOM, json.dumps({**reg.en_json(), **extra}, ensure_ascii=False, indent=1) + "\n", newline="\n")
    return resume


# --- La ligne de commande -----------------------------------------------------------------------------------------

class _Options(argparse.ArgumentParser):
    def error(self, message: str) -> None:  # type: ignore[override]
        raise PlanIllisible(f"options : {message}")


def _compte(n: int, mot: str, pluriel: str) -> str:
    return f"{n} {pluriel if n > 1 else mot}"


@contextlib.contextmanager
def _dossiers(contenu: Path, sortie: Path | None) -> Iterator[None]:
    """Les dossiers de `common` sur les données de travail le temps de la commande (`aligner_sur_fiche`, `load_state`)."""
    noms = {"CONTENT_DIR": contenu, "ITEMS_DIR": contenu / "items", "MENTIONS_DIR": contenu / "mentions",
            "RECOS_DIR": contenu / "recos", **({"OUTPUT_DIR": sortie} if sortie is not None else {})}
    avant = {n: getattr(common, n) for n in noms}
    for n, v in noms.items():
        setattr(common, n, v)
    try:
        yield
    finally:
        for n, v in avant.items():
            setattr(common, n, v)


def main(argv: list[str] | None = None) -> int:
    p = _Options(prog="importer_publication.py", description="Applique un plan d’import aux données de travail.")
    p.add_argument("--etape", required=True, choices=("champs", "identifiants"))
    p.add_argument("--plan", required=True, type=Path)
    p.add_argument("--contenu", required=True, type=Path)
    p.add_argument("--source", required=True)
    p.add_argument("--sortie-chaine", type=Path)
    p.add_argument("--registre", type=Path)
    r: dict[str, list[str]] = {}
    # T1-2 (D234) : la sortie standard ne porte que la ligne JSON que lit le port ; le journal du dépôt va sur la sortie d'erreur
    avant_journal = [(h, h.stream) for h in logging.getLogger("reco").handlers if isinstance(h, logging.StreamHandler)]
    for h, _ in avant_journal:
        h.setStream(sys.stderr)
    try:
        o = p.parse_args(argv)
        if o.etape == "identifiants" and o.registre is None:
            raise PlanIllisible("options : --registre est exigé pour l’étape identifiants")
        if o.sortie_chaine is None:  # F-10 : sans elle, les marques iraient dans l'état par défaut ; B1c : le journal aussi
            raise PlanIllisible(f"options : --sortie-chaine est exigé pour l’étape {o.etape}")
        if o.etape == "identifiants" and o.registre.resolve() != (o.contenu / NOM).resolve():  # IM-10 : `lire` lit celui-là
            raise PlanIllisible(f"options : --registre doit être {NOM} de --contenu")
        plan = lire_plan(o.plan)
        n = f"publication n° {plan['numero']}"
        with _dossiers(o.contenu, o.sortie_chaine), acquire_pipeline_lock():
            if o.etape == "champs":
                r = appliquer(plan, contenu=o.contenu, source=o.source)
                k = [len(r[x]) for x in ("ecrits", "crees", "retires", "marques")]
                texte = (f"{n} : rien à écrire, {_compte(len(r['dejaFaits']), 'déjà fait', 'déjà faits')}" if not any(k) else
                         f"{n} : {_compte(k[0], 'champ écrit', 'champs écrits')}, {_compte(k[1], 'entité créée', 'entités créées')}, "
                         f"{_compte(k[2], 'lien retiré', 'liens retirés')}, {_compte(k[3], 'épisode marqué', 'épisodes marqués')}")
            else:
                r = rejouer_identifiants(plan, contenu=o.contenu, source=o.source, journal=chemin_par_defaut())  # sous `_dossiers`
                texte = (f"{n} : {_compte(len(r['rejoues']), 'événement d’identifiant rejoué', 'événements d’identifiant rejoués')}, "
                         f"{_compte(len(r['dejaFaits']), 'déjà fait', 'déjà faits')}")
        code = 0
    except Arret as exc:
        code, texte = 1, str(exc)
    except EcriturePartielle as exc:
        code, texte = 3, str(exc)
    except LockBusy as exc:  # D226 (07v-6b) : un verrou tenu ailleurs n'est pas une donnée illisible ; le port attend
        code, texte = 4, str(exc)
    except PlanIllisible as exc:
        code, texte = 2, str(exc)
    except (OSError, ValueError) as exc:
        code, texte = 2, f"données de travail illisibles : {exc}"
    except Exception as exc:  # noqa: BLE001 : F-1, jamais une trace sans la ligne JSON que lit le port (F4) ; avant l'écriture : code 2
        code, texte = 2, f"erreur imprévue avant l’écriture ({type(exc).__name__} : {exc})"
    print(json.dumps({"fait": code == 0, "texte": texte, **r}, ensure_ascii=False))
    for h, flux in avant_journal:
        h.setStream(flux)
    return code


__all__ = ["Arret", "EcriturePartielle", "PlanIllisible", "appliquer", "cle_lien", "lire_plan", "main", "rejouer_identifiants"]

if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
