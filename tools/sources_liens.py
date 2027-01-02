"""La passe groupée « Podcasts, YouTube, livres et spectacles » : les sources de liens qui cherchent à la source, l'une après l'autre.

T2 de la PR « liens à la source » (plan `pr-liens-sources.md`, § 3). Chaque source (`Source`) prend un titre, un
créateur et un type et rend une `Resolution` (le lien, ou la raison du refus) ; ce module les enchaîne sur les
cartes d'un épisode, par `passe_liens.derouler`, et ajoute ce que ces sources ont en commun :

- **Les cartes visées** : celles dont un type est couvert par la source et qui n'ont aucun lien de sa plateforme
  (`liens_regles.plateforme`, qui ramène `youtu.be` et `m.youtube.com` à `youtube.com`).
- **Un précédent de 30 jours** (R7, `output/pipeline/precedents-sources.json`) : une carte refusée n'est pas
  recherchée de nouveau pendant 30 jours, sauf si son titre, son créateur, ses types ou l'identifiant de chaîne
  YouTube de la carte changent (empreinte ; mesure du 14/12, R2 : l'éditeur qui pose la chaîne redonne sa chance à
  la vidéo). Le rapport (`RapportSources.cherchees`) dit quelles cartes ont réellement été cherchées, et sous quel
  type, y compris avant une panne (`PanneDeSource.cherchees`) : le message final ne dit « aucun podcast sûr » que
  d'une carte cherchée comme podcast (R3 ; revue du tour 2, 14/12 : une carte de deux types). Une
  panne, une réponse illisible et un lien posé ne sont jamais retenus. Le fichier s'écrit en LF (F13) ; il est dans
  `output/pipeline`, que la table de la sauvegarde (`deploy/venus-v2/instantane.py`, IP-0) copie déjà.
- **Une panne arrête sa source** (R6, R17) : les autres continuent. Une fois toutes passées, la passe lève
  `PanneDeSource`, dont le texte tient en 120 caractères et finit sur le compte des liens posés, par exemple
  « Apple Podcasts : iTunes Search n'a pas répondu ; 2 lien(s) posé(s) avant ». `_passe_sans_bloquer` en fait
  « ⚠️ … indisponible » ; les précédents et les liens déjà posés sont écrits avant la levée.

Quatre sources : Apple Podcasts (T1), YouTube (T3 : vidéos et chaînes, API Data v3), Livres (PR 4, T3a : la fiche
Leslibraires.fr trouvée par l'ISBN, `livres_libraire`), puis Spectacles (PR 5, T3b : la fiche Ticketac). POEMES B : pas de poèmes.
ROBOTS C : tout est permis. CLEYT A (14/12/2026) : la clé est `RECO_YOUTUBE_CLE`, lue à chaque recherche par
`enrich_tmdb.cle_api` ; absente ou refusée, ou le quota épuisé, c'est une panne qui arrête YouTube seul (les
podcasts, passés avant, sont gardés). L'identifiant de chaîne trouvé s'écrit dans `externalIds.youtubeChannelId`
quand il manque (`_ecrire_chaine`), jamais par-dessus une valeur présente.

Livres (PR 4 des liens, plan `pr-liens-livres.md` § 4 règle 6 et § 5, décisions d'Étienne du 14/12/2026) :
- « LIBRAIRE A » : lien « Leslibraires.fr », `kind: buy`, éthique `indie`. « EDITIONS A » : la première fiche juste.
  « ISBN-MULTI A » (14/12/2026) : `externalIds.isbn` = le premier ISBN juste est écrit quand la carte n'en a pas, jamais
  par-dessus, et avec lui `externalIds.isbns` = tous les ISBN des fiches justes (`ResolutionLivre.isbn`), dans leur
  ordre, séparés par une espace (`_ecrire_isbn`). Une carte qui a déjà un `isbn` ne reçoit ni l'un ni l'autre ; un
  `isbns` déjà présent n'est pas remplacé non plus. Les livres validés avant cette décision, qui n'ont qu'un `isbn`,
  reçoivent leur liste une fois par `isbn_reprise.py` (« ISBN-1 B », 16/12/2026), qui cherche leurs éditions par cette
  même source.
- Visée (PR 5, T3a, « VISEE A » du 16/12/2026) : pour une source qui a une famille, la carte l'a dans
  `link_families.familles_manquantes(types, liens)`, la règle du `/bord` (F2) : un lien de la famille compte, et aussi
  un lien qui la couvre par `_PROMOTIONS` (une captation YouTube `streaming` pour un spectacle). Pour Livres, c'est une
  carte `livre` sans lien de la famille `libraire`, comme avant. Un lien de la famille rejeté par l'éditeur
  (`famille_rejetee`) la rend non cherchée, avec sa raison propre (`raison_du_rejet`, `Source.rejet`) dans le message
  final (F3) ; le rejet d'un lien d'une autre famille (une captation) n'écarte rien.
- Un état par passage (`Source.preparer`, appelé une fois par `run`) : le « Google coupé » d'un quota épuisé ne survit
  pas au passage suivant. L'empreinte du précédent porte l'ISBN de la carte quand elle en a un.
- `partiel` (une source d'ISBN en panne, aucune fiche juste) : ni précédent ni « cherchée », sans arrêter la source.
  Une panne de fiche après une première fiche juste (`ResolutionLivre.panne`) garde le lien et arrête la source.
- Avant l'écriture (I2), `_controler_livre` rejoue ISBN, liste d'ISBN (forme de `isbn_accord.controler_isbns`, premier
  = `qid`), adresse et rejets sur ce que la recherche rend ; un défaut rend une réponse illisible (rien n'est écrit
  ni retenu). raccourci : la carte n'est pas relue du disque entre la
  recherche et l'écriture, comme pour les autres sources (`passe_liens.derouler`) ; la chaîne tient le verrou.
- `run(precedents=False)` (relance quotidienne des sorties annoncées) ne lit ni n'écrit aucun précédent.

Spectacles (PR 5 des liens, plan `pr-liens-spectacles.md` § 4 et § 5, T3b, décisions d'Étienne du 13 au 16/12/2026) :
- « BILLET A » : Ticketmaster d'abord, puis Ticketac. raccourci : Ticketmaster (T2) n'existe pas encore ; Ticketac seul fait
  foi, et son refus est un vrai refus (précédent de 30 jours). Quand T2 arrive, `_preparer_spectacles` interroge
  Ticketmaster avant Ticketac, compte une carte « muette » seulement si les deux n'ont pas répondu, et nomme « absent »
  (clé vide, journal) ce qui n'est pas « coupé » (401, 429 : attendre). Aucune variable `RECO_*` n'est lue pour l'instant.
- « LIEN A » : le lien est `ticketac`, `kind: buy` (`billets_ticketac`) ; aucune écriture de plus (`ecrire` vide).
- Une carte dont Ticketac ne répond pas est `partiel` (ni précédent ni « cherchée »), trois de suite (E11,
  `livres_isbn.MUETTES_AVANT_ARRET`) arrêtent la source ; un 403, un 429 ou un défi (E12) l'arrête tout de suite, et
  Ticketac n'est plus appelé de tout le passage. Avant l'écriture (I2), `_controler_spectacle` rejoue l'adresse
  (`billets_ticketac.adresse_de_fiche`), les rejets (`cle_sure`, F11) et `familles_manquantes`.
« Le but est que ce projet puisse servir à d'autres projets » : les modules de source ne connaissent ni la clé ni la
reco ; ce module est la colle, et il n'importe rien de Reco hors des comparateurs communs et de `passe_liens`.
"""
from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import requests

