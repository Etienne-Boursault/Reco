"""sorties_annoncees.py — relancer chaque jour la recherche de liens d'un album ou d'un livre dont la sortie était annoncée.

Décision « R4 B », 27/11/2026 : l'éditeur note `releaseDate` sur une carte dont l'œuvre n'est pas
encore sortie ; du jour de la sortie à J+30, cette étape relance les passes de liens.

Repris de la V1 le 8/12/2026 (R4b-T2, la lecture ; R4b-T3, les écritures) avec les écarts
voulus du plan des reprises R4 à R6, § 1 : pas de git, donc pas de PR de contenu (« Q2 A »,
7/12/2026 : ce que la relance trouve s'écrira sur la carte, puis sur l'œuvre, et l'approbation de
l'écran « Publier » tient le rôle de la fusion) ; les cartes se lisent sur le disque
(`src/content/recos/<source>/`) et non sur `origin/main` ; trois interrupteurs d'O2-7
(`RECO_LIENS_REGLES`, `RECO_OEUVRE_RELECTURE`, `RECO_RATTACHEMENT`) doivent valoir `1`, sinon un lien
écrit sur une carte publiée n'atteindrait pas la fiche : l'étape rend 0 et alerte une fois.

Cadence : une fois par jour, au premier passage à partir de 6 h à Paris (repli UTC, à partir de 5 h,
sans `tzdata`). Sans `RECO_SORTIES_ANNONCEES=1` exact, l'étape s'arrête aussitôt, sans rien lire.
`--apercu` ignore la cadence et la variable, cherche sur une copie et affiche ; il n'écrit rien (ni
carte, ni fiche, ni état) et n'envoie aucun message. Les passes retenues sont celles des types
servis (`date_sortie.TYPES_V1`) : musique, boutique, jeux, YouTube Music, livres (PR 4).

La recherche suit celle de `liens_avant_relecture` avec les règles (EL-3) : mêmes passes sur une copie,
`fusionner_selon_regles` ; les rejets se comparent par clé. Les décisions de l'état et des messages
vivent dans `sorties_plan.py`.

Écritures (R4b-T3, § 5.1 du plan) : le verrou de la chaîne se prend avant toute lecture (tenu : code 75,
rien lu, rien noté, S9). Par carte aux adresses nouvelles, six contrôles (`_controler`, C1 à C6) se
jouent tous avant la première écriture, sur la carte relue à cet instant ; un refus n'écrit rien pour
cette carte et les autres continuent. Puis, dans l'ordre : `externalIds` par `ecrire_oeuvre` (carte
publiée), `links` de la carte, réunion sur la fiche, journaux, état, message Matrix (`_ecrire`,
`_traiter`). Une réunion en panne rend à la carte son contenu d'avant et ne note rien (S14) ; un
message qui ne part pas reste dans l'état et se renvoie au passage suivant (S12) ; `dernier_jour`
s'écrit en dernier. `--apercu` ne prend aucun verrou.

La sonde `sonde` (étape `a-sorties`, R4b-T4) lit sans verrou et répond « rien » (liste vide) sans la
variable, avant 6 h, le jour déjà traité, ou quand il n'y a vraiment rien à faire ; « du travail » pour une
carte en fenêtre, un ⏳ ou une annonce 🗓️ à envoyer, une carte illisible pas encore signalée, l'alerte S1b pas
encore partie, ou un reste à effacer (revue de R4b, 8/12/2026). Une sonde qui lève répond « du travail »
(D12) : l'étape tourne alors et échoue franchement. Sonde et étape lisent `env` de même (`None` : processus).

Revue de R4b, tour 1 : une carte dont une écriture échoue reprend ses octets d'avant, la panne se dit une
fois et les autres cartes passent (`_traiter`). Dernier tour : une fois la fiche réunie, la carte garde ses
liens (la fiche les a) ; la recherche, la fusion et les sabliers ont leur essai, une carte aux champs
mal formés (`types` compris) est illisible ; chaque message parti se note dans l'état avant l'étape
suivante ; `_restaurer` qui échoue se dit avec la panne ; le signal S1b et les pannes d'une carte sortie
du plan s'effacent.
"""
from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, NamedTuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

sys.path.insert(0, str(Path(__file__).resolve().parent))

