"""
reseaux_episode.py — prepare la publication d'un episode sur les reseaux.

Apres la relecture d'un episode (ses recos validees sont dans le depot), une
seule commande prepare tout ce qui part ailleurs que sur le site :

  python tools/reseaux_episode.py S6-E06 [--sortie DOSSIER]

Dans DOSSIER (par defaut Images/unebonnere.co/<date>-S6E06) :
- `episode.json` : le carrousel Instagram/Threads (une page par mention
  validée, avec l'adresse de son image, cf. carrousel_images.py), à relire
  avant `python tools/carrousel_episode.py DOSSIER` ;
- `plan.json` : les titres a ajouter aux playlists Spotify (puis Deezer, via
  playlists_deezer.py) et les oeuvres a ajouter aux listes SensCritique.

Sans Premium, la chaine ne cherche pas de lien Spotify (`RECO_SPOTIFY=0`) : la
commande liste les recos musicales et les podcasts qui n'en ont pas. Les liens
trouves dans le lecteur se posent avec

  python tools/reseaux_episode.py --lien-spotify ubm-3290=https://open.spotify.com/artist/...

avant de relancer la preparation, qui calcule les playlists d'apres ces liens.

Les ajouts se font dans le navigateur avec tools/reseaux_episode_ui.js ; le
deroule complet est dans docs/reseaux-episode.md. Une fois tout publie :

  python tools/reseaux_episode.py --enregistrer DOSSIER/plan.json
      --instagram https://www.instagram.com/unebonnere.co/p/<code>/
      --threads https://www.threads.com/@unebonnere.co/post/<code>

met a jour les etats (tools/data/playlists_*.json, senscritique.json) et ajoute l'episode a
`tools/data/reseaux_publies.json` (adresses des deux posts, nombre de titres distincts ajoutes aux
playlists, nombre d'oeuvres du plan SensCritique, date ; decision du 2026-12-01). Les deux adresses sont
facultatives ; la requete et le fragment d'un lien copie sont retires, puis l'adresse est refusee si elle n'a pas la forme exacte.
Le commentaire YouTube, lui, part tout seul depuis venus.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import carrousel_images as ci
import playlists_deezer
import playlists_musique as pm
from common import write_json_if_changed

DATA = Path(__file__).resolve().parent / "data"
SENSCRITIQUE = DATA / "senscritique.json"
PUBLIES = DATA / "reseaux_publies.json"
INSTAGRAM = re.compile(r"https://www\.instagram\.com/unebonnere\.co/p/[A-Za-z0-9_-]+/")
THREADS = re.compile(r"https://www\.threads\.com/@unebonnere\.co/post/[A-Za-z0-9_-]+")
LIBELLES = {
    "film": "Film", "serie": "Série", "livre": "Livre", "bd": "BD", "musique": "Musique",
    "album": "Album", "podcast": "Podcast", "jeu": "Jeu", "spectacle": "Spectacle", "lieu": "Lieu",
    "artiste": "Artiste", "video": "Vidéo", "chaine": "Chaîne YouTube", "application": "Application",
    "autre": "Autre",
}
CODE = re.compile(r"^S(\d+)-?E(\d+)$", re.IGNORECASE)
#: Onglet de la recherche du lecteur Spotify ou chercher chaque type.
ONGLETS_SPOTIFY = {"artiste": "artists", "album": "albums", "musique": "tracks",
                   "podcast": "podcastAndEpisodes"}
ECOUTE = re.compile(r"deezer\.com|music\.apple\.com|qobuz\.com|bandcamp\.com|music\.youtube\.com")
#: Lien de fiche que porte l'annotation de chaque oeuvre d'une liste SensCritique.
FICHE = re.compile(r"unebonnere\.co/un-bon-moment/oeuvre/([0-9a-f]{8})")


def typo(texte: str | None) -> str:
    """Apostrophes typographiques, comme sur les visuels deja publies."""
    return (texte or "").replace("'", "’").strip()


def moment(horodatage: str | None) -> str:
    """« 00:01:10 » -> « 1:10 », « 01:15:27 » -> « 1:15:27 »."""
    if not horodatage:
        return ""
    h, m, s = (int(x) for x in ([0, 0] + horodatage.split(":"))[-3:])
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def trouver_episode(code: str, episodes: list[dict[str, Any]]) -> dict[str, Any]:
    m = CODE.match(code)
    for ep in episodes:
        if ep["guid"] == code or (m and ep.get("season") == int(m[1]) and ep.get("number") == int(m[2])):
            return ep
    raise SystemExit(f"episode introuvable : {code}")


def mentions_validees(ep: dict[str, Any], mentions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    liste = [m for m in mentions
             if m["sourceRef"]["episodeGuid"] == ep["guid"] and m.get("status") == "validated"]
    return sorted(liste, key=lambda m: m["sourceRef"].get("timestamp") or "")


def createur(item: dict[str, Any], reco: dict[str, Any]) -> str:
    """Ligne sous le titre : le createur, sinon la plateforme ou regarder. Un lieu n'a pas de createur."""
    if "lieu" in item.get("types", []):
        return ""
    if item.get("creator"):
        return typo(item["creator"])
    plateforme = next((p["label"] for p in reco.get("watchProviders") or [] if p.get("ethics") != "avoid"), None)
    return f"Sur {plateforme}" if plateforme else ""


