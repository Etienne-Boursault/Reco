"""
consigne_extraction.py — la consigne de l'extraction des recos, construite en un seul endroit.

Une seule construction (P11, PR-EXTRACTION) : le message système et le gabarit utilisateur
vivent ici, et `consigne()` les rend formatés. L'appel synchrone et le lot
(`extract_recos._request_params`), l'adaptateur OpenAI, le banc local (`eval_local_llm`) et
l'empreinte de télémétrie (`extraction_mesures.empreinte_prompt`) passent tous par ce module :
une règle ajoutée ici atteint les cinq, et l'empreinte la voit.

Règle « version » (« carte A » d'Étienne, 30/11/2026) : une version précise d'une œuvre qu'un
intervenant conseille pour elle-même (lecture à voix haute, reprise, mise en scène) est une
seconde carte, à côté de celle de l'œuvre, attribuée à son interprète. Mesure du 30/11 sur le
morceau de S6-E11 (5 essais par variante) : 0/5 sans la phrase, 5/5 avec. La consigne ne cite
aucun titre ni nom de cet épisode (`tests/test_consigne_extraction.py` le garde) : la règle doit
valoir pour tout épisode, pas redire la réponse attendue du test. Elle ne porte aucun exemple
(revue du tour 1, F-9, décision de la session du 30/11/2026) : celui d'un livre audio n'avait pas
été mesuré et décrivait presque la cible manquée de S6-E11 (risque P8) ; la phrase est celle des 5/5.

Le modèle ne reçoit plus les bandeaux de l'écran (1/12/2026, « au lieu d'être en séquentielle, elles sont en
parallèle et se complètent » ; la mesure de la consigne qui les joignait perdait 5 recos validées) : le paragraphe
« [À L'ÉCRAN] » de la v4 est retiré, `prompt_version` : `recos-extraction-v5`. Les bandeaux ne servent plus qu'à la
réécoute de l'audio autour d'eux (`INDICATION_REECOUTE`, copie à l'octet près de celle de la V1, gardée par
`tests/test_copies_v1.py`).

Citations, appels à agir et noms validés (v6, 31/12/2026, report de la PR #295 de la V1 ; « PISTES A » et
« CITATIONS B » d'Étienne, 26/12/2026) : la consigne demande aussi les citations au sens strict et les appels à agir
lancés aux auditeurs, et reçoit les noms que l'éditeur a déjà validés (`contexte_extraction.noms_valides`). Chaque
objet porte la clé "kind" (« reco » ou « citation »). Mesuré sur la V1, dont la consigne n'a pas la règle « version »
ci-dessus, sur S6-E08 à S6-E13 (116 recos validées, un passage par variante) : 87 retrouvées au lieu de 82, 3,3
propositions en trop par épisode au lieu de 2,7 ; la définition large des citations en faisait 23,5 et a été écartée.
La v6 elle-même n'a pas été mesurée au banc.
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

# Le bloc des noms quand il n'y a pas de liste : la consigne ne dit jamais « aucun nom validé ».
SANS_LISTE = "Noms : (pas de liste pour cet épisode)."

# Instruction de tâche : appliquée à chaque chunk. Les accolades JSON y sont doublées (`str.format`).
USER_TEMPLATE = """\
Voici un extrait de transcription d'un épisode du podcast « {podcast_title} ».
Les intervenants sont : {hosts}. Des invités peuvent aussi recommander des œuvres.

Extrais la liste des ŒUVRES RECOMMANDÉES (films, séries, livres, BD, musiques,
albums, podcasts, jeux, spectacles, lieux, artistes/personnes, vidéos YouTube…).
Une « reco » est une œuvre ou une personne qu'un intervenant conseille, vante,
ou invite à découvrir/suivre. Une version précise d'une œuvre (une lecture à
voix haute, une reprise, une mise en scène) qu'un intervenant conseille pour
elle-même est une reco à part, attribuée à son interprète.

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