import billets_ticketac
import common
import livres_libraire
import podcasts_apple
import youtube_videos
from boutique_matching import eans_valides
from common import log, normalize_text
from enrichment.field_refresher import update_nested
from isbn_accord import controler_isbns
from livres_isbn import MUETTES_AVANT_ARRET, RechercheIsbn
from passe_liens import derouler
from wikidata_links import RapportWikidata
from wikidata_matching import RAISON_HTTP_ERROR, RAISON_PARTIEL, RAISON_UNREADABLE, Resolution

#: (session, titre, créateur, type, `externalIds` de la carte) : une source qui n'en a pas besoin l'ignore.
Chercher = Callable[[requests.Session, str, str | None, str, Any], Resolution]
#: Écrit en plus du lien ce que la résolution a appris ; vrai si la carte a changé (`passe_liens.derouler`).
Ecrire = Callable[[dict[str, Any], Resolution], bool]
#: Le préparateur d'une source : appelé une fois par passage, il rend la recherche avec son état propre.
Preparer = Callable[[requests.Session], Chercher]
#: La raison de refuser d'écrire une résolution sur cette carte (vide si tout va bien), avant l'étape irréversible.
Controler = Callable[[dict[str, Any], Resolution], str]
VARIABLE_CLE_YOUTUBE = "RECO_YOUTUBE_CLE"
VARIABLE_CLE_LIVRES = "RECO_GOOGLE_BOOKS_CLE"
TYPE_LIVRE = "livre"
RAISON_LIBRAIRE_REJETE = "lien de libraire rejeté : à choisir à la main"
TYPE_SPECTACLE = "spectacle"
RAISON_BILLETTERIE_REJETEE = "lien de billetterie rejeté : à choisir à la main"