def carrousel(ep: dict[str, Any], mentions: list[dict[str, Any]], items: dict[str, dict[str, Any]],
              recos: dict[str, dict[str, Any]],
              image: Callable[[dict[str, Any], dict[str, Any]], str | None] | None = None) -> dict[str, Any]:
    """Brouillon de `episode.json` : à relire (citations à raccourcir, « qui » manquants, images).

    `image(item, reco)` donne l'adresse du visuel de chaque page (carrousel_images.source) ;
    sans elle, les pages n'ont pas de clé `image`.
    """
    pages, paires = [], []
    for m in mentions_validees(ep, mentions):
        item, reco = items[m["itemId"]], recos.get(m["id"], {})
        paires.append((item, reco))
        pages.append({
            "type": LIBELLES.get((item.get("types") or ["autre"])[0], "Autre"),
            "titre": typo(item["title"]),
            "createur": createur(item, reco),
            "citation": typo(m.get("quote")),
            "qui": m.get("recommendedBy") or "",
            "moment": moment(m["sourceRef"].get("timestamp")),
        })
    if image:
        # Une quinzaine de sources lentes (sites, yt-dlp) : en parallèle, l'ordre des pages gardé.
        with ThreadPoolExecutor(max_workers=8) as pool:
            for page, url in zip(pages, pool.map(lambda paire: image(*paire), paires), strict=True):
                page["image"] = url
    return {
        "numero": f"S{ep['season']} · E{ep['number']:02d}",
        "titre": typo(re.sub(r"\s*\(Un Bon Moment, S\d+-E\d+\)\s*$", "", ep["title"])),
        "invites": ep.get("guestsParsed") or ep.get("guests") or [],
        "lien": f"https://unebonnere.co/un-bon-moment/episode/{ep['guid']}/",
        "couverture": ci.couverture(ep),
        # Le nombre annoncé sur la couverture et dans les légendes : celui des mentions,
        # que la réunion de deux œuvres sur une page ne change pas (S6-E10, 2026-11-20).
        "nombreRecos": len(pages),
        "recos": pages,
    }


