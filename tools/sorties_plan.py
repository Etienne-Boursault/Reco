"""Plan du jour de la relance des sorties annoncées : qui relancer, ce qu'on retient, ce qu'on dit.

Décision « R4 B », 27/11/2026 : la chaîne relance chaque jour, du jour de la sortie à J+30,
la recherche de liens des cartes dont l'éditeur a noté `releaseDate`.

Repris de la V1 le 8/12/2026 (R4b-T1) avec deux écarts voulus. Pas de git : la V2 n'ouvre
aucune PR de contenu, et « Q2 A » (7/12/2026) veut que les liens trouvés s'écrivent
directement sur la carte, puis sur l'œuvre ; l'approbation de l'écran « Publier » tient le rôle
de la fusion. Disparaissent donc la proposition en attente, la carte « modifiée, sautée » et
`propositions` ; l'état du § 5.3 du plan des reprises les remplace par `ajoutees`,
`identifiants` et `annonces`.

PUR : ni réseau, ni git, ni horloge. La date du jour, les cartes et l'état sont passés en
paramètres par `sorties_annoncees.py`. Les fonctions de l'état rendent un état neuf et ne
modifient jamais leur argument ; la seule écriture sur disque est `ecrire_etat` (`.tmp` puis
`os.replace`), et la seule lecture `lire_etat`.

Règles qui ne se devinent pas :
- Les adresses déjà écrites par la relance (`ajoutees`) ne reviennent jamais, même si
  l'éditeur les a retirées de la carte. Elles se comparent par `cle_sure` (F11), jamais par
  le texte. Une adresse sans clé (vide, pas un texte) n'est jamais proposée.
- Le signal ⏳ ne vaut que pour une carte relancée au moins une fois : une date vieille de
  deux ans, jamais relancée, ne dit rien (remarque 5). Il ne part pas non plus si la relance
  a écrit un lien (`ajoutees`), ni si l'éditeur en a posé un à la main depuis la première
  relance : l'état garde les adresses de la carte à sa première relance (`liens_au_depart`).
- Un message ne se marque envoyé (`noter_signal`, `noter_annonce_envoyee`) qu'après son
  envoi : un envoi raté est retenté au passage suivant. Le message 🗓️ attend dans `annonces`.
- Un état illisible arrête l'étape sans réécriture (famille F22) : `EtatIllisible`. Une clé
  inconnue (`propositions` d'un état de la V1) est gardée telle quelle.
"""
from __future__ import annotations

import copy
import json
import urllib.parse
from collections.abc import Callable, Iterable, Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any

from common import atomic_write_text
from date_sortie import (
    DateSortieInvalide,
    analyser_date_sortie,
    dans_la_fenetre,
    fenetre_fermee,
    type_servi,
)
from liens_fusion import cle_sure


class EtatIllisible(Exception):
    """Le fichier d'état existe mais n'a pas la forme attendue : on ne le réécrit pas."""


def cle_de(doc: dict[str, Any]) -> str:
    return f"{doc.get('sourceId', '')}/{doc.get('id', '')}"


def _sortie(doc: dict[str, Any]) -> date | None:
    """La date de sortie d'une carte relançable (validée, type servi, date valide), sinon None."""
    if doc.get("status") != "validated" or not type_servi(doc.get("types") or []):
        return None
    try:
        return analyser_date_sortie(doc.get("releaseDate"))
    except DateSortieInvalide:
        return None


def en_fenetre(doc: dict[str, Any], aujourdhui: date) -> bool:
    """La carte est relançable et sa fenêtre (J à J+30) est ouverte aujourd'hui."""
    sortie = _sortie(doc)
    return sortie is not None and dans_la_fenetre(sortie, aujourdhui)


def plan_du_jour(recos: Iterable[dict[str, Any]], aujourdhui: date) -> list[dict[str, Any]]:
    """Les cartes à relancer aujourd'hui : celles dont la fenêtre est ouverte."""
    return [doc for doc in recos if en_fenetre(doc, aujourdhui)]


def sabliers(recos: Iterable[dict[str, Any]], aujourdhui: date,
             etat: dict[str, Any]) -> list[dict[str, Any]]:
    """Cartes relancées au moins une fois, sans lien écrit, dont la fenêtre est fermée, pas encore signalées."""
    resultat = []
    for doc in recos:
        cle = cle_de(doc)
        sortie = _sortie(doc)
        if (sortie is not None and fenetre_fermee(sortie, aujourdhui)
                and cle in etat["relancees"] and cle not in etat["ajoutees"]
                and not deja_signale(etat, "sablier", cle) and not _lien_pose_a_la_main(doc, etat)):
            resultat.append(doc)
    return resultat


