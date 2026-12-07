"""
tmdb_providers.py — nom de plateforme renvoyé par TMDB → lien de recherche
et marqueur éthique.

Sorti de `enrich_tmdb.py` le 2026-09-25 : ce sont 100 lignes de TABLE, que la
règle des 500 lignes par fichier ne laissait plus cohabiter avec la logique
d'appel d'API. Deux outils s'en servent — `enrich_tmdb` à l'enrichissement, et
`refresh_watch_provider_urls` quand la table change.
"""
from __future__ import annotations

import re
from collections.abc import Iterable
from urllib.parse import quote

# Mapping nom-affiché-par-TMDB → URL de recherche directe + marqueur éthique.
# Recherche d'abord par correspondance EXACTE, puis par PATTERN (substring) pour
# couvrir les nombreuses variantes que TMDB renvoie (« Apple TV Store »,
# « Netflix Standard with Ads », « X Amazon Channel », « Canal VOD », …).
# Quand un provider ne match aucune règle, on retombe sur une recherche
# DuckDuckGo neutre.
PROVIDER_RULES: dict[str, dict[str, str]] = {
    # --- Plateformes mainstream (neutres) ---
    "Netflix":              {"url": "https://www.netflix.com/search?q={q}",                     "ethics": "neutral"},
    "Apple TV":             {"url": "https://tv.apple.com/fr/search?term={q}",                  "ethics": "neutral"},
    "Paramount Plus":       {"url": "https://www.paramountplus.com/fr/search/?q={q}",           "ethics": "neutral"},
    "Crunchyroll":          {"url": "https://www.crunchyroll.com/fr/search?q={q}",              "ethics": "neutral"},
    "YouTube":              {"url": "https://www.youtube.com/results?search_query={q}",         "ethics": "neutral"},
    "Filmo TV":             {"url": "https://www.filmotv.fr/?txtsearch={q}",                    "ethics": "neutral"},
    "Google Play Movies":   {"url": "https://play.google.com/store/search?q={q}&c=movies",      "ethics": "neutral"},
    "Sooner":               {"url": "https://www.sooner.fr/catalogue?term%5B%5D={q}",           "ethics": "neutral"},
    "Pathé Home":           {"url": "https://www.pathehome.com/recherche?text={q}",             "ethics": "neutral"},
    "Rakuten TV":           {"url": "https://rakuten.tv/fr/search?q={q}",                       "ethics": "neutral"},
    "M6+":                  {"url": "https://www.6play.fr/recherche?q={q}",                     "ethics": "neutral"},
    "Animation Digital Network": {"url": "https://animationdigitalnetwork.com/search?q={q}",    "ethics": "neutral"},
    "Cinemas a la Demande": {"url": "https://www.cinemasalademande.com/?s={q}",                 "ethics": "neutral"},
    "Plex":                 {"url": "https://watch.plex.tv/search?q={q}",                       "ethics": "neutral"},
    "Plex Channel":         {"url": "https://watch.plex.tv/search?q={q}",                       "ethics": "neutral"},
    "Filmzie":              {"url": "https://www.filmzie.com/search?q={q}",                     "ethics": "indie"},
    # --- Plateformes « indé » / culturelles ---
    "Arte":                 {"url": "https://www.arte.tv/fr/search/?q={q}",                     "ethics": "indie"},
    "ARTE Boutique":        {"url": "https://boutique.arte.tv/search?q={q}",                    "ethics": "indie"},
    "Mubi":                 {"url": "https://mubi.com/fr/films?q={q}",                          "ethics": "indie"},
    "MUBI":                 {"url": "https://mubi.com/fr/films?q={q}",                          "ethics": "indie"},
    "Universcine":          {"url": "https://www.universcine.com/?query={q}",                   "ethics": "indie"},
    "Tenk":                 {"url": "https://www.tenk.tv/search?q={q}",                         "ethics": "indie"},
    "La Cinetek":           {"url": "https://www.lacinetek.com/fr/?text={q}",                   "ethics": "indie"},
    "LaCinetek":            {"url": "https://www.lacinetek.com/fr/?text={q}",                   "ethics": "indie"},
    "Artiflix":             {"url": "https://www.artiflix.com/search?q={q}",                    "ethics": "indie"},
    "Shadowz":              {"url": "https://shadowz.fr/search?q={q}",                          "ethics": "indie"},
    # --- ⚠️ Plateformes à éviter (Amazon, Bolloré) ---
    "Amazon Prime Video":   {"url": "https://www.primevideo.com/-/fr/search/?phrase={q}",       "ethics": "avoid"},
    "Amazon Video":         {"url": "https://www.primevideo.com/-/fr/search/?phrase={q}",       "ethics": "avoid"},
    "Canal+":               {"url": "https://www.canalplus.com/cmd/searchOnsite?query={q}",     "ethics": "avoid"},
    "myCANAL":              {"url": "https://www.canalplus.com/cmd/searchOnsite?query={q}",     "ethics": "avoid"},
    "Canal+ Series":        {"url": "https://www.canalplus.com/cmd/searchOnsite?query={q}",     "ethics": "avoid"},
    "Canal+ Séries":        {"url": "https://www.canalplus.com/cmd/searchOnsite?query={q}",     "ethics": "avoid"},
    "Canal VOD":            {"url": "https://www.canalplus.com/cmd/searchOnsite?query={q}",     "ethics": "avoid"},
}