import common
import ecrire_oeuvre as eo
import liens_brouillon as lb
import liens_journaux as lj
import liens_oeuvre as lo
import liens_reunion
import review_lock
import sorties_plan as sp
from common import log
from date_sortie import jour_a_paris
from liens_avant_relecture import (
    _corpus_valide,
    _lisible,
    _passes_par_defaut,
    _travailler_sur_copie,
    _urls,
)
from liens_fusion import cle_sure
from review_edit_sortie import _interrupteurs_coupes

Notify = Callable[[str], None]
Passe = Callable[[str, set[str]], Any]

VARIABLE = "RECO_SORTIES_ANNONCEES"
#: Passes des types servis (album, musique, livre, jeu) ; les autres ne trouveraient rien.
PASSES_RETENUES = ("musique", "boutique", "jeux", "YouTube Music", "livres")


def etat_path() -> Path:
    return common.OUTPUT_DIR / "pipeline" / "sorties-annoncees.json"


def _maintenant() -> datetime:
    return datetime.now(UTC)


def _ouvert(maintenant: datetime) -> bool:
    """6 h passées à Paris ; sans `tzdata`, 5 h passées en UTC (6 h l'hiver, 7 h l'été)."""
    try:
        return maintenant.astimezone(ZoneInfo("Europe/Paris")).hour >= 6
    except ZoneInfoNotFoundError:
        return maintenant.astimezone(UTC).hour >= 5


def _cartes(source: str) -> tuple[dict[str, tuple[Path, dict[str, Any]]], list[tuple[str, str]]]:
    """`({clé: (chemin, carte)}, [(clé, motif)])` des cartes de la source qui portent une `releaseDate`.

    Une carte illisible ou aux champs de liens mal formés (règle C) est rendue à part, jamais
    cherchée : elle ne fait pas tomber l'étape. Sans `releaseDate` dans ses octets, un fichier
    n'est pas lu plus loin : une carte brouillonne sans date ne se signale pas ici."""
    cartes: dict[str, tuple[Path, dict[str, Any]]] = {}
    illisibles = []
    for chemin in sorted(common.recos_dir_for(source).glob("*.json")):
        try:
            if b"releaseDate" not in chemin.read_bytes():
                continue
        except OSError:
            pass  # `lire_carte` en dit le motif
        lecture = lb.lire_carte(chemin)
        cle = f"{source}/{chemin.stem}"
        if lecture.doc is None:
            if lecture.etat == "illisible":
                illisibles.append((cle, f"carte illisible, sautée ({lecture.motif})"))
            continue
        champs = lb.champs_illisibles(lecture.doc)
        if champs:
            illisibles.append((cle, f"carte illisible, sautée (champs mal formés : {lb.motif_champs(champs)})"))
        else:
            cartes[sp.cle_de(lecture.doc)] = (chemin, lecture.doc)
    return cartes, illisibles


# --- la sonde -----------------------------------------------------------------------------

def a_sorties(source: str, _etat_chaine: Any, *, env: Mapping[str, str] | None = None,
              maintenant: Callable[[], datetime] = _maintenant,
              chemin_etat: Path | None = None) -> list[Any]:
    """Le travail du jour : cartes à relancer, ⏳ et annonces à envoyer, cartes illisibles à signaler, alerte
    S1b ou son oubli, pannes de cartes sorties du plan ; liste vide : rien à faire. Lit tout, n'écrit rien,
    peut lever. Mêmes règles que `_passage` (F2) ; `env` est lu de même (`None` : le processus)."""
    instant = maintenant()
    if (os.environ if env is None else env).get(VARIABLE) != "1" or not _ouvert(instant):
        return []
    etat = sp.lire_etat(chemin_etat or etat_path())
    if coupes := _interrupteurs_coupes(env):  # S1b : l'alerte est le seul travail, tant qu'elle n'est pas partie
        return [] if sp.deja_signale(etat, "interrupteurs", ",".join(coupes)) else [("interrupteurs", coupes)]
    if sp.effacer_signaux(etat, "interrupteurs") != etat:  # remis : l'oubli du signal est un travail, même un jour traité
        return [("interrupteurs", [])]
    jour = jour_a_paris(instant)
    if sp.jour_deja_traite(etat, jour):
        return []
    cartes, illisibles = _cartes(source)
    docs = [doc for _, doc in cartes.values()]
    plan = sp.plan_du_jour(docs, jour)
    return [*plan, *sp.sabliers(docs, jour, etat),
            *(("annonce", cle) for cle in sp.annonces_en_attente(etat)),
            *(("illisible", cle) for cle, _ in illisibles if not sp.en_erreur(etat, f"reco {cle}")),
            *([("perimees", None)] if sp.effacer_perimes(etat, plan) != etat else [])]


