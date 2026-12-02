"""bord_resume.py — le résumé que la chaîne envoie au site pour son tableau de bord.

Décision du 2026-12-01 (tableau de bord sur le site) : le site ne peut pas joindre la machine de la chaîne,
c'est donc elle qui lui envoie, à la fin de chaque passage, ce qu'elle seule connaît. Ce module ASSEMBLE ce
résumé et ne fait rien d'autre : aucun appel réseau, aucune écriture. `construire` lit des fichiers d'état
et des caches locaux, avec les lectures de l'ancien `/bord` (`bord_chaine`, `bord_contenu`, `bord_systeme`,
`bord_github.lire`, `bord_reseaux`, `bord_afaire`) ; l'envoi et le rafraîchissement de GitHub sont ailleurs.

LE CONTRAT
----------
Le résumé est validé par `src/lib/bord/resume-recu.mjs`, champ par champ (liste blanche). Le fichier témoin
`tests/fixtures/bord/resume-exemple.json` est produit à l'identique par ce module (`tests/test_bord_resume.py`)
et accepté par ce validateur (`tests/bord/test_resume_recu.test.ts`) : un changement d'un seul côté casse un test.

CE QUI VAUT `null`
------------------
`null` dit « inconnu » : un bloc dont la source ne se lit pas est `null`, jamais une liste vide ni un zéro
(F22). Une panne d'une lecture est journalisée par son type seul, et ne fait pas tomber les autres blocs.

CE QUI N'Y EST JAMAIS
---------------------
Pas d'infrastructure : ni chemin, ni adresse, ni nom de machine, ni image Docker (le champ `image` de
`bord_systeme` n'est pas repris). Une étape en échec se dit par son nom, jamais par son message. Un texte écrit
par la chaîne qui ressemblerait quand même à de l'infrastructure (`_INFRA`, les formes que le site refuse) est
remplacé par un texte neutre : le site répondrait 400 et le tableau de bord se figerait. Pas de ligne
« signalements » dans `afaire` : le site lit lui-même les siens. Un lien n'est repris que s'il est `https://`.

CE QUI RESTE À D'AUTRES
-----------------------
`envoi` (l'issue du dernier envoi) et `actions` (ce que la chaîne a fait des clics reçus) viennent de l'envoi :
`construire` les prend en argument, tels que le contrat les veut, et vaut `null` sans eux.

LES LIENS DES PLAYLISTS
-----------------------
Décision du 2026-12-02 : `reseaux.playlists` porte les liens Spotify, Deezer et SensCritique (`_playlists`),
lus dans `tools/data/` à chaque appel ; un lien absent ou hors de sa plateforme vaut `null`. Une table
illisible rend `playlists` entier `null` (le site dit « inconnu » : jamais un lien `null` qui se prendrait pour
« pas de playlist »). Les playlists se lisent à part du bloc `reseaux` (`construire`) : une table illisible
n'emporte pas les épisodes, et `reseaux.json` illisible n'a pas besoin d'elles (le bloc entier vaut alors `null`).

LE BOUTON D'UN LIEN MORT
------------------------
Dans `liensMorts`, `retirable` et `raison` viennent de `bord_contenu.jugement_du_lien`, la fonction que
l'application des clics appelle aussi (décision du 2026-12-01) : seul un lien des `links` d'une reco se retire ;
`raison` vaut `a-la-main` (`customLinks`) ou `tmdb` (`watchProviders`), et `null` quand les recos ne disent rien.
"""
from __future__ import annotations

import json
import re
from collections.abc import Mapping
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import bord_afaire
import bord_chaine
import bord_contenu
import bord_github
import bord_reseaux
import bord_systeme
import commentaire_youtube
import common
import date_sortie
import review_render
import review_render_page
import sorties_annoncees
import sorties_plan
from common import log
from sorties_tmdb import APRES_JOURS, AVANT_JOURS

VERSION = 1
#: Bornes du contrat (`resume-recu.mjs`) : au-delà, le site refuse le résumé en entier.
_PASSAGES, _ETAPES_EN_ECHEC, _AFAIRE, _LIENS, _RECOS, _SORTIES, _COMMENTAIRE = 5, 20, 30, 20, 5, 10, 4000
_GRAPHIES, _FENETRES_COUTS = 5, 5
#: Les données des playlists ; les tests le déplacent. Lu à chaque appel, jamais copié à l'import.
_DATA = Path(__file__).resolve().parent / "data"
# Les préfixes que le site accepte pour les liens de playlists (`OngletEpisode`) : un autre lien serait filtré.
_SPOTIFY, _DEEZER = "https://open.spotify.com/playlist/", "https://www.deezer.com/playlist/"
_SENSCRITIQUE = "https://www.senscritique.com/liste/"

