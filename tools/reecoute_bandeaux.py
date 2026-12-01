"""reecoute_bandeaux.py — réécouter l'audio autour d'un bandeau de l'écran qui n'a pas de carte.

Décisions d'Étienne du 1/12/2026 :
- 15 h 48 : « il peut y avoir une oeuvre à l'audio sans bandeau mais pas d'oeuvre au bandeau sans l'audio » : une carte
  ne se fait plus du texte lu à l'écran, mais d'une œuvre que le modèle retrouve dans l'audio autour du bandeau ;
- 15 h 50 : cette œuvre peut être dite sous son titre anglais ou sous un titre faux (« Docteur Strangelove » pour
  « DOCTEUR FOLAMOUR », « le succès énorme de De Gaulle » pour « LA BATAILLE DE GAULLE »).

Pour chaque groupe de bandeaux à créer (`cartes_bandeaux.Classement.a_creer`), le modèle relit les lignes de transcription
de la fenêtre du groupe (de 90 s avant le début de chaque bandeau à 30 s après sa fin) ; l'indication du texte lu à
l'écran est la première ligne de l'extrait (`consigne_extraction.INDICATION_REECOUTE`). Des fenêtres qui se chevauchent,
venues de groupes différents, font un seul appel. La promo de l'émission (le bandeau porte le titre de la source, lu dans
la source) ne déclenche aucun appel : « UN BON MOMENT- ALBERT DUPONTEL » n'est pas une œuvre recommandée.

Une carte au plus par groupe. Une reco est refusée si : elle porte le titre de la source ; elle ne ressemble strictement à
aucun bandeau du groupe (`cartes_bandeaux.ressemblance_stricte`) ; sa citation n'est dite dans aucune des fenêtres de
l'appel (`caler_citations.trouver`, fenêtre par fenêtre, sur les lignes lues dans le fichier, jamais dans l'extrait, qui
porte l'indication) ; sa citation ne contient en entier ni le titre proposé, ni le titre de l'écran, ni le champ `dit` du modèle
(les mots par lesquels l'œuvre y est nommée, son titre anglais ou inexact : `cartes_bandeaux.cite` ; sans elle, une phrase
quelconque de la fenêtre ferait une œuvre que l'audio ne dit pas). Entre les recos restantes : le même
titre avant le morceau commun, puis le plus long morceau. La carte est refusée à la création si le titre de la reco
ressemble à celui d'une carte de l'épisode (`cartes_bandeaux.rappel`, cartes relues juste avant chaque création).

Une fiche ou une transcription illisible arrête la réécoute de l'épisode avant tout appel (`nouvelle_reco.cartes_episode`
et `cartes_bandeaux.lire_lignes`, `strict`) : une carte de l'audio qu'on n'a pas pu lire ferait un doublon, une transcription
qu'on n'a pas pu lire ferait dire « sans transcription ». Une panne à la création d'un groupe est dite pour ce groupe seul.

`reecouter` appelle le modèle et choisit, sans rien écrire. `creer` écrit, par `nouvelle_reco.allouer` : jamais par
`extract_recos._persist_recos`, donc une carte de l'audio n'est jamais modifiée ni retirée. Un appel en échec n'est jamais
relancé de lui-même : le groupe reste dans la liste de la relecture, avec son bouton. La chaîne l'appelle par l'étape `rapprocher` (`rapprochement_bandeaux`).
"""
from __future__ import annotations

import logging
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import bandeaux_v1
import cartes_bandeaux
import common
import extraction_mesures as _mesures
import graphies
import lire_bandeaux
import modeles_llm
import nouvelle_reco
import telemetry
from caler_citations import (
    corriger_noms,
    horodatage,
    mots_courants,
    mots_courants_source,
    noms_de,
    secondes,
    trouver,
)
from common import log, read_json, reco_prefix
from consigne_extraction import INDICATION_REECOUTE, SYSTEM_PROMPT, USER_TEMPLATE
from titres import meme_titre
from transcription_mesures import saison

AVANT_S = 90  # la fenêtre d'un bandeau court de son début moins 90 s à sa fin plus 30 s
APRES_S = 30
_HORODATAGE = re.compile(r"\[(\d\d:\d\d:\d\d)\]")
_AUCUNE = (2, 0)  # rang d'une reco qui ne ressemble à aucun bandeau
Intervalle = tuple[int, int]


