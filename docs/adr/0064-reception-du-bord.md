# ADR 0064 — Réception du tableau de bord : le résumé de la chaîne et les clics de l'éditeur

- **Statut** : Acceptée
- **Date** : 2026-12-01 (décidée dans la V1 sous le numéro 0056) ; reprise dans la V2 le 2026-12-07 (BV-2)
- **Décideurs** : équipe Reco (éditeur)
- **Liens** : [ADR 0063](0063-duree-interaction-systeme.md) (mesure d'audience et clé
  de `/audience`), `src/server/bord-envoi.mjs`, `src/server/bord-action.mjs`,
  `src/routes/api-bord.ts`, `src/lib/bord/` (`resume-recu.mjs`, `actions.mjs`,
  `signalements.mjs`, `requete.mjs`, `resume.ts`), `src/server/serveur.mjs`

## Contexte

Le tableau de bord de l'éditeur (`/bord`) a deux sens de circulation. La chaîne de
traitement, qui tourne sur une autre machine que le site, **envoie** son résumé au site
(étapes, épisodes à finir, liens morts, signalements, audience). L'éditeur **clique** sur
le site (« C'est fait », « Supprimer le lien », « Traité », « Écarté »), et la chaîne
applique ce clic à son passage suivant. Le site ne peut pas joindre la chaîne : il garde
le résumé et les clics dans deux fichiers, et la réponse à chaque envoi porte les clics
en attente.

La V1 a pris cette décision sous le numéro 0056. Dans la V2, ce numéro est celui des
identifiants d'œuvre permanents : la même décision porte le numéro 0064, le premier libre
après 0063. Les décisions « mêmes adresses, mêmes fichiers » (BV-Q2 A) et « même clé que
`/audience` » (BV-Q3 A) ont été prises pour la V2 le 7/12/2026.

## Décision

- **BORD B V2 (7/12/2026) : le site de la V2 reçoit le résumé et les clics, avec les
  mêmes adresses et les mêmes fichiers que la V1** (BV-Q2 A). Le jour de la bascule, on
  recopie `resume.json` et `actions.json` tels quels ; un clic en cours n'est pas perdu.
  Le site écrit `tools/output/bord-site/resume.json` (le dernier résumé reçu),
  `tools/output/bord-site/actions.json` (les clics) et le statut d'un signalement
  (« Traité », « Écarté ») dans `tools/output/reports/<source>/<id>.json`.
- **Trois adresses, fermées par la clé de `/audience`** (BV-Q3 A : `RECO_AUDIENCE_KEY`, aucune
  variable nouvelle) :
  - `POST /api/bord/resume` : le résumé JSON de la chaîne, clé dans l'en-tête `X-Reco-Cle`.
    Répond 200 `{ ok, actions, total }` (les clics en attente, 50 au plus, les plus anciens
    d'abord) ; 400, 405, 408, 409, 413, 429 selon le contrôle refusé. Validation en liste
    blanche, champ par champ (`resume-recu.mjs`) ; six envois par minute au plus, comptés
    sur les seuls appels à clé valide.
  - `POST /bord/action` : un formulaire HTML (clé en champ caché, type, cible, onglet), même
    hôte exigé. Répond 303 vers l'onglet d'où vient le clic ; 400, 403, 409 sinon.
  - `GET /api/bord` : la clé dans `X-Reco-Cle`, jamais dans l'adresse. Rend l'audience sur
    7 et 30 jours et les signalements en attente, sans nom ni adresse ni texte de visiteur.
- **Le serveur Node reçoit les deux `POST` avant la bascule de publication** (comme
  `POST /api/vue`, ADR 0063). Dans `traiter` (`serveur.mjs`) l'ordre est : `/api/vue`, le
  clic d'une adresse exclue, `/api/bord/resume`, `/bord/action`, les routes de
  publication (rang 0), la mesure, puis `traiterV2`. Sans cela, `traiterV2` leur répondrait
  le 503 d'avant la bascule, et la chaîne ne pourrait rien envoyer avant le jour J.
  `/api/bord` (le `GET`) reste à Astro : elle ne lit pas le catalogue, donc elle figure
  parmi les routes hors catalogue (`routes.mjs`), injectée par `routesDuBuild.mjs` avec
  `RECO_SSR=1`, comme `/audience`.
- **Ce qui reste hors de cette décision** : les pages `/bord` et leur lecture du résumé,
  le dossier monté pour le site et l'envoi par la chaîne, l'état « en attente de
  publication » d'un lien retiré par le registre (BV-Q4 A), les titres des signalements
  dans le résumé (BV-Q9 A), et l'attente des reprises des sorties et des graphies
  (BV-Q8 A). Le schéma du résumé reste en **version 1** : ces ajouts viendront en briques
  facultatives, comme `reseaux.playlists`, pour qu'un résumé recopié de la V1 reste valide.

## Écarts à la V1

La reprise copie le code de la V1 ; les écarts suivants sont voulus et testés.

- **Une panne du disque répond 503, un défaut du code 500.** La V1 répondait 500 à tout.
  Une erreur levée par `node:fs` (disque plein, droits, dossier absent) porte `code` et
  `syscall` en chaînes : `estPanneDuDisque` (`requete.mjs`) ne regarde que cela, car le
  code exact varie entre Windows et Linux. Elle répond 503 : la chaîne renvoie son résumé,
  et le renvoi converge, quel que soit le point où l'écriture a échoué (l'acquittement des
  clics, le résumé, la remise). Le clic de l'éditeur suit la même règle (503 « Écriture
  impossible : rien n'a été enregistré », 500 sinon). Le journal garde le code et l'appel
  système, jamais le contenu du résumé ni du clic.
- **Un acquittement ne touche qu'un clic déjà remis à la chaîne, avant le résumé qui le
  rapporte** (7/12/2026). L'identifiant
  d'une action est l'empreinte de son type et de sa cible, comme en V1 : une action redemandée
  reprend celui d'une action déjà acquittée. En V1, le renvoi d'un résumé après un 503
  (même `genere`, ou un acquittement qui reste) passait cette nouvelle demande à « faite »,
  avec l'ancienne raison, alors que la chaîne ne l'avait jamais reçue : le clic était perdu en
  silence. La V2 n'acquitte qu'une action `demandee` dont `remise` est posée, et la remise
  s'écrit avant la réponse qui porte la liste (un 503 laisse la chaîne sans liste).
  Une redemande attend donc le passage suivant, et c'est lui qui la reçoit.
  Deux réponses perdues de suite défaisaient encore ce garde-fou : la redemande, remise une
  première fois au renvoi, était passée à « faite » par le vieux rapport renvoyé. La V2 exige
  donc aussi que le résumé qui porte le rapport soit plus récent que celui dont la réponse a
  livré l'action. La chaîne tourne sur une autre machine que le site : on ne compare jamais
  l'heure du site (`remise`) à celle de la chaîne (`genere`). `remettre` note, avec la
  remise, le `genere` du résumé qui reçoit la réponse (`remiseGenere`) ; ce sont deux heures
  de la chaîne, donc comparables. Le rapport d'une action n'est reçu que si son `genere` est
  **strictement** plus récent que `remiseGenere` : la chaîne génère un résumé à chaque envoi,
  à la seconde près, et ses passages sont espacés de minutes, donc le résumé qui rapporte une
  action est toujours d'un passage après celui qui l'a livrée. Un résumé de même `genere`
  est un renvoi du même passage : il ne rapporte rien de ce qu'il vient de livrer. Écart
  voulu à la règle de la V1 (7/12/2026). Une action remise avant ce champ (fichier de la
  version précédente) n'a pas de `remiseGenere` : elle n'est pas acquittée tant que le prochain
  envoi ne l'a pas renvoyée et notée ; la remise d'origine est gardée.
- **Un `actions.json` illisible n'est jamais réécrit.** C'est le seul endroit où vivent
  les clics : il n'est ni vidé, ni complété, ni purgé, et un humain peut encore le
  réparer. La réponse à l'envoi porte alors `actions: null` (« inconnu », jamais une liste
  vide que la chaîne prendrait pour « rien à faire »). **Ce qui change** : l'envoi, la
  purge quotidienne (`retention.mjs`) et le démarrage du site écrivent une ligne de
  journal (la V1 ignorait les acquittements sans rien dire), et le clic répond 503.
