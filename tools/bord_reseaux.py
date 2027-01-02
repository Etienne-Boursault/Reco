"""bord_reseaux.py — le bloc `reseaux` du résumé du `/bord` et la case « commentaire YouTube » (BV-4b-1, T5, plan de BV-4b § 2, § 3, § 6).

Rend `{"episodes": [≤ 3]}`, dans la forme de `reseaux` de `validerResume` (`src/lib/bord/resume-recu.mjs`), pour les trois
derniers épisodes publiés : `guid`, `titre`, `commentaire`, et les six réseaux (`instagram`, `threads`, `spotify`, `deezer`,
`senscritique`, `youtube`), chacun `{etat, lien, date}`. Rien ne s'écrit à la construction : l'écriture est `cocher_youtube`,
appelée par `appliquer` à l'envoi (`bord_resume.construire(appliquer_cases=True)`).

« PUBLIÉ » SE LIT AU REGISTRE DU PUBLIEUR (plan § 1, tableau des écarts)
-----------------------------------------------------------------------
Les épisodes montrés sont les trois fiches les plus récentes (date, puis guid) dont le guid est dans `Publication.publies`
(`bord_publication`, F1), jamais dans `state["published"]`, que la V2 ne remplit pas. Registre illisible (`publies` à `None`) :
le bloc vaut `None`, « inconnu » et non « rien publié » (F4) ; les clics `youtube-fait` attendent (table des clics, `bord_clics`).
La V1 prenait les guids de `state["published"]` et lisait leur titre sur la branche git ; la V2 les lit sur les fiches.

LES SIX RÉSEAUX
---------------
- `youtube` : `fait` si `reseaux.json` porte `{guid: {"youtube": date}}`, sinon `a-faire` ; le commentaire à poster
  (`commentaire_youtube.texte`, 4000 unités UTF-16 au plus, jamais filtré : donnée du corpus) ne se lit que pour un `a-faire`. Une
  panne de lecture du commentaire le met à `None` (journal) sans retirer l'épisode ni sa case.
- les cinq autres se lisent dans `tools/data/reseaux_publies.json`, qu'écrit `reseaux_episode.py --enregistrer` (et que lit
  sa `lire_publies`, F2), avec la règle de la V1 (`_CHAMP_PUBLIE`). Jamais `a-faire` : ce qui n'est pas enregistré n'est ni
  « fait » ni « à faire » (F22 de la V1). `date` est celle de l'entrée. La table (F10) :

  | `reseaux_publies.json`, pour l'épisode                 | Instagram, Threads          | Spotify, Deezer (`titres`), SensCritique (`oeuvres`) |
  |--------------------------------------------------------|-----------------------------|------------------------------------------------------|
  | fichier absent, ou pas d'entrée pour le guid           | `pas-enregistre`            | `pas-enregistre`                                     |
  | fichier illisible ou de forme fausse (journal)         | `pas-enregistre`            | `pas-enregistre`                                     |
  | adresse que `bord_propre.lien_publie` accepte          | `fait`, avec le lien        |                                                      |
  | adresse absente, ou que le site refuserait             | `pas-enregistre`, sans lien |                                                      |
  | un entier, 0 compris                                   |                             | `fait`, sans lien                                    |
  | pas d'entier (absent, booléen, texte)                  |                             | `pas-enregistre`                                     |
  | `fait`, mais `date` que le site refuserait             | `fait`, `date` à `None`     | `fait`, `date` à `None`                              |

  Un fichier illisible ne met pas le bloc à `None` : la case YouTube et le commentaire n'en dépendent pas.
  `reseaux.playlists` (facultatif pour le site) n'est pas écrit : il reste hors de cette tranche.

UN GUID QUE LE CLIC REFUSERAIT EST ÉCARTÉ AVANT TOUT (constat 7)
----------------------------------------------------------------
Le site refuse le résumé entier si un épisode « à faire » porte un guid que `cibleValide('youtube-fait', guid)` refuse
(`boutonAcceptable`). Un guid vide, de plus de 120 unités UTF-16 ou à caractère de contrôle (`bord_clics.cible_valide`, la même
règle, F2) est donc écarté du bloc, journalisé : le couper ferait un autre guid, et le refus figerait tout le tableau.
`cocher_youtube` le refuse de même avant d'écrire.

`reseaux.json` (`<RECO_BORD_DIR>`, défaut `output/bord`, brut dans la sauvegarde : IP-0), forme `{guid: {réseau: date}}`, celle de la V1
(à recopier au jour J). Illisible ou de forme fausse : le bloc vaut `None` et `cocher_youtube` n'écrit rien : un fichier qu'on ne
sait pas lire n'est jamais écrasé (F22), le clic attend. L'écriture se fait sous `reseaux.lock`, relit le fichier sous le verrou
(une case posée entre-temps survit), est atomique et en octets `\\n` (F13). F17 : chaque contrôle d'une donnée (forme du guid, guid
montré, fichier lisible, case déjà posée) joue juste avant l'écriture irréversible, et un test casse chacun juste avant elle.
"""
from __future__ import annotations

