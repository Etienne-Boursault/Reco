"""rapprochement_bandeaux.py — la marque du rapprochement des bandeaux de l'écran, et la règle de ce qui est dû.

Décision d'Étienne du 1/12/2026, « R1 A » (19 h 47) : l'audio et l'écran vont en parallèle. L'extraction de l'audio
n'attend plus la lecture des bandeaux ; le rapprochement (la réécoute autour des bandeaux sans carte) devient une étape
à part, lancée à chaque passage dès qu'un épisode est extrait et que ses bandeaux sont lus.

La marque retient, pour chaque **bandeau** déjà vu (et non pour chaque groupe : `cartes_bandeaux.classer` refait les
groupes à chaque passage, face aux cartes du moment, donc un geste d'Étienne sur une carte changerait l'empreinte d'un
groupe et relancerait un appel payé), son état, ses essais, l'heure du dernier essai, la cause, la carte créée et la
reco retenue tant que sa carte reste à créer. Un bandeau vu n'est jamais redemandé, même libéré ensuite par un geste
d'Étienne. Seuls rouvrent la question un bandeau neuf (fichier relu) et une transcription changée.

Le fichier de l'épisode est `tools/output/rapprochement/<source>/<slugify(guid)>.json`, écrit en entier et
atomiquement (`common.write_json_if_changed`), seulement sous le verrou de la chaîne : jamais dans l'état de la chaîne
(que chaque étape réécrit), ni dans le fichier de bandeaux (qui a le format de la copie de la V2).

États d'un bandeau vu :
- en cours de vie : `en-cours` (écrit avant l'appel payant), `echec`, `a-creer` (la reco est retenue, sa carte reste à
  créer : le passage dû suivant refait la seule création, sans appel) ;
- définitifs : `couvert` (une carte le couvre déjà, écrit sans appel), `promo`, `sans_transcription`, `vide`,
  `refusees`, `couverte`, `creee`, `abandon`.

`dus` est la seule règle de ce qui reste à faire : l'étape et la sonde s'en servent toutes deux, avec leur horloge.
Un essai se rouvre au bout d'une heure ; au troisième, le bandeau est abandonné. Une heure illisible, sans fuseau ou
dans le futur compte comme échue : le compte des essais borne tout.

`juger` est aussi la seule règle de la sonde `a-rapprocher` et de l'étape `rapprocher` (`executer`) : l'étape la rejoue sous
le verrou de la chaîne, juste avant d'écrire et de payer. L'étape passe à `reecoute_bandeaux.reecouter_episode` son propre
`choisir`, qui écrit la marque avant tout appel.

Ce module n'importe ni l'extraction ni la page : ils chargent ce que la page de relecture ne doit pas charger.
"""
from __future__ import annotations

import contextlib
import hashlib
import json
import os
import urllib.parse
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import common
import nouvelle_reco
from common import log

VERSION = 1
ESSAIS_MAX = 3
DELAI = timedelta(hours=1)  # entre deux essais d'un même bandeau
EN_COURS_DE_VIE = ("en-cours", "echec", "a-creer")
DEFINITIFS = ("couvert", "promo", "sans_transcription", "vide", "refusees", "couverte", "creee", "abandon")
ETATS = (*EN_COURS_DE_VIE, *DEFINITIFS)


class MarqueAbimee(Exception):
    """La marque est illisible alors qu'une marque abîmée a déjà été mise de côté : jamais remise à zéro une seconde
    fois (un appel payé de plus par passage). L'épisode est sauté et la panne dite."""


@dataclass
class Marque:
    """La marque d'un épisode, telle que lue : `empreinte` est celle de la transcription d'aujourd'hui, `entrees` ce qui
    est retenu (clé de bandeau -> état), `ecarter` vrai quand le fichier est illisible et doit être mis de côté
    (`ecarter()`), ce que la lecture ne fait pas : la sonde lit sans rien écrire."""
    empreinte: str
    entrees: dict[str, dict[str, Any]] = field(default_factory=dict)
    ecarter: bool = False