- **Un signalement illisible est journalisé.** Un fichier présent mais qui ne se lit pas
  (JSON cassé, pas un objet, `id` différent) écrit une ligne avec la source et
  l'identifiant, jamais le contenu, et le clic répond toujours 409. La V1 répondait 409 sans
  rien dire : un signalement tronqué restait « en attente » sans que personne sache
  pourquoi. Un fichier absent ne dit rien (double clic, purge). Une erreur de lecture du
  disque (autre que « absent ») n'est pas un fichier abîmé : le clic répond 503, sans ligne
  « illisible ». `GET /api/bord` rend `null` pour les signalements, et journalise, si un seul
  fichier est sauté ; `listReports` saute, pour tous ses appelants, un fichier qui n'est pas
  un objet avec un `id` et un `status` (`null`, `[]`, `{}`) ou dont l'`id` n'est pas le nom du
  fichier (le clic ouvre `<id>.json` : il s'afficherait sans pouvoir se traiter). Une source
  est un dossier dont le nom est un slug (`[a-z0-9_-]{1,128}`, règle unique de `slug.mjs`) :
  `archive.2025` n'est ni lu par `/api/bord`, qui n'en tombe plus, ni accepté au clic
  (400 « Source inconnue »). Décisions du 7/12/2026.
- **Une cible affichée avec son bouton est une cible que le clic accepte** (7/12/2026). Une
  seule règle, `cibleValide` (`actions.mjs`), sert trois fois : le validateur du résumé, le
  clic (`cibleProposee`) et le magasin des clics. Un lien mort « retirable » dont l'adresse ne
  passe pas (sans schéma, `ftp:`, caractère de contrôle) est gardé en texte mais perd son
  bouton (`retirable` passe à `false`) : l'adresse vient du corpus, et refuser le résumé
  figerait tout le tableau de bord. Un épisode « à faire » dont le guid ne passe pas est
  refusé avec le résumé (le bouton ne peut pas être retiré sans changer l'état). La V1
  affichait le bouton, et le clic répondait 400. Le clic d'une cible que le résumé ne propose
  pas répond 409, qu'elle soit absente du résumé ou de forme refusée.
- **Une fausse clé a la réponse d'une adresse inconnue**, pour les deux `POST` :
  même statut, même type, même corps (le 503 d'avant la bascule, puis la page 404 du site).
  Deux traits diffèrent encore, déjà en V1 : l'en-tête `Connection: close`, et, pour le
  clic, le temps de réponse : la clé se trouve dans le corps, lu (5 s au plus) avant le 404.
  raccourci (7/12/2026) : le temps de réponse de `POST /bord/action` reconnaît donc l'adresse ;
  c'est admis, car elle figure de toute façon dans le code de la V1, public, et le secret
  protégé est la clé, pas l'adresse ; à revoir si l'adresse devait rester secrète. La V1
  faisait la même chose mais sans le dire ni le jouer ; la V2 prouve par un test sur de vrais
  gestionnaires que la réponse est la même.
- **`GET /api/bord` répond comme `/audience`** sans la bonne clé : 404, texte « Page
  introuvable », avant comme après la bascule, même pour une autre méthode que `GET`. Cette
  réponse se distingue d'une adresse inconnue, comme celle de `/audience` aujourd'hui : c'est
  une pratique existante, pas une fuite nouvelle. Un test compare les deux réponses.

## Écarté

- **Une clé à part pour le tableau de bord** (BV-Q3 B) : plus étanche si l'une fuit, mais un
  secret de plus à remplir et à ranger.
- **Une forme nouvelle pour les fichiers et les adresses** (BV-Q2 B) : les clics en cours
  seraient perdus le jour J.
- **Un 500 pour toute panne**, comme en V1 : la chaîne ne saurait pas qu'un renvoi peut
  réussir.
- **Prendre `Origin: null` pour une origine valide** : refusé ; les pages `/bord` sont
  servies avec `Referrer-Policy: same-origin`, sous lequel le navigateur envoie le vrai
  `Origin`.

## Limites

- **Une clé fausse de la chaîne ressemble à une panne** avant la bascule : 503, comme une
  panne du disque. Après la bascule, c'est une 404. Un 503 qui dure plusieurs envois devra
  remonter en alerte du côté de la chaîne (reprise de l'envoi, BV-4).
- **La page 404 d'Astro construit, sur un `POST` au corps déjà lu**, n'est vue par aucun
  test du serveur (un faux Astro la remplace) : le passage d'essai des pages `/bord` la vérifie.
- **Le magasin des clics est un fichier relu et réécrit en entier, sans verrou** : un seul
  processus Node sert le site, et les clics sont rares. 200 actions au plus ; seule la purge
  des actions acquittées depuis plus de 90 jours libère de la place.
- **Aucun verrou entre le site et `tools/manage_reports.py`** sur un signalement : la fenêtre
  est de quelques millisecondes.