#: Au-delà, une carte refusée est recherchée de nouveau (R7).
PRECEDENT_JOURS = 30
#: Le texte d'une panne, compte compris : `_passe_sans_bloquer` ne garde que 120 caractères de plus.
MAX_TEXTE_PANNE = 120


#: (type, identifiant de la carte) : la carte a réellement été cherchée sous ce type, par la source qui le couvre.
Cherchee = tuple[str, str]


@dataclass
class RapportSources(RapportWikidata):
    """Le rapport de la passe, avec ce que le message de la finalisation doit savoir (R3, mesure du 14/12).

    `cherchees` : les cartes réellement recherchées, ni passées sur une panne, un précédent ou un refus d'avant
    l'appel, avec le type sous lequel elles l'ont été. Revue du tour 2 (14/12/2026) : l'identifiant seul faisait
    passer une carte podcast et vidéo cherchée par YouTube pour cherchée sur Apple Podcasts."""

    cherchees: set[Cherchee] = field(default_factory=set)


class PanneDeSource(RuntimeError):
    """Une source a été arrêtée par une panne ; le texte dit laquelle et combien de liens ont été posés."""

    def __init__(self, texte: str, cherchees: frozenset[Cherchee] = frozenset()):
        super().__init__(texte)
        self.cherchees = cherchees  # les cartes cherchées avant la panne : leur raison de reste reste vraie


@dataclass(frozen=True)
class Source:
    nom: str
    types: tuple[str, ...]
    plateforme: str  # l'hôte tel que `liens_regles.plateforme` le rend
    chercher: Chercher | None  # None : la source se prépare à chaque passage (`preparer`)
    restes: dict[str, str]  # par type : la raison que le message de la finalisation donne à une carte restée nue
    ecrire: Ecrire | None = None
    preparer: Preparer | None = None
    famille: str = ""  # si elle est dite, la carte n'est visée que si `familles_manquantes` la contient (au lieu de la plateforme)
    rejet: str = ""  # la raison de reste d'une carte dont l'éditeur a rejeté un lien de `famille` : elle n'est pas cherchée (F3)
    controler: Controler | None = None