# Plateformes SANS adresse de recherche publique : `_provider_link` ne leur
# fabrique aucun lien. Constaté dans un navigateur le 2026-11-02, après que le
# vérificateur de liens du site les a toutes trouvées en 404 : Première Max et
# VIVA (Vidéofutur) cherchent dans une application qui ne change pas d'adresse,
# Molotov et Disney+ exigent une connexion, TF1+ ouvre sa recherche par-dessus
# la page. Un lien de recherche qui mène à « Page introuvable » fait plus de
# tort que pas de lien : la page TMDB (`watchPage`) reste là pour ces œuvres.
# Correspondance par sous-chaîne, insensible à la casse (« Disney Plus »,
# « Molotov TV », « VIVA by videofutur »…).
# Orange VOD et SFR Play rejoignent la liste le 2026-11-13 : leurs domaines
# (video.orange.fr, www.sfrplay.fr) ne se résolvent plus, constaté en vérifiant
# les liens de S6-E09.
SANS_RECHERCHE: tuple[str, ...] = (
    "premiere max", "videofutur", "molotov", "tf1+", "disney",
    "orange vod", "sfr play",
)

# HBO Max (ex-Max) n'a plus de recherche publique : play.max.com renvoie vers
# www.hbomax.com, dont la recherche répond 404. Le contrôle des liens du
# 2026-12-07 en a trouvé 26 morts ; décision d'Étienne « MAX A » : plus de lien
# de recherche, une page directe posée à la main dans `links` quand l'œuvre est
# sur HBO Max. Testé APRÈS les motifs, et non dans `SANS_RECHERCHE` : « HBO Max
# Amazon Channel » se regarde sur Prime Video, dont la recherche marche.
# Le nom entier est comparé (« Max », « HBO Max », « HBO Max Standard with
# Ads »…) : une autre plateforme dont le nom commence par « Max » garde le repli.
_HBO_MAX_RE = re.compile(r"(hbo )?max( (standard|basic|premium|ultimate)\b.*)?")

