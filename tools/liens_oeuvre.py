"""
liens_oeuvre.py — la fusion des liens d'une œuvre telle que la construction du site la fait, en Python.

POURQUOI (plan `plans/2c-3-reunion.md`, § 6.1, 2c-3a, 14/11)
---------------------------------------------------------------
La réunion de la finalisation (2c-3b) écrira sur la fiche la liste de liens que
la construction calcule (`fusionDeLOeuvre`, `src/lib/catalog/normaliserOeuvre.ts`),
ou rien. Ce module en est le portage, pur : il ne lit ni n'écrit aucun fichier,
et reçoit des valeurs déjà lues. Chaque fonction a sa jumelle en TS, jouée par
les mêmes cas (`tests/fixtures/liens/cas.json`, sections `nettoyer` et
`fusionOeuvre`), et le test croisé (`tests/test_liens_oeuvre.py`) exige, sur le
vrai corpus, la sortie de la construction, œuvre par œuvre.

- `nettoyer` : R-V2, R-V3, R-V4, R-V8 (`valeurs.ts`), en profondeur, sans le
  journal ; la chaîne vide reste (R-V6).
- `liens_lus_de_fiche` : les liens de la fiche que `lire_lien` lit, le premier
  gardé par adresse et région (`liensLus` puis `sansDoublon`). Un second lien
  de même adresse et de même région disparaît même si son libellé diffère,
  comme sur le site (point 6 du § 14 du plan : à compter comme une perte des
  deux côtés, issue notée au suivi).
- `identifiant_de_chaine` : le `youtubeChannelId` que donne `arbitrerIdentifiants`
  pour cette seule clé : celui de la fiche ; sinon celui de toutes les cartes,
  s'il est le même (`1` et `1.0` comptent pour un, comme en TS : F1) ; sinon
  aucun.
- `cartes_prises` : C5 et le § 5.2 du plan : les cartes dont la mention et la
  carte valent `validated`, les seules que la construction lit ; les mentions
  en double se réduisent d'abord à la première, comme `indexer` du TS.
- `fusion_de_l_oeuvre` : le contexte de l'œuvre (son identifiant de chaîne, s'il
  est un texte, et la seule `@poignée` des liens de ses cartes, rejetés compris :
  C5), la fiche en tête puis les cartes de la plus fournie à la moins fournie,
  chacune avec ses rejets (C2, D18), la forme fixe et la table de libellés par
  défaut, comme le site.
- `en_attente` (D27) : avec la forme fixe, seuls un libellé ou un attribut
  divergents suspendent.
- `controler_liens_de_fiche` (D21, révision de C11 datée du 14/11) : un lien que
  le schéma de la fiche refuserait fait différer toute la fiche ; il n'est pas
  écarté.
- `reporter_etat` (E7, PRIMP-D6, plan `plans/pr-import.md`, 24/11/2026) : `etat` et
  `verifieLe`, photographiés sur la fiche à l'amorçage, que la construction ne
  lit pas (`lireLien`) ; la seule fonction qui les reporte d'une liste de liens à
  la suivante, par la clé (`cle_sure`, F11) et la région. Un lien neuf n'en a
  pas, sauf une adresse réécrite en forme fixe, `non-verifie` (N2-1) ; le journal des adresses reste la source de l'état vivant (PR-VEILLE).
- `liens_avec_l_etat` (E7, A5b, 24/11/2026) : le report pour un écrivain qui pose
  `links` en valeur (`ecrire_oeuvre`, donc aussi la récupération), dans le contexte
  de l'œuvre calculé comme la réunion le calcule (F2 : `_contexte`), puis contrôlé.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from typing import Any, NamedTuple

import liens_fusion as lf
import liens_journaux as lj
import liens_regles as lr
from domain.item import est_adresse

#: E7 (PRIMP-D6, 24/11/2026) : l'état d'un lien de la fiche, que `lienOeuvre` retire et que les écrivains reportent.
CLES_ETAT = ("etat", "verifieLe")
#: D21 : les clés d'un lien de la fiche, celles de `lienOeuvre` (`src/lib/catalog/schemas.ts`), et son état (E7).
CLES_LIEN = frozenset({"url", "label", "kind", "ethics", "logoUrl", "region", *CLES_ETAT})
#: R-V3 : les drapeaux dont l'absence vaut faux (`DRAPEAUX` de `valeurs.ts`).
DRAPEAUX = ("guestWork", "youtubeUnavailable", "matchSuspect", "enrichmentSuspect")
_ABSENT = object()


def nettoyer(valeur: Any) -> Any:
    """La donnée nettoyée (R-V2, R-V3, R-V4, R-V8), `None` si elle disparaît ; la donnée reçue n'est pas modifiée."""
    def visiter(v: Any, chemin: str, cle: str, parent: str) -> Any:
        if v is None or (v is False and cle in DRAPEAUX):
            return _ABSENT
        if isinstance(v, str) and v == "":
            return _ABSENT if parent == "linkOverrides" else v
        if isinstance(v, list):
            elements = [y for i, x in enumerate(v) if (y := visiter(x, f"{chemin}[{i}]", "", "")) is not _ABSENT]
            return elements or _ABSENT
        if isinstance(v, dict):
            sortie = {}
            for k, x in v.items():
                y = visiter(x, k if chemin == "" else f"{chemin}.{k}", k, cle)
                if y is not _ABSENT:
                    sortie[k] = y
            return _ABSENT if chemin != "" and not sortie else sortie
        return v

    r = visiter(valeur, "", "", "")
    return None if r is _ABSENT else r


