"""
finalisation_message.py — ce que la finalisation raconte à l'éditeur.

Sorti de `traiter_nouveaux_episodes.py` le 2026-09-25 (règle des 500 lignes par
fichier) : l'intérêt de l'étape `finaliser` n'est pas de poser des liens, c'est
de dire ce qu'il reste à faire à la main. Cette logique mérite son fichier et
ses tests.

Les passes complémentaires (TMDB, fiches vidéo) passent par `Passe` plutôt que
par des paires d'arguments `xxx` / `panne_xxx` : il y en a eu une, puis deux, et
`enrich_creators` attend son tour. Chacune dit ce qu'elle a servi, ou pourquoi
elle n'a rien pu faire.
"""
from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any

from rattachement_choix import MARQUE_DATE
from sources_liens import RAISONS_PAR_TYPE, raison_du_rejet

#: Au-delà, le message Matrix devient illisible ; le détail reste sur la page.
MAX_RESTES = 15
HORS_PERIMETRE = "aucun outil automatique pour ce type"
NON_CHERCHEE = "non cherché cette fois : source indisponible, ou refus de moins de 30 jours"


@dataclass(frozen=True)
class Passe:
    """Résultat d'une passe complémentaire, pour le message.

    Deux libellés, parce que les deux phrases ne se lisent pas pareil :
    `unite` se compte (« 2 fiche(s) TMDB. »), `nom` s'annonce en panne
    (« ⚠️ TMDB indisponible : … »). `panne` non vide signifie que la passe n'a
    pas pu tourner : l'épisode a tout de même ses œuvres et ses mentions.
    """

    nom: str
    unite: str
    servies: frozenset[str] = field(default_factory=frozenset)
    panne: str = ""
    #: Les cartes que la passe a vraiment recherchées, (type, identifiant) (R3) ; même en panne, celles d'avant.
    cherchees: frozenset[tuple[str, str]] = field(default_factory=frozenset)


def restes(rapport: Any, recos: list[dict[str, Any]],
           servies: frozenset[str] | set[str] = frozenset(),
           cherchees: frozenset[tuple[str, str]] | set[tuple[str, str]] = frozenset()) -> list[str]:
    """Ce qui reste à la main : une reco affichée sans aucun lien.

    Deux sources concordantes, et non une seule : le fichier relu du disque, et
    le rapport de la passe. Une reco que la passe vient de servir n'a rien à
    faire dans la liste, même si la relecture du disque la donnait encore nue.
    """
    verdicts = {c.reco_id: c for c in rapport.outcomes}
    lignes = []
    for reco in recos:
        reco_id = reco.get("id")
        verdict = verdicts.get(reco_id)
        if reco.get("links") or reco.get("status") == "discarded":
            continue
        if verdict is not None and verdict.links:
            continue
        if reco_id in servies or reco.get("watchProviders"):
            continue
        types = "/".join(reco.get("types") or []) or "?"
        # R8 : un type que la passe groupée a cherché dit qu'il a été cherché, sans lien sûr. R3 (mesure du 14/12) :
        # seulement si elle l'a cherché ; une carte passée sur une panne, une clé absente ou un précédent ne l'a pas été.
        # Revue du tour 2 (14/12) : sous ce type-là ; une carte podcast et vidéo vue par YouTube seul n'a pas eu
        # « aucun podcast sûr ».
        couverts = [t for t in reco.get("types") or [] if t in RAISONS_PAR_TYPE]
        cherche = next((t for t in couverts if (t, reco_id) in cherchees), None)
        if verdict is not None:
            raison = verdict.reason
        elif not couverts:
            raison = HORS_PERIMETRE
        elif cherche:
            raison = RAISONS_PAR_TYPE[cherche]
        elif rejet := raison_du_rejet(reco):  # PR 4 règle 6, PR 5 T3a : la raison vraie de la source, pas « non cherché »
            raison = rejet
        else:
            raison = NON_CHERCHEE
        lignes.append(f"• {reco.get('title')} ({types}) — {raison}")
    return lignes


