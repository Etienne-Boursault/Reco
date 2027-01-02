"""Appariement pur de la passe « boutique » : où se procurer un jeu (Steam).

Aucun réseau, aucun disque — c'est ici qu'on décide SI un candidat correspond.
Le réseau et la boucle vivent dans `boutique_links` (cf. `wikidata_matching` /
`wikidata_links`, même découpage).

Les LIVRES ne passent plus par ici (PR 4 des liens, T3b, 14/12/2026) : la boutique
qui les cherchait (Google Books, Open Library, Place des Libraires, dont la
recherche répond 403) est retirée, et la source « Livres » de `sources_liens`
les cherche seule (`livres_isbn`, `livres_libraire`). Restent ici, parce que ces
deux modules les importent : `auteur_correspond`, `titres_correspondent`,
`volume_corrobore`, `eans_valides`, `cle_ean13`, `url_canonique`, `hote`,
`MAX_EAN_ESSAYES`.

RÈGLE FONDATRICE — ZÉRO INVENTION
---------------------------------
Reprise de l'en-tête d'`enrich_music_links`, et elle vaut ici autant : une URL
n'est écrite que si une source l'a RENVOYÉE et que sa réponse corrobore le titre
ET le studio. Jamais d'URL fabriquée à partir d'un titre, jamais de premier
résultat retenu par défaut. Au moindre doute, aucun lien, avec une raison
traçable.

TROIS PIÈGES MESURÉS, que ce module existe pour verrouiller
----------------------------------------------------------
1. **Steam répond parfois sous la clé d'un AUTRE identifiant.** Mesuré le
   2026-09-27 : `appdetails?appids=2521170` (Looking For Fael) renvoie
   `{"4943810": {...}}` — l'identifiant de sa bande-son, que la fiche liste dans
   `dlc`. Lire `reponse[str(appid)]` rend donc `None`, la reco repart sans lien
   et SANS erreur : un faux négatif silencieux. `fiche_demandee` lit l'entrée
   UNIQUE et vérifie `data.steam_appid` à l'intérieur.
2. **`storesearch` étiquette tout en `type: "app"`** — DLC, démos et bandes-son
   comprises. Le seul type utile vient d'`appdetails` (`game`, `music`, `dlc`,
   `demo`). Sans ce filtre, « Looking For Fael Soundtrack » passait pour le jeu.
3. **Un titre de jeu seul ne prouve rien.** « The Witness » ramène aussi « City
   Legends: Le Témoin Dans le Seigle » et ses trois déclinaisons. L'égalité
   stricte du titre les écarte, mais deux vrais jeux peuvent porter le même nom :
   d'où l'exigence du studio, et le refus `ambiguous` quand plusieurs fiches
   survivent.

POURQUOI LE STUDIO EST EXIGÉ
----------------------------
Comme en musique (`no-creator-to-verify`) : sans studio, il n'y a rien contre
quoi corroborer, et le titre seul fait entrer un homonyme. Seuls 16 des 34 jeux
portent leur studio. L'option `--jeux-sans-studio` ouvre ce cas sous la
responsabilité de l'humain, et uniquement quand UNE seule fiche survit (même
esprit que l'opt-in `--artists` de la passe musicale).
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

from common import normalize_text

# Seuil et découpage des noms CALIBRÉS SUR MESURE RÉELLE dans la passe musicale
# (cf. `ARTIST_MATCH_THRESHOLD`, mesures des 2026-07-31 et 2026-09-25 sur les 895
# noms du corpus). En écrire d'autres ici reviendrait à recalibrer à l'aveugle —
# ce sont des helpers purs, et `video_links_report` importe déjà de la même façon
# les garde-fous calibrés d'`enrich_creators`.
from music_links_matching import creator_names, names_match, titles_match_strict

TYPE_JEU = "jeu"
#: Types que cette passe sait traiter (les livres : `sources_liens`, T3b).
TYPES_SERVIS: tuple[str, ...] = (TYPE_JEU,)

#: Seul `game` est le jeu lui-même : `music` est sa bande-son, `dlc` une
#: extension, `demo` un essai. Aucun des trois n'est ce que la reco recommande.
TYPE_STEAM_JEU = "game"

#: Nombre maximum de fiches Steam interrogées pour une reco. La recherche rend
#: jusqu'à 10 résultats et `appdetails` est strictement limité en débit : au-delà
#: des premiers candidats au titre identique, il n'y a plus rien à gagner.
MAX_FICHES_STEAM = 4
#: Nombre maximum d'EAN retenus par `eans_valides` pour un livre (lu par
#: `livres_isbn`). Une source rend parfois jusqu'à 16 ISBN pour une œuvre
#: (éditions et traductions mêlées) : c'est la fiche libraire qui tranche, mais on
#: ne lui envoie pas 16 requêtes.
MAX_EAN_ESSAYES = 5

RAISON_OK = "ok"
RAISON_NOT_VALIDATED = "not-validated"
RAISON_TYPE_UNSUPPORTED = "type-unsupported"
RAISON_UNREADABLE = "unreadable"
RAISON_NO_CREATOR = "no-creator-to-verify"
RAISON_DEJA_SERVIE = "no-new-link"
#: « Je n'ai pas pu demander » — jamais confondu avec « ça n'existe pas ».
RAISON_HTTP_ERROR = "http-error"
RAISON_NO_MATCH = "no-match"
RAISON_AMBIGUOUS = "ambiguous"
RAISON_PAS_UN_JEU = "steam-not-a-game"
RAISON_STEAM_ID_MISMATCH = "steam-appid-mismatch"
RAISON_STUDIO_MISMATCH = "studio-mismatch"

#: Refus qui demandent un arbitrage humain, par opposition à ceux qui constatent
#: une absence. Même rôle que `AMBIGUOUS_REASONS` côté musique.
RAISONS_A_ARBITRER = frozenset({
    RAISON_AMBIGUOUS, RAISON_STUDIO_MISMATCH, RAISON_STEAM_ID_MISMATCH,
})


@dataclass(frozen=True)
class Source:
    """Une boutique, et la forme que ses liens prennent dans le corpus."""

    nom: str
    kind: str
    ethics: str
    label: str


#: Forme relevée dans le corpus avant d'écrire la moindre ligne : 18 liens Steam
#: en `buy`/`neutral`.
SOURCE_STEAM = Source("steam", "buy", "neutral", "Steam")
SOURCES_PAR_TYPE: dict[str, Source] = {TYPE_JEU: SOURCE_STEAM}

HOTE_STEAM = "store.steampowered.com"
HOTES_PAR_SOURCE: dict[str, str] = {SOURCE_STEAM.nom: HOTE_STEAM}


@dataclass(frozen=True)
class Lien:
    """Un lien prêt à écrire, et la source qui l'a rendu."""

    source: str
    kind: str
    ethics: str
    label: str
    url: str

    def as_link(self) -> dict[str, str]:
        return {"kind": self.kind, "ethics": self.ethics,
                "label": self.label, "url": self.url}