def _lien_pose_a_la_main(doc: dict[str, Any], etat: dict[str, Any]) -> bool:
    """La carte porte une adresse qu'elle n'avait pas à sa première relance."""
    depart = etat["liens_au_depart"].get(cle_de(doc))
    if depart is None:  # état d'avant la correction : on ne sait pas
        return False
    # F11, par clé. raccourci : sans le contexte de l'œuvre (poignée, chaîne YouTube), deux formes d'une même
    # chaîne comptent pour deux et le ⏳ se tait à tort ; à reprendre si un ⏳ manque sur un lien YouTube.
    cles = {cle_sure(a, None) for a in depart}
    return any(cle_sure(a, None) not in cles for a in _adresses(doc))


def _adresses(doc: dict[str, Any]) -> list[str]:
    return [lien["url"] for lien in doc.get("links") or []
            if isinstance(lien, dict) and lien.get("url")]


# --- l'état -----------------------------------------------------------------------

def etat_vide() -> dict[str, Any]:
    """`dernier_jour` : AAAA-MM-JJ du dernier passage ; `relancees` : clés cherchées au moins une
    fois ; `liens_au_depart` : clé -> adresses de la carte à sa première relance ; `ajoutees` :
    clé -> adresses écrites par la relance (cumulées, jamais retirées) ; `identifiants` : clé ->
    `externalIds` déjà écrits ; `annonces` : clé -> message 🗓️ pas encore parti ; `signaux` :
    « genre:clé » déjà envoyés ; `erreurs` : clé -> dernière panne."""
    return {"dernier_jour": None, "relancees": [], "liens_au_depart": {}, "ajoutees": {},
            "identifiants": {}, "annonces": {}, "signaux": [], "erreurs": {}}


def _liste_de_textes(valeur: Any) -> bool:
    return isinstance(valeur, list) and all(isinstance(v, str) for v in valeur)


def _table(valeur: Any, forme_ok: Any) -> bool:
    return isinstance(valeur, dict) and all(forme_ok(v) for v in valeur.values())


def _forme_ok(etat: dict[str, Any]) -> bool:
    return (
        (etat["dernier_jour"] is None or isinstance(etat["dernier_jour"], str))
        and _liste_de_textes(etat["relancees"]) and _liste_de_textes(etat["signaux"])
        and _table(etat["liens_au_depart"], _liste_de_textes)
        and _table(etat["ajoutees"], _liste_de_textes)
        and _table(etat["identifiants"], lambda v: isinstance(v, dict))
        and _table(etat["annonces"], lambda v: isinstance(v, str))
        and _table(etat["erreurs"], lambda v: isinstance(v, str)))


def lire_etat(chemin: Path) -> dict[str, Any]:
    """Un fichier absent donne l'état vide ; un fichier de forme fausse lève `EtatIllisible`."""
    try:
        brut = json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return etat_vide()
    except (OSError, ValueError) as exc:  # JSON faux, UTF-8 faux, lecture refusée
        raise EtatIllisible(f"{chemin} : {exc}") from exc
    if not isinstance(brut, dict):
        raise EtatIllisible(f"{chemin} : un objet JSON était attendu")
    etat = {**etat_vide(), **brut}
    if not _forme_ok(etat):
        raise EtatIllisible(f"{chemin} : forme inattendue")
    return etat


def ecrire_etat(chemin: Path, etat: dict[str, Any]) -> None:
    """Écrit l'état en JSON lisible : `.tmp` puis `os.replace`, jamais de fichier tronqué."""
    # `newline="\n"` : un fichier de données que Linux relit aussi (F13, R4b revue 1)
    atomic_write_text(chemin, json.dumps(etat, ensure_ascii=False, indent=2, sort_keys=True) + "\n", newline="\n")


def noter_jour(etat: dict[str, Any], aujourdhui: date) -> dict[str, Any]:
    neuf = copy.deepcopy(etat)
    neuf["dernier_jour"] = aujourdhui.isoformat()
    return neuf


def jour_deja_traite(etat: dict[str, Any], aujourdhui: date) -> bool:
    return etat["dernier_jour"] == aujourdhui.isoformat()


def noter_relance(etat: dict[str, Any], cles: Iterable[str],
                  liens: Mapping[str, Iterable[str]] | None = None) -> dict[str, Any]:
    """Note les cartes cherchées ; `liens` (clé -> adresses de la carte) n'est gardé qu'à la première relance."""
    neuf = copy.deepcopy(etat)
    for cle, adresses in (liens or {}).items():
        if cle not in neuf["relancees"]:
            neuf["liens_au_depart"][cle] = sorted(set(adresses))
    neuf["relancees"] = sorted(set(neuf["relancees"]) | set(cles))
    return neuf