# ===== le fichier ==============================================================
def chemin(source_id: str, guid: str) -> Path:
    return common.OUTPUT_DIR / "rapprochement" / source_id / f"{common.slugify(guid)}.json"


def _abimee(source_id: str, guid: str) -> Path:
    c = chemin(source_id, guid)
    return c.with_name(c.name + ".abimee")


def cle(bandeau: dict[str, Any]) -> str:
    """Un bandeau du fichier de bandeaux : son début, sa fin, son titre et son accès."""
    return json.dumps([bandeau["debut"], bandeau["fin"], bandeau["titre"], bandeau["acces"]], ensure_ascii=False)


def empreinte_transcription(source_id: str, guid: str) -> str:
    """Lève `OSError` si la transcription ne se lit pas : sans elle, aucune marque ne se juge."""
    return hashlib.sha256(common.transcript_path_for(source_id, guid).read_bytes()).hexdigest()


def _valide(donnees: Any) -> bool:
    return (isinstance(donnees, dict) and donnees.get("v") == VERSION and isinstance(donnees.get("transcription"), str)
            and isinstance(donnees.get("bandeaux"), dict)
            and all(isinstance(e, dict) and e.get("etat") in ETATS and type(e.get("essais")) is int and e["essais"] >= 0
                    for e in donnees["bandeaux"].values()))


def inscrit(source_id: str, guid: str) -> bool:
    """L'épisode a une marque (lisible ou non : une marque abîmée se met de côté, elle ne désinscrit pas)."""
    return chemin(source_id, guid).is_file()


def lire(source_id: str, guid: str) -> Marque:
    """La marque, vide si elle manque ou si la transcription a changé (la marque repart de zéro, en mémoire : le
    prochain `ecrire` la remplace). Illisible ou hors forme : `ecarter` est vrai, et rien n'est écrit. Lève `OSError`
    (fichier ou transcription inaccessibles : l'épisode est « inconnu », jamais remis à zéro) et `MarqueAbimee`."""
    empreinte = empreinte_transcription(source_id, guid)
    c = chemin(source_id, guid)
    if not c.exists():
        return Marque(empreinte)
    try:
        donnees = common.read_json(c)
    except ValueError:  # JSON ou UTF-8 illisible ; une erreur d'accès (`OSError`) remonte
        donnees = None
    if not _valide(donnees):
        if _abimee(source_id, guid).exists():
            raise MarqueAbimee(f"marque illisible ({c.name}), déjà mise de côté une fois ({c.name}.abimee)")
        return Marque(empreinte, ecarter=True)
    return Marque(empreinte, donnees["bandeaux"] if donnees["transcription"] == empreinte else {})


def ecrire(source_id: str, guid: str, marque: Marque) -> None:
    common.write_json_if_changed(chemin(source_id, guid), {
        "v": VERSION, "transcription": marque.empreinte, "bandeaux": marque.entrees})


def inscrire(source_id: str, guid: str) -> None:
    """Crée la marque vide si elle manque, et ne touche jamais à une marque qui existe. Lève `OSError` : l'épisode n'est
    alors pas extrait."""
    if not chemin(source_id, guid).exists():
        ecrire(source_id, guid, Marque(empreinte_transcription(source_id, guid)))


def ecarter(source_id: str, guid: str) -> None:
    """Met la marque illisible de côté (`.abimee`) et repart d'une marque vide, dite au journal. Si l'écriture de la
    nouvelle marque échoue, l'ancienne est remise en place (l'épisode ne se désinscrit pas) et l'erreur remonte."""
    c, abimee = chemin(source_id, guid), _abimee(source_id, guid)
    if abimee.exists():
        raise MarqueAbimee(f"marque illisible ({c.name}), déjà mise de côté une fois ({abimee.name})")
    vide = Marque(empreinte_transcription(source_id, guid))
    os.replace(c, abimee)
    try:
        ecrire(source_id, guid, vide)
    except OSError:
        os.replace(abimee, c)
        raise
    log.warning("Rapprochement de %s : marque illisible mise de côté (%s), l'épisode repart sans bandeau vu",
                guid, abimee.name)


