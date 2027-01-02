# Architecture — vue d'ensemble système

> Vue système synthétique du projet Reco. Détails techniques par couche
> dans les ADRs référencés en fin de page.

## Pipeline end-to-end

```
   ┌─────────────┐    ┌─────────────┐    ┌─────────────┐
   │ RSS Acast   │    │  YouTube    │    │  TMDB /     │
   │ feedparser  │    │  yt-dlp     │    │  Spotify /  │
   │             │    │             │    │  MusicBrainz│
   └──────┬──────┘    └──────┬──────┘    └──────┬──────┘
          │                  │                  │
          ▼                  ▼                  │
   ┌─────────────────────────────────┐          │
   │ fetch_episodes  +  match_youtube│          │
   └─────────────────┬───────────────┘          │
                     ▼                          │
              ┌──────────────┐                  │
              │ transcribe   │ Whisper          │
              │              │ (CPU / CUDA)     │
              └──────┬───────┘                  │
                     ▼                          │
              ┌──────────────┐                  │
              │ extract_recos│ Anthropic +      │
              │              │ OpenAI ⭐         │
              └──────┬───────┘                  │
                     ▼                          ▼
              ┌──────────────────────────────────┐
              │ enrich_* (tmdb, spotify, music)  │
              └──────┬───────────────────────────┘
                     ▼
              ┌──────────────┐
              │ review_server│ port 8000 (humain valide)
              └──────┬───────┘
                     ▼
              ┌──────────────┐
              │ publication  │ préparée, approuvée, envoyée
              └──────┬───────┘
                     ▼
              ┌──────────────┐
              │ base MariaDB │ + vignettes, chez l'hébergeur
              └──────┬───────┘
                     ▼
              ┌──────────────┐
              │  server.mjs  │ pages rendues à la demande
              └──────────────┘
```

Le site ne lit que la dernière publication reçue : ni le dépôt, ni un fichier du build
([ADR 0066](adr/0066-le-site-ne-lit-plus-git.md)).

## Persistence — 3 SQLite séparés

| DB | Rôle | Pourquoi séparé ? |
|---|---|---|
| `tools/output/cache.sqlite` | Cache enrichments (TMDB, Spotify…) | Reset enrichments sans toucher embeddings. |
| `tools/output/embeddings.sqlite` | Vecteurs sémantiques (search, dédup) | Reset coûteux (regénération) — isolé. |
| `tools/output/http_cache.sqlite` | Cache HTTP brut (requests-cache) | TTL court (24 h) ; ne doit pas faire bouger les autres. |

Séparation justifiée : invalidations différentes, taux de croissance
différent, opérations de maintenance indépendantes
(`vacuum`, `--reset-cache`).

Une quatrième base n'est **pas** un cache :
`tools/output/telemetry/reco_metrics.sqlite` garde les observations
append-only des exécutions (runs, tentatives d'étape, appels LLM, lots,
actions et temps de relecture). Vider un cache ne la touche pas. Module
`tools/telemetry/`, rapports `tools/metrics_report.py`, contrat
[`workflow-metrics.md`](workflow-metrics.md).

## Frontend Astro

- **Pages rendues à la demande**, sans variable de mode (31/12/2026) : le build
  n'écrit aucune page. `RECO_CATALOGUE_SOURCE` ne vaut que `base` ; sans elle, ou
  avec une autre valeur, `server.mjs` répond 503.
- **Adaptateur** `@astrojs/node` en mode `middleware` — `server.mjs` se monte devant
  pour compresser, ce que `standalone` interdirait. Cf.
  [ADR 0034 — Visitor reports](adr/0034-visitor-reports.md) et
  [pièges et échecs](pieges-et-echecs.md).
- **Multi-source** : la source servie est celle de `RECO_SOURCES`, sous
  `/[source]/…`.
- **Search** : minisearch côté client ; l'index `/search.json` est rendu à la demande, sur la
  publication servie. Cf. [ADR 0035](adr/0035-search-frontend.md).
- **Créateurs signalés** (⚠️) : le site affiche le champ `creatorFlag` publié avec l'œuvre et ne
  compare aucun nom. Le constructeur de la publication calcule ce champ depuis une liste tenue à la
  main, et chaque changement se montre avant l'approbation (1/1/2027). Format, critères et marche à
  suivre : [`creator-flags.README.md`](../tools/data/creator-flags.README.md).
- **Tokens design** : `src/lib/tokens.ts` — contrast WCAG AA vérifié en CI.
  Cf. [ADR 0030 — Design tokens theming](adr/0030-design-tokens-theming.md).

## Serveur de production (`server.mjs`)

Un serveur Node sans dépendance, devant l'adaptateur Astro, derrière le proxy
de l'hébergeur (pas de CDN). Toute sa logique vit dans `src/server/` et y est
testée à 100 % des branches :

- **Redirections** (`redirections.mjs`) — 301 des fiches d'œuvre fusionnées,
  avant tout le reste ([ADR 0053](adr/0053-redirections-fiches-fusionnees.md)),
  et des adresses que des visiteurs devinent (`REDIRECTIONS_DU_SITE` :
  `/contactez-nous` et `/nous-contacter` vers `/contact`, décision « A » du
  2026-12-13).
- **Fichiers et compression** (`fichiers.mjs`, `compression.mjs`) — sert
  `dist/client`, sauf `vignettes/` : une vignette ne vient que de la publication
  (`catalogue/vignettes.mjs`, 31/12/2026).