def _youtube(session: requests.Session, titre: str, createur: str | None, type_: str, externes: Any) -> Resolution:
    """Les modules de source ne lisent pas l'environnement : la clé se lit ici, à chaque recherche (CLEYT A)."""
    # importé ici : `enrich_tmdb` charge de quoi alourdir `finalisation_message`
    from enrich_tmdb import cle_api

    try:
        cle = cle_api(VARIABLE_CLE_YOUTUBE)
    except RuntimeError:  # son message cite un chemin de l'hôte : on dit la panne, pas son texte
        return Resolution((), RAISON_HTTP_ERROR, detail="clé absente")
    return youtube_videos.chercher(session, titre, createur, type_, cle=cle,
                                   id_chaine=externes.get("youtubeChannelId") if isinstance(externes, dict) else None,
                                   live=isinstance(externes, dict) and bool(externes.get("live")))


def _ecrire_externe(cle: str) -> Ecrire:
    """`externalIds.<cle>` = `qid` de la résolution, s'il manque : jamais une valeur présente n'est remplacée."""
    def ecrire(reco: dict[str, Any], res: Resolution) -> bool:
        if not res.qid:
            return False
        externes = reco.get("externalIds")
        if externes is None or (isinstance(externes, dict) and externes.get(cle) in (None, "")):
            update_nested(reco, f"externalIds.{cle}", res.qid)
            return True
        if not isinstance(externes, dict) or externes.get(cle) != res.qid:
            log.warning("  %s : externalIds.%s déjà présent ou illisible, non remplacé", reco.get("id"), cle)
        return False
    return ecrire


_ecrire_chaine = _ecrire_externe("youtubeChannelId")
_ecrire_premier_isbn = _ecrire_externe("isbn")


def _ecrire_isbn(reco: dict[str, Any], res: Resolution) -> bool:
    """`externalIds.isbn` comme avant ; quand il est écrit, `externalIds.isbns` reçoit tous les ISBN de la résolution
    (« ISBN-MULTI A », 14/12/2026), sauf si la carte en porte déjà une liste (jamais remplacée) ou si la liste est
    incomplète (revue, tour 1, R1 : une source d'ISBN muette, ou une fiche en panne après la première juste) : le lien
    est juste, donc `isbn` s'écrit, mais une liste tronquée ne se complèterait jamais (la carte a un `isbn`, la passe
    ne la revoit plus) ; `isbn_reprise` la complète."""
    if not _ecrire_premier_isbn(reco, res):
        return False
    isbns = " ".join(getattr(res, "isbn", ()))
    if isbns and not getattr(res, "incomplete", False) and not reco["externalIds"].get("isbns"):
        update_nested(reco, "externalIds.isbns", isbns)
    return True


def famille_rejetee(reco: dict[str, Any], nom: str) -> bool:
    """L'éditeur a rejeté un lien de cette famille : la carte n'est pas cherchée, il choisit à la main. Le rejet d'une
    autre famille ne compte pas (une captation rejetée ne bloque pas la billetterie, « LIEN A », plan PR 5 § 4).

    Lue par `_une_source` (`servie`) et par `raison_du_rejet` : une seule règle (F2)."""
    from link_families import famille
    rejetes = reco.get("linksRejected")
    return isinstance(rejetes, list) and any(famille(url) == nom for url in rejetes)


def raison_du_rejet(reco: dict[str, Any]) -> str:
    """La raison de reste propre à la source dont l'éditeur a rejeté un lien (vide s'il n'y en a pas), pour
    `finalisation_message.restes` : la carte n'est pas « non cherchée cette fois », elle attend un choix à la main."""
    return next((s.rejet for s in SOURCES if s.famille and _type_couvert(s, reco) and famille_rejetee(reco, s.famille)), "")


