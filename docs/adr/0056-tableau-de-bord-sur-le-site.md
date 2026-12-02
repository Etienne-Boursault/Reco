# ADR 0056 — Le tableau de bord de l'éditeur vit sur le site

- **Statut** : Acceptée (les deux adresses reçues par le serveur, puis les
  pages `/bord` décrites plus bas)
- **Date** : 2026-12-01
- **Décideurs** : équipe Reco (éditeur)
- **Liens** : [ADR 0052](0052-donnees-visiteurs-durees-et-tiers.md) (durées de
  conservation), [ADR 0055](0055-duree-interaction-systeme.md) (mesures de
  visite), `src/server/bord-envoi.mjs`, `src/server/bord-action.mjs`,
  `src/lib/bord/`

## Contexte

L'éditeur veut un seul tableau de bord à ouvrir depuis un signet : l'audience,
l'épisode de la semaine et ses étapes, les liens morts, ce qui reste à faire.
Ce qu'il montre vient de deux endroits : le site lui-même (l'audience, les
signalements des visiteurs, les clics de l'éditeur) et la chaîne de
traitement des épisodes (passages, étapes, réseaux, liens morts, sorties,
état du dépôt). La chaîne ne peut pas être interrogée depuis le site.
Cette page remplace l'ancienne page `/bord` du serveur de relecture, retirée
le 2026-12-02 : la relecture répond 404 à cette adresse.

## Décision

- **La chaîne envoie son résumé au site, le site ne l'interroge pas.** À la
  fin de chaque passage, la chaîne poste un résumé de ce qu'elle seule connaît
  à `POST /api/bord/resume`. Le site garde le dernier reçu
  (`tools/output/bord-site/resume.json`) et l'affiche avec son âge : si la
  chaîne se tait, le site continue de répondre et dit « périmé » au lieu de
  tomber. Le site n'a aucun accès à la chaîne à garder ni à protéger : il
  reçoit un document, il valide, il range.
- **Une seule clé, celle de `/audience`.** Pour l'envoi, elle voyage dans
  l'en-tête `X-Reco-Cle` (une adresse finit dans les journaux). Pour les
  clics, un formulaire ne pouvant pas poser d'en-tête, elle est un champ caché
  du corps. Une seconde clé a été écartée : un secret de plus à poser et à
  renouveler. Sans clé configurée, ces adresses n'existent pas.
