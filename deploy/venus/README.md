# La chaîne automatique sur venus

Un épisode d'*Un bon moment* sort sur YouTube le dimanche à 10 h. Sans que le Mac ni
aucun portable ne soit allumé, venus :

1. **détecte** la vidéo sur la chaîne et crée l'épisode (`yt-<id>`) ;
2. **transcrit** l'audio sur son processeur — `large-v3-turbo`, ~17 min pour 82 min ;
3. **extrait** les recos candidates, en brouillon, à partir de la transcription seule (avec `RECO_BANDEAUX=1`, la
   chaîne lit en parallèle, à l'écran, les bandeaux de la vidéo, qui complètent la transcription, puis les rapproche
   de l'audio : voir plus bas) ;
4. **réécoute** les quelques secondes d'où vient chaque citation, en soufflant à Whisper
   les noms que l'extraction a reconnus (`preciser_citations.py`) : la citation publiée
   vient telle quelle de la transcription, qui écorche les noms propres ;
5. **cale** chaque citation sur la transcription (`caler_citations.py`) : le minutage
   prend celui de la ligne où la phrase est dite — le modèle d'extraction le recopiait,
   parfois avec une minute de trop —, et un nom mal transcrit (« Camelot ») prend la
   graphie du titre ou du créateur (Kaamelott) ;
6. **prévient sur Matrix**, avec le lien de la page de validation et chaque nom rétabli
   (ancien → nouveau) : la relecture tranche, en particulier quand c'est la fiche qui
   se trompe ou quand l'invité a dit le titre français.

**Le registre des graphies** (décision R6 A du 2026-11-27, `tools/graphies.py`) : en fin de
traitement d'un épisode, après la réécoute et le calage des citations (sinon leurs corrections
automatiques passeraient pour des corrections de relecture), la chaîne garde le brouillon de chaque
reco encore à relire ; un nouveau passage l'écrase tant que la reco n'est pas relue. La publication
d'un épisode relu compare ce brouillon à la version validée : chaque nom propre corrigé
(« Hilleret » → « Hillairet ») entre au registre, `tools/output/graphies/registre.json`, hors de
Git. Les petits mots courants (« Le » → « Les ») n'y entrent pas, et un brouillon d'un autre épisode
(identifiant de reco réutilisé) est ignoré. Aux épisodes suivants, la page de validation affiche
« Graphie déjà corrigée » dans l'encadré « À vérifier » quand la forme fautive revient, tant que la
reco n'est pas validée et que la bonne graphie n'est dans aucun de ses champs. Elle ne fait que
proposer : la correction reste à faire dans « Corriger ». Seuls les épisodes traités après la mise
en service y entrent, et une reco écartée n'y entre pas.
Rattrapage (2026-12-01) : un nom corrigé APRÈS la finalisation, par un commit de contenu direct
(S6-E11), n'entrait jamais au registre, brouillon et reco étant alors identiques. Chaque passage de
`tick.sh`, après le `git pull`, lance `python graphies.py` : il compare les brouillons gardés aux
recos actuelles du clone. Sans effet de bord au second passage ; un épisode sans brouillon (avant le
27/11, comme S6-E10) ne peut rien apprendre. Deux bornes (revue de la PR #260) : seuls les épisodes
déjà finalisés comptent (la relecture écrit « validated » dès le clic, une faute de frappe recorrigée
n'est pas une graphie de Whisper), et seulement pendant 30 jours après l'écriture du brouillon
(date du fichier ; au-delà, une fusion de fiches ou d'alias n'est plus une correction de
transcription). Un registre, un état, une reco ou un brouillon illisible, ou un fichier de reco qui
porte une autre reco que son brouillon, fait sortir `python graphies.py` en code 1 : `tick.sh` le note au lieu de dire « 0 nouveauté ».

La relecture reste humaine : la page de validation est le serveur de relecture
habituel, sur `http://<adresse-locale>:8000` depuis le réseau local, ou
`http://<adresse-vpn>:8000` par le VPN (adresses de la machine, gardées hors du dépôt).

⚠️ **Elle n'a aucune authentification.** Jusqu'au 2026-10-02 elle n'écoutait que sur
l'adresse du VPN ; elle écoute désormais sur toutes les interfaces, et seul ufw la
protège — port 8000 autorisé depuis la plage du réseau local et celle du VPN, Internet exclu
par le refus par défaut. Tout appareil du Wi-Fi peut donc modifier le corpus. Pour
refermer sans perdre l'accès local : exiger une clé dans l'URL et répondre 404 sans
elle, comme le fait déjà `/audience` (`src/lib/audience/`).

**La garde des hôtes** (tableau de bord, 28/11/2026, `tools/review_handler_base.py`) ferme
le « DNS rebinding » : une page piégée qui parle au serveur sous son propre nom de domaine
reçoit un 403, en lecture comme en écriture. Sont admis une adresse IP littérale, un nom en
`.local`, `localhost`, l'hôte de `RECO_REVIEW_URL` et les noms de `RECO_REVIEW_HOTES`.
`RECO_REVIEW_URL` et `RECO_REVIEW_HOTES` ne comptent qu'en mode réseau local (`ALLOW_LAN`) :
en mode local strict, seuls `localhost` et le bouclage passent, quoi que disent ces deux
variables. Un signet sous un autre nom recevrait « Forbidden » : ajouter ce nom à `RECO_REVIEW_HOTES`, puis
`docker compose up -d --force-recreate review` sous le verrou du tick. Chaque refus est
journalisé avec le `Host` reçu. Un moniteur HTTP qui appellerait la page par un nom de
conteneur serait refusé de même.

Juste après l'extraction, le même passage **cherche les liens** des brouillons
(`chercher-liens`, cf. `tools/liens_avant_relecture.py`) avec les passes de la
finalisation, sans arrêter la page de validation : chaque carte montre ensuite ses
liens, et un lien faux se retire d'un clic (son URL est notée dans `linksRejected`
et ne revient plus). Un message Matrix dit combien de liens ont été trouvés.

Une fois l'épisode relu de bout en bout (plus aucune reco en brouillon), le passage
suivant le **finalise** : liens d'écoute posés par `enrich_music_links` — qui n'écrit
une URL que si Deezer, Apple Music, Spotify ou Qobuz corrobore titre ET artiste, et
dont la passe Qobuz se coupe par `RECO_QOBUZ=0` (voir plus bas) —, fiches « où regarder »
des films et séries par `enrich_tmdb` (clé `TMDB_API_KEY` dans `.env` ; si elle manque
ou si TMDB répond mal, l'épisode est finalisé quand même et le message le signale ;
une plateforme sans recherche publique ou disparue — Orange VOD et SFR Play depuis le
2026-11-13, HBO Max depuis le 2026-12-07 (« MAX A » : sa page de titre se pose à la
main dans les `links` de la reco ; les fiches d'œuvre déjà publiées la gardent dans
leur `watchProviders`, avec la même adresse que la reco, sinon la page de l'œuvre
montre deux boutons) — ne reçoit aucun bouton, et deux offres qui mènent à la même recherche
n'en reçoivent qu'un, cf. `tools/tmdb_providers.py`),
puis conversion en œuvres et mentions par `publier_episode.py`, et un message Matrix
qui liste **ce qui reste à faire à la main**, reco par reco. Ce qui demande un jugement
(homonymes, livres, jeux, associations, vidéos, sites officiels) n'est jamais deviné.

Le passage suivant **publie** : il commite les fichiers de l'épisode, les pousse sur une
branche `contenu/<guid>` et ouvre la PR (voir plus bas). Il ne reste donc qu'un clic :
fusionner. `migrate_reco_to_item_mention.py`, lui, ne doit jamais être lancé — il
réécrit tout le corpus.

## Publication : ce que venus pousse, et comment

Une **clé de dépôt** ed25519 (`~/.ssh/reco_deploy`, droits 600) est déclarée en écriture
sur ce dépôt seul. Le clone s'en sert par son `core.sshCommand`, et le compose la monte
dans le conteneur **en lecture seule, au même chemin absolu** — c'est ce qui rend la
configuration valable des deux côtés. Son homologue publique est déposée sur GitHub ;
la partie privée n'a jamais quitté venus.

La séquence évite un piège : le clone est sur `main`, et `tick.sh` fait `git pull
--ff-only` à chaque passage. Un commit laissé sur `main` en local ferait échouer ce pull
dès la fusion de la PR.

1. `git add` des seuls fichiers de l'épisode — épisode, recos, mentions, œuvres, et ses
   vignettes (`public/vignettes/`), téléchargées juste avant par
   `tools/vignettes_episodes.py`. Une vignette introuvable ne bloque pas la publication :
   la carte s'affiche alors sans image (ADR 0052) ;
2. commit, puis poussée sur `contenu/<guid>` ;
3. **vérification** que la branche distante porte bien ce commit ;
4. alors seulement, `main` revient sur `origin/main` (`reset --mixed`, jamais `--hard`,
   qui emporterait une validation en cours) et les copies locales des fichiers poussés
   sont retirées : la fusion de la PR les ramènera, suivies par git.

Rien n'est retiré si la poussée échoue. L'étape refuse par ailleurs de travailler si une
reco est encore en brouillon, ou si le clone porte la moindre modification étrangère à
l'épisode — jamais emporter le travail de quelqu'un d'autre dans un commit.

**Conséquence à connaître** : entre la poussée et la fusion, l'épisode n'apparaît plus
sur la page de validation. Sa relecture est terminée à ce stade, et le message Matrix le
rappelle.

### Ouvrir la PR automatiquement : `RECO_GITHUB_TOKEN`

Une clé de dépôt permet de pousser, pas d'ouvrir une PR : cela passe par l'API. Sans
jeton, tout fonctionne et le message Matrix porte le **lien de comparaison**, qui ouvre
le formulaire prérempli — un clic de plus. Avec un jeton, la PR est ouverte et le message
porte son adresse.

Le créer sur GitHub → *Settings* → *Developer settings* → *Personal access tokens* →
*Fine-grained tokens*, en le restreignant au seul dépôt `Reco` et à la seule permission
**Pull requests : Read and write**. Puis l'ajouter au `.env` : `RECO_GITHUB_TOKEN=…`.
Aucune autre permission n'est nécessaire : la poussée passe par la clé, pas par le jeton.

## Lire les bandeaux de l'écran : `RECO_BANDEAUX=1`

Décision « BV1 B », 1/12/2026 (« Tu peux ajouter la lecture des bandeaux à la v1 aussi ? »). Les
bandeaux roses qu'*Un bon moment* affiche à l'écran (le titre d'une œuvre citée) sont un
**complément** de la transcription, jamais un remplacement : c'est la même lecture que dans la V2.
Dans la V1, fusionner met en service (le passage tire `main`) : tout ce qui se voit passe donc par
un interrupteur.

Le 1/12/2026 à 19 h 38, au vu du schéma de la chaîne, Étienne a demandé : « C'est encore du séquentiel,
non ? ». Il a répondu « R1 A » : **l'extraction de l'audio n'attend plus jamais les bandeaux**, et le
rapprochement des bandeaux avec l'audio, réécoute comprise, est une **étape à part**, lancée à chaque
passage dès que l'audio et les bandeaux d'un épisode sont là, lecture à la main comprise. Le 4/12/2026,
Étienne a demandé que la lecture se fasse **vraiment en parallèle de la transcription** : elle part, détachée,
juste après la détection, et le passage continue sans l'attendre. L'ordre d'un passage : détecter, lancer
`lire-bandeaux` en fond, transcrire, extraire, `rapprocher`, chercher les liens, finaliser.

- **L'interrupteur** : `RECO_BANDEAUX=1` dans le `.env`. Coupé par défaut (absent, vide ou toute
  autre valeur) : les étapes `lire-bandeaux` et `rapprocher` ne partent pas, l'extraction n'inscrit rien
  et n'attend rien, et sa consigne reste celle d'avant, à l'octet près. Seule la valeur `1` l'active.
- **Ce qu'il active** :
  1. **l'étape** `lire-bandeaux`, **indépendante de l'extraction** : lancée en fond dès la détection, et
     jamais attendue. Elle télécharge la
     vidéo, lit les bandeaux (environ une minute au rejeu du 1/12/2026 : 53 à 58 s par épisode) et écrit `tools/output/bandeaux/<source>/<guid>.json`,
     hors de Git, comme les transcriptions. Elle lit chaque épisode `yt-…` détecté avec sa vidéo, tant que la chaîne
     le suit (pas finalisé, pas encore extrait ou inscrit au rapprochement). L'extraction n'inscrit au
     rapprochement qu'un épisode transcrit depuis YouTube : les bandeaux sont minutés sur la vidéo, et une
     transcription Acast, sans décalage connu avec elle, ne s'y rapproche jamais (revue de la PR #280, 6/12/2026).
     Elle lit chaque bandeau par ses deux cadres (le titre en rouge, l'accès en violet), recadrés dans
     la couleur de l'image, avec un repli `--psm 13` pour un mot seul ; elle écarte le code
     promotionnel (rejeu du 1/12/2026 : 73 titres exacts sur 77, puis 31 sur 37 sur deux épisodes
     neufs, aucun titre faux, aucun manqué ; détail dans `tools/README.md`). Un accès que rien n'explique (ni
     bandeau, ni promotion, ni personne) est écrit au journal du passage : « Bandeaux de `<guid>` :
     N seconde(s) lue(s) dont l'accès est inconnu : … ». Les images de travail (356 Ko la seconde,
     en couleur) restent dans le dossier temporaire du conteneur, jamais sous `output/` ;
  2. **l'étape `rapprocher`, la réécoute de l'audio autour des bandeaux sans carte** : le modèle de l'extraction
     complète ne reçoit jamais les bandeaux (elle ne dépend pas des bandeaux, `prompt_version`
     `recos-extraction-v3`, `docs/workflow-metrics.md`). L'audio et l'écran sont lus en parallèle (décision du
     1/12/2026), et un bandeau sans carte est réécouté dans l'audio, jamais transformé en carte d'après son
     texte. À chaque passage, pour chaque épisode extrait et inscrit dont les bandeaux sont lus, la chaîne relit
     l'audio autour de chaque bandeau libre qu'elle n'a **jamais vu** (quelques appels de 10 à 30 s sous le verrou,
     jusqu'à 2 min de plus par épisode, la page de validation arrêtée) et crée en brouillon une
     carte par œuvre que l'audio dit. Elle ne touche jamais une carte de l'audio, et le bandeau sans œuvre
     reste dans la liste (point 3) ;
  3. **la liste** des bandeaux libres et du bruit, en tête de l'épisode dans la relecture, et **la section
     « Rappels à l'écran »** (sans bouton) des bandeaux qui rappellent une œuvre déjà là ;
  4. **le bouton** « Créer la carte » de cette liste (un brouillon rempli depuis le fichier lu ; la
     route refuse tant que l'interrupteur est coupé, et refuse un bandeau déjà fondu dans une carte ou
     rappelé) ;
  5. **le signal** « Écran : … » dans « À vérifier » d'une carte dont le titre diffère de celui du
     bandeau fondu, que l'accueil et la liste comptent.

  La relecture lit l'interrupteur dans l'environnement du service : après un changement du `.env`,
  `docker compose up -d --force-recreate review`, sous le verrou du passage.