def noter(marque: Marque, bandeau: dict[str, Any], etat: str, *, essais: int, maintenant: datetime, cause: str = "",
          carte: str | None = None, reco: dict[str, Any] | None = None) -> None:
    """Retient l'état d'un bandeau, en mémoire : `ecrire` l'écrit."""
    marque.entrees[cle(bandeau)] = {"etat": etat, "essais": essais, "dernier": maintenant.isoformat(), "cause": cause,
                                    "carte": carte, "reco": reco}


# ===== ce qui est dû ===========================================================
@dataclass
class Dus:
    """Les rangs (dans la liste `lus` du fichier de bandeaux), rangés par ce qu'il faut en faire :
    - `a_voir` : jamais vus, ou dont l'essai est dû. L'étape les range ensuite : couverts par une carte (`couvert`,
      écrit sans appel) ou libres (demandés) ; la sonde, qui ne classe pas, y voit toujours un appel ou une écriture ;
    - `a_creer` : la création seule d'une reco retenue, sans appel ;
    - `a_abandonner` : trois essais faits, `abandon` s'écrit sans appel ;
    - `attendre` : un essai trop récent, rien n'est écrit ;
    - `vus` : définitifs, jamais redemandés."""
    a_voir: list[int] = field(default_factory=list)
    a_creer: list[int] = field(default_factory=list)
    a_abandonner: list[int] = field(default_factory=list)
    attendre: list[int] = field(default_factory=list)
    vus: list[int] = field(default_factory=list)

    def travail(self) -> bool:
        """Un appel ou une écriture à faire (attendre et vus n'en sont pas)."""
        return bool(self.a_voir or self.a_creer or self.a_abandonner)


def _echu(dernier: Any, maintenant: datetime) -> bool:
    """Le dernier essai date d'au moins `DELAI`. Illisible, sans fuseau ou dans le futur : échu."""
    try:
        ecart = maintenant - datetime.fromisoformat(dernier)
    except (TypeError, ValueError):
        return True
    return not timedelta(0) <= ecart < DELAI


def dus(lus: list[dict[str, Any]], marque: Marque, maintenant: datetime) -> Dus:
    """Ce qui est dû pour les bandeaux `lus` d'un fichier `lu`, face à la marque, à l'instant `maintenant` (aware)."""
    rangs = Dus()
    for rang, bandeau in enumerate(lus):
        entree = marque.entrees.get(cle(bandeau))
        if entree is None:
            rangs.a_voir.append(rang)
        elif entree["etat"] in DEFINITIFS:
            rangs.vus.append(rang)
        elif entree["essais"] >= ESSAIS_MAX:
            rangs.a_abandonner.append(rang)
        elif not _echu(entree.get("dernier"), maintenant):
            rangs.attendre.append(rang)
        else:
            (rangs.a_creer if entree["etat"] == "a-creer" else rangs.a_voir).append(rang)
    return rangs


# ===== le jugement d'un épisode, commun à la sonde et à l'étape ================
RIEN_A_RAPPROCHER = 3  # code de la sonde : ni 1 (le démon ne répond pas) ni 2 (la sonde est en panne)
PANNE = 2


@dataclass
class Jugement:
    """`statut` : `hors` (l'épisode n'est pas rapprochable), `rien` (rapprochable, rien de dû), `travail` (un appel ou
    une écriture), `inconnu` (une panne propre à l'épisode : il ne compte pas, les autres passent)."""
    statut: str
    lus: list[dict[str, Any]] = field(default_factory=list)
    marque: Marque | None = None