@dataclass(frozen=True)
class Resolution:
    """Le sort d'une reco : ses liens, la raison, et par quoi elle est prouvée."""

    liens: tuple[Lien, ...] = ()
    raison: str = RAISON_NO_MATCH
    preuve: str | None = None
    detail: str = ""


def hote(url: str) -> str:
    """Hôte d'une URL, en minuscules et sans `www.`.

    Chaque passe a le sien (cf. `music_links_matching.link_host`,
    `wikidata_matching.hote`) : partager ces quatre lignes demanderait de
    déplacer la fonction dans `common`, donc de toucher des modules que d'autres
    chantiers modifient en parallèle.
    """
    reste = url.split("//", 1)[-1]
    return reste.split("/", 1)[0].lower().removeprefix("www.")


def type_servi(reco: dict[str, Any]) -> str | None:
    """Premier type de la reco que cette passe sait traiter, sinon None."""
    for t in reco.get("types") or []:
        if t in TYPES_SERVIS:
            return t
    return None


def source_pour(reco: dict[str, Any]) -> Source | None:
    """La boutique qui correspond au type de la reco."""
    type_ = type_servi(reco)
    return SOURCES_PAR_TYPE.get(type_) if type_ else None


def deja_servie(reco: dict[str, Any], source: Source) -> bool:
    """True si la reco porte DÉJÀ un lien vers cette boutique.

    On ne remplace jamais un lien existant : la passe ne comble qu'une absence.
    """
    attendu = HOTES_PAR_SOURCE[source.nom]
    return any(hote(str(lien.get("url") or "")).endswith(attendu)
               for lien in reco.get("links") or [])