@dataclass
class Resultat:
    """Ce qui est arrivé à un groupe de bandeaux. `etat` : `promo`, `sans_transcription`, `echec`, `vide`, `refusees`,
    `retenue` (choisie, pas encore écrite), puis `couverte` ou `creee` après `creer`."""
    groupe: list[int]
    titre: str                                  # lu à l'écran, premier bandeau du groupe
    etat: str = ""
    cause: str = ""
    reco: dict[str, Any] | None = None          # la reco gardée, normalisée
    minutage: int | None = None                 # seconde de la ligne où sa citation est dite
    refusees: list[tuple[str, str]] = field(default_factory=list)   # (titre, raison)
    modele: str | None = None                   # le modèle qui a répondu (le secours, s'il a servi)
    carte: tuple[str, Path] | None = None       # (id, fichier) de la carte créée


def _fixer(res: Resultat, etat: str, cause: str = "") -> None:
    res.etat, res.cause = etat, cause
    log.log(logging.WARNING if etat == "echec" else logging.INFO,
            "Réécoute du bandeau « %s » : %s%s", res.titre, etat, f" ({cause})" if cause else "")


def _refuser(res: Resultat, titre: str, raison: str) -> None:
    res.refusees.append((titre, raison))
    log.info("Réécoute du bandeau « %s » : « %s » refusée (%s)", res.titre, titre, raison)


# ===== les fenêtres ============================================================
def _reunir(intervalles) -> list[Intervalle]:
    reunis: list[Intervalle] = []
    for debut, fin in sorted(intervalles):
        if reunis and debut <= reunis[-1][1]:
            reunis[-1] = (reunis[-1][0], max(reunis[-1][1], fin))
        else:
            reunis.append((debut, fin))
    return reunis


def _dans(t: int, intervalles: list[Intervalle]) -> bool:
    return any(debut <= t <= fin for debut, fin in intervalles)


def _grappes(fenetres: dict[int, list[Intervalle]]) -> list[list[int]]:
    """Les rangs de groupes dont les fenêtres se chevauchent, de proche en proche : un appel chacune, dans l'ordre du temps."""
    grappes: list[tuple[list[int], list[Intervalle]]] = []
    for rang, intervalles in fenetres.items():
        rangs, tous = [rang], list(intervalles)
        for g in [g for g in grappes if any(a[0] <= b[1] and b[0] <= a[1] for a in g[1] for b in intervalles)]:
            grappes.remove(g)
            rangs += g[0]
            tous += g[1]
        grappes.append((sorted(rangs), _reunir(tous)))
    return sorted(g[0] for g in grappes)


def _extrait(chemin: Path, indications: list[str], intervalles: list[Intervalle]) -> str:
    """Les indications, puis les lignes brutes de la transcription qui commencent dans une fenêtre."""
    lignes = []
    for brute in chemin.read_text(encoding="utf-8", errors="replace").splitlines():
        m = _HORODATAGE.match(brute)
        if m and _dans(secondes(m[1]), intervalles):
            lignes.append(brute)
    return "\n".join([*indications, *lignes])


# ===== l'appel =================================================================
def _avec_dit(er: Any, brute: dict[str, Any]) -> dict[str, Any] | None:
    """La reco normalisée, avec le champ `dit` du modèle (les mots par lesquels l'œuvre est nommée dans la citation) que
    la normalisation de l'extraction ne garde pas ; `_choisir` le lit et le retire avant d'écrire une carte."""
    reco = er._normalize_reco(brute)
    if reco and isinstance(brute.get("dit"), str) and brute["dit"].strip():
        reco["dit"] = brute["dit"].strip()
    return reco


def _appeler(client: Any, source_id: str, source: dict, episode: dict, extrait: str, modele: str,
             secours: str | None, provider: str) -> tuple[list[dict[str, Any]], str]:
    """Les recos normalisées et le modèle qui a répondu. Comme l'extraction (`traiter_nouveaux_episodes._extraire_ou_secourir`) :
    modèle introuvable (404), puis le secours ; toute autre erreur remonte. Chaque appel est une étape `banner_relisten`."""
    import extract_recos as er  # ici : la page de relecture importe ce module et ne doit pas charger l'extraction
    hotes = er._intervenants(source, episode)

    def essayer(m: str) -> list[dict[str, Any]]:
        champs = _mesures.champs_etape(provider, m, "sync")
        # l'indication est hors des gabarits de l'extraction : son texte entre dans l'empreinte de l'étape
        empreinte = telemetry.llm.prompt_sha256(SYSTEM_PROMPT, USER_TEMPLATE, INDICATION_REECOUTE)
        champs = {**champs, "prompt_sha256": empreinte, "config": {**champs["config"], "prompt_sha256": empreinte}}
        with telemetry.stage("banner_relisten", source_id=source_id, command="reecoute_bandeaux",
                             episode_guid=episode["guid"], season=saison(episode), **champs):
            brutes = er._call_llm(client, m, source.get("title", source_id), hotes, extrait, provider)
        return [reco for brute in brutes if (reco := _avec_dit(er, brute))]

    try:
        return essayer(modele), modele
    except Exception as exc:
        if not (secours and modeles_llm.modele_introuvable(exc)):
            raise
    modeles_llm.noter_capacites(client, secours)
    return essayer(secours), secours