def juger(source_id: str, episode: dict[str, Any], state: dict[str, Any], maintenant: datetime) -> Jugement:
    """La règle de la sonde et de l'étape (l'étape la rejoue sous le verrou). Rapprochable : extrait, inscrit, ni finalisé ni
    publié, pas relu (la chaîne ne crée aucun brouillon sur un épisode relu), fichier de bandeaux `lu`. Lève `ValueError`
    quand une fiche de la source est illisible : une œuvre déjà là pourrait être créée en double."""
    import lire_bandeaux
    from publier_episode import relu
    guid = episode["guid"]
    if (guid not in state["extracted"] or guid in state["finalized"] or guid in state["published"]
            or not inscrit(source_id, guid)):
        return Jugement("hors")
    donnees, raison = lire_bandeaux._etat(source_id, guid)
    if raison.startswith(lire_bandeaux._INACCESSIBLE):
        log.warning("Rapprochement de %s sauté : fichier de bandeaux %s", guid, raison)
        return Jugement("inconnu")
    if not donnees or donnees["etat"] != "lu" or not donnees["bandeaux"] or relu(
            nouvelle_reco.cartes_episode(source_id, guid, strict=True)):
        return Jugement("hors")
    try:
        marque = lire(source_id, guid)
    except (OSError, MarqueAbimee) as exc:
        log.warning("Rapprochement de %s sauté : %s", guid, exc)
        return Jugement("inconnu")
    lus = donnees["bandeaux"]
    travail = marque.ecarter or dus(lus, marque, maintenant).travail()
    return Jugement("travail" if travail else "rien", lus, marque)


def _maintenant() -> datetime:
    return datetime.now(UTC)


def sonde(source_id: str, state: dict[str, Any], episodes: list[tuple[Path, dict[str, Any]]], *,
          env: Mapping[str, str] = os.environ, maintenant: datetime | None = None) -> int:
    """La sonde `a-rapprocher` : 0 s'il y a un appel ou une écriture, 3 sinon (interrupteur coupé comprise, sans rien lire),
    2 quand elle ne trouve que de l'inconnu ou qu'une fiche est illisible. Elle lit sans verrou et n'écrit rien."""
    import bandeaux_v1
    if not bandeaux_v1.actif(env):
        return RIEN_A_RAPPROCHER
    maintenant = maintenant or _maintenant()
    comptes: Counter[str] = Counter()
    for _, episode in episodes:
        try:
            comptes[juger(source_id, episode, state, maintenant).statut] += 1
        except ValueError as exc:
            log.error("Sonde du rapprochement : %s ; l'étape ne se lance pas", exc)
            return PANNE
    if comptes["travail"]:
        return 0
    return PANNE if comptes["inconnu"] and not comptes["rien"] else RIEN_A_RAPPROCHER


# ===== ce que l'étape écrit ====================================================
def _noter_retenue(marque: Marque, bandeau: dict[str, Any], res: Any, essais: int, maintenant: datetime) -> str:
    """Retient le sort d'un bandeau d'un groupe ; rend l'état écrit."""
    etat, carte, reco = res.etat, None, None
    if res.carte:  # une carte écrite compte, même si une panne a suivi son écriture
        etat, carte = "creee", res.carte[0]
    elif res.etat == "echec" and res.reco:  # la création a échoué : la reco reste retenue, sans nouvel appel
        etat = "a-creer"
        reco = {"reco": res.reco, "minutage": res.minutage, "modele": res.modele}
    if etat in ("echec", "a-creer") and essais >= ESSAIS_MAX:
        etat = "abandon"
    noter(marque, bandeau, etat, essais=essais, maintenant=maintenant, cause=res.cause, carte=carte, reco=reco)
    return etat