#: Mots qui ne désignent à eux seuls aucun studio. Sans cette liste, découper
#: notre `creator` sur les virgules faisait correspondre « Thekla, Inc. » à
#: « Autre chose, Inc. » par leur seul « Inc. ».
_MOTS_NON_IDENTIFIANTS = frozenset({
    "inc", "llc", "ltd", "limited", "sa", "sas", "sarl", "gmbh", "bv", "ab",
    "oy", "srl", "co", "corp", "corporation", "company", "games", "game",
    "studio", "studios", "entertainment", "interactive", "productions",
})


def _identifie_un_studio(nom: str | None) -> bool:
    """True si ce fragment peut à lui seul désigner un studio."""
    mots = [m for m in normalize_text(nom).split()
            if m not in _MOTS_NON_IDENTIFIANTS]
    return bool(mots)


def studio_correspond(noms_distants: list[str], creator: str | None) -> bool:
    """True si un studio ou éditeur renvoyé par Steam correspond au `creator`.

    Steam rend `developers` ET `publishers`, chacun déjà séparé : il suffit que
    l'un corresponde. « Looking For Fael » est développé par Swing Swing
    Submarine et La Poule Noire, publié par ARTE France, et le corpus peut nommer
    l'un ou l'autre.

    La chaîne ENTIÈRE est essayée avant ses fragments, parce qu'une virgule
    sépare deux studios dans notre champ (« Swing Swing Submarine, La Poule
    Noire ») mais appartient aussi à certaines raisons sociales (« Thekla,
    Inc. »). Et un fragment qui ne désigne personne — « Inc. », « Studios » — ne
    peut pas valider à lui seul, sans quoi deux sociétés sans rapport
    correspondraient (mesuré en écrivant ces tests).
    """
    locaux = [creator or "", *creator_names(creator)]
    return any(names_match(distant, local)
               for distant in noms_distants for local in locaux
               if _identifie_un_studio(local))


def auteur_correspond(auteurs: list[str], creator: str | None) -> bool:
    """True si un auteur renvoyé par une source bibliographique correspond.

    Le découpage est SYMÉTRIQUE, comme `artist_matches_creator` côté musique : la
    fiche d'un livre à quatre mains nomme ses deux auteurs d'un bloc (« Bruno
    Muschio, Kyan Khojandi » pour *Bref. 2, le livre*) quand le corpus écrit
    « Kyan Khojandi, Navo ». Comparer les chaînes entières donnait 0,65 pour 0,88
    requis — un refus injustifié, mesuré le 2026-10-02. Découper des deux côtés
    est sans risque ici : une virgule sépare des personnes, elle n'appartient pas
    à leur nom (contrairement aux raisons sociales, cf. `studio_correspond`).
    """
    locaux = creator_names(creator)
    return any(names_match(distant, local)
               for auteur in auteurs for distant in creator_names(auteur)
               for local in locaux)


def fiche_demandee(payload: dict[str, Any], appid: int) -> dict[str, Any] | None:
    """La fiche `appdetails` correspondant à `appid`, ou None.

    ⚠️ Ne lit PAS `payload[str(appid)]` : Steam répond parfois sous la clé d'un
    autre identifiant (cf. l'en-tête du module). On lit les entrées présentes et
    on retient celle dont `data.steam_appid` est bien l'identifiant demandé —
    la seule affirmation de Steam qui porte sur le jeu lui-même.
    """
    for bloc in payload.values():
        if not isinstance(bloc, dict) or not bloc.get("success"):
            continue
        data = bloc.get("data")
        if isinstance(data, dict) and data.get("steam_appid") == appid:
            return data
    return None


def studios_de(data: dict[str, Any]) -> list[str]:
    """Studios et éditeurs d'une fiche Steam, sans trous ni doublons."""
    noms: list[str] = []
    for champ in ("developers", "publishers"):
        for nom in data.get(champ) or []:
            if isinstance(nom, str) and nom.strip() and nom not in noms:
                noms.append(nom.strip())
    return noms


def url_steam(appid: int) -> str:
    """Page boutique d'un jeu — forme des 18 liens Steam déjà au corpus."""
    return f"https://store.steampowered.com/app/{appid}/"


_RE_CANONIQUE = re.compile(
    r'<link[^>]+rel=["\']canonical["\'][^>]+href=["\']([^"\']+)["\']',
    re.IGNORECASE)


def url_canonique(html: str, url_resolue: str) -> str:
    """L'URL que le site déclare pour cette page, sinon celle qu'il a résolue.

    Lue par `livres_libraire` pour la fiche Leslibraires.fr. On préfère la
    déclaration explicite, et l'URL résolue reste un repli — dans les deux cas,
    elle vient du site, pas de nous.
    """
    trouve = _RE_CANONIQUE.search(html)
    return trouve.group(1).strip() if trouve else url_resolue


