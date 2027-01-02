"""bord_afaire.py — le bloc `afaire` du résumé du `/bord` : ce qui attend Étienne (BV-4a, T6).

Rend, sans rien lire ni écrire, `{liste, total}` dans la forme de `afaire` de `validerResume`
(`src/lib/bord/resume-recu.mjs` : `borne(objet({bloc, texte, guid, inconnu, note, href}), 30)`). Aucun appelant avant T9, qui
lit les sources, les passe ici et entoure l'appel d'un `try` (plan § 3, C3 : un bloc qui lève vaut `null`). La V1
(`tools/bord_afaire.py`) donne le sens de chaque ligne ; ses lignes de GitHub, de PR, de signalements, de réseaux et de
sorties n'ont pas d'équivalent dans la V2 (aucune PR de contenu). Réseaux et sorties ont des lignes depuis BV-4b-2, T3 (voir plus bas).

LES TROIS SOURCES, dans cet ordre (plan § 2) :
- `relecture` : une ligne par épisode qui a des recos à relire (`entry_state` « draft », comme l'accueil de la relecture) ;
  `groupes` est `(épisodes par guid, recos par guid)`, la forme de `review_render.load_groups(source)[1:]` ;
- `publication` : un envoi dont la dernière ligne n'est pas une confirmation (`Publication.non_confirmes`, T5), puis un
  épisode finalisé (`state["finalized"]`) qui n'est pas publié (`Publication.publies`, jamais `state["published"]`, que la
  V2 ne remplit pas, plan § 1) ;
- `liens` : le nombre de liens morts du dernier rapport de `verifier_liens`, tel que T8 le met dans `liensMorts`
  (`{date, ancien, morts}`). Un rapport « ancien » (plus de 8 jours) donne une note grisée, même à 0.

CE QUI NE SE SAIT PAS SE DIT (F4, plan § 3, « inconnu » plutôt que « rien à faire »)
-----------------------------------------------------------------------------------
Une source que l'appelant n'a pas pu lire (`None`, ou de forme inattendue) donne une ligne « … : inconnu » (`inconnu`
vrai) et une ligne au journal, jamais une liste vide qui passerait pour « rien à attendre ». Si tout se lit et que rien
n'attend, le bloc est `{liste: [], total: 0}`, présent : c'est le vrai « rien à faire ».

PLAFOND ET TOTAL (F8)
---------------------
Le site refuse plus de 30 éléments. On rend les 30 premiers, la fin tombe : l'ordre met la relecture avant la publication
puis les liens morts. `total` compte tout, pour que le site dise « et N autres » : un `total` inférieur à la liste serait
refusé aussi.

LES TEXTES (R-5, R-10)
----------------------
Le `texte` d'une ligne passe par `bord_propre.propre` (coupe en unités UTF-16 à 300, puis « ligne non affichable » si
une forme d'infrastructure reste) : il porte un titre du corpus, qui peut citer n'importe quoi, et le site refuse tout le
résumé (400) pour un seul texte filtré. Le `guid` n'est jamais coupé (le couper ferait un autre guid) : trop long ou à
caractère de contrôle, il vaut `null` et la ligne reste.

LES LIGNES `reseaux` ET `sorties` (BV-4b-2, T3, plan de BV-4b § 4 ; le rappel du dimanche les dit aussi)
-------------------------------------------------------------------------------------------------------
Elles lisent les blocs `reseaux` et `sorties` du résumé, tels que `bord_resume` les rend. Trois états, qui ne se confondent pas (F4) :
`ABSENT` (le défaut : l'interrupteur `RECO_BORD_CLICS` est coupé, le résumé n'a pas ces blocs : aucune ligne, pas même « inconnu »),
`None` (le bloc est en panne : « réseaux : inconnu », « sorties : inconnu »), un bloc (ses lignes).
- `reseaux` : une ligne par épisode dont la case YouTube est à faire (`youtube.etat` `a-faire`) : « réseaux de <titre court, ou guid> : YouTube »
  (le bloc n'a ni saison ni numéro) ; la V2 n'a que cette case (les autres réseaux sont « pas enregistré », sans ligne). Les trois états que le site
  accepte sont `fait`, `a-faire` et `pas-enregistre` : seul `a-faire` donne une ligne, les deux autres ne sont pas illisibles. Un épisode que la lecture
  ne comprend pas (pas un objet, `youtube` absent, `etat` hors des trois) ne passe pas pour « rien à cocher » (F4, F22, revue de BV-4b-2, tour 1,
  constat 8) : un avertissement les nomme et une note grisée les compte, « réseaux : N épisodes illisibles » ;
- `sorties` : une note grisée « N fiches de sorties non vérifiées » si `echecs` > 0 (une fiche qu'on n'a pas pu interroger peut cacher
  une sortie) ; il n'y a pas de PR de sorties à fusionner dans la V2.
Les deux suivent les liens morts, dans l'ordre de ce module : les 30 premières lignes partent, `total` les compte toutes.

AUCUN BOUTON, AUCUN LIEN (Q-B4a-5, option A, 8/12/2026)
-------------------------------------------------------
Un élément « à faire » du site n'a ni `retirable` ni drapeau de bouton : seul `liensMorts` en a un, qui est à T8. Il n'y a donc
rien à éteindre ici. `href` vaut toujours `null` : aucune page de la chaîne n'est en ligne dans BV-4a (plan § 2). BV-4b, si
elle donne un lien à une ligne, le fera ici.
"""
from __future__ import annotations

