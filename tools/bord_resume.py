"""bord_resume.py — le résumé que la chaîne envoie au `/bord` du site (BV-4a, T9, plan § 2 et § 3).

`construire` assemble, avec l'horloge donnée (F15), les blocs lus par les modules de T3 à T8 : passages, épisode, à faire,
liens morts, système, graphies, issue du dernier envoi, titres. La forme est celle que le site contrôle à la réception
(`validerResume`, `src/lib/bord/resume-recu.mjs`) : `tests/fixtures/bord/resume-chaine.json`, écrite par ce code, lui est
passée par `tests/bord/resumeChaine.test.ts` (F1).

CHAQUE BLOC TIENT SEUL (C3, F4)
-------------------------------
Un module qui lève met son bloc à `null` (« inconnu » pour le site, jamais vide) et dit la panne au journal, par son type
seul ; les autres blocs partent. Les groupes de relecture (`load_groups`, lent : tout le corpus) ne se lisent qu'une fois,
pour l'épisode et pour « À faire ».

CE QUE LA CHAÎNE LAISSE À BV-4b (Q-B4a-5, option A, 8/12/2026)
---------------------------------------------------------------
Interrupteur `RECO_BORD_CLICS` coupé (le défaut) : `reseaux`, `sorties` et `actions` sont à `null`, et aucun lien n'est
retirable (`lire_liens` ne reçoit pas `retirer`, ni les adresses écartées ou portées : celles-ci ne se lisent qu'allumé) : aucun bouton. `garde_q_b4a_5` (C6) lève si l'une de ces valeurs devient vraie : c'est
un défaut de code, et `bord_envoi` n'envoie alors rien. La garde reste active interrupteur coupé (constat 12 du plan de BV-4b) ;
allumé (BV-4b-1, T3), elle laisse passer. Allumé, `sorties` est lu dans `sorties.json` par `bord_sorties` (BV-4b-2, T2, Q-B4a-3 A) :
fichier absent ou illisible, `null` ; le bloc suit l'interrupteur comme `reseaux`, pour que C6 ne perde aucune de ses trois clés.

LE BLOC `liensMorts`, INTERRUPTEUR ALLUMÉ (BV-4b-1, T6, plan de BV-4b § 2)
---------------------------------------------------------------------------
`lire_liens` reçoit `retirer=True` et les adresses déjà écartées : les boutons se rallument selon la règle de `bord_clics`, et une
adresse écartée n'est plus listée. Les cartes se lisent UNE fois par résumé (`_cartes_des_liens`), pour ce bloc et pour `actions`
(F2). Une lecture qui lève met les deux blocs à `null` : sans les cartes, on ne sait pas quelle adresse est écartée, et une liste
sans cette information montrerait un bouton à tort (F4).

LE BLOC `actions`, INTERRUPTEUR ALLUMÉ (BV-4b-1, T3, plan de BV-4b § 2, constats 2 et 6)
-----------------------------------------------------------------------------------------
Deux listes, les rapports d'abord : un rapport par clic de `remises.json` dont l'issue n'est pas « attendre », puis un état
dérivé « en attente de publication » par adresse du dernier rapport déjà écartée par une carte prise (sans lui, un clic
`faite` dont le bouton ne reviendrait plus ne serait plus listé). Schéma du site : `{liste ≤ 50, total}`, `pr: null`. « Écartée »
et « portée » se jugent PAR ŒUVRE (`_etat_des_liens`, revue de BV-4b-1, tour 1) : écartée quand chaque œuvre dont une reco la cite l'a
rejetée, portée quand l'une la porte (`liens_oeuvre.cartes_prises`, clé dans le contexte de l'œuvre, `cle_sure`, F11). Une lecture qui lève met le bloc à `null`.

LE BLOC `reseaux` ET LA CASE YOUTUBE, INTERRUPTEUR ALLUMÉ (BV-4b-1, T5, plan de BV-4b § 2)
------------------------------------------------------------------------------------------
`bord_reseaux.construire_bloc` : les trois derniers épisodes publiés au registre du publieur, avec leurs six réseaux ; `null` si le
registre ou `reseaux.json` ne se lit pas. Avec `appliquer_cases=True` (l'envoi seul), la case YouTube de chaque clic `youtube-fait`
remis se coche avant que les rapports soient jugés, puis le bloc se relit : le rapport « appliquée » ne part jamais avant la case
écrite (F17), et `bord_envoi` ne la fait qu'après ses contrôles C4 à C6 (premier résumé sans cases). Une application qui lève, ou un fichier illisible, laisse le clic sans rapport : il attend (F4). Sans `appliquer_cases`
(la commande d'affichage), rien ne s'écrit et aucun clic `youtube-fait` n'est rapporté.

C4 : LA TAILLE
--------------
Le site refuse un corps de plus de 64 Kio (413, connexion fermée sans lire). `serialiser` coupe les listes par la fin, les
titres d'abord (facultatifs), `afaire` en dernier ; les totaux restent vrais. Sinon `TropGros` : rien n'est envoyé.

LES TITRES
----------
Le site rend dans `GET /api/bord` les pages et les recos signalées qu'il ne sait pas titrer ; la chaîne les lit fiche par
fiche dans `src/content` (R-5 : coupe seule, jamais de filtre : ce sont des données du corpus). Un nom de fichier se déduit
d'un identifiant seulement s'il a la forme d'un nom sûr, et la fiche lue doit porter cet identifiant. La fiche d'une reco
s'appelle `<fin de l'id après le dernier tiret>.json` (`graphies.py` fait de même) ; une reco sans fiche n'est pas titrée.

Le dossier des rapports de liens est la constante `output/liens` ; son producteur en V2 est `liens-v2.sh` (le lundi à 1 h 15, BV-4b-3 ;
« Q-B4b-2 A », 9/12/2026). Le contrôle des liens de la V1 écrit, lui, hors de la racine de la V2 (T10). `liensMorts` vaut `None`
(« inconnu »), sans faux « aucun lien mort », tant qu'aucun rapport n'est lisible. Le dossier de la publication est celui du publieur
(`RECO_PUBLICATION_DOSSIER`).
"""
from __future__ import annotations

