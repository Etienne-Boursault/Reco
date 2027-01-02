# Publier un épisode sur les réseaux

Après la relecture d'un épisode, quand ses recos validées sont publiées et sa page en ligne. Le
commentaire YouTube part tout seul depuis venus. Tout le reste suit ces étapes, en une passe.

Les comptes sont ceux d'« Une Bonne Reco » : Instagram et Threads `@unebonnere.co`, Spotify, Deezer,
SensCritique `unebonnereco`. Ils sont tous connectés dans le Chrome de l'éditeur.

## Les données de l'hôte : prendre, travailler, rendre

Sur l'hôte de la V2, `tools/data/` est le dossier `<racine>/donnees-outils`, et c'est lui qui fait foi (31/12/2026).
On le prend avant de commencer, on travaille, puis on le rend. Sous Git Bash : PowerShell abîme un flux binaire.

```bash
S="RECO_V2_RACINE=<racine> sh <racine>/hote/courant/deploy/venus-v2/donnees-outils.sh"
ssh <hôte> "$S prendre" | tar -xf - -C tools/data                  # les fichiers et EMPREINTES
# … les étapes ci-dessous …
tar -C tools/data -cf - EMPREINTES $(cat deploy/venus-v2/donnees-outils.liste) | ssh <hôte> "$S remettre"
```

`remettre` refuse, sans rien toucher, si les données de l'hôte ont changé depuis la prise : reprendre alors par
`prendre` (mettre de côté son travail avant, `tar` écrase les fichiers locaux). Il garde l'état d'avant sous
`<racine>/donnees-outils.avant/<date>/`. `tools/data/EMPREINTES` n'est pas suivi par Git.

## 1. Préparer

```bash
python -X utf8 tools/reseaux_episode.py S6-E06
```

Dans `Images/unebonnere.co/<date>-S6E06/` :

- `episode.json` : le brouillon du carrousel, avec une page par mention validée, dans l'ordre de
  l'épisode ;
- `plan.json` : les titres à ajouter aux playlists et les œuvres à ajouter aux listes SensCritique.

La musique ne prend que les recos **de cet épisode**. Les titres phares d'un artiste changent avec le
temps, et recalculer les anciens épisodes déplacerait des titres déjà publiés.

### Liens Spotify manquants

Sans Premium, la chaîne ne cherche pas de lien Spotify (voir « Spotify : API ou lecteur » plus bas).
La commande liste alors les recos musicales et les podcasts de l'épisode qui n'en ont pas, avec
l'onglet de recherche à utiliser. Les playlists se calculent d'après ces liens : il faut les poser
**avant** la suite.

Coller la partie Spotify de `tools/reseaux_episode_ui.js` dans un onglet open.spotify.com, puis pour
chaque reco listée :

```js
await __spChercher('Noor', 'artists')   // « id [texte de la ligne] », 5 candidats au plus
```

Choisir le candidat d'après le nom et le créateur. En cas de doute, ne rien poser et le signaler.

```bash
python -X utf8 tools/reseaux_episode.py --lien-spotify ubm-3290=https://open.spotify.com/artist/3fguWOo99xwsT4VgVeSvJO
python -X utf8 tools/reseaux_episode.py S6-E06   # relancer : les playlists tiennent compte des nouveaux liens
```

`tools/data/` se rend à l'hôte (voir plus haut). Avec Premium, la liste est vide : la chaîne a déjà posé les liens.

### Porter le lien sur le site

Les recos ne sont plus suivies par Git : un lien posé sur le poste ne part plus par une PR. Il se repose **sur
l'hôte**, dans les données de travail ; le tour suivant prépare un lot, qui s'approuve à l'écran comme les autres.

Le lien va sur **toutes les recos de la même œuvre**. Posé sur une partie seulement, il crée un écart entre les
cartes : la préparation refuse alors **tout** le lot, nouveaux épisodes compris (`ecart-nouveau a liens`).

1. Trouver l'œuvre de la reco, puis toutes les recos qui la recommandent (un fichier par reco, à son nom) :

   ```bash
   M=<racine>/editorial/mentions/un-bon-moment
   ssh <hôte> "grep -o '\"itemId\": *\"[^\"]*\"' $M/ubm-3290.json"
   ssh <hôte> "grep -l '\"itemId\": *\"<itemId>\"' $M/*.json"
   ```