def _preparer_livres(session: requests.Session) -> Chercher:
    """La recherche des livres pour CE passage : la clé Google Books se lit ici, et « Google coupé » vit dans
    `RechercheIsbn` (une instance par passage, rien ne survit au suivant)."""
    from enrich_tmdb import cle_api  # importé ici : voir `_youtube`
    try:
        cle = cle_api(VARIABLE_CLE_LIVRES)
    except RuntimeError:  # son message cite un chemin de l'hôte ; `RechercheIsbn` dit « clé absente » et passe à la BnF
        cle = ""
    recherche = RechercheIsbn(session, cle)

    def chercher(session: requests.Session, titre: str, createur: str | None, _type: str, externes: Any) -> Resolution:
        isbn = externes.get("isbn") if isinstance(externes, dict) else None
        return livres_libraire.chercher(session, recherche, titre, createur, isbn=None if isbn in (None, "") else str(isbn),
                                        pause=livres_libraire.PAUSE_S, attente=livres_libraire.ATTENTE_503_S)
    return chercher


def _controler_livre(reco: dict[str, Any], res: Resolution) -> str:
    """Avant l'écriture (I2) : l'ISBN a ses 13 chiffres et sa clé, l'adresse est une fiche Leslibraires, elle n'est pas
    rejetée (`cle_sure`, F11), et la carte ne porte aucun lien de libraire. Vide si tout va bien, sinon le défaut."""
    from liens_fusion import cle_sure
    from link_families import famille
    externes = reco.get("externalIds")
    url = res.liens[0].url
    if eans_valides([res.qid or ""]) != [res.qid]:
        return "ISBN sans clé valide"
    isbns = list(getattr(res, "isbn", ()))
    try:
        controler_isbns(" ".join(isbns))  # la forme que `ecrire_oeuvre` exigera de `isbns` : clés justes, aucun doublon
    except ValueError as exc:
        return f"liste d'ISBN refusée ({exc})"
    if isbns[0] != res.qid:
        return "le premier ISBN de la liste n'est pas celui du lien"
    if not livres_libraire.sur_fiche(url):
        return "adresse hors d'une fiche Leslibraires.fr"
    if cle_sure(url, externes) in {cle_sure(r, externes) for r in reco.get("linksRejected") or []}:
        return "adresse rejetée par l'éditeur"
    if any(famille(lien.get("url")) == "libraire" for lien in reco.get("links") or [] if isinstance(lien, dict)):
        return "la carte porte déjà un lien de libraire"
    return ""


def _preparer_spectacles(session: requests.Session) -> Chercher:
    """La recherche des spectacles pour CE passage : un `Ticketac` (son « arrêté » et ses plans du site ne survivent pas
    au passage), et le compte des cartes de suite sans réponse (E11). raccourci : Ticketmaster (T2) n'est pas là ; une
    panne de Ticketac pour une carte la laisse `partiel`, et trois de suite, comme un 403 ou un défi (E12), arrêtent
    la source par `http-error`."""
    ticketac = billets_ticketac.Ticketac(session)
    muettes = 0

    def chercher(_session: requests.Session, titre: str, createur: str | None, _type: str, _externes: Any) -> Resolution:
        nonlocal muettes
        res = ticketac.chercher(titre, createur)
        if res.raison != RAISON_HTTP_ERROR:
            muettes = 0
            return res
        muettes += 1
        if res.arret or muettes >= MUETTES_AVANT_ARRET:
            return res
        return Resolution((), RAISON_PARTIEL, detail=res.detail)
    return chercher


def _controler_spectacle(reco: dict[str, Any], res: Resolution) -> str:
    """Avant l'écriture (I2) : l'adresse est une fiche ou une tournée Ticketac sans paramètre, elle n'est pas rejetée
    (`cle_sure`, F11), et la carte attend toujours une billetterie. Vide si tout va bien, sinon le défaut."""
    from liens_fusion import cle_sure
    from link_families import familles_manquantes
    url = res.liens[0].url
    if not billets_ticketac.adresse_de_fiche(url):
        return "adresse hors d'une fiche ou d'une tournée Ticketac"
    if cle_sure(url, reco.get("externalIds")) in {cle_sure(r, reco.get("externalIds")) for r in reco.get("linksRejected") or []}:
        return "adresse rejetée par l'éditeur"
    if "billetterie" not in familles_manquantes(reco.get("types"), reco.get("links")):
        return "la carte porte déjà une billetterie ou une captation"
    return ""