def _enregistrer(marque: Marque, lus: list[dict[str, Any]], resultats: list[Any], maintenant: datetime,
                 *, avant: int) -> tuple[list[Any], list[str]]:
    """Range le résultat de chaque groupe dans la marque de chacun de ses bandeaux (`avant` : l'essai que cette passe
    ajoute, 0 quand `en-cours` l'a déjà compté). Rend les résultats dont la cause se dit, et la cause de chaque bandeau
    abandonné : elle ne se dit qu'au premier essai et à l'abandon, sinon une panne de l'API ferait un message par heure."""
    dits, abandons = [], []
    for res in resultats:
        muet = False
        for rang in res.groupe:
            essais = marque.entrees.get(cle(lus[rang]), {}).get("essais", 0) + avant
            if _noter_retenue(marque, lus[rang], res, essais, maintenant) == "abandon":
                abandons.append(res.cause)
                muet = True
            muet = muet or (res.etat == "echec" and essais != 1)
        if not muet:
            dits.append(res)
    return dits, abandons


def _creer_seul(source_id: str, episode: dict[str, Any], lus: list[dict[str, Any]], marque: Marque,
                rangs: list[int], maintenant: datetime, provider: str) -> list[Any]:
    """La création, sans appel, des cartes dont la reco est retenue depuis une panne (`a-creer`) : un groupe par titre."""
    import reecoute_bandeaux as rb
    par_titre: dict[str, list[int]] = {}
    for rang in rangs:
        entree = marque.entrees[cle(lus[rang])]
        retenue = entree.get("reco")
        if isinstance(retenue, dict) and isinstance(retenue.get("reco"), dict):
            par_titre.setdefault(str(retenue["reco"].get("title")), []).append(rang)
        else:  # une marque modifiée à la main : on redemande, les essais bornent
            noter(marque, lus[rang], "echec", essais=entree["essais"], maintenant=maintenant,
                  cause="reco retenue illisible")
    resultats = []
    for groupe in par_titre.values():
        retenue = marque.entrees[cle(lus[groupe[0]])]["reco"]
        resultats.append(rb.Resultat(groupe, lus[groupe[0]]["titre"], "retenue", reco=retenue["reco"],
                                     minutage=retenue.get("minutage"), modele=retenue.get("modele")))
    rb.creer(source_id, episode, resultats, common.transcript_path_for(source_id, episode["guid"]), provider)
    return resultats


def _choisir(source_id: str, guid: str, marque: Marque, maintenant: datetime, vue: dict[str, Any]):
    """Le `choisir` de `reecouter_episode` : écrit `couvert` (fondu, rappel, ou bruit : sans appel) et `en-cours` (un essai
    de plus) dans la marque, en une écriture, avant tout appel. Si elle échoue, il lève : aucun appel n'a lieu. Raccourci
    accepté : tous les groupes de l'épisode passent `en-cours` ensemble, pas grappe par grappe."""
    def essais(lus: list[dict[str, Any]], rang: int) -> int:
        return marque.entrees.get(cle(lus[rang]), {}).get("essais", 0)

    def choisir(lus: list[dict[str, Any]], classement: Any) -> list[list[int]]:
        vue["lus"] = lus
        a_voir = set(dus(lus, marque, maintenant).a_voir)
        for rang in a_voir:
            sort = classement.sorts[rang]
            if sort.sort != "libre":
                noter(marque, lus[rang], "couvert", essais=essais(lus, rang), maintenant=maintenant,
                      cause=f"{sort.sort} ({sort.raison})" if sort.raison else sort.sort)
        # un bandeau déjà vu est retiré de son groupe, et un groupe vidé n'est pas demandé
        groupes = [g for groupe in classement.a_creer() if (g := [r for r in groupe if r in a_voir])]
        for rang in (r for g in groupes for r in g):
            noter(marque, lus[rang], "en-cours", essais=essais(lus, rang) + 1, maintenant=maintenant)
        ecrire(source_id, guid, marque)
        return groupes
    return choisir


def lien(review_url: str, guid: str) -> str:
    return f"{review_url.rstrip('/')}/ep?guid={urllib.parse.quote(guid, safe='')}"