2. Poser la même adresse sur chacune, en une seule commande (`reco=adresse`, séparés par des espaces) :

   ```bash
   ssh <hôte> "RECO_V2_RACINE=<racine> sh <racine>/hote/courant/deploy/venus-v2/outil-v2.sh --outil reseaux_episode.py --lien-spotify 'ubm-3290=https://open.spotify.com/artist/3fguWOo99xwsT4VgVeSvJO'"
   ```

   Une reco qui répond « a deja un lien Spotify » garde le sien : s'il diffère, ne rien approuver avant d'avoir
   mis la même adresse partout. Code 75 : la machine est occupée, réessayer plus tard.

La préparation sur le poste lit sa propre copie de `src/content`, hors de Git. Aucune commande de ce dépôt ne la
rafraîchit depuis l'hôte : un épisode traité après la mise en service n'y est pas.

### Playlists à créer

Une **ALERTE** signale une playlist à créer, par exemple au début d'une saison 7. Il faut alors la
créer sur Spotify et sur Deezer, publique, avec la même description. On l'ajoute ensuite aux deux
fichiers `tools/data/playlists_*.json`, puis on relance la commande.

## 2. Relire le carrousel

Dans `episode.json` :

- raccourcir les citations à la phrase qui recommande, deux ou trois lignes : sous l'image, la place
  est comptée, et une citation trop longue fait rapetisser le texte de la page ;
- compléter les « qui » vides ;
- préciser `createur` si besoin : une plateforme (« Sur Apple TV »), un lieu (« au Funambule ») ;
- vérifier les **images**.

Depuis le 2026-11-13, chaque page a un visuel (modèle validé par l'éditeur sur le canevas Design
« Carrousel avec visuels »). La préparation écrit dans `episode.json` l'adresse de l'image de chaque
page (`image`) et la vignette YouTube de l'épisode (`couverture`). Elle la tire des identifiants déjà
vérifiés sur la reco, jamais d'une recherche par titre (`tools/carrousel_images.py`) :

| Type | Image |
|---|---|
| Film, série | l'affiche TMDB dans la langue originale de l'œuvre, sinon française, sinon sans texte |
| Album, titre | la pochette Deezer (de l'album, ou de l'album du titre), sinon Apple Music |
| Artiste | la photo Deezer (pas la photo grise par défaut) |
| Podcast | la vignette Apple Podcasts |
| Chaîne YouTube | l'avatar de la chaîne |
| Livre, BD | l'image de l'article Wikipédia, sinon celle de la fiche du livre chez le libraire |
| Autre | l'image de partage du lien « site officiel », sinon son icône d'application |

Chaque adresse est vérifiée avant d'être retenue : elle doit rendre une image qu'Edge sait afficher (pas un
SVG, pas une page HTML), sinon la source suivante prend le relais. Les recherches se font en parallèle ;
compter quelques minutes pour un épisode. La commande liste les pages restées **sans image**. À la
relecture :

- remplacer une image fausse ou inutilisable par une autre adresse (une photo d'artiste Deezer peut
  être une pochette de single, une affiche originale se trouve sur TMDB) ; `null` retire l'image ;