def sonde(source: str, etat_chaine: Any, **reglages: Any) -> list[Any]:
    """La sonde `a-sorties` : une sonde qui lève répond qu'il y a du travail (D12, comme `a-chercher-liens`)."""
    try:
        return a_sorties(source, etat_chaine, **reglages)
    except Exception as exc:  # noqa: BLE001 — toute panne de la sonde doit faire tourner l'étape.
        log.error("sonde a-sorties en panne, l'étape tournera pour échouer franchement : %s", exc)
        return [("panne", str(exc))]


# --- la recherche -------------------------------------------------------------------------

class Trouvaille(NamedTuple):
    """Une carte qui gagne des adresses jamais écrites : ce que `_controler` revoit (C1 à C6) puis que `_ecrire` écrit."""

    cle: str
    chemin: Path
    instantane: dict[str, Any]  # la carte au début des passes
    copie: dict[str, Any]  # la copie de travail, après les passes
    reel: lb.Lecture  # la carte relue (C1)
    resultat: lb.Resultat  # la fusion selon les règles (C3) ; `doc` n'est pas None
    nouvelles: list[str]  # C4 : adresses que la relance n'a pas encore écrites
    externes: dict[str, Any]  # `externalIds` nouveaux, pas encore écrits
    contexte: dict[str, Any]  # celui de l'œuvre, que `cle_sure` demande pour C4 et pour l'état


def _fusion(source: str, cle: str, chemin: Path, instantane: dict[str, Any], copie: dict[str, Any],
            reel: lb.Lecture, etat: dict[str, Any]) -> Trouvaille | None:
    """C3 et C4 : la fusion selon les règles (EL-3, rejets par clé), puis ce que la relance n'a pas déjà écrit."""
    contexte = lb.contexte_de_carte(reel.doc, copie, instantane).ctx
    sur_carte = {cle_sure(u, contexte) for u in _urls(reel.doc)}  # F11 : par clé, jamais par le texte
    # Une adresse déjà écrite puis retirée par l'éditeur (C4) n'entre pas dans la fusion : sinon R-L2 aurait
    # retiré la recherche qu'elle remplaçait, et les journaux noteraient un retrait qui n'a pas eu lieu.
    retirees = {cle_sure(u, contexte) for u in etat["ajoutees"].get(cle, [])} - sur_carte
    liens = copie.get("links")
    travail = {**copie, "links": [lien for lien in liens if not (isinstance(lien, dict)
               and cle_sure(lien.get("url"), contexte) in retirees)]} if isinstance(liens, list) else copie
    resultat = lb.fusionner_selon_regles(source, instantane["id"], travail, instantane, reel.doc)
    if resultat.doc is None:
        return None
    nouvelles = sp.adresses_nouvelles(
        etat, cle, [u for u in _urls(resultat.doc) if cle_sure(u, contexte) not in sur_carte], contexte)
    if not nouvelles:
        return None
    avant, ecrits = reel.doc.get("externalIds") or {}, sp.identifiants_deja_ecrits(etat, cle)
    externes = {k: v for k, v in (resultat.doc.get("externalIds") or {}).items()
                if k not in avant and ecrits.get(k) != v}
    return Trouvaille(cle, chemin, instantane, copie, reel, resultat, nouvelles, externes, contexte)


