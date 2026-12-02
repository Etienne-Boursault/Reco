"""bord_actions.py — appliquer les clics de l'éditeur reçus du tableau de bord du site.

Décision du 2026-12-01 (tableau de bord sur le site) : l'éditeur clique sur le site, la chaîne reçoit le clic dans
la réponse de son envoi (`bord_envoi`, fichier `actions-recues.json`) et l'applique ici, au passage suivant. Chaque
clic reçoit son issue dans ce fichier (`etat` : `appliquee`, `pr-ouverte` ou `refusee`, avec `raison` et `pr`) ; le
résumé suivant la rend au site.

LES DEUX ACTIONS
----------------
- `youtube-fait` (cible : le guid d'un des trois derniers épisodes publiés) coche le commentaire YouTube
  (`bord_reseaux.cocher`, sous son verrou) ;
- `retirer-lien` (cible : l'adresse d'un lien mort). Décision du 2026-12-02 : la clé de /audience suffit à forger un
  résumé, donc la chaîne ne retire QUE ce que sa propre liste de liens morts (`liens.json`, écrite par
  `verifier_liens`) cite ; sinon, refusé. Une adresse que le résumé ne propose pas à retirer (`customLinks`,
  `watchProviders` : `bord_contenu.jugement_du_lien`, la même fonction) est refusée avec sa phrase ; une adresse qui n'est pas retirable sans raison
  (aucune reco citée ne la porte dans ses `links`, ou la reco est illisible) est refusée aussi, « introuvable ».
  Les recos se retrouvent par leur `id` (`bord_contenu.recos_par_id`, une table par passage) : le nom d'un fichier
  n'est pas l'id de la reco. L'adresse est retirée des `links` de chaque reco que cette liste cite,
  par la fonction commune `review_routes_reco.retirer_lien` (la route de la relecture l'appelle aussi), sur une
  copie d'`origin/main` (`branche_de_contenu.publier_branche`), jamais dans le clone vivant. Une seule branche
  `contenu/liens-retires-<instant>` par passage regroupe tous les clics du passage.

CE QUI RESTE À FAIRE, ET CE QUI EST DIT
---------------------------------------
- Une adresse absente des `links` sur `origin/main` est « introuvable », jamais « déjà fait » : une PR fusionnée
  et un clic refait au même résultat (le site renvoie un clic dont la cible reste proposée) se lisent pareil.
- Une reco modifiée dans le clone (l'éditeur la relit) est remise au passage suivant : sa PR ferait échouer le
  `pull --ff-only` de la chaîne. Le clic entier attend (`etat` reste `null`) ; les autres passent.
- Une poussée ratée ne perd rien : les clics restent à faire, le code de sortie est 1.
- Un clic déjà décidé et pas encore dit au site n'est pas rejoué ; un clic rendu par le site (déjà dit, revenu en
  attente) se vérifie sur l'état réel : la case déjà cochée l'est de nouveau sans changer de date, l'adresse déjà
  retirée est « introuvable ». Un type inconnu est refusé.
- Une liste de liens morts ou un fichier de clics illisibles ne décident rien (F22) : « inconnu » n'est pas « absent ».

CODES DE SORTIE
---------------
0 : les clics à faire sont décidés ou remis ; 3 : aucun clic à faire ; 1 : une panne a laissé des clics à faire
(fichier de clics, liste des liens morts ou état de la chaîne illisibles, case YouTube non écrite, git, poussée,
écriture de l'issue).

shortcut : une seule poussée par passage ; l'attente du verrou de `cocher` et le délai de git sont ceux de leurs
modules. Un passage qui tombe entre la poussée et l'écriture des issues rejoue ses clics : ils se lisent alors
« introuvable » une fois la PR fusionnée, ou ouvrent une seconde branche tant qu'elle ne l'est pas.
"""
from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NamedTuple

import bord_contenu
import bord_envoi
import bord_reseaux
import common
import review_render_page
from branche_de_contenu import publier_branche
from common import log, write_json_if_changed
from publication import ErreurGit, Git
from review_routes_reco import retirer_lien

RECOS_REL = "src/content/recos"
BASE_BRANCHE = "contenu/liens-retires-"
_FICHIER = "actions-recues.json"
_INTROUVABLE = "adresse introuvable dans les recos citées (ou reco illisible)"


class Decision(NamedTuple):
    etat: str
    raison: str | None = None
    pr: str | None = None