def senscritique(ep: dict[str, Any], mentions: list[dict[str, Any]], items: dict[str, dict[str, Any]],
                 etat: dict[str, Any], famille: str = "listes") -> dict[str, Any]:
    """Oeuvres de l'episode pas encore traitees, par liste.

    Deux familles de listes : `listes` recoit les oeuvres recommandees, `evoquees`
    celles que l'episode ne fait que citer (mention `citation`), sauf si l'episode
    les recommande aussi. Une oeuvre deja presente dans une liste, quelle qu'elle
    soit (une BD classee « livre » sur le site peut etre dans la liste des BD),
    n'est pas proposee de nouveau.
    """
    if famille not in etat:
        return {}
    du_jour = mentions_validees(ep, mentions)
    recommandees = {m["itemId"] for m in du_jour if m.get("kind") != "citation"}
    deja = {f for fam in ("listes", "evoquees") for liste in etat.get(fam, {}).values()
            for f in liste.get("ajoutees", [])}
    sortie = {}
    for univers, liste in etat[famille].items():
        oeuvres = []
        for m in du_jour:
            item = items[m["itemId"]]
            citee = m.get("kind") == "citation"
            if citee != (famille == "evoquees") or univers not in item.get("types", []):
                continue
            if famille == "evoquees" and item["id"] in recommandees:
                continue
            if item["id"] in liste.get("traitees", []) or item["id"] in deja \
                    or any(o["fiche"] == item["id"] for o in oeuvres):
                continue
            oeuvres.append({"fiche": item["id"], "titre": item["title"], "annee": item.get("year"),
                            "createur": item.get("creator") or ""})
        sortie[univers] = {"liste": liste["id"], "oeuvres": oeuvres}
    return sortie


def relire_liste(url: str, session: Any = None) -> list[str]:
    """Fiches du site presentes dans une liste SensCritique publique, de la premiere a la derniere.

    Chaque oeuvre ajoutee porte en annotation le lien de sa fiche : la page publique
    suffit, sans compte. C'est ce qui fait foi, pas `traitees`, qui compte aussi les
    oeuvres ecartees faute de bonne fiche.
    """
    import requests
    session = session or requests.Session()
    fiches: list[str] = []
    for page in range(1, 50):
        texte = session.get(f"{url}?page={page}", headers={"User-Agent": "Mozilla/5.0"}, timeout=30).text
        neuves = [f for f in dict.fromkeys(FICHE.findall(texte)) if f not in fiches]
        if not neuves:
            break
        fiches += neuves
    return fiches


def musique(voulu: dict[str, list[str]], etat_sp: dict[str, Any],
            cle: Callable[[str], str]) -> tuple[dict[str, Any], list[str]]:
    """Titres de l'episode a ajouter en fin de chaque playlist, sans doublon de chanson.

    `voulu` ne couvre que l'episode publie : les titres phares d'un artiste
    changent, recalculer les anciens episodes deplacerait des titres publies.
    """
    plan, alertes = {}, []
    for nom, ids in voulu.items():
        if nom not in etat_sp:
            alertes.append(f"playlist « {nom} » absente : la creer sur Spotify et Deezer, puis l'ajouter aux etats")
            continue
        publies = etat_sp[nom]["titres"]
        chansons = {cle(i) for i in publies}
        ajouts = []
        for i in ids:
            if i not in publies and cle(i) not in chansons:
                ajouts.append(i)
                chansons.add(cle(i))
        plan[nom] = {"id": etat_sp[nom]["id"], "ajouts": ajouts}
    return plan, alertes