def _chercher(source: str, plan: list[dict[str, Any]], cartes: Mapping[str, tuple[Path, dict[str, Any]]],
              passes: Sequence[tuple[str, Passe]], etat: dict[str, Any],
              echecs: dict[str, str]) -> list[Trouvaille]:
    """Passes sur une copie, puis, par carte, ce que fait `liens_avant_relecture._traiter_carte` avant d'écrire.

    Une carte dont la relecture ou la fusion lève entre dans `echecs` (clé -> motif) et les autres passent
    (dernier tour de revue de R4b, constat 2)."""
    # Le corpus validé, comme la recherche d'avant la relecture : une autre carte de la même œuvre qui porte déjà
    # le lien le donne sans recherche réseau. `bilan` : `_meme_oeuvre_selon_regles` y compte les liens illisibles.
    copies = _travailler_sur_copie(source, {d["id"]: d for d in plan}, _corpus_valide(source, regles=True),
                                   passes, regles=True, bilan=lb.Bilan(), ids=False)
    trouvees = []
    for doc in plan:
        cle, rid = sp.cle_de(doc), doc["id"]
        chemin = cartes[cle][0]
        if copies[rid].doc is None:
            log.warning("sorties annoncées : copie de travail de %s illisible, carte sautée", cle)
            continue
        try:
            bilan = lb.Bilan()
            reel = lb._relire(chemin)
            if not _lisible(reel, rid, bilan):
                log.warning("sorties annoncées : %s illisible ou disparue (%s), carte sautée", cle, bilan.non_traitees)
                continue
            if trouvee := _fusion(source, cle, chemin, doc, copies[rid].doc, reel, etat):
                trouvees.append(trouvee)
        except Exception as exc:  # noqa: BLE001 — F4 : dite une fois par `_passage` ; les autres cartes passent
            log.error("sorties annoncées : recherche de %s en panne : %s", cle, exc, exc_info=True)
            echecs[cle] = f"{type(exc).__name__}: {str(exc)[:160]}"
    return trouvees


def _envoyer(notify: Notify) -> Callable[[str], bool]:
    """Un message Matrix qui échoue ne fait pas échouer l'étape : on le journalise, et on dit non."""
    def envoyer(texte: str) -> bool:
        try:
            notify(texte)
        except Exception as exc:  # noqa: BLE001 — l'état doit s'écrire malgré Matrix.
            log.error("message non envoyé (%s) : %s", type(exc).__name__, texte[:80])
            return False
        return True
    return envoyer


# --- les écritures ------------------------------------------------------------------------

def _a_ecrire(t: Trouvaille) -> dict[str, Any]:
    """La carte à écrire : la fusion (qui n'a pas reçu l'adresse que l'éditeur avait retirée, C4, voir
    `_fusion`), avec les seuls `externalIds` nouveaux."""
    doc = dict(t.resultat.doc)
    ids = {**(t.reel.doc.get("externalIds") or {}), **t.externes}
    if ids:
        doc["externalIds"] = ids
    else:
        doc.pop("externalIds", None)
    return doc


def _controler(t: Trouvaille, source: str, jour: date, etat: dict[str, Any]) -> tuple[Trouvaille, str | None] | None:
    """C1 à C6, tous avant la première écriture de la carte, sur la carte relue à cet instant.

    Rend la trouvaille revue et l'œuvre de la carte (`None` : un brouillon), ou `None` quand il n'y a plus
    rien à écrire (journalisé). Lève `ValueError`, `LookupError` ou `OSError` pour un refus à signaler."""
    rid = t.instantane["id"]
    reel = lb._relire(t.chemin)  # C1 : la carte se relit, JSON objet
    if not _lisible(reel, rid, lb.Bilan()):
        log.warning("sorties annoncées : %s illisible ou disparue avant l'écriture, rien écrit", t.cle)
        return None
    if not sp.en_fenetre(reel.doc, jour) or reel.doc.get("releaseDate") != t.instantane.get("releaseDate"):  # C2
        log.warning("sorties annoncées : %s a changé de date, de validation ou de type, rien écrit", t.cle)
        return None
    neuve = _fusion(source, t.cle, t.chemin, t.instantane, t.copie, reel, etat)  # C3 et C4
    if neuve is None:
        log.info("sorties annoncées : plus rien à écrire pour %s", t.cle)
        return None
    lo.controler_liens_de_fiche(_a_ecrire(neuve).get("links") or [])  # C5 : le schéma des liens (D21)
    item = eo.oeuvre_de(source, rid)  # C6 : carte publiée, et la fiche accepterait les identifiants
    if item and neuve.externes:
        eo.ecrire_oeuvre(item, _champs(neuve.externes), source_id=source, simuler=True)
    return neuve, item


def _champs(externes: Mapping[str, Any]) -> dict[str, Any]:
    return {f"externalIds.{cle}": valeur for cle, valeur in externes.items()}