def _youtube(source: str, action: dict[str, Any], maintenant: datetime) -> Decision | None:
    """La case cochée ; `None` (remise) si l'état de la chaîne ou le fichier des cases est illisible ou verrouillé."""
    etat = review_render_page._pipeline_state(source)
    if etat is None:  # illisible (ou jamais écrit) : « inconnu » n'est pas « hors des derniers publiés » (F22)
        log.warning("bord : état de la chaîne illisible, le clic YouTube reste à faire")
        return None
    try:
        bord_reseaux.cocher(etat, str(action.get("cible") or ""), "youtube", True, maintenant=maintenant)
    except ValueError:
        return Decision("refusee", "épisode hors des derniers publiés")
    except (bord_reseaux.EtatIllisible, OSError) as exc:
        log.warning("bord : case YouTube non cochée (%s), le clic reste à faire", type(exc).__name__)
        return None
    return Decision("appliquee")


def _morts_de_la_chaine(maintenant: datetime) -> dict[str, list[str]] | None:
    """`{adresse: ids des recos}` de la liste des liens morts que la chaîne a établie ; `None` si illisible."""
    liens = bord_contenu._liens(maintenant)
    if liens is None:
        return None
    return {m["url"]: [r for r in m["recos"] if isinstance(r, str)] for m in liens["liste"]}


def _retirer_dans(table: Mapping[str, Path], url: str, ids: list[str]) -> tuple[int, bool]:
    """Retire `url` des recos `ids` de la copie (`table` : id → fichier) ; `(recos changées, une reco illisible ?)`."""
    changees, illisible = 0, False
    for id_ in ids:
        chemin = table.get(id_)
        if chemin is None:
            continue
        try:
            nouvelle = retirer_lien(common.read_json(chemin), url)
        except (OSError, ValueError, AttributeError):  # JSON faux, ou pas un objet
            illisible = True
            continue
        if nouvelle is not None:
            write_json_if_changed(chemin, nouvelle)
            changees += 1
    return changees, illisible


def _retirer(racine: Path, source: str, clics: list[dict[str, Any]], decisions: dict[str, Decision],
             maintenant: datetime, env: Mapping[str, str], publier: Callable[..., Any],
             poster: Callable[..., dict[str, Any]] | None) -> int:
    """Les clics `retirer-lien` : leurs décisions s'ajoutent à `decisions` ; le code de sortie."""
    morts = _morts_de_la_chaine(maintenant)
    if morts is None:
        log.warning("bord : liens.json illisible, les clics de retrait restent à faire")
        return 1
    valables = []
    for clic in clics:
        if str(clic.get("cible")) in morts:
            valables.append(clic)
        else:
            decisions[clic["id"]] = Decision("refusee", "adresse absente de la liste des liens morts")
    git = Git(racine)
    try:
        git._git("fetch", "origin")
        changees = set(git._git("diff", "--name-only", "-z", "HEAD").split("\0"))
    except ErreurGit as exc:
        log.warning("bord : git indisponible, les clics de retrait restent à faire : %s", exc)
        return 1
    dossier_recos = racine / RECOS_REL / source
    table = bord_contenu.recos_par_id(dossier_recos)  # une fois par passage : le nom n'est pas l'id
    incomplete = not dossier_recos.is_dir() or len(table) < sum(1 for _ in dossier_recos.rglob("*.json"))
    a_faire = []
    for clic in valables:
        # Un clic dont une reco est en cours de modification dans le clone attend le passage suivant, en entier.
        if any(table[r].relative_to(racine).as_posix() in changees for r in morts[clic["cible"]] if r in table):
            continue
        # Une reco citée absente de la table alors qu'un fichier du dossier n'a pas pu y entrer (abîmé, en cours
        # d'écriture) : elle est peut-être celle-là, le clic attend le passage suivant au lieu d'être refusé pour de
        # bon (F22). Avec une table complète, un id inconnu reste refusé.
        if incomplete and not all(r in table for r in morts[clic["cible"]]):
            continue
        # Le même jugement que le résumé : un lien hors des `links` n'a pas de bouton, un clic forgé n'en a pas plus.
        retirable, raison = bord_contenu.jugement_du_lien(table, clic["cible"], morts[clic["cible"]])
        if retirable:
            a_faire.append(clic)
        else:
            decisions[clic["id"]] = Decision("refusee", bord_contenu.RAISONS.get(raison or "", _INTROUVABLE))
    if not a_faire:
        return 0
    urls = list(dict.fromkeys(c["cible"] for c in a_faire))
    bilan: dict[str, tuple[int, bool]] = {}

    def ecrire(arbre: Path) -> None:
        recos = bord_contenu.recos_par_id(arbre / RECOS_REL / source)
        for url in urls:
            bilan[url] = _retirer_dans(recos, url, morts[url])

    titre = f"contenu: liens morts retirés ({len(urls)} adresse{'s' if len(urls) > 1 else ''})"
    corps = ("Liens morts retirés des recos sur demande de l'éditeur, depuis le tableau de bord (décision du "
             "2026-12-01) :\n" + "\n".join(f"- {u} ({', '.join(morts[u])})" for u in urls)
             + "\n\nChaque adresse retirée est notée dans `linksRejected` : elle ne reviendra pas. À relire "
             "avant de fusionner.")
    base = BASE_BRANCHE + maintenant.astimezone(UTC).strftime("%Y%m%d-%H%M%S")
    try:
        resultat = publier(racine, base, ecrire, titre, titre=titre, corps=corps,
                           jeton=env.get("RECO_GITHUB_TOKEN", ""), poster=poster)
    except Exception as exc:  # noqa: BLE001 — rien n'est décidé : les clics reprennent au passage suivant.
        log.error("bord : branche des liens retirés impossible (%s : %s)", type(exc).__name__, str(exc)[:200])
        return 1
    for avert in getattr(resultat, "avertissements", ()):
        log.warning("bord : %s", avert)
    for clic in a_faire:
        changees_n, illisible = bilan.get(clic["cible"], (0, False))
        if changees_n and resultat is not None:
            lien = resultat.lien if resultat.lien.startswith("https://") and len(resultat.lien) <= 500 else None
            decisions[clic["id"]] = Decision(
                "pr-ouverte", None if resultat.pr_ouverte else "branche poussée, PR à ouvrir", lien)
        else:
            decisions[clic["id"]] = Decision("refusee", "reco illisible" if illisible else "introuvable")
    return 0