import logging
from collections.abc import Collection, Mapping
from datetime import date
from typing import Any

from bord_episode import _CONTROLE
from bord_propre import propre, titre
from bord_publication import Publication
from review_render_focus import _ep_label, entry_state, short_title

log = logging.getLogger("reco.bord_afaire")

#: Le plafond de `afaire` pour le site (`borne(…, 30)`) ; au-delà, le résumé entier serait refusé.
PLAFOND = 30
REPLI = "ligne non affichable"


def _guid(guid: Any) -> str | None:
    """Le guid tel quel s'il passe `idCorpus` du site (1 à 120 unités UTF-16) et le clic (aucun contrôle) ; sinon `None`."""
    if not isinstance(guid, str) or _CONTROLE.search(guid) or titre(guid, 120) != guid:
        if guid is not None:
            log.warning("à faire : guid écarté (caractère de contrôle, vide ou plus de 120 unités) : %r", str(guid)[:40])
        return None
    return guid


def _ligne(bloc: str, texte: str, guid: Any = None, *, inconnu: bool = False, note: bool = False) -> dict[str, Any]:
    return {"bloc": bloc, "texte": propre(texte, 300, REPLI), "guid": _guid(guid), "inconnu": inconnu, "note": note,
            "href": None}


def _inconnu(bloc: str, texte: str, pourquoi: str) -> dict[str, Any]:
    log.warning("à faire : %s : ligne « inconnu »", pourquoi)
    return _ligne(bloc, texte, inconnu=True)


def _libelle(guid: str, episode: Mapping[str, Any] | None) -> str:
    """« S6·E11 », sinon le titre court, sinon le guid."""
    return _ep_label(episode) or short_title(episode.get("title")) or guid if episode else guid


def _recents(episodes: Mapping[str, Mapping[str, Any]]) -> Any:
    """La clé de tri : le plus récent d'abord (`date`, puis guid pour un ordre stable)."""
    return lambda guid: (str((episodes.get(guid) or {}).get("date") or ""), guid)


def _relecture(groupes: tuple[Mapping[str, Any], Mapping[str, Any]] | None) -> list[dict[str, Any]]:
    if groupes is None:
        return [_inconnu("relecture", "relecture : inconnu", "relecture non lue")]
    episodes, recos = groupes
    lignes = []
    for guid in sorted(episodes, key=_recents(episodes), reverse=True):
        n = sum(1 for r in recos.get(guid) or () if entry_state(r) == "draft")
        if n:
            lignes.append(_ligne("relecture", f"relire {_libelle(guid, episodes[guid])} ({n} reco{'s' if n > 1 else ''})", guid))
    return lignes


def _publication(publication: Publication | None, finalises: Collection[str] | None,
                 episodes: Mapping[str, Mapping[str, Any]]) -> list[dict[str, Any]]:
    envois = None if publication is None else publication.non_confirmes
    publies = None if publication is None else publication.publies
    if envois is None:
        lignes = [_inconnu("publication", "envois de publication : inconnu", "publication : envois non lus")]
    else:
        lignes = [_ligne("publication", f"publication n° {e['numero']} non confirmée ({e['resultat']})") for e in envois]
    if publies is None or finalises is None:
        return lignes + [_inconnu("publication", "épisodes à publier : inconnu", "publication : épisodes finalisés ou publiés non lus")]
    a_publier = {g for g in finalises if isinstance(g, str) and g not in publies}
    return lignes + [_ligne("publication", f"publier {_libelle(g, episodes.get(g))}", g)
                     for g in sorted(a_publier, key=_recents(episodes), reverse=True)]


def _liens(liens: Mapping[str, Any] | None, ecartees: int = 0) -> list[dict[str, Any]]:
    morts = liens.get("morts") if isinstance(liens, Mapping) else None
    if type(morts) is not int or morts < 0:  # un booléen n'est pas un compte
        return [_inconnu("liens", "liens morts : inconnu", "rapport des liens morts non lu")]
    if liens.get("ancien"):  # type: ignore[union-attr]
        try:
            quand = f" du {date.fromisoformat(liens['date']):%d/%m}"  # type: ignore[index]
        except (TypeError, ValueError):
            quand = ""
        return [_ligne("liens", f"liens morts : rapport ancien{quand}", inconnu=True, note=True)]
    a_traiter = max(0, morts - ecartees)  # une adresse déjà écartée attend la publication : plus rien à faire (BV-4b-1, revue, tour 1, constat 12)
    s = "s" if a_traiter > 1 else ""
    return [_ligne("liens", f"{a_traiter} lien{s} mort{s}")] if a_traiter else []