def message(episode: dict[str, Any], resultats: list[Any], abandons: list[str], abimee: bool, review_url: str) -> str:
    """« 🖥️ T : réécoute autour des bandeaux de l'écran », le suffixe de l'extraction (`nouvelle_reco._suffixe`), l'abandon
    s'il y a lieu, la marque mise de côté s'il y a lieu, puis le lien."""
    causes = sorted({c for c in abandons if c})
    abandon = (f" (réécoute abandonnée après {ESSAIS_MAX} essais pour {len(abandons)} bandeau(x) de l'écran"
               f"{' : ' + '; '.join(causes) if causes else ''})" if abandons else "")
    mise_de_cote = " (marque du rapprochement illisible, mise de côté : l'épisode repart sans bandeau déjà vu)" if abimee else ""
    return (f"🖥️ {episode.get('title') or episode['guid']} : réécoute autour des bandeaux de l'écran"
            f"{nouvelle_reco._suffixe(resultats)}{abandon}{mise_de_cote}\n{lien(review_url, episode['guid'])}")


# ===== l'étape =================================================================
def _traiter(source_id: str, episode: dict[str, Any], j: Jugement, state: dict[str, Any], notify: Callable[[str], None],
             client: Any, modele: str, secours: str | None, review_url: str, maintenant: datetime, provider: str) -> None:
    """Un épisode jugé « travail », sous le verrou : la marque abîmée mise de côté, les abandons sans appel, les créations
    reprises sans appel, puis la réécoute des bandeaux jamais vus. Chaque écriture de la marque précède l'appel suivant."""
    import reecoute_bandeaux as rb
    from liens_avant_relecture import ETAT
    guid, lus, marque = episode["guid"], j.lus, j.marque
    abimee = marque.ecarter
    if abimee:
        ecarter(source_id, guid)
        marque = lire(source_id, guid)
    rangs = dus(lus, marque, maintenant)
    abandons = [marque.entrees[cle(lus[rang])].get("cause", "") for rang in rangs.a_abandonner]
    for rang in rangs.a_abandonner:
        entree = marque.entrees[cle(lus[rang])]
        noter(marque, lus[rang], "abandon", essais=entree["essais"], maintenant=maintenant,
              cause=entree.get("cause", ""), carte=entree.get("carte"))
    resultats = _creer_seul(source_id, episode, lus, marque, rangs.a_creer, maintenant, provider) if rangs.a_creer else []
    dits, abandons_creation = _enregistrer(marque, lus, resultats, maintenant, avant=1)
    ecrire(source_id, guid, marque)
    appel: list[Any] = []
    if rangs.a_voir:
        vue: dict[str, Any] = {}
        appel = rb.reecouter_episode(source_id, guid, client, modele, secours, provider,
                                     _choisir(source_id, guid, marque, maintenant, vue))
        if appel:
            dits_appel, abandons_appel = _enregistrer(marque, vue["lus"], appel, maintenant, avant=0)
            ecrire(source_id, guid, marque)
            dits, abandons = dits + dits_appel, abandons + abandons_appel
    abandons += abandons_creation
    if any(r.carte for r in resultats + appel):  # chercher-liens du passage suivant cherche les liens de ces cartes
        state[ETAT] = [g for g in state.get(ETAT) or [] if g != guid]
    if any(r.etat not in ("promo", "sans_transcription") for r in appel) or abandons or abimee:
        notify(message(episode, dits, abandons, abimee, review_url))


def _refus_guid(source_id: str, guid: str, state: dict[str, Any]) -> str:
    """Pourquoi `--guid` refuse cet épisode, ou « »."""
    from publier_episode import relu
    if guid not in state["extracted"]:
        return "il n'est pas encore extrait"
    if guid in state["finalized"] or guid in state["published"]:
        return "il est déjà finalisé ou publié"
    if relu(nouvelle_reco.cartes_episode(source_id, guid, strict=True)):
        return "il est relu de bout en bout : la chaîne ne lui crée aucun brouillon"
    return ""


