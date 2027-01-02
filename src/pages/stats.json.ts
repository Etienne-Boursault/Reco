/**
 * /stats.json — Sidecar JSON exposé statique du snapshot stats publiques.
 *
 * Pourquoi cet endpoint (M26-17) :
 * - ADR 0047 promet un `DataDownload` JSON-LD pointant vers un export
 *   téléchargeable. Cette route le matérialise.
 * - Forks open data : un consommateur tiers peut récupérer les chiffres
 *   sans scraper le HTML.
 * - Pattern sidecar cohérent ADR 0020 (vues matérialisées).
 *
 * Il est rendu à la demande (PR-05b) : le corps sérialisé est
 * gardé une fois par publication (`memoALInstant`, PR06-D33), et
 * `generatedAt` est l'instant de la publication servie (PR06-D2, D4).
 */
import type { APIRoute } from 'astro';
import { lecteur, type CatalogReader } from '../lib/catalog/reader';
import { buildStatsSnapshot } from '../lib/stats/aggregator';
import { memoALInstant } from '../lib/pages/parametres';

/** Le corps de `/stats.json`, sérialisé. */
async function corps(catalogue: CatalogReader, generatedAt: string): Promise<string> {
  const [sources, episodes, mentions, items] = await Promise.all([
    catalogue.collection('sources'),
    catalogue.collection('episodes'),
    catalogue.collection('mentions'),
    catalogue.collection('items'),
  ]);

  const snapshot = buildStatsSnapshot({
    // F-CRIT-4 : l’instant des pages (`instantDuLecteur`, PR06-D4).
    options: { generatedAt },
    sources: sources.map((s) => ({ id: s.id, hosts: s.data.hosts ?? [] })),
    episodes: episodes.map((e) => ({
      sourceId: e.data.sourceId.id,
      date: e.data.date ?? null,
    })),
    mentions: mentions.map((m) => ({
      itemId: m.data.itemId,
      recommendedBy: m.data.recommendedBy ?? null,
      status: m.data.status,
      sourceRef: { sourceId: m.data.sourceRef.sourceId },
    })),
    items: items.map((i) => ({
      id: i.data.id,
      title: i.data.title,
      types: i.data.types,
    })),
  });

  // F-M-2 : pas de pretty-print (gain bande passante).
  return JSON.stringify(snapshot);
}

export const GET: APIRoute = async (contexte) => {
  const catalogue = lecteur(contexte);
  // F-M-1 : Cache-Control aligné sur `/.well-known/reco-registry.json` (1 h).
  return new Response(await memoALInstant(catalogue, 'stats.json', (instant) => corps(catalogue, instant)), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, must-revalidate',
    },
  });
};