import argparse
import copy
import json
import re
import sys
from collections.abc import Callable, Collection, Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NamedTuple

import bord_clics
import bord_distant
import bord_reseaux
import bord_sorties
import common
import liens_oeuvre as lo
from bord_afaire import construire_afaire
from bord_contenu import lire_dernier_rapport, lire_graphies, lire_liens, morts_du_rapport
from bord_episode import instant, lire_episode, lire_etat
from bord_passages import lire_passages
from bord_propre import propre, titre
from bord_publication import lire_publication
from bord_systeme import lire_systeme
from common import log
from depot_oeuvres import DepotJson
from domain.registre_fichier import dossier_publieur
from lien_retire import etat_de_l_oeuvre

SOURCE = "un-bon-moment"
VERSION = 1
TAILLE_MAX = 64 * 1024
PAGES_MAX = 50
ACTIONS_MAX = 50  # `actions.liste` du site
REMISES = "remises.json"  # la dernière liste de clics remise par le site, écrasée à chaque réponse (`bord_envoi`, R-16)
RECOS_MAX = 20
_ETATS_ENVOI = ("ok", "refuse", "panne", "inconnu")
_SUR = re.compile(r"[A-Za-z0-9_-]{1,120}")
_PAGE = re.compile(r"/([A-Za-z0-9_-]{1,120})/(oeuvre|episode)/([A-Za-z0-9_-]{1,120})")
# Les listes que `serialiser` raccourcit, dans l'ordre : les titres tombent les premiers, « À faire » en dernier.
_COUPEES = (("titres", "pages"), ("titres", "recos"), ("liensMorts", "liste"), ("graphies", "plusVues"),
            ("passages", "liste"), ("afaire", "liste"), ("actions", "liste"))  # les rapports en dernier : ils acquittent les clics