def _ecrire(t: Trouvaille, item: str | None, source: str) -> str | None:
    """Les écritures 2 et 3 du § 5.1 (la 1 est faite avant par `_traiter`, qui garde la carte d'avant). Rend
    le motif d'une réunion qui n'a pas réuni la fiche (S14 : pannes, `a_corriger`, `a_trancher`,
    `deja_publiees`), sinon `None`. L'appelant remet alors la carte en état et n'écrit pas les journaux."""
    rid = t.instantane["id"]
    common.write_json_if_changed(t.chemin, _a_ecrire(t))  # 2.
    if not item:
        return None
    try:  # 3.
        reunion = liens_reunion.reunir(source, {rid}, regles=True, ajoutes={rid: set(t.nouvelles)})
        non_faites = [*reunion.pannes, *reunion.differees]  # `differees` : la fiche n'a pas été réunie non plus
        return "; ".join(f"{fiche} : {texte}" for fiche, texte in non_faites) or None
    except Exception as exc:  # noqa: BLE001 — S14 : la carte doit reprendre son contenu, quelle que soit la panne.
        return f"{type(exc).__name__}: {str(exc)[:160]}"


def _journaliser(t: Trouvaille, instant: datetime) -> None:
    """L'écriture 4 : les journaux de la fusion."""
    journaux = lj.etat_des_journaux()
    lj.ajouter_retraits(t.resultat.retraits, maintenant=instant, etat=journaux)
    lj.ajouter_adresses(t.resultat.adresses, maintenant=instant, etat=journaux)


def _restaurer(chemin: Path, avant: bytes | None) -> None:
    """Remet la carte à ses octets d'avant, si elle a changé (`newline=""` : les mêmes octets)."""
    if avant is not None and chemin.read_bytes() != avant:
        common.atomic_write_text(chemin, avant.decode("utf-8"), newline="")


def _defaire(chemin: Path, avant: bytes | None) -> str:
    """`_restaurer`, sans jamais lever (F4) : rend ce qu'il faut ajouter à la panne si la carte ne se remet pas."""
    try:
        _restaurer(chemin, avant)
    except Exception as exc:  # noqa: BLE001 — la panne d'origine se dit quand même, la carte suivante passe
        log.error("sorties annoncées : %s ne se remet pas en état : %s", chemin, exc, exc_info=True)
        return f" ; carte non remise en état ({type(exc).__name__}: {str(exc)[:160]})"
    return ""


def _traiter(t: Trouvaille, *, source: str, jour: date, instant: datetime, etat: dict[str, Any],
             chemin_etat: Path, envoyer: Callable[[str], bool], review_url: str) -> dict[str, Any]:
    """Une carte aux adresses nouvelles : contrôles, écritures 1 à 4, puis 5. l'état et 6. le message.

    Revue de R4b, tour 1 : toute exception, pas seulement un refus de contrôle, et toute réunion qui ne
    réunit pas la fiche remettent la carte en état (ses octets d'avant l'écriture 2), disent la panne une
    fois (`carte` ou `réunion`) et laissent passer les autres cartes ; la relance retente le lendemain.
    Dernier tour (constat 1) : une fois la fiche réunie, la carte garde ses liens, comme elle ; une panne
    des journaux, de l'état ou du message se dit (`carte`) sans rien retenter, car `_fusion` ne voit plus
    ces liens comme nouveaux. Sans fiche (un brouillon), rien ne garde les liens : la carte revient."""
    cle = t.cle
    avant: bytes | None = None
    reunie = False
    try:
        controle = _controler(t, source, jour, etat)
        if controle is None:
            return etat
        neuve, item = controle
        if item and neuve.externes:  # 1. fiche et cartes de l'œuvre ; un brouillon les porte, la finalisation les réunira
            eo.ecrire_oeuvre(item, _champs(neuve.externes), source_id=source)
        avant = neuve.chemin.read_bytes()  # la copie d'avant, en mémoire (personne d'autre n'écrit sous le verrou)
        motif = _ecrire(neuve, item, source)  # 2. et 3.
        if motif is None:
            reunie = bool(item)
            _journaliser(neuve, instant)  # 4.
            doc = _a_ecrire(neuve)
            texte = sp.message_trouvaille(doc, sp.libelles(doc, neuve.nouvelles, neuve.contexte), review_url)
            nouvel = sp.effacer_erreur(sp.effacer_erreur(etat, f"carte {cle}"), f"réunion {cle}")
            nouvel = sp.noter_ajout(nouvel, cle, neuve.nouvelles, neuve.externes, texte, neuve.contexte)
            sp.ecrire_etat(chemin_etat, nouvel)  # 5. avant le message : une panne de Matrix ne perd rien
    except Exception as exc:  # noqa: BLE001 — F4 : la panne se journalise et se dit une fois ; les autres cartes passent
        log.error("sorties annoncées : %s, écriture refusée ou ratée : %s", cle, exc, exc_info=True)
        suite = "" if reunie else _defaire(t.chemin, avant)
        return sp.signaler_panne(etat, f"carte {cle}", f"{type(exc).__name__}: {str(exc)[:160]}{suite}", envoyer)
    if motif is not None:
        return sp.signaler_panne(etat, f"réunion {cle}", motif + _defaire(t.chemin, avant), envoyer)
    return sp.noter_annonce_envoyee(nouvel, cle) if envoyer(texte) else nouvel  # 6.


