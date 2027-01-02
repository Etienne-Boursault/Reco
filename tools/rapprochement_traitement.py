"""rapprochement_traitement.py — ce que l'étape `rapprocher` fait d'un épisode jugé « travail » (`rapprochement_bandeaux.executer`).

Décision d'Étienne du 1/12/2026, « R1 A » (19 h 47) : l'audio et l'écran vont en parallèle. Ce module écrit la marque
(abandons, créations reprises, bandeaux couverts ou demandés), appelle la réécoute et dit le résultat ; le jugement, la
marque et la sonde restent dans `rapprochement_bandeaux`, qui l'importe dans `executer` seulement.

- Le client du modèle n'est créé qu'au moment d'un appel (`Retarde`) : un abandon, un `couvert` ou une création reprise
  n'en ont pas besoin, et sans client rien n'est écrit pour les bandeaux à demander (aucun essai n'est compté).
- Un bandeau ne modifie jamais une œuvre de l'audio (décision du 1/12/2026, « un complément, pas un remplacement ») : les
  liens d'une carte tardive se cherchent pour les seules cartes créées ici, jamais pour les brouillons de l'audio.
- Une carte créée est toujours dite, même par une création reprise ; la cause d'un échec se dit au premier essai du
  bandeau le plus neuf du groupe et à l'abandon, sinon une panne de l'API ferait un message par heure.
"""
from __future__ import annotations

import urllib.parse
from collections.abc import Callable, Mapping
from datetime import datetime
from typing import Any

import common
import nouvelle_reco
from common import log
from rapprochement_bandeaux import (
    ESSAIS_MAX,
    Jugement,
    Marque,
    cle,
    dus,
    ecarter,
    ecrire,
    lire,
    noter,
)


class ClientEnPanne(Exception):
    pass


class Retarde:
    """Le client de l'étape, créé au premier besoin (`creer`, ou le premier attribut lu). Une panne de création est
    `ClientEnPanne`, jamais mise en cache : le passage suivant la retente."""

    def __init__(self, fabrique: Callable[[], Any]) -> None:
        self._fabrique, self._client = fabrique, None

    def creer(self) -> Any:
        if self._client is None:
            try:
                self._client = self._fabrique()
            except Exception as exc:
                raise ClientEnPanne(str(exc)) from exc
        return self._client

    def __getattr__(self, nom: str) -> Any:
        return getattr(self.creer(), nom)


def preparer_client(client_factory: Callable[[], Any] | None, model: str | None) -> tuple[Retarde, str, str | None]:
    """Le client (retardé), le modèle et son secours, comme `extraire`."""
    import modeles_llm
    if client_factory is None:
        from common import make_anthropic_client as client_factory
    modele = model or modeles_llm.modele_extraction()
    secours = modeles_llm.modele_secours()

    def fabrique() -> Any:
        client = client_factory()
        modeles_llm.noter_capacites(client, modele)
        return client
    return Retarde(fabrique), modele, secours if secours != modele else None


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
    ajoute, 0 quand `en-cours` l'a déjà compté). Rend les résultats à dire, et la cause de chaque bandeau abandonné. Un échec
    ne se dit qu'au premier essai du bandeau le plus neuf du groupe (`min`) ; un résultat qui a une carte se dit toujours."""
    dits, abandons = [], []
    for res in resultats:
        essais = [marque.entrees.get(cle(lus[rang]), {}).get("essais", 0) + avant for rang in res.groupe]
        etats = [_noter_retenue(marque, lus[rang], res, n, maintenant) for rang, n in zip(res.groupe, essais, strict=True)]
        abandons += [res.cause] * etats.count("abandon")
        if res.carte or res.etat != "echec" or min(essais) == 1:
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


def _choisir(source_id: str, guid: str, marque: Marque, maintenant: datetime, vue: dict[str, Any], client: Retarde):
    """Le `choisir` de `reecouter_episode` : écrit `couvert` (fondu, rappel, ou bruit : sans appel) et `en-cours` (un essai
    de plus) dans la marque, en une écriture, avant tout appel. Si elle échoue, il lève : aucun appel n'a lieu. Le client se
    crée avant elle, quand il y a un groupe à demander : s'il manque, rien n'est écrit. Raccourci accepté : tous les
    groupes de l'épisode passent `en-cours` ensemble, pas grappe par grappe."""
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
        if groupes:
            client.creer()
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


def _liens_des_cartes(source_id: str, guid: str, state: dict[str, Any], ids: set[str]) -> None:
    """Cherche les liens des cartes créées ici quand ceux de l'épisode l'ont déjà été (`chercher-liens` n'y repasse pas) :
    ces cartes seules, jamais les brouillons de l'audio. Si l'épisode n'est pas encore passé aux liens, `chercher-liens` du
    même passage les cherche tous, comme avant."""
    from liens_avant_relecture import ETAT, chercher_episode
    if ids and guid in (state.get(ETAT) or []):
        try:
            chercher_episode(source_id, guid, ids=ids)
        except Exception as exc:  # noqa: BLE001 — les cartes sont écrites, leurs liens se complètent à la relecture
            log.warning("Rapprochement de %s : liens des cartes créées impossibles : %s", guid, exc)


# ===== l'épisode ===============================================================
def traiter(source_id: str, episode: dict[str, Any], j: Jugement, state: dict[str, Any], notify: Callable[[str], None],
            client: Retarde, modele: str, secours: str | None, review_url: str, maintenant: datetime, provider: str,
            env: Mapping[str, str]) -> None:
    """Un épisode jugé « travail », sous le verrou : la marque abîmée mise de côté, les abandons sans appel, les créations
    reprises sans appel, puis la réécoute des bandeaux jamais vus. Chaque écriture de la marque précède l'appel suivant.
    Un client en panne n'empêche pas de dire ce qui a été fait avant : il est levé à la fin."""
    import reecoute_bandeaux as rb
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
    panne: ClientEnPanne | None = None
    if rangs.a_voir:
        vue: dict[str, Any] = {}
        try:
            appel = rb.reecouter_episode(source_id, guid, client, modele, secours, provider,
                                         _choisir(source_id, guid, marque, maintenant, vue, client), env=env)
        except ClientEnPanne as exc:
            panne = exc
        if appel:
            dits_appel, abandons_appel = _enregistrer(marque, vue["lus"], appel, maintenant, avant=0)
            ecrire(source_id, guid, marque)
            dits, abandons = dits + dits_appel, abandons + abandons_appel
    abandons += abandons_creation
    _liens_des_cartes(source_id, guid, state, {r.carte[0] for r in resultats + appel if r.carte})
    if nouvelle_reco._suffixe(dits) or abandons or abimee:
        notify(message(episode, dits, abandons, abimee, review_url))
    if panne:
        raise panne