import logging
from collections.abc import Collection, Mapping, Sequence
from datetime import datetime
from pathlib import Path
from typing import Any

import filelock

import bord_clics
import bord_distant
import bord_episode
import commentaire_youtube
import common
import reseaux_episode
import review_lock
from bord_propre import lien_publie, titre

log = logging.getLogger("reco.bord_reseaux")

RESEAUX = ("instagram", "threads", "spotify", "deezer", "senscritique", "youtube")
N_RECENTS = 3  # `liste(…, 3)` du site
COMMENTAIRE_MAX = 4000  # `texte(4000)` du site, en unités UTF-16
FICHIER = "reseaux.json"
VERROU = "reseaux.lock"
ATTENTE_VERROU = 10  # secondes : une écriture dure quelques millisecondes
_PAS_ENREGISTRE = {"etat": "pas-enregistre", "lien": None, "date": None}
_A_LIEN = ("instagram", "threads")  # les réseaux dont `reseaux_publies.json` garde l'adresse ; les autres, un compte
_CHAMP_PUBLIE = {"instagram": "instagram", "threads": "threads", "spotify": "titres", "deezer": "titres", "senscritique": "oeuvres"}


def _publies() -> dict[str, dict[str, Any]]:
    """Les posts enregistrés ; `{}` sans fichier, ou s'il ne se lit pas (journal) : la table de l'en-tête."""
    try:
        return reseaux_episode.lire_publies(reseaux_episode.PUBLIES)
    except reseaux_episode.PubliesIllisible as exc:
        log.warning("réseaux : %s : les cinq réseaux sont « pas enregistré »", exc)
        return {}


def _post(reseau: str, entree: Mapping[str, Any]) -> dict[str, str | None]:
    valeur = entree.get(_CHAMP_PUBLIE[reseau])
    lien = lien_publie(valeur) if reseau in _A_LIEN else None
    fait = lien is not None if reseau in _A_LIEN else isinstance(valeur, int) and not isinstance(valeur, bool)
    return {"etat": "fait", "lien": lien, "date": bord_episode.instant(entree.get("date"))} if fait else dict(_PAS_ENREGISTRE)


def lire_cases(dossier: Path) -> dict[str, dict[str, str]] | None:
    """Les cases cochées `{guid: {réseau: date}}` ; `{}` sans fichier ; `None` s'il est illisible ou de forme fausse (journal)."""
    chemin = dossier / FICHIER
    try:
        donnees = common.read_json(chemin)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        log.warning("réseaux : %s illisible (%s) : bloc inconnu, jamais écrasé", FICHIER, type(exc).__name__)
        return None
    if not (isinstance(donnees, dict) and all(isinstance(v, dict) and all(isinstance(d, str) for d in v.values()) for v in donnees.values())):
        log.warning("réseaux : %s n'a pas la forme {guid: {réseau: date}} : bloc inconnu, jamais écrasé", FICHIER)
        return None
    return donnees


def _commentaire(source_id: str, guid: str) -> str | None:
    """Le texte à poster sous la vidéo ; `None` si les recos de l'épisode ne se lisent pas (journal)."""
    try:
        return titre(commentaire_youtube.texte(commentaire_youtube.recos_publiees(source_id, guid)), COMMENTAIRE_MAX)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        log.warning("réseaux : commentaire de %s non lu (%s) : envoyé à null", guid[:40], type(exc).__name__)
        return None


def construire_bloc(source_id: str, *, publication: Any, dossier: Path | None = None,
                    cases_en_plus: Mapping[str, str] | None = None) -> dict[str, Any] | None:
    """Le bloc `reseaux`, ou `None` (« inconnu ») si le registre du publieur ou `reseaux.json` ne se lit pas.

    `publication` : `bord_publication.Publication` (ou `None` si l'appelant ne l'a pas lue). `cases_en_plus` : `{guid: date}` de cases
    YouTube comptées comme posées sans l'être (la simulation de l'envoi, BV-4b-1, revue, tour 2, constat 5 : le résumé se juge avant que la
    case s'écrive, F17).
    """
    if publication is None or publication.publies is None:
        log.warning("réseaux : registre des publications illisible : bloc inconnu (« rien publié » serait faux)")
        return None
    cases = lire_cases(dossier or bord_distant.dossier())
    if cases is None:
        return None
    for guid, date in (cases_en_plus or {}).items():
        cases = {**cases, guid: {**cases.get(guid, {}), "youtube": date}}
    publies, episodes = _publies(), []
    for fiche in bord_episode.derniers_publies(source_id, publication.publies, N_RECENTS):
        guid = fiche["guid"]
        if not bord_clics.cible_valide(bord_clics.YOUTUBE, guid):
            log.warning("réseaux : guid écarté (le clic le refuserait : vide, plus de 120 unités ou caractère de contrôle) : %r", guid[:40])
            continue
        quand = cases.get(guid, {}).get("youtube")
        fait = bool(quand)
        episode: dict[str, Any] = {
            "guid": guid, "titre": titre(fiche.get("title"), 200),
            "commentaire": None if fait else _commentaire(source_id, guid),
            **{reseau: _post(reseau, publies.get(guid, {})) for reseau in _CHAMP_PUBLIE},
            "youtube": {"etat": "fait" if fait else "a-faire", "lien": None, "date": bord_episode.instant(quand) if fait else None}}
        episodes.append({cle: episode[cle] for cle in ("guid", "titre", "commentaire", *RESEAUX)})
    return {"episodes": episodes}