# Patterns appliqués DANS L'ORDRE quand le nom du provider ne match aucune
# entrée exacte. La 1ère règle qui matche gagne.
# (substring insensible à la casse → règle exacte du dict ci-dessus)
PROVIDER_PATTERNS: list[tuple[str, dict[str, str]]] = [
    # Tout ce qui contient « Amazon » (channels, Prime Video with Ads, etc.).
    ("amazon",         {"url": "https://www.primevideo.com/-/fr/search/?phrase={q}",   "ethics": "avoid"}),
    # Toute variante de Canal (groupe Bolloré).
    ("canal",          {"url": "https://www.canalplus.com/cmd/searchOnsite?query={q}",  "ethics": "avoid"}),
    # Variantes Apple TV (« Apple TV Store », « Apple TV Plus », …).
    ("apple tv",       {"url": "https://tv.apple.com/fr/search?term={q}",               "ethics": "neutral"}),
    # Variantes Netflix (« Netflix Standard with Ads », « Netflix basic »).
    ("netflix",        {"url": "https://www.netflix.com/search?q={q}",                  "ethics": "neutral"}),
    # Variantes Paramount+.
    ("paramount",      {"url": "https://www.paramountplus.com/fr/search/?q={q}",        "ethics": "neutral"}),
    # MUBI peut apparaître avec d'autres suffixes (« MUBI Amazon Channel »
    # est déjà capté par "amazon channel" plus haut → avoid).
    ("mubi",           {"url": "https://mubi.com/fr/films?q={q}",                       "ethics": "indie"}),
    # ARTE et ses variantes.
    ("arte",           {"url": "https://www.arte.tv/fr/search/?q={q}",                  "ethics": "indie"}),
]


def _provider_link(provider_name: str, title: str) -> dict | None:
    """Construit un lien { label, url, ethics } pour un nom de provider TMDB.

    Cascade : 0) plateforme sans recherche publique → None, 1) règle exacte,
    2) pattern substring (1er match), 3) HBO Max → None, 4) fallback DuckDuckGo. On garde
    toujours le `provider_name` original comme `label` pour l'affichage
    (≠ de l'URL cible).
    """
    name_lc = provider_name.lower()
    # 0) aucune adresse à proposer : l'appelant n'ajoute rien.
    if any(n in name_lc for n in SANS_RECHERCHE):
        return None
    q = quote(title)
    # 1) règle exacte
    rule = PROVIDER_RULES.get(provider_name)
    if rule:
        return {"label": provider_name, "url": rule["url"].format(q=q), "ethics": rule["ethics"]}
    # 2) pattern substring (premier match gagne)
    for needle, r in PROVIDER_PATTERNS:
        if needle in name_lc:
            return {"label": provider_name, "url": r["url"].format(q=q), "ethics": r["ethics"]}
    # 3) HBO Max : ni recherche, ni repli (voir `_HBO_MAX_RE`).
    if _HBO_MAX_RE.fullmatch(name_lc):
        return None
    # 4) fallback : recherche neutre (DuckDuckGo, pas Google).
    return {
        "label": provider_name,
        "url": f"https://duckduckgo.com/?q={quote(title + ' ' + provider_name)}",
        "ethics": "neutral",
    }


def liens_des_plateformes(noms: Iterable[str], titre: str) -> list[dict]:
    """Les boutons « où regarder » d'une œuvre, à partir des noms de TMDB.

    Une plateforme sans recherche publique ou disparue ne donne rien. Deux
    offres qui mènent à la même recherche (« Paramount Plus » et « … Premium »,
    « HBO Max Amazon Channel » et « Amazon Video ») ne donnent qu'un bouton, à
    la place du premier. Ce bouton prend le nom et le marqueur éthique d'une
    règle exacte (`PROVIDER_RULES`) plutôt que ceux d'une offre reconnue par
    motif : la recherche ouverte est celle de la plateforme, pas celle de
    l'offre. Entre deux règles exactes, la première lue reste (doublons vus
    sur S6-E09, 2026-11-13).
    Commun à `enrich_tmdb` et à `refresh_watch_provider_urls`, pour que les
    deux chemins donnent les mêmes boutons.
    """
    par_adresse: dict[str, dict] = {}
    for nom in dict.fromkeys(n for n in noms if n):
        lien = _provider_link(nom, titre)
        if lien is None:
            continue
        deja = par_adresse.get(lien["url"])
        if deja is None:
            par_adresse[lien["url"]] = lien
        elif nom in PROVIDER_RULES and deja["label"] not in PROVIDER_RULES:
            deja.update(lien)  # nom ET marqueur de la même règle
    return list(par_adresse.values())
