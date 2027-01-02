"""Cherche une vidéo ou une chaîne sur YouTube (API Data v3) : un lien sûr, ou une raison nommée.

T3 de la PR « liens à la source » (plan `pr-liens-sources.md`, § 4). Le module prend un titre, un créateur, un
type, la clé de l'API et l'éventuel identifiant de chaîne ; il rend une `Resolution` (le lien, ou la raison du
refus). Il ne lit aucune reco et n'écrit rien : la clé, l'identifiant et l'écriture sont le travail de
`sources_liens`.

Décisions d'Étienne, 14/12/2026 :
- « ROBOTS C » : tout est permis ; YouTube passe pourtant par l'API officielle, qui n'a pas de `robots.txt`, et
  yt-dlp n'est pas utilisé pour les vidéos. Aucune protection anti-robots n'est contournée.
- « CLEYT A » : Étienne a créé la clé (`RECO_YOUTUBE_CLE`, `env/chaine.env`). Elle part dans l'en-tête
  `X-Goog-Api-Key`, jamais dans l'adresse : une adresse se retrouve dans le texte d'une coupure réseau.
- « POEMES B » : « Le but est que ce projet puisse servir à d'autres projets ». Le module n'importe donc rien de
  Reco, hors des comparateurs communs (`music_links_matching`, `common.normalize_text`,
  `youtube_music_links.sans_parenthese`, `wikidata_matching`). L'appel de l'API (clé en en-tête, pannes nommées,
  coupure levée `from None`) est dans `google_api`, que partage Google Books (PR 4 des liens, T1).

Le quota : 10 000 unités par jour ; `search.list` en coûte 100 (environ 90 recherches par jour), `channels.list` 1.
Une vidéo coûte donc une recherche, une chaîne dont l'identifiant est connu 1 unité, sinon une recherche et 1 unité.
Un quota épuisé (403 `quotaExceeded`) est une panne, pas une absence : elle rend `RAISON_HTTP_ERROR`, et
l'appelant arrête la source (R6, R17). Il en va de même d'une clé refusée (400 `API_KEY_INVALID`, 403), d'une clé
absente, d'un 5xx et d'une coupure.

Règles (R1, R11 du plan : pas de lien plutôt qu'un faux) :
- vidéo : sans créateur, refus. La chaîne de la vidéo s'accorde au créateur **par le nom entier** (« & » = « et »,
  sans « officiel » final ; jamais par mot ni par similarité : « Inoxtag Clips » n'est pas « Inoxtag »), **et** le
  titre est strict, après retrait de la parenthèse et de « - <chaîne> ». Un identifiant de chaîne connu l'emporte
  sur le nom : seule la chaîne qui le porte est d'accord (trois chaînes s'appellent « Paul Mirabel »). Plus d'un
  candidat d'accord : refus. Mesure du 14/12 (M3) : le titre peut aussi être **un morceau** du titre YouTube
  (crochets et parenthèses retirés, coupe sur « - », « | », « : » entourés d'espaces), et la chaîne est celle de
  l'auteur si son nom entier est le nom entier du créateur, ou un de ses noms séparés par une virgule et de deux
  mots au moins, avec ou sans « VEVO » (« NTMVEVO » ; revue du tour 2 : « Simon » n'est pas « Simon & Garfunkel »).
  Deux rangs : 1 si le titre est entier, ou si les autres morceaux sont tous des noms de l'auteur (« Kyan Khojandi -
  PULSIONS ») ; 2 sinon (« PULSIONS - LE MAKING OF »). Le meilleur rang d'accord passe seul, et seulement s'il est
  1 (revue du tour 2 : un making-of seul n'est pas la vidéo) ; plusieurs au même rang : refus, jamais un « premier
  résultat » (« That's My People » : clip et live, « Pensées futiles » : quatre vidéos de la série) ;
- « LIVE A » (16/12/2026) : quand la citation de la carte dit « live » ou « en concert » hors du titre de l'œuvre
  (`dit_live`), la requête prend « live » en plus et seules comptent les vidéos dont le titre le dit aussi, par la même
  règle ; un morceau « - Live at … » y compte comme un nom de l'auteur ; si aucun titre ne le dit, refus nommé, jamais
  le clip pour le concert (« Run Boy Run » de Woodkid : « le live à Montreux ») ;
- chaîne : l'identifiant connu d'abord (`channels.list`, sans recherche). Sinon **un seul** résultat dont le nom
  entier égale le titre, **et** en tête des résultats (mesure du 14/12, M2 : « Chef Otaku » et « Nardwuar »
  avaient chacun un petit homonyme exact en 5e et 4e place, la vraie chaîne, « LeChefOtaku » ou
  « NardwuarServiette », passant en premier : refus ambigu, « pas en tête »). Un identifiant présent mais
  illisible n'est pas remplacé : refus ;
- le lien d'une chaîne est sa poignée (`customUrl`, `/@…`), ou son identifiant à défaut.
"""
from __future__ import annotations