def _ligne_qobuz(non_lues: Sequence[Any]) -> str:
    """« Qobuz non lu pour N cartes : <causes> » (T3, plan v4, § 6), à part des restes : ces cartes ont peut-être d'autres liens.

    Les morceaux n'y sont pas (`qobuz-morceau`), ni les cartes écrites : seul le nombre de cartes que MusicBrainz n'a pas pu lire.
    Les causes vont de la plus fréquente à la plus rare, puis par ordre alphabétique.
    """
    if not non_lues:
        return ""
    n = len(non_lues)
    return f"\nQobuz non lu pour {n} carte{'s' if n > 1 else ''} : {_comptes(c.cause for c in non_lues)}."


def _comptes(textes: Iterable[str]) -> str:
    """« texte (k), … » : du plus fréquent au plus rare, puis par ordre alphabétique."""
    return ", ".join(f"{t} ({k})" for t, k in sorted(Counter(textes).items(), key=lambda x: (-x[1], x[0])))


def ligne_etrangeres(etrangeres: Sequence[Any]) -> str:
    """« Qobuz : N adresses étrangères posées : <détails> » (PR 6b, T3, § 6 du plan), ligne à part de « Qobuz non lu » ; sans saut de ligne.

    Une adresse de MusicBrainz posée sans que la page française de Qobuz l'ait confirmée : la raison est dite, pour que
    l'éditeur sache laquelle vérifier. Le rapport ne garde que les adresses qui ont survécu à `controle_qobuz` (L6).
    Une seule fonction pour deux messages (F2, tour 1, 26/12/2026) : la finalisation, et la notification d'avant la
    relecture (`liens_avant_relecture.chercher`), où la passe musique pose presque toutes ces adresses.
    """
    if not etrangeres:
        return ""
    n = len(etrangeres)
    return (f"Qobuz : {n} adresse{'s étrangères posées' if n > 1 else ' étrangère posée'} : "
            f"{_comptes(c.detail for c in etrangeres)}.")


def message(titre: str, rapport: Any, plan: Any,
            recos: list[dict[str, Any]],
            passes: Sequence[Passe] = (), reunion: Any = None) -> str:
    tete = (f"🔗 {titre} : {len(rapport.linked)} lien(s) posé(s), "
            f"{len(plan.items_created)} œuvre(s) créée(s), "
            f"{len(plan.items_reused)} réutilisée(s), "
            f"{len(plan.mentions_created)} mention(s).")
    servies: set[str] = set()
    cherchees: set[tuple[str, str]] = set()
    pannes = []
    for passe in passes:
        cherchees |= passe.cherchees
        if passe.panne:
            pannes.append(f"⚠️ {passe.nom} indisponible : {passe.panne}")
            continue
        servies |= set(passe.servies)
        tete += f" {len(passe.servies)} {passe.unite}."
    if pannes:
        tete += "\n" + "\n".join(pannes)
    # R-ID-2 : un rattachement à une fiche fusionnée, ou un identifiant neuf sur
    # la clé d'une fiche supprimée, s'annonce ici, et se refuse à la relecture.
    # Les dates non portées (sans rattachement, D4 de R4a, 7/12) ont leur titre : `plan.signalements` reste une liste.
    signalements = list(getattr(plan, "signalements", None) or [])
    dates = [s for s in signalements if MARQUE_DATE in s]
    for titre_liste, liste in (("Identifiants", [s for s in signalements if s not in dates]), ("Dates", dates)):
        if liste:
            tete += f"\n{titre_liste} à vérifier :\n" + "\n".join(f"• {s}" for s in liste)
    # La réunion des liens (2c-3b) : ses lignes, s'il y en a ; sans signalement, le message est celui d'avant.
    lignes = reunion.lignes() if reunion is not None else []
    if lignes:
        tete += "\n" + "\n".join(lignes)
    tete += _ligne_qobuz(getattr(rapport, "qobuz_non_lues", None) or [])  # `getattr` : les doublures de rapport n'ont pas le champ
    etrangeres = ligne_etrangeres(getattr(rapport, "qobuz_etrangeres", None) or [])
    tete += f"\n{etrangeres}" if etrangeres else ""
    a_la_main = restes(rapport, recos, frozenset(servies), frozenset(cherchees))
    if not a_la_main:
        return f"{tete}\nRien à compléter à la main."
    reste = len(a_la_main) - MAX_RESTES
    suite = "" if reste <= 0 else f"\n… et {reste} autre(s)."
    return (f"{tete}\nÀ compléter à la main ({len(a_la_main)}) :\n"
            + "\n".join(a_la_main[:MAX_RESTES]) + suite)
