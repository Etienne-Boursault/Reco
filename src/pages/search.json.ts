/**
 * /search.json — Index full-text du catalogue.
 *
 * Rendu à la demande, sur l'instantané de la requête (PR-05b) ; jusqu'au
 * 31/12/2026 un second mode l'écrivait au build. Son corps, déjà sérialisé,
 * est gardé une fois par publication (`memoALInstant`, PR06-D33), et
 * `generatedAt` est l'instant de la publication servie (`instantDuLecteur`,
 * PR06-D2, D4), jamais l'horloge de la requête. Le corps commence par le
 * membre `publication`, le `p` de la publication servie (`03` § 8.3,
 * PR06-D22), que le test « Cache » compare à l'adresse ; le `Cache-Control`
 * posé ici est remplacé par le serveur (PR06-D17).
 *
 * Format : `SearchIndexFile` (cf. `src/lib/search/types.ts`).
 *
 * Côté client, `SearchPalette.astro` et `/recherche` le chargent au premier
 * usage par `chargerJsonAvecPublication` (`utils/publication.ts`, PR06-D23),
 * puis instancient MiniSearch via `createSearchIndex()`.
 *
 * Cf. ADR 0035.
 */

import type { APIRoute } from 'astro';
import { lecteur, publicationDe, type CatalogReader } from '../lib/catalog/reader';
import { buildSearchIndex } from '../lib/search/build-index';
import { memoALInstant } from '../lib/pages/parametres';

/** Le corps de `/search.json`, sérialisé ; `publication` en premier, s'il est donné. */
async function corps(catalogue: CatalogReader, generatedAt: string, publication: string | undefined): Promise<string> {
  const [sources, episodes, items, mentions] = await Promise.all([
    catalogue.collection('sources'),
    catalogue.collection('episodes'),
    catalogue.collection('items'),
    catalogue.collection('mentions'),
  ]);

  const index = buildSearchIndex({
    generatedAt,
    sources: sources.map((s) => ({ id: s.data.id, title: s.data.title })),
    episodes: episodes.map((e) => ({
      guid: e.data.guid,
      title: e.data.title,
      sourceId: e.data.sourceId.id,
      guests: e.data.guests,
      number: e.data.number ?? null,
      season: e.data.season ?? null,
    })),
    items: items.map((it) => ({
      id: it.data.id,
      title: it.data.title,
      types: it.data.types,
      creator: it.data.creator ?? null,
    })),
    mentions: mentions.map((m) => ({
      itemId: m.data.itemId,
      sourceId: m.data.sourceRef.sourceId,
      recommendedBy: m.data.recommendedBy ?? null,
      status: m.data.status,
    })),
  });
  return JSON.stringify(publication === undefined ? index : { publication, ...index });
}

export const GET: APIRoute = async (contexte) => {
  const catalogue = lecteur(contexte);
  const publication = publicationDe(contexte);
  const cle = publication === undefined ? 'search.json' : `search.json:${publication}`;
  return new Response(await memoALInstant(catalogue, cle, (instant) => corps(catalogue, instant, publication)), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // 5 min de cache : l'index change à chaque publication (`server.mjs`
      // remplace cet en-tête, PR06-D17).
      'Cache-Control': 'public, max-age=300, must-revalidate',
    },
  });
};