import html
import re
from typing import Any

import requests

from common import normalize_text
from google_api import Echec, appeler
from music_links_matching import REASON_NO_CREATOR, titles_match_strict
from wikidata_matching import (
    RAISON_AMBIGUOUS,
    RAISON_HTTP_ERROR,
    RAISON_ID_MISMATCH,
    RAISON_NO_ENTITY,
    RAISON_OK,
    RAISON_TYPE_UNSUPPORTED,
    Lien,
    Resolution,
)
from youtube_music_links import sans_parenthese

TYPE_VIDEO = "video"
TYPE_CHAINE = "chaine"
RAISON_AUTEUR = "author-mismatch"
RAISON_SANS_CREATEUR = REASON_NO_CREATOR
BASE = "https://www.googleapis.com/youtube/v3"
LIMITE = 10
_RE_VIDEO = re.compile(r"^[\w-]{11}$")
_RE_CHAINE = re.compile(r"^UC[\w-]{22}$")
_RE_POIGNEE = re.compile(r"^@[\w.-]{3,30}$")
_RE_OFFICIEL = re.compile(r" (?:officiel|official|officielle)$")
_RE_LIVE = re.compile(r"\b(?:live|en concert)\b")


def dit_live(texte: str | None, titre: str | None = None) -> bool:
    """Le texte parle d'un direct : « live » ou « en concert », en mots entiers (« livre » non), hors du titre de l'œuvre.

    Une seule règle pour la citation de la carte et pour le titre de la vidéo (revue du 16/12 : « en concert » dans la
    citation, « (en concert à Paris) » dans le titre). Le titre de l'œuvre est ôté d'abord : « Live Forever » ne dit pas
    un direct à lui seul."""
    texte, titre = normalize_text(texte), normalize_text(titre)
    if titre:
        texte = re.sub(rf"\b{re.escape(titre)}\b", " ", texte)
    return bool(_RE_LIVE.search(texte))


def _appeler(session: requests.Session, cle: str, methode: str, params: dict[str, Any]) -> list[Any]:
    """Un appel de l'API YouTube ; l'appel lui-même (clé en en-tête, pannes nommées) est dans `google_api`."""
    return appeler(session, cle, f"{BASE}/{methode}", params, service="YouTube")


def _nom(nom: str) -> str:
    """Le nom d'une chaîne pour l'égalité entière : « & » = « et », sans « officiel » final."""
    return _RE_OFFICIEL.sub("", normalize_text(html.unescape(nom).replace("&", " et ")))


def _noms_egaux(a: str, b: str) -> bool:
    return bool(_nom(a)) and _nom(a) == _nom(b)


def _formes(titre: str, chaine: str) -> set[str]:
    """Le titre YouTube tel quel, sans « - <chaîne> », et sans parenthèse."""
    coupe = re.sub(rf"\s*[-–—|]\s*{re.escape(chaine)}\s*$", "", titre, flags=re.IGNORECASE) if chaine.strip() else titre
    return {titre, coupe, sans_parenthese(titre), sans_parenthese(coupe)}


_RE_GROUPE = re.compile(r"\s*[\[(][^\])]*[\])]")
_RE_COUPURE = re.compile(r"\s+[-–—|:]\s+")
_RE_SEPARATEUR = re.compile(r"\s*,\s*")
_RE_VEVO = re.compile(r"\s*vevo$")


def _morceaux(titre: str) -> list[str]:
    """Le titre sans crochet ni parenthèse, coupé sur « - », « | » et « : » entourés d'espaces."""
    return [m.strip() for m in _RE_COUPURE.split(_RE_GROUPE.sub("", titre)) if m.strip()]