def _sans_deja_vues(vues: set[str | None], adresses: Iterable[str],
                    contexte: Mapping[str, Any] | None) -> list[str]:
    """Les adresses dont la clé (`cle_sure`, F11) n'est pas dans `vues` ni plus haut dans la liste.

    Une adresse sans clé n'est jamais gardée : on n'écrit pas ce qu'on ne sait pas comparer."""
    gardees = []
    for adresse in adresses:
        cle = cle_sure(adresse, contexte)
        if cle is not None and cle not in vues:
            vues.add(cle)
            gardees.append(adresse)
    return gardees


def adresses_nouvelles(etat: dict[str, Any], cle: str, adresses: Iterable[str],
                       contexte: Mapping[str, Any] | None = None) -> list[str]:
    """Les adresses trouvées que la relance n'a encore jamais écrites pour cette carte (C4).

    `contexte` est celui de l'œuvre (poignée, chaîne YouTube) que `cle_sure` demande."""
    vues = {cle_sure(a, contexte) for a in etat["ajoutees"].get(cle, [])}
    return _sans_deja_vues(vues, adresses, contexte)


def noter_ajout(etat: dict[str, Any], cle: str, adresses: Iterable[str],
                externes: Mapping[str, Any] | None = None, annonce: str | None = None,
                contexte: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """Note ce que la relance vient d'écrire : adresses (cumulées, jamais retirées),
    `externalIds` (fusionnés) et, s'il n'est pas encore parti, le message 🗓️ (`annonces`),
    retenté au passage suivant."""
    neuf = copy.deepcopy(etat)
    anciennes = neuf["ajoutees"].get(cle, [])
    cumul = anciennes + _sans_deja_vues({cle_sure(a, contexte) for a in anciennes}, adresses, contexte)
    if cumul:  # sans adresse écrite, la carte n'est pas « pourvue » : le ⏳ reste possible
        neuf["ajoutees"][cle] = cumul
    if externes:
        neuf["identifiants"][cle] = {**neuf["identifiants"].get(cle, {}), **externes}
    if annonce is not None:
        neuf["annonces"][cle] = annonce
    return neuf


def identifiants_deja_ecrits(etat: dict[str, Any], cle: str) -> dict[str, Any]:
    """Les `externalIds` que la relance a déjà écrits pour cette carte."""
    return dict(etat["identifiants"].get(cle, {}))


def annonces_en_attente(etat: dict[str, Any]) -> dict[str, str]:
    """Clé -> message 🗓️ qui n'est pas encore parti."""
    return dict(etat["annonces"])


def noter_annonce_envoyee(etat: dict[str, Any], cle: str) -> dict[str, Any]:
    """Le message 🗓️ de cette clé est parti : plus rien à retenter."""
    neuf = copy.deepcopy(etat)
    neuf["annonces"].pop(cle, None)
    return neuf


def deja_signale(etat: dict[str, Any], genre: str, cle: str) -> bool:
    return f"{genre}:{cle}" in etat["signaux"]


def noter_signal(etat: dict[str, Any], genre: str, cle: str) -> dict[str, Any]:
    neuf = copy.deepcopy(etat)
    if not deja_signale(neuf, genre, cle):
        neuf["signaux"].append(f"{genre}:{cle}")
    return neuf


def noter_erreur(etat: dict[str, Any], cle: str, message: str) -> tuple[dict[str, Any], bool]:
    """Note la panne ; le booléen dit si c'est la première pour cette clé (donc à signaler)."""
    neuf = copy.deepcopy(etat)
    premiere = not en_erreur(neuf, cle)
    neuf["erreurs"][cle] = message
    return neuf, premiere


def en_erreur(etat: dict[str, Any], cle: str) -> bool:
    """La panne de cette clé est déjà notée (donc déjà signalée : `_panne` ne la note qu'une fois parti le message)."""
    return cle in etat["erreurs"]


def effacer_erreur(etat: dict[str, Any], cle: str) -> dict[str, Any]:
    neuf = copy.deepcopy(etat)
    neuf["erreurs"].pop(cle, None)
    return neuf


def effacer_signaux(etat: dict[str, Any], genre: str) -> dict[str, Any]:
    """Oublie les signaux d'un genre : une alerte remise à zéro se redit si la cause revient."""
    neuf = copy.deepcopy(etat)
    neuf["signaux"] = [s for s in neuf["signaux"] if not s.startswith(f"{genre}:")]
    return neuf


def effacer_perimes(etat: dict[str, Any], plan: Iterable[dict[str, Any]]) -> dict[str, Any]:
    """Efface les pannes `carte <clé>` et `réunion <clé>` d'une carte qui n'est plus à relancer : sa fenêtre
    s'est fermée, et plus aucun passage ne les effacerait."""
    cles = {cle_de(doc) for doc in plan}
    neuf = copy.deepcopy(etat)
    neuf["erreurs"] = {e: m for e, m in neuf["erreurs"].items()
                       if not e.startswith(("carte ", "réunion ")) or e.split(" ", 1)[1] in cles}
    return neuf


# --- les messages Matrix ---------------------------------------------------------------

def _jj_mm(doc: dict[str, Any]) -> str:
    return analyser_date_sortie(doc["releaseDate"]).strftime("%d/%m")


def libelles(doc: dict[str, Any], nouvelles: Iterable[str], contexte: Mapping[str, Any] | None) -> list[str]:
    """Le libellé de chaque adresse nouvelle, cherché par clé (F11) : le premier lien de la carte de même clé,
    comme `adresses_nouvelles` ne garde que la première adresse d'une clé. Deux entrées régionales de même
    clé (`fusionner_selon_regles` indexe par clé et région) comptent donc pour une seule, comme les nouvelles."""
    par_cle: dict[str, str] = {}
    for lien in doc.get("links") or []:
        cle = cle_sure(lien.get("url"), contexte) if isinstance(lien, dict) else None
        if cle is not None:
            par_cle.setdefault(cle, str(lien.get("label")))
    return [par_cle[cle] for cle in (cle_sure(u, contexte) for u in nouvelles) if cle in par_cle]


def message_trouvaille(doc: dict[str, Any], labels: list[str], review_url: str) -> str:
    """Le message 🗓️ : ce que la relance a écrit, et où retrouver la carte.

    La carte se désigne comme les autres messages de la chaîne : la page de son épisode
    (`/ep?guid=`) ; sans `episodeGuid`, le titre et la clé suffisent."""
    n = len(labels)
    trouves = "1 lien trouvé" if n == 1 else f"{n} liens trouvés"
    ecrits = "écrit" if n == 1 else "écrits"
    texte = (f"🗓️ « {doc['title']} » : {trouves} après sa sortie du {_jj_mm(doc)} "
             f"({', '.join(labels)}), {ecrits} sur la carte et sur l'œuvre. Ils apparaîtront sur "
             "l'écran « Publier » au prochain lot ; à retirer en relecture s'ils sont faux.\n"
             f"Carte : {cle_de(doc)}")
    guid = doc.get("episodeGuid")
    if isinstance(guid, str) and guid:
        texte += f"\n{review_url.rstrip('/')}/ep?guid={urllib.parse.quote(guid, safe='')}"
    return texte


def message_sablier(doc: dict[str, Any]) -> str:
    return (f"⏳ « {doc['title']} » : sortie annoncée le {_jj_mm(doc)}, aucun lien trouvé en "
            "30 jours. La relance s'arrête ; les liens se posent à la main si besoin.")


def message_panne(cle: str, message: str) -> str:
    return f"⚠️ Relance des sorties annoncées, {cle} : {message}"


def surveiller(passes: Sequence[tuple[str, Callable[[str, set[str]], Any]]],
               pannes: dict[str, str]) -> list[tuple[str, Callable[[str, set[str]], Any]]]:
    """Mêmes passes, qui notent leur panne avant de la relancer (la copie la journalise et passe)."""
    def envelopper(nom: str, passe: Callable[[str, set[str]], Any]) -> Callable[[str, set[str]], Any]:
        def appel(source: str, ids: set[str]) -> Any:
            try:
                return passe(source, ids)
            except Exception as exc:
                pannes[nom] = f"{type(exc).__name__}: {str(exc)[:160]}"
                raise
        return appel
    return [(nom, envelopper(nom, passe)) for nom, passe in passes]


def signaler_panne(etat: dict[str, Any], cle: str, message: str, envoyer: Callable[[str], bool]) -> dict[str, Any]:
    """Note la panne et la signale une seule fois par clé : un message qui n'est pas parti ne la
    marque pas signalée, le passage suivant le renvoie."""
    neuf, premiere = noter_erreur(etat, cle, message)
    if not premiere or envoyer(message_panne(cle, message)):
        return neuf
    return etat


def signaler_illisibles(etat: dict[str, Any], illisibles: list[tuple[str, str]],
                        envoyer: Callable[[str], bool]) -> dict[str, Any]:
    """Une carte illisible est signalée une fois, jusqu'à ce qu'elle se relise."""
    for cle, motif in illisibles:
        etat = signaler_panne(etat, f"reco {cle}", motif, envoyer)
    noms = {f"reco {cle}" for cle, _ in illisibles}
    for cle in [c for c in etat["erreurs"] if c.startswith("reco ") and c not in noms]:
        etat = effacer_erreur(etat, cle)
    return etat