def spotify_manquants(ep: dict[str, Any], mentions: list[dict[str, Any]], items: dict[str, dict[str, Any]],
                      recos: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Recos musicales et podcasts de l'episode sans lien Spotify, citations comprises.

    Un `artiste` n'est un musicien que si sa fiche porte aussi `musique` ou si la
    reco a deja un lien d'ecoute, comme pour marquer_artistes_musicaux.py : un
    humoriste ou un magicien n'a rien a chercher sur Spotify.
    """
    sortie = []
    for m in mentions_validees(ep, mentions):
        item = items[m["itemId"]]
        types = item.get("types", [])
        onglet = next((ONGLETS_SPOTIFY[t] for t in types if t in ONGLETS_SPOTIFY), None)
        urls = [li.get("url", "") for li in recos.get(m["id"], {}).get("links") or []]
        if not onglet or item["id"] in pm.EXCLUS or any("open.spotify.com" in u for u in urls):
            continue
        if types == ["artiste"] and not any(ECOUTE.search(u) for u in urls):
            continue
        sortie.append({"reco": m["id"], "titre": item["title"], "createur": item.get("creator") or "",
                       "onglet": onglet})
    return sortie


def lien_spotify(reco: dict[str, Any], url: str) -> bool:
    """Ajoute le lien Spotify a la reco ; False si elle en a deja un. L'URL est remise sous forme canonique."""
    genre, sid = pm.forme(url)
    if not genre:
        raise SystemExit(f"lien Spotify illisible : {url}")
    liens = reco.setdefault("links", [])
    if any("open.spotify.com" in li.get("url", "") for li in liens):
        return False
    liens.insert(0, {"ethics": "neutral", "kind": "streaming", "label": "Spotify",
                     "url": f"https://open.spotify.com/{genre}/{sid}"})
    return True


def poser_liens(paires: list[str]) -> int:
    for paire in paires:
        reco_id, _, url = paire.partition("=")
        chemin = pm.RECOS_DIR / pm.SOURCE / f"{reco_id.removeprefix('ubm-')}.json"
        if not chemin.exists():
            raise SystemExit(f"reco introuvable : {reco_id}")
        reco = json.loads(chemin.read_text(encoding="utf-8"))
        if reco.get("id") != reco_id:
            raise SystemExit(f"{chemin} porte {reco.get('id')}, pas {reco_id}")
        if lien_spotify(reco, url):
            write_json_if_changed(chemin, reco)
            print(f"{reco_id} {reco['title']} : {reco['links'][0]['url']}")
        else:
            print(f"{reco_id} {reco['title']} : a deja un lien Spotify, inchange")
    return 0


def _cle_tmdb() -> str | None:
    """Clé TMDB pour les affiches ; sans elle, les films et séries restent sans image."""
    try:
        from enrich_tmdb import cle_api  # importé ici : son absence ne doit priver que des affiches
        return cle_api()
    except (ImportError, RuntimeError) as exc:  # module absent, ou clé absente (cle_api)
        print(f"Pas de clé TMDB ({exc}) : les films et séries n'auront pas d'affiche.")
        return None


def preparer(code: str, sortie: Path | None) -> int:
    episodes = pm._lire(pm.EPISODES_DIR)
    ep = trouver_episode(code, episodes)
    mentions = pm._lire(pm.MENTIONS_DIR)
    items = {i["id"]: i for i in pm._lire(pm.ITEMS_DIR)}
    recos = {r["id"]: r for r in pm._lire(pm.RECOS_DIR)}
    sortie = sortie or Path.home() / "Pictures" / "unebonnere.co" / f"{ep['date']}-S{ep['season']}E{ep['number']:02d}"
    sortie.mkdir(parents=True, exist_ok=True)

    web, cle_tmdb = ci.WebReel(), _cle_tmdb()
    brouillon = carrousel(ep, mentions, items, recos, image=lambda item, reco: ci.source(item, reco, web, cle_tmdb))
    (sortie / "episode.json").write_text(json.dumps(brouillon, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    etat_sp = json.loads(pm.ETAT.read_text(encoding="utf-8"))["playlists"]
    embed = pm.Embed()
    du_jour = [e for e in pm.entrees() if e["guid"] == ep["guid"]]
    spotify, alertes = musique(pm.playlists(du_jour, embed), etat_sp,
                               lambda i: pm.meme_chanson(*embed.titre_artiste(i)))
    etat_sc = json.loads(SENSCRITIQUE.read_text(encoding="utf-8"))
    sc = senscritique(ep, mentions, items, etat_sc)
    sc_evoquees = senscritique(ep, mentions, items, etat_sc, famille="evoquees")
    manquants = spotify_manquants(ep, mentions, items, recos)
    if manquants:
        alertes.append(f"{len(manquants)} reco(s) sans lien Spotify : les chercher dans le lecteur, les poser avec "
                       "--lien-spotify, puis relancer (les playlists en dependent)")
    plan = {"episode": {"guid": ep["guid"], "code": f"S{ep['season']}-E{ep['number']:02d}", "titre": ep["title"]},
            "spotify": spotify, "spotifyManquants": manquants, "senscritique": sc,
            "senscritiqueEvoquees": sc_evoquees, "alertes": alertes}
    (sortie / "plan.json").write_text(json.dumps(plan, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    print(f"{plan['episode']['code']} — {ep['title']}\n{sortie}")
    print(f"Carrousel : {len(brouillon['recos'])} pages de reco (episode.json, a relire)")
    for nom, p in spotify.items():
        print(f"Spotify {nom} : {len(p['ajouts'])} titre(s) a ajouter")
    for univers, s in sc.items():
        print(f"SensCritique {univers} : {[o['titre'] for o in s['oeuvres']]}")
    for univers, s in sc_evoquees.items():
        print(f"SensCritique {univers} evoques : {[o['titre'] for o in s['oeuvres']]}")
    for r in manquants:
        de = f" ({r['createur']})" if r["createur"] else ""
        print(f"Sans lien Spotify : {r['reco']} {r['titre']}{de} -> onglet {r['onglet']}")
    for a in alertes:
        print("ALERTE :", a)
    sans_image = [r["titre"] for r in brouillon["recos"] if not r.get("image")]
    if sans_image:
        print("Sans image (à poser à la main dans episode.json si besoin) :", sans_image)
    sans_qui = [r["titre"] for r in brouillon["recos"] if not r["qui"]]
    if sans_qui:
        print("Sans « qui » (a completer dans episode.json) :", sans_qui)
    return 0


def reporter_senscritique(etat: dict[str, Any], plan: dict[str, Any],
                          relire: Callable[[str], list[str]]) -> None:
    """Note les oeuvres examinees (`traitees`), puis relit chaque liste en ligne (`ajoutees`)."""
    for cle, famille in (("senscritique", "listes"), ("senscritiqueEvoquees", "evoquees")):
        for univers, s in plan.get(cle, {}).items():
            traitees = etat[famille][univers].setdefault("traitees", [])
            traitees.extend(o["fiche"] for o in s["oeuvres"] if o["fiche"] not in traitees)
            traitees.sort()
    for famille in ("listes", "evoquees"):
        for liste in etat.get(famille, {}).values():
            if liste.get("url"):
                liste["ajoutees"] = relire(liste["url"])


class PubliesIllisible(Exception):
    """`reseaux_publies.json` existe mais ne se lit pas : on ne l'ecrase pas (F22)."""


def nettoyer_adresse(adresse: str | None) -> str | None:
    """Retire la requete (`?igsh=…`, `?xmt=…`) et le fragment que l'application ajoute en copiant un lien."""
    return adresse.split("#", 1)[0].split("?", 1)[0] if adresse else adresse


def verifier_adresses(instagram: str | None, threads: str | None) -> None:
    """`ValueError` si une adresse donnee (requete et fragment retires) n'a pas la forme exacte d'un post du compte."""
    for adresse, forme, reseau, attendue in (
            (instagram, INSTAGRAM, "Instagram", "https://www.instagram.com/unebonnere.co/p/<code>/"),
            (threads, THREADS, "Threads", "https://www.threads.com/@unebonnere.co/post/<code>")):
        if adresse is not None and not forme.fullmatch(nettoyer_adresse(adresse)):
            raise ValueError(f"adresse {reseau} refusee : {adresse[:100]!r} (forme attendue : {attendue})")


def lire_publies(chemin: Path) -> dict[str, dict[str, Any]]:
    """Les episodes publies ; `{}` sans fichier ; `PubliesIllisible` s'il est abime."""
    if not chemin.exists():
        return {}
    try:
        donnees = json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise PubliesIllisible(f"{chemin.name} illisible ({type(exc).__name__}), rien n'est reecrit") from exc
    if not (isinstance(donnees, dict) and all(isinstance(v, dict) for v in donnees.values())):
        raise PubliesIllisible(f"{chemin.name} n'a pas la forme {{guid: {{...}}}}, rien n'est reecrit")
    return donnees


def enregistrer_publies(plan: dict[str, Any], instagram: str | None, threads: str | None,
                        chemin: Path, aujourdhui: str) -> None:
    """Ajoute ou met a jour l'entree de l'episode.

    Une adresse absente garde l'ancienne ; un compteur nul ne s'ecrit que sur une entree creee (une relance
    apres l'enregistrement regenere un plan sans ajouts) ; la date n'est ecrite qu'a la creation de l'entree,
    celle d'un episode deja present sans date (publication inconnue) reste absente.
    """
    verifier_adresses(instagram, threads)
    publies = lire_publies(chemin)
    guid = plan["episode"]["guid"]
    neuve = guid not in publies
    entree = publies.setdefault(guid, {})
    # Un titre est range dans sa saison et dans « Toutes les recos musicales » : on compte les identifiants distincts.
    titres = len({i for p in plan["spotify"].values() for i in p["ajouts"]})
    oeuvres = sum(len(s["oeuvres"]) for c in ("senscritique", "senscritiqueEvoquees")
                  for s in plan.get(c, {}).values())
    for cle, valeur in (("titres", titres), ("oeuvres", oeuvres)):
        if valeur or neuve:  # un 0 sur une entree existante serait invente (F22)
            entree[cle] = valeur
    entree.update({k: v for k, v in (("instagram", nettoyer_adresse(instagram)),
                                     ("threads", nettoyer_adresse(threads))) if v})
    if neuve:
        entree["date"] = aujourdhui
    write_json_if_changed(chemin, publies)


def enregistrer(chemin: Path, instagram: str | None = None, threads: str | None = None) -> int:
    """Reporte un plan publie dans les etats ; Deezer est relu en ligne, ce qui fait foi."""
    plan = json.loads(chemin.read_text(encoding="utf-8"))
    verifier_adresses(instagram, threads)
    lire_publies(PUBLIES)  # un fichier abime arrete tout avant la premiere ecriture
    etat_sp = json.loads(pm.ETAT.read_text(encoding="utf-8"))
    for nom, p in plan["spotify"].items():
        titres = etat_sp["playlists"][nom]["titres"]
        titres.extend(i for i in p["ajouts"] if i not in titres)
    # En LF, sous Windows aussi : l'hôte refuse un retour chariot (`donnees-outils.sh remettre`, F13).
    pm.ETAT.write_text(json.dumps(etat_sp, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    etat_dz = json.loads(playlists_deezer.ETAT.read_text(encoding="utf-8"))
    deezer = playlists_deezer.Deezer()
    for p in etat_dz["playlists"].values():
        p["titres"] = deezer.pistes(p["id"])
    playlists_deezer.ETAT.write_text(json.dumps(etat_dz, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    etat_sc = json.loads(SENSCRITIQUE.read_text(encoding="utf-8"))
    reporter_senscritique(etat_sc, plan, relire_liste)
    SENSCRITIQUE.write_text(json.dumps(etat_sc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    for nom, p in etat_sp["playlists"].items():
        dz = len(etat_dz["playlists"].get(nom, {}).get("titres", []))
        print(f"{nom} : Spotify {len(p['titres'])}, Deezer {dz}")
    enregistrer_publies(plan, instagram, threads, PUBLIES, date.today().isoformat())
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("episode", nargs="?", help="S6-E06 ou guid")
    parser.add_argument("--sortie", type=Path)
    parser.add_argument("--enregistrer", type=Path, metavar="PLAN", help="reporter un plan publie dans les etats")
    parser.add_argument("--lien-spotify", nargs="+", metavar="RECO=URL", help="poser des liens Spotify trouves a la main")
    parser.add_argument("--instagram", metavar="URL", help="avec --enregistrer : l'adresse du post Instagram")
    parser.add_argument("--threads", metavar="URL", help="avec --enregistrer : l'adresse du post Threads")
    args = parser.parse_args()
    if (args.instagram or args.threads) and not args.enregistrer:
        parser.error("--instagram et --threads vont avec --enregistrer")
    if args.enregistrer:
        try:
            verifier_adresses(args.instagram, args.threads)
        except ValueError as exc:
            parser.error(str(exc))
        try:
            return enregistrer(args.enregistrer, args.instagram, args.threads)
        except PubliesIllisible as exc:
            print(f"ERREUR : {exc}", file=sys.stderr)
            return 1
    if args.lien_spotify:
        return poser_liens(args.lien_spotify)
    if not args.episode:
        parser.error("episode manquant")
    return preparer(args.episode, args.sortie)


if __name__ == "__main__":
    raise SystemExit(main())