def noms_de_l_auteur(createur: str) -> frozenset[str]:
    """Le nom entier du créateur et chacun de ses noms de deux mots au moins (« A B, C D »), à la façon de `_nom`.

    Revue du tour 2 (14/12/2026) : couper aussi sur « & » et « et » faisait de la chaîne « Simon » l'auteur de
    « Simon & Garfunkel » ; un nom d'un seul mot (« Navo », « Earth ») en est une partie trop courte pour être sûre."""
    morceaux = (_nom(p) for p in _RE_SEPARATEUR.split(createur))
    return frozenset(n for n in (_nom(createur), *(m for m in morceaux if len(m.split()) >= 2)) if n)


def est_l_auteur(chaine: str, auteurs: frozenset[str]) -> bool:
    """Le nom entier de la chaîne est un des noms de l'auteur, avec ou sans « VEVO » (« NTMVEVO » est « NTM »)."""
    nom = _nom(chaine)
    return bool(nom) and (nom in auteurs or _RE_VEVO.sub("", nom) in auteurs)


def _rang_du_titre(titre: str, resultat: tuple[str, str, str, str], auteurs: frozenset[str],
                   live: bool = False) -> int | None:
    """None si ce résultat n'a pas le titre. 1 : titre entier (`_formes`), ou un morceau égal au titre dont les autres
    morceaux sont tous des noms de l'auteur ; 2 : un morceau égal au titre, d'autres morceaux quelconques.
    Avec `live` (« LIVE A », revue du 16/12), un morceau qui dit le direct compte comme un nom de l'auteur :
    « Woodkid - Run Boy Run - Live at Montreux » est au rang 1, comme « … (Live at Montreux) »."""
    if any(titles_match_strict(titre, f) for f in _formes(resultat[2], resultat[3])):
        return 1
    morceaux = _morceaux(resultat[2])
    for i, morceau in enumerate(morceaux):
        if titles_match_strict(titre, morceau):
            autres = morceaux[:i] + morceaux[i + 1:]
            return 1 if all(_nom(a) in auteurs or (live and dit_live(a)) for a in autres) else 2
    return None


def _resultats(items: list[Any], genre: str, motif: re.Pattern[str]) -> list[tuple[str, str, str, str]]:
    """(identifiant, chaîne, titre, nom de la chaîne), les entités HTML décodées ; une entrée mal formée est ignorée."""
    sortie = []
    for item in items:
        ident = (item.get("id") or {}).get(f"{genre}Id") if isinstance(item, dict) else None
        snip = item.get("snippet") if isinstance(item, dict) else None
        if not (isinstance(ident, str) and motif.match(ident) and isinstance(snip, dict)):
            continue
        sortie.append((ident, str(snip.get("channelId") or ""), html.unescape(str(snip.get("title") or "")),
                       html.unescape(str(snip.get("channelTitle") or ""))))
    return sortie


def _refus(raison: str, detail: str = "") -> Resolution:
    return Resolution((), raison, detail=detail)


def _video(session: requests.Session, cle: str, titre: str, createur: str | None, id_chaine: str | None,
           live: bool = False) -> Resolution:
    if not createur:
        return _refus(RAISON_SANS_CREATEUR, titre)
    trouves = _resultats(_appeler(session, cle, "search", {
        "part": "snippet", "type": "video", "q": f"{titre} {createur}" + (" live" if live else ""),
        "maxResults": LIMITE}), "video", _RE_VIDEO)
    if live:  # « LIVE A » : le titre exige le direct avant tout rang, pour que le clip ne passe pas pour le concert
        trouves = [r for r in trouves if dit_live(r[2], titre)]
        if not trouves:
            return _refus(RAISON_NO_ENTITY, "la citation dit « live » : aucun titre de vidéo ne dit « live » ni « en concert »")
    auteurs = noms_de_l_auteur(createur)
    titres = [(r, rang) for r in trouves if (rang := _rang_du_titre(titre, r, auteurs, live))]
    if not titres:
        return _refus(RAISON_NO_ENTITY)
    # L'identifiant connu l'emporte sur le nom : une chaîne homonyme qui ne le porte pas est refusée.
    d_accord = {r[0]: (r, rang) for r, rang in titres if (r[1] == id_chaine if id_chaine else est_l_auteur(r[3], auteurs))}
    if not d_accord:
        return _refus(RAISON_ID_MISMATCH if id_chaine else RAISON_AUTEUR,
                      "chaînes YouTube : " + " ; ".join(sorted({r[3] for r, _ in titres})))
    # Au meilleur rang seul : « Kyan Khojandi - PULSIONS » passe avant « PULSIONS - LE MAKING OF » (M3).
    meilleur = min(rang for _, rang in d_accord.values())
    d_accord = {i: r for i, (r, rang) in d_accord.items() if rang == meilleur}
    if len(d_accord) > 1:
        return _refus(RAISON_AMBIGUOUS, f"{len(d_accord)} vidéos d'accord")
    ident, _, titre_lu, nom = next(iter(d_accord.values()))
    if meilleur == 2:  # revue du tour 2 (14/12) : seul, un making-of ou une bande-annonce passait pour la vidéo
        return _refus(RAISON_NO_ENTITY, f"titre seulement dans un morceau : {titre_lu}")
    return Resolution((Lien("youtube", "streaming", "neutral", "YouTube", f"https://www.youtube.com/watch?v={ident}"),),
                      RAISON_OK, preuve="titre+identifiant" if id_chaine else "titre+chaîne", detail=nom)