def _noter(decisions: dict[str, Decision]) -> bool:
    """Écrit les issues dans `actions-recues.json` (relu juste avant) ; `False` si impossible."""
    recues = bord_envoi._lire_recues()
    if recues is None:
        return False
    for action in recues:
        decision = decisions.get(action["id"])
        if decision and action.get("etat") is None:
            action.update(etat=decision.etat, raison=decision.raison, pr=decision.pr)
    try:
        bord_envoi._ecrire(_FICHIER, {"actions": recues})
    except OSError as exc:
        log.warning("bord : issues des clics impossibles à écrire (%s)", type(exc).__name__)
        return False
    return True


def appliquer(racine: Path | None = None, *, source: str = "un-bon-moment", maintenant: datetime | None = None,
              env: Mapping[str, str] = os.environ, publier: Callable[..., Any] = publier_branche,
              poster: Callable[..., dict[str, Any]] | None = None) -> int:
    """Applique les clics à faire ; le code de sortie (voir plus haut)."""
    racine = Path(racine or common.PROJECT_ROOT)
    maintenant = maintenant or datetime.now(UTC)
    recues = bord_envoi._lire_recues()
    if recues is None:
        return 1
    a_faire = [a for a in recues if a.get("etat") is None and not a.get("envoyee")]
    if not a_faire:
        return 3
    decisions: dict[str, Decision] = {}
    retraits = []
    remis = False  # un clic YouTube laissé à faire (état ou cases illisibles, verrou pris) : code 1
    for action in a_faire:
        if action.get("type") == "youtube-fait":
            decision = _youtube(source, action, maintenant)
            if decision:
                decisions[action["id"]] = decision
            else:
                remis = True
        elif action.get("type") == "retirer-lien":
            retraits.append(action)
        else:
            decisions[action["id"]] = Decision("refusee", "action inconnue")
    code = _retirer(racine, source, retraits, decisions, maintenant, env, publier, poster) if retraits else 0
    if remis:
        code = 1
    if decisions and not _noter(decisions):
        code = 1
    return code


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Applique les clics de l'éditeur reçus du tableau de bord.")
    parser.add_argument("--source", default="un-bon-moment")
    return appliquer(source=parser.parse_args(argv).source)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