# Les formes d'infrastructure que le site refuse dans un texte écrit par la chaîne (`INFRA` du validateur).
_INFRA = [re.compile(motif, re.ASCII | re.IGNORECASE) for motif in (
    r"""(^|[\s"'(=])/(home|mnt|srv|var|etc|root|opt|usr|tmp|run|proc|Users|Volumes)/""",
    r"""(^|[\s"'(=])/[A-Za-z]/\S""",
    r"""(^|[\s"'(=])~/""",
    r"""\b[A-Za-z]:[\\/]""",
    r"""\\\\[\w.-]+\\""",
    r"""\b(?:\d{1,3}\.){3}\d{1,3}\b""",
    r"""(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])""",
    r"""(?<![\w:])(?:[0-9a-f]{1,4}:){1,7}:[0-9a-f]{1,4}""",
    r"""(^|[^\w:])::(?:[0-9a-f]{1,4}:?){1,7}""",
    r"""\b[\w-]+\.(?:local|lan|home|internal|localdomain)\b""",
    r"""\b[a-z][a-z0-9_.-]*:\d{4}-\d{2}-\d{2}[\w.-]*""",
    r"""reco-atelier:""",
)]
_DEVISE, _MONTANT = re.compile(r"[A-Z]{3}"), re.compile(r"\d{1,9}(\.\d{1,6})?")
_JOUR = re.compile(r"\d{4}-\d{2}-\d{2}")


# --- Les petites briques ------------------------------------------------------------------------
def _propre(texte: Any, maxi: int, repli: str | None = None) -> str | None:
    """Un texte non vide coupé à `maxi` signes ; `repli` s'il manque ou ressemble à de l'infrastructure."""
    if not isinstance(texte, str) or not texte:
        return repli
    texte = texte[:maxi]
    return repli if any(motif.search(texte) for motif in _INFRA) else texte


def _titre(valeur: Any, maxi: int = 200) -> str | None:
    """Un titre du corpus : coupé, jamais filtré (comme le validateur : c'est une donnée)."""
    return valeur[:maxi] if isinstance(valeur, str) and valeur else None


def _instant(valeur: Any) -> str | None:
    """Un instant ISO 8601 avec fuseau, à la seconde ; un jour seul vaut minuit UTC (le même jour à Paris).

    `None` pour tout le reste, y compris un instant sans fuseau : le site le refuserait.
    """
    if not isinstance(valeur, str):
        return None
    try:
        quand = (datetime.fromisoformat(valeur).replace(tzinfo=UTC) if _JOUR.fullmatch(valeur)
                 else datetime.fromisoformat(valeur))
    except ValueError:
        return None
    return quand.isoformat(timespec="seconds") if quand.tzinfo else None


def _https(adresse: Any) -> str | None:
    """Une adresse `https:` sans identifiant, sans espace, de 500 signes au plus (F21), sinon `None`."""
    if not isinstance(adresse, str) or len(adresse) > 500 or re.search(r"\s", adresse):
        return None
    try:
        morceaux = urlsplit(adresse)
    except ValueError:
        return None
    ok = morceaux.scheme == "https" and morceaux.hostname and not (morceaux.username or morceaux.password)
    return adresse if ok else None


def _entier(valeur: Any) -> bool:
    return isinstance(valeur, int) and not isinstance(valeur, bool)


def _nom_etape(valeur: Any) -> str:
    """Le nom d'une étape : `^[a-z0-9-]+$`, 40 signes au plus ; `inconnu` si rien n'en reste."""
    nom = re.sub(r"[^a-z0-9-]+", "-", str(valeur).lower()).strip("-")[:40].strip("-")
    return nom or "inconnu"


def _bloc(nom: str, lecture: Any) -> Any:
    """Un bloc seul : une lecture en panne le rend `None` (inconnu) sans toucher aux autres."""
    try:
        return lecture()
    except Exception as exc:  # noqa: BLE001 — un bloc ne fait jamais tomber le résumé
        log.warning("résumé : %s non lu (%s)", nom, type(exc).__name__)
        return None