class TropGros(Exception):
    """Le résumé ne tient pas dans `TAILLE_MAX` même sans aucune liste."""


def _bloc(nom: str, lire: Callable[[], Any]) -> Any:
    """Le bloc lu, ou `None` s'il lève : le type de la panne au journal, jamais son message (F4, C3)."""
    try:
        return lire()
    except Exception as exc:  # noqa: BLE001 — un bloc perdu ne fait pas perdre le résumé
        log.warning("bord : bloc « %s » illisible (%s) : envoyé à null", nom, type(exc).__name__)
        return None


def _json(chemin: Path) -> dict[str, Any] | None:
    try:
        donnees = common.read_json(chemin)
    except (OSError, ValueError):
        return None
    return donnees if isinstance(donnees, dict) else None


class _TitresRecos:
    """Titre d'une reco par son id, lu dans sa fiche à la demande (`lire_liens` n'appelle que `.get`).

    Ce n'est pas un `Mapping` : un mapping vide est faux, et `lire_liens` fait `titres or {}`.
    """

    def __init__(self, source_id: str) -> None:
        self._source = source_id

    def get(self, reco_id: Any, defaut: str | None = None) -> str | None:
        fin = reco_id.rsplit("-", 1)[-1] if isinstance(reco_id, str) else ""
        fiche = _json(common.recos_dir_for(self._source) / f"{fin}.json") if _SUR.fullmatch(fin) else None
        if fiche is None or fiche.get("id") != reco_id or not isinstance(fiche.get("title"), str) or not fiche["title"]:
            return defaut
        return fiche["title"]


def _titre_de_page(source_id: str, chemin: str) -> str | None:
    trouve = _PAGE.fullmatch(chemin)
    if trouve is None or trouve[1] != source_id:
        return None
    if trouve[2] == "oeuvre":
        return titre((_json(common.ITEMS_DIR / source_id / f"{trouve[3]}.json") or {}).get("title"), 200)
    for nom in (trouve[3], common.slugify(trouve[3])):
        fiche = _json(common.episodes_dir_for(source_id) / f"{nom}.json")
        if fiche is not None and fiche.get("guid") == trouve[3]:
            return titre(fiche.get("title"), 200)
    return None


def _titres(source_id: str, audience: Mapping[str, Any]) -> dict[str, Any]:
    """`titres` : les pages et les recos que le site a demandés, titrés quand une fiche les nomme."""
    pages = []
    for chemin in audience.get("pagesATitrer") or ():
        t = _titre_de_page(source_id, chemin) if isinstance(chemin, str) else None
        if t is not None and len(pages) < PAGES_MAX:
            pages.append({"chemin": chemin, "titre": t})
    recos = []
    signalements = audience.get("signalements")
    for s in (signalements.get("enAttente") if isinstance(signalements, Mapping) else None) or ():
        source, reco_id = (s.get("source"), s.get("recoId")) if isinstance(s, Mapping) else (None, None)
        if not (isinstance(source, str) and isinstance(reco_id, str) and _SUR.fullmatch(source) and _SUR.fullmatch(reco_id)):
            continue
        t = titre(_TitresRecos(source).get(reco_id), 200)
        if t is not None and len(recos) < RECOS_MAX:
            recos.append({"source": source, "id": reco_id, "titre": t, "page": f"/{source}/report/{reco_id}"})
    return {"pages": pages, "recos": recos}


def _envoi() -> dict[str, Any] | None:
    """L'issue de l'envoi d'avant (`envoi.json`) ; `None` (inconnue) si elle manque ou est illisible : jamais `ok` par défaut."""
    chemin = bord_distant.dossier() / "envoi.json"
    try:
        bloc = json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        log.warning("bord : envoi.json illisible (%s) : issue du dernier envoi inconnue", type(exc).__name__)
        return None
    quand = bloc.get("quand") if isinstance(bloc, dict) else None
    if not (isinstance(bloc, dict) and bloc.get("etat") in _ETATS_ENVOI and {"quand", "raison"} <= set(bloc)
            and (quand is None or instant(quand) is not None)):
        log.warning("bord : envoi.json de forme inattendue : issue du dernier envoi inconnue")
        return None
    return {"etat": bloc["etat"], "quand": None if quand is None else instant(quand),
            "raison": None if bloc["raison"] is None else propre(bloc["raison"], 120)}