SOURCES: tuple[Source, ...] = (
    Source("Apple Podcasts", (podcasts_apple.TYPE_PODCAST,), "podcasts.apple.com",
           lambda session, titre, createur, type_, _externes: podcasts_apple.chercher(session, titre, createur, type_),
           {podcasts_apple.TYPE_PODCAST: "aucun podcast sûr sur Apple Podcasts"}),
    Source("YouTube", (youtube_videos.TYPE_VIDEO, youtube_videos.TYPE_CHAINE), "youtube.com", _youtube,
           {youtube_videos.TYPE_VIDEO: "aucune vidéo sûre sur YouTube",
            youtube_videos.TYPE_CHAINE: "aucune chaîne sûre sur YouTube"}, _ecrire_chaine),
    Source("Livres", (TYPE_LIVRE,), livres_libraire.HOTE, None, {TYPE_LIVRE: "aucun livre sûr chez Leslibraires.fr"},
           _ecrire_isbn, _preparer_livres, "libraire", RAISON_LIBRAIRE_REJETE, _controler_livre),
    Source("Spectacles", (TYPE_SPECTACLE,), billets_ticketac.HOTE, None, {TYPE_SPECTACLE: "aucune billetterie sûre trouvée"},
           None, _preparer_spectacles, "billetterie", RAISON_BILLETTERIE_REJETEE, _controler_spectacle),
)
LIVRES = next(s for s in SOURCES if s.nom == "Livres")  # par son nom : une source ajoutée après elle ne la déplace pas
#: Une raison par type couvert, pour `finalisation_message.restes` (R8).
RAISONS_PAR_TYPE: dict[str, str] = {t: r for s in SOURCES for t, r in s.restes.items()}


def precedent_path() -> Path:
    return common.OUTPUT_DIR / "pipeline" / "precedents-sources.json"


def _maintenant() -> datetime:
    return datetime.now(UTC)


def _empreinte(reco: dict[str, Any]) -> str:
    """Titre, créateur, types, chaîne YouTube et ISBN : ce que l'éditeur corrige quand une recherche s'est trompée de cible.

    L'identifiant de chaîne y est (R2, 14/12) : il change la recherche d'une vidéo (seule la chaîne qui le porte
    s'accorde), donc un refus « ambigu » d'avant ne vaut plus quand l'éditeur le pose.
    L'ISBN y est aussi (PR 4, remarque 3) : un livre refusé sans ISBN est cherché de nouveau quand l'éditeur en pose
    un (la recherche passe alors directement à la fiche). Il n'y entre que s'il est présent : les précédents des
    podcasts et des vidéos gardent leur empreinte. « live » y est aussi quand la citation le dit (« LIVE A », 16/12).
    """
    externes = reco.get("externalIds")
    chaine = externes.get("youtubeChannelId") if isinstance(externes, dict) else None
    isbn = externes.get("isbn") if isinstance(externes, dict) else None
    texte = "|".join((normalize_text(str(reco.get("title") or "")), normalize_text(str(reco.get("creator") or "")),
                      ",".join(sorted(str(t) for t in reco.get("types") or [])), str(chaine or ""),
                      *([f"isbn={isbn}"] if isbn else []), *(["live"] if _dit_live(reco) else [])))
    return hashlib.sha256(texte.encode("utf-8")).hexdigest()[:16]


def _dit_live(reco: dict[str, Any]) -> bool:
    """La citation de la carte dit « live » ou « en concert » hors du titre de l'œuvre (« LIVE A », 16/12/2026)."""
    return youtube_videos.dit_live(str(reco.get("quote") or ""), str(reco.get("title") or ""))


