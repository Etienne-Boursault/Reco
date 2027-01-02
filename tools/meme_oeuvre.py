"""meme_oeuvre.py — retrouver, dans le corpus validé, l'œuvre d'un brouillon (groupe et fiche TMDB).

Sorti de `liens_avant_relecture.py` (plafond de 500 lignes), sans changer le groupe ; seule `ids_meme_oeuvre` a gagné ses
refus (revue de liens-reprise, 13/12/2026).
"""
from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from typing import Any

from align_same_work_links import TITRE_MINI, compatibles, fold_titre, identifiants

#: Le type d'une fiche TMDB et le type de reco qu'elle décrit.
TYPE_DE_FICHE = {"movie": "film", "tv": "serie"}
#: Les clés d'une fiche : un brouillon qui en porte une (même vide) est déjà fixé.
CLES_DE_FICHE = ("tmdb", "tmdbType", "watchPage")
#: L'ISBN d'un livre et sa liste (« ISBN-MULTI A », 14/12/2026) : ils vont et partent ensemble (fusion, purge, retrait).
CLES_ISBN = ("isbn", "isbns")


def ext(doc: dict[str, Any]) -> dict[str, Any]:
    return doc["externalIds"] if isinstance(doc.get("externalIds"), dict) else {}


def ids_de_la_copie(ext_copie: dict[str, Any], ext_reel: dict[str, Any]) -> dict[str, Any]:
    """Les identifiants de la copie que la fusion recopie vers la carte réelle : ceux qu'elle n'a pas.

    La fiche (`CLES_DE_FICHE`) passe en bloc ou pas du tout : si la carte réelle a déjà l'une de ses clés
    (l'éditeur a posé `tmdb` pendant les passes), aucune des trois ne vient de la copie (revue de
    liens-reprise, 13/12/2026 : `tmdbType` et `watchPage` de la fiche 64690 à côté du `tmdb` 999). Même règle pour
    `isbn` et `isbns` (`CLES_ISBN`, « ISBN-MULTI A », 14/12/2026) : un `isbn` de l'éditeur sur la carte réelle ne
    reçoit pas la liste de la copie, qui ne le décrirait pas."""
    en_bloc = {k for groupe in (CLES_DE_FICHE, CLES_ISBN) if any(cle in ext_reel for cle in groupe) for k in groupe}
    return {k: v for k, v in ext_copie.items() if k not in ext_reel and k not in en_bloc}


_RE_LIEN_DE_CHAINE = re.compile(r"^https?://(?:www\.|m\.)?youtube\.com/(?:@|channel/)", re.IGNORECASE)


def _chaines(liens: Iterable[Any]) -> list[str]:
    """Les liens de chaîne YouTube (`/@poignée` ou `/channel/UC…`) d'une liste de liens ou d'adresses."""
    adresses = (x.get("url") if isinstance(x, dict) else x for x in liens)
    return [a for a in adresses if isinstance(a, str) and _RE_LIEN_DE_CHAINE.match(a)]


_RE_ID_DU_LIEN = re.compile(r"/channel/([^/?#]+)")


def _id_du_lien(adresse: str) -> str | None:
    m = _RE_ID_DU_LIEN.search(adresse)
    return m.group(1) if m else None


def _garde_l_id(ident: Any, poses: Iterable[Any], gardes: Iterable[Any]) -> bool:
    """Le lien de l'identifiant est gardé : un `/channel/<ident>` gardé, ou la seule poignée `/@…` de `poses`, gardée.

    Revue du tour 2 (14/12/2026) : « un lien de chaîne gardé » ne suffit pas ; la chaîne de la passe rejetée et une
    autre ajoutée par l'éditeur gardaient l'identifiant de la première, que le contexte de la carte (`liens_regles`)
    attachait alors à la seconde. Deux poignées : on ne sait pas laquelle porte l'identifiant, il part."""
    retenues = set(_chaines(gardes))
    if any(_id_du_lien(a) == ident for a in retenues):
        return True
    poignees = [a for a in _chaines(poses) if _id_du_lien(a) is None]
    return len(poignees) == 1 and poignees[0] in retenues


def _sans_id(ext: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in ext.items() if k != "youtubeChannelId"}