- **Les bornes de la lecture** : l'étape est coupée à **10 min** (`timeout`, puis `docker stop` sur le conteneur,
  qui porte un nom propre au passage, `reco-bandeaux-<n° du passage>`, parce que le service a déjà
  son `container_name`). **Une seule lecture à la fois** : la lecture détachée garde le verrou
  `/tmp/reco-bandeaux.lock` jusqu'à sa fin, et un passage qui le trouve pris écrit « lecture des bandeaux
  encore en cours » et ne relance rien ; elle lâche celui du passage, pour que le suivant ne l'attende pas.
  Piège de `dash` (le `sh` de venus) : la lecture part d'un sous-shell qui ferme ce verrou par `exec 9>&-`.
  Écrit `fonction 9>&- &`, le sous-shell en gardait une copie, et tant que la lecture tournait, chaque passage
  sortait sans rien faire ni rien noter (vu par la CI de la PR #280, 6/12/2026).
  Sa sortie va dans `logs/bandeaux-<mois>.log`, et son code de sortie dans `lire-bandeaux.code`, à côté des
  fichiers du tableau de bord : le passage suivant le lit sous le verrou, note `echec lire-bandeaux` s'il
  n'est pas 0, puis l'efface. Le passage, lui, continue toujours. La sonde
  `a-lire-bandeaux` répond 0 (un épisode à lire) ou 3 (rien à lire, ou interrupteur coupé) ; tout
  autre code est un échec noté `echec a-lire-bandeaux`, et la chaîne continue : 1 est ce que rend
  `docker compose run` quand le démon ne répond pas, 2 une panne de la sonde. Le passage ne lit qu'un
  épisode à la fois, celui sans échec d'abord, puis le moins essayé ; l'étape ne réécrit pas
  l'état de la chaîne : lancée à la main pendant un passage, elle ne corrompt rien et n'efface rien de ce que le
  passage y écrit. Mais ne pas lancer la lecture d'un épisode que le passage est en train de lire : deux lectures
  du même fichier comptent ses essais deux fois, et le troisième essai donne « sans ».
  **L'extraction n'attend jamais la lecture**, quelle que soit la panne (Docker refusé, image absente) :
  l'épisode est extrait comme d'habitude, et sa lecture se reprend au passage suivant, trois essais au plus, tant que
  la chaîne le suit. Le tableau de bord dit, sous l'épisode, « Bandeaux de l'écran à lire » et pourquoi (fichier
  absent, ou à reprendre après *n* essais). Quand la chaîne ne suit plus l'épisode (finalisé, ou extrait sans
  inscription), la relecture de l'épisode dit « lecture abandonnée » avec le renvoi à « Relire un épisode »
  ci-dessous, au lieu de « à reprendre » (pour un épisode finalisé, la seule commande `lire-bandeaux --guid` : aucune
  carte ne lui sera créée) ; un état de la chaîne illisible ne promet rien (« suivi inconnu ») ; un fichier absent (épisode d'avant la mise en service, transcription
  effacée) ne dit rien.