class LectureLiens(NamedTuple):
    """Ce que `liensMorts` et `actions` lisent ensemble, une fois par résumé : les clics remis, le rapport lu (`None` : aucun lisible), ses
    morts, et les adresses écartées et portées (jugées œuvre par œuvre, `_etat_des_liens`)."""

    remises: list[bord_clics.Clic]
    rapport: dict[str, Any] | None
    morts: dict[str, list[str]] | None
    ecartees: set[str]
    portees: set[str]


def _etat_des_liens(source_id: str, morts: Mapping[str, Sequence[str]], cibles: Collection[str]) -> tuple[set[str], set[str]]:
    """`(écartées, portées)` parmi les adresses du rapport et les cibles des clics, jugées PAR ŒUVRE (revue de BV-4b-1, tour 1, constats 1, 3 et 11).

    - Une adresse du rapport est **écartée** quand chaque œuvre **concernée** l'a rejetée (revue, tour 2, constat 4 : une œuvre est
      concernée quand une reco la cite au rapport et qu'elle porte l'adresse ou l'a rejetée ; une œuvre qui la cite sans la porter ni
      l'avoir rejetée n'a rien à écarter et ne compte pas, comme l'étape `bord-clics`, qui n'écrit que dans les cartes qui la portent ;
      aucune œuvre concernée : pas écartée) : le rejet d'une œuvre n'écarte pas l'adresse que la reco d'une autre porte encore. Elle est **portée** quand l'une de ces œuvres la porte (cartes
      prises, fiche). Une adresse que le rapport ne cite plus (son clic est appliqué) est écartée quand une œuvre a posé son rejet.
    - Chaque clé se calcule dans le contexte de l'œuvre (`lien_retire.etat_de_l_oeuvre`, la règle du retrait : `@poignée`,
      `youtubeChannelId`, F2, F11), jamais sans lui.
    - Les œuvres lues : celles des recos qui citent une adresse du rapport, et toute œuvre dont une carte porte un rejet. Une lecture
      en panne lève : l'appelant met le bloc à `null`.
    """
    depot = DepotJson()
    mentions = depot.mentions(source_id)
    oeuvre_de = {m["id"]: m["itemId"] for m in mentions if isinstance(m["itemId"], str)}
    cartes = {i: doc for i, (_, doc) in depot.cartes(source_id, oeuvre_de).items()}
    citantes = {url: {oeuvre_de[r] for r in recos if r in oeuvre_de} for url, recos in morts.items()}
    des_morts = set().union(*citantes.values())
    a_lire = des_morts | {oeuvre_de[i] for i, carte in cartes.items() if carte.get("linksRejected")}
    etats = {oeuvre: etat_de_l_oeuvre(oeuvre, lo.cartes_prises(mentions, cartes, oeuvre),
                                      depot.lire_fiche(source_id, oeuvre) if oeuvre in des_morts else None)
             for oeuvre in sorted(a_lire)}
    ecartees: set[str] = set()
    portees: set[str] = set()
    for url in set(morts) | set(cibles):
        if url in morts:
            citantes_de_l_adresse = [etats[o] for o in citantes[url]]
            concernees = [e for e in citantes_de_l_adresse if e.porte(url) or e.a_rejete(url)]  # constat 4 : les autres n'ont rien à écarter
            if concernees and all(e.a_rejete(url) for e in concernees):
                ecartees.add(url)
            if any(e.porte(url) for e in citantes_de_l_adresse):
                portees.add(url)
        elif any(e.a_rejete(url) for e in etats.values()):
            ecartees.add(url)
    return ecartees, portees