# ===== le choix ================================================================
def _rang(raison: str) -> tuple[int, int]:
    """`meme_titre` avant le morceau commun, puis le plus long morceau."""
    if not raison:
        return _AUCUNE
    return (0, 0) if raison == "meme_titre" else (1, -int(raison.split()[1]))


def _choisir(grappe: list[int], resultats: list[Resultat], lus: list[dict], lignes: list, fenetres: dict,
             recos: list[dict[str, Any]], titre_source: str, modele: str) -> None:
    gardees: dict[int, list[tuple[tuple[int, int], dict, int]]] = {r: [] for r in grappe}
    tout = _reunir(i for g in grappe for i in fenetres[g])  # la citation se cherche fenêtre par fenêtre, dans tout l'appel
    for reco in recos:
        reco = dict(reco)
        dit = reco.pop("dit", None)  # une aide pour juger la citation, pas un champ de carte
        titre = reco["title"]
        if meme_titre(titre, titre_source):
            for r in grappe:
                _refuser(resultats[r], titre, "titre de la source")
            continue
        rangs = {r: min(_rang(cartes_bandeaux.ressemblance_stricte(lus[i]["titre"], titre))
                        for i in resultats[r].groupe) for r in grappe}
        r = min(rangs, key=lambda k: (rangs[k], k))  # le groupe auquel la reco ressemble le plus, le premier à égalité
        if rangs[r] == _AUCUNE:
            for g in grappe:
                _refuser(resultats[g], titre, "ne ressemble à aucun bandeau à créer")
            continue
        seconde = next((s for debut, fin in tout if (s := trouver(
            reco.get("quote"), [ligne for ligne in lignes if debut <= ligne[0] <= fin])) is not None), None)
        if seconde is None:
            _refuser(resultats[r], titre, "citation introuvable dans la fenêtre")
        elif not cartes_bandeaux.cite(reco["quote"], titre, *(lus[i]["titre"] for i in resultats[r].groupe), dit=dit):
            _refuser(resultats[r], titre, "la citation ne nomme pas l'œuvre")
        else:
            gardees[r].append((rangs[r], reco, seconde))
    for r, candidates in gardees.items():
        if not candidates:
            _fixer(resultats[r], "refusees")
            continue
        (_, reco, seconde), *autres = sorted(candidates, key=lambda c: c[0])
        resultats[r].reco, resultats[r].minutage, resultats[r].modele = reco, seconde, modele
        for _, autre, _ in autres:
            _refuser(resultats[r], autre["title"], "une autre reco ressemble davantage")
        _fixer(resultats[r], "retenue")


def reecouter(source_id: str, episode: dict[str, Any], lus: list[dict], groupes: list[list[int]], chemin: Path,
              client: Any, modele: str, secours: str | None = None, provider: str = "anthropic") -> list[Resultat]:
    """Un `Resultat` par groupe de bandeaux à créer (`groupes` : les rangs dans `lus`), dans l'ordre reçu. N'écrit rien.
    `chemin` : la transcription de l'épisode. Un appel en échec, ou une réponse vide, laisse son groupe sans reco."""
    source = common.load_source(source_id)
    titre_source = source.get("title", source_id)
    lignes = cartes_bandeaux.lire_lignes(chemin, strict=True)
    resultats = [Resultat(g, lus[g[0]]["titre"]) for g in groupes]
    fenetres: dict[int, list[Intervalle]] = {}
    for r, res in enumerate(resultats):
        intervalles = _reunir((max(0, lus[i]["debut"] - AVANT_S), lus[i]["fin"] + APRES_S) for i in res.groupe)
        if cartes_bandeaux.ressemblance_stricte(res.titre, titre_source) == "meme_titre":
            _fixer(res, "promo", "titre de la source")
        elif not any(_dans(ligne[0], intervalles) for ligne in lignes):
            _fixer(res, "sans_transcription", "aucune ligne dans la fenêtre")
        else:
            fenetres[r] = intervalles
    for grappe in _grappes(fenetres):
        indications = [INDICATION_REECOUTE.format(titre=resultats[r].titre,
                                                  heure=horodatage(lus[resultats[r].groupe[0]]["debut"]))
                       for r in grappe]
        extrait = _extrait(chemin, indications, _reunir(i for r in grappe for i in fenetres[r]))
        try:
            recos, utilise = _appeler(client, source_id, source, episode, extrait, modele, secours, provider)
        except Exception as exc:  # noqa: BLE001 — un groupe en échec ne coupe ni les suivants ni la chaîne
            for r in grappe:
                _fixer(resultats[r], "echec", str(exc) or type(exc).__name__)
            continue
        if not recos:
            for r in grappe:
                _fixer(resultats[r], "vide", "sans œuvre à l'audio, ou réponse illisible")
        else:
            _choisir(grappe, resultats, lus, lignes, fenetres, recos, titre_source, utilise)
    return resultats