# --- Passages et épisode ------------------------------------------------------------------------
def _passage(brut: Any) -> dict[str, Any] | None:
    if not isinstance(brut, dict):
        return None
    debut, fin = _instant(brut.get("debut")), _instant(brut.get("fin"))
    if debut is None or fin is None:
        return None

    def noms(cle: str) -> list[str]:
        # 40 noms au plus : la borne du contrat du site, qui n'a pas de champ pour un total (la chaîne n'a qu'une
        # vingtaine d'étapes, la coupe ne se produit pas).
        valeurs = brut.get(cle)
        return [_nom_etape(n) for n in valeurs[:40]] if isinstance(valeurs, list) else []
    return {"debut": debut, "fin": fin, "lancees": noms("lancees"), "echecs": noms("echecs")}


def _passages(chaine: dict[str, Any]) -> dict[str, Any] | None:
    """Les 5 derniers passages, et le dernier sans échec (cherché dans tout le journal), même sans rien lancé."""
    brut = chaine.get("passages")
    if brut is None:
        return None
    liste = [p for p in map(_passage, brut) if p]
    sans_erreur = next(({"debut": p["debut"], "fin": p["fin"]} for p in liste if not p["echecs"]), None)
    return {"liste": liste[:_PASSAGES], "dernierSansErreur": sans_erreur,
            "enCours": _instant(chaine.get("en_cours"))}


def _episode(chaine: dict[str, Any]) -> dict[str, Any] | None:
    """L'épisode en cours et ses étapes ; `etatLu` dit si le fichier d'état de la chaîne a pu être lu."""
    episode = chaine.get("episode")
    if not isinstance(episode, dict):
        return None
    en_echec = chaine["etapes_en_echec"]
    return {"guid": episode["guid"][:120], "titre": _titre(episode.get("titre")),
            "date": _instant(episode.get("date")), "etatLu": bool(chaine["etat_lu"]),
            "fichesIllisibles": chaine["fiches_illisibles"],
            "attenteBandeaux": (None if chaine.get("attente_bandeaux") is None
                                else _propre(chaine["attente_bandeaux"], 300, "cause non affichable")),
            "etapes": [{"cle": e["cle"], "libelle": e["libelle"], "etat": e["etat"],
                        "heure": _instant(e["heure"])} for e in chaine["etapes"]],
            "enEchec": {"liste": [_nom_etape(n) for n in en_echec[:_ETAPES_EN_ECHEC]],
                        "total": len(en_echec)}}


# --- Réseaux et « À faire » ---------------------------------------------------------------------
def _commentaire(source_id: str, guid: str) -> str | None:
    """Le commentaire YouTube à poster, tel que `commentaire_youtube --apercu` le donne ; `None` s'il est illisible."""
    texte = _bloc("commentaire", lambda: commentaire_youtube.texte(
        commentaire_youtube.recos_publiees(source_id, guid)))
    return texte[:_COMMENTAIRE] if texte else None


def _table(fichier: str, cle: str) -> dict[str, Any] | None:
    """La table `cle` d'un fichier de `tools/data/` ; `None` s'il est illisible, avec sa raison dans le journal."""
    try:
        table = json.loads((_DATA / fichier).read_text(encoding="utf-8"))[cle]
        if isinstance(table, dict):
            return table
        raise TypeError
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log.warning("résumé : %s illisible (%s)", fichier, type(exc).__name__)
        return None


def _lien_playlist(table: dict[str, Any] | None, nom: str, cle: str, prefixe: str, *, fabriquer: bool) -> str | None:
    """Le lien de l'entrée `nom` d'une table : son identifiant derrière `prefixe`, ou son adresse déjà entière.

    `None` si l'entrée manque, ou si l'adresse n'est pas `https:` sous `prefixe` (le site la refuserait ou la filtrerait).
    """
    entree = (table or {}).get(nom)
    valeur = entree.get(cle) if isinstance(entree, dict) else None
    if fabriquer:
        valeur = f"{prefixe}{valeur}" if isinstance(valeur, (str, int)) else None
    adresse = _https(valeur)
    return adresse if adresse and adresse.startswith(prefixe) else None