# --- le passage du jour -------------------------------------------------------------------

def relancer(*, source: str = "un-bon-moment", notify: Notify, chemin_etat: Path, review_url: str,
             env: Mapping[str, str] | None = None, apercu: bool = False,
             maintenant: Callable[[], datetime] = _maintenant,
             passes: Sequence[tuple[str, Passe]] | None = None, afficher: Notify = print) -> int:
    """Le passage du jour. Rend 0 (y compris une passe en panne, S10 ; une réunion en panne, S14), 1 si
    l'état est illisible (S3), ou 75 si le verrou de la chaîne est tenu (S9 : rien lu, rien noté ; le tour
    finit sans alerte et le suivant reprend). `--apercu` n'écrit rien et ne prend pas le verrou. `env` :
    l'environnement de la variable et des interrupteurs, lu comme le lit la sonde (`None` : le processus)."""
    if not apercu and (os.environ if env is None else env).get(VARIABLE) != "1":
        log.info("étape inactive (%s absent)", VARIABLE)
        return 0
    instant = maintenant()
    if not apercu and not _ouvert(instant):
        return 0
    reglages = dict(source=source, chemin_etat=chemin_etat, review_url=review_url, apercu=apercu, instant=instant,
                    envoyer=(lambda _texte: False) if apercu else _envoyer(notify), passes=passes, afficher=afficher,
                    env=env)
    if apercu:
        return _passage(**reglages)
    try:
        with review_lock.acquire_pipeline_lock():  # CR-3 : ni review_server ni relecture ne tiennent les cartes
            return _passage(**reglages)
    except review_lock.LockBusy as exc:  # T13 : 75 finit le tour en silence ; l'écriture refusée en hérite
        sys.stderr.write(f"{exc}\n")
        return 75