- **Mesure d'audience** (`src/lib/audience/`) — une ligne par page servie, sans
  cookie ni IP ; appareil (téléphone, tablette, ordinateur) et système rangés
  par catégorie. Le navigateur envoie aussi un signal de fin de visite (tranche
  de durée et « a interagi », `src/utils/finDeVisite.ts`), écrit en ligne `fin`
  que l'agrégat ne compte jamais comme visite. `agregat-visite.ts` donne les
  chiffres par classe de visiteur ; `/audience` lit `agregat.ts`
  ([ADR 0063](adr/0063-duree-interaction-systeme.md)). `POST /api/vue` et le clic
  d'une adresse exclue sont traités avant la bascule de publication
  (`serveur.mjs`, `traiter`) : ils répondent même quand le catalogue n'est pas servi.
- **Réception du tableau de bord** (`bord-envoi.mjs`, `bord-action.mjs`, `src/lib/bord/`) —
  `POST /api/bord/resume` reçoit le résumé de la chaîne, `POST /bord/action` le clic de
  l'éditeur ; tous deux sont traités dans `traiter` avant la bascule, et répondent comme une
  adresse inconnue sans la clé de `/audience`. Ils écrivent `tools/output/bord-site/`
  (`resume.json`, `actions.json`) et le statut des signalements. `GET /api/bord`
  (`src/routes/api-bord.ts`, hors catalogue) rend l'audience et les signalements en attente
  ([ADR 0064](adr/0064-reception-du-bord.md)).
- **Pages du tableau de bord** (`/bord`, cinq onglets, hors catalogue, rendues à la demande ;
  [ADR 0065](adr/0065-pages-du-bord-dans-la-v2.md)) :
  - `src/lib/bord/onglets.mjs` — les cinq adresses, l'ancienne `/bord/marche` et le filtre `?qui=`,
    lus par le clic, le serveur, la page et `/api/bord` ;
  - `src/lib/bord/lecture.ts` — lit le résumé gardé, les signalements et l'audience ; une panne du
    disque se dit « inconnu » ;
  - `src/lib/bord/lecture-clics.ts` — l'état d'un clic, ses boutons, et `lireOnglet`, appelée par
    la page ;
  - `src/lib/bord/fiches-signalements.ts` — titre et page d'un signalement, d'après le résumé ;
  - `src/lib/bord/presentation-audience.ts` — titres de pages et mise en forme de l'audience ;
  - `src/components/bord/` — la barre d'onglets (`Onglets.astro`) et les cinq onglets (`Recap`,
    `OngletAFaire`, `OngletAudience`, `OngletEpisode`, `OngletCoulisses`), sans script ;
  - `src/routes/bord/[...onglet].astro` — la page, autonome (sans `Layout`), injectée par
    `routesDuBuild.mjs` ;
  - `src/styles/bord.css` — la feuille de style, sombre seulement.
- **Conservation** (`retention.mjs`) — purge des mesures à 13 mois, nom et
  e-mail des signalements effacés à 12 mois, clics du tableau de bord acquittés
  retirés à 90 jours
  ([ADR 0052](adr/0052-donnees-visiteurs-durees-et-tiers.md)).
- **Maintenance** (`maintenance.mjs`) — page 503 si la construction a échoué.

## Multi-source

```
src/content/sources/
├── un-bon-moment.json
├── mon-podcast.json        # nouveau fork
└── autre-podcast.json
```

Tous les CLIs Python supportent `--source all` :

```bash
python tools/extract_recos.py --source all --provider anthropic
python tools/audit_tmdb.py --source all
python tools/build_cache.py --source all
```

## ADRs structurants

### Phase 1 — fondations
- [0001](adr/0001-source-config-ssot.md) — Source config SSOT
- [0019](adr/0019-audit-core.md) — Pipeline audit (`build_cache`, `lint_dataset`, `audit_tmdb`)
- [0022](adr/0022-a11y-wcag-aa.md) — A11y WCAG AA
- [0024](adr/0024-ci-quality-gates.md) — CI quality gates

### Phase 2 — qualité + extension
- [0025](adr/0025-locales-i18n.md) — i18n single-locale
- [0028](adr/0028-fork-personalization-boundary.md) — Frontière fork-perso / kit
- [0029](adr/0029-fonts-embedded-licenses.md) — Fonts auto-hébergées
- [0030](adr/0030-design-tokens-theming.md) — Design tokens theming
- [0033](adr/0033-semantic-embeddings.md) — Embeddings sémantiques
- [0034](adr/0034-visitor-reports.md) — Visitor reports (POST hybride)
- [0035](adr/0035-search-frontend.md) — Search frontend minisearch
- [0036](adr/0036-audio-excerpt-embed.md) — Audio excerpt embed

### Phase 3 — kit self-hostable
- [0037](adr/0037-docker-compose-deployment.md) — Docker compose deployment
- [0038](adr/0038-wizard-cli-init.md) — Wizard CLI `reco init`
- [0039](adr/0039-license-mit-citation.md) — License MIT + CITATION
- [0040](adr/0040-manifeste-ethique.md) — Manifeste éthique
- [0041](adr/0041-doc-tutorial-strategy.md) — Doc + tutorial strategy
- [0042](adr/0042-cron-rss-auto-notification.md) — Cron RSS auto + notification

### Phase 4 — publication sans rebuild (V2)
- [0055](adr/0055-modele-canonique.md) — Modèle canonique
- [0056](adr/0056-identifiants-oeuvre-permanents.md) — Identifiants d'œuvre permanents
- [0058](adr/0058-publication-sans-rebuild.md) — Publication sans rebuild
- [0059](adr/0059-approbation-publication.md) — Approbation d'une publication
- [0060](adr/0060-autorite-editoriale-sauvegardes.md) — Autorité éditoriale et sauvegardes
- [0061](adr/0061-invariants-catalogue-public.md) — Invariants du catalogue public
- [0066](adr/0066-le-site-ne-lit-plus-git.md) — Le site ne lit plus Git

Liste complète : [`adr/`](adr/).