etat_des_liens = _etat_des_liens  # nom public pour l'étape `bord-clics` du tour (BV-4b-1, T4) : une règle, une lecture (F2)


def _cartes_des_liens(source_id: str, dossier_liens: Path) -> LectureLiens:
    """`LectureLiens` : le rapport et les cartes, lus une fois par résumé (BV-4b-1, T6, F2 ; constat 10 : le rapport aussi)."""
    remises = bord_clics.lire_remises(bord_distant.dossier() / REMISES)
    rapport = lire_dernier_rapport(dossier_liens)
    morts = morts_du_rapport(rapport)
    cibles = [c.cible for c in remises if c.type == bord_clics.RETIRER]
    lire = morts is not None and bool(morts or cibles)
    ecartees, portees = _etat_des_liens(source_id, morts or {}, cibles) if lire else (set(), set())
    return LectureLiens(remises, rapport, morts, ecartees, portees)


def _actions(lecture: LectureLiens | None, reseaux: Mapping[str, Any] | None, fichier_reseaux: str = "ok") -> dict[str, Any]:
    """Le bloc `actions` : les rapports des clics remis, puis les états dérivés ; 50 au plus, `total` dit le vrai nombre.

    `lecture` : `_cartes_des_liens`, `None` s'il a levé (le bloc est alors `null`, les clics attendent, F4).
    `fichier_reseaux` : l'état de `reseaux.json` après l'application des cases (`bord_reseaux.appliquer`) ; autre que « ok », un clic
    `youtube-fait` dont la case est à écrire attend (pas de rapport « appliquée » avant l'écriture, F17).
    """
    if lecture is None:
        raise OSError("cartes des liens non lues")
    remises, morts, ecartees = lecture.remises, lecture.morts, lecture.ecartees
    etat = bord_clics.Etat(reseaux=reseaux, fichier_reseaux=fichier_reseaux, morts=morts, ecartees=ecartees, portees=lecture.portees)
    rapports = bord_clics.rapports(remises, {c.id: bord_clics.juger(c, bord_clics.BORD, etat) for c in remises})
    toutes = rapports + bord_clics.etats_derives(morts, ecartees, {r["id"] for r in rapports})
    return {"liste": toutes[:ACTIONS_MAX], "total": len(toutes)}


def _appliquer_cases(reseaux: Mapping[str, Any], maintenant: datetime, posees: dict[str, str] | None = None) -> tuple[str, bool]:
    """Coche les cases des clics `youtube-fait` remis (`bord_reseaux.appliquer`) ; `(état de reseaux.json, une case a changé)`.

    `posees` : la simulation (rien ne s'écrit ; les cases qui s'écriraient y sont notées)."""
    return bord_reseaux.appliquer(bord_clics.lire_remises(bord_distant.dossier() / REMISES), reseaux, maintenant=maintenant, posees=posees)


def _groupes_par_defaut(source_id: str) -> Any:
    from review_render import load_groups  # lent à importer : seulement quand on s'en sert
    return load_groups(source_id)