def _passage(*, source: str, chemin_etat: Path, review_url: str, apercu: bool, instant: datetime,
             envoyer: Callable[[str], bool], passes: Sequence[tuple[str, Passe]] | None, afficher: Notify,
             env: Mapping[str, str] | None) -> int:
    jour = jour_a_paris(instant)
    try:
        etat = sp.lire_etat(chemin_etat)
    except sp.EtatIllisible as exc:  # F22 : on n'écrase rien
        log.error("état illisible, étape arrêtée : %s", exc)
        return 1
    partis, envoi = [], envoyer  # un message parti se note dans l'état avant l'étape suivante (dernier tour, constat 2)

    def envoyer(texte: str) -> bool:
        partis.append(envoi(texte))
        return partis[-1]

    def noter(neuf: dict[str, Any]) -> dict[str, Any]:
        if any(partis):
            sp.ecrire_etat(chemin_etat, neuf)
            partis.clear()
        return neuf
    if coupes := _interrupteurs_coupes(env):  # S1b : la relance ne tournerait pas ; on le dit une fois
        texte = f"{', '.join(coupes)} ne vaut pas 1, la relance ne tourne pas"
        if apercu:
            afficher(texte)
        elif not sp.deja_signale(etat, "interrupteurs", ",".join(coupes)) and envoyer(
                sp.message_panne("interrupteurs", texte)):
            sp.ecrire_etat(chemin_etat, sp.noter_signal(etat, "interrupteurs", ",".join(coupes)))
        return 0
    if not apercu and (propre := sp.effacer_signaux(etat, "interrupteurs")) != etat:  # remis : l'alerte se redira
        etat = propre
        sp.ecrire_etat(chemin_etat, etat)
    if not apercu and sp.jour_deja_traite(etat, jour):
        return 0
    cartes, illisibles = _cartes(source)
    docs = [doc for _, doc in cartes.values()]
    etat = noter(sp.signaler_illisibles(etat, illisibles, envoyer))
    plan = sp.plan_du_jour(docs, jour)
    etat = sp.noter_relance(etat, (sp.cle_de(d) for d in plan), {sp.cle_de(d): _urls(d) for d in plan})
    etat = sp.effacer_perimes(etat, plan)  # la fenêtre d'une carte s'est fermée : sa panne ne serait plus jamais effacée
    if passes is None:
        # La passe des livres, sans précédent (plan PR 4 § 5), lue à l'appel : un test la remplace.
        from finalisation_passes import liens_livres
        passes = [p for p in [*_passes_par_defaut(), ("livres", liens_livres)] if p[0] in PASSES_RETENUES]
    pannes: dict[str, str] = {}
    echecs: dict[str, str] = {}
    trouvees = _chercher(source, plan, cartes, sp.surveiller(passes, pannes), etat, echecs) if plan else []
    for nom, _ in passes if plan else ():  # sans passe tournée, une panne n'est ni neuve ni réparée
        if nom in pannes:
            etat = sp.signaler_panne(etat, f"passe {nom}", pannes[nom], envoyer)
        else:
            etat = sp.effacer_erreur(etat, f"passe {nom}")
    for cle, motif in echecs.items():  # la recherche d'une carte a levé : dit une fois, les autres cartes passent
        etat = sp.signaler_panne(etat, f"carte {cle}", motif, envoyer)
    etat = noter(etat)
    if apercu:
        for t in trouvees:
            afficher(f"{t.cle} : {', '.join(t.nouvelles)}")
        afficher(f"{len(plan)} carte(s) cherchée(s), {len(trouvees)} avec des liens nouveaux.")
        return 0
    for cle, texte in sp.annonces_en_attente(etat).items():  # S12 : le message qui n'était pas parti
        if envoyer(texte):
            etat = noter(sp.noter_annonce_envoyee(etat, cle))
    for t in trouvees:
        etat = noter(_traiter(t, source=source, jour=jour, instant=instant, etat=etat, chemin_etat=chemin_etat,
                              envoyer=envoyer, review_url=review_url))
    try:  # S11 : une fois chacun, noté dès qu'il part
        sabliers = [(doc, sp.message_sablier(doc)) for doc in sp.sabliers(docs, jour, etat)]
        etat = sp.effacer_erreur(etat, "sabliers")
    except Exception as exc:  # noqa: BLE001 — F4 : dit une fois ; le jour se note quand même
        log.error("sorties annoncées : sabliers en panne : %s", exc, exc_info=True)
        sabliers, etat = [], noter(sp.signaler_panne(etat, "sabliers", f"{type(exc).__name__}: {str(exc)[:160]}", envoyer))
    for doc, texte in sabliers:
        if envoyer(texte):
            etat = noter(sp.noter_signal(etat, "sablier", sp.cle_de(doc)))
    sp.ecrire_etat(chemin_etat, sp.noter_jour(etat, jour))  # le jour, en dernier : un passage coupé reprend
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Relance la recherche de liens des cartes dont la sortie était annoncée.")
    parser.add_argument("--source", default="un-bon-moment")
    parser.add_argument("--notify", default=os.environ.get("RECO_NOTIFY", "matrix"),
                        help="matrix | none (défaut: %(default)s)")
    parser.add_argument("--apercu", action="store_true",
                        help="cherche sur une copie et affiche : ni carte, ni état, ni message")
    from traiter_nouveaux_episodes import DEFAULT_REVIEW_URL, build_notify
    parser.add_argument("--review-url", default=os.environ.get("RECO_REVIEW_URL", DEFAULT_REVIEW_URL),
                        help="adresse de la page de relecture, pour le lien du message (défaut: %(default)s)")
    args = parser.parse_args(argv)
    return relancer(source=args.source, notify=build_notify("none" if args.apercu else args.notify),
                    chemin_etat=etat_path(), review_url=args.review_url, apercu=args.apercu)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
