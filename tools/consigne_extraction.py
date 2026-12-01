"""
consigne_extraction.py — la consigne de l'extraction des recos, construite en un seul endroit.

Le message système et le gabarit utilisateur vivent ici, et `consigne()` les rend formatés.
L'appel synchrone et le lot (`extract_recos._request_params`), l'adaptateur OpenAI, le banc local
(`eval_local_llm`) et l'empreinte de télémétrie (`extraction_mesures.empreinte_prompt`) passent
tous par ce module : une règle ajoutée ici atteint les quatre, et l'empreinte la voit.

Déplacée de `extract_recos.py` (à son plafond de lignes) à l'identique, le 1/12/2026 (décision « BV1 B », PR-BANDEAUX-V1,
B4a) : mêmes octets, même empreinte, même version (`tests/test_consigne_extraction.py`).

Les bandeaux (B4b, demande d'Étienne du 1/12/2026 : « j'ai toujours vu les bandeaux comme un complément pas comme un
remplacement ») : le paragraphe des bandeaux de la V2 est posé seulement pour un extrait qui porte des lignes
`[À L'ÉCRAN]`, donc seulement `RECO_BANDEAUX=1` et un fichier `lu`. La règle « version » de la V2 n'est pas portée
(une mesure ne juge qu'un changement). `version(True)` : `recos-extraction-v2`.
"""

from __future__ import annotations

from collections.abc import Iterable

SYSTEM_PROMPT = (
    "Tu es un assistant d'édition pour un site qui recense les œuvres "
    "recommandées dans des podcasts. Tu extrais UNIQUEMENT les recommandations "
    "réelles présentes dans la transcription fournie. Tu ne dois JAMAIS inventer "
    "d'information : si un champ est incertain ou absent, OMETS-le. Tu réponds "
    "exclusivement en JSON valide, sans texte autour."
)

# Instruction de tâche : appliquée à chaque chunk.
USER_TEMPLATE = """\
Voici un extrait de transcription d'un épisode du podcast « {podcast_title} ».
Les intervenants sont : {hosts}. Des invités peuvent aussi recommander des œuvres.

Extrais la liste des ŒUVRES RECOMMANDÉES (films, séries, livres, BD, musiques,
albums, podcasts, jeux, spectacles, lieux, artistes/personnes, vidéos YouTube…).
Une « reco » est une œuvre ou une personne qu'un intervenant conseille, vante,
ou invite à découvrir/suivre.

Types possibles dans le champ "type" :
  film, serie, livre, bd, musique, album, podcast, jeu, spectacle, lieu,
  artiste (humoriste, musicien, créateur — la personne elle-même est la reco),
  video (vidéo YouTube précise ou chaîne YT), autre.

IMPORTANT — la transcription est AUTOMATIQUE et imparfaite : les noms propres et
titres d'œuvres contiennent souvent des coquilles phonétiques (ex. « Mortal »
entendu pour la série « Mortel »). Quand tu reconnais une œuvre réelle malgré la
coquille, donne sa FORME OFFICIELLE correcte dans "title"/"creator".

FORMAT du podcast « Un Bon Moment » :
  - L'hôte demande RÉGULIÈREMENT aux invités leur(s) recommandation(s),
    typiquement avec une formule comme « est-ce que tu as une reco ? »,
    « ta reco ? », « qu'est-ce que tu nous recommandes ? », souvent vers la
    FIN de l'épisode. C'est LE moment-clé : capture TOUTES les œuvres citées
    juste après cette question — par l'invité ET par les hôtes en réaction
    (recos « croisées »).
  - 1 ou 2 recos supplémentaires peuvent apparaître AILLEURS dans l'épisode
    (œuvre citée en passant qu'un intervenant invite à découvrir / dont il
    fait l'éloge marqué).
  - Sois donc particulièrement VIGILANT à ce passage-tradition, ET balaye
    attentivement le reste pour ces recos plus discrètes.

Pour CHAQUE reco, renvoie un objet JSON avec ces clés (omets toute clé dont la
valeur est incertaine ou absente — NE DEVINE PAS) :
  - "title"        (obligatoire) : titre OFFICIEL de l'œuvre (orthographe corrigée).
  - "creator"      : auteur·rice / réalisateur·rice / artiste (nom correct).
  - "type"         (obligatoire) : un parmi {types}.
  - "year"         : année (entier).
  - "recommendedBy": qui recommande (nom de l'intervenant).
  - "quote"        : courte citation tirée de la transcription, VERBATIM (telle
                     quelle, SANS correction — c'est le texte d'origine).
  - "timestamp"    : horodatage « HH:MM:SS » du début de la reco (depuis les [..]).

Règles strictes :
  - N'INVENTE AUCUNE œuvre : seules celles réellement mentionnées comptent.
    Corriger l'orthographe d'une œuvre bien citée n'est PAS inventer ; mais
    n'ajoute jamais une œuvre absente du texte.
  - Si tu n'es pas certain qu'une œuvre existe, garde le titre tel qu'entendu.
  - Si aucune reco dans cet extrait, renvoie une liste vide.
  - "type" DOIT appartenir à l'ensemble autorisé, sinon utilise "autre".

Réponds avec un objet JSON de la forme : {{"recos": [ ... ]}} et RIEN d'autre.

--- TRANSCRIPTION (extrait) ---
{chunk}
--- FIN DE L'EXTRAIT ---
"""


MARQUE_BANDEAU = "[À L'ÉCRAN]"

# Les six lignes de la V2, mot pour mot (`tests/test_consigne_extraction.py` en garde l'empreinte, la même des deux côtés).
PARAGRAPHE_BANDEAUX = (
    "Une ligne « [À L'ÉCRAN] » n'est pas dite : c'est un bandeau que la production a affiché à l'écran ;\n"
    "il donne en général l'orthographe du titre et du créateur, et chaque œuvre d'un bandeau donne une\n"
    "carte, attribuée à l'intervenant qui en parle à ce moment-là. Les bandeaux complètent la transcription\n"
    "sans la remplacer : beaucoup d'œuvres n'en ont pas, et une œuvre recommandée à l'oral sans bandeau donne\n"
    "une carte, exactement comme si aucun bandeau n'était affiché. La citation (« quote ») est toujours une\n"
    "phrase dite, jamais une ligne « [À L'ÉCRAN] »."
)


def gabarit(avec_bandeaux: bool = False) -> str:
    """Le gabarit utilisateur ; avec les bandeaux, le paragraphe vient avant « FORMAT du podcast », comme dans la V2."""
    if not avec_bandeaux:
        return USER_TEMPLATE
    return USER_TEMPLATE.replace("FORMAT du podcast", PARAGRAPHE_BANDEAUX + "\n\nFORMAT du podcast", 1)


def consigne(podcast_title: str, hosts: str, chunk: str, types: Iterable[str]) -> tuple[str, str]:
    """(message système, message utilisateur) d'un chunk ; `types` : les types admis.

    Le paragraphe des bandeaux n'est posé que si l'extrait porte une ligne `[À L'ÉCRAN]` : sans bandeaux joints
    (interrupteur coupé, fichier `sans`), la consigne est celle d'avant, à l'octet près."""
    user = gabarit(MARQUE_BANDEAU in chunk).format(
        podcast_title=podcast_title, hosts=hosts,
        types=", ".join(sorted(types)), chunk=chunk,
    )
    return SYSTEM_PROMPT, user


def version(avec_bandeaux: bool = False) -> str:
    """Version de la consigne, notée par la télémétrie : v2 pour un épisode dont des bandeaux sont joints."""
    return "recos-extraction-v2" if avec_bandeaux else "recos-extraction-v1"