def _playlists(titre: str | None) -> dict[str, Any] | None:
    """Les liens de playlists de la saison du titre (`S6-E12 …` : « Saison 6 ») et les listes SensCritique.

    Décision du 2026-12-02 (« les liens des playlists ne sont pas là ») : un lien absent vaut `None`, jamais un
    lien inventé. Sans code de saison dans le titre, seuls les liens qui n'en dépendent pas (« Toutes les recos
    musicales », SensCritique) sont remplis. Une table illisible rend le tout `None` (inconnu) : des liens `None`
    se liraient comme « pas de playlist ».
    """
    code = re.search(r"\bS(\d+)\b", titre or "")
    saison = f"Saison {int(code.group(1))}" if code else None
    spotify, deezer = _table("playlists_spotify.json", "playlists"), _table("playlists_deezer.json", "playlists")
    listes = _table("senscritique.json", "listes")
    if spotify is None or deezer is None or listes is None:
        return None
    return {
        "saison": saison,
        "spotify": _lien_playlist(spotify, saison or "", "id", _SPOTIFY, fabriquer=True),
        "deezer": _lien_playlist(deezer, saison or "", "id", _DEEZER, fabriquer=True),
        "deezerTout": _lien_playlist(deezer, "Toutes les recos musicales", "id", _DEEZER, fabriquer=True),
        "senscritique": {type_: _lien_playlist(listes, type_, "url", _SENSCRITIQUE, fabriquer=False)
                         for type_ in ("film", "serie", "livre", "bd")}}


def _reseaux(source_id: str, recents: list[dict[str, Any]] | None,
             publies: dict[str, Any] | None, coches: dict[str, Any] | None) -> dict[str, Any] | None:
    """Les 3 derniers épisodes publiés et l'état de leurs six réseaux ; le commentaire n'est lu que s'il reste à poster."""
    if recents is None or publies is None or coches is None:
        return None
    episodes = []
    for r in recents:
        etats = bord_reseaux.posts(r["guid"], publies, coches)
        episodes.append({
            "guid": r["guid"][:120], "titre": _titre((r.get("episode") or {}).get("title")),
            "commentaire": (_commentaire(source_id, r["guid"]) if etats["youtube"]["etat"] == "a-faire"
                            else None),
            **{reseau: {"etat": p["etat"], "lien": _https(p["lien"]), "date": _instant(p["date"])}
               for reseau, p in etats.items()}})
    return {"episodes": episodes}


def _afaire(lignes: list[dict[str, Any]] | None) -> dict[str, Any] | None:
    """Les lignes de `bord_afaire`, sans celle des signalements (le site lit les siens), coupées à 30 avec leur total."""
    if lignes is None:
        return None
    lignes = [i for i in lignes if i["bloc"] != "signalements"]
    return {"liste": [{
        "bloc": i["bloc"], "texte": _propre(str(i["texte"]), 300, "ligne non affichable"),
        "guid": i["guid"][:120] if i.get("guid") else None, "inconnu": bool(i["inconnu"]),
        "note": isinstance(i["texte"], bord_afaire.Note), "href": _https(i.get("href"))}
        for i in lignes[:_AFAIRE]], "total": len(lignes)}


# --- Liens morts, sorties, graphies -------------------------------------------------------------
def _titres_des_recos(table: Mapping[str, Path], ids: set[str]) -> dict[str, str]:
    """Le titre de chaque reco voulue (`table` : id → fichier) ; une reco illisible n'a pas de titre."""
    titres: dict[str, str] = {}
    for id_ in ids:
        fichier = table.get(id_)
        if fichier is None:
            continue
        try:
            titre = common.read_json(fichier).get("title")
        except (OSError, ValueError, AttributeError):
            continue
        if isinstance(titre, str) and titre:
            titres[id_] = titre
    return titres


def _liens_morts(source_id: str, contenu: dict[str, Any]) -> dict[str, Any] | None:
    liens = contenu.get("liens")
    if not isinstance(liens, dict):
        return None
    liste = liens["liste"][:_LIENS]
    recos = {m["url"]: [r for r in m["recos"] if isinstance(r, str) and r] for m in liste}
    # Le nom d'un fichier n'est pas l'id d'une reco : une table id → fichier, lue une fois pour tous les liens.
    table = bord_contenu.recos_par_id(common.recos_dir_for(source_id))
    titres = _titres_des_recos(table, {r[:120] for ids in recos.values() for r in ids[:_RECOS]})

    def ligne(m: dict[str, Any]) -> dict[str, Any]:
        retirable, raison = bord_contenu.jugement_du_lien(table, m["url"], recos[m["url"]])
        return {"url": m["url"][:500], "reponse": _propre(m["reponse"], 60, "inconnue"),
                "retirable": retirable, "raison": raison,
                "recos": {"liste": [{"id": r[:120], "titre": _titre(titres.get(r[:120]))}
                                    for r in recos[m["url"]][:_RECOS]],
                          "total": len(recos[m["url"]])}}
    return {
        "date": liens["date"], "age": max(0, min(liens["age"], 10_000)), "ancien": bool(liens["ancien"]),
        "morts": liens["morts"], "nouveaux": liens["nouveaux"], "inconnus": liens["inconnus"],
        "vivants": liens["vivants"], "liste": [ligne(m) for m in liste if m["url"]]}