CITATIONS — en plus des recos, relève les œuvres et les personnes qu'un
intervenant ne conseille pas en toutes lettres, mais dont il parle avec un
enthousiasme net (« c'est génial », « j'adore », « culte », « chef-d'œuvre »,
« je l'ai vu dix fois ») ou dont il raconte qu'elle l'a marqué ou formé.
Ne relève PAS : une simple référence ou comparaison, une œuvre ou une personne
citée pour s'en moquer ou la critiquer, un acteur cité pour un rôle, une
personnalité politique, historique ou sportive, un lieu, un souvenir neutre.
En cas de doute, ne relève pas. Chaque objet porte la clé "kind" : "reco" pour
une recommandation, "citation" pour une œuvre ou une personne citée.

APPELS À AGIR — relève aussi tout appel lancé aux auditeurs pour une action
précise (s'inscrire sur les listes électorales, faire un don à une
association, signer une pétition, participer à une collecte) : "type": "autre",
"kind": "reco", "title" = l'action en quelques mots (ex. « S'inscrire sur les
listes électorales »). Un même appel répété dans l'épisode ne compte qu'une fois.

NOMS DÉJÀ VALIDÉS — l'éditeur a déjà validé ces noms dans des épisodes
précédents de ce podcast. Quand la transcription donne un nom proche à
l'oreille, c'est presque toujours l'un d'eux : prends cette graphie, plutôt
qu'un autre nom connu qui lui ressemble.
{noms}

Pour CHAQUE reco, renvoie un objet JSON avec ces clés (omets toute clé dont la
valeur est incertaine ou absente — NE DEVINE PAS) :
  - "title"        (obligatoire) : titre OFFICIEL de l'œuvre (orthographe corrigée).
  - "creator"      : auteur·rice / réalisateur·rice / artiste (nom correct).
  - "type"         (obligatoire) : un parmi {types}.
  - "year"         : année (entier).
  - "kind"         : "reco" ou "citation" (voir plus haut).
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

# La première ligne de l'extrait d'une réécoute (1/12/2026 : l'œuvre d'un bandeau est dite à l'audio, parfois sous son
# titre anglais ou sous un titre faux). Hors des gabarits : l'empreinte de la consigne ne change pas. À remplir par
# `.format(titre=…, heure="hh:mm:ss")`. Copie de la V1 à l'octet près (`tests/test_copies_v1.py`).
INDICATION_REECOUTE = (
    "[Indication, pas dans l'audio] L'écran affiche « {titre} » à {heure}. Cherche dans cet extrait l'œuvre que "
    "l'écran affiche, même si elle n'est que citée ou comparée ; elle peut être dite par son titre anglais ou par "
    "un titre approximatif. Donne son titre exact, en français s'il existe. La citation est la phrase où l'œuvre est "
    "nommée. Ajoute le champ « dit » : les mots exacts, copiés de la citation, par lesquels l'œuvre y est nommée (son "
    "titre anglais, ou un titre inexact)."
)


def consigne(podcast_title: str, hosts: str, chunk: str, types: Iterable[str],
             systeme: str | None = None, gabarit: str | None = None, noms: str = "") -> tuple[str, str]:
    """(message système, message utilisateur) d'un chunk ; `types` : les types admis.

    `systeme` et `gabarit` remplacent ceux du module pour un seul appel : c'est ainsi que le banc
    rejoue une ancienne consigne (`banc_modeles --consigne`, T3b), sans second `format`.
    `noms` : le bloc de `contexte_extraction.noms_valides` ; vide (banc local, réécoute), la
    consigne dit qu'il n'y a pas de liste. Un gabarit d'avant la v6, sans `{noms}`, l'ignore."""
    user = (USER_TEMPLATE if gabarit is None else gabarit).format(
        podcast_title=podcast_title, hosts=hosts,
        types=", ".join(sorted(types)), chunk=chunk, noms=noms or SANS_LISTE,
    )
    return (SYSTEM_PROMPT if systeme is None else systeme), user