def liens_lus_de_fiche(fiche: Any) -> list[dict[str, Any]]:
    """Les liens de la fiche nettoyée, lus (`lire_lien`) et sans doublon d'adresse et de région."""
    liens = fiche.get("links") if isinstance(fiche, dict) else None
    vus: set[tuple[str, str]] = set()
    out = []
    for brut in liens if isinstance(liens, list) else []:
        lien = lf.lire_lien(brut).lien
        if lien is None or (lien["url"], lien.get("region", "")) in vus:
            continue
        vus.add((lien["url"], lien.get("region", "")))
        out.append(lien)
    return out


def _chaine(ext: Any) -> Any:
    """`youtubeChannelId` s'il est un texte ou un nombre (pas un booléen), comme `identifiants` du TS."""
    v = ext.get("youtubeChannelId") if isinstance(ext, dict) else None
    return v if isinstance(v, (str, int, float)) and not isinstance(v, bool) else None


def identifiant_de_chaine(ext_fiche: Any, ext_cartes: Iterable[Any]) -> Any:
    """Le `youtubeChannelId` de l'œuvre : celui de la fiche ; sinon celui des cartes s'il est le même partout ; sinon `None`."""
    fiche = _chaine(ext_fiche)
    if fiche is not None:
        return fiche
    presentes = [v for v in map(_chaine, ext_cartes) if v is not None]
    if presentes and len({_cle_stable(v) for v in presentes}) == 1:
        return presentes[0]
    return None


def _cle_stable(v: Any) -> str:
    """La clé de comparaison de `stable` en TS, où `1` et `1.0` sont le même nombre (F1, ménage de 2c-3a, 15/11)."""
    return json.dumps(int(v) if isinstance(v, float) and v.is_integer() else v)