- **L'ordre des contrôles est une décision, et il est testé.**
  - *Envoi du résumé* : la clé d'abord (404 pour toute méthode, sans lire le
    corps) ; la méthode (405) ; six envois par minute au plus, comptés sur les
    seuls appels à clé valide (429), pour qu'on ne puisse pas bloquer la
    chaîne en devinant des clés ; la taille (64 Kio, 413) et la durée du corps
    (5 s, 408) ; le JSON puis la liste blanche (400, « format refusé » pour une
    version inconnue, ou instant de génération à plus de 10 minutes dans le
    futur) ; le rejeu (409) ; l'acquittement des clics, puis l'écriture
    atomique du résumé : si l'acquittement échoue, rien n'est gardé et le
    renvoi de la chaîne reprend au lieu de recevoir un 409 qui laisserait
    appliquer deux fois la même action.
  - *Clic* : la clé du corps (404 pour tout ce qui précède sa lecture, y
    compris un corps trop gros ou trop lent : sans clé, rien ne se distingue
    d'une adresse inconnue) ; même hôte (403) ; le type (400) ; le résumé
    gardé (409 s'il manque ou ne se lit pas) ; la cible, qui doit figurer dans
    ce résumé (409) ; l'enregistrement.
- **Le résumé est une liste blanche** (`src/lib/bord/resume-recu.mjs`) :
  chaque champ est vérifié et chaque objet reconstruit ; un champ inconnu
  n'entre pas, une liste trop longue est refusée, un lien affiché doit être
  `https:`, et aucun texte écrit par la chaîne ne peut décrire une machine
  (chemin, adresse IPv4 ou IPv6, nom local, image). Les textes qui viennent du
  corpus ou de Whisper (titres, commentaire, graphies) ne sont pas filtrés : un
  titre qui ressemble à une adresse est une donnée, et le refuser figerait le
  tableau de bord. Un fichier témoin (`tests/fixtures/bord/resume-exemple.json`) est le
  contrat entre l'envoyeur et le site.
- **Le rejeu.** Un résumé dont l'instant de génération est plus ancien que
  celui du résumé gardé est refusé. Le même instant est un renvoi : les clics
  sont acquittés de nouveau, le résumé n'est pas réécrit. Un instant à plus de
  10 minutes dans le futur est refusé (400) : sans cette borne, un résumé daté
  de demain ferait refuser tous les vrais envois jusqu'à demain. Exception : un gardé daté de plus d'un
  jour dans le futur (horloge déréglée) est remplacé, et le journal le dit. Un
  gardé illisible n'a pas d'historique : le nouveau le remplace, et le journal
  le dit.
- **Les clics sont des formulaires HTML ordinaires**, sans script. Un clic
  s'enregistre « demandé » (`actions.json`) ; la chaîne le lit dans la réponse
  à son envoi suivant, l'applique, et le dit dans le résumé d'après, que le
  site acquitte. La réponse porte les clics en attente (50 au plus, avec le
  total, les plus anciennes demandes d'abord) ; si le magasin est illisible,
  elle dit `null`, jamais une liste vide. Seule une demande encore en attente
  est un doublon : une action déjà faite ou échouée dont la cible est encore
  proposée se redemande (la PR de retrait a pu être refermée).
- **Un clic ne vise qu'une cible que le dernier résumé propose** : un épisode
  dont le commentaire YouTube est attendu, ou un lien mort listé avec son
  bouton. Même nom d'hôte exigé (le port n'est pas comparé : derrière le
  mandataire, `Host` peut porter un port que `Origin` n'a pas ; la clé reste
  exigée) : `Origin` comparé à `Host`,
  `Sec-Fetch-Site` `same-origin` s'il est présent, `Origin: null` refusé. Les
  pages `/bord` sont servies avec `Referrer-Policy: same-origin`, sous lequel le navigateur envoie le vrai
  `Origin` ; sous `no-referrer` il enverrait `null` et chaque clic serait
  refusé.
- **Retirer un lien passe par une PR de contenu**, jamais par une écriture
  directe sur la branche principale : la chaîne retire le lien de la fiche, le
  range dans `linksRejected` (il ne revient pas) et pousse une branche ; le
  lien disparaît du site à la fusion, comme tout contenu poussé par la chaîne.
- **Rien d'inutile n'est gardé.** Une action ne porte que son identifiant, son
  type, sa cible, son heure et son état : ni adresse IP, ni agent. Au plus 200
  actions ; celles acquittées depuis plus de 90 jours sont purgées par
  `retention.mjs`, qui purge les actions dans son propre bloc : une erreur sur
  les mesures ne la saute pas.
- **Les fichiers d'état** (`resume.json`, `actions.json`) se calculent sous
  une racine passée en paramètre ; les tests n'écrivent jamais dans le vrai
  dossier. Un fichier illisible n'est jamais réécrit (le site dit « inconnu »).

## Les pages `/bord`

Cinq adresses, une par onglet : `/bord` (Général), `/bord/audience`,
`/bord/a-faire`, `/bord/episode` (Épisode et réseaux), `/bord/coulisses` (nommée
« Marche » jusqu'au 2/12/2026 ; l'ancienne adresse renvoie en 302). Une
seule route, `src/routes/bord/[...onglet].astro`, injectée par
`astro.config.mjs` avec `RECO_SSR=1`, comme `/audience`. Même clé, dans
`?cle=` ; sans clé valide, ou pour un onglet inconnu, la même 404 en texte.
Pages faites par le serveur, sans `<script>`, `noindex`, `no-store`,
`frame-ancestors 'none'`, `Referrer-Policy: same-origin` ; elles ne comptent
pas comme des visites (`derive.mjs`).

- **Qui lit quoi.** Le site lit lui-même l'audience (`agregerVisite`, les
  humains confirmés par défaut, `?qui=incertains` puis `?qui=tout` pour
  ajouter les incertains, puis les robots), les signalements des visiteurs et
  ses propres clics. Le reste vient du résumé de la chaîne. La page superpose
  les clics au résumé.
- **Les onglets.** *Général* : six blocs, chacun un lien vers son onglet.
  *Audience* : visiteurs, provenances, pays, durée de visite en quatre
  tranches, part des visites interagies, appareil, système. *À faire* : le
  commentaire YouTube à poster (« C'est fait »), chaque lien mort rattaché à la
  page de sa reco (« Supprimer le lien » s'il est `retirable`, sinon sa raison :
  « à corriger à la main », « lien de TMDB », « sans page »), les autres
  lignes de la chaîne, les signalements ; le nombre de choses à faire figure
  sur l'onglet (un « + » quand c'est un plancher, un « ? » quand rien n'a pu
  être lu). *Épisode et réseaux* : l'épisode et ses étapes, les sorties à
  venir, les liens des posts des trois derniers épisodes. *Marche* : passages,
  contrôles, déploiement, coûts, modèles, graphies, issue du dernier envoi.
- **Après un clic, la ligne disparaît tout de suite** (décision du 2/12/2026,
  l'éditeur : « la partie "à faire" ne se met pas à jour » ; avant, la ligne
  restait « demandée » et le compteur ne baissait pas jusqu'au passage suivant
  de la chaîne, environ 2 h). Une demande en attente, ou une action faite dont
  la cible est encore proposée (un lien mort dont la PR n'est pas fusionnée :
  la ligne reviendrait), quitte la liste et tous les compteurs (pastille de
  l'onglet, bloc de Général : une seule fonction, `gestesAttendus`) et va dans
  la section repliée « En cours : appliqué au prochain passage ». Une action
  refusée par la chaîne revient dans la liste avec sa raison et son bouton ; un
  fichier de clics illisible se dit « inconnu » et ne propose aucun bouton.
- **Annuler** (type d'action `annuler`, champ `id` de 16 signes
  hexadécimaux) retire une demande tant que la chaîne ne l'a pas prise : même
  clé, même contrôle d'origine, sans résumé à vérifier. La chaîne applique ses
  clics dans le passage même qui les reçoit, mais le site ne passe l'action à
  « faite » qu'au résumé suivant : sans garde, « Annuler » dans cet
  intervalle effacerait un clic déjà appliqué. L'envoi du résumé pose donc
  `remise` (heure) sur chaque action qu'il rend, et `annuler` refuse (409,
  « déjà pris par la chaîne : il s'appliquera ») toute action qui n'est pas
  `demandee` ou qui porte `remise`. Lecture et écriture du fichier se suivent sans attente. Un
  fichier écrit avant ce champ reste valide (l'absence vaut « pas remise »).
- **Ce qui est inconnu se dit inconnu** (F22) : un résumé absent, illisible ou
  un bloc `null` ; « aucune sortie » ne se dit que si la liste est lue et
  vide ; un post pas encore enregistré se dit « pas encore enregistré », jamais
  « à faire ». Une liste coupée dit combien il en reste (F23).
- **La règle des liens.** Aucun `set:html`. Le texte d'un lien mort ne va
  JAMAIS dans un `href` : il s'affiche comme texte (le résumé peut le porter
  tel qu'il est dans la fiche, `javascript:` compris). L'adresse d'une PR ou
  d'un post ne devient un `href` que si elle commence par le préfixe attendu
  (`https://github.com/`, `https://www.instagram.com/`,
  `https://www.threads.com/`), même si le validateur a déjà exigé `https:` ;
  sinon elle s'affiche en texte. La page d'une reco se fait de son
  identifiant, comme le fait `RecoCard` pour ses liens de signalement
  (`/<source>/report/<id>`), seulement si l'identifiant a la forme d'un
  identifiant de reco et que le site n'a qu'une source ; sinon, le titre seul.

## Les signalements des visiteurs (décision du 2/12/2026)

L'éditeur : « Je vois 2 signalements des visiteurs mais je ne peux pas y accéder. » Les signalements
sont gardés par le site (`tools/output/reports/<source>/<id>.json`) et aucune page ne les montrait :
la page d'administration n'existe qu'avec `RECO_ADMIN=1`, le reste passe par
`tools/manage_reports.py`. Décision : ils s'affichent dans À faire, et « Traité » / « Écarté »
s'appliquent par le site lui-même.

- **Lecture** (`lib/bord/lecture.ts`) : les signalements `pending` de toutes les sources, du plus
  récent au plus ancien, dix au plus, avec « + N autres » (F23). Un fichier illisible rend le tout
  « inconnu » (F22) : le compte ne serait qu'un plancher pris pour le total. Ils comptent dans les
  gestes attendus par la même fonction que les autres lignes. Chaque ligne dit la catégorie, le
  titre de l'œuvre, sa date et le message. Le titre vient de la fiche, **retrouvée par l'id lu dans
  son JSON**, jamais par le nom du fichier (`3401.json` porte `ubm-3401`, F30) ; fiche introuvable :
  « titre inconnu », le lien reste.
- **Jamais le nom ni l'adresse du visiteur** : la lecture ne copie que les champs affichés, donc
  aucune page ne peut les rendre par mégarde. Le message est du texte du visiteur : Astro
  l'échappe, jamais de `set:html`.
- **Écriture** (`lib/bord/signalements.mjs`, appelé par `bord-action.mjs`) : types `traite` et
  `ecarte`, champs `source` et `id`. Mêmes contrôles de clé et d'origine que les autres clics,
  mais hors `actions.json` et sans résumé gardé : le signalement vit chez le site, le clic le
  change tout de suite. `source` doit être un dossier de `reports/`, `id` suivre `^rep-[0-9a-f-]{36}$`
  (sinon 400, jamais 500) ; absent, illisible, d'un autre id que celui demandé ou plus `pending` :
  409, rien d'écrit. Écriture en `.tmp` puis renommage ; seuls `status`, `resolvedAt` et
  `resolvedBy` (`tableau-de-bord`, aucun nom) changent, avec les mêmes statuts que
  `manage_reports.py` (`resolved`, `dismissed`). Un module `.mjs` à part, parce que le gestionnaire
  de clics tourne sous Node seul, qui n'importe pas `storage.ts`.
- **Limite** : pas de verrou `pipeline` (celui de `manage_reports.py`). Un traitement simultané,
  depuis le site et depuis le script, écrirait deux fois une résolution presque identique.

## Les liens des playlists et des listes (décision du 2/12/2026)

L'éditeur : « sur la partie réseaux, les liens des playlists ne sont pas là ». Le tableau
des réseaux n'avait de lien que pour Instagram et Threads. Or une playlist est **par saison**
(Spotify : une par saison ; Deezer : une par saison, plus « Toutes les recos musicales »)
et SensCritique a **une liste par type** (film, série, livre, BD) : ce ne sont pas des
liens d'un épisode.

- **Le champ.** `reseaux.playlists`, à côté de `reseaux.episodes` :
  `{ saison, spotify, deezer, deezerTout, senscritique: { film, serie, livre, bd } }`.
  `saison` est un texte court (« Saison 6 ») ; chaque autre valeur est une adresse `https:`
  ou `null` (liste inconnue ou pas encore créée). Le bloc entier peut lui aussi être `null`.
- **Facultatif.** Le champ peut manquer : un résumé envoyé par une chaîne plus ancienne, ou
  déjà gardé sur disque, reste valide, et le champ reste absent de ce que le site garde.
  C'est la seule exception à « un champ manquant est refusé » (un oubli ne doit pas passer
  pour « inconnu »). Le site peut donc partir avant la chaîne.
- **Qui le remplit.** La chaîne (saison lue du code de l'épisode, adresses construites
  depuis les listes qu'elle tient). Le site ne les calcule pas.
- **Affichage.** Sous le tableau, une ligne par réseau (Spotify, Deezer, SensCritique) avec
  ses liens : « Playlist Saison 6 », « Toutes les recos musicales », « Films », « Séries »,
  « Livres », « BD ». Chaque lien passe par `lienSur` et ne devient un `href` que sur sa
  plateforme (`https://open.spotify.com/`, `https://www.deezer.com/`,
  `https://www.senscritique.com/liste/`). Une adresse ailleurs **n'empêche pas** le résumé
  d'être accepté (sinon une seule faute figerait tout le tableau) : elle n'est simplement
  pas affichée. L'état de chaque ligne (fait, à faire, pas encore enregistré) ne change pas.

## Écarté

- **Que le site interroge la chaîne** : il faudrait lui donner un accès et un
  secret de plus, et une chaîne éteinte ferait tomber le tableau de bord.
- **Une seconde clé pour l'envoi** : un secret de plus à poser.
- **Accepter `Origin: null`** pour que les clics passent sous `no-referrer` :
  cela affaiblit le contrôle de l'origine ; la politique de référent
  `same-origin` règle la cause.
- **Un témoin (cookie) à la place de la clé dans l'adresse** : un état de plus
  côté navigateur, pour un signet qui fonctionne déjà.
- **Annuler une PR de retrait déjà ouverte** : une PR ouverte par erreur se referme ; « Annuler »
  ne vaut que pour un clic que la chaîne n'a pas encore pris.
- **Un `GET` à part pour les clics en attente** : la réponse à l'envoi les
  porte déjà, dans le même passage.
- **Écrire directement sur la branche principale pour retirer un lien** : cela
  contournerait le contrôle d'intégration.

## Limites

- La limite de six envois par minute est en mémoire : elle repart de zéro au
  redémarrage. Les deux fichiers d'état sont relus et réécrits en entier, sans
  verrou : un seul processus sert le site.
- **La clé de `/audience`, qui ne servait qu'à lire, donne désormais le droit
  d'écrire** : avec elle, on peut forger le résumé (donc des liens affichés
  sur la page) et demander le retrait d'un lien. C'est pourquoi la chaîne ne
  retire qu'un lien qui figure dans sa propre liste de liens morts, et jamais
  une adresse que le site lui donne seule. Une clé fuitée est donc plus grave
  qu'avant : la renouveler est la réponse.
- La redirection 303 qui suit un clic porte la clé dans l'adresse (`?cle=`),
  comme l'ouverture de `/audience` : la clé finit donc dans l'historique du
  navigateur et dans les journaux. C'est le prix d'un signet qui marche sans
  script ni cookie.
- Une action jamais acquittée (chaîne coupée longtemps) n'est jamais purgée et
  compte dans les 200 : au-delà, un clic est refusé plutôt qu'une action
  évincée.
- Un clic refusé s'affiche comme une page de texte, sans retour au tableau de
  bord.
- La page d'une reco, depuis un lien mort, est sa page de signalement : c'est
  la seule page du site qui se bâtit de l'identifiant de la reco seul (la fiche
  de l'épisode demande son guid, que la liste des liens morts ne porte pas).
- Une action `demandee` n'a pas de délai d'alerte : si la chaîne se tait,
  la section « En cours » dit « demandé » aussi longtemps qu'elle n'a rien envoyé ; l'en-tête
  de page, lui, dit le résumé « périmé ».
