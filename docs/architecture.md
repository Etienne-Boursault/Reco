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
              │ build_cache  │ → tools/output/cache.json
              └──────┬───────┘
                     ▼
              ┌──────────────┐
              │  Astro build │ → dist/ (5793 pages)
              └──────────────┘
```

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

- **Build statique par défaut** (`astro build` → `dist/`).
- **SSR opt-in** (signalements POST) : construire avec `RECO_SSR=1`.
  L'adaptateur `@astrojs/node` est déjà déclaré et s'active seul, en mode
  `middleware` — `server.mjs` se monte devant pour compresser, ce que
  `standalone` interdirait. Cf. [ADR 0034 — Visitor reports](adr/0034-visitor-reports.md)
  et [pièges et échecs](pieges-et-echecs.md).
- **Multi-source** : `getStaticPaths` génère `/[source]/…` pour chaque
  `src/content/sources/<slug>.json`.
- **Search** : minisearch côté client, index pré-buildé. Cf. [ADR 0035](adr/0035-search-frontend.md).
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
  `dist/client`, y compris `public/vignettes/`.
- **Mesure d'audience** (`src/lib/audience/`) — une ligne par page servie, sans
  cookie ni IP ; appareil (téléphone, tablette, ordinateur) et système rangés
  par catégorie. Le navigateur envoie aussi un signal de fin de visite (tranche
  de durée et « a interagi », `src/utils/finDeVisite.ts`), écrit en ligne `fin`
  que l'agrégat ne compte jamais comme visite. `agregat-visite.ts` donne les
  chiffres par classe de visiteur ; `/audience` lit `agregat.ts`
  ([ADR 0055](adr/0055-duree-interaction-systeme.md)).
- **Conservation** (`retention.mjs`) — purge des mesures à 13 mois, nom et
  e-mail des signalements effacés à 12 mois
  ([ADR 0052](adr/0052-donnees-visiteurs-durees-et-tiers.md)).
- **Tableau de bord de l'éditeur** (`bord-envoi.mjs`, `bord-action.mjs`,
  `src/lib/bord/`) — deux adresses reçues par Node, actives seulement si
  `RECO_AUDIENCE_KEY` est configurée (sinon la page 404, comme `/audience`).
  `POST /api/bord/resume` : la chaîne de traitement y envoie son résumé
  (en-tête `X-Reco-Cle`), validé en liste blanche puis gardé dans
  `tools/output/bord-site/resume.json` ; la réponse porte les clics en
  attente. `POST /bord/action` : les formulaires de l'éditeur (clé dans un
  champ caché, même hôte exigé), enregistrés dans
  `tools/output/bord-site/actions.json` pour que la chaîne les applique. Les
  deux répondent avec `Cache-Control: no-store` et `Referrer-Policy:
  same-origin` ([ADR 0056](adr/0056-tableau-de-bord-sur-le-site.md)).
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

Liste complète : [`adr/`](adr/).