- **Les bornes du rapprochement** : la sonde `a-rapprocher` répond 0 (un appel ou une écriture à faire), 3 (rien à
  faire, ou interrupteur coupé) ou 2 (une fiche de la source est illisible, ou un épisode est inconnu sans autre travail : elle ne
  lance alors pas l'étape ; un épisode inconnu est dit une fois au message quand l'étape tourne pour un autre) ; tout autre code est un échec noté `echec a-rapprocher`, et la chaîne continue. Sur 0, le
  passage arrête la page de validation (`docker compose stop review`), lance `rapprocher` sous le verrou de la chaîne,
  puis relance la page ; un échec est noté `echec rapprocher`. Aucune borne de durée, comme pour l'extraction : un appel
  qui pend garde la page arrêtée. Par bandeau : **3 essais au plus, une heure entre deux essais**, puis l'abandon. Un
  verrou tenu (la page de validation en cours d'écriture) n'écrit rien et ne compte aucun essai : le message dit que le
  rapprochement est repoussé, et le passage suivant le reprend. Une panne d'épisode avant toute écriture (clé du modèle
  absente, disque refusé) ne compte aucun essai non plus : l'épisode attend une heure, pour que la page ne s'arrête pas
  à chaque passage. Un geste d'Étienne (supprimer, fusionner ou renommer
  une carte, créer puis supprimer une carte de bandeau) ne relance jamais d'appel : un bandeau vu n'est plus redemandé.
  Les épisodes **relus, finalisés ou publiés ne reçoivent aucun brouillon**, et **seuls les épisodes inscrits** sont
  rapprochés : aucun ancien épisode ne l'est à l'allumage de l'interrupteur.
- **Les messages** : le jour d'un épisode, deux messages sur Matrix. Celui de l'extraction est celui d'avant les
  bandeaux. Celui de l'écran, « 🖥️ *titre* : réécoute autour des bandeaux de l'écran », part par épisode seulement s'il a
  quelque chose à dire (une carte créée, même reprise sans appel, un bandeau sans œuvre, une cause, un abandon ou la
  marque mise de côté) ; il dit les cartes retrouvées à l'audio, les
  bandeaux restés sans œuvre, la cause d'un échec (au premier essai seulement), l'abandon après 3 essais, puis le lien de
  l'épisode. Si l'inscription de l'épisode au rapprochement échoue, l'épisode n'est pas extrait : « Extraction impossible
  … inscription au rapprochement refusée », une fois, code 1. Les liens des cartes retrouvées sont cherchés dans le même
  passage : `chercher-liens` suit `rapprocher`, et quand les liens de l'épisode ont déjà été cherchés, `rapprocher`
  cherche ceux de ses seules cartes, sans toucher aux brouillons de l'audio.
- **Relire un épisode** : effacer son fichier, puis lancer, sans l'interrupteur s'il est coupé :

  ```sh
  docker compose run --rm pipeline python traiter_nouveaux_episodes.py \
    --source un-bon-moment lire-bandeaux --guid <guid>
  ```

  `--guid` passe outre l'interrupteur et « pas encore extrait ». Pour la mesure au banc :
  `tools/README.md`. Au passage suivant, `rapprocher` demande les bandeaux **neufs** du fichier relu (début, fin,
  titre ou accès différents) et jamais ceux qu'il a déjà vus.

  Rien ne relit seul un fichier déjà écrit : il ne dit pas par quelle méthode il a été lu, et les
  épisodes lus avant le 1/12/2026 le sont par l'ancienne (la bande entière, en gris). Pour les relire
  par les cadres, effacer le fichier de chacun puis lancer la commande ci-dessus, sous le verrou du
  passage (jamais pendant que le passage lit ce même épisode). Une carte déjà faite d'un ancien
  bandeau peut ne plus couvrir le titre relu : relever les cartes de l'épisode avant de le relire.
  L'image Docker ne change pas : Tesseract et ses langues y sont déjà.
- **Forcer une nouvelle réécoute** (rare, parce qu'un bandeau vu n'est jamais redemandé de lui-même, même si sa
  carte a été supprimée) : arrêter la page, effacer la marque de l'épisode,
  `tools/output/rapprochement/<source>/<guid>.json` (le guid passé par `common.slugify`), puis lancer
  `rapprocher --guid`, qui la recrée vide : tous les bandeaux de l'épisode sont alors jamais vus. Une marque effacée
  sans cette commande désinscrit l'épisode : il n'est plus rapproché. Une transcription changée remet de même la marque
  à zéro.

  ```sh
  docker compose stop review
  docker compose run --rm pipeline python traiter_nouveaux_episodes.py \
    --source un-bon-moment rapprocher --guid <guid>
  docker compose start review
  ```

