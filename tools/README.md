# Pipeline de collecte — Reco

Pipeline **semi-automatique** qui alimente le site « Reco » (recensement des
œuvres recommandées dans des podcasts). Il produit des fichiers JSON conformes
au contrat de données (voir `../DATA_SCHEMA.md` et `../src/content.config.ts`),
écrits dans `src/content/episodes/<sourceId>/` et `src/content/recos/<sourceId>/`.

Le pipeline se compose de **4 étapes indépendantes et ré-exécutables** :

| # | Script | Rôle | Sortie |
|---|--------|------|--------|
| 1 | `fetch_episodes.py` | Lit le flux RSS Acast de la source | `src/content/episodes/<sourceId>/*.json` |
| 2 | `transcribe.py` | Télécharge l'audio + transcrit (Whisper local) | `tools/output/transcripts/<sourceId>/<guid>.txt` + maj `transcriptStatus` |
| 3 | `extract_recos.py` | Extrait les recos via l'API Anthropic | `src/content/recos/<sourceId>/*.json` |
| 4 | `run_pipeline.py` | Orchestrateur CLI des 3 étapes | — |

---

## Prérequis système

- **Python 3.12**
- **ffmpeg** dans le `PATH` (requis par faster-whisper et yt-dlp).
  Vérifier : `ffmpeg -version`

## Installation (venv + pip)

Depuis le dossier `tools/`, sous **PowerShell (Windows)** :

```powershell
cd tools
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

> macOS / Linux : `source .venv/bin/activate` au lieu du script `.ps1`.

> Première transcription : faster-whisper télécharge le modèle Whisper choisi
> (quelques centaines de Mo pour `small`/`medium`).

## Configuration

L'étape 3 (extraction des recos) appelle l'API Anthropic et nécessite une clé :

```powershell
Copy-Item .env.example .env
# puis éditer .env et renseigner ANTHROPIC_API_KEY
```

La clé peut aussi être fournie via la variable d'environnement
`ANTHROPIC_API_KEY` directement dans le shell.

---

## Utilisation

### Lanceur autonome (recommandé)

```powershell
.\run_all.ps1                    # tout, tous les épisodes (reprend où il s'arrête)
.\run_all.ps1 -Limit 3           # validation rapide sur 3 épisodes
.\run_all.ps1 -Batch             # extraction via Batch API (-50 % de coût)
.\run_all.ps1 -Steps "fetch,transcribe"   # sans clé API
```

Le lanceur crée le venv, installe les dépendances, et saute proprement
l'extraction si `ANTHROPIC_API_KEY` est absente de `.env`.

### Tout le pipeline (orchestrateur)

```powershell
python run_pipeline.py --source un-bon-moment
```

Options utiles :

```powershell
# Limiter aux 5 épisodes les plus récents
python run_pipeline.py --source un-bon-moment --limit 5

# N'exécuter que certaines étapes
python run_pipeline.py --source un-bon-moment --steps fetch,transcribe

# Extraction « à blanc » (aucun appel API, aucune écriture)
python run_pipeline.py --source un-bon-moment --steps extract --dry-run

# Modèle de transcription Whisper plus précis (plus lent)
python run_pipeline.py --source un-bon-moment --whisper-model medium

# Modèle d'extraction LLM (défaut: claude-sonnet-4-6) + Batch API (-50 %)
python run_pipeline.py --source un-bon-moment --extract-model claude-haiku-4-5 --batch
```

### Étape par étape

```powershell
# 1) Récupérer les épisodes
python fetch_episodes.py --source un-bon-moment [--limit N]

# 2) Transcrire (un épisode, ou tous)
python transcribe.py --source un-bon-moment --guid <GUID>
python transcribe.py --source un-bon-moment --all --limit 3 --model small
python transcribe.py --source un-bon-moment --guid <GUID> --force   # ignore le cache