def titres_correspondent(a: str | None, b: str | None) -> bool:
    """Égalité de titres après normalisation (accents, casse, ponctuation)."""
    return titles_match_strict(a, b)


def candidats_au_bon_titre(items: list[dict[str, Any]],
                           titre: str) -> list[tuple[int, str]]:
    """Résultats de recherche Steam dont le nom EST le titre de la reco.

    C'est ce filtre qui écarte « Looking For Fael Soundtrack » et les quatre
    « City Legends: Le Témoin… » rendus pour « The Witness ».
    """
    gardes: list[tuple[int, str]] = []
    for item in items:
        nom = str(item.get("name") or "")
        appid = item.get("id")
        if isinstance(appid, int) and titres_correspondent(nom, titre):
            gardes.append((appid, nom))
    return gardes[:MAX_FICHES_STEAM]


def cle_ean13(douze: str) -> int:
    """Le 13e chiffre d'un EAN-13 (ou ISBN-13) : poids 1 et 3 en alternance sur les 12 premiers."""
    return (10 - sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(douze)) % 10) % 10


def eans_valides(brut: list[str]) -> list[str]:
    """ISBN-13 plausibles, à clé juste, dédoublonnés, dans l'ordre reçu.

    On ne garde que la forme à 13 chiffres : les fiches du libraire ne se
    demandent que par elle (`livres_libraire`), et un ISBN-10 donnerait un 404
    trompeur.
    Le 13e chiffre est une clé (PR 4 des liens, T1, 14/12/2026) : une coquille
    de source ne devient pas une recherche chez le libraire.
    """
    vus: list[str] = []
    for valeur in brut:
        ean = re.sub(r"[^0-9]", "", str(valeur or ""))
        if len(ean) == 13 and int(ean[12]) == cle_ean13(ean[:12]) and ean not in vus:
            vus.append(ean)
    return vus[:MAX_EAN_ESSAYES]


def volume_corrobore(volume: dict[str, Any], titre: str,
                     creator: str | None) -> list[str]:
    """ISBN-13 d'un volume Google Books, s'il parle bien de CE livre.

    Le payload porte `title` et `authors` : de quoi corroborer avant de retenir
    le moindre identifiant. Sans corroboration, liste vide.
    """
    info = volume.get("volumeInfo") or {}
    auteurs = [a for a in info.get("authors") or [] if isinstance(a, str)]
    if not titres_correspondent(str(info.get("title") or ""), titre):
        return []
    if not auteur_correspond(auteurs, creator):
        return []
    return eans_valides([x.get("identifier", "")
                         for x in info.get("industryIdentifiers") or []
                         if x.get("type") == "ISBN_13"])


# Un défi se reconnaît à son titre, jamais à un mot de la page : la détection JavaScript de Cloudflare met
# `/cdn-cgi/challenge-platform/…` dans les pages ordinaires d'un site protégé (R4, Ticketac). « Access Denied » est le
# titre de la page d'Akamai devant Qobuz (PR 6b, T1, 18/12/2026) ; Ticketac et les Livres le reçoivent aussi (F2).
# Le titre doit être ENTIER celui d'un défi (tour 1 de la PR 6b, 26/12/2026) : un album, un artiste ou un livre
# nommé « Access Denied » (« Access Denied - Album de X | Qobuz ») n'arrête pas le passage.
_RE_TITRE_DEFI = re.compile(
    r"<title[^>]*>\s*(?:just a moment(?:\.{3}|…)?|attention required!?(?:\s*\|\s*cloudflare)?|access denied)\s*</title>",
    re.IGNORECASE)


def titre_de_defi(html: str) -> bool:
    """Vrai si le `<title>` du HTML est tout entier celui d'une page de défi anti-robots (Cloudflare, Akamai)."""
    return bool(_RE_TITRE_DEFI.search(html))


def _normalise(valeur: str | None) -> str:
    """Exposé pour les tests : la normalisation utilisée par les comparaisons."""
    return normalize_text(valeur)


def resolution_json(resolution: Resolution) -> str:
    """Représentation compacte d'une résolution (journal, mises au point)."""
    return json.dumps({"raison": resolution.raison,
                       "liens": [lien.url for lien in resolution.liens],
                       "preuve": resolution.preuve},
                      ensure_ascii=False)