def construire(source_id: str, *, maintenant: datetime, audience: Mapping[str, Any] | None = None,
               dossier_tour: Path | None = None, dossier_publication: Path | None = None, dossier_liens: Path | None = None,
               db_path: Path | None = None, charger_groupes: Callable[[str], Any] | None = None,
               env: Mapping[str, str] | None = None, appliquer_cases: bool = False,
               simuler_cases: dict[str, str] | None = None) -> dict[str, Any]:
    """Le résumé de `source_id` à l'instant `maintenant` (avec fuseau). `audience` : `GET /api/bord`, pour les titres.

    `appliquer_cases` : l'envoi seul le demande ; il coche la case YouTube des clics remis avant de juger leurs rapports (BV-4b-1, T5).
    La commande d'affichage ne l'appelle pas : elle n'écrit rien, et un clic qu'elle n'a pas appliqué n'est pas rapporté « appliquée ».

    `simuler_cases` (revue, tour 2, constat 5) : comme `appliquer_cases`, mais RIEN ne s'écrit ; le résumé est celui qui partirait une fois
    les cases posées, et le dictionnaire reçoit `{guid: date}` des cases à poser. L'envoi juge ce résumé, puis écrit les cases (F17).
    """
    appliquer_cases = appliquer_cases or simuler_cases is not None
    if maintenant.tzinfo is None:
        raise ValueError("maintenant sans fuseau : le site refuserait `genere`")
    sortie = common.OUTPUT_DIR
    # T10 : dans le conteneur, le publieur écrit sous `RECO_PUBLICATION_DOSSIER` (`/publication`), pas sous `output/` ; un registre lu
    # ailleurs serait « absent », donc vide, et le bord dirait « pas publié » à tort. Même règle que la réconciliation (F2).
    publication = _bloc("publication", lambda: lire_publication(
        dossier_publication or dossier_publieur(sortie / "publication" / "deja-publies.json", env)))
    groupes = _bloc("groupes de relecture", lambda: (charger_groupes or _groupes_par_defaut)(source_id))

    def une_fois(_source: str) -> Any:
        if groupes is None:
            raise OSError("groupes de relecture non lus")
        return groupes
    etat = lire_etat(source_id)  # une seule lecture par résumé : l'épisode et « à faire » s'en servent (revue de BV-4a, dernier tour, constat 7)
    finalises = etat.get("finalized") if etat else None
    allume = bord_clics.actif(env)
    dossier = dossier_liens or sortie / "liens"
    lecture = _bloc("cartes des liens", lambda: _cartes_des_liens(source_id, dossier)) if allume else None

    def lire_les_liens() -> dict[str, Any] | None:
        if allume and lecture is None:  # les adresses écartées sont inconnues : une liste avec des boutons mentirait (F4)
            raise OSError("cartes des liens non lues")
        if lecture is None:
            return lire_liens(dossier, maintenant=maintenant, titres=_TitresRecos(source_id))
        return lire_liens(dossier, maintenant=maintenant, titres=_TitresRecos(source_id), retirer=True,
                          ecartees=lecture.ecartees, portees=lecture.portees, rapport=lecture.rapport)  # le rapport déjà lu (constat 10)
    liens = _bloc("liensMorts", lire_les_liens)
    resume: dict[str, Any] = {
        "version": VERSION, "genere": maintenant.isoformat(timespec="seconds"),
        "passages": _bloc("passages", lambda: lire_passages(dossier_tour or sortie / "tour", maintenant)),
        "episode": _bloc("episode", lambda: lire_episode(
            source_id, publies=publication.publies if publication else None,
            heures_publication=publication.heures if publication else None, db_path=db_path, charger_groupes=une_fois,
            etat_chaine=etat)),
        "reseaux": None,
        "afaire": None,  # rempli plus bas, une fois `reseaux` et `sorties` lus (la clé garde sa place dans le JSON)
        "liensMorts": liens, "sorties": None,
        "systeme": _bloc("systeme", lambda: lire_systeme(source_id, maintenant=maintenant, db_path=db_path, env=env)),
        "graphies": _bloc("graphies", lire_graphies),
        "envoi": _bloc("envoi", _envoi), "actions": None}
    if allume:  # interrupteur allumé : les sorties (BV-4b-2, T2), le bloc `reseaux` (T5), les cases des clics remis, puis leurs rapports (T3)
        resume["sorties"] = _bloc("sorties", lambda: bord_sorties.construire_bloc(source_id, maintenant))

        def lire_reseaux() -> Any:
            return bord_reseaux.construire_bloc(source_id, publication=publication, cases_en_plus=simuler_cases)
        resume["reseaux"] = _bloc("réseaux", lire_reseaux)
        fichier = "ok" if appliquer_cases else "non-applique"  # autre que « ok » : les clics `youtube-fait` attendent (pas de faux rapport)
        if appliquer_cases and resume["reseaux"] is not None:
            # Une panne de l'application laisse l'état « illisible » : aucun rapport avant une case écrite (F17), le clic attend.
            fichier, change = _bloc("cases des réseaux", lambda: _appliquer_cases(resume["reseaux"], maintenant, simuler_cases)) or ("illisible", False)
            if change:  # une case a été posée : le bloc se relit, et dit « fait » pour l'épisode
                resume["reseaux"] = _bloc("réseaux", lire_reseaux)
        resume["actions"] = _bloc("actions", lambda: _actions(lecture, resume["reseaux"], fichier))
    plus = {"reseaux": resume["reseaux"], "sorties": resume["sorties"]} if allume else {}  # coupé : le défaut `ABSENT`, ni ligne ni « inconnu »
    resume["afaire"] = _bloc("afaire", lambda: construire_afaire(
        groupes=None if groupes is None else groupes[1:], publication=publication,
        finalises=set(finalises) if isinstance(finalises, list) else None, liens=liens,
        liens_ecartes=0 if lecture is None or not lecture.morts else len(lecture.ecartees & set(lecture.morts)), **plus))
    if audience is not None:
        titres = _bloc("titres", lambda: _titres(source_id, audience))
        if titres is not None:
            resume["titres"] = titres  # facultatif pour le site : la clé manque plutôt que de valoir `null`
    return resume