# 3) Extraire les recos (modèle par défaut : claude-sonnet-4-6)
python extract_recos.py --source un-bon-moment --guid <GUID>
python extract_recos.py --source un-bon-moment --all --limit 3
python extract_recos.py --source un-bon-moment --all --batch        # Batch API (-50 %)
python extract_recos.py --source un-bon-moment --all --model claude-haiku-4-5
python extract_recos.py --source un-bon-moment --guid <GUID> --dry-run
```

Le `<GUID>` d'un épisode est le champ `"guid"` de son fichier JSON dans
`src/content/episodes/<sourceId>/`.

### Sous le capot : commande Whisper / ffmpeg

La transcription utilise **faster-whisper** (implémentation CTranslate2 de
Whisper), pas la CLI `whisper`. Le modèle tourne sur **CPU en `int8`** par
défaut (rapide et léger). En interne, faster-whisper appelle **ffmpeg** pour
décoder l'audio — c'est pourquoi ffmpeg doit être dans le `PATH`.

Équivalent conceptuel en ligne de commande (pour information) :

```bash
# openai-whisper CLI (NON utilisé ici, juste à titre indicatif) :
whisper episode.mp3 --model small --language fr --output_format txt
```

Le téléchargement audio YouTube (quand l'épisode n'a qu'une `youtubeUrl`)
passe par **yt-dlp** + extraction mp3 via ffmpeg.

---

## Flux semi-automatique (extraction → relecture → validation)

1. **Collecte automatique** : `run_pipeline.py` produit des épisodes
   (`transcriptStatus: "auto"`) et des recos en **brouillon**
   (`status: "draft"`). L'IA n'invente rien : un champ incertain est omis.
2. **Relecture humaine** : un humain ouvre les fichiers
   `src/content/recos/<sourceId>/*.json`, corrige titre/créateur/type/année,
   ajuste la citation, supprime les faux positifs.
3. **Validation** : passer manuellement `"status": "draft"` →
   `"status": "validated"` (et, pour un épisode relu, `transcriptStatus`
   `"auto"` → `"validated"`). Seul le site décide d'afficher ou non les
   brouillons ; la validation est le signal « relu par un humain ».
4. **Liens** : le pipeline laisse toujours `links: []`. Le site génère des
   liens de recherche **éthiques** à partir de `type` + `title` + `creator`
   (jamais Amazon ni groupe Bolloré — cf. `DATA_SCHEMA.md`).

Les étapes sont **idempotentes** : relancer `fetch` ne réécrit pas un épisode
inchangé et ne régresse pas un `transcriptStatus`. `extract` déduplique les
recos déjà écrites (par épisode + titre + créateur), donc une ré-exécution
n'ajoute pas de doublons.

---

## Relance des sorties annoncées (R4 B, 27/11/2026)

Une reco peut porter `releaseDate` (voir `../DATA_SCHEMA.md`) : la chaîne relance chaque
jour, de la sortie à J+30, la recherche de liens. Modules :

- `date_sortie.py` : le validateur de la date, la fenêtre de relance et les types servis (pur).
- `review_edit_sortie.py` : la saisie de la date dans « Corriger », avec ses deux gardes.
  `year` suit la date quand il en venait et que la date change d'année, mais reste quand la date est retirée (PR #227) ; un type qui n'est plus servi fait retirer la date
  (« date de sortie retirée : type non servi »).
- `branche_de_contenu.py` : commit et poussée dans un dossier à part, sans toucher au clone vivant.
- `sorties_plan.py` : le choix des recos du jour et les messages 🗓️ ⏳ ⚠️ (pur).
- `sorties_propositions.py` : une PR de liens attend-elle encore ? (adresses sur `origin/main`, état de la PR
  par l'API GitHub, sinon la branche ; PR #227).
- `sorties_annoncees.py` : l'étape, appelée par `deploy/venus/tick.sh` ; `--apercu`
  n'écrit ni n'envoie rien et ne fait pas de `git fetch`. Variables et exploitation : `../deploy/venus/README.md`.
- `sorties_tmdb.py` : les sorties à venir des films et séries recommandés (TMDB, dates françaises, de 7 jours avant à
  60 jours après), une fois par jour après 6 h à Paris, écrites dans `tools/output/bord/sorties.json` pour le tableau
  de bord ; code 3 sans clé TMDB, 1 si toutes les fiches échouent (décision du 2026-12-01). Seules les recos
  validées comptent ; une date `releaseDate` entre telle quelle, sans appel ; un film sorti depuis plus d'un an et
  une série sans prochain épisode vérifiée depuis moins de 7 jours ne sont pas réinterrogés ; 300 appels au plus
  par passage ; une fiche en échec garde sa dernière valeur (`vus`), et le nombre de fiches non vérifiées est dit.
  Une échéance interne de 240 s (sous la borne de 300 s de `tick.sh`) écrit ce qui est fait avec `complet: false` ;
  les fiches restantes comptent parmi les non vérifiées et le passage suivant du même jour reprend sans rappeler
  celles déjà vérifiées.
  Ni le journal ni l'exception ne portent la clé (`enrich_tmdb._tmdb_get`).

Limites de la V1 : seuls `album`, `musique`, `livre` et `jeu` sont servis (les films et
les séries attendent), et la relance ne suit ni l'œuvre (`year`, alias), ni les recos
sœurs de la même œuvre, ni les playlists de l'épisode.

---

## Les bandeaux de l'écran (« BV1 B », 1/12/2026)

Les bandeaux roses que la vidéo affiche (le titre d'une œuvre citée) complètent la transcription,
sans la remplacer. Tout ce qui se voit est sous l'interrupteur `RECO_BANDEAUX=1` (coupé par défaut) ;
variable, bornes et exploitation : `../deploy/venus/README.md`. Le fichier lu est
`tools/output/bandeaux/<source>/<guid>.json`, de la forme de la V2 (hors de Git).

**Copies de la V2** (même code, seuls les commentaires et les docstrings peuvent différer) :
- `titres.py` : la ressemblance de deux titres (`meme_titre`, seuil 0,85), aussi utilisée par `banc_modeles.py` ;
- `bandeaux.py` : les règles pures (rose, regroupement, reconnaissance d'un bandeau, appariement à une carte, forme
  du fichier) ;
- `cadres_bandeaux.py` : le repérage des deux cadres d'un bandeau et la préparation de leurs images, en Pillow seul
  (pas de numpy) ;
- `lire_bandeaux.py` : l'étape (yt-dlp, un passage ffmpeg, Tesseract, le fichier et sa table d'états `lu` / `sans` /
  `a-reprendre`) ;
- `review_bandeaux.py` : les états du panneau (fichier absent, `sans`, `a-reprendre`, liste vide), la ligne d'un
  bandeau avec son bouton « Créer la carte », et les contrôles de la route `/add-bandeau`. Il ne juge plus la
  couverture d'un bandeau : c'est `cartes_bandeaux.py` (voir « L'audio et l'écran en parallèle »).

`tests/test_copies_v2.py` compare l'empreinte des jetons de chacune à une valeur écrite en dur, la même que dans
la V2 ; les tests des règles pures et leur fixture sont copiés à l'octet près. Une correction se porte dans les
deux dépôts, et les deux empreintes changent ensemble.

**La lecture par cadres** (1/12/2026). Étienne, après la mesure : « mesure OK », puis « une fois qu'on a la bonne
méthode, on la mettra dans la v2 ». Lire la bande entière en gris (`--psm 6`) donnait 20 titres exacts sur 77 ;
lire chaque cadre, recadré, en donne 73 sur 77 (trois épisodes, 4 proches), puis 31 sur 37 sur deux épisodes neufs
(6 proches, aucun titre faux, aucun manqué, aucun bruit). Chiffres du code livré, mesurés le 1/12/2026 par un rejeu sur
les vidéos réelles. Ce que fait l'étape pour chaque seconde retenue (celles de rose et leurs deux voisines) :
1. **Le PPM couleur.** ffmpeg rend la bande de 1024 x 116 en couleur, puis la même en gris. L'étape n'écrit que la
   couleur, dans `<seconde>.ppm` (en-tête `P6`, 356 Ko : 5 600 secondes feraient 2 Go, dans un dossier temporaire,
   jamais sous `output/`). Le gris n'est plus lu ; il reste dans le filtre de ffmpeg, qui a déjà cassé une fois : le retirer est un ménage à
   mesurer à part. Un PPM absent ou tronqué, ou une écriture refusée, donne un échec passager, repris au passage suivant.
2. **Les cadres** (`cadres_bandeaux.preparer`). Le cadre rouge du titre (rose clair en repli), puis le cadre violet de
   l'accès, cherché sous lui. Chaque zone est rognée du cadre, agrandie 3 fois (Lanczos), passée au seuil d'Otsu et
   entourée de 12 pixels blancs. Les retraits, en pixels réellement ôtés depuis la boîte (bornes comprises) : le
   titre perd 3 lignes en haut, 3 en bas, 4 colonnes à gauche et 4 à droite ; l'accès, 2 lignes en haut, 2 en bas,
   3 colonnes à gauche et 3 à droite. Une zone de moins de 6 pixels n'est pas lue.
3. **Tesseract**, une ligne à la fois : `--psm 7 -l fra+eng`, un seul fil (`OMP_THREAD_LIMIT=1`). Quand la lecture
   rend moins de 2 caractères alphanumériques (un mot seul, en gras), l'étape relit la même image en `--psm 13`.
   Le texte rendu est le titre, un saut de ligne, l'accès (vide sans cadre violet).
4. **La reconnaissance** (`bandeaux.analyser(texte, par_cadres=True)`). La ligne 1 est le titre entier : un titre qui
   contient « SPECTACLE » n'est plus coupé en deux. Seule la ligne 2 est jugée comme accès. Les signes `-`, `–`,
   `&` et `+` sont gardés entre deux mots d'un titre, retirés en bout. L'accès admet « THÉÂTRE » avec une lettre
   mal lue et une date suivie de « EN TOURNÉE » (ces deux élargissements valent aussi pour l'ancien mode).

**Le code promotionnel est écarté** (1/12/2026) : un annonceur dont le titre est un code a les mêmes cadres qu'un
bandeau d'œuvre, et sa ligne d'accès (« … VALABLE DANS LA LIMITE DES CODES DISPONIBLES ») passait pour un accès.
Les mots « VALABLE », « PROFITEZ », « RÉDUCTION » et « CODE » ou « CODES » en mot entier (« DÉCODEUR » passe)
écartent la lecture, en mode par cadres seulement. C'est une autre règle que l'autopromotion de l'émission (un
titre égal à celui de la source).

**Le journal des accès inconnus.** La validation ne repose que sur deux épisodes : quand l'accès d'une seconde lue
n'est expliqué par rien, l'étape l'écrit au journal, en une ligne d'avertissement par épisode :
`Bandeaux de <guid> : N seconde(s) lue(s) dont l'accès est inconnu : a | b`. Sont expliqués, donc absents : un
bandeau reconnu, une promo, une personne (un « @ » dans la lecture) et toute seconde à 3 s ou moins d'une seconde
expliquée (l'image d'entrée ou de sortie d'un bandeau). Au plus 5 accès, de 60 signes, puis « + N autres ». Cette
ligne dit quand `bandeaux.ACCES` doit grandir.

**Relire un épisode.** Le fichier ne dit pas par quelle méthode il a été lu, et rien ne relit seul un fichier déjà
écrit. Pour relire : effacer `tools/output/bandeaux/<source>/<guid>.json`, puis
`lire-bandeaux --guid <GUID>` (voir « Étapes »). Sous le verrou du passage : `../deploy/venus/README.md`. Au passage
suivant, `rapprocher` demande les bandeaux neufs du fichier relu, et pas ceux qu'il a déjà vus.

**Les tests de lecture** n'embarquent aucune image réelle de l'émission : les bandes de
`tests/fixtures/bandeaux/bandes_cadres/` sont dessinées par `fabriquer_bandes_cadres.py`.
`test_cadres_equivalence.py` compare leurs boîtes et l'empreinte de leurs images à des valeurs écrites en dur, calculées
une fois par le code de la mesure ; avec `RECO_BANDES_REELLES` (un dossier hors dépôt), il lit aussi de vraies bandes.
`test_lire_bandeaux_tesseract.py` lance le vrai Tesseract (français et anglais) sur ces bandes ; il saute, avec sa
raison, quand Tesseract manque. Avec `RECO_EXIGE_TESSERACT` posée, il échoue à la place : seul le job
`test-tesseract` de `.github/workflows/ci.yml` la pose, dans `python:3.14-slim`, l'image de base du déploiement.

**Propres à la V1** :
- `bandeaux_v1.py` : l'interrupteur, la sonde (`a_lire`), l'étape (`lire`), le choix des épisodes à lire (`suivi` :
  transcrit, `yt-…`, pas finalisé, pas encore extrait ou inscrit au rapprochement), la cause d'attente du tableau de
  bord (`attente`, sans horloge : « Bandeaux de l'écran à lire : … »), `lecture_abandonnee` (le fichier attend une
  relecture et l'épisode n'est plus suivi) et la table des sondes à trois codes (`SONDES`, `sonder` : `a-lire-bandeaux`
  et `a-rapprocher`) ;
- `rapprochement_bandeaux.py` : l'étape `rapprocher` (`executer`) et sa sonde, la marque par bandeau et la règle de ce
  qui est dû (`dus`), le jugement d'un épisode (`juger`) et l'inscription (`inscrire`, `inscrit`) ;
  `rapprochement_traitement.py` : ce que l'étape fait d'un épisode jugé « travail » (la marque écrite avant chaque
  appel, le client créé au premier appel, les liens des cartes créées) et le message (section suivante) ;
- `consigne_extraction.py` : la consigne d'extraction (le gabarit de la v1, déplacé d'`extract_recos.py` à
  l'identique) ; le modèle ne reçoit jamais les bandeaux, et `version()` rend toujours `recos-extraction-v1` ;
- `cartes_bandeaux.py`, `review_bandeaux_v1.py`, `reecoute_bandeaux.py`, `nouvelle_reco.py` et `mesure_bandeaux.py` :
  la règle qui range les bandeaux face aux cartes de l'audio, la relecture qui s'en sert, la réécoute de l'audio
  autour d'un bandeau sans carte (l'étape `rapprocher` la pilote), l'allocation des cartes créées avec le suffixe du
  message, et l'outil de mesure (section suivante) ;
- **la docstring de la copie `lire_bandeaux.py`** parle encore de l'attente de l'extraction (« D5 », la fonction
  `attend`) : elle vient de la V2, dont l'extraction reste en série. La V1 n'attend plus rien, et n'appelle plus `attend`.
  `bandeaux_v1` choisit elle-même les épisodes à lire et passe à la copie ceux qu'elle a déjà filtrés, avec
  `{**state, "extracted": []}` (la copie ne lit que les épisodes pas encore extraits, et rappelle `a_lire` elle-même).
  La copie n'est pas modifiée : elle reste identique à celle de la V2.

### L'audio et l'écran en parallèle

Décisions d'Étienne du 1/12/2026 : à 14 h 38, l'audio et l'écran ne se suivent plus, ils vont « en parallèle et se
complètent » ; à 14 h 47, ils se comparent par leurs **plages** (celle où le bandeau est affiché, celle de la phrase
de la carte) : « voir s'ils se superposent ou s'ils sont très proches ». Un bandeau est un complément de détection :
ne pas en avoir ne veut pas dire qu'une œuvre n'est pas citée. Le modèle de l'extraction complète ne reçoit donc
jamais les bandeaux (il lit la transcription seule, comme avant l'ajout des bandeaux), et chaque bandeau d'un fichier
`lu` est rangé après coup, par `cartes_bandeaux.py`, face à **toutes** les cartes de l'épisode (écartées et cartes
de bandeau comprises). La règle n'écrit rien et ne modifie jamais une carte de l'audio.

Un bandeau qui n'a pas de carte n'en reçoit pas non plus d'après son texte (décisions du 1/12/2026, 15 h 48 et
15 h 50 : « il peut y avoir une oeuvre à l'audio sans bandeau mais pas d'oeuvre au bandeau sans l'audio », et l'œuvre
peut être dite sous son titre anglais ou sous un titre faux) : la chaîne **réécoute l'audio** autour du bandeau, et
une carte n'existe que si l'audio dit l'œuvre.

- **La plage d'une carte** : la ligne de son minutage (déjà calé sur la citation), les lignes de sa citation
  (8 au plus) et les lignes où son titre est dit mot pour mot à 60 s au plus. Sans transcription lisible, ou pour
  un minutage tombé après la dernière ligne, la plage se réduit à l'instant du minutage. **L'écart** est 0 si les
  deux plages se recouvrent ou se touchent, sinon la distance qui les sépare ; **la borne est de 30 s**, et la
  ressemblance reste exigée : jamais le temps seul (« LES FILS DE L'HOMME » recouvre la phrase de « Birdman »).
- **Les passes**, dans cet ordre, sur tous les bandeaux : 1. *fondu*, titre égal à une carte, écart de 30 s au
  plus ; 2. *fondu*, titre ressemblant, écart de 30 s au plus : `meme_titre` entre le bandeau entier, ou l'une de
  ses moitiés, et le seul **titre** de la carte (jamais son créateur : « CHRISTOPHER NOLAN - TENET » ne se fond pas dans
  « Memento »), ou un morceau commun de 5 lettres avec le titre de la carte (**limite connue** : dans ces 30 s, deux
  titres qui partagent un tel morceau, « La Vie de château » et « La Vie est belle », se fondent encore) ; 3. *rappel* : l'œuvre d'une carte est montrée de nouveau, à toute distance, rattaché à
  la carte, sur une ressemblance plus stricte que la fusion (`meme_titre`, ou un morceau commun en mots entiers qui
  couvre 80 % du plus court des deux titres : « Les Fils de l'homme » n'est pas un rappel du « Fils de Saul ») ; 4. *bruit* : aucun mot de 4 lettres, ou résidu d'un fondu (lu une seconde, juste
  après un autre bandeau) ; 5. *libre* : une œuvre sans carte, les bandeaux libres de la même œuvre formant un groupe.
- **Ce qu'Étienne voit en relecture** : la liste « Bandeaux lus à l'écran, sans carte » ne montre que les libres et le
  bruit, avec « Créer la carte » ; une section « Rappels à l'écran », sans bouton, donne pour chaque rappel le titre,
  le minutage, l'accès et la carte de rattachement ; le signal « Écran : … » de « À vérifier » sort quand un bandeau
  fondu a un titre différent de sa carte ; la route `/add-bandeau` refuse un bandeau fondu (« déjà une carte ») ou
  rappelé (« rappel de … »).
- **Les cartes retrouvées à l'audio : l'étape `rapprocher`.** Le 1/12/2026 à 19 h 38, au vu du schéma de la chaîne,
  Étienne demande : « C'est encore du séquentiel, non ? ». Il répond « R1 A » (19 h 47) : l'extraction de l'audio
  n'attend plus jamais les bandeaux, et le rapprochement, avec la réécoute, devient une étape à part. Elle est lancée à
  chaque passage, dès que l'audio et les bandeaux d'un épisode sont là, lecture à la main comprise, et seulement avec
  `RECO_BANDEAUX=1`. L'ordre d'un passage :

  ```
  transcrire → extraire (l'audio seul, plus l'inscription de l'épisode)
             → lire-bandeaux (indépendante : l'extraction ne l'attend plus)
             → rapprocher (épisode extrait et inscrit, fichier `lu`) → chercher-liens → finaliser
  ```

  - **L'extraction** ne lit ni n'attend plus le fichier de bandeaux, et ne réécoute rien : son message est celui d'avant
    les bandeaux. Interrupteur mis, elle fait une seule chose de plus, avant l'appel payant : elle **inscrit** l'épisode
    au rapprochement (elle crée sa marque si elle manque, et ne la vide jamais). Si l'inscription échoue, l'épisode n'est
    pas extrait : « inscription au rapprochement refusée », une seule fois au message, code 1.
  - **La lecture** choisit elle-même ses épisodes : les épisodes **suivis** (`bandeaux_v1.suivi`), c'est-à-dire
    transcrits, `yt-…`, pas finalisés, et soit pas encore extraits, soit inscrits. Un épisode extrait se lit donc comme
    un autre. Plus rien n'attend : un échec passager se reprend au passage suivant, trois essais au plus.
  - **L'étape et sa sonde** (`rapprochement_bandeaux.py`) : à chaque passage, pour chaque épisode extrait, inscrit, ni
    finalisé ni publié, pas relu, et dont le fichier est `lu`, `rapprocher` demande au modèle les seuls bandeaux libres
    qu'elle n'a **jamais vus**, ou dont l'essai est dû. La sonde `a-rapprocher` lit sans verrou et n'écrit rien. Elle
    juge par la même fonction que l'étape, et rend 0 (un appel ou une écriture à faire), 3 (rien à faire, interrupteur
    coupé compris) ou 2 (un épisode est inconnu et il n'y a rien d'autre à faire, ou une fiche de la source est illisible).
    L'étape prend le verrou de la chaîne et refait le jugement dessus, juste avant d'écrire et de payer : un épisode relu
    entre les deux n'est pas touché. Une panne propre à un épisode (transcription, marque ou fichier de bandeaux
    inaccessibles) le rend **inconnu** : il ne compte pas pour du travail et les autres passent, mais il n'est jamais
    sauté en silence. L'étape le dit au journal et une fois au message, et rend 1 ; la sonde rend 2 tant qu'il n'y a pas
    de travail. L'erreur d'un épisode s'efface quand il réussit ou qu'il n'est plus rapproché (relu, finalisé).
  - **La marque** : `tools/output/rapprochement/<source>/<guid>.json` (le guid passé par `common.slugify`), hors de Git,
    écrite seulement sous le verrou de la chaîne. Elle contient l'empreinte de la transcription et, **pour chaque
    bandeau déjà vu** (clé : son début, sa fin, son titre et son accès), son état, ses essais, l'heure du dernier essai,
    la cause, la carte, et la reco retenue tant que sa carte reste à créer. Un bandeau est vu quand il a été demandé, ou
    classé fondu, rappel ou bruit au moment du rapprochement (état `couvert`, écrit sans appel). **Un geste d'Étienne
    ne relance jamais d'appel** : supprimer, fusionner ou renommer une carte, ou en créer une par le bouton puis la
    supprimer, ne rouvre aucun bandeau vu, parce que la marque est par bandeau et non par groupe (les groupes se
    refont à chaque passage, face aux cartes du moment). Seuls rouvrent la question un bandeau neuf (fichier relu) et
    une transcription changée, qui remet la marque à zéro. Une ré-extraction n'y touche pas. Une marque illisible est
    mise de côté une fois (`<guid>.json.abimee`) et repart vide ; une seconde fois, l'épisode est sauté et la panne
    dite.
  - **Les essais** : l'état `en-cours` s'écrit avant tout appel, avec un essai de plus. Un bandeau en échec (ou resté
    `en-cours` après une panne) se redemande au bout d'**une heure**, **trois essais au plus**, puis il est abandonné
    (`abandon`) : l'abandon s'écrit dans le passage du troisième échec, sans appel pour un `en-cours` à trois essais.
    Une heure illisible, sans fuseau ou dans le futur compte comme échue : le compte des essais borne tout. Une panne
    du client, ou un verrou tenu, n'écrit rien et ne compte aucun essai ; le client n'est créé qu'au moment d'un appel
    (un abandon, un `couvert` ou une création reprise n'en ont pas besoin). Une panne d'épisode avant toute écriture de
    la marque (client absent, disque refusé, fiche illisible) ne compte aucun essai non plus : son heure est retenue dans
    l'état de la chaîne (`rapprochementPannes`) et l'épisode attend une heure avant le passage suivant, pour que la page
    ne s'arrête pas toutes les 10 min ; `rapprocher --guid` la reprend tout de suite. Si la création de la carte échoue, la reco
    retenue reste dans la marque : au passage dû suivant, l'étape refait **la seule création**, sans appel (elle relit
    les cartes : une carte déjà là donne `couverte`, jamais un doublon).
  - **Les épisodes relus, finalisés ou publiés ne reçoivent aucun brouillon** : un brouillon rouvrirait un épisode
    relu, et la publication refuse un épisode finalisé qui en a un. « Relu » est la règle de la finalisation
    (`publier_episode.relu` : l'épisode a des recos, et aucune n'est en brouillon). Leurs bandeaux restent dans la liste
    de la relecture, avec leur bouton.
  - **Seuls les épisodes inscrits sont rapprochés** : aucun ancien épisode n'est rapproché à l'allumage de
    `RECO_BANDEAUX`. L'inscription vient de l'extraction (interrupteur mis) ou de `rapprocher --guid <GUID>`, qui
    exige l'interrupteur mis et un épisode extrait, ni relu ni finalisé ni publié, et refuse en disant pourquoi
    (`../deploy/venus/README.md`, « Relire un épisode »). Quand il n'y a rien à faire (fichier de bandeaux pas lu, tout
    vu ou en attente), il le dit au journal ; un épisode inconnu rend 1.
  - **L'appel** : le modèle relit les lignes de transcription de la fenêtre du groupe, de 90 s avant le début de
    chaque bandeau à 30 s après sa fin. La première ligne de l'extrait dit ce que l'écran affiche, et que l'œuvre peut
    être citée, comparée, dite en anglais ou approximativement. Des fenêtres qui se chevauchent font un seul appel
    (environ 4 appels par épisode, de 10 à 30 s chacun, sous le verrou de la chaîne : la page de validation reste
    arrêtée jusqu'à 2 min de plus). Le modèle est celui de l'extraction, puis son secours s'il est introuvable.
  - **La promo de l'émission** (le bandeau porte le titre de la source, « Un bon moment ») ne fait aucun appel :
    elle reste dans la liste, avec son bouton.
  - **Une carte au plus par groupe.** Une reco est refusée si elle porte le titre de la source, si son titre ne
    ressemble pas strictement à un bandeau du groupe (jamais au créateur), si sa citation n'est dite dans aucune des
    fenêtres de l'appel, si cette citation ne contient pas en entier, comme suite de mots,
    un titre nommé : le titre proposé, le titre de l'écran, ou le champ `dit` que le modèle ajoute (les mots exacts par
    lesquels l'œuvre y est nommée, son titre anglais ou inexact : « Strangelove » pour « Docteur Folamour », « Rumors »
    pour « Rumours » ; un `dit` d'un seul mot de moins de 4 lettres qui n'est pas un titre ne compte pas). Un mot
    courant du titre ne suffit pas, un titre court cité tel quel (« Her ») passe. La carte est refusée aussi si une carte de l'épisode a déjà un titre
    qui lui ressemble avec la même ressemblance stricte que celle des rappels. Le minutage de la carte est celui de la
    ligne où la citation est dite, jamais celui du bandeau ni celui que le modèle annonce.
  - **Une fiche illisible de la source arrête la réécoute** de l'épisode avant tout appel (toutes les fiches de la
    source se lisent, pas seulement celles de l'épisode) : une carte de l'audio qu'on n'a pas pu lire ferait un doublon.
    La sonde le dit au journal, avec le nom de la fiche (« fiche 0042.json illisible »), et rend 2 : l'étape ne se
    lance pas, et `tick.sh` note `echec a-rapprocher`. Elle n'envoie aucun message : lancer l'étape pour le seul message
    arrêterait la page à chaque passage. S'arrêter ne perd rien : les bandeaux restent dans la liste de la relecture,
    avec leur bouton. Une transcription absente ou illisible fait sauter l'épisode, sans le remettre à zéro. La page de
    relecture, elle, ignore une fiche illisible.
  - **Une panne à la création d'une carte** est dite pour son groupe ; les groupes suivants, déjà payés, sont créés.
    Si la carte était déjà écrite (« carte ds-0002 créée, mais … »), elle compte parmi les cartes retrouvées et sa
    cause est dite à part, sans « réécoute impossible ».
  - **Un doublon voulu** : si Étienne a fait une carte par « Créer la carte » (`extractors: ["bandeau"]`) puis qu'une
    ré-extraction retrouve la même œuvre à l'audio, la ré-extraction crée sa carte de l'audio sans toucher à la carte
    du bouton ; la relecture regroupe les deux. Ne pas créer la carte de l'audio la ferait perdre.
  - **La carte** est un brouillon, aux champs d'une carte de l'audio, avec `worker: bandeau` (une trace, qu'aucun
    code ne lit : la première ré-extraction avec le même modèle l'écrase). Son `extractors` est celui du fournisseur,
    car le schéma du site n'en admet pas d'autre. La chaîne ne touche jamais une carte de l'audio.
  - **Les messages** : le jour d'un épisode, deux messages, celui de l'extraction (d'avant les bandeaux), puis celui
    de l'écran. L'étape envoie le sien par épisode, **seulement s'il a quelque chose à dire** : une carte créée (même
    par une création reprise sans appel), un bandeau sans œuvre, la cause d'un échec, un abandon ou la marque mise de
    côté ; jamais pour la promo de l'émission, un groupe sans transcription, une simple écriture `couvert`, une carte
    déjà couverte ni un deuxième essai en échec. Il dit, dans l'ordre : « 🖥️ T : réécoute autour des
    bandeaux de l'écran », puis « + k carte(s) retrouvée(s) à l'audio grâce à l'écran », « (n bandeau(x) de l'écran sans
    œuvre à l'audio) » et « (réécoute impossible pour n bandeau(x) de l'écran : <cause>) » (des bandeaux, comme la liste
    de la relecture, et non des œuvres), puis, s'il y a lieu, « (réécoute abandonnée après 3 essais pour n bandeau(x) de
    l'écran : <causes>) » et « (marque du rapprochement illisible, mise de côté : l'épisode repart sans bandeau déjà vu) »,
    puis le lien de l'épisode. La cause d'un échec n'est dite qu'au premier essai du bandeau le plus neuf du groupe, puis à
    l'abandon : sinon une panne de l'API ferait un message par heure. Une carte créée est toujours dite.
  - **Ce qu'Étienne voit** : un bandeau dont l'audio ne dit pas l'œuvre, ou dont l'appel a échoué, reste dans la
    liste « sans carte » avec son bouton. Le bouton « Créer la carte » est le seul moyen de faire une carte du texte
    lu à l'écran, et c'est Étienne qui clique. Un bandeau lu quand l'épisode est déjà relu reste aussi dans la liste :
    créer sa carte plus tard rouvrirait un épisode relu. Un brouillon peut arriver pendant la relecture, pour un bandeau
    jamais vu et lu tard : le message le dit.
  - **Les liens des cartes tardives** : un bandeau ne modifie jamais une œuvre de l'audio. Quand l'épisode est déjà
    dans `liensCherches` (état de la chaîne), `chercher-liens` n'y repasse pas : l'étape cherche elle-même, sous le
    verrou et page arrêtée, les liens des **seules cartes qu'elle vient de créer** (`chercher_episode(..., ids=…)`), jamais
    ceux des brouillons de l'audio. Une panne de cette recherche est dite au journal : les liens se complètent à la
    relecture. Quand l'épisode n'est pas encore passé aux liens, `chercher-liens` du même passage les cherche tous,
    comme avant.
  - **Le coût** de chaque appel est une étape `banner_relisten`, comptée dans le coût de l'épisode quelle que soit
    l'intention que lui donne la télémétrie (`unknown` pour un appel de plus, `retry` pour le secours après un 404) ;
    l'empreinte de la consigne de l'étape inclut le texte de l'indication (`../docs/workflow-metrics.md`).
- **Les liens** : `liens_avant_relecture.py` saute les cartes faites par le bouton « Créer la carte » : leur titre lu
  à l'écran chercherait de faux liens, Étienne les ajoute après avoir corrigé le titre. Les cartes retrouvées à
  l'audio ont un vrai titre : elles reçoivent leurs liens comme celles de l'audio.
- **L'allocation** (`nouvelle_reco.allouer`, aussi celle de `/add-reco`) : le numéro est le plus grand de l'`id` et du
  nom de fichier, plus un (une fiche illisible ne fausse pas le numéro), et le fichier est créé sans jamais en
  remplacer un ; s'il existe déjà, le numéro suivant est pris et le journal le dit.
- **Mesurer sans écrire** : `python tools/mesure_bandeaux.py --source un-bon-moment --guids yt-AAA,yt-BBB [--sortie DOSSIER]`
  imprime chaque bandeau avec son sort, sa carte, l'écart, les deux plages, les deux titres et la raison, puis les cartes
  proposées et les totaux par sort. Il ne fait aucun appel réseau et n'écrit rien (son test compare le dossier avant
  et après) ; `--sortie` lit les fichiers d'un autre dossier que `tools/output`. Code 1 si un épisode n'a pas de fichier `lu`.
- **Mesurer la réécoute** : la même commande avec `--reecouter` fait de vrais appels au modèle (payants), un par fenêtre.
  Pour chaque groupe à créer, elle imprime le bandeau, la carte que le modèle proposerait (titre, créateur, minutage,
  citation), les recos refusées avec leur raison, les réponses vides et l'état du groupe, puis le coût relevé. Elle ne
  crée aucune carte et n'écrit aucun fichier de bandeaux ; avec `--sortie`, le rendu est aussi écrit dans
  `DOSSIER/reecoute.txt`. Son passage de télémétrie (intention `experiment`, une étape `banner_relisten` par appel) va
  dans la base habituelle, jamais sous `--sortie`.
- **La V2** reste en série (le modèle y reçoit encore les bandeaux) : une PR jumelle lui portera la même règle.

**Étapes** de `traiter_nouveaux_episodes.py`, appelées par `deploy/venus/tick.sh` :

```sh
python traiter_nouveaux_episodes.py --source un-bon-moment a-lire-bandeaux          # sonde : 0 un épisode à lire, 3 rien, autre code = échec
python traiter_nouveaux_episodes.py --source un-bon-moment lire-bandeaux --une      # un épisode par appel
python traiter_nouveaux_episodes.py --source un-bon-moment lire-bandeaux --guid <GUID>   # relire un épisode
python traiter_nouveaux_episodes.py --source un-bon-moment a-rapprocher                  # sonde : 0 un appel ou une écriture, 3 rien, 2 épisode inconnu ou sonde en panne, autre code = échec
python traiter_nouveaux_episodes.py --source un-bon-moment rapprocher                    # l'étape, sous le verrou de la chaîne
python traiter_nouveaux_episodes.py --source un-bon-moment rapprocher --guid <GUID>      # inscrire et rapprocher un épisode extrait (page arrêtée)
```

`--guid` passe outre l'interrupteur et « pas encore extrait » (un épisode déjà extrait se relit, pour la mesure ;
effacer son fichier avant). L'étape rend 0 même quand l'épisode échoue : l'échec est dans le fichier et au journal.

**Le banc de modèles** (`banc_modeles.py`) ne joint plus les bandeaux : le modèle ne les reçoit jamais (décision du
1/12/2026, voir plus haut). L'option `--guids <GUID>…` reste : ces épisodes-là, relus ou non, dans l'ordre donné (un
épisode inconnu, sans transcription ou nommé deux fois refuse tout). Le banc des bandeaux joints (consigne v2) a
perdu 5 recos validées : c'est ce qui a fait passer l'écran en parallèle.

## Tableau de bord `/bord` (R2 B du 27/11/2026, TB-1 C du 28/11/2026)

Une page du serveur de relecture, liée depuis son accueil. Ce qu'elle montre et son
exploitation : `../deploy/venus/README.md`. Modules :

- `review_routes_bord.py` : `GET /bord`, `POST /bord/reseau` (JSON `{kind, message}` pour le
  script de la page, sinon redirection 303 vers `/bord`) et `GET /polices/<nom>` (liste fixe).
- `bord_rendu.py`, `bord_rendu_blocs.py` : le rendu (pur) ; `review_bord.css` et
  `bord_client.js`, recopiés en ligne (la CSP n'admet que du style et du script en ligne).
- `bord_afaire.py` : la liste « À faire d'abord » (pure), que reprend le rappel du dimanche (`a_faire_depuis`).
- `rappel_dimanche.py` : le message Matrix du dimanche soir (une fois par semaine, `bord/rappel.json`),
  appelé par `deploy/venus/tick.sh` ; `--apercu` lit le cache : sans appel réseau, sans envoi ni écriture. Variable et exploitation : `../deploy/venus/README.md`.
- `bord_chaine.py` : l'épisode en cours, ses étapes et les passages de `tick.sh`
  (`passages.jsonl`, que `lance` de `tick.sh` remplit : un passage sans étape suivie dit « aucune
  étape suivie », car la détection et la transcription n'en sont pas) ; une fiche d'épisode illisible, ou lisible mais qui n'est pas une fiche YouTube (fichier `yt-*` dont
  le contenu n'est pas un objet ou dont le `guid` ne commence pas par `yt-`), est comptée et dite (« 1 fiche d'épisode
  illisible »), sinon un épisode plus ancien passerait pour celui de la semaine.
- `bord_reseaux.py` : les cases des réseaux, pour les 3 derniers publiés ; la vérification de la
  publication regarde les 10 derniers (`N_PUBLICATION`). Depuis le 2026-12-01, Instagram, Threads, Spotify,
  Deezer et SensCritique se lisent dans `tools/data/reseaux_publies.json` (`posts`, `cases_faites` : un réseau
  non enregistré est « pas enregistré », pas « à faire ») ; seul le commentaire YouTube se coche encore dans
  `reseaux.json`, sous le verrou `reseaux.lock`.
- `bord_resume.py` : le résumé que la chaîne envoie au site pour son tableau de bord (`construire`), sans
  réseau ni écriture ; un bloc illisible vaut `null`. Le témoin `tests/fixtures/bord/resume-exemple.json` fait
  le contrat avec `src/lib/bord/resume-recu.mjs`.
  Ses liens morts disent s'ils sont `retirable` ou pourquoi non (`a-la-main`, `tmdb`), par la même fonction que
  l'application des clics (`bord_contenu.jugement_du_lien`) : le site ne propose un bouton que si la chaîne
  acceptera le clic. Les recos se retrouvent par leur `id` (`bord_contenu.recos_par_id`, une table par passage), le
  nom d'un fichier n'étant pas l'id.
- `bord_envoi.py` : l'envoi de ce résumé (`POST /api/bord/resume`, clé `RECO_AUDIENCE_KEY` dans l'en-tête `X-Reco-Cle`,
  site de `SITE_URL`, aucune redirection suivie, réponse bornée à 100 000 octets), à la fin de chaque passage de
  `tick.sh` ; GitHub est rafraîchi d'abord. Sans clé : code 3, rien d'appelé ni d'écrit. Il garde l'issue dans
  `envoi.json` (`ok`, `refuse` ou `panne`, avec une phrase fixe, redite au résumé suivant ; jamais un texte du site)
  et les clics reçus (200 au plus, purgés à 90 jours) dans `actions-recues.json`, sous le dossier du tableau de bord.
  Un `actions: null` du site veut dire « inconnu » : le fichier n'est pas touché et aucune décision n'y est marquée
  envoyée.
- `bord_actions.py` : l'application de ces clics, juste après l'envoi. `youtube-fait` coche le commentaire YouTube ;
  `retirer-lien` retire l'adresse des `links` des recos que `liens.json` cite, sur une branche
  `contenu/liens-retires-<instant>` (une par passage, copie d'`origin/main`, `branche_de_contenu`), avec la fonction
  que la relecture appelle aussi (`review_routes_reco.retirer_lien`). Une adresse absente de `liens.json` est
  refusée : la clé de `/audience` suffit à forger un résumé. Chaque clic reçoit son issue (`appliquee`,
  `pr-ouverte`, `refusee`, avec sa raison) dans `actions-recues.json`. Codes : 0, 3 (rien à faire), 1 (panne).
  Variable : `RECO_GITHUB_TOKEN` pour ouvrir la PR. Décision du 2026-12-01.
- `bord_distant.py` : l'audience du site, lue par `GET /api/bord` avec `RECO_AUDIENCE_KEY` ;
  la page ne lit que le cache `distant.json`, `python tools/bord_distant.py rafraichir` le
  relit (lancé détaché par la page quand il a 10 min, sa sortie ajoutée à `distant.log`,
  remis à zéro au-delà de 200 Ko). Chaque lancement inscrit son heure dans `lance-<source>`
  (`lance-audience`, `lance-github`) : tant qu'il date de moins de 2 min (`LANCEMENT_MIN`), aucun
  autre ne part, donc une page appelée en boucle n'empile pas de processus.
  Un marqueur illisible ou daté du futur compte comme absent. Pendant ces 2 min, la page dit
  « lancée » (`relance` vrai) tant que le lancement est en route ; un lancement raté laisse son
  marqueur, noté « echec », et la page dit qu'il n'a pas pu être lancé. Des données « ok » de plus de 20 min (2 fois la
  fraîcheur, `donnees_perimees`) sont dites « Périmé » pour l'audience comme pour Santé ; leurs
  lignes de « À faire d'abord » et du message du dimanche restent des tâches, avec
  « (données du jj/mm) ».
- `bord_rendu_audience.py` : la colonne Audience (pure) ; `bord_rendu_blocs.bloc_signalements`
  et `bord_afaire.lignes_signalements` lisent les signalements dans le même état, avec leur
  total (`bord_afaire.total_signalements`) : le site n'envoie que les 5 plus récents, et un cache
  sans `total` se rabat sur la longueur de la liste. La carte dit « Périmé »
  comme la colonne Audience (`bord_distant.donnees_perimees`).
- `bord_github.py` : les PR ouvertes et fusionnées, la CI de `main` et le dernier déploiement,
  lus par l'API publique de GitHub (jeton `RECO_GITHUB_TOKEN` facultatif) dans le même cache
  `distant.json` et sous le même verrou que l'audience. La CI de `main` saute les exécutions
  « annulées » (`ci.yml` annule l'exécution en cours quand une nouvelle démarre), comme le
  déploiement saute les « sautées ». Les PR ouvertes sont rangées en trois groupes : `episodes`, `sorties`
  (`contenu/sorties-*`) et `liens` (`contenu/liens-retires-*`, ouvertes par `bord_actions`, décision du 2026-12-01).
- `bord_systeme.py` : coûts et modèles (télémétrie locale) et image de la chaîne (`compose.yml`).
- `bord_contenu.py` : sorties à venir, graphies apprises et liens morts, lus sur le disque ; et
  `jugement_du_lien` : une adresse est retirable si elle figure dans les `links` d'une reco citée par le
  rapport, sinon `a-la-main` (`customLinks`) ou `tmdb` (`watchProviders`).
- `bord_rendu_systeme.py` : les blocs « Santé et versions », « Coûts et modèles », « Sorties à
  venir », « Liens morts » et « Graphies apprises » (purs).
- `review_polices/` : Bebas Neue et Inter en WOFF2, copiées de `@fontsource`, licence OFL.

**Ce que dit « inconnu »** (28/11/2026) : la source n'a pas pu être lue
(pas encore lue, en panne, forme inattendue, rapport absent). Ce n'est jamais « aucun », « 0 $ »
ni « verte » : un « aucun » est une vraie mesure (la liste lue est vide). Sur la page,
une ligne « inconnu » de « À faire d'abord » est grisée et ne compte pas.

**Les durées et les dates** : une durée passe aux jours dès 48 h (« il y a 2 j 7 h »),
le premier du mois s'écrit « mardi 1er décembre », et un passage de la chaîne qui n'est pas du jour même
(heure de Paris) porte son jour (« sam. 23 h 05 »), ou sa date (« 22/11 10 h 00 ») au-delà de 6 jours. Le déploiement est « réussi » et la CI « réussie » ; une ligne
« ouvrir puis fusionner la PR de … » (branche poussée, aucune PR) a un bouton « Créer la PR », les autres « Ouvrir la PR ».

**Les largeurs** : 39 pouces à partir de 2 200 px (cinq colonnes) ; en dessous, 13 pouces (menu, colonne
principale, chaîne à droite) ; de 901 à 1 240 px la chaîne passe sous l'audience pour qu'elle garde au moins
environ 480 px (mesuré dans Edge sans interface : 558 px à 901 px de large, 633 px à 976 px) ; téléphone sous 900 px.
La page déclare `color-scheme: dark` (barres de défilement sombres).

| Bloc | Source | Fraîcheur |
|---|---|---|
| Santé et versions | `bord_github` : CI de `main`, dernier déploiement ; image selon `compose.yml` | cache `distant.json`, relu en arrière-plan au-delà de 10 min ; l'âge est affiché, « Périmé » au-delà de 20 min ; pannes de la CI et du déploiement, jeton refusé dits |
| Coûts et modèles | `bord_systeme` : 7 derniers jours et 7 d'avant, par modèle ; modèles d'extraction et de secours | à chaque affichage (disque local) |
| Sorties à venir | `bord_contenu` : recos validées dont `releaseDate` tombe dans les 30 jours avant ou après aujourd'hui ; `jours <= 0` : « déjà sortie », puis « en relance », « pas de relance » ou « relance : inconnu » selon le registre | à chaque affichage ; les à venir d'abord (la plus proche en tête), puis les passées (la plus récente en tête), 10 au plus, puis « + N autres » |
| Graphies apprises | `bord_contenu` : registre `tools/output/graphies/registre.json`, les 5 plus vues | à chaque affichage |
| Liens morts | `bord_contenu` : résumé `tools/output/bord/liens.json`, écrit par `verifier_liens.py externes` (contrôle du lundi) | « ancien » au-delà de 8 jours (comptés en jours de Paris) ; « inconnu » avant le premier contrôle ; 10 liens au plus, puis « + N autres » |

Une adresse devient un lien seulement si elle commence par `http://` ou `https://` (liens morts)
ou si c'est du `https` vers `github.com` (PR, CI, déploiement) ; sinon elle reste du texte
échappé. Les lignes de « À faire d'abord » : `publication` (chaque épisode récent se rapproche de sa
branche `contenu/<slug>` : « fusionner la PR de S6·E12 » si elle est ouverte, rien si elle est fusionnée,
« ouvrir puis fusionner la PR de S6·E12 » avec le lien de comparaison si la branche est poussée sans PR,
comme sur venus sans jeton GitHub, et « publication de S6·E12 : inconnu » (grisée) si les PR
fusionnées n'ont pas été lues ; toute autre PR `contenu/*` ouverte, faite à la main ou d'un épisode plus
ancien, est une tâche, « fusionner la PR #N : titre », car une PR ouverte est à fusionner ou à fermer ;
la vérification porte sur les 10 derniers publiés, pas sur les 3 des cases des réseaux, car la chaîne
ne crée pas de PR et un épisode non fusionné ne doit pas disparaître en vieillissant ; au-delà, une
note grisée dit « N épisodes plus anciens non vérifiés » (seuls comptent ceux absents du clone), aussi
sans GitHub lisible ;
sans GitHub lisible, l'état de la chaîne ; sans état de la chaîne, les PR ouvertes se listent et
« publication des épisodes : inconnu » est grisée), `sorties` (PR ouvertes de sorties `contenu/sorties-*` ; les
relances partent seules, rien à faire pour Étienne : décision du 28/11/2026) et `liens` (nombre
de liens morts du dernier rapport ; au-delà de 8 jours, une ligne grisée « rapport ancien » qui ne compte
pas ; puis une ligne « fusionner la PR des liens retirés » par PR `contenu/liens-retires-*` ouverte, aucune
n'étant coupée ; sans GitHub lisible, cette ligne ne dit rien de plus, `publication` et `sorties` disant déjà
« inconnu »). L'étape « Publié » de la chaîne se lit aussi sur la PR fusionnée (sa date de fusion).

Les PR fusionnées s'accumulent d'une lecture à l'autre (par branche, la date de fusion la plus
récente, 200 au plus) : la fenêtre de GitHub ne compte que les 30 PR fermées les plus récentes, et une
panne de cet appel garde la liste d'avant, mais les PR fusionnées se disent alors « non lues » : « inconnu »,
jamais « ouvrir puis fusionner » sur une liste peut-être incomplète. La chaîne, elle, lit la liste gardée malgré la panne : une PR fusionnée le reste, et « Publié » ne repasse pas à « à venir ». Limite connue : une branche `contenu/<slug>` réutilisée pour
un nouvel épisode est masquée par sa PR fusionnée d'avant (même branche, donc « fusionné ») ; rien n'est
codé contre cela, la chaîne ne réutilise pas de branche.

Les états vivent sous `tools/output/bord/` (`RECO_BORD_DIR` pour les essais), hors de Git.

---

## Limites & risques connus

- **Coût API** : l'extraction appelle le modèle (défaut `claude-sonnet-4-6`) une
  fois par *chunk* de transcription (~24 000 caractères). Un épisode long =
  plusieurs appels. Leviers pour réduire le coût : `--batch` (Message Batches
  API, **−50 %**), un modèle moins cher via `--model`/`--extract-model` (ex.
  `claude-haiku-4-5`), et `--limit`/`--dry-run` pour valider avant. Les
  transcriptions longues sont découpées (chunking) pour rester dans le contexte.
- **Durée de transcription** : Whisper en CPU est lent (plusieurs minutes par
  épisode, davantage avec `medium`/`large`). Un GPU CUDA accélère fortement
  (adapter `device="cuda"` dans `transcribe.py`).
- **YouTube** : si un épisode n'a qu'une `youtubeUrl`, yt-dlp télécharge l'audio
  pour le transcrire. Les **sous-titres YouTube ne sont pas utilisés**
  (souvent absents/auto-générés peu fiables) — on transcrit l'audio. yt-dlp peut
  casser si YouTube change son site (mettre à jour `yt-dlp`).
- **Qualité d'extraction** : le LLM peut manquer des recos implicites ou en
  proposer de douteuses. D'où l'étape de **relecture humaine** obligatoire avant
  `validated`. Les `year`, `creator`, `timestamp` doivent être vérifiés.
- **Numérotation des recos** : l'`id` (`<prefixe>-NNNN`) est attribué de façon
  incrémentale par source. Supprimer manuellement des fichiers peut créer des
  trous (sans conséquence pour le site).
```