def mentions_uniques(mentions: Iterable[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    """`indexer` du TS : par identifiant, la première mention dans l'ordre reçu (par nom de fichier), quel que
    soit son contenu ; une mention dont l'identifiant n'est pas un texte non vide est ignorée (`sans-id`).

    Revue 1 de 2c-3a (14/11) : l'identifiant est noté vu avant toute autre
    vérification, et sur toutes les mentions de la source, avant le filtre par
    œuvre ; sinon une copie suivante complète faisait prendre une carte que le
    site ne prend pas."""
    vues: set[str] = set()
    out = []
    for m in mentions:
        rid = m.get("id")
        if isinstance(rid, str) and rid != "" and rid not in vues:
            vues.add(rid)
            out.append(m)
    return out


def cartes_prises(mentions: Iterable[Mapping[str, Any]], cartes: Mapping[str, Any],
                  oeuvre: str) -> list[tuple[str, dict[str, Any]]]:
    """Les cartes de l'œuvre que prend la construction, nettoyées, dans l'ordre des mentions.

    `mentions` : toutes les mentions de la source (`Depot.mentions`, par nom de
    fichier), dédoublonnées ici d'abord (`mentions_uniques`). Une mention compte
    si elle vise `oeuvre`, si `episodeGuid` et `sourceId` sont des textes et
    qu'elle vaut `validated` ; sa carte (`cartes[id]`), nettoyée, doit valoir
    `validated`."""
    prises: list[tuple[str, dict[str, Any]]] = []
    for m in mentions_uniques(mentions):
        if m.get("itemId") != oeuvre or not all(isinstance(m.get(k), str) for k in ("episodeGuid", "sourceId")):
            continue
        carte = nettoyer(cartes.get(m["id"]))
        if m.get("status") == "validated" and isinstance(carte, dict) and carte.get("status") == "validated":
            prises.append((m["id"], carte))
    return prises


class FusionOeuvre(NamedTuple):
    """`FusionDeLOeuvre` du TS : les cartes dans l'ordre de la fusion, le contexte, le résultat."""

    cartes: list[str]
    contexte: dict[str, Any]
    fusion: lf.Fusion


def _longueur(carte: Mapping[str, Any]) -> int:
    liens = carte.get("links")
    return len(liens) if isinstance(liens, list) else 0


def _contexte(youtube_channel_id: Any, cartes: list[tuple[str, Mapping[str, Any]]]) -> dict[str, Any]:
    """Le contexte de l'œuvre : la seule `@poignée` des liens de ses cartes, et son identifiant de chaîne s'il est un texte."""
    poignee = lr.poignee_des_liens([c.get("links") for _, c in cartes])
    contexte: dict[str, Any] = {} if poignee is None else {"poignee": poignee}
    if isinstance(youtube_channel_id, str):
        contexte["youtubeChannelId"] = youtube_channel_id
    return contexte


def fusion_de_l_oeuvre(oeuvre: str, liens_fiche: list[dict[str, Any]], youtube_channel_id: Any,
                       cartes: Iterable[tuple[str, Mapping[str, Any]]]) -> FusionOeuvre:
    """`fusionDeLOeuvre` : les liens de la fiche (lus) puis ceux des cartes prises (nettoyées), avec leurs rejets."""
    cartes = list(cartes)
    contexte = _contexte(youtube_channel_id, cartes)
    ordre = sorted(cartes, key=lambda x: (-_longueur(x[1]), x[0]))
    listes = [{"source": lf.SOURCE_OEUVRE, "liens": liens_fiche},
              *({"source": rid, "liens": c.get("links"), "rejets": c.get("linksRejected")} for rid, c in ordre)]
    fusion = lf.fusionner_liens(oeuvre, listes, contexte=contexte, forme_fixe=True)
    return FusionOeuvre([rid for rid, _ in ordre], contexte, fusion)


def en_attente(fusion: lf.Fusion) -> bool:
    """D27 : la construction suspend l'écart des liens, et la réunion la fiche, sur un libellé ou un attribut divergents."""
    return bool(fusion.libelles_divergents or fusion.attributs_divergents)


def controler_liens_de_fiche(liste: Any) -> list[dict[str, Any]]:
    """D21 (révision de C11, 14/11) : la liste, si le schéma de la fiche accepterait chacun de ses liens ; `ValueError` sinon.

    Un lien doit être un objet aux clés de `CLES_LIEN`, que `lire_lien` lit sans
    rien perdre, dont l'adresse et, s'il est là, le logo sont des adresses au
    sens de `z.string().url()` (`est_adresse`) : un `logoUrl` invalide ferait
    échouer la construction entière. `etat` est l'un des `ETATS` du journal des
    adresses, `verifieLe` un instant comme son `le` (E7, 24/11/2026). La réunion diffère alors toute la fiche,
    au lieu d'écrire une liste que la construction ne produit pas."""
    if not isinstance(liste, list):
        raise ValueError(f"links : une liste est attendue, pas {type(liste).__name__}")
    for lien in liste:
        if not isinstance(lien, dict):
            raise ValueError(f"lien refusé par le schéma, pas un objet : {lien!r}")
        if set(lien) - CLES_LIEN:
            raise ValueError(f"lien refusé par le schéma, clé inconnue {sorted(set(lien) - CLES_LIEN)} : {lien!r}")
        nu = {k: v for k, v in lien.items() if k not in CLES_ETAT}
        if lf.lire_lien(nu) != lf.LectureLien(nu, 0):
            raise ValueError(f"lien refusé par le schéma, perdu à la lecture : {lien!r}")
        if "etat" in lien and lien["etat"] not in lj.ETATS:
            raise ValueError(f"lien refusé par le schéma, etat hors de sa liste : {lien!r}")
        if "verifieLe" in lien and not lj.est_instant(lien["verifieLe"]):
            raise ValueError(f"lien refusé par le schéma, verifieLe n'est pas un instant UTC : {lien!r}")
        if not est_adresse(lien["url"]):
            raise ValueError(f"lien refusé par le schéma, adresse invalide : {lien!r}")
        if "logoUrl" in lien and not est_adresse(lien["logoUrl"]):
            raise ValueError(f"lien refusé par le schéma, logoUrl invalide : {lien!r}")
    return list(liste)


def reporter_etat(avant: Iterable[Any], apres: Iterable[Mapping[str, Any]],
                  contexte: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    """E7 (PRIMP-D6, 24/11/2026) : `apres`, chaque lien avec l'`etat` et le `verifieLe` du premier lien d'`avant`
    de même clé (`cle_sure` dans `contexte`, F11) et de même région ; un lien sans pareil n'en a aucun, même s'il
    en portait, sauf `non-verifie` (N2-1 : une adresse réécrite en forme fixe, journalisée ainsi, sans `verifieLe`
    s'il n'y a pas de pareil) ; ce `non-verifie` d'un lien d'`apres` l'emporte sur l'état d'avant (N2-2). Les listes reçues ne sont pas modifiées ; l'état reporté se contrôle ensuite
    (`controler_liens_de_fiche`)."""
    def cle(lien: Mapping[str, Any]) -> tuple[str | None, Any]:
        return lf.cle_sure(lien.get("url"), contexte), lien.get("region")

    etats: dict[tuple[str | None, Any], dict[str, Any]] = {}
    for x in avant:
        if isinstance(x, dict) and cle(x)[0] is not None:
            etats.setdefault(cle(x), {k: x[k] for k in CLES_ETAT if k in x})
    # T1-5, N2-1 : un lien réécrit en forme fixe arrive `non-verifie` (comme son journal) et le reste, avec ou sans pareil
    return [{**{k: v for k, v in x.items() if k not in CLES_ETAT}, **etats.get(cle(x), {}),
             **({"etat": "non-verifie"} if x.get("etat") == "non-verifie" else {})} for x in apres]


def liens_avec_l_etat(oeuvre: str, fiche: Mapping[str, Any], liens: list[dict[str, Any]],
                      mentions: Iterable[Mapping[str, Any]], cartes: Mapping[str, Any]) -> list[dict[str, Any]]:
    """E7 (A5b, 24/11/2026) : `liens`, écrits en valeur sur `fiche`, avec l'état de ses liens (`reporter_etat`) dans le
    contexte de l'œuvre obtenu comme la réunion l'obtient (cartes prises, chaîne de la fiche nettoyée sinon des cartes),
    puis contrôlés (D21) ; `ValueError` sinon. `mentions` : toutes celles de la source, comme `cartes_prises`."""
    prises = cartes_prises(mentions, cartes, oeuvre)
    chaine = identifiant_de_chaine(nettoyer(fiche).get("externalIds"), [c.get("externalIds") for _, c in prises])
    avant = fiche.get("links")
    return controler_liens_de_fiche(reporter_etat(avant if isinstance(avant, list) else [], liens,
                                                  _contexte(chaine, prises)))


__all__ = ["CLES_ETAT", "CLES_LIEN", "DRAPEAUX", "FusionOeuvre", "cartes_prises", "controler_liens_de_fiche",
           "en_attente", "fusion_de_l_oeuvre", "identifiant_de_chaine", "liens_avec_l_etat", "liens_lus_de_fiche",
           "mentions_uniques", "nettoyer", "reporter_etat"]