# ===== la création =============================================================
def creer(source_id: str, episode: dict[str, Any], resultats: list[Resultat], chemin: Path,
          provider: str = "anthropic") -> None:
    """Écrit la carte brouillon de chaque résultat `retenue`, par `nouvelle_reco.allouer`. Les cartes de l'épisode sont
    relues juste avant chaque création, celles de ce passage comprises : un titre déjà pris (`rappel`) ne crée rien."""
    guid = episode["guid"]
    courants: list = []  # lus au premier groupe qui crée, une fois
    for res in resultats:
        if res.etat != "retenue":
            continue
        try:  # une panne ne coupe ni les groupes suivants, déjà payés, ni le compte de ce qui est créé
            _creer_un(source_id, guid, episode, res, chemin, provider, courants)
        except Exception as exc:  # noqa: BLE001
            cause = f"{exc}" or type(exc).__name__
            _fixer(res, "echec", f"carte {res.carte[0]} créée, mais {cause}" if res.carte else cause)


def _creer_un(source_id: str, guid: str, episode: dict[str, Any], res: Resultat, chemin: Path, provider: str,
              courants: list) -> None:
    import extract_recos as er
    cartes = nouvelle_reco.cartes_episode(source_id, guid, strict=True)
    if trouvee := cartes_bandeaux.rappel(res.reco["title"], cartes):
        carte = cartes[trouvee[0]]
        _fixer(res, "couverte", f"{carte.get('id')} « {carte.get('title')} »")
        return
    if not courants:
        courants.append(mots_courants_source(source_id) or mots_courants(cartes_bandeaux.lire_lignes(chemin, strict=True)))
    reco = {**res.reco, "timestamp": horodatage(res.minutage)}  # sa citation a été trouvée : `quote` existe
    reco["quote"] = corriger_noms(reco["quote"], noms_de(reco), courants[0])[0]
    carte = er._create_reco(source_id, guid, reco, reco_prefix(source_id), 0, provider,
                            transcript_source=episode.get("transcriptSource") or "acast",
                            transcript_model=episode.get("transcriptModel"), llm_model=res.modele, worker="bandeau")
    carte.pop("id")  # l'id est celui du nom de fichier, donné par l'allocation
    new_id, fichier = nouvelle_reco.allouer(source_id, guid, carte)
    res.carte = (new_id, fichier)
    graphies.garder_brouillon(source_id, {**carte, "id": new_id})
    _fixer(res, "creee", new_id)


def reecouter_episode(source_id: str, guid: str, client: Any, modele: str, secours: str | None = None,
                      provider: str = "anthropic", choisir: Any = None, env: Mapping[str, str] = os.environ) -> list[Resultat]:
    """La règle entière pour un épisode : rien, interrupteur `RECO_BANDEAUX` coupé (lu dans `env`) ou fichier des bandeaux pas `lu` ;
    sinon `reecouter`, puis `creer` (sans groupe à créer, aucun appel).

    `choisir(lus, classement)` rend les groupes à demander (des rangs dans `lus`) ; par défaut, ceux de
    `classement.a_creer()`. L'étape `rapprocher` passe le sien : il retire les bandeaux déjà vus et note la marque avant
    tout appel (s'il lève, aucun appel n'a lieu)."""
    if not bandeaux_v1.actif(env) or not (lus := lire_bandeaux.bandeaux_lus(source_id, guid)):
        return []
    chemin = common.transcript_path_for(source_id, guid)
    lignes = cartes_bandeaux.lire_lignes(chemin, strict=True)
    classement = cartes_bandeaux.classer(lus, nouvelle_reco.cartes_episode(source_id, guid, strict=True), lignes)
    groupes = classement.a_creer() if choisir is None else choisir(lus, classement)
    episode = read_json(common.find_episode_by_guid(source_id, guid))
    resultats = reecouter(source_id, episode, lus, groupes, chemin, client, modele, secours, provider)
    creer(source_id, episode, resultats, chemin, provider)
    return resultats