def _sorties(source_id: str, maintenant: datetime) -> dict[str, Any] | None:
    """Les sorties de `sorties.json` (écrit par `sorties_tmdb`), de J-7 à J+60, avec leur échéance.

    Un fichier absent ou abîmé est « inconnu » ; une entrée mal formée est comptée dans `illisibles`.
    """
    try:
        brut = json.loads((bord_reseaux.dossier() / "sorties.json").read_text(encoding="utf-8"))
        entrees, illisibles = brut["liste"], brut["illisibles"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if not (isinstance(entrees, list) and _entier(illisibles)):
        return None
    try:
        relancees: set[str] | None = set(sorties_plan.lire_etat(sorties_annoncees.etat_path())["relancees"])
    except sorties_plan.EtatIllisible:
        relancees = None
    aujourdhui, trouvees = date_sortie.jour_a_paris(maintenant), []
    for e in entrees:
        try:
            jours = (date.fromisoformat(e["date"]) - aujourdhui).days
            identifiant, titre = str(e["id"])[:120], str(e["titre"])[:200]
        except (KeyError, TypeError, ValueError):
            illisibles += 1
            continue
        if -AVANT_JOURS <= jours <= APRES_JOURS:
            trouvees.append({"id": identifiant, "titre": titre, "date": e["date"], "jours": jours,
                             "relancee": None if relancees is None
                             else f"{source_id}/{identifiant}" in relancees})
    # Celles d'aujourd'hui et à venir d'abord, la plus proche en tête, puis les passées, la plus récente en tête (F23).
    trouvees.sort(key=lambda s: (0, s["jours"], s["id"]) if s["jours"] >= 0 else (1, -s["jours"], s["id"]))
    return {"liste": trouvees[:_SORTIES], "total": len(trouvees),
            "interroges": brut.get("interroges") if _entier(brut.get("interroges")) else None,
            "echecs": brut.get("echecs") if _entier(brut.get("echecs")) else None,
            "illisibles": illisibles}


def _graphies(contenu: dict[str, Any]) -> dict[str, Any] | None:
    graphies = contenu.get("graphies")
    if not isinstance(graphies, dict):
        return None
    return {"total": graphies["total"], "ecartees": graphies["ecartees"],
            "plusVues": [{"fausse": g["fausse"][:200], "juste": g["juste"][:200], "vu": g["vu"]}
                         for g in graphies["plus_vues"][:_GRAPHIES] if g["fausse"] and g["juste"]]}


# --- Le système ---------------------------------------------------------------------------------
def _course(brut: Any) -> dict[str, Any] | None:
    if not isinstance(brut, dict) or _instant(brut.get("date")) is None:
        return None
    return {"conclusion": _propre(brut.get("conclusion"), 40, "inconnue"), "date": _instant(brut["date"]),
            "adresse": _https(brut.get("adresse"))}


def _fenetre(brut: Any) -> dict[str, Any] | None:
    """Une semaine de coûts ; `connu` vaut `None` quand aucun appel n'a de coût connu."""
    if not isinstance(brut, dict):
        return None
    cout = brut["cout"]
    connu = cout["known"]
    liste = None if connu is None else [{"devise": d, "montant": m} for d, m in sorted(connu.items())]
    if liste is not None and not (len(liste) <= _FENETRES_COUTS and all(
            _DEVISE.fullmatch(c["devise"]) and _MONTANT.fullmatch(c["montant"]) for c in liste)):
        return None  # une devise ou un montant de forme inattendue : inconnu, jamais arrondi
    return {"appels": brut["appels"], "connu": liste, "inconnus": cout["unknownCostCalls"]}


def _systeme(github: dict[str, Any], systeme: dict[str, Any]) -> dict[str, Any]:
    donnees = github.get("donnees") if isinstance(github.get("donnees"), dict) else {}
    etat = github.get("etat")
    modeles, extraction = systeme["modeles"], systeme["modeles"]["extraction"]
    return {
        "github": {"etat": etat if etat in bord_github.LIBELLES else "inconnu",
                   "lu": _instant(github.get("lu")), "ci": _course(donnees.get("ci")),
                   "deploiement": _course(donnees.get("deploiement"))},
        "couts": {"semaine": _bloc("coûts", lambda: _fenetre(systeme["couts"]["semaine"])),
                  "precedente": _bloc("coûts", lambda: _fenetre(systeme["couts"]["precedente"]))},
        "modeles": {"extraction": {"nom": _propre(extraction["nom"], 100), "source": extraction["source"],
                                   "date": _instant(extraction["date"])},
                    "secours": {"nom": _propre(modeles["secours"]["nom"], 100)}}}


# --- L'assemblage -------------------------------------------------------------------------------
def construire(source_id: str = "un-bon-moment", *, maintenant: datetime | None = None,
               envoi: dict[str, Any] | None = None, actions: dict[str, Any] | None = None) -> dict[str, Any]:
    """Le résumé complet, prêt à être envoyé (JSON). Ne lève pas : un bloc illisible vaut `None`.

    `envoi` et `actions` sont ceux de l'envoi (voir « Ce qui reste à d'autres »). GitHub se lit dans son
    cache (`relancer=False`) : le rafraîchir, avec son heure de lecture, est le travail de l'envoi.
    """
    maintenant = maintenant or datetime.now(UTC)
    github = bord_github.lire(maintenant=maintenant, relancer=False)
    contenu = bord_contenu.lire(source_id, maintenant=maintenant)
    coches, posts = bord_reseaux.charger()
    chaine = _bloc("chaîne", lambda: bord_chaine.etat_chaine(
        source_id, nb_passages=200, fusionnees=bord_afaire.branches_fusionnees(github, meme_en_panne=True)))
    # Les épisodes et leurs recos : si cette lecture échoue, ni « À faire » ni les réseaux ne se disent.
    monde = _bloc("épisodes", lambda: _monde(source_id))
    recents = None if monde is None or monde["publies"] is None else monde["publies"][:bord_reseaux.N_RECENTS]
    lignes = None if monde is None else _bloc("à faire", lambda: bord_afaire.a_faire_depuis(
        episodes=monde["episodes"], groups=monde["groups"], recents=recents,
        coches=bord_reseaux.cases_faites(recents, posts, coches), audience=None, github=github,
        contenu=contenu, publies=monde["publies"], non_verifies=monde["non_verifies"]))
    systeme = _bloc("système", lambda: _systeme(github, bord_systeme.lire(source_id, maintenant=maintenant)))
    reseaux = _bloc("réseaux", lambda: _reseaux(source_id, recents, posts, coches))
    if reseaux is not None:  # lus à part : une table de playlists illisible vaut `playlists: null`, les épisodes restent
        reseaux["playlists"] = _bloc("playlists", lambda: _playlists(
            reseaux["episodes"][0]["titre"] if reseaux["episodes"] else None))
    return {
        "version": VERSION, "genere": _instant(maintenant.isoformat()),
        "passages": None if chaine is None else _bloc("passages", lambda: _passages(chaine)),
        "episode": None if chaine is None else _bloc("épisode", lambda: _episode(chaine)),
        "reseaux": reseaux,
        "afaire": _bloc("à faire", lambda: _afaire(lignes)),
        "liensMorts": _bloc("liens morts", lambda: _liens_morts(source_id, contenu)),
        "sorties": _bloc("sorties", lambda: _sorties(source_id, maintenant)),
        "systeme": systeme,
        "graphies": _bloc("graphies", lambda: _graphies(contenu)),
        "envoi": envoi, "actions": actions}


def _monde(source_id: str) -> dict[str, Any]:
    """Les épisodes, les recos par épisode et les publiés : ce que la page « À faire » et les réseaux lisent."""
    _, episodes, groups = review_render._load_groups(source_id)
    etat = review_render_page._pipeline_state(source_id)
    # La publication regarde 10 épisodes, les cases les 3 derniers.
    publies = bord_reseaux.episodes_recents(source_id, etat, episodes, bord_reseaux.N_PUBLICATION)
    return {"episodes": episodes, "groups": groups, "publies": publies,
            "non_verifies": bord_reseaux.non_verifies(etat, episodes)}