- deux œuvres d'une même phrase peuvent partager une page (Instagram plafonne à 20 images) : fusionner
  les deux pages et mettre les deux adresses en liste, `"image": ["…", "…"]`. La couverture, la
  page de fin et les légendes annoncent `nombreRecos` (le nombre de mentions, posé par la
  préparation), pas le nombre de pages ; le compteur de chaque page (« 3 / 18 ») reste celui des
  pages (S6-E10, 2026-11-20 : 24 recos sur 18 pages s'annonçaient « 18 recos »). Une page retirée
  ou ajoutée à la relecture se reporte à la main dans `nombreRecos` : le rendu signale l'écart avec
  les recos que portent les pages (une par adresse d'une page réunie). Un brouillon sans
  `nombreRecos` compte ces adresses ;
- `mise` force la mise en scène, rarement utile : `affiche`, `carre`, `rond`, `double`, `photo`,
  `cadre`, `tuile` ou `sans`. Sinon, elle se choisit d'après le type et les proportions de l'image.
  Une valeur inconnue, ou incompatible avec le nombre d'images téléchargées, est signalée au rendu
  et remplacée par la mise calculée ; `sans` cache l'image (elle n'est alors pas créditée).

Le rendu garde les images téléchargées dans `images/` (avec `images/index.json`) : relancer
`carrousel_episode.py` après une retouche ne les retélécharge pas. Pour forcer un nouveau
téléchargement, supprimer l'image et sa ligne de l'index, ou changer l'adresse. Les pages d'un
rendu précédent (`NN-couverture`, `NN-reco`, `NN-fin`) sont retirées avant chaque rendu : après une
fusion de pages, il ne reste pas d'ancienne page en trop.

Une page sans image garde le rythme du carrousel : un aplat jaune, avec un disque pour la musique.
Sous l'image, la citation puis le titre rapetissent si le texte déborde ; le rendu signale une
citation trop longue même au plus petit, à raccourcir.
La page de fin cite les sources des images utilisées (TMDB, Deezer, Apple, YouTube, Wikipédia).

Ensuite :

```bash
python -X utf8 tools/carrousel_episode.py "<dossier>"
```

La commande télécharge les images dans `images/`, puis produit les PNG (1080×1350, mise en page dans
`tools/carrousel_scenes.py`), `legende-instagram.txt`, `legende-threads.txt` (500
caractères au plus) et `alts.json`. Il faut regarder les PNG, puis les **montrer à l'éditeur avant de
publier**.

Edge sans interface cale parfois sur une page. Chaque page a donc trois essais de 60 s, chacun avec un
profil Edge neuf ; un Edge qui cale est arrêté avec tous ses processus, un Edge qui échoue est repris de
même. Le journal note chaque essai raté, et la commande s'arrête en nommant la page si les trois ratent (correctif du 2026-12-11, après S6-E12 et S6-E13). Il n'y a plus de script de reprise à écrire.

## 3. Instagram, puis Threads (avec l'accord de l'éditeur)

- **Instagram (web)** : passer par Créer, puis Publication. Viser le `input[type=file]` **du
  dialogue** « Créer une nouvelle publication », recadrer en 4:5, puis coller la légende et les
  textes alternatifs. Pour ces champs React, il faut le setter natif de `value` puis un événement
  `input`.
- **Threads** : dialogue « Nouveau fil ». Le sujet est « Un bon moment », et on n'en met qu'un seul,
  sans hashtag. Le même `input[type=file]` accepte les 14 images.
- `file_upload` refuse le dossier `Images` : copier les PNG dans le scratchpad de la session.

## 4. Spotify et Deezer

Coller la partie Spotify de `tools/reseaux_episode_ui.js` dans un onglet open.spotify.com, puis :

```js
await __spCapter()
await __spIsrc([...tous les ids de plan.spotify])   // « id=ISRC id=ISRC … »
```

```bash
python -X utf8 tools/playlists_deezer.py "<dossier>/plan.json" "<sortie de __spIsrc>"
```

L'ISRC donne le même enregistrement sur Deezer. Les lignes **A VERIFIER** sont des titres retrouvés
par la recherche, à contrôler un par un.

Pour chaque playlist du plan, faire l'ajout dans son onglet :

- `await __spAjouter('<id>', [...])` dans l'onglet Spotify ;
- `await __dzAjouter(<id>, [...])` dans un onglet deezer.com, après y avoir collé la partie Deezer.

Chaque appel relit la playlist et répond `conforme: true` si l'ordre est le bon.

## 5. SensCritique

Coller la partie SensCritique dans un onglet senscritique.com, puis `await __scCapter()`.

Pour chaque œuvre du plan :

1. `await __scChercher('<titre>', '<movie|tvShow|book|comicBook>', <id de la liste>)` ;
2. choisir le bon candidat d'après le titre, l'année et le créateur. On n'ajoute pas en cas de doute ;
3. `await __scAjouter(<liste>, <id SensCritique>, '<fiche>')`.

L'œuvre s'ajoute **en tête** de la liste, qui va du plus récent au plus ancien, avec le lien vers sa
fiche.

Chaque type a deux listes : les œuvres **recommandées** (`senscritique` dans le plan) et celles
seulement **évoquées**, c'est-à-dire citées sans être recommandées (`senscritiqueEvoquees`). Pour
ces dernières, l'annotation change : `await __scAjouter(<liste>, <id SensCritique>, '<fiche>', 1,
'Évoqué')`. Une œuvre citée et recommandée dans le même épisode ne va que dans les recommandées.

Une œuvre écartée faute de bonne fiche reste notée comme examinée (`traitees`) : la commande ne la
repropose pas. Ce qui est réellement dans les listes (`ajoutees`) est relu sur leurs pages publiques
à l'étape suivante ; c'est ce que la page « Listes et playlists » du site affiche.

## 6. Enregistrer

```bash
python -X utf8 tools/reseaux_episode.py --enregistrer "<dossier>/plan.json" \
  --instagram https://www.instagram.com/unebonnere.co/p/<code>/ \
  --threads https://www.threads.com/@unebonnere.co/post/<code>