def executer(source_id: str, notify: Callable[[str], None], state: dict[str, Any],
             episodes: list[tuple[Path, dict[str, Any]]], *, review_url: str,
             lock: Callable[[], contextlib.AbstractContextManager[None]],
             client_factory: Callable[[], Any] | None = None, model: str | None = None, guid: str | None = None,
             env: Mapping[str, str] = os.environ, maintenant: datetime | None = None, provider: str = "anthropic") -> int:
    """L'étape `rapprocher` et `rapprocher --guid` : 0 si tout va (y compris interrupteur coupé, où elle ne fait rien), 1
    sinon (verrou tenu, client en panne, épisode en panne, ou `--guid` refusé). Prend le verrou de la chaîne et refait
    tout le jugement dessus, juste avant d'écrire et de payer. `state` est modifié en place (`liensCherches`) : l'appelant
    le sauve. `--guid` exige l'interrupteur mis et un épisode extrait, ni relu ni finalisé ; il l'inscrit, page arrêtée."""
    import bandeaux_v1
    from review_lock import LockBusy
    from traiter_nouveaux_episodes import _clear_error, _report_once
    if not bandeaux_v1.actif(env):
        if guid:
            log.error("rapprocher --guid %s refusé : %s n'est pas mis à 1", guid, bandeaux_v1.VARIABLE)
            return 1
        log.info("étape inactive (%s absent)", bandeaux_v1.VARIABLE)
        return 0
    if guid:
        episodes = [c for c in episodes if c[1]["guid"] == guid]
        if not episodes:
            log.error("rapprocher --guid %s refusé : épisode inconnu", guid)
            return 1
    maintenant = maintenant or _maintenant()
    client = modele = secours = None
    try:
        with lock():
            _clear_error(state, "rapprochement:verrou")
            code = 0
            for _, episode in episodes:
                g, titre = episode["guid"], episode.get("title") or episode["guid"]
                try:
                    if guid:
                        if refus := _refus_guid(source_id, g, state):
                            log.error("rapprocher --guid %s refusé : %s", g, refus)
                            return 1
                        inscrire(source_id, g)
                    j = juger(source_id, episode, state, maintenant)
                    if j.statut != "travail":
                        continue
                    if client is None:
                        client, modele, secours = _client(client_factory, model)
                    _traiter(source_id, episode, j, state, notify, client, modele, secours, review_url, maintenant,
                             provider)
                except _ClientEnPanne as exc:  # rien n'est écrit, aucun essai n'est compté
                    _report_once(state, "rapprochement:client", f"⚠️ Rapprochement des bandeaux impossible : {exc}", notify)
                    return 1
                except Exception as exc:  # noqa: BLE001 — l'épisode suivant doit passer
                    _report_once(state, f"rapprochement:{g}",
                                 f"⚠️ Rapprochement des bandeaux impossible pour « {titre} » : {exc}", notify)
                    code = 1
                else:
                    _clear_error(state, f"rapprochement:{g}")
            _clear_error(state, "rapprochement:client")
            return code
    except LockBusy as exc:
        _report_once(state, "rapprochement:verrou",
                     f"⚠️ Rapprochement des bandeaux repoussé, la page de validation tient le verrou : {exc}", notify)
        return 1


class _ClientEnPanne(Exception):
    pass


def _client(client_factory: Callable[[], Any] | None, model: str | None) -> tuple[Any, str, str | None]:
    """Le client, le modèle et son secours, comme `extraire`."""
    import modeles_llm
    if client_factory is None:
        from common import make_anthropic_client as client_factory
    if model is None:
        model = modeles_llm.modele_extraction()
    secours = modeles_llm.modele_secours()
    try:
        client = client_factory()
    except Exception as exc:
        raise _ClientEnPanne(str(exc)) from exc
    modeles_llm.noter_capacites(client, model)
    return client, model, secours if secours != model else None