def garde_q_b4a_5(resume: Mapping[str, Any], env: Mapping[str, str] | None = None) -> None:
    """C6 : aucun bouton interrupteur coupé. Lève `AssertionError` (défaut de code, pas un état du monde) si un clic est permis.

    Constat 12 du plan de BV-4b : la garde reste active tant que `RECO_BORD_CLICS` n'est pas allumé ; allumé, elle laisse passer.
    """
    if bord_clics.actif(env):
        return
    liens = (resume.get("liensMorts") or {}).get("liste") or []
    if any(lien.get("retirable") is not False for lien in liens):
        raise AssertionError("Q-B4a-5 : un lien retirable est annoncé alors que l'interrupteur RECO_BORD_CLICS est coupé")
    for cle in ("reseaux", "sorties", "actions"):  # les trois que le résumé laisse à `null` (en-tête du module, constat 7)
        if resume.get(cle) is not None:
            raise AssertionError(f"Q-B4a-5 : « {cle} » devrait être null tant que l'interrupteur RECO_BORD_CLICS est coupé")


def _octets(resume: Mapping[str, Any]) -> bytes:
    return json.dumps(resume, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def serialiser(resume: Mapping[str, Any], maxi: int | None = None) -> bytes:
    """Le corps du `POST` : JSON compact en UTF-8 de moins de `maxi` octets (C4), listes coupées par la fin si besoin."""
    maxi = maxi or TAILLE_MAX
    corps = _octets(resume)
    if len(corps) <= maxi:
        return corps
    copie = copy.deepcopy(dict(resume))
    retirees = 0
    for bloc, cle in _COUPEES:
        liste = (copie.get(bloc) or {}).get(cle)
        while isinstance(liste, list) and liste and len(corps) > maxi:
            liste.pop()
            retirees += 1
            corps = _octets(copie)
    if len(corps) > maxi:
        raise TropGros(f"{len(corps)} octets pour {maxi} permis, listes vides")
    log.warning("bord : résumé coupé à %d octets (%d éléments de liste retirés)", len(corps), retirees)
    return corps


def main(argv: list[str] | None = None) -> int:
    """Affiche le résumé qui partirait maintenant (audience du cache, aucun appel au site, aucun envoi)."""
    parser = argparse.ArgumentParser(description="Affiche le résumé du tableau de bord, sans l'envoyer.")
    parser.add_argument("--source", default=SOURCE)
    maintenant = datetime.now(UTC)
    resume = construire(parser.parse_args(argv).source, maintenant=maintenant,
                        audience=bord_distant.lire(maintenant=maintenant)["donnees"])
    print(json.dumps(resume, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