def sans_chaine_sans_lien(ext: dict[str, Any], poses: Iterable[Any], gardes: Iterable[Any]) -> dict[str, Any]:
    """`ext` sans `youtubeChannelId` si son lien n'est pas gardé : l'identifiant suit son lien (R1, 14/12/2026).

    `poses` : les liens que les passes ont posés avec lui (la copie moins l'instantané), `gardes` : ceux qui restent.
    La passe YouTube pose les deux ensemble ; un lien de chaîne que l'éditeur a rejeté pendant les passes laissait
    l'identifiant, et une recherche de vidéo ultérieure en faisait le contexte d'une chaîne refusée."""
    if "youtubeChannelId" not in ext:
        return ext
    poses, gardes = list(poses), list(gardes)
    return ext if _garde_l_id(ext["youtubeChannelId"], poses, gardes) else _sans_id(ext)


def chaine_rejetee(ident: Any, rejetes: Any) -> bool:
    """L'éditeur a rejeté la chaîne de l'identifiant par son lien `/channel/<ident>` (`rejetes` : `linksRejected`)."""
    return isinstance(rejetes, list) and any(_id_du_lien(a) == ident for a in _chaines(rejetes))


def sans_chaine_retiree(ext: dict[str, Any], retires: Iterable[Any], restants: Iterable[Any],
                        rejetes: Any = None) -> dict[str, Any]:
    """`ext` sans l'identifiant quand la purge retire un lien de chaîne et que le sien ne reste pas (la seule poignée
    de la carte avant la purge, ou `/channel/<ident>`) ; un identifiant posé à la main reste quand la purge ne retire
    aucun lien de chaîne.

    Revue, dernier tour (14/12/2026) : il reste aussi quand l'éditeur a rejeté sa chaîne par `/channel/<ident>`
    (`chaine_rejetee`). C'est lui qui étend ce rejet aux autres formes de la chaîne (P3 de `liens_regles`) ; retiré,
    il laissait une passe suivante reposer la poignée rejetée. La recherche de vidéo ne le prend pas pour contexte
    (`sources_liens`)."""
    retires, restants = list(retires), list(restants)
    if "youtubeChannelId" not in ext or not _chaines(retires) or chaine_rejetee(ext["youtubeChannelId"], rejetes):
        return ext
    return ext if _garde_l_id(ext["youtubeChannelId"], retires + restants, restants) else _sans_id(ext)


def groupe_meme_oeuvre(brouillon: dict[str, Any], corpus: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Les œuvres du corpus qui sont celle du brouillon ; vide si un garde-fou d'`align_same_work_links`
    (titre assez long, types et créateurs compatibles, identifiants non contradictoires) refuse."""
    titre = fold_titre(brouillon.get("title"))
    groupe = [d for d in corpus if fold_titre(d.get("title")) == titre]
    return groupe if len(titre) >= TITRE_MINI and groupe and compatibles([*groupe, brouillon]) is None else []


def ids_meme_oeuvre(brouillon: dict[str, Any], corpus: Sequence[dict[str, Any]]) -> dict[str, str]:
    """La fiche TMDB (`tmdb`, `tmdbType`) de l'œuvre déjà validée, à donner au brouillon (vide sinon).

    TEST-LIENS A (13/12/2026) : seuls les liens étaient repris ; la passe TMDB, qui ne cherche
    que sans `externalIds.tmdb`, cherchait Drive par titre et posait la fiche 1596275 au lieu de
    la 64690 de l'œuvre connue. Revue de liens-reprise (13/12/2026), rien si : le brouillon a déjà `tmdb`,
    `tmdbType` ou `watchPage` (une paire à moitié écrite, une page restée sur l'ancienne fiche) ; le groupe
    a plusieurs fiches ; la fiche n'est pas du type du brouillon (Fargo série, fiche du film) ; un lien
    themoviedb.org, du brouillon ou du groupe, désigne une autre fiche."""
    if any(cle in ext(brouillon) for cle in CLES_DE_FICHE):
        return {}
    groupe = groupe_meme_oeuvre(brouillon, corpus)
    fiches = {(e["tmdb"], e["tmdbType"]) for d in groupe
              if isinstance((e := ext(d)).get("tmdb"), str) and e["tmdb"] and isinstance(e.get("tmdbType"), str) and e["tmdbType"] in TYPE_DE_FICHE}
    if len(fiches) != 1:
        return {}
    (tmdb, type_fiche), = fiches
    if TYPE_DE_FICHE[type_fiche] not in set(brouillon.get("types") or ()):
        return {}
    liens = set().union(*(identifiants(d)["tmdb"] for d in (brouillon, *groupe)))
    return {"tmdb": tmdb, "tmdbType": type_fiche} if liens <= {f"{type_fiche}/{tmdb}"} else {}
