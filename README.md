```
  ____
 |  _ \ ___  ___ ___
 | |_) / _ \/ __/ _ \
 |  _ <  __/ (_| (_) |    Curation de recommandations issues de podcasts,
 |_| \_\___|\___\___/     self-hostable et duplicable.
```

# Reco

> **Catalogue duplicable des recommandations entendues dans des podcasts.**
> Astro 7 + Python 3.12. Auto-hébergeable. Une source = un JSON.

[![CI](https://github.com/Etienne-Boursault/Reco/actions/workflows/ci.yml/badge.svg)](https://github.com/Etienne-Boursault/Reco/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.1.0-blue.svg)](package.json)
[![Astro](https://img.shields.io/badge/Astro-7.1-orange.svg)](https://astro.build/)
[![Python](https://img.shields.io/badge/Python-3.12-blue.svg)](https://python.org/)
[![Contributors](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Tests](https://img.shields.io/badge/tests-6461%20pytest%20%2F%202298%20vitest-success.svg)](#contributing)
[![Pages](https://img.shields.io/badge/pages-2593-blue.svg)](#architecture)
[![ADRs](https://img.shields.io/badge/ADRs-62-informational.svg)](docs/adr/)

---

## Quick start

```bash
git clone https://github.com/Etienne-Boursault/Reco.git && cd Reco
npx reco init                 # wizard interactif (nom, slug, RSS, thème)
cp .env.example .env          # y écrire le slug : RECO_SOURCE=<slug>
docker compose up             # serveur de relecture : http://localhost:8000
```

L'image Docker ne sert pas le site ; pour le voir en local, cf. « Cloud ».
Pas de Docker ? Voir [`docs/tutorial/01-getting-started.md`](docs/tutorial/01-getting-started.md).

### Les données ne sont pas dans le dépôt

Depuis le 1/1/2027, le dépôt ne porte aucune donnée du podcast : ni fiches (`src/content/`), ni
vignettes (`public/vignettes/`), ni tables et états des outils (`tools/data/`). Elles vivent sur
le serveur de l'instance, et ce que le site montre est dans sa base MariaDB (cf. « Cloud »). Les
outils Python lisent **vos** fiches dans `src/content/` (`reco init` crée la source).

Pour essayer le site sans données ni base, sur un podcast inventé
(`tests/fixtures/corpus-exemple`) :

```bash
npm ci && npm run rendu
python -m http.server -d rendu 8000   # http://localhost:8000
```

---

## Features

- **Pipeline complet** : RSS → transcription Whisper → extraction LLM cross-validée (Anthropic + OpenAI) → enrichissement TMDB/Spotify/MusicBrainz → relecture humaine → site.
- **Multi-source natif** : ajouter un podcast = un fichier JSON + `--source <slug>` sur chaque CLI.
- **Wizard `reco init`** : scaffolding interactif (Node ou Python) — slug, RSS, hosts, couleurs WCAG AA.
- **Docker Compose** : `docker compose up` lance le serveur de relecture ; le pipeline est en profil. Pas le site (cf. « Cloud »).
- **Liens éthiques** : évite Amazon et le groupe Bolloré, privilégie indépendants, Bandcamp, Qobuz, JustWatch.
- **Cross-LLM** : recos confirmées par 2 modèles distincts remontées en tête de pile de relecture (⭐).
- **A11y first** : tokens design WCAG AA, contrast checké en CI, pa11y-ci, fonts auto-hébergées.
- **Single-locale par fork** : i18n stricte (`src/i18n/<locale>.ts`), pas de mélange de langues côté UI.
- **Visitor reports + Search frontend** : signalements typés + recherche minisearch côté client.
- **62 ADRs** documentent les décisions structurantes (architecture, sécurité, éthique).

---

## Demo

```
  ┌─────────────────────────────────────────────────┐
  │  unebonnere.co  ▸  /un-bon-moment/              │
  ├─────────────────────────────────────────────────┤
  │  ⭐ The Bear (série)         — Kyan + Navo      │
  │  ⭐ Suzuki Method            — invité           │
  │     Le Bureau des Légendes   — Kyan             │
  │  ⭐ Bandcamp: Vulfpeck       — Navo             │
  └─────────────────────────────────────────────────┘
```

Instance de référence : <https://unebonnere.co> — les recommandations d'*Un Bon Moment*
(Kyan Khojandi & Navo), 1 037 œuvres pour 1 217 mentions.

---

## Installation

### Docker (recommandé)

```bash
docker compose up                              # serveur de relecture (site : cf. « Cloud »)
docker compose --profile pipeline run --rm reco-pipeline
```

L'image ne porte ni le site ni les fiches : le compose monte les dossiers `src/content`,
`tools/output` et `tools/data` de votre clone.

Cf. [ADR 0037 — Docker compose deployment](docs/adr/0037-docker-compose-deployment.md).

### Local (Node + Python)

```bash
npm install && npm run rendu                  # site : pages d'exemple dans rendu/ (cf. « Cloud »)
python -m venv tools/.venv && tools/.venv/Scripts/activate
pip install -r tools/requirements.txt         # pipeline Python
```

### Cloud

Un seul mode depuis le 31/12/2026 : les pages se rendent **à la demande**, par un serveur Node.
Un hébergeur de fichiers statiques ne suffit plus.

```bash
SITE_URL=https://votre-domaine npm run build
RECO_CATALOGUE_SOURCE=base RECO_SOURCES=<slug> npm start
```

`<slug>` est le nom de la source (son dossier dans `src/content`). `RECO_CATALOGUE_SOURCE` ne
vaut que `base` : sans elle, ou avec une autre valeur, le serveur répond 503. Le catalogue vient
d'une base MariaDB (`RECO_BDD_HOTE`, `RECO_BDD_PORT`, `RECO_BDD_NOM`, `RECO_BDD_UTILISATEUR`,
`RECO_BDD_MOT_DE_PASSE`), que remplit une publication : tant qu'aucune n'est arrivée, les pages
répondent 503. `server.mjs` sert `dist/client` et compresse — `@astrojs/node` ne le fait pas,
et sans lui la page d'accueil part en 2,6 Mo au lieu de 200 Ko.

Sans base, `npm run rendu` construit le site et écrit les pages du corpus et des listes
d'exemple dans `rendu/` ; `python -m http.server -d rendu 8000` les montre.

L'image Docker de la racine ne sert pas le site (décision « SD-Q2 A » du 1/1/2027,
[ADR 0037](docs/adr/0037-docker-compose-deployment.md)). Une installation facile, avec ou sans
Docker, est prévue ; elle n'existe pas encore.

**Fréquentation** — chaque requête traverse `server.mjs` : le site peut se mesurer
lui-même, sans tracker tiers, sans cookie et sans service extérieur. `/audience` lit ces
mesures. Depuis AU-2 B (27/11/2026), le navigateur garde une seule entrée de stockage local,
`reco.mesure` (date de première visite, étapes vues le jour même, état de la ligne
d'information ; 13 mois sans prolongation) : elle ne quitte jamais le navigateur, seuls trois
oui/non (déjà venu, a vu un épisode, a vu une fiche le jour même) accompagnent le signal
« page vue » et le clic. Un refus en un clic dans le pied de page, Global Privacy Control et
Do Not Track coupent ces envois ; le serveur compte toujours la page servie. L'empreinte d'un
jour est un pseudonyme (avec le sel et une adresse IP, on la recalcule). Les mentions légales
(`src/pages/mentions-legales.astro`) décrivent chaque champ écrit, et un test les relit contre
le code. Trois variables activent la mesure ; sans elles la page répond 404 et rien
d'identifiable n'est écrit :

| Variable | Rôle | Sans elle |
|---|---|---|
| `RECO_AUDIENCE_KEY` | ouvre `/audience?cle=…` (≥ 16 signes) | la page n'existe pas |
| `RECO_AUDIENCE_SALT` | sale l'identifiant de visiteur du jour (≥ 16 signes) | les pages sont comptées, pas les visiteurs |
| `RECO_SOURCES` | les sources mesurées, ex. `un-bon-moment` | aucun chemin n'est rattaché à une source |
| `RECO_AUDIENCE_EXCLURE` | adresses de l'éditeur à ne pas mesurer : noms d'hôte (DNS dynamique) et adresses IP, séparés par des virgules ; les noms sont résolus au démarrage puis toutes les 5 min ; les plages (`203.0.113.0/24`) ne sont pas prises en charge : une entrée avec `/` est refusée et signalée dans le journal | rien n'est exclu |

Une requête venue d'une adresse exclue n'écrit ni visite, ni signal « page vue », ni clic.
Une visite depuis un autre réseau (mobile) compte ; les mesures déjà écrites ne sont pas
corrigées ; une adresse qui change compte encore au plus 5 min, plus le délai du DNS dynamique.

La clé transite dans l'URL pour qu'un signet suffise : c'est un secret partagé, du niveau
d'un lien non listé, **pas** une authentification. Ce que la mesure retient et ce qu'elle
jette est détaillé dans [`src/lib/audience/derive.mjs`](src/lib/audience/derive.mjs).

**Tableau de bord de l'éditeur** — la même clé ouvre trois adresses : `POST /api/bord/resume`
(le résumé que la chaîne envoie, avec la clé dans l'en-tête `X-Reco-Cle`), `POST /bord/action`
(les clics de l'éditeur) et `GET /api/bord` (l'audience et les signalements en attente). Le site
écrit `tools/output/bord-site/` et le statut des signalements ; sans la bonne clé, les deux `POST`
répondent comme une adresse inconnue. Détail : [ADR 0064](docs/adr/0064-reception-du-bord.md).

**Pages du tableau de bord** — `/bord?cle=…` ouvre cinq onglets, aux adresses de la V1 : Général
(`/bord`), Audience (`/bord/audience`, filtre `?qui=`), À faire, Épisode, Coulisses ;
`/bord/marche` redirige vers Coulisses. Sans clé ou pour un onglet inconnu, 404 « Page
introuvable ». Les pages lisent le résumé que la chaîne a envoyé (« Inconnu » tant qu'elle n'a
rien envoyé) et ne lisent jamais le catalogue : elles répondent avant la bascule. Les titres des
pages et des recos arrivent dans le résumé ; un lien supprimé se dit « en attente de
publication » jusqu'à sa publication. Détail et écarts à la V1 : [ADR 0065](docs/adr/0065-pages-du-bord-dans-la-v2.md).

Le **pays** vient d'un en-tête de l'hébergeur quand il en pose un, sinon d'une table
embarquée — aucune requête sortante, aucun tiers. Chez un hébergeur inconnu, commencer par
regarder ce qui arrive vraiment : `/audience?cle=…&entetes=1` liste les en-têtes reçus.
La table se rafraîchit ainsi, et n'a pas besoin de l'être souvent :

```bash
python tools/construire_table_pays.py        # ~2 Mo, écrit src/lib/audience/pays-ip.bin.gz
```

Sans elle le reste fonctionne : seul le pays manque, et la page le dit.

L'instance de référence tourne sur un **site Node.js Infomaniak**, déployé
automatiquement : [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) se déclenche
quand la CI passe au vert sur `main`, lance la construction chez l'hébergeur, puis **vérifie
que le commit attendu est réellement en ligne** avant de conclure. Il l'a fallu : trois
versions successives annonçaient un succès sur une production restée trois semaines en arrière.

> ⚠️ Une dépendance nécessaire au **build** doit être en `dependencies`, jamais en
> `devDependencies` : l'hébergeur installe avec `npm ci --omit=dev`. Les polices
> `@fontsource/*`, importées par `src/styles/global.css`, ont ainsi mis le site hors ligne
> quarante minutes.

---

## Architecture

```
        RSS                YouTube
         │                    │
         ▼                    ▼
   ┌──────────┐         ┌──────────┐
   │  fetch   │────────▶│  match   │
   └──────────┘         └─────┬────┘
                              ▼
                     ┌──────────────┐
                     │ transcribe   │  Whisper large-v3 (CPU / CUDA)
                     └──────┬───────┘
                            ▼
                     ┌──────────────┐
                     │  extract     │  Anthropic + OpenAI
                     └──────┬───────┘  ⭐ cross-validé
                            ▼
                     ┌──────────────┐
                     │   enrich     │  TMDB + Spotify + MusicBrainz
                     └──────┬───────┘
                            ▼
                     ┌──────────────┐
                     │   review     │  review_server.py — port 8000
                     └──────┬───────┘
                            ▼
                     ┌──────────────┐
                     │ publication  │  préparée, approuvée par l'éditeur, envoyée
                     └──────┬───────┘
                            ▼
                     ┌──────────────┐
                     │ base MariaDB │  + vignettes, chez l'hébergeur
                     └──────┬───────┘
                            ▼
                     ┌──────────────┐
                     │   server     │  server.mjs — pages à la demande + gzip
                     └──────────────┘
```

Le code suit un autre chemin : CI verte → build chez l'hébergeur → vérifié en ligne. Publier un
épisode ne reconstruit rien ([ADR 0066](docs/adr/0066-le-site-ne-lit-plus-git.md)).

Vue détaillée : [`docs/architecture.md`](docs/architecture.md).

---

## La voix sur la carte de relecture (V2)

Depuis PR-VOIX (15/12/2026, plan `pr-voix.md`, demande d'Étienne du 14/12 : « il faut vérifier et si c'est bon, tu l'implémentes »), la carte de relecture d'*Un bon moment* peut dire qui parle autour de l'horodatage d'une reco, sous « Qui recommande ? ». L'interrupteur est `RECO_VOIX`, dans `env/chaine.env` : tant qu'il n'est pas à 1, rien ne change, à l'octet près.

- **Ce que voit l'éditeur** : une ligne « Voix : … ». Par exemple « Voix : Kyan (17 tranches sur 23) », « Voix : un invité », « Voix : ne sait pas (la citation est une question) » ou « Voix : pas encore calculée ». La case de l'animateur nommé est soulignée, jamais cochée ; « Valider » ne lit rien de la voix.
- **Les noms** : jamais celui d'un invité. Kyan est nommé ; Navo seulement au-delà d'une marge de 0,65 (`voix.MARGE_POUR_NOMMER`), sinon « un animateur ».
- **Le calcul** (`tools/voix.py`, `voix_calcul.py`, `voix_modele.py`) : le modèle ECAPA compare des tranches de 1,5 s autour de l'horodatage aux voix de référence des deux animateurs, et à des groupes formés avec les autres voix de l'épisode. C'est la méthode de l'essai vérifié sur six épisodes.
- **Les références** (`tools/voix_apprendre.py`) : apprises par saison, sur les seules recos validées dont le recommandeur est un seul animateur. Leur son est rangé à part (`output/audio/voix-references/`), puis effacé une fois les références écrites et relues.
- **Le résultat** : un fichier par épisode dans `output/voix/`. Un fichier illisible ne casse pas la page : la carte le dit, et l'erreur est journalisée.

## Le lien Qobuz des albums et des artistes (V2)

Depuis la PR 6 des liens à la source (16/12/2026, plan `pr-liens-qobuz.md`), la passe des liens musicaux (`tools/enrich_music_links.py`, appelée avant la relecture et à la finalisation) ne lit plus qobuz.com : le site répond 403 à toute requête honnête, et un « rien trouvé » aurait voulu dire « Qobuz n'a pas été lu ». L'adresse Qobuz se lit chez MusicBrainz (`tools/qobuz_musicbrainz.py`). Deezer, Apple Music et Spotify gardent leur recherche. Décisions d'Étienne du 17/12/2026 : « EDITION A » (une autre édition seule ne suffit pas), « MORCEAU A » (pas de morceaux), « PAGE A » (une autre page Qobuz du même album compte comme juste), « UA B » (l'agent donne l'adresse du site). « NAVIGATEUR B », « LOCALE A », « MARCHE B » et « ARRET A » (lire les pages Qobuz par un navigateur au nom honnête, vérifier la page française) font la PR suivante.

- **Ce que voit l'éditeur** : une carte d'album ou d'artiste reçoit le lien Qobuz que MusicBrainz donne pour l'édition au titre exact, tel quel. Si seule une autre édition (une version deluxe) a un lien Qobuz, rien n'est posé. Un morceau n'a pas de lien Qobuz : la passe ne le cherche pas.
- **L'adresse peut ne pas être en `fr-fr`** : MusicBrainz en donne en `gb-en`, `us-en`, `be-fr`, `de-de`, ou sans langue (`www.qobuz.com/album/…`). Elle est posée telle quelle, jamais réécrite en `fr-fr` ; elle ouvre alors le catalogue d'un autre pays, où l'album peut manquer. Les formes en `http://`, sur `open.qobuz.com` ou `play.qobuz.com` sont ignorées.
- **Une carte « non lue » revient au passage suivant** : si MusicBrainz est en panne, s'arrête (un refus 403, ou cinq cartes en panne de suite), si le budget de lecture est épuisé (3 minutes par étape de la chaîne), ou si un réglage le coupe, rien n'est écrit pour Qobuz et la carte garde sa place : la passe suivante (avant la relecture, finalisation, ou la ligne de commande) la reprend. Ce n'est jamais un refus : « aucun lien » ne veut dire que MusicBrainz ne connaît pas de lien Qobuz sûr pour cette carte. À la mesure du 16/12/2026, 14 % des cartes étaient encore en panne après deux passages.
- **Le message de finalisation** le dit sur une ligne à part : « Qobuz non lu pour 4 cartes : MusicBrainz en panne (3), budget (1). » Seules comptent les cartes non lues : ni les morceaux, ni les cartes écrites, ni Qobuz coupé. Le rapport de la ligne de commande a le même compte (`Qobuz non lu`, et `qobuzNonLues` dans le JSON).
- **Les interrupteurs**, dans `env/chaine.env` (modèle `deploy/venus-v2/env/chaine.exemple`), lus une fois au début de chaque passage : `RECO_QOBUZ` (`0`, `off`, `false`, `no` ou `non` coupe toute la partie Qobuz ; absente, elle est allumée) et `RECO_MUSICBRAINZ` (même forme ; elle coupe seulement la lecture chez MusicBrainz, et les cartes sont alors « non lues »).
- **La ligne de commande** : `python tools/enrich_music_links.py --budget-musicbrainz <secondes>` fixe le temps de lecture chez MusicBrainz (1 200 s, 20 minutes, par défaut ; 180 s dans la chaîne). Une fois le budget épuisé, les cartes restantes sont « non lues ».
- **La cadence** : 1,1 s au moins entre deux requêtes, deux reprises après un 503 (2 s puis 5 s), un agent `reco-liens-musique/1.0 (+https://unebonnere.co)`, qui donne l'adresse publique du site et aucun courriel.

### Les pages Qobuz (PR 6b, plan `pr-liens-qobuz-pages.md`)

Depuis la PR 6b (décisions « SERVICE A, NAVIGATEUR-2 A, LOCALE-2 B, BUDGET A » du 18/12/2026), la passe lit aussi les pages de qobuz.com, par le navigateur sans interface Obscura 0.2.6 (`tools/qobuz_obscura.py`, enchaînement dans `tools/qobuz_pages.py`). Obscura se présente sous l'agent de Reco, ne charge que le document (ni image, ni feuille de style, ni script tiers) et n'est jamais maquillé : un défi anti-robots, un 403 ou un 429 arrêtent la lecture des pages pour le reste de l'étape (« ROBOTS C »).

- **Ce que voit l'éditeur** : une carte d'album ou d'artiste que MusicBrainz ne connaît pas, ou n'a pas pu lire, est cherchée sur la page de recherche de Qobuz (`/fr-fr/search?q=…`), puis la page du candidat est ouverte et vérifiée (titre exact pour un album ; au plus 5 pages de candidats pour un artiste, confirmées par leur titre). Rien n'est posé sans page vérifiée.
- **Une adresse étrangère de MusicBrainz** (`gb-en`, `us-en`…) ouvre d'abord la page `fr-fr` du même identifiant : si elle se vérifie, c'est elle qui est posée ; sinon l'adresse étrangère est posée telle quelle, et le message le dit sur une ligne à part : « Qobuz : 2 adresses étrangères posées : … ». Cette ligne paraît dans la notification d'avant la relecture (« 🔗 « … » : N lien(s) trouvé(s) avant la relecture »), où la passe musique pose presque toutes ces adresses, et dans celle de la finalisation pour une adresse posée à ce moment-là (une seule fonction pour les deux, 26/12/2026, tour 1 de la revue). Le rapport de la ligne de commande a le même compte (`qobuzEtrangeres` dans le JSON). Une page dont l'adresse finale n'est pas `fr-fr` (Qobuz l'a redirigée, par exemple vers `gb-en`) ne confirme rien en français : l'adresse de MusicBrainz est posée comme étrangère avec la raison « redirigée vers gb-en », et une recherche qui ne mène qu'à de telles pages ne pose aucun lien.
- **Une carte dont l'éditeur a refusé un lien Qobuz** n'ouvre aucune page, quelle que soit la branche (recherche, adresse de MusicBrainz, pages coupées ou allumées) : la sortie de la lecture MusicBrainz est rendue telle quelle (26/12/2026, tour 1). Un défi anti-robots se reconnaît à un titre de page qui est tout entier celui du défi : une œuvre nommée « Access Denied » n'arrête plus la lecture.
- **L'interrupteur** `RECO_QOBUZ_PAGES` (même forme que `RECO_QOBUZ` ; absente, elle est allumée), dans `env/chaine.env` : coupée, la passe revient à la PR 6 seule (MusicBrainz). `RECO_OBSCURA` donne le chemin du binaire (`/opt/obscura/obscura` dans l'image de la chaîne ; `obscura` sur le `PATH` sinon).
- **Le budget** : 5 s au moins entre deux pages, 45 s au plus par page, 300 s de pages par étape de la chaîne ; `--budget-pages <secondes>` le fixe pour la ligne de commande (1 200 s par défaut). Au-delà, les cartes restantes sont « non lues » et reviennent au passage suivant.

## Les vignettes des épisodes (V2)

Depuis PR-10 (décisions PR10-D1 à D20, 24/11/2026), le site V2 ne prend plus ses vignettes dans le build : il les reçoit de l'atelier, comme les données.

- **Le dossier `vignettes/` des données du site** range chaque image sous son SHA-256 (64 hexadécimaux, sans extension) : un fichier par contenu, jamais un nom lisible venu du réseau.
- **Le dépôt** est l'action `vignette` de la publication (`POST /api/_publication/vignette`) : les octets bruts, 2 Mio au plus, nommés par leur SHA-256, permis aux seules clés de remise, c'est-à-dire à l'atelier. Le type se lit dans les octets (JPEG, PNG ou WebP). Un fichier déjà là et intact n'est pas réécrit ; un fichier abîmé l'est. Le dossier a un quota (4 096 fichiers, 256 Mio).
- **`/vignettes/<nom>`** (`GET`, `HEAD`) : le nom (`yt-…-mq.jpg`, `ep-….png`…) se cherche dans l'index de la publication en ligne, qui donne son SHA-256, et le fichier de ce SHA-256 est servi. Les fichiers du build ne servent jamais (31/12/2026) : s'il manque au dossier, ou si aucune publication ne désigne le nom, c'est un 404. Site fermé ou sans publication : 503, comme une page.
- **Les pages V2** ne montrent une vignette que si la publication en ligne la désigne : elles ne regardent jamais le disque, et une page ne change pas parce qu'un fichier apparaît.
- **Un envoi dont le site n'a pas toutes les vignettes** est refusé sans rien écrire (409 `vignettes-absentes`, avec la liste) ; l'atelier dépose les absentes, puis renvoie le même envoi. `etat` dit aussi les vignettes absentes de la publication en ligne, et la vérification de l'atelier, toutes les 10 minutes, les redépose : après une réinitialisation du site, les images reviennent sans action.
- **Le magasin de l'atelier** range lui aussi les vignettes par SHA-256. Chaque préparation y copie celles que l'arrivée désigne, et l'écran de préparation nomme celles qui manquent. Il permet de redonner au site les octets d'une publication ancienne, même après un renommage ou un changement du fichier. Avant de marquer une approbation, et avant d'envoyer une remise, l'atelier vérifie que son magasin a tout : sinon rien ne part, et une alerte nomme les fichiers. Le ménage des fichiers que plus rien ne désigne, sur le site comme au magasin, viendra par une commande à part (PR10-D14).

## L'outil du poste (`reco-poste`)

`reco-poste` corrige le site ou revient en arrière depuis le poste du propriétaire, sans l'atelier qui publie d'habitude. Chaque publication passe par l'approbation du propriétaire : il tape « publier », puis sa phrase secrète. Le détail des règles est dans la documentation de conception de la V2 (« Publication », § 7.2), qui vit hors du dépôt.

Lancement, depuis un clone du dépôt (Node 22.18 ou plus, `npm ci` fait) :

```bash
node bin/reco-poste cle creer --id <id> --url <origine du site> --source <source>
node bin/reco-poste etat
node bin/reco-poste corriger <fichier>
node bin/reco-poste revenir <numero> [--export <fichier>]
```

- **`cle creer`** crée la clé du poste, chiffrée par une phrase secrète de 20 signes au moins (générée par un gestionnaire de mots de passe), puis affiche la ligne `<id>=<clé publique>` à ajouter dans `RECO_PUBLICATION_CLES`, dans la configuration d'exécution du site. Le site répond « clé inconnue » tant que cette ligne n'y est pas et que l'application n'a pas redémarré. Une clé déjà présente n'est jamais écrasée.
- **`etat`** dit quelle publication est en ligne, et si la dernière publication du poste figure encore dans l'historique du site : « présente », « absente » (avec la commande pour la republier) ou « non vérifiée ».
- **`corriger <fichier>`** applique un fichier de corrections (JSONL, une ligne par modification : `{"table","id","champ","avant","apres"}`, où `avant` est la valeur que l'outil s'attend à trouver en ligne). Si une valeur en ligne diffère de `avant`, rien n'est envoyé. L'outil montre ce qui change et les pages touchées, puis demande « publier » et la phrase. Il ne crée ni ne retire une œuvre, une citation, un épisode ou une redirection, et ne corrige qu'une liste fermée de champs. Après un 409 (le site a changé entre-temps), il relit, recompare, remontre et redemande l'approbation : il ne republie jamais seul. Si le fichier est entièrement déjà en ligne, il dit « rien à publier » et sort en 0.
- **`revenir <numero>`** remet l'état d'une publication passée : il rejoue le journal du site, vérifie chaque empreinte, montre ce qui change et publie un renvoi complet après approbation. `--export <fichier>` part d'un export gardé quand le journal du site est perdu.

La phrase secrète se tape à l'invite, sans écho, dans un vrai terminal ; elle ne passe jamais par un argument ni par une variable d'environnement (`--phrase` est refusé). Sans terminal, la commande sort en 2 avant de rien lire.

Le dossier du poste (clé chiffrée, réglages, verrou, exports des publications faites) est `RECO_POSTE_DOSSIER` (chemin absolu), sinon `.reco-poste` dans le dossier personnel. Un verrou resté (fichier `.verrou`) n'est jamais repris seul : la commande le dit et indique quoi faire.

Le poste n'a pas de vignettes et n'en dépose pas (PR10-D13, 24/11/2026). Si le site n'a pas toutes celles de la publication envoyée, il la refuse sans rien publier, et la commande le dit avec son remède : pour `revenir`, faire ce retour depuis l'atelier, qui les déposera ; pour `corriger`, attendre la vérification de l'atelier (10 minutes), qui les dépose, puis relancer.

Codes de sortie : 0 fait ou rien à faire ; 1 la commande n'a pas abouti : une panne, une issue inconnue, ou un refus du site une fois l'envoi parti (vignettes absentes comprises), et le dernier message dit quoi faire, le plus souvent relancer la même commande ; 2 refus avant tout envoi, rien n'est parti ; 3 les vecteurs ne se rejouent pas, rien n'est scellé.

## L'atelier de la V2 (`deploy/venus-v2/`)

Ce dossier décrit l'installation de la V2 en conteneurs (PR-ATELIER, 25/11/2026) : `compose.yml` (la chaîne, le publieur, la relecture, l'écoute, le serveur du site d'essai et sa base ; aucune valeur d'installation, seulement des variables `${RECO_V2_…:?}` obligatoires), `Dockerfile.chaine` et `Dockerfile.node` (les images, construites avec l'empreinte de Node donnée en argument), `Dockerfile.voix` (l'image de la voix, sur Python 3.12 et torch pour le processeur seul ; construite seulement quand `RECO_VOIX` vaut 1), `env/*.exemple` (les modèles des fichiers d'environnement, des noms seuls : les secrets se remplissent à la main, sur la machine) et `entree.sh` (l'entrée des conteneurs d'étape, qui prend les verrous de la V2 et de la V1 avant de lancer la commande).

Les scripts `sh` de l'hôte (partie C de PR-ATELIER) lancent ces conteneurs. Ils se lisent ensemble : `commun-v2.sh` porte ce qu'ils partagent, `horaire.py` dit si l'heure est celle de la V2 ou de la V1, et chaque script refuse de rien lancer quand la V1 a la main.
- `commun-v2.sh` : les fonctions communes (arrêt et relance de la relecture, lancement d'une étape sous sa borne de temps, alertes au salon une fois par motif, compteur d'attente, gardes d'une commande lancée à la main). Il se source, il ne se lance pas.
- `tour-v2.sh` : le tour de la chaîne, lancé par la crontab de la V2 toutes les deux heures. Il déroule les étapes dans l'ordre, une étape lourde par tour au plus, et s'arrête à la première panne en la signalant au salon. Sa dernière étape, `graphies` (R6, décision du 27/11/2026), rattrape pendant 30 jours les noms corrigés après la finalisation (`tools/graphies.py`, par le lanceur `tools/graphies_tour.py`) ; si le lanceur rend 3 (une lecture ratée), le tour alerte « graphies : lecture ratée » une fois et va jusqu'au ping de surveillance ; un plantage (le lanceur rend 2) ou tout autre code, un 1 brut compris, est une panne, sous une autre alerte, « graphies en échec » : fin du tour, pas de ping. Un succès lève les deux alertes ; une lecture ratée compte aussi sa durée et lève les alertes de borne et de tenue de l'étape (RV3-2, 7/12/2026). Les graphies d'un épisode entrent au registre une fois l'épisode inscrit finalisé par la chaîne (`publier_episode.noter_graphies`, appelée par `traiter_nouveaux_episodes._finaliser_un` après les liens et la réunion ; RV3-1), pas à la publication. Juste avant `graphies`, l'étape `voix` (PR-VOIX, 15/12/2026) traite un épisode par passage, du plus ancien au plus récent, dans le service `voix`, sans réseau. Elle ne fait rien tant que l'interrupteur `RECO_VOIX` n'est pas à 1. Un épisode sauté (fichier illisible, références ou modèle absents) est une note ; une image `voix` absente est une note et une alerte « voix : image absente » ; tout autre échec est une panne. Le son de l'épisode reste jusqu'à cette étape, puis il est effacé, une fois le résultat écrit et relu.
- `outil-v2.sh` : une étape de la chaîne ou un outil de `tools/`, lancé à la main, avec les mêmes gardes que le tour. C'est la seule voie pour écrire dans les données de travail à la main. `--service voix --outil voix_apprendre.py --saison N` lance l'apprentissage des voix de référence dans le service `voix`. Le téléchargement du modèle (`--outil voix_modele.py telecharger`) et celui du son des références (`--outil voix_tour.py son-references --saison N`) ont besoin du réseau, et passent donc par le service `etape`.
- `reconcilier-v2.sh` : la réconciliation des identifiants avec la V1, et sa confirmation à la main.
- `publieur-v2.sh` : la vérification du site toutes les 10 minutes (crontab) et les commandes de secours du publieur, lancées par Étienne.
- `deployer-v2.sh` : construit les images d'un commit, installe ses scripts, relance les services, et ne change de version qu'une fois tout cela réussi.
- `deploy/venus/certificat-relecture.sh` (sur le poste, jamais sur l'hôte) : crée l'autorité de la relecture et le certificat HTTPS.

L'écran « Publier » (partie D de PR-ATELIER) est la page où l'on approuve et publie une préparation, depuis la relecture. Il demande un mot de passe, redemandé à chaque action qui écrit. Il ne se sert que sous son propre nom d'hôte (`RECO_ECRAN_HOTE`, une valeur de l'installation) : sous ce nom, le reste de la relecture est refusé, et la page `/publier` l'est sous tous les autres. Il parle au publieur par une socket Unix (`RECO_PUBLICATION_ECOUTE_SOCKET`), sans port ouvert ; sous Windows seulement, il garde un port local. Le publieur refuse de démarrer si le fichier du jeton partagé est lisible par d'autres que son propriétaire (`chmod 600`). Le fichier des sessions se règle par `RECO_PUBLICATION_SESSIONS`. Les variables sont décrites dans « Exploitation » § 6.

Le mode d'emploi de chacun (usage, codes de sortie, alertes, variables) est dans la documentation d'exploitation de la V2 (« Exploitation », § 2.5). Les variables, leur portée et qui les pose sont dans son § 6. Cette documentation vit hors du dépôt, comme les valeurs de l'installation. Les gardes de ces fichiers sont `tests/test_atelier_compose.py` et `tests/test_atelier_images.py`.

## Documentation

| Fichier | Contenu |
|---|---|
| [`docs/index.md`](docs/index.md) | Table des matières documentation |
| [`docs/tutorial/01-getting-started.md`](docs/tutorial/01-getting-started.md) | Premier déploiement en 5 minutes |
| [`docs/tutorial/02-add-podcast.md`](docs/tutorial/02-add-podcast.md) | Ajouter ton podcast (équivalent du screencast 5 min) |
| [`docs/tutorial/03-pipeline-walkthrough.md`](docs/tutorial/03-pipeline-walkthrough.md) | Pipeline pas-à-pas |
| [`docs/tutorial/04-deploy-static.md`](docs/tutorial/04-deploy-static.md) | Déployer (Netlify, Vercel, Pages, self-host) |
| [`docs/tutorial/05-customize.md`](docs/tutorial/05-customize.md) | Personnaliser (theme, fonts, i18n) |
| [`docs/architecture.md`](docs/architecture.md) | Vue d'ensemble système |
| [`docs/fork-guide.md`](docs/fork-guide.md) | Forker pour son podcast |
| [`docs/pieges-et-echecs.md`](docs/pieges-et-echecs.md) | **Ce qui n'a pas marché** — à lire avant de lancer le pipeline |
| [`docs/manifeste-ethique.md`](docs/manifeste-ethique.md) | Manifeste éthique du projet |
| [`tools/data/creator-flags.README.md`](tools/data/creator-flags.README.md) | Créateurs signalés (⚠️) : format de la liste, critères, comment la changer |
| [`docs/screencast-script.md`](docs/screencast-script.md) | Script du screencast 5 min |
| [`docs/adr/`](docs/adr/) | 62 ADRs (décisions architecture) |

---

## Contributing

Les contributions sont bienvenues. Lire d'abord :

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — workflow, conventions, tests.
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — Contributor Covenant.
- [`SECURITY.md`](SECURITY.md) — signalement de vulnérabilité.

Avant tout PR — ce sont les commandes que la CI exécute :

```bash
npx astro check                 # types (invisible pour `astro build`)
npm run build                   # SITE_URL exigée en CI et en production
npm run rendu                   # pages du corpus d'exemple dans rendu/, lues par les tests
npm run test:coverage           # vitest + seuil de couverture
ruff check tools/ tests/ scripts/
pytest tests/ -q --cov=tools --cov-branch
python scripts/check_coverage.py --min 95
```

`astro check` mérite son passage : `astro build` ne vérifie pas les types et laisse
passer des erreurs que la CI, elle, refuse.

---

## License

[MIT](LICENSE) — fork, modifie, déploie librement.

> **Attribution demandée** (non requise) : si vous forkez, garder un lien
> vers le projet en footer aide la communauté à grossir. Voir [`NOTICE`](NOTICE).

---

## Citation

```bibtex
@software{boursault_reco_2026,
  author = {Boursault, Étienne},
  title  = {Reco — curation de recommandations issues de podcasts},
  year   = {2026},
  url    = {https://github.com/Etienne-Boursault/Reco}
}
```

Fichier machine-readable : [`CITATION.cff`](CITATION.cff).