def _charger(chemin: Path) -> dict[str, Any]:
    if not chemin.exists():
        return {}
    try:
        etat = json.loads(chemin.read_text(encoding="utf-8"))
        if isinstance(etat, dict):
            return etat
        raise ValueError("pas un objet JSON")
    except (OSError, ValueError) as exc:  # F4 : un défaut dit pourquoi ; le précédent n'est qu'une économie d'appels
        log.warning("  précédents des sources illisibles (%s) : on repart de zéro", exc)
        return {}


def _frais(entree: Any, instant: datetime) -> bool:
    try:
        return instant - datetime.fromisoformat(entree["le"]) < timedelta(days=PRECEDENT_JOURS)
    except (KeyError, TypeError, ValueError):
        log.warning("  précédent des sources mal formé (%r) : ignoré", entree)
        return False


def _sauver(chemin: Path, etat: dict[str, Any], instant: datetime) -> None:
    """Écrit les précédents encore frais, en LF (F13), seulement s'ils ont changé."""
    gardes = {cle: e for cle, e in etat.items() if _frais(e, instant)}
    if gardes == _charger(chemin):
        return
    chemin.parent.mkdir(parents=True, exist_ok=True)
    texte = json.dumps(gardes, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    common.atomic_write_text(chemin, texte, newline="\n")


def _type_couvert(source: Source, reco: dict[str, Any]) -> str | None:
    return next((t for t in reco.get("types") or [] if t in source.types), None)


def _une_source(source: Source, *, root: Path, session: requests.Session, serie: str | None, ids: Iterable[str],
                apply: bool, etat: dict[str, Any], instant: datetime,
                cherchees: set[Cherchee]) -> tuple[RapportWikidata, str]:
    """Une source sur les cartes visées ; rend son rapport et le détail de sa panne (vide s'il n'y en a pas), et
    ajoute à `cherchees` chaque carte qu'elle a réellement cherchée, avec son type (ni panne ni réponse illisible)."""
    # Importé ici : `finalisation_message` importe ce module, et la chaîne ne charge aucun module des règles
    # tant qu'elle n'a pas de passe à jouer (`test_o2_7_la_chaine_ne_charge_aucun_module_des_regles`).
    from liens_regles import plateforme
    from link_families import familles_manquantes
    from meme_oeuvre import chaine_rejetee
    pannes: list[str] = []
    chercher = source.preparer(session) if source.preparer else source.chercher  # une fois par passage
    assert chercher is not None

    def contexte(reco: dict[str, Any]) -> Any:
        """`externalIds` sans l'identifiant d'une chaîne que l'éditeur a rejetée : la purge le garde, il porte le
        rejet (`meme_oeuvre.sans_chaine_retiree`, revue, dernier tour, 14/12), mais la recherche ne s'en sert pas.
        « LIVE A » (16/12) : la clé `live` s'y ajoute quand la citation dit « live » ; elle n'est jamais écrite."""
        externes = reco.get("externalIds")
        if isinstance(externes, dict) and chaine_rejetee(externes.get("youtubeChannelId"), reco.get("linksRejected")):
            externes = {k: v for k, v in externes.items() if k != "youtubeChannelId"}
        if _dit_live(reco):
            return {**(externes if isinstance(externes, dict) else {}), "live": True}
        return externes

    def cle(reco: dict[str, Any]) -> str:
        return f"{source.nom}|{reco.get('id')}"

    def servie(reco: dict[str, Any]) -> bool:
        if pannes or _type_couvert(source, reco) is None:  # une source en panne ne cherche plus
            return False
        liens = [lien for lien in reco.get("links") or [] if isinstance(lien, dict)]
        if source.famille:  # la règle du `/bord` (F2) : un lien de la famille, ou une captation qui la remplace, ferme la visée
            if source.famille not in familles_manquantes(reco.get("types"), liens):
                return False
            if famille_rejetee(reco, source.famille):
                log.info("  %s · %s : lien rejeté par l'éditeur, non recherchée", reco.get("id"), source.nom)
                return False
        elif any(plateforme(lien.get("url")) == source.plateforme for lien in liens):
            return False
        entree = etat.get(cle(reco))
        if isinstance(entree, dict) and entree.get("empreinte") == _empreinte(reco) and _frais(entree, instant):
            log.info("  %s · %s : refusée le %s, non recherchée (précédent)", reco.get("id"), source.nom, entree["le"])
            return False
        return True

    def resoudre(reco: dict[str, Any]) -> Resolution:
        type_ = _type_couvert(source, reco) or ""
        res = chercher(session, str(reco.get("title") or ""), reco.get("creator") or None, type_, contexte(reco))
        if res.liens and source.controler and (defaut := source.controler(reco, res)):
            log.warning("  %s · %s : lien non écrit (%s)", reco.get("id"), source.nom, defaut)  # F4
            res = Resolution((), RAISON_UNREADABLE, detail=defaut)
        # `partiel` : une source d'ISBN muette, rien de sûr trouvé ; la carte n'est ni cherchée ni retenue (plan § 5)
        attente = res.raison in (RAISON_UNREADABLE, RAISON_PARTIEL)
        if res.raison != RAISON_HTTP_ERROR and not attente:
            cherchees.add((type_, str(reco.get("id"))))
        panne_fiche = getattr(res, "panne", "")  # une panne après une première fiche juste : lien gardé, source arrêtée
        if res.raison == RAISON_HTTP_ERROR or panne_fiche:
            pannes.append(res.detail if res.raison == RAISON_HTTP_ERROR and res.detail else panne_fiche or "panne")
            log.warning("  %s : panne (%s) ; la source s'arrête", source.nom, pannes[0])
        elif not res.liens and not attente:
            etat[cle(reco)] = {"empreinte": _empreinte(reco), "le": instant.isoformat(), "raison": res.raison}
        return res

    rapport = derouler(root=root, source=serie, ids=ids, servie=servie, resoudre=resoudre, apply=apply,
                       complement=source.ecrire)
    return rapport, pannes[0] if pannes else ""


def run(*, root: Path, session: requests.Session | None = None, source: str | None = None,
        ids: Iterable[str] = (), apply: bool = False, sources: Sequence[Source] | None = None,
        precedent: Path | None = None, maintenant: Callable[[], datetime] | None = None,
        precedents: bool = True) -> RapportSources:
    """Les sources l'une après l'autre sur les cartes de l'épisode ; lève `PanneDeSource` si l'une s'est arrêtée.

    `precedents=False` : ni lu ni écrit (la relance quotidienne des sorties annoncées cherche chaque jour, et son
    aperçu n'écrit rien : plan `pr-liens-livres.md` § 5)."""
    session = session or requests.Session()
    chemin = precedent or precedent_path()
    instant = (maintenant or _maintenant)()
    ids = set(ids)  # chaque source le relit
    etat = _charger(chemin) if precedents else {}
    total = RapportSources()
    pannes: list[str] = []
    for src in sources or SOURCES:
        rapport, panne = _une_source(src, root=root, session=session, serie=source, ids=ids, apply=apply,
                                     etat=etat, instant=instant, cherchees=total.cherchees)
        total.vues += rapport.vues
        total.ecrites += rapport.ecrites
        total.cas.extend(rapport.cas)
        if panne:
            pannes.append(f"{src.nom} : {panne}")
    if apply and precedents:
        _sauver(chemin, etat, instant)  # avant la levée : les refus de ce passage ne se perdent pas
    if pannes:
        queue = f" ; {total.liens_poses} lien(s) posé(s) avant"
        raise PanneDeSource(" ; ".join(pannes)[:MAX_TEXTE_PANNE - len(queue)] + queue, frozenset(total.cherchees))
    return total
