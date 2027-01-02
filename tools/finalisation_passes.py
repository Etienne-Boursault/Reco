"""
finalisation_passes.py — les passes d'enrichissement que la chaîne déroule
après la relecture, et RIEN d'autre : chacune n'est qu'un adaptateur vers un
outil existant, limité aux recos de l'épisode par son option `--ids`.

Sorti de `traiter_nouveaux_episodes.py` le 2026-09-26 (règle des 500 lignes) :
la troisième passe faisait déborder le fichier. Les regrouper ici a un second
mérite — l'ORDRE dans lequel elles tournent devient lisible d'un coup d'œil, or
il n'est pas indifférent (cf. `fiches_video`).

Aucune de ces passes n'invente une URL : chaque outil exige qu'une API
corrobore ce qu'il écrit. Les recos qu'aucun outil ne sait servir restent dans
la liste du reste à faire, envoyée à l'éditeur.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import common


def liens_musicaux(source_id: str, ids: set[str]) -> Any:
    """Liens d'écoute (Deezer, Apple, Spotify, Qobuz) des recos de l'épisode.

    Aucune invention : l'outil n'écrit une URL que si la plateforme corrobore le
    titre ET l'artiste (cf. enrich_music_links). Les types `artiste` sont
    ouverts, mais leurs homonymes finissent en « ambiguous » — donc dans la
    liste du reste à faire, pas dans le corpus.
    """
    import requests

    from music_links_pipeline import run as run_links
    return run_links(root=common.RECOS_DIR, session=requests.Session(),
                     source=source_id, ids=ids, apply=True, allow_artists=True)


def liens_wikidata(source_id: str, ids: set[str]) -> Any:
    """Site officiel, Instagram, AlloCiné, IMDb et Wikipédia des recos `artiste`.

    Passe APRÈS `liens_musicaux`, et ce n'est pas indifférent : sa corroboration
    la plus forte est l'identifiant Deezer ou Spotify que la reco porte DÉJÀ —
    or c'est la passe musicale qui vient de le poser. Mesuré sur S6-E01 : Yoa
    gagne trois liens par ce chemin, là où son titre d'article l'aurait manquée
    (`fr.wikipedia.org/wiki/Yoa` est un village du Cameroun).

    Volontairement limitée aux `artiste` : la passe s'abstient sur `lieu` et
    `autre` faute d'entités (mesuré — ni l'exposition « Plumes du paradis », ni
    Linkee, ni Sourire à la vie n'ont de fiche). Ces recos restent donc dans la
    liste du reste à faire, ce qui est honnête.
    """
    import requests

    from wikidata_links import run as run_wikidata
    return run_wikidata(root=common.RECOS_DIR, session=requests.Session(),
                        source=source_id, types=("artiste",), ids=ids, apply=True)


def liens_boutique(source_id: str, ids: set[str]) -> Any:
    """Pages Steam des jeux de l'épisode.

    Les livres n'y sont plus (PR 4 des liens, T3b, 14/12/2026) : la source « Livres »
    de `sources_liens` les cherche seule, une seule fois (`liens_livres` dans les
    sorties annoncées).

    `permettre_sans_studio` reste à False : 18 des 34 jeux du corpus ne nomment
    pas leur studio, et sans lui il n'y a rien contre quoi corroborer le titre.
    Ces jeux sont signalés dans le reste à faire plutôt que devinés.
    """
    import requests

    from boutique_links import run as run_boutique
    return run_boutique(root=common.RECOS_DIR, session=requests.Session(),
                        source=source_id, ids=ids, apply=True)


def fiches_tmdb(source_id: str, ids: set[str]) -> Any:
    """« Où regarder » et identifiants TMDB des recos film/série de l'épisode.

    L'outil musical ne connaît que les plateformes d'écoute : les films et
    séries restaient dans la liste du reste à faire alors que TMDB sait les
    servir (mesuré sur S6-E02 : 2 films et 2 séries sur 12 restes). Ce qu'elle
    écrit, ce sont les `watchProviders` et les identifiants TMDB, jamais une URL
    devinée.
    """
    from enrich_tmdb import cle_api
    from enrich_tmdb import run as run_tmdb
    return run_tmdb(source=source_id, api_key=cle_api(), ids=ids, apply=True)


def fiches_video(source_id: str, ids: set[str]) -> Any:
    """Fiches de référence IMDb et TMDB des recos film/série de l'épisode.

    Passe APRÈS `fiches_tmdb`, qui vient de poser `externalIds.tmdb` : cet
    outil traite alors la population « id-existant », un seul appel par reco et
    aucune recherche par titre. C'est pourquoi `allow_search` reste à False —
    la recherche par titre est le seul endroit où cet outil peut se tromper, et
    la chaîne n'en a pas besoin. Les recos que TMDB n'a pas identifiées restent
    dans la liste du reste à faire.

    JustWatch est prévu par l'outil mais sa source est tarie depuis le
    2026-07-31 (TMDB ne rend plus d'URL justwatch.com) : en pratique, deux
    fiches par reco, IMDb et TMDB.
    """
    import requests

    from enrich_creators import load_episode_years
    from enrich_tmdb import cle_api
    from video_links_pipeline import run as run_video
    return run_video(
        root=common.RECOS_DIR, session=requests.Session(), api_key=cle_api(),
        source=source_id, ids=ids, apply=True,
        episode_years=load_episode_years(common.EPISODES_DIR, source_id))


@dataclass(frozen=True)
class Alignement:
    """Rapport de `meme_oeuvre` : les recos servies, au format des passes."""

    servies: frozenset[str]


def meme_oeuvre(source_id: str, ids: set[str]) -> Alignement:
    """Liens déjà relus d'une même œuvre, recopiés sur les recos de l'épisode.

    Tourne EN PREMIER : ce qui est déjà dans le corpus a été vérifié par un
    humain, et c'est gratuit. Sur S6-E04, Fleabag était recommandée pour la
    quatrième fois ; ses trois recos précédentes portaient Apple TV, Prime Video
    et AlloCiné, et la chaîne a tout recherché de zéro sans les retrouver. Les
    passes suivantes ne cherchent ensuite que les plateformes encore absentes.

    La planification et ses garde-fous (titre trop court, types ou créateurs
    incompatibles, identifiants contradictoires) sont ceux
    d'`align_same_work_links`. Une seule différence, voulue : SEULES les recos
    de l'épisode sont réécrites. Les autres épisodes, déjà publiés, ne changent
    pas en douce au détour d'une finalisation.
    """
    from align_same_work_links import planifier, transform_factory

    cibles, rapport = planifier(source_id)
    cibles = {rid: liens for rid, liens in cibles.items() if rid in ids}
    transform = transform_factory(cibles, rapport)
    servies: set[str] = set()
    for path in common.recos_dir_for(source_id).glob("*.json"):
        doc = common.read_json(path)
        voulus = {link["url"] for link in cibles.get(doc.get("id") or "", ())}
        actuels = {link.get("url") for link in doc.get("links") or []
                   if isinstance(link, dict)}
        # Rien de NOUVEAU (seulement un autre ordre) : on ne touche à rien,
        # et la reco ne compte pas comme servie.
        if not voulus - actuels:
            continue
        if transform(doc):
            common.write_json_if_changed(path, doc)
            servies.add(doc["id"])
    return Alignement(frozenset(servies))


def liens_plateformes(source_id: str, ids: set[str]) -> Any:
    """Liens directs Netflix, Prime Video, Disney+, Apple TV, ARTE.tv (+ AlloCiné).

    Passe APRÈS `fiches_tmdb` et `fiches_video` : elle lit l'identifiant TMDB et
    les fournisseurs français que la première vient de poser, et range ses liens
    en tête, devant les fiches de la seconde. Sur S6-E04, ces liens directs
    étaient tous posés à la main (Acharnés, Fleabag, Samuel, Les Groos).
    """
    import requests

    from streaming_links import run as run_plateformes
    return run_plateformes(root=common.RECOS_DIR, session=requests.Session(),
                           source=source_id, ids=ids, apply=True)


def liens_jeux(source_id: str, ids: set[str]) -> Any:
    """Site officiel et Steam des jeux SANS studio, là où `liens_boutique` s'abstient.

    Ancrés sur une entité Wikidata unique, de nature « jeu vidéo », au libellé
    exact et dotée d'un article Wikipédia (cf. `jeux_wikidata`). Les jeux qui
    nomment leur studio restent à `liens_boutique`.
    """
    import requests

    from jeux_wikidata import run as run_jeux
    return run_jeux(root=common.RECOS_DIR, session=requests.Session(),
                    source=source_id, ids=ids, apply=True)


def liens_youtube_music(source_id: str, ids: set[str]) -> Any:
    """YT Music des morceaux et artistes, et l'Instagram de l'artiste.

    Passe APRÈS `liens_wikidata` : un Instagram que Wikidata a déjà donné n'est
    pas reposé (un hôte présent ne l'est jamais). Elle sert l'artiste que
    Wikidata ne connaît pas — Carla de Coignac, « no-entity » sur S6-E04.
    """
    import requests

    from youtube_music_links import run as run_youtube_music
    return run_youtube_music(root=common.RECOS_DIR, session=requests.Session(),
                             source=source_id, ids=ids, apply=True)


def liens_livres(source_id: str, ids: set[str]) -> Any:
    """La fiche Leslibraires.fr des livres, pour la relance quotidienne des sorties annoncées SEULE (PR 4, plan § 5).

    La source Livres sans précédent : une carte refusée la veille est cherchée de nouveau (l'ouvrage peut venir
    d'entrer au catalogue), et `--apercu`, dont les passes tournent avec `apply=True` sur une copie alors que le
    fichier des précédents n'est pas redirigé, n'écrit rien. La chaîne, elle, passe par `liens_sources`."""
    import requests

    from sources_liens import LIVRES
    from sources_liens import run as run_sources
    return run_sources(root=common.RECOS_DIR, session=requests.Session(), source=source_id, ids=ids, apply=True,
                       sources=[LIVRES], precedents=False)


def liens_sources(source_id: str, ids: set[str]) -> Any:
    """Podcasts (Apple Podcasts), YouTube (T3), livres (Leslibraires.fr, PR 4), puis billetterie des spectacles (Ticketac,
    PR 5) : les cartes que rien d'autre ne sert.

    Dernière passe : ces types n'ont ni plateforme de TMDB ni entité Wikidata sur laquelle s'ancrer. Un lien n'est
    posé que si le titre ET l'auteur s'accordent (cf. `sources_liens`) ; une panne lève, avec le compte des liens
    déjà posés, et `_passe_sans_bloquer` l'annonce sans priver l'épisode de ses œuvres.
    """
    import requests

    from sources_liens import run as run_sources
    return run_sources(root=common.RECOS_DIR, session=requests.Session(),
                       source=source_id, ids=ids, apply=True)
