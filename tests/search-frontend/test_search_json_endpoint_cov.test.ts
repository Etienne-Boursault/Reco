/**
 * tests/search-frontend/test_search_json_endpoint_cov.test.ts
 *
 * Endpoint `/search.json` (`src/pages/search.json.ts`).
 *
 * L'endpoint est une fine couche d'adaptation : il charge les 4 collections
 * Astro, projette chaque entrée sur la forme « Like » attendue par
 * `buildSearchIndex`, puis sérialise. On mocke donc le lecteur à la
 * frontière et on vérifie :
 *   - les headers (Content-Type, Cache-Control 5 min) ;
 *   - que la projection préserve bien les champs (guid, guests, creator…) ;
 *   - que les champs optionnels absents deviennent `null` (et pas `undefined`).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const getCollection = vi.fn();

vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

interface Entry {
  id?: string;
  data: Record<string, unknown>;
}

function collections(map: Record<string, Entry[]>): void {
  getCollection.mockImplementation(async (name: string) => map[name] ?? []);
}

/** Contexte APIContext minimal — l'endpoint n'en lit aucun champ. */
function ctx(): Parameters<
  Awaited<typeof import('../../src/pages/search.json.js')>['GET']
>[0] {
  return {} as never;
}

async function loadRoute() {
  return await import('../../src/pages/search.json.js');
}

beforeEach(() => {
  getCollection.mockReset();
});

describe('GET /search.json', () => {
  it('émet application/json UTF-8 avec un cache 5 min', async () => {
    collections({ sources: [], episodes: [], items: [], mentions: [] });
    const { GET } = await loadRoute();
    const res = await GET(ctx());

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300, must-revalidate');
  });

  it('charge les quatre collections attendues', async () => {
    // Une source propre à ce test : le corps est gardé par version du contenu (PR06-D33),
    // et un contenu déjà vu ne serait pas relu. `version()` lit aussi `recos` (PR05-D32).
    collections({ sources: [{ id: 'quatre', data: { id: 'quatre', title: 'Quatre' } }], episodes: [], items: [], mentions: [] });
    const { GET } = await loadRoute();
    await GET(ctx());

    const names = [...new Set(getCollection.mock.calls.map((c) => c[0]))].sort();
    expect(names).toEqual(['episodes', 'items', 'mentions', 'recos', 'sources']);
  });

  it('renvoie un index vide (mais structuré) sans contenu', async () => {
    collections({ sources: [], episodes: [], items: [], mentions: [] });
    const { GET } = await loadRoute();
    const body = (await (await GET(ctx())).json()) as { docs: unknown[]; version: number };

    expect(Array.isArray(body.docs)).toBe(true);
    expect(body.docs).toHaveLength(0);
    expect(typeof body.version).toBe('number');
  });

  it('CACHE-9 (PR06-D22) : avec locals.publication, le membre publication en premier ; sans, absent ; deux p, deux corps', async () => {
    collections({ sources: [{ id: 'neuf', data: { id: 'neuf', title: 'Neuf' } }], episodes: [], items: [], mentions: [] });
    const { GET } = await loadRoute();
    const avec = (p: string) => ({ locals: { publication: p } }) as never;
    const texte = await (await GET(avec('7-abcdef01.0123456789ab'))).text();
    expect(texte.startsWith('{"publication":"7-abcdef01.0123456789ab","version":')).toBe(true);
    expect(JSON.parse(await (await GET(avec('8-01234567.'))).text()).publication).toBe('8-01234567.');
    expect(Object.keys(JSON.parse(await (await GET(ctx())).text()))).toEqual(['version', 'generatedAt', 'count', 'docs']);
  });

  it('projette items, épisodes et invités en documents indexables', async () => {
    collections({
      sources: [{ data: { id: 'ubm', title: 'Un Bon Moment' } }],
      episodes: [
        {
          data: {
            guid: 'ep-1',
            title: 'Épisode 1',
            sourceId: { id: 'ubm' },
            guests: ['Alice Martin'],
            number: 12,
          },
        },
      ],
      items: [
        { data: { id: 'w-1', title: 'Dune', types: ['film'], creator: 'Denis Villeneuve' } },
      ],
      mentions: [
        {
          data: {
            itemId: 'w-1',
            sourceRef: { sourceId: 'ubm' },
            recommendedBy: 'Alice Martin',
            status: 'validated',
          },
        },
      ],
    });
    const { GET } = await loadRoute();
    const body = (await (await GET(ctx())).json()) as {
      docs: Array<{ kind: string; title: string; subtitle?: string; url: string }>;
    };

    const kinds = body.docs.map((d) => d.kind);
    expect(kinds).toContain('item');
    expect(kinds).toContain('episode');
    expect(kinds).toContain('guest');

    const item = body.docs.find((d) => d.kind === 'item');
    expect(item?.title).toBe('Dune');
    // `creator` est bien transmis (projection `it.data.creator ?? null`).
    expect(item?.subtitle).toBe('Denis Villeneuve');

    const episode = body.docs.find((d) => d.kind === 'episode');
    expect(episode?.title).toBe('Épisode 1');
    expect(episode?.url).toContain('ep-1');
  });

  it('normalise number/creator/recommendedBy absents en null', async () => {
    collections({
      sources: [{ data: { id: 'ubm', title: 'Un Bon Moment' } }],
      episodes: [
        { data: { guid: 'ep-2', title: 'Sans numéro', sourceId: { id: 'ubm' } } },
      ],
      items: [{ data: { id: 'w-2', title: 'Sans créateur', types: ['livre'] } }],
      mentions: [
        {
          data: { itemId: 'w-2', sourceRef: { sourceId: 'ubm' }, status: 'validated' },
        },
      ],
    });
    const { GET } = await loadRoute();
    const body = (await (await GET(ctx())).json()) as {
      docs: Array<{ kind: string; subtitle?: string }>;
    };

    // `creator: undefined` → `null` → `subtitle` absent après sérialisation JSON.
    const item = body.docs.find((d) => d.kind === 'item');
    expect(item).toBeDefined();
    expect(item?.subtitle).toBeUndefined();
    // Aucun doc `guest` : `recommendedBy` absent et pas de `guests` sur l'épisode.
    expect(body.docs.some((d) => d.kind === 'guest')).toBe(false);
  });

  it('sérialise sans pretty-print (payload compact)', async () => {
    collections({
      sources: [{ data: { id: 'ubm', title: 'Un Bon Moment' } }],
      episodes: [],
      items: [],
      mentions: [],
    });
    const { GET } = await loadRoute();
    const text = await (await GET(ctx())).text();

    expect(text).not.toMatch(/\n\s\s/);
  });
});