```

Cette commande met à jour les états de Spotify et de SensCritique, et relit en ligne Deezer et les
huit listes SensCritique. Elle
affiche ensuite le nombre de titres de chaque playlist sur les deux plateformes, qui doit être le même
des deux côtés.

Elle ajoute aussi l'épisode à `tools/data/reseaux_publies.json` (décision du 2026-12-01) : l'adresse de chaque post,
le nombre de titres distincts ajoutés aux playlists (un titre rangé dans sa saison et dans « Toutes les recos
musicales » compte une fois), le nombre d'œuvres du plan SensCritique et la date de la première fois. Ce fichier
est ce que lira le tableau de bord pour cocher les réseaux et ouvrir les posts.

- `--instagram` et `--threads` sont **facultatives** : un épisode publié sans Threads s'enregistre quand
  même, et on peut ajouter l'adresse manquante en relançant la commande plus tard. **Attention** : cette
  relance refait tout l'enregistrement (états Spotify, relecture de Deezer et des listes SensCritique), pas
  seulement l'adresse : il faut donc le `plan.json` d'origine et la même commande avec le réseau manquant.
  Les compteurs déjà écrits ne sont jamais remplacés par zéro.
- Une adresse donnée doit, une fois sa requête (`?igsh=…`, `?xmt=…`) et son fragment retirés (ils ne sont pas
  gardés), avoir la forme exacte `https://www.instagram.com/unebonnere.co/p/<code>/` ou
  `https://www.threads.com/@unebonnere.co/post/<code>` : sinon la commande s'arrête avant toute écriture.
- Relancer la commande ne change rien (la date de la première fois est gardée ; un épisode déjà présent sans
  date reste sans date). Un fichier
  `reseaux_publies.json` illisible n'est jamais réécrit : la commande dit l'erreur et s'arrête avant de
  toucher aux états des playlists.
- S6-E09 à S6-E11 y figurent avec leurs deux adresses seulement : les titres, les œuvres et la date de
  ces épisodes ne se déduisent pas des fichiers de `tools/data/` et restent absents (« inconnu », pas 0).
- Le fichier n'est à jour **sur l'hôte** qu'après `remettre` (étape suivante).

Ensuite, rendre `tools/data/` à l'hôte par `remettre` (voir plus haut). Les liens Spotify posés à la main se
reportent sur l'hôte à part (voir « Porter le lien sur le site »).

## Spotify : API ou lecteur

Une seule ligne du `.env` de venus choisit, sans commit ni redéploiement :

- **`RECO_SPOTIFY=0`** (sans Premium) : la chaîne n'interroge pas l'API, qui répondrait 403. Les liens
  Spotify se posent à la publication, comme décrit plus haut ;
- **ligne absente** (avec Premium, même une offre d'essai) : la chaîne cherche les liens Spotify
  avant la relecture, avec Deezer et les autres. La liste des manquants est alors vide.

Les identifiants `SPOTIFY_CLIENT_ID` et `SPOTIFY_CLIENT_SECRET` restent en place dans les deux cas.
Quand un abonnement reprend ou s'arrête, il suffit de retirer ou de remettre la ligne.

## Pourquoi ces chemins détournés

Spotify refuse son API aux comptes sans Premium (403), et Deezer n'ouvre plus d'application. Quant à
SensCritique, il n'a pas d'API publique. Les fonctions de `reseaux_episode_ui.js` passent donc par les
requêtes du site lui-même, depuis un onglet connecté. Elles fonctionnent même fenêtre masquée, ce que
l'interface ne permet pas : la liste de titres du lecteur Spotify ne se met pas à jour quand la
fenêtre est masquée.
