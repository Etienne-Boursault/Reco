"""bord_contenu.py — les blocs `liensMorts` et `graphies` du résumé du `/bord` (BV-4a, T8).

Rend ces deux blocs dans la forme de `validerResume` (`src/lib/bord/resume-recu.mjs`). Aucun appelant avant T9, qui les
met dans le résumé et entoure chaque appel d'un `try` (plan § 3, C3 : un bloc qui lève vaut `null`). La V1
(`tools/bord_contenu.py`, `bord_resume.py`) donne le sens ; la V2 n'a plus de `liens.json` du site : la source est le
rapport que `verifier_liens.py externes` écrit dans son dossier `--sortie`.

LES LIENS MORTS : le dernier `liens-<date>.json`
------------------------------------------------
Le plus récent se choisit par la date de son NOM, jamais par la date de modification. S'il ne se lit pas, le bloc est
`None` (« inconnu », F4, F22) : on ne retombe ni sur un rapport plus vieux ni sur une liste vide, qui passerait pour
« aucun lien mort ». Aucun rapport, un dossier absent, une forme fausse : `None` aussi, avec une ligne au journal.
Un rapport « ancien » (plus de `AGE_ANCIEN` jours de Paris) est dit par `ancien` : c'est la seule fonction qui en
décide, `bord_afaire` (T6) lit ce champ et ne recalcule rien.

PLAFONDS ET TOTAL (F8)
----------------------
Le site refuse plus de 20 liens et plus de 5 recos par lien. On rend les premiers ; `morts` (au rapport) et
`recos.total` disent le vrai nombre.

LES TEXTES (R-5, R-10, décision du 2/12/2026)
---------------------------------------------
L'adresse d'un lien mort et les titres de recos viennent du corpus : seulement coupés (`titre`), jamais filtrés, sans
quoi un « Studio.local » ferait refuser le résumé entier. La `reponse` vient d'un serveur tiers : coupée puis filtrée
(`propre`, repli « inconnue »). Le titre d'une reco est `None` quand l'appelant n'en donne pas : ce module ne balaie pas
le corpus (plan § 10, F12).

LE BOUTON « RETIRER » (Q-B4a-5, 8/12/2026 ; rallumé par BV-4b-1, T6, plan de BV-4b § 2)
--------------------------------------------------------------------------------------
Un lien n'est retirable que si l'APPELANT le permet (`retirer`, l'interrupteur `RECO_BORD_CLICS` : coupé par défaut, C6 gardée)
ET si la règle de `bord_clics.retirable` l'accepte : la même fonction que celle qui juge le clic (F2), importée, jamais recopiée.
Une adresse déjà écartée par toutes les œuvres qui la citent (`ecartees`, lue par l'appelant) n'est plus listée : le clic est fait, le lien quitte
le site à la prochaine publication approuvée ; `morts` la compte encore (F8). Les adresses écartées ne prennent pas de place dans
les `LIENS_MAX` de la liste.
La `raison` reste `None` (« raison inconnue » à la page) : le site n'accepte que `a-la-main`, `tmdb` et `sans-page`, et le texte de
`bord_clics.raison_non_retirable` ferait refuser le résumé entier. Écart au plan, noté au journal de BV-4b-1, T6.

LES GRAPHIES (R-5)
------------------
Le registre est lu par `graphies._lire()` et non par `charger()`, qui cache une panne en liste vide (F22). Un registre
absent est une mesure (`total: 0`) ; un registre qui existe sans se lire est `None`.
"""
from __future__ import annotations

import json
import logging
import re
from collections.abc import Collection, Mapping
from datetime import date, datetime
from pathlib import Path
from typing import Any

import bord_clics
import graphies
from bord_propre import propre, titre
from date_sortie import jour_a_paris

log = logging.getLogger("reco.bord_contenu")

AGE_ANCIEN = 8  # jours : le contrôle des liens tourne chaque lundi
LIENS_MAX = 20
RECOS_MAX = 5
GRAPHIES_MAX = 5
_ENTIER_MAX = 1_000_000_000  # `entier()` du site
_AGE_MAX = 10_000
_RAPPORT = re.compile(r"liens-(\d{4}-\d{2}-\d{2})\.json")


def _entier(valeur: Any) -> bool:
    return isinstance(valeur, int) and not isinstance(valeur, bool) and 0 <= valeur <= _ENTIER_MAX


def _dernier_rapport(dossier: Path) -> Path | None:
    try:
        rapports = [p for p in dossier.iterdir() if _RAPPORT.fullmatch(p.name)]
    except OSError as exc:
        log.warning("liensMorts : dossier des rapports de liens absent ou illisible (%s) : %s", dossier, exc)
        return None
    if not rapports:
        log.warning("liensMorts : aucun rapport de liens dans %s", dossier)
        return None
    return max(rapports, key=lambda p: p.name)


