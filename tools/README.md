# Pipeline de collecte — Reco

Pipeline **semi-automatique** qui alimente le site « Reco » (recensement des
œuvres recommandées dans des podcasts). Il produit des fichiers JSON conformes
au contrat de données (voir `../DATA_SCHEMA.md` et `../src/lib/catalog/schemas.ts`),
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
- **Tesseract 5** avec les langues `fra` et `eng`, pour la lecture des bandeaux
  (`lire_bandeaux.py`) ; dans l'image de la chaîne depuis PR-BANDEAUX.
  Vérifier : `tesseract --list-langs`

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

### Banc d'essai des modèles et des consignes

`banc_modeles.py` rejoue l'extraction sur des épisodes déjà relus et la compare à la relecture
(retrouvées, déjà écartées, autres, doublons, coût) ; rien n'est écrit dans le corpus, le rapport va dans
`output/banc_modeles/`. Une proposition ne retrouve **qu'une** validée (appariement un pour un) :
d'abord les titres égaux une fois normalisés, puis, sur le reste, un appariement maximal (une validée
au titre large, « Karma », ne prend pas la proposition d'une autre, « Karma Police »). Deux cartes
« Karma » validées et une proposition « Karma » donnent 1 retrouvée sur 2. Une proposition de plus pour
une validée déjà retrouvée (l'album et le film « Karma » pour une seule validée) va dans la colonne
`doublons` : retrouvées + déjà écartées + autres + doublons = candidats.

```powershell
python banc_modeles.py --source un-bon-moment --modeles claude-opus-5-5 --guid <GUID> [<GUID> …]
python banc_modeles.py --source un-bon-moment --modeles claude-opus-5-5 --guid <GUID> --consigne ancienne.json
```

`--consigne <fichier>` (décision du 30/11/2026, PR-EXTRACTION § 6, T3b) remplace, pour ce passage et
tous ses modèles, le message système et le gabarit de `consigne_extraction.py` :

```json
{"systeme": "Tu es un assistant…", "gabarit": "Extrait du podcast « {podcast_title} » ({hosts}). Types : {types}.\n{chunk}"}
```

Les deux clés sont des chaînes non vides ; le gabarit s'écrit comme `USER_TEMPLATE` (champs
`{podcast_title}`, `{hosts}`, `{types}`, `{noms}`, `{chunk}`, accolades JSON doublées, `{chunk}` obligatoire).
Un fichier invalide est refusé avant tout appel, avec un message qui dit quoi corriger. Les étapes de
télémétrie portent l'empreinte `prompt_sha256` de ce fichier et `prompt_version` = `banc-consigne`
(pas `recos-extraction-v6`, pour ne pas mêler un rejeu aux passages de la consigne courante), et le
rapport note sa clé `consigne` (chemin, empreinte et version ; sans `--consigne`, `chemin` vaut `null`,
l'empreinte est celle du module et la version `recos-extraction-v6`).

Le banc, comme la chaîne, envoie la transcription seule : il ne joint plus les bandeaux de l'écran (1/12/2026).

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

**Deux œuvres de même titre** (PR-EXTRACTION, 30/11/2026, après l'album et le
film « Karma » fondus sur S6-E11) : deux candidates ne sont deux œuvres
qu'avec deux preuves à la fois, des types sans parenté et des créateurs
différents (règle #218 de la V1, `reco_dedup.oeuvres_distinctes`). La fusion
des morceaux d'un épisode (`fusion_candidates.py`) l'applique groupe par
groupe ; une candidate qui pourrait rejoindre deux œuvres distinctes reste à
part, avec une ligne au journal, et la relecture la montre en doublon. À
l'écriture, une carte déjà créée ou complétée par le même passage n'est plus
candidate. Une candidate sans créateur n'apporte pas à une carte qui en a un un
type d'une autre famille. Deux candidates ambiguës identiques d'un même passage
(mêmes types, « autre » mis à part, et même créateur, vide compris) se fondent en
une seule carte, au premier minutage ; la seconde n'écrit pas « mise à part » au
journal, seulement sa fusion.

**Mot du titre jamais prononcé** (même PR) : la relecture signale un mot du
titre (4 signes au moins, hors nombres) que la transcription ne contient pas,
même approché (ressemblance sous 0,70, accents gardés) :
`signaux_noms.py`, signal `name-unheard` de `review_signals`. Il vise les
noms mal entendus par le modèle (« Pierre Thévenoux » pour Pierre Hilleret).
Sans transcription, pas de signal et une ligne au journal. Un mot affiché sur
un bandeau de l'épisode compte comme entendu (`signaux_noms.hors_bandeaux`).

**Les bandeaux lus à l'écran** (PR-BANDEAUX, demande du 30/11/2026 : « les
bandeaux est un excellent détecteur des oeuvres qui complète très bien
l'extraction audio et que moi, ensuite, peux valider comme reco ou
citation ») :

- `bandeaux.py` : le tri des images par le rose du cadre, le regroupement des
  lectures en bandeaux (titre, accès, début, fin), le contrôle du fichier et
  l'appariement un pour un d'un bandeau à une carte (titre égal, puis proche, à
  90 s au plus ; une carte sans minutage ne s'apparie pas).
- `lire_bandeaux.py` : l'étape `lire-bandeaux [--une] [--guid g]` de
  `traiter_nouveaux_episodes.py` (sonde `a-lire-bandeaux`). Elle télécharge la
  vidéo seule (720p au plus, en AV1 de préférence : le H.264 se lit moins
  bien, mesuré le 1/12/2026 ; le SDR avant le HDR, plus pâle une fois décodé),
  lit une image par seconde de la zone du bandeau,
  ne passe à Tesseract que les secondes roses, en gris, et écrit
  `output/bandeaux/<source>/<guid>.json` : `lu`, `sans` (épisode Acast, vidéo
  retirée ou privée, trois essais ratés) ou `a-reprendre`. L'essai est compté
  avant le téléchargement : une coupure compte, et une exception imprévue laisse
  son type et son message dans la raison du fichier. L'extraction n'attend plus
  ce fichier (1/12/2026, « en parallèle ») : un fichier absent, abîmé (JSON
  illisible ou hors forme : il est relu comme s'il était absent) ou `a-reprendre`
  ne retient pas un épisode transcrit. La lecture continue tant que l'épisode
  n'est pas finalisé, avec trois essais au plus avant `sans`, derrière
  `RECO_BANDEAUX=1` (`bandeaux_v2.py` : la sonde et l'étape ne passent à la copie
  que les épisodes **suivis**, transcrits, `yt-…`, pas finalisés, et soit pas
  extraits, soit inscrits au rapprochement, avec un état où `extracted` est
  vide, sinon un échec passager suivi d'une extraction dans le même tour les
  aurait perdus ; sauf avec `--guid`, qui passe outre ce filtre et l'interrupteur).
  **L'arriéré n'est plus lu** (B2b, 1/12/2026, comme la V1) : `extraire` inscrit
  l'épisode au rapprochement avant l'appel du modèle, sous `RECO_BANDEAUX=1`
  seulement ; un ancien épisode extrait sans inscription n'est jamais lu ni
  rapproché (la lecture de « T2-1 », jusqu'à B2b, est retirée). Pour en relire
  un : `lire-bandeaux --guid`, puis `rapprocher --guid`.
  La relecture, qui lit ce même fichier pour chaque carte, ne dit un fichier
  abîmé qu'une fois par état du fichier.
- `cadres_bandeaux.py` : la lecture par cadres (décision du 1/12/2026, mesure
  « OK » sur les vidéos réelles). `lire_bandeaux._tesseract` repère le cadre
  rouge du titre et le cadre violet de l'accès (Pillow), puis lit chaque ligne
  à part (`--psm 7`, et `--psm 13` pour un mot seul) : 73 titres exacts sur 77,
  contre 20 en lisant la bande entière en gris.
- **L'adresse web et le compte d'une association** (décision « BANDEAUX A » d'Étienne, 28/12/2026, après deux
  bandeaux de S6-E14 manqués à la fin de la vidéo ; repris de la V1). Une ligne d'accès qui contient une adresse web
  (`HTTPS://`, même mal lue en « HIIPS.// », `WWW.`, ou un nom finissant en `.ORG`, `.COM`, `.FR`…) est un accès
  (`personnes_bandeaux.ADRESSE_WEB`), sauf si le titre ou un nom du domaine ressemble en entier au nom d'un animateur
  ou d'un invité, ou contient son prénom et son nom ensemble : son site n'est pas une œuvre. Une ligne à « @ » est un accès si ni le titre ni le compte ne ressemblent à
  une personne, morceau compris : « L'ARSLA / @ARSLA_ » est gardé, « LUCIANE VERNOIS / @LUCIANEVERNOIS » reste une
  personne. La ressemblance : seuil 0,8 sur le nom entier ou un mot de 4 lettres au moins ; un nom plus court se
  cherche comme mot entier, ou devant un « _ » (« Lou » n'écarte pas « LE LOUVRE », « Max » n'écarte pas « @HBO_MAX »).
  Les noms viennent de `hosts` de la source et des
  invités de l'épisode (`guests`, sinon le titre). Sans animateurs connus (source illisible ou sans `hosts`), aucun
  compte n'est gardé, une adresse web l'est, et le journal dit « animateurs indéterminés ». Une seconde mal lue du
  bandeau d'un invité (« G4ST0N LEBL4NCH ») ne fait pas une œuvre : elle tombe si, à 3 s au plus, autant de lectures
  au moins de la même ligne (titre et accès ressemblants) ont reconnu la personne ; l'invitée « MARIE DUPONT » ne fait
  donc pas tomber « MARIE-ANTOINETTE », et un accès connu (« DISPONIBLE SUR … ») ne tombe jamais. Un accès à moitié
  apparu (« WWW.GAST ») ne fait rien tomber : limites acceptées en tête de `personnes_bandeaux.py`.
- **Les lignes à vérifier** : une ligne lue que ni un bandeau, ni une promo, ni un compte « @ » n'explique va au
  journal et dans le fichier (`inconnus` : au plus 20, une par bandeau, avec sa première seconde et son titre ;
  `inconnus_total` : leur nombre). Une adresse web écartée pour un nom proche d'une personne de l'épisode (« KARMA »
  et un invité Karim), un compte écarté pour son titre seul (« KARMA / @KARMA_LEFILM »), ou un bandeau écarté par ses
  lectures voisines, y va aussi, marqué `personne`, dans le fichier seulement (toutes les issues : table en tête de `personnes_bandeaux.py`). La page de relecture les montre sous
  les bandeaux, avec leur minutage (« Lignes lues à l'écran, à vérifier ») et la raison de l'écart. Une liste
  abîmée est laissée de côté à la lecture (les bandeaux restent lus, la page dit « inconnu ») et refusée à l'écriture.
- `nouvelle_reco.py` : la création d'une carte brouillon (`allouer`, bouton
  `/add-reco` et cartes de bandeau), sous la garde d'écriture M-05. La
  numérotation est celle de `noms_fichiers`, lisant le nom du fichier ET l'`id`,
  et c'est aussi celle de l'extraction (`extract_recos._next_reco_index`) : une
  seule règle. Copie adaptée de la V1, gardée par `tests/test_copies_v1.py`.
- `cartes_bandeaux.py` (copie de la V1) range un bandeau de l'écran face aux
  cartes de l'audio, et `review_bandeaux_v1.py` (copie de la V1) juge par elle la
  relecture des bandeaux ; leurs empreintes sont dans `tests/test_copies_v1.py`.
- `rapprocher` / `a-rapprocher` (B2b, 1/12/2026) : l'étape de `traiter_nouveaux_episodes.py` sur
  `rapprochement_bandeaux.executer` (copie adaptée de la V1) et la sonde `bandeaux_v2.a_rapprocher`, derrière
  `RECO_BANDEAUX=1`. Codes : 0 (fait, ou client en panne dit une fois), 75 (verrou tenu), 1 (vraie panne, ou
  `--guid` refusé) ; la sonde rend 0 (travail), 1 (rien), 2 (panne). Les cartes créées cherchent leurs liens seules
  (`liens_avant_relecture.chercher_episode(ids=)`, qui ne touche jamais une carte de l'audio) ; `brouillons_episode.py`
  en est sorti et ne rend pas les cartes du bouton de bandeau. Dans le tour, `lire-bandeaux` puis `rapprocher` passent
  tout en dernier (B4) : une lecture coupée par sa borne ou une vraie panne ne retarde ni l'audio, ni les liens, ni la
  finalisation. `rapprocher --guid <guid>`, à la main, arrête la relecture, inscrit l'épisode et oublie une panne retenue.
  **Interrupteur** : `RECO_BANDEAUX=1` met tout en service (lecture, inscription, rapprochement, panneau) ; absente ou
  autre, tout est coupé et la page est celle d'avant.
- `sorties` / `a-sorties` (R4b-T4, 8/12/2026 ; « R4 B », « Q4 A ») : la relance quotidienne des sorties annoncées. L'étape
  est `sorties_annoncees.py --source <source>` ; elle passe dans le tour après `rapprocher` et avant `graphies`, sous le
  verrou de la chaîne et relecture arrêtée. Sa sonde `a-sorties` est une sonde de `traiter_nouveaux_episodes.py`
  (`sorties_annoncees.sonde`) : elle rend 0 s'il y a du travail (une carte en fenêtre à chercher, un ⏳ ou une annonce 🗓️ à envoyer, une carte illisible
  pas encore signalée, l'alerte d'un interrupteur coupé pas encore partie ; revue de R4b, tour 1, 8/12/2026), 1 (rien : la
  relecture reste ouverte) quand `RECO_SORTIES_ANNONCEES` n'est pas exactement `1`, avant 6 h, le jour déjà traité (hors
  alerte d'interrupteur) ou sans rien de tout cela ; elle compte aussi un signal ou une panne de carte à effacer (revue,
  dernier tour). Une carte dont une écriture échoue reprend ses octets d'avant, la panne se dit une fois et les autres
  cartes passent ; mais une fois la fiche réunie, la carte garde ses liens, la panne se dit une fois et rien n'est
  retenté le lendemain. Chaque message parti se note dans l'état tout de suite. Codes de
  l'étape : 0 (fait), 75 (verrou tenu : fin du tour sans alerte), 1 (état illisible : alerte, fin du tour). Interrupteur :
  `RECO_SORTIES_ANNONCEES=1`, en plus des trois d'O2-7 (`RECO_LIENS_REGLES`, `RECO_OEUVRE_RELECTURE`, `RECO_RATTACHEMENT`).
- Le modèle d'extraction ne reçoit plus les bandeaux (chaîne, lot, banc) : la
  consigne n'a plus le paragraphe « [À L'ÉCRAN] » depuis `recos-extraction-v5`, et la
  mesure `screen_banner_lines` n'existe plus. `lire_bandeaux.texte_a_extraire`
  reste dans la copie de la V1, sans appelant.
- `consigne_extraction.py`, `recos-extraction-v6` depuis le 31/12/2026 (report de la PR #295 de la V1,
  « PISTES A » et « CITATIONS B ») : la consigne demande aussi les citations au sens strict et les appels à
  agir lancés aux auditeurs, chaque objet porte `kind` (« reco » ou « citation ») et elle reçoit la liste des
  noms déjà validés.
- `contexte_extraction.py` : ce que la consigne reçoit de l'épisode. `intervenants` (animateurs et invités du
  titre) et `noms_valides` : les créateurs et artistes des recos validées des 20 épisodes précédents de la même
  source, par fréquence (300 au plus), et les graphies déjà corrigées par l'éditeur. Seuls les épisodes plus
  anciens comptent, pour qu'un banc sur un épisode relu ne lui souffle pas ses propres réponses. Un créateur
  ne se découpe sur « & », « , » ou « et » que si chaque morceau est un nom complet : « Earth, Wind & Fire »
  reste entier. Une reco illisible ou mal formée est sautée et comptée dans le journal. Le traitement en lot
  lit le corpus une seule fois (`charger_corpus`). La chaîne, le lot et `banc_modeles.py` passent la même
  liste ; `eval_local_llm.py`, `compare_extract.py`, `compare_4_llms.py`, `retry_gpt4o.py` et la réécoute des
  bandeaux n'en passent pas (« pas de liste »).
- `reco_dedup.py` : deux brouillons classés l'un « reco », l'autre « citation » restent des doublons possibles,
  et se fusionnent ; la carte gardée conserve sa nature. Seules une reco et une citation toutes deux validées
  ne sont jamais réunies.
- La relecture (`review_bandeaux.py`) liste en tête de la page d'un épisode les
  bandeaux qu'aucune carte ne couvre, écartées comprises, avec « Créer la
  carte » (`POST /add-bandeau`, champs `guid`, `rang` et `debut` ; le serveur
  relit le fichier, refuse un bandeau déjà couvert ou dont le début a changé,
  et crée un brouillon avec `timestamp`, `transcriptSource: "youtube"` et
  `extractors: ["bandeau"]`). « Aucun bandeau lu » n'est dit que pour un
  épisode d'une heure ou plus, ou de durée inconnue. Sur une carte dont le
  bandeau porte un autre titre, « À vérifier » montre « Écran : « titre » »
  (`review_signals.titres_ecran`, calculé une fois par page). Pour un épisode
  dont la lecture est abîmée ou « à reprendre » et que la chaîne ne suit plus
  (finalisé, ou extrait sans inscription), le panneau dit « lecture abandonnée »
  avec sa raison et donne les commandes à copier : `outil-v2.sh lire-bandeaux
  --guid <guid>`, puis `outil-v2.sh rapprocher --guid <guid>` (la première seule
  si l'épisode est finalisé) ; si l'état de la chaîne est illisible, « suivi
  inconnu », sans commande.
- « Sortie annoncée » (R4 B, 27/11 ; Q1 A, 7/12) : « Corriger » offre le champ `releaseDate` (album, musique, livre,
  jeu) quand `RECO_LIENS_REGLES`, `RECO_OEUVRE_RELECTURE` et `RECO_RATTACHEMENT` valent tous `1` ; la date va sur la
  fiche (propriétaire) et sur ses cartes, `year` la suit (`review_edit_sortie.appliquer_sortie`). Une date refusée
  n'empêche pas d'enregistrer le reste, avec un avertissement ; un `tools/.env` illisible fait tomber le formulaire.
  Le site affiche « Sortie annoncée le … » jusqu'au jour de la date compris, à l'instant de la publication servie.

---

## Tableau de bord du site (`/bord`, BV-4a)

La chaîne envoie au site un résumé de son état (passages, épisode, « À faire », liens morts, système, graphies) ; le site
l'affiche sur `/bord`. Deux commandes, lancées sous le verrou et les bornes du shell de l'hôte :

```bash
python tools/bord_resume.py   # affiche le résumé qui partirait maintenant ; n'envoie rien
python tools/bord_envoi.py    # construit le résumé et l'envoie : POST /api/bord/resume
```

Codes de sortie de `bord_envoi.py` : **0** le site a gardé le résumé ; **1** panne qui se retente au tour suivant (réseau,
délai, 5xx, 429, 409, réponse illisible, connexion coupée) ; **2** refus qui demande une action
(adresse, résumé trop gros, horloge en arrière, 400, 401/403/404, redirection, défaut de code) ; **3** clé absente (rien
n'est lu ni écrit) ; **4** site indisponible (page de maintenance) ; **5** le site a gardé le résumé mais `envoi.json` ou
`resume-envoye.json` ne s'écrit pas : ce n'est pas un échec de l'envoi, le shell ne le compte pas et lève l'alerte `bord-note`.
Un verdict qui n'est pas « gardé » garde son code même si `envoi.json` ne s'écrit pas. Les codes 70, 75, 124 et 137 sont ceux
du shell. Si le shell donne `RECO_BORD_PASSAGE`, `envoi.json` porte aussi `passage` : l'identifiant que `bord-v2.sh` relit
pour ne citer que la raison de son passage.

Tous les contrôles jouent avant l'envoi : clé, adresse, corps de 64 Kio au plus (les listes sont coupées par la fin, sinon
refus), `genere` pas plus ancien que le dernier envoi gardé, et aucun bouton interrupteur coupé (Q-B4a-5, option A : `reseaux`,
`sorties` et `actions` valent `null`, aucun lien n'est retirable). Chaque envoi écrit `envoi.json` (`etat`, `quand`,
`raison`) ; le suivant le reporte dans son bloc `envoi`. `resume-envoye.json` garde le dernier résumé que le site a accepté.

| Variable | Rôle |
|---|---|
| `RECO_AUDIENCE_KEY` | la clé du site (jamais écrite dans un fichier, un journal ni à l'écran) ; absente : code 3 |
| `RECO_BORD_URL` | l'adresse du site, `https://hôte[:port]` sans chemin ; `http://` n'est admis que vers la boucle locale |
| `RECO_BORD_ESSAI_HTTP` | `1` : autorise `http://` vers la boucle locale (essais) ; toute autre valeur le refuse |
| `RECO_BORD_CLICS` | l'interrupteur des clics du `/bord` (BV-4b-1, T3) : coupé par défaut ; `1` seul l'allume. Allumé, la chaîne écrit `remises.json`, joint les rapports des clics au résumé et la garde C6 se relâche |
| `RECO_BORD_DIR` | le dossier de `envoi.json`, `resume-envoye.json` et `distant.json` (défaut : `output/bord`). Sous la garde d'écriture (`RECO_GARDE_ECRITURE=1`, le service `bord`), il doit tenir dans `output/bord`, le seul que la garde laisse écrire (`garde_ecriture.dossier_bord()`, source unique) ; sinon il est refusé au journal et `output/bord` sert |

Interrupteur coupé, si le site remet des clics dans sa réponse, la chaîne n'en applique aucun : une alerte `bord-clics` au
journal et le nombre dans la raison de `envoi.json`. Allumé, un 200 qui porte une liste `actions` écrit `output/bord/remises.json`
(`{id, type, cible, vu}` ; une liste vide l'écrase, `actions: null` le laisse), et `bord_resume` y lit les clics à juger. L'alerte
`bord-clics` vise un clic sans rapport : `youtube-fait` depuis 48 h, `retirer-lien` après un passage de l'étape `bord-clics` du tour.

**Le bloc `reseaux` et la case YouTube** (BV-4b-1, T5 ; `tools/bord_reseaux.py`). Interrupteur `RECO_BORD_CLICS` allumé, le résumé porte le bloc `reseaux` : les trois derniers épisodes publiés **au registre du publieur** (pas `state["published"]`), chacun avec `titre`, `commentaire` (le texte à poster sous la vidéo, `null` une fois coché ou illisible), et les six réseaux. `youtube` est « à faire » ou « fait » avec sa date. Les cinq autres se lisent dans `tools/data/reseaux_publies.json` (écrit par `reseaux_episode.py --enregistrer`), jamais « à faire » : « fait » avec l'adresse du post (`instagram`, `threads`) ou sans (`spotify` et `deezer` sur le compte `titres`, `senscritique` sur `oeuvres`, 0 compris), sinon « pas enregistré » ; la date est celle de l'entrée. Une adresse ou une date que le site refuserait vaut `null` ; un fichier illisible laisse les cinq « pas enregistrés », avec une ligne au journal (la table d'états est en tête du module). Un guid que `cible_valide` refuserait est écarté avant l'écriture (sinon le site refuserait tout le résumé) ; un registre ou un `reseaux.json` illisible met le bloc à `null` et les clics attendent. `bord_envoi` construit le résumé avec `appliquer_cases=True` : la case des clics `youtube-fait` remis se coche dans `output/bord/reseaux.json` (sous `reseaux.lock`, atomique, octets `\n`) avant que leur rapport « appliquée » soit jugé, donc avant le `POST` ; l'affichage (`python tools/bord_resume.py`) n'écrit rien.

**Les sorties TMDB du `/bord`** (BV-4b-2, T2 ; décision « Q-B4a-3 A », 7/12/2026 ; `tools/sorties_tmdb.py`, `tools/bord_sorties.py`). `bord-v2.sh` lance, après l'envoi et sous le même verrou, `python sorties_tmdb.py --source un-bon-moment` avec sa propre borne (`RECO_BORD_SORTIES_BORNE`, 270 s). Le module ne fait son passage qu'une fois par jour de Paris, à partir de 6 h : il interroge TMDB sur les recos validées de type film ou série (300 appels et 200 s au plus, chaque attente d'un socket bornée à 10 s ; la marge d'environ 50 s sous la borne de 270 s n'est pas garantie, car `timeout` de `requests` ne borne pas la durée totale d'un appel : le fichier s'écrit donc aussi toutes les 25 fiches, et une coupure par la borne ne perd que les dernières ; coupé, `complet: false` et le passage suivant du jour reprend) et écrit `output/bord/sorties.json` (atomique, octets `\n`). Une fiche en échec garde sa valeur précédente et compte dans `echecs` ; une fiche que TMDB ne connaît pas (404) est « vérifiée » à l'état d'échec, donc réinterrogée le lendemain (un film) ou après 7 jours (une série sans date), et reste comptée dans `echecs`. Une **panne générale** (toutes les fiches interrogées en échec avec une erreur de TMDB autre que 404 : réseau, 5xx, clé refusée) n'est pas « faite » : le passage est repris et rend 1, et avant 6 h le dernier passage resté en panne rend 1 aussi ; un plantage imprévu du module rend 4 (`bord-sorties`, sans accuser TMDB). Sans `TMDB_API_KEY`, aucun appel (code 3) et le dernier fichier reste. `bord_sorties.construire_bloc` lit ce fichier pour le bloc `sorties` du résumé (interrupteur `RECO_BORD_CLICS` allumé seulement ; fichier absent ou illisible : `null` et une ligne au journal ; fichier plus vieux que la veille ou sans `jour` lisible : la liste reste, `interroges` et `echecs` sont `null` et le bord dit « sorties : inconnu »). Interrupteur `RECO_BORD_CLICS` coupé, `sorties_tmdb.py` ne fait aucun appel, rend 0 et le dit au journal. Chaque étape de `bord-v2.sh` lance un conteneur au nom propre (`reco-v2-etape-<processus>-<envoi|sorties|rappel|marquage>`). La clé n'apparaît dans aucun journal ni fichier (`enrich_tmdb._tmdb_get` ne journalise plus l'adresse demandée ni le corps de réponse qui la répète).

**Le rappel du dimanche** (BV-4b-2, T3 ; `tools/rappel_dimanche.py`). Interrupteur `RECO_RAPPEL_DIMANCHE=1` (exactement ; coupé par défaut ; posé dans `env/bord.env` seul, le service `bord` est le seul à le lire). `bord-v2.sh` lance, après les sorties et sous le même verrou, `python rappel_dimanche.py texte` (borne `RECO_BORD_RAPPEL_BORNE`, 120 s) : le dimanche dès 20 h de Paris, si la semaine ISO n'est pas déjà dans `output/bord/rappel.json`, il écrit `output/bord/rappel-texte.txt` (la semaine, puis le message : la liste « à faire » du résumé, sans les signalements ; `… et N autres` au-delà de la limite, `… et 1 autre` pour une seule) et **rend 10** ; hors de ces cas il n'en laisse aucun et rend 0. Le chemin est fixe (`output/bord`, quoi que dise `RECO_BORD_DIR`), celui que lit l'hôte ; un code 10 sans fichier lisible alerte (`bord-rappel`) et ne passe jamais pour « rien à dire » (revue de BV-4b-2, tour 2, constat 8). Le **script** envoie ce texte par `envoyer_salon` (`m.text` ; aucun jeton Matrix dans le conteneur) puis, seulement si l'envoi a réussi, lance `rappel_dimanche.py marquer --semaine <celle du texte>`. `rappel.json` illisible : aucun rappel, une ligne au journal, jamais écrasé. `python tools/rappel_dimanche.py apercu` affiche le texte sans rien écrire (un résumé qui ne se construit pas : code 1 et une ligne au journal, comme `texte`). Limite connue (comme la V1) : un marquage qui échoue après un envoi réussi fait repartir le message à chaque passage (alerte `bord-rappel`). Les lignes `reseaux` (épisodes à cocher sur YouTube) et `sorties` de la liste ne se remplissent qu'avec `RECO_BORD_CLICS=1`.

**L'étape `bord-clics` du tour** (BV-4b-1, T4 ; décision « Q-B4b-1 A », 9/12/2026 ; `tools/bord_clics_tour.py`). Le service `bord` n'écrit aucune
carte (garde G5) : seul le tour, qui tient le verrou de la chaîne, applique un clic « retirer ce lien ». L'étape passe après `recuperer` et avant
`detecter`, relecture arrêtée, et seulement si `output/bord/remises.json` porte un `retirer-lien` (un `grep` sur l'hôte : rien à faire sinon, noté
au journal du tour). Pour chaque clic que `bord_clics.juger(…, TOUR, …)` décide d'appliquer (adresse au dernier rapport de liens, retirable, pas
encore écartée), elle appelle `lien_retire.retirer_lien` avec **toutes les cartes prises de l'œuvre** : le rejet (`linksRejected`) se pose sur chaque
carte prise qui porte l'adresse, ou sur la première carte prise si seule la fiche la porte ; la fiche n'est jamais écrite. Tout ou rien : une écriture
en panne rend leurs octets aux cartes déjà écrites. Avant la première écriture, sous le verrou, elle rejoue chaque contrôle (F17) : le clic est
encore remis, l'état relu demande encore d'écarter l'adresse, chaque carte est encore celle qui a été lue, la garde d'écriture accepte chaque chemin.
Un contrôle qui échoue n'écrit rien : une ligne au journal, le clic reste remis et le tour suivant le reprend. `RECO_BORD_CLICS` coupé : l'étape ne
fait rien et le dit. Codes : 0 (fait, rien, ou clic en attente), 75 (verrou tenu, relecture en marche, garde refusée : le tour finit sans alerte),
1 (écriture en panne : alerte, fin du tour). La relecture arrêtée repart sans cache et relit les cartes ; une relecture restée en marche les relit
à la date des fichiers (constat 15). Remises illisibles sur l'hôte : alerte « remises du bord illisibles », étape passée.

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