- **Inscrire un ancien épisode** (extrait avant la mise en service, ou avant que l'interrupteur soit mis : aucun n'est
  rapproché à l'allumage) : même commande, page arrêtée et interrupteur mis. `rapprocher --guid` l'inscrit, puis le
  rapproche tout de suite si son fichier de bandeaux est `lu` (sinon, lire d'abord le fichier avec `lire-bandeaux
  --guid` : l'épisode inscrit est suivi, le passage le rapproche ensuite). Il **refuse**, en disant pourquoi au journal,
  si l'interrupteur est coupé, si l'épisode est inconnu ou pas encore extrait, déjà finalisé ou publié, ou relu de bout
  en bout : la chaîne ne crée aucun brouillon sur un épisode relu.
- **Une carte supprimée avant la lecture** : si Étienne supprime une carte de l'audio avant que les bandeaux de
  l'épisode aient été lus et rapprochés une première fois (lecture tardive), le bandeau qui la couvrait est alors
  libre, et le premier rapprochement peut recréer une carte. C'est rare : d'ordinaire l'extraction, la lecture et
  le rapprochement ont lieu au même passage. Une fois vu, un bandeau n'est plus jamais redemandé.
- **Une panne des cartes** : si leur création échoue, le journal et le message de la chaîne disent pourquoi, l'épisode
  reste extrait et relisible, et la liste de la relecture propose ses bandeaux. Le passage dû suivant, au bout d'une
  heure, refait la seule création, sans nouvel appel. La création relit toutes les fiches de la
  source pour chaque carte créée, et la sonde `a-rapprocher` lit les fiches de la source et la transcription de chaque
  épisode rapprochable à chaque passage : à mesurer au premier passage.
- **Ce qui change même interrupteur coupé** : deux sondes de plus par passage (`a-lire-bandeaux` et `a-rapprocher` :
  chacune un conteneur de quelques secondes, qui répond 3), l'image qui gagne Tesseract, la route « Créer la carte »
  qui refuse, et un fichier JSON qui n'est pas en UTF-8 qui est réécrit au lieu de faire échouer l'écriture. L'étape
  `rapprocher` ne fait rien (code 0), l'extraction n'inscrit rien, n'attend rien, et son message est celui d'avant. Les
  marques déjà écrites restent, inactives, et reprennent quand on rallume.
- **Les contrôles de l'image** : voir « Opérations courantes » ; en particulier
  `tesseract --list-langs`, qui doit lister `eng` et `fra`.
- **Le retour arrière** : retirer la ligne `RECO_BANDEAUX` du `.env`, puis recréer `review` (la
  commande ci-dessus). Les fichiers déjà lus et les marques restent, invisibles. Pour l'image elle-même, remettre
  l'ancienne : `docker tag reco-atelier:2026-11-14-pillow13 reco-atelier:2026-12-01-bandeaux` (sans
  `build`), puis un commit qui remet l'ancienne étiquette dans `compose.yml`.

## Relancer la recherche de liens à la sortie d'une œuvre : `RECO_SORTIES_ANNONCEES=1`

Décision « R4 B », 27/11/2026. Quand l'éditeur note une **date de sortie annoncée**
(`releaseDate`) sur une reco, par exemple un album pas encore publié, les liens d'écoute
n'existent pas encore au moment de la publication. L'étape `tools/sorties_annoncees.py`
les cherche donc après coup, sans que personne y pense.

- **Quand** : une fois par jour, au premier passage de `tick.sh` après 6 h à Paris, du jour
  de la sortie à J+30. Inerte sans `RECO_SORTIES_ANNONCEES=1` dans le `.env` : la
  retirer la coupe au passage suivant, sans commit. L'état (jours traités, relances,
  propositions) est dans `tools/output/pipeline/sorties-annoncees.json`.
- **Comment** : les passes de recherche tournent sur une **copie d'`origin/main`**, dans un
  dossier à part (`tools/branche_de_contenu.py`). Le clone vivant n'est jamais écrit, ni son
  `HEAD`, ni son index : la page de validation peut rester ouverte, et un fichier que
  l'éditeur vient de sauvegarder ne risque rien. C'est la seconde façon de pousser, à côté
  de `publication.py` (qui, lui, commite dans le clone). Même clé de dépôt, même jeton
  `RECO_GITHUB_TOKEN` (sans lui, le message porte le lien de comparaison).
- **Ce que voit l'éditeur** :
  - une PR `contenu/sorties-AAAA-MM-JJ` (`-2`, `-3`… si le nom est pris), une seule par jour
    pour toutes les recos, qu'il n'a qu'à fusionner ;
  - un message Matrix 🗓️ « liens trouvés après sa sortie du … » par reco ;
  - un message ⏳ « sortie annoncée, aucun lien trouvé en … » quand la recherche a déjà été
    faite, sans résultat (une seule fois par reco) ;
  - un message ⚠️ quand une reco est sautée parce que l'éditeur l'a modifiée dans le clone
    (sa PR de liens ferait échouer le `pull`), quand une passe tombe en panne, ou quand la
    publication échoue. Chaque panne n'est signalée qu'une fois.
- **Ce qu'elle ne refait jamais** : un lien retiré à la relecture (`linksRejected`) ne revient
  pas, et une adresse ou un identifiant (`externalIds`) déjà proposés par une PR, même
  refermée, ne sont pas reproposés. Tant qu'une PR de liens attend, la reco est sautée.
  Une PR **n'attend plus** (tour 1 de revue, PR #227) dès que ses adresses figurent dans la
  reco d'`origin/main` (fusion de toute sorte, squash et rebase compris) ; sinon, avec
  `RECO_GITHUB_TOKEN`, dès que GitHub la dit fermée ou fusionnée ; sans jeton, quand sa
  branche a disparu ou que son commit est dans `origin/main`. Une PR refermée sans fusion
  laisse donc la reco relançable, avec les seules adresses nouvelles. Seules les recos encore
  dans leur fenêtre sont testées, ce qui borne le nombre d'appels à GitHub.
- **Le ⏳ ne part pas** si l'éditeur a posé un lien à la main depuis la première relance (un
  lien que la reco n'avait pas ce jour-là).
- **Limites de la V1** :
  - seuls les types `album`, `musique`, `livre` et `jeu` sont servis ; les **films et les
    séries attendent** (leurs passes passent par TMDB, écartées exprès) ;
  - la relance ne va pas plus loin que la reco : **l'œuvre** (`year`, alias) et **les recos
    sœurs** de la même œuvre ne suivent pas, ni les playlists de l'épisode.
- **Essai sans rien écrire** : `docker compose run --rm -T pipeline python
  sorties_annoncees.py --apercu` affiche ce que l'étape ferait. Aucun état écrit, aucune
  branche, rien d'envoyé, et **aucun `git fetch`** (tour 1 de revue, PR #227) : il lit
  l'`origin/main` de la dernière récupération, celle du dernier passage de `tick.sh` ; il
  ignore la variable et l'heure.
- **Code de sortie** : 0, ou 1 si l'état est illisible, si une commande git échoue (`fetch`,
  lecture d'`origin/main`, `ls-remote` ; réessayé au passage suivant, le jour n'est pas
  noté) ou si la publication échoue ; `tick.sh` le journalise sans arrêter le passage.
  Une reco dont le JSON est illisible sur `origin/main` est sautée et signalée une fois (⚠️),
  elle ne fait pas échouer l'étape. Un message ⚠️ qui n'a pas pu partir sur Matrix est
  renvoyé au passage suivant.

## Le tableau de bord : sur le site, à `/bord`

Décision R2 B du 27/11/2026, puis TB-1 C du 28/11/2026 ; passé sur le site le 2026-12-01
(`docs/adr/0056-tableau-de-bord-sur-le-site.md`), et l'ancienne page `/bord` du serveur de relecture
retirée le 2026-12-02. Le tableau de bord est une page du site, à `/bord`, avec la clé de `/audience` :
elle dit en un coup d'œil ce qu'il reste à faire. La relecture, elle, répond 404 à `/bord`. Ce que la
page montre : l'ADR 0056. Ce que la chaîne lit et garde pour elle (et envoie au site, section
suivante) :

- **À faire d'abord** : les épisodes à relire, les PR de publication à fusionner (lues sur
  GitHub ; sans lecture de GitHub, l'état de la chaîne), les réseaux pas encore faits des 3
  derniers épisodes publiés, le nombre de signalements en attente, le nombre de liens morts
  du dernier rapport, les PR de liens retirés à fusionner (une ligne par PR), les PR de sorties à fusionner.
  Les signalements disent « inconnu » tant que l'audience n'est pas « à jour » (une lecture
  ratée garde les anciens chiffres, pas la ligne) ; les sorties disent « inconnu » tant que
  GitHub n'est pas lu, les liens morts tant qu'aucun contrôle du lundi n'a écrit son résumé.
- **Chaîne** : l'épisode en cours et ses étapes (détecté, transcrit, extrait, finalisé,
  publié), les erreurs en cours et les 5 derniers passages de `tick.sh`. Chaque passage note
  dans `tools/output/bord/passages.jsonl` les étapes lancées et celles en échec (200 lignes
  gardées). Les étapes suivies sont l'extraction, la recherche de liens, la finalisation, la
  publication, le commentaire YouTube et le message du dimanche ; la détection et la
  transcription n'y sont pas (elles tournent à chaque passage), ni la relance des sorties
  annoncées (`sorties_annoncees.py` n'appelle pas `lance`), donc un passage qui n'a fait
  qu'elles s'affiche « aucune étape suivie » (et non « rien de neuf », faux pour une
  transcription de 45 min). Une écriture ratée est journalisée et n'arrête pas la chaîne. L'état de la chaîne dit « en
  retard » au-delà de 2 h 30 sans passage terminé, le seuil de Kuma. Comme `tick.sh` ne note un
  passage qu'à sa fin, il écrit le début du passage dans `tools/output/bord/en-cours` dès qu'il
  tient le verrou, et l'efface en notant la fin : tant que le fichier est plus récent que le
  dernier passage noté, l'état dit « passage en cours depuis … » au lieu de « en retard ».
  Au-delà de 2 h 30, le passage est dit « bloqué » ; un fichier resté
  après une note ratée finit de même par le dire. Les échecs du dernier passage terminé
  passent avant.
- **Réseaux** : une case par réseau (Instagram, Threads, Spotify, Deezer, SensCritique,
  YouTube) et par épisode, pour les 3 derniers publiés. Seule la case du commentaire YouTube se
  coche encore dans `tools/output/bord/reseaux.json` (par un clic sur le site, appliqué par la
  chaîne) ; les autres se lisent dans `tools/data/reseaux_publies.json`. Un fichier abîmé n'est
  jamais réécrit : aucune case ne s'enregistre tant qu'il n'est pas réparé ou retiré.
- **Audience et signalements** : le site les lit lui-même ; la chaîne n'en garde un cache que pour le
  message du dimanche. Les chiffres viennent de `GET /api/bord` du site, avec `RECO_AUDIENCE_KEY`
  (ci-dessous) : la chaîne lit le cache `tools/output/bord/distant.json`, que **seul le message du
  dimanche rafraîchit** (pour l'audience : le résumé envoyé au site ne la lit pas, et plus aucun
  affichage ne la relit depuis le retrait de l'ancien `/bord`). Après une panne, les derniers chiffres
  restent, avec leur âge ; au-delà de 20 minutes, ils sont « Périmé ». Le cache de GitHub est, lui,
  rafraîchi à chaque envoi du résumé. Les signalements : le site n'envoie que les 5 derniers en attente et
  leur nombre total (`total`) ; la ligne de « À faire » compte d'après ce total, ou d'après la liste
  pour un cache qui n'a pas ce champ.
- **Sorties à venir** (28/11/2026) : titre, date et jours restants des recos validées qui sortent dans
  les 30 jours ; jusqu'à 30 jours après la date : « déjà sortie, en relance », « déjà sortie, pas de
  relance » ou « déjà sortie, relance : inconnu », selon ce que dit le registre des relances.
- **Système** : **Santé et versions** (la CI de `main`, le dernier déploiement, l'image de la
  chaîne selon `compose.yml`), **Coûts et modèles** (7 jours et 7 jours d'avant, modèles
  d'extraction et de secours), **Liens morts** (nombre, date du rapport et son âge, « ancien »
  au-delà de 8 jours, 10 adresses au plus) et **Graphies apprises** (les 5 plus vues). Un bloc
  qui n'a pas pu être lu dit « inconnu », jamais « aucun » ni « 0 $ ». GitHub se lit par son
  API publique : `RECO_GITHUB_TOKEN` est **facultatif** ; sans lui, les appels sont anonymes,
  environ 24 par heure sous la limite de 60 (le dernier essai en échec s'affiche : « limite de
  débit atteinte »). Le résumé des liens morts, `tools/output/bord/liens.json`, est écrit par
  le contrôle du lundi (`verifier_liens.sh`, vu par `review` dans le même dépôt monté) : avant le
  premier lundi suivant la mise en service, le bloc dit « inconnu ».

### Le tableau de bord du site : ce que la chaîne envoie et ce qu'elle reçoit

Décision du 2026-12-01 (« tableau de bord sur le site »). Le site ne peut pas joindre la machine de la chaîne :
c'est elle qui lui poste, à chaque passage, un résumé de ce qu'elle seule sait, et qui prend, dans la
réponse, les clics de l'éditeur. Trois étapes de `tick.sh` y travaillent. Chacune tourne dans un conteneur
`pipeline` jetable, est bornée en temps (`timeout`, puis arrêt du conteneur sur 124 ou 137), n'écrit que sous
`tools/output/bord/` (ou `RECO_BORD_DIR`) et ne prend ni le verrou du corpus ni l'arrêt de la page de relecture.
Le détail des modules : `tools/README.md`.

| Étape (ordre dans `tick.sh`) | Quand | Codes | Fichiers d'état | Sans `RECO_AUDIENCE_KEY` |
|---|---|---|---|---|
| Sorties TMDB : `sorties_tmdb.py`, après la relance des sorties annoncées ; borne `RECO_SORTIES_BORNE` (300 s) | à chaque passage, mais ne travaille qu'une fois par jour, au premier passage après 6 h (Paris) ; 300 appels TMDB au plus | 0 fait ou rien à faire ; 1 toutes les fiches en échec ou fichier illisible (jamais écrasé) ; 3 `TMDB_API_KEY` absente (pas un échec : rien n'est noté). Tout autre code non nul est noté `sorties-tmdb` sur le passage ; une échéance interne de 240 s écrit ce qui est fait et laisse le reste au passage suivant | `sorties.json` : sorties de 7 jours avant à 60 jours après, nombre de fiches non vérifiées, mémoire du passage d'avant | inchangé : elle ne se sert que de `TMDB_API_KEY` ; le résumé relit le fichier |
| Envoi du résumé : `bord_envoi.py`, après `noter_passage` pour que le résumé compte le passage ; borne `RECO_BORD_ENVOI_BORNE` (300 s) | à chaque passage | 0 envoyé (ou « déjà reçu ») ; 3 clé absente ; 1 le reste, dit dans `envoi.json` | `envoi.json` (issue du dernier envoi, redite au résumé suivant) ; `actions-recues.json` (clics reçus : 200 au plus, purgés à 90 jours) | code 3 aussitôt : aucun appel, rien lu, rien écrit |
| Application des clics : `bord_actions.py`, juste après l'envoi, même si l'envoi a échoué ; borne `RECO_BORD_ACTIONS_BORNE` (300 s) | à chaque passage | 0 clics décidés ou remis ; 3 aucun clic à faire ; 1 panne qui en laisse à faire (fichier ou état de la chaîne illisible, case YouTube non écrite, git, poussée) | `actions-recues.json` : chaque clic reçoit son issue (`appliquee`, `pr-ouverte`, `refusee`, avec sa raison), dite au site par le résumé du passage suivant | aucun clic ne se reçoit : code 3 tant que le fichier n'existe pas |

- **Les échecs** de l'envoi et des clics ne se disent qu'au journal du mois : `passages.jsonl` est déjà écrit.
  Celui des sorties TMDB est noté sur le passage.
- **Les clics** : la case du commentaire YouTube se coche (`reseaux.json`). Un lien mort se retire des `links` de
  chaque reco que la liste des liens morts de la chaîne (`liens.json`) cite, sur une branche
  `contenu/liens-retires-<instant>` poussée depuis une copie d'`origin/main`, jamais depuis le clone vivant ; une
  seule branche par passage. La clé de `/audience` suffit à forger un résumé : un lien que cette liste ne cite pas
  est refusé. Un lien posé à la main (`customLinks`) ou venu de TMDB (`watchProviders`) n'est pas proposé au
  retrait. Une reco que l'éditeur a modifiée dans le clone attend le passage suivant.
- **La PR des liens retirés** s'ouvre par l'API GitHub avec `RECO_GITHUB_TOKEN` ; sans lui, la branche est poussée
  et le clic dit « branche poussée, PR à ouvrir ». Une fois ouverte, elle donne la ligne « fusionner la PR des
  liens retirés » dans « À faire d'abord » et dans le message du dimanche, une ligne par PR. Le lien n'est
  retiré du site qu'à la fusion.
- **Ce que le résumé ne porte pas** : aucune adresse, aucun nom de machine, aucun chemin ; le site refuse ces
  formes. Les phrases d'issue sont fixes, jamais un texte reçu du site.
- **À la main** : `docker compose run --rm -T pipeline python bord_envoi.py --source un-bon-moment` (de même
  `bord_actions.py` et `sorties_tmdb.py`). La clé n'est jamais écrite dans une commande : elle vient du `.env`.

`RECO_BORD_DIR` déplace le dossier du tableau de bord pour les essais : ne pas la poser dans le `.env`.
`tick.sh` ne l'y lit pas, et la relecture et `tick.sh` écriraient alors dans deux dossiers différents.
Ces étapes n'écrivent que dans ce dossier, jamais dans le corpus, et ne prennent aucun verrou de la chaîne.

### Le message du dimanche soir : `RECO_RAPPEL_DIMANCHE=1`

Décisions R2 B du 27/11/2026, TB-1 C et TB-2 B du 28/11/2026. Le dimanche soir, un message
dans le salon Matrix de Reco dit ce qu'il reste à faire, sans lien depuis le 2/12/2026 : le
tableau de bord est sur le site et demande sa clé, qu'un message ne porte pas. Exemple : « 🗒️ Il te reste : relire
S6·E12 (14 recos) · fusionner la PR de S6·E11 · réseaux de S6·E11 : Deezer, SensCritique · 1
signalement en attente · 3 liens morts ».

- **Quand** : le premier passage de `tick.sh` à partir de 20 h le dimanche (heure de Paris),
  donc celui de 20 h 05, ou de 22 h 05 si le premier était occupé. Pas de rattrapage le lundi.
  `tick.sh` ne lance l'étape qu'à ce moment, et `tools/rappel_dimanche.py` revérifie le jour et
  l'heure. Inerte sans `RECO_RAPPEL_DIMANCHE=1` dans le `.env`.
- **Le texte** est celui de la liste « À faire d'abord » que la chaîne envoie au tableau de bord, à
  une différence près : le résumé envoyé au site n'a pas la ligne des signalements (le site lit les
  siens), le message du dimanche la garde (« 1 signalement en attente »). Le script relit
  lui-même l'audience et GitHub avant d'écrire, et c'est le seul qui rafraîchit l'audience : une source qui ne répond pas donne « inconnu
  (données du jj/mm) », jamais un silence ; un bloc en panne alors que sa source répond dit
  seulement « inconnu ». Si toutes les lignes sont « inconnu », le message part quand même,
  sous la forme « 🗒️ Rien de sûr cette semaine : réseaux : inconnu · … » (se taire se lirait
  « rien à faire »). Seule une liste vide ne dit rien.
- **Une fois par semaine** : `tools/output/bord/rappel.json` garde la semaine ISO envoyée.
  Rien à dire, ou un envoi raté : la semaine n'est pas marquée, le passage suivant revérifie.
- **Code de sortie** : 0, ou 1 si `rappel.json` est illisible (rien n'est envoyé ni écrit : le
  réparer ou le retirer), si Matrix n'est pas configuré ou refuse le message, ou si l'état ne
  s'écrit pas (le message repartira). `tick.sh` le note comme échec `rappel-dimanche` sans arrêter
  le passage.
- **Essai** : `docker compose run --rm -T pipeline python rappel_dimanche.py --apercu` affiche
  le message à partir du cache, sans appel réseau, sans envoi ni écriture, quel que soit le
  jour, l'heure ou l'interrupteur.

## Où sont les choses

| Chemin sur venus | Rôle | Sauvegardé |
|---|---|---|
| `~/docker/reco/compose.yml` | lien vers `depot/deploy/venus/compose.yml` | oui |
| `~/docker/reco/.env` | clés (droits 600) | oui |
| `~/docker/reco/depot/` | clone du dépôt ; `tools/output/` y garde transcriptions et états | oui |
| `~/docker/reco/logs/tick-AAAA-MM.log` | journal des passages | oui |
| `~/docker/reco/depot/tools/output/bord/` | tableau de bord : `passages.jsonl` (200 derniers passages) et `en-cours` (début du passage qui tourne), écrits par `tick.sh`, `reseaux.json` (cases cochées), `distant.json` (dernières lectures de l'audience et de GitHub), `liens.json` (résumé du contrôle des liens du lundi) | oui |
| `~/.cache/reco/` | modèle Whisper (1,6 Go), caches yt-dlp — se retéléchargent | **non**, volontairement |
| `~/.ssh/reco_deploy` | clé de dépôt (écriture sur ce dépôt seul), droits 600 | **non** : la sauvegarde ne couvre que `~/docker`. Une clé perdue se régénère et se redéclare sur GitHub |

## Le `.env`

```
ANTHROPIC_API_KEY=…            # extraction ; sans elle, la chaîne s'arrête après la transcription et le signale
RECO_MATRIX_HOMESERVER=…       # les trois mêmes valeurs que les secrets GitHub de la veille RSS
RECO_MATRIX_TOKEN=…
RECO_MATRIX_ROOM=…
RECO_REVIEW_URL=http://<adresse-locale>:8000   # adresse mise dans les liens Matrix ; celle du VPN marche aussi
TMDB_API_KEY=…                 # « où regarder » des films et séries, et sorties à venir du tableau de bord ; absente, l'épisode est finalisé quand même
SPOTIFY_CLIENT_ID=…            # liens Spotify ; absents, le rapport dit « no-credentials » et non « aucun lien »
SPOTIFY_CLIENT_SECRET=…
RECO_SPOTIFY=0                 # sans Premium, l'API répond 403 : liens posés à la publication (docs/reseaux-episode.md)
RECO_GITHUB_TOKEN=…            # ouvre la PR de publication ; absent, le message porte le lien de comparaison ; la chaîne lit GitHub sans lui (appels anonymes, 60 par heure)
RECO_SORTIES_ANNONCEES=1       # relance quotidienne des liens à la sortie annoncée ; absent, l'étape ne fait rien
RECO_BANDEAUX=1                # bandeaux de l'écran (lecture, rapprochement, cartes, liste, rappels, signal) ; absent, rien ne change
RECO_RAPPEL_DIMANCHE=1        # message Matrix du dimanche soir à partir de 20 h ; absent, l'étape ne fait rien
RECO_KUMA_PUSH_URL=…           # moniteur « push » Uptime Kuma ; absent, aucun ping n'est envoyé
RECO_AUDIENCE_KEY=…            # la même clé que /audience chez l'hébergeur : la chaîne lit l'audience (GET /api/bord), envoie son résumé (POST /api/bord/resume) et en reçoit les clics ; absente, l'envoi ne part pas
RECO_REVIEW_HOTES=…            # facultatif : autres noms admis par la garde des hôtes (virgules ou espaces) ; lu seulement en mode réseau local (ALLOW_LAN)
```

### Changer de modèle d'extraction : `RECO_MODELE_EXTRACTION`

Les fournisseurs retirent leurs modèles tous les quelques mois. Le modèle se choisit
dans le `.env`, **sans commit ni redéploiement** — mais jamais à l'aveugle : un autre
modèle change ce que la chaîne trouve (mesuré le 2026-09-17, cf. `tools/extract_recos.py`).

```
RECO_MODELE_EXTRACTION=claude-opus-5   # défaut s'il est absent
RECO_MODELE_SECOURS=claude-opus-5-5    # défaut ; « aucun » coupe le secours
```

- **Veille** : l'étape `veiller-modeles`, une fois par semaine, interroge la liste des
  modèles d'Anthropic. Message Matrix si le modèle configuré (ou le secours) a disparu,
  si son retrait est annoncé (`retires_at` ou `deprecated_at` de l'API), ou si un modèle
  plus récent de la même famille est sorti — chacun signalé une fois.
- **Banc d'essai**, avant tout changement — il rejoue l'extraction sur les épisodes
  relus les plus récents et compare à la relecture (recos retrouvées, déjà écartées,
  autres, coût par épisode). Rien n'est écrit dans le corpus ; compter ~0,56 $ par
  épisode et par modèle avec Opus 5 :

  ```sh
  docker compose run --rm pipeline python banc_modeles.py --source un-bon-moment --plan
  docker compose run --rm pipeline python banc_modeles.py --source un-bon-moment \
    --modeles claude-opus-5 claude-opus-5-5
  ```

- **Secours** : si le fournisseur répond « modèle inconnu » (404), l'épisode est
  extrait avec `RECO_MODELE_SECOURS` et un message le signale. Toute autre erreur
  reste une erreur.
- L'effort de raisonnement n'est envoyé qu'aux modèles qui l'acceptent, d'après l'API
  des modèles : un nouveau modèle n'exige pas de modifier le code.

**Choix en service : Opus 5.5 depuis le 2026-10-22**, Opus 5 en secours
(`.env` de venus ; l'ancien fichier est gardé en `.env.avant-opus-5-5`). Banc du
même jour, sur S6-E03 à E05 (35 recos relues) :

| Modèle | $/épisode | Retrouvées | Déjà écartées reproposées | Autres | Durée |
|---|---|---|---|---|---|
| Opus 5 | 0,42 | 25 / 35 | 4 | 8 | 78 s |
| Opus 5.5 | 0,39 | 26 / 35 | 3 | 5 | 145 s |

Écart dans le bruit sur trois épisodes, mais Opus 5.5 ne fait moins bien sur
aucune colonne. Manquées par les deux : Bref. 2 le livre, Renversée, Les Groos,
Rose et Massimo, Impionçable, la vidéo IA de Kemar — le modèle n'y peut rien.
Pour revenir en arrière : remettre `.env.avant-opus-5-5` en place.

### Couper Qobuz sans redéployer : `RECO_QOBUZ=0`

Qobuz n'a pas d'API : la passe lit ses pages web, et c'est la seule source du dépôt
qui dépende de la structure d'une page. Elle ne produit jamais de faux lien — chaque
candidat est corroboré par la page cible — mais elle n'est pas reproductible : la
recherche de Qobuz ne classe pas ses résultats de façon stable, si bien qu'un même
artiste donne un lien à un essai et une ambiguïté au suivant (mesuré sur « Solann »,
que 0,923 de similarité rend indistinguable de « Solanna »).

Ajouter `RECO_QOBUZ=0` au `.env` la coupe au passage suivant, **sans commit ni
redéploiement** : la variable est relue à chaque appel. Les autres plateformes
continuent, et le rapport porte alors la mention « Qobuz COUPÉ » plutôt qu'un
silence qui ferait croire que Qobuz ignore ces œuvres. Valeurs acceptées pour
couper : `0`, `off`, `false`, `no`, `non` ; tout le reste — y compris l'absence de
la variable — laisse Qobuz actif.

### Poster les recos sous la vidéo YouTube : `RECO_YT_COMMENTAIRES=1`

Une fois l'épisode en ligne sur le site, l'étape `commenter` poste sous sa vidéo un
commentaire de la chaîne « Une Bonne Reco » : les recos avec leur minutage
cliquable, les évocations à part, et rien d'autre : YouTube efface en silence les
commentaires qui portent l'adresse du site, et depuis le 2026-11-02 au soir ceux qui
finissent par un renvoi vers la chaîne ou la signature « site de fan » (décision YT-3 A,
détail dans `tools/commentaire_youtube.py`). Le salon Matrix reçoit le lien du
commentaire posté, à ouvrir en navigation privée. Elle attend que la page porte les recos (PR fusionnée ET déploiement terminé), et ne
commente que les épisodes sortis depuis `RECO_YT_COMMENTAIRES_DEPUIS` (défaut :
2026-10-22). Aperçu sans rien poster : `python commentaire_youtube.py --apercu <guid>`.

Mise en place, une seule fois :

1. Google Cloud : un projet, l'API « YouTube Data API v3 » activée, un écran de
   consentement **publié** (en mode « Test », le jeton expire au bout de 7 jours),
   et des identifiants OAuth de type « Application de bureau ». Télécharger leur
   `client_secret.json`.
2. Sur un poste avec navigateur : `python tools/youtube_autoriser.py client_secret.json`,
   choisir la chaîne « Une Bonne Reco » au consentement. Le script écrit trois
   lignes dans `~/reco-youtube.env`.
3. Les recopier dans le `.env` de venus avec `RECO_YT_COMMENTAIRES=1`, puis
   supprimer `~/reco-youtube.env`.

```
RECO_YT_COMMENTAIRES=1
RECO_YT_CLIENT_ID=…
RECO_YT_CLIENT_SECRET=…
RECO_YT_REFRESH_TOKEN=…
```

Retirer `RECO_YT_COMMENTAIRES=1` coupe l'étape au passage suivant. Chaque
commentaire coûte 50 unités de quota sur 10 000 par jour.

**Les anciennes vidéos** (avant `RECO_YT_COMMENTAIRES_DEPUIS`) reçoivent le même
commentaire au compte-gouttes, de la plus récente à la plus ancienne. Décision du
2026-11-03 (YT-4 C) : deux ou trois par jour, à une heure tirée au hasard dans trois
créneaux (12 h–14 h, 16 h 30–18 h 30, 21 h–23 h), un tirage propre au jour choisissant les
créneaux qui postent ; les autres ne font que relire. Le rattrapage est **suspendu**
depuis le 2026-11-03 (`suspendu` dans l'état) : la reprise attend que le commentaire de
S6-E08 ait tenu 24 h. Elle se fait en remplaçant les deux lignes du 2026-11-02
(`23 9,13,17` et `23 21`) par :

```
0 12 * * * cd /home/etienne/docker/reco && [ -f depot/tools/rattrapage_commentaires_youtube.py ] && flock -n /tmp/reco-rattrapage-yt.lock docker compose run --rm -T pipeline python rattrapage_commentaires_youtube.py --creneau 1 --attente-max 120 --notifier matrix >> logs/rattrapage-youtube.log 2>&1
30 16 * * * cd /home/etienne/docker/reco && [ -f depot/tools/rattrapage_commentaires_youtube.py ] && flock -n /tmp/reco-rattrapage-yt.lock docker compose run --rm -T pipeline python rattrapage_commentaires_youtube.py --creneau 2 --attente-max 120 --notifier matrix >> logs/rattrapage-youtube.log 2>&1
0 21 * * * cd /home/etienne/docker/reco && [ -f depot/tools/rattrapage_commentaires_youtube.py ] && flock -n /tmp/reco-rattrapage-yt.lock docker compose run --rm -T pipeline python rattrapage_commentaires_youtube.py --creneau 3 --attente-max 120 --recap --notifier matrix >> logs/rattrapage-youtube.log 2>&1
```

puis en retirant `suspendu` du fichier d'état. Un appel attend dans son créneau
seulement s'il va poster : suspendu, inactif ou non retenu ce jour-là, il relit et
s'arrête aussitôt.

État dans `depot/tools/output/pipeline/rattrapage-commentaires-youtube.json` : les vidéos
commentées (`postes`) et celles mises de côté sur un échec qui leur est propre
(`de_cote`, avec la raison) ; retirer une entrée de `de_cote` la fait retenter.
Le salon Matrix reçoit un récapitulatif par jour (dernier créneau, `--recap`) avec le
lien de chaque commentaire du jour, à ouvrir en navigation privée — la relecture sans
compte ne prouve qu'une absence —, les échecs et la fin du rattrapage. Aperçu :
`python rattrapage_commentaires_youtube.py --apercu --nombre 3`.

## Quand ça tourne

```
*/10 9-18 * * 0  /home/etienne/docker/reco/depot/deploy/venus/tick.sh
*/10 11-16 * * 5 /home/etienne/docker/reco/depot/deploy/venus/tick.sh
5    */2  * * *  /home/etienne/docker/reco/depot/deploy/venus/tick.sh
```

Toutes les 10 minutes dans les deux fenêtres de publication — dimanche 9 h-19 h et
vendredi 11 h-17 h, la saison 6 ayant démarré un vendredi à midi —, sinon toutes les
deux heures. Un verrou (`flock`) empêche deux passages de se chevaucher. Interroger la
chaîne plus souvent n'apporterait rien, et exposerait venus au blocage « Sign in to
confirm you're not a bot » de YouTube.

### Les liens externes du site, chaque lundi à 3 h 17

```
17 3 * * 1  /home/etienne/docker/reco/depot/deploy/venus/verifier_liens.sh
```

`verifier_liens.sh` construit le site dans `~/reco-liens/site` (un clone tiré de
celui de la chaîne, dans l'image `node:24.22.2-bookworm-slim` : venus a Node 20 et
Astro en demande 22.22), puis sonde chaque adresse externe une fois, une requête à la
fois par site. Rapports dans `~/reco-liens/liens-AAAA-MM-JJ.{md,json}`, journal dans
`~/reco-liens/journal-AAAA-MM.log`. Le salon Matrix ne reçoit un message que si des
liens sont morts depuis la vérification précédente (`~/reco-liens/etat.json`), et
rien n'est jamais retiré du site. Les liens internes, eux, se vérifient dans la CI
après chaque build (`tools/verifier_liens.py internes dist`).

Une page sans titre n'est pas forcément morte : certains sites servent aux robots, à la
place de la page, le défi JavaScript de leur pare-feu (Gallimard, défi F5 aux scripts
sous `/TSPD/`, constaté le 2026-12-07 : 5 faux morts). `link_check.classify` reconnaît
l'appel à ces scripts et range le lien parmi les invérifiables, sans regarder l'hôte.

## Savoir que la chaîne tourne encore : le moniteur « push » de Kuma

Quand tout va bien, la chaîne est **silencieuse**. Si le cron meurt, si un conteneur
casse, si le verrou reste coincé, rien ne le dit : cela se verrait au prochain épisode
manqué. Kuma tourne sur venus et ne peut pas interroger la page de validation, ouverte
au seul réseau local et au VPN (l'adresse d'un conteneur n'est pas dans la plage
autorisée par ufw, et la garde des hôtes refuse un nom de conteneur). C'est
donc au passage de se signaler.

À la **fin** de chaque passage, `tick.sh` appelle l'URL de `RECO_KUMA_PUSH_URL` si elle
est définie. Un ping raté n'est jamais fatal : il est seulement journalisé.

Côté Kuma : *Add New Monitor* → **Monitor Type : Push** → nommer (« Reco — chaîne
venus ») → **Heartbeat Interval : 9000 s** (2 h 30) → *Save*. Kuma affiche alors une
*Push URL* : la coller dans le `.env` sous `RECO_KUMA_PUSH_URL`.

Pourquoi 2 h 30 : le passage le plus espacé tombe toutes les 2 heures, et un passage
peut durer une demi-heure (transcription puis extraction). En dessous, Kuma alerterait
pendant un passage normal ; beaucoup au-dessus, une panne du vendredi soir ne se
verrait que le lendemain. Les fenêtres à 10 minutes envoient simplement plus de pings
que nécessaire, ce qui ne gêne pas.

**Limite à connaître** : Kuma est sur venus. Il signale une chaîne morte alors que la
machine tourne — le cas courant — mais si venus s'arrête, Kuma s'arrête avec. Couvrir ça
demanderait une surveillance hors de la maison.

## Opérations courantes

```sh
cd ~/docker/reco
tail -f logs/tick-$(date +%Y-%m).log                     # suivre un passage
docker compose ps                                        # la page de validation tourne-t-elle ?
depot/deploy/venus/tick.sh                               # forcer un passage
docker compose run --rm pipeline python traiter_nouveaux_episodes.py --source un-bon-moment a-extraire
docker compose build && docker compose up -d review      # après un changement de requirements.txt,
                                                         # du Dockerfile ou de l'étiquette de l'image
flock -w 120 /tmp/reco-tick.lock docker compose restart review   # après un git pull qui change du code servi par `review`
git -C depot ls-remote origin main                       # la clé de dépôt répond-elle ?
docker compose run --rm pipeline git ls-remote origin main   # ... et depuis le conteneur
```

**Mettre à jour la relecture.** Le serveur de relecture (`review`) charge son code au démarrage : après
un `git pull` du clone qui change du code qu'il sert (`tools/review_*`, ses pages, ses routes), il
continue d'exécuter l'ancien tant qu'on ne l'a pas redémarré. Le redémarrage se fait **sous le verrou
du passage** (`flock -w 120 /tmp/reco-tick.lock`, celui de `tick.sh`), une fois le `git pull` passé :
il attend (2 min au plus) la fin d'un passage en cours.

⚠️ **Après une reconstruction, vérifier que la transcription part encore.** Un build vert
ne prouve rien : le 2026-10-02, l'image reconstruite a installé PyAV 19, que
faster-whisper 1.2.1 ne sait pas appeler, et toute transcription mourait sur
`TypeError: open() got an unexpected keyword argument 'metadata_errors'`. Rien ne l'aurait
signalé avant le lundi suivant, épisode non transcrit à la clé. D'où la borne `av<19` dans
`tools/requirements.txt` et ce contrôle, qui tient en une ligne :

```sh
docker compose run --rm pipeline python -c \
  "import av, faster_whisper as w; print('av', av.__version__, 'fw', w.__version__)"
```

Ce contrôle ne suffit pas toujours. Une reconstruction monte tout ce que ses bornes permettent :
les paquets sans borne haute (`yt-dlp`, `anthropic`), et les autres jusqu'à leur borne. L'image du
2026-11-14 a changé ceux-ci :

| Paquet    | Avant (`2026-10-02-av18`) | Après (`2026-11-14-pillow13`) |
|-----------|---------------------------|-------------------------------|
| Pillow    | 12.3.0 (tiré par fastembed) | 13.0.0                      |
| fastembed | 0.8.1                     | 0.9.1                         |
| anthropic | 1.11.0                    | 2.8.0                         |
| yt-dlp    | 2026.08.19                | 2026.10.26                    |

Depuis sa version 2026.10, yt-dlp ne résout plus seul le défi JavaScript de YouTube. Il avertit
alors `n challenge solving failed: Some formats may be missing`. D'où `yt-dlp[default]`, qui
installe le solveur `yt-dlp-ejs`.

L'image du 2026-12-01 (`2026-12-01-bandeaux`) ajoute seulement des paquets système, Tesseract et ses
langues française et anglaise, pour la lecture des bandeaux de l'écran (voir plus haut) ; elle a été
construite et contrôlée avant la fusion de la PR. Comme toute reconstruction, elle remonte aussi les
paquets sans borne haute : refaire les contrôles ci-dessous. L'image `2026-11-14-pillow13` reste le repli.

Après une reconstruction, vérifier aussi, **dans le conteneur** :

```sh
# yt-dlp : aucune ligne ne doit sortir
docker compose run --rm pipeline yt-dlp --encoding utf-8 -F \
  "https://www.youtube.com/watch?v=rwlXWp7Lrhg" 2>&1 | grep -i "challenge solving failed"
# les bandeaux de l'écran : Tesseract doit lister eng et fra (image du 2026-12-01), ffmpeg et deno répondre
docker compose run --rm pipeline tesseract --list-langs
docker compose run --rm pipeline sh -c "ffmpeg -version | head -1; deno --version | head -1"
# l'extraction : un vrai appel du modèle configuré, qui doit lister ses recos
docker compose run --rm pipeline python -c "
import extract_recos as er; from common import make_anthropic_client; from modeles_llm import modele_extraction
p = er._request_params(modele_extraction(), 'Un Bon Moment', 'Kyan, Navo', 'Allez voir le film Eternal Sunshine.')
print([r.get('title') for r in er._parse_recos_from_content(make_anthropic_client().messages.create(**p).content)])"
```

**Revenir à l'image précédente** : remettre son étiquette dans `compose.yml`, puis
`docker compose up -d review` **sans** `build`. Le service déclare `image:` et `build:` : un
`docker compose build` reconstruirait les dépendances du jour sous l'ancienne étiquette et
effacerait le repli. Ne pas supprimer l'ancienne image (`docker image prune -a`) tant que la
nouvelle n'a pas traité un vrai épisode.

Pour l'image des bandeaux, quand `compose.yml` vient du dépôt (un lien suivi par Git, qu'on ne
modifie pas à la main) : `docker tag reco-atelier:2026-11-14-pillow13 reco-atelier:2026-12-01-bandeaux`
sur l'hôte, puis `up -d` sans `build`, et un commit qui remet l'ancienne étiquette dans `compose.yml`.

### Métriques du pipeline

Chaque étape de la chaîne écrit ses mesures dans
`depot/tools/output/telemetry/reco_metrics.sqlite` (durées, origine du média,
jetons et coût des appels, actions et temps actif de la page de validation).
Rien à commiter, rien à configurer : la configuration de chaque passe est
reconnue par son empreinte, et le payeur des appels se déduit de la clé.

```sh
docker compose run --rm pipeline python metrics_report.py coverage --source un-bon-moment
docker compose run --rm pipeline python metrics_report.py cohort --source un-bon-moment --season 6
docker compose run --rm pipeline python metrics_report.py recover   # tick.sh le fait chaque semaine
```

Contrat et limites : `docs/workflow-metrics.md`. Après la mise à jour, redémarrer
la page de validation (`docker compose restart review`) pour qu'elle serve le
script du temps actif.

## Premier passage

Au tout premier passage, la détection marque comme vues toutes les vidéos en ligne sans
rien signaler — sinon toute la chaîne serait rapportée comme nouvelle. Un épisode
reconnu mais absent du corpus est créé quand même.

## Retirer le service

Dans cet ordre : `docker compose down`
(sans `-v`), retirer les trois lignes de la crontab, la carte de Homepage, le moniteur
d'Uptime Kuma, la clé de dépôt côté GitHub (*Settings* → *Deploy keys*) et le jeton s'il
existe, puis marquer le service retiré dans `hosts.md`.