def _chaine(session: requests.Session, cle: str, titre: str, id_chaine: str | None) -> Resolution:
    preuve = "identifiant"
    if id_chaine is None:
        preuve = "nom"
        trouves = _resultats(_appeler(session, cle, "search", {
            "part": "snippet", "type": "channel", "q": titre, "maxResults": LIMITE}), "channel", _RE_CHAINE)
        egaux = {r[0] for r in trouves if _noms_egaux(titre, r[2])}
        if len(egaux) != 1:
            return _refus(RAISON_AMBIGUOUS if egaux else RAISON_NO_ENTITY, f"{len(egaux)} chaîne(s) au nom « {titre} »")
        id_chaine = egaux.pop()
        if trouves[0][0] != id_chaine:  # M2 : un homonyme exact derrière la vraie chaîne (« LeChefOtaku »)
            return _refus(RAISON_AMBIGUOUS, f"chaîne au nom « {titre} » pas en tête des résultats")
    fiches = [f for f in _appeler(session, cle, "channels", {"part": "snippet", "id": id_chaine})
              if isinstance(f, dict) and f.get("id") == id_chaine]
    if not fiches:
        return _refus(RAISON_NO_ENTITY, f"chaîne {id_chaine} introuvable")
    snip = fiches[0].get("snippet") if isinstance(fiches[0].get("snippet"), dict) else {}
    poignee = str(snip.get("customUrl") or "")
    adresse = f"https://www.youtube.com/{poignee}" if _RE_POIGNEE.match(poignee) \
        else f"https://www.youtube.com/channel/{id_chaine}"
    return Resolution((Lien("youtube", "official", "neutral", "YouTube — chaîne", adresse),), RAISON_OK,
                      preuve=preuve, qid=id_chaine, detail=html.unescape(str(snip.get("title") or "")))


def chercher(session: requests.Session, titre: str, createur: str | None, type_: str, *, cle: str,
             id_chaine: Any = None, live: bool = False) -> Resolution:
    """Le lien YouTube de ce titre, de ce créateur et de ce type, ou la raison du refus.

    `id_chaine` est l'identifiant de chaîne déjà connu de l'appelant (`UC…`) ; `qid` de la résolution porte celui de
    la chaîne trouvée, pour que l'appelant l'enregistre s'il lui manque. `live` : la citation de la carte dit « live »
    (`dit_live`) ; décision « LIVE A » du 16/12/2026, vidéos seulement : la requête et le titre exigent « live ».
    """
    if type_ not in (TYPE_VIDEO, TYPE_CHAINE):
        return _refus(RAISON_TYPE_UNSUPPORTED, type_)
    if not cle:
        return _refus(RAISON_HTTP_ERROR, "clé absente")
    if id_chaine in (None, ""):
        id_chaine = None
    elif not (isinstance(id_chaine, str) and _RE_CHAINE.match(id_chaine)):
        return _refus(RAISON_ID_MISMATCH, "identifiant de chaîne illisible")
    try:
        return _video(session, cle, titre, createur, id_chaine, live) if type_ == TYPE_VIDEO \
            else _chaine(session, cle, titre, id_chaine)
    except Echec as echec:
        return _refus(echec.raison, echec.texte)