def _lire_rapport(chemin: Path) -> dict[str, Any]:
    """Le rapport de `verifier_liens` (sa forme `Rapport.__dict__`) ; lève `ValueError` s'il ne se lit pas ou si sa forme est fausse."""
    try:
        brut = json.loads(chemin.read_text(encoding="utf-8"))
        brut["jour"] = date.fromisoformat(brut["date"])
        morts, inconnus = brut["morts"], brut["inconnus_par_site"]
        valide = (isinstance(morts, dict) and isinstance(inconnus, dict) and isinstance(brut["nouveaux"], list)
                  and _entier(brut["vivants"]) and all(_entier(n) for n in inconnus.values())
                  and all(isinstance(m, dict) and isinstance(m.get("reponse"), str) and isinstance(m.get("recos"), list)
                          for m in morts.values()))
    except (OSError, KeyError, TypeError) as exc:  # `ValueError` (JSON, jour) passe tel quel
        raise ValueError(str(exc)) from exc
    if not valide:
        raise ValueError("forme inattendue")
    return brut


def lire_dernier_rapport(dossier: Path) -> dict[str, Any] | None:
    """Le dernier rapport de `dossier`, lu et validé, ou `None` (une ligne au journal) : l'unique lecture d'un résumé (BV-4b-1, revue, tour 1, constat 10)."""
    chemin = _dernier_rapport(dossier)
    if chemin is None:
        return None
    try:
        return _lire_rapport(chemin)
    except ValueError as exc:
        log.warning("liensMorts : rapport illisible, bloc et morts inconnus (%s) : %s", chemin.name, exc)
        return None


def morts_du_rapport(rapport: Mapping[str, Any] | None) -> dict[str, list[str]] | None:
    """`{adresse: ids des recos}` d'un rapport lu : « encore publiée » des clics `retirer-lien` (BV-4b-1, T3, constat 2).

    `None` si le rapport manque ou ne se lit pas, comme `lire_liens` : jamais une liste vide, qui dirait « aucun lien mort ».
    """
    if rapport is None:
        return None
    return {url: [i for i in mort["recos"] if isinstance(i, str) and i] for url, mort in rapport["morts"].items() if url}


def morts_du_dernier_rapport(dossier: Path) -> dict[str, list[str]] | None:
    """`morts_du_rapport` du dernier rapport de `dossier` (l'étape `bord-clics`, qui ne construit pas de résumé)."""
    return morts_du_rapport(lire_dernier_rapport(dossier))


_A_LIRE: Any = object()  # `rapport` non donné : `lire_liens` lit le dernier rapport lui-même


def lire_liens(dossier: Path, *, maintenant: datetime, titres: Mapping[str, str] | None = None, retirer: bool = False,
               ecartees: Collection[str] = (), portees: Collection[str] = (), rapport: Any = _A_LIRE) -> dict[str, Any] | None:
    """Le bloc `liensMorts` du dernier rapport de `dossier`, ou `None` s'il manque ou ne se lit pas.

    `titres` : `{id de reco: titre}` donné par l'appelant, pour les recos de la liste rendue (un titre absent vaut `None`).
    `retirer` : l'interrupteur des clics est allumé (les boutons sont permis) ; `ecartees` : les adresses du rapport que
    `morts_du_dernier_rapport` donne et qu'une carte prise a déjà écartées, absentes de la liste mais comptées dans `morts` ;
    `portees` : celles qu'une carte prise porte, que la règle du bouton exige (constat 11).
    `rapport` : le rapport que l'appelant a déjà lu (`lire_dernier_rapport`, `None` s'il ne se lit pas) : un résumé le lit une
    seule fois, pour ses morts et pour ce bloc, d'où un seul avertissement par panne (revue de BV-4b-1, tour 1, constat 10).
    """
    if rapport is _A_LIRE:
        rapport = lire_dernier_rapport(dossier)
    if rapport is None:
        return None
    titres = titres or {}
    # Jours de Paris, comme les sorties ; un rapport daté de demain (horloge en retard) vaut 0 jour.
    age = max(0, min((jour_a_paris(maintenant) - rapport["jour"]).days, _AGE_MAX))
    liste = []
    for url, mort in [(u, m) for u, m in rapport["morts"].items() if u and u not in ecartees][:LIENS_MAX]:
        ids = [i for i in mort["recos"] if isinstance(i, str) and i]
        liste.append({
            "url": titre(url, 500), "reponse": propre(mort["reponse"], 60, "inconnue"),
            "retirable": retirer and bord_clics.retirable(url, ids, portees), "raison": None,
            "recos": {"liste": [{"id": titre(i, 120), "titre": titre(titres.get(i), 200)} for i in ids[:RECOS_MAX]],
                      "total": len(ids)}})
    return {"date": rapport["jour"].isoformat(), "age": age, "ancien": age > AGE_ANCIEN, "morts": len(rapport["morts"]),
            "nouveaux": len(rapport["nouveaux"]), "inconnus": sum(rapport["inconnus_par_site"].values()),
            "vivants": rapport["vivants"], "liste": liste}


def lire_graphies() -> dict[str, Any] | None:
    """Le bloc `graphies` du registre ; les 5 les plus vues, à égalité par ordre alphabétique ; `None` si le registre ne se lit pas."""
    try:
        entrees, ecartees = graphies._lire()
    except graphies.RegistreIllisible as exc:
        log.warning("graphies : registre illisible, bloc inconnu : %s", exc)
        return None
    plus_vues = sorted(entrees, key=lambda e: (-e["vu"], e["fausse"]))[:GRAPHIES_MAX]
    return {"total": len(entrees), "ecartees": len(ecartees),
            "plusVues": [{"fausse": titre(e["fausse"], 200), "juste": titre(e["juste"], 200), "vu": min(e["vu"], _ENTIER_MAX)}
                         for e in plus_vues]}
