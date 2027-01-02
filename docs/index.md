# Documentation Reco — table des matières

> Point d'entrée unique de la documentation. Pour démarrer en 5 minutes,
> aller directement à [tutorial/01-getting-started](tutorial/01-getting-started.md).

## Démarrage

- [README](../README.md) — la présentation du projet et l'essai en local.
- [fonctionnement](fonctionnement.md) — le détail technique : serveur et base, mesure d'audience, chaîne de la V2, `reco-poste`.
- [tutorial/01-getting-started](tutorial/01-getting-started.md) — premier déploiement (5 min).
- [tutorial/02-add-podcast](tutorial/02-add-podcast.md) — ajouter ton podcast (équivalent screencast).
- [tutorial/03-pipeline-walkthrough](tutorial/03-pipeline-walkthrough.md) — pipeline complet pas-à-pas.
- [tutorial/04-deploy-static](tutorial/04-deploy-static.md) — mettre le site en ligne (serveur Node, nginx).
- [tutorial/05-customize](tutorial/05-customize.md) — theme, fonts, i18n, branding.

## Référence

- [architecture](architecture.md) — vue d'ensemble système (pipeline, DBs, frontend).
- [workflow-metrics](workflow-metrics.md) — métriques des exécutions du pipeline et de la relecture : contrat, null ≠ 0, cohorte saison 6, rapports.
- [fork-guide](fork-guide.md) — guide pour forker et adapter à son podcast.
- [pieges-et-echecs](pieges-et-echecs.md) — ce qui n'a **pas** marché : modèles de transcription trop petits, sources audio mélangées, API mortes, faux positifs de rapprochement. À lire avant de lancer le pipeline.
- [manifeste-ethique](manifeste-ethique.md) — principes éthiques (liens, vie privée, IA).
- [screencast-script](screencast-script.md) — script narratif du screencast 5 min.
- [yagni](yagni.md) — décisions "you ain't gonna need it".

## ADRs (Architecture Decision Records)

Index complet dans [`adr/`](adr/). Sélection structurante :

| ADR | Sujet |
|---|---|
| [0001](adr/0001-source-config-ssot.md) | Source config SSOT (un JSON par podcast) |
| [0019](adr/0019-audit-core.md) | Pipeline audit (cache, lint, audit_tmdb) |
| [0024](adr/0024-ci-quality-gates.md) | CI quality gates (pytest, vitest, pa11y) |
| [0025](adr/0025-locales-i18n.md) | i18n single-locale par fork |
| [0028](adr/0028-fork-personalization-boundary.md) | Frontière fork-perso / kit |
| [0029](adr/0029-fonts-embedded-licenses.md) | Fonts auto-hébergées (pas de Google Fonts) |
| [0033](adr/0033-semantic-embeddings.md) | Embeddings sémantiques (search) |
| [0034](adr/0034-visitor-reports.md) | Reports visiteurs (signalements) |
| [0035](adr/0035-search-frontend.md) | Search frontend (minisearch) |
| [0037](adr/0037-docker-compose-deployment.md) | Docker compose deployment |
| [0038](adr/0038-wizard-cli-init.md) | Wizard CLI `reco init` |
| [0039](adr/0039-license-mit-citation.md) | License MIT + CITATION.cff |
| [0040](adr/0040-manifeste-ethique.md) | Manifeste éthique |
| [0041](adr/0041-doc-tutorial-strategy.md) | Stratégie doc + tutorial |
| [0042](adr/0042-cron-rss-auto-notification.md) | Cron RSS auto + notification |
| [0050](adr/0050-cartes-partage-cache-persistant.md) | Carte de partage par œuvre, cache persistant |
| [0051](adr/0051-conventions-interface.md) | Conventions d'interface (appui, cibles, accent, vocabulaire) |
| [0052](adr/0052-donnees-visiteurs-durees-et-tiers.md) | Données des visiteurs : durées appliquées, aucun tiers à l'affichage |
| [0053](adr/0053-redirections-fiches-fusionnees.md) | Redirections 301 des fiches d'œuvre fusionnées |
| [0054](adr/0054-metriques-de-workflow.md) | Mesurer les exécutions du pipeline, sans rien reconstruire |
| [0055](adr/0055-modele-canonique.md) | Modèle canonique : l'œuvre, la citation, l'épisode |
| [0056](adr/0056-identifiants-oeuvre-permanents.md) | Identifiants d'œuvre permanents |
| [0058](adr/0058-publication-sans-rebuild.md) | Publication sans rebuild : une base chez l'hébergeur, alimentée ligne par ligne |
| [0059](adr/0059-approbation-publication.md) | Approbation humaine des publications |
| [0060](adr/0060-autorite-editoriale-sauvegardes.md) | Autorité éditoriale et sauvegardes |
| [0061](adr/0061-invariants-catalogue-public.md) | Invariants du catalogue public |
| [0062](adr/0062-orientation-community-cloud.md) | Orientation Community + Cloud |
| [0063](adr/0063-duree-interaction-systeme.md) | Durée de visite par tranches, « a interagi » et système d'exploitation |
| [0064](adr/0064-reception-du-bord.md) | Réception du tableau de bord : le résumé de la chaîne et les clics de l'éditeur |

## Rapports de phase

- [phase-1-report-2026-06-10](phase-1-report-2026-06-10.md) — Phase 1 (P1.1–P1.10).
- [phase-2-report-2026-06-11](phase-2-report-2026-06-11.md) — Phase 2 (P2.11–P2.17).
- [phase-3-report-2026-06-12](phase-3-report-2026-06-12.md) — Phase 3 (P3.18–P3.23).
- [interface-rapport-2026-10-07](interface-rapport-2026-10-07.md) — refonte de l'interface : deux audits, six maquettes, cartes de partage, ce qu'il reste à vérifier.

## Vision & roadmap

- [vision-2026](vision-2026.md) — vision 12 mois.
- [roadmap-2026](roadmap-2026.md) — roadmap trimestrielle.

## Opérations

- [llm-local](llm-local.md) — setup multi-machine LLM/GPU.
- [session-2026-05-28](session-2026-05-28.md) — CR session.