class _Absent:
    """Le bloc que le résumé n'a pas (interrupteur coupé) : ni ligne ni « inconnu »."""
    def __repr__(self) -> str:
        return "ABSENT"


ABSENT = _Absent()


def _bloc_inconnu(bloc: Any, nom: str, texte: str, pourquoi: str) -> dict[str, Any]:
    """Le bloc est `None` : son producteur l'a déjà dit au journal (fichier absent, interrupteur coupé ailleurs), ce n'est pas un avertissement de plus ;
    un bloc présent mais mal formé, lui, avertit."""
    if bloc is None:
        log.info("à faire : %s : ligne « inconnu » (le bloc est à null)", pourquoi)
        return _ligne(nom, texte, inconnu=True)
    return _inconnu(nom, texte, pourquoi)


#: Les états de réseau que le site accepte (`validerResume`) et qui ne demandent rien : « fait », et « pas enregistré » (la chaîne n'en sait rien,
#: aucune case à cocher). Seul `a-faire` donne une ligne ; tout autre état est « illisible » (revue de BV-4b-2, tour 2, constat 7).
_ETATS_SANS_LIGNE = ("fait", "pas-enregistre")


def _reseaux(bloc: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    episodes = bloc.get("episodes") if isinstance(bloc, Mapping) else None
    if not isinstance(episodes, list):
        return [_bloc_inconnu(bloc, "reseaux", "réseaux : inconnu", "bloc des réseaux non lu")]
    lignes = []
    illisibles = []
    for e in episodes:
        youtube = e.get("youtube") if isinstance(e, Mapping) else None
        etat = youtube.get("etat") if isinstance(youtube, Mapping) else None
        if etat == "a-faire":
            lignes.append(_ligne("reseaux", f"réseaux de {_libelle(e.get('guid'), {'title': e.get('titre')})} : YouTube", e.get("guid")))
        elif etat not in _ETATS_SANS_LIGNE:
            illisibles.append(str(e.get("guid") if isinstance(e, Mapping) else e)[:40])
    if illisibles:  # F4, F22 : un épisode illisible peut cacher une case à cocher, il se dit et se compte
        log.warning("à faire : %d épisode(s) de réseaux illisible(s), ligne « inconnu » (premiers : %s)", len(illisibles), ", ".join(illisibles[:3]))
        s = "s" if len(illisibles) > 1 else ""
        lignes.append(_ligne("reseaux", f"réseaux : {len(illisibles)} épisode{s} illisible{s}", inconnu=True, note=True))
    return lignes


def _sorties(bloc: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    echecs = bloc.get("echecs") if isinstance(bloc, Mapping) else None
    if type(echecs) is not int or echecs < 0:  # un booléen n'est pas un compte
        return [_bloc_inconnu(bloc, "sorties", "sorties : inconnu", "bloc des sorties non lu ou sans compte d'échecs")]
    s = "s" if echecs > 1 else ""
    return [_ligne("sorties", f"{echecs} fiche{s} de sortie{s} non vérifiée{s}", inconnu=True, note=True)] if echecs else []


def construire_afaire(*, groupes: tuple[Mapping[str, Any], Mapping[str, Any]] | None, publication: Publication | None,
                      finalises: Collection[str] | None, liens: Mapping[str, Any] | None,
                      liens_ecartes: int = 0, reseaux: Mapping[str, Any] | _Absent | None = ABSENT,
                      sorties: Mapping[str, Any] | _Absent | None = ABSENT) -> dict[str, Any]:
    """Le bloc `afaire`. Chaque source vaut `None` quand l'appelant n'a pas pu la lire : la ligne dit alors « inconnu ».

    `liens_ecartes` : combien d'adresses du rapport une carte prise a déjà écartées ; `liensMorts.morts` les compte encore (F8), la
    ligne « N liens morts » non (BV-4b-1, revue, tour 1, constat 12 : le site dirait « à faire » ce que le clic a déjà fait).
    `reseaux`, `sorties` : les blocs du résumé ; `ABSENT` (le défaut) : aucune ligne, `None` : « inconnu » (BV-4b-2, T3, en-tête du module).
    """
    episodes = groupes[0] if groupes is not None else {}
    lignes = _relecture(groupes) + _publication(publication, finalises, episodes) + _liens(liens, liens_ecartes)
    if reseaux is not ABSENT:
        lignes += _reseaux(reseaux)  # type: ignore[arg-type]
    if sorties is not ABSENT:
        lignes += _sorties(sorties)  # type: ignore[arg-type]
    return {"liste": lignes[:PLAFOND], "total": len(lignes)}