def cocher_youtube(guid: str, *, autorises: Collection[str], maintenant: datetime, dossier: Path | None = None,
                   attente: float = ATTENTE_VERROU, ecrire: bool = True) -> str:
    """Pose la case YouTube de `guid`, sous `reseaux.lock`. Rend :

    `ecrit` (case posée), `deja` (déjà posée, rien réécrit : la date reste la première), `refuse` (guid hors de `autorises`, ou que
    `cible_valide` refuse : rien n'est écrit), `illisible` (`reseaux.json` ne se lit pas : jamais écrasé), `verrou` (verrou pris, écriture
    en panne ou refusée par la garde : au passage suivant). `autorises` : les guids du bloc que le résumé vient de montrer.

    `ecrire=False` (la simulation de l'envoi, constat 5) : même jugement, sans verrou ni écriture ; `ecrit` dit alors « elle s'écrirait ».
    """
    if guid not in autorises or not bord_clics.cible_valide(bord_clics.YOUTUBE, guid):
        return "refuse"
    dossier = dossier or bord_distant.dossier()
    if not ecrire:
        cases = lire_cases(dossier)
        return "illisible" if cases is None else "deja" if cases.get(guid, {}).get("youtube") else "ecrit"
    try:
        dossier.mkdir(parents=True, exist_ok=True)
        with filelock.FileLock(str(dossier / VERROU), timeout=attente):
            cases = lire_cases(dossier)  # relu sous le verrou, juste avant d'écrire (F17)
            if cases is None:
                return "illisible"
            if cases.get(guid, {}).get("youtube"):
                return "deja"
            cases.setdefault(guid, {})["youtube"] = maintenant.isoformat(timespec="seconds")
            common.atomic_write_text(dossier / FICHIER, common._serialize(cases), newline="\n")
    except (OSError, review_lock.LockBusy) as exc:  # `filelock.Timeout` est une `OSError` ; la garde d'écriture lève `LockBusy`
        log.warning("réseaux : case YouTube de %s non écrite (%s) : au passage suivant", guid[:40], type(exc).__name__)
        return "verrou"
    return "ecrit"


def appliquer(remises: Sequence[bord_clics.Clic], bloc: Mapping[str, Any], *, maintenant: datetime,
              dossier: Path | None = None, posees: dict[str, str] | None = None) -> tuple[str, bool]:
    """Coche la case de chaque clic `youtube-fait` que la table des clics juge « cocher-youtube » sur `bloc`.

    Rend `(état du fichier, écrit)` : l'état (`ok`, `illisible`, `verrou`) est celui que `bord_clics.Etat.fichier_reseaux` veut (un clic
    dont la case n'a pas pu s'écrire attend) ; `écrit` dit qu'une case a changé (ou était déjà posée) : le bloc se relit.

    `posees` (BV-4b-1, revue, tour 2, constat 5) : s'il est donné, RIEN ne s'écrit ; il reçoit `{guid: date}` des cases qui s'écriraient,
    pour que l'envoi juge le résumé complet avant la case (F17).
    """
    autorises = {e["guid"] for e in bloc["episodes"]}
    etat = bord_clics.Etat(reseaux=bloc)
    fichier, ecrit = "ok", False
    for clic in remises:
        if clic.type != bord_clics.YOUTUBE or bord_clics.juger(clic, bord_clics.BORD, etat).appliquer != bord_clics.CASE_YOUTUBE:
            continue
        issue = cocher_youtube(clic.cible, autorises=autorises, maintenant=maintenant, dossier=dossier, ecrire=posees is None)
        if issue == "ecrit" and posees is not None:
            posees[clic.cible] = maintenant.isoformat(timespec="seconds")
        if issue in ("ecrit", "deja"):
            ecrit = True
        elif issue != "refuse":
            fichier = issue
        else:  # le bloc ne propose que des guids que `cocher_youtube` accepte : un refus est un défaut de code
            log.error("réseaux : case YouTube refusée pour un guid que le bloc propose : %r", clic.cible[:40])
            fichier = "verrou"
    return fichier, ecrit
