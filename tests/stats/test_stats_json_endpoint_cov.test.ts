/**
 * tests/stats/test_stats_json_endpoint_cov.test.ts
 *
 * Endpoint `/stats.json` (`src/pages/stats.json.ts`).
 *
 * Couvre :
 *  - headers (Content-Type + Cache-Control 1 h, F-M-1) ;
 *  - projection des 4 collections vers `buildStatsSnapshot` ;
 *  - `generatedAt` : l'instant de la publication servie (`instantDuLecteur`,
 *    PR06-D4), sinon l'horloge.
 *
 * Le lecteur est mocké à la frontière : aucun accès disque.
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

function ctx(): never {
  return {} as never;
}

async function loadRoute() {
  return await import('../../src/pages/stats.json.js');
}

/** Jeu de données minimal mais réaliste (1 source, 1 épisode, 1 œuvre). */
function seedNominal(): void {
  collections({
    sources: [{ id: 'ubm', data: { id: 'ubm', hosts: ['Adèle'] } }],
    episodes: [{ data: { sourceId: { id: 'ubm' }, date: '2026-03-14' } }],
    mentions: [
      {
        data: {
          itemId: 'w-1',
          recommendedBy: 'Adèle',
          status: 'validated',
          sourceRef: { sourceId: 'ubm' },
        },
      },
    ],
    items: [{ data: { id: 'w-1', title: 'Dune', types: ['film'] } }],
  });
}

beforeEach(() => {
  getCollection.mockReset();
});

describe('GET /stats.json — enveloppe HTTP', () => {
  it('émet application/json UTF-8 avec un cache 1 h', async () => {
    collections({ sources: [], episodes: [], mentions: [], items: [] });
    const { GET } = await loadRoute();
    const res = await GET(ctx());

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=3600, must-revalidate');
  });

  it('charge les quatre collections attendues', async () => {
    // Une source propre à ce test : le corps est gardé par version du contenu (PR06-D33),
    // et un contenu déjà vu ne serait pas relu. `version()` lit aussi `recos` (PR05-D32).
    collections({ sources: [{ id: 'quatre', data: { id: 'quatre', hosts: [] } }], episodes: [], mentions: [], items: [] });
    const { GET } = await loadRoute();
    await GET(ctx());

    expect([...new Set(getCollection.mock.calls.map((c) => c[0]))].sort()).toEqual([
      'episodes',
      'items',
      'mentions',
      'recos',
      'sources',
    ]);
  });

  it('sérialise sans pretty-print (F-M-2)', async () => {
    seedNominal();
    const { GET } = await loadRoute();
    const text = await (await GET(ctx())).text();

    expect(text).not.toMatch(/\n\s\s/);
  });
});

describe('GET /stats.json — projection des collections', () => {
  it('agrège les compteurs globaux à partir des collections', async () => {
    seedNominal();
    const { GET } = await loadRoute();
    const body = (await (await GET(ctx())).json()) as {
      schemaVersion: number;
      global: {
        podcastsCount: number;
        episodesCount: number;
        recommendationsCount: number;
        uniqueWorksCount: number;
      };
      perSource: Record<string, { episodesCount: number }>;
      monthlyEpisodes: Array<{ month: string; count: number }>;
    };

    expect(body.schemaVersion).toBe(1);
    expect(body.global.podcastsCount).toBe(1);
    expect(body.global.episodesCount).toBe(1);
    expect(body.global.recommendationsCount).toBe(1);
    expect(body.global.uniqueWorksCount).toBe(1);
    // La projection `sourceId.id` alimente bien le découpage par source.
    expect(body.perSource.ubm.episodesCount).toBe(1);
    // La projection `date` alimente le chart mensuel.
    expect(body.monthlyEpisodes).toEqual([{ month: '2026-03', count: 1 }]);
  });

  it('tolère hosts / date / recommendedBy absents (fallbacks ?? )', async () => {
    collections({
      sources: [{ id: 'ubm', data: { id: 'ubm' } }],
      episodes: [{ data: { sourceId: { id: 'ubm' } } }],
      mentions: [
        {
          data: {
            itemId: 'w-1',
            status: 'validated',
            sourceRef: { sourceId: 'ubm' },
          },
        },
      ],
      items: [{ data: { id: 'w-1', title: 'Sans hôte', types: ['livre'] } }],
    });
    const { GET } = await loadRoute();
    const res = await GET(ctx());
    const body = (await res.json()) as {
      global: { uniqueGuestsCount: number; episodesCount: number };
      monthlyEpisodes: unknown[];
    };

    expect(res.status).toBe(200);
    // `recommendedBy` absent → aucun invité comptabilisé.
    expect(body.global.uniqueGuestsCount).toBe(0);
    expect(body.global.episodesCount).toBe(1);
    // `date` absente → pas de bucket mensuel.
    expect(body.monthlyEpisodes).toHaveLength(0);
  });

  it("exclut les hosts du décompte d'invités (source.hosts transmis)", async () => {
    collections({
      sources: [{ id: 'ubm', data: { id: 'ubm', hosts: ['Adèle'] } }],
      episodes: [],
      mentions: [
        {
          data: {
            itemId: 'w-1',
            recommendedBy: 'Adèle',
            status: 'validated',
            sourceRef: { sourceId: 'ubm' },
          },
        },
        {
          data: {
            itemId: 'w-1',
            recommendedBy: 'Bruno',
            status: 'validated',
            sourceRef: { sourceId: 'ubm' },
          },
        },
      ],
      items: [{ data: { id: 'w-1', title: 'Dune', types: ['film'] } }],
    });
    const { GET } = await loadRoute();
    const body = (await (await GET(ctx())).json()) as {
      global: { uniqueGuestsCount: number };
      topGuests: Array<{ name: string }>;
    };

    // Adèle est hôte (transmise via `hosts`), seul Bruno compte comme invité.
    expect(body.global.uniqueGuestsCount).toBe(1);
    expect(body.topGuests.map((g) => g.name)).toEqual(['Bruno']);
  });
});

describe('GET /stats.json : generatedAt est l’instant de la publication servie (PR06-D4)', () => {
  async function generatedAt(): Promise<string> {
    collections({ sources: [], episodes: [], mentions: [], items: [] });
    const { GET } = await loadRoute();
    const body = (await (await GET(ctx())).json()) as { generatedAt: string };
    return body.generatedAt;
  }

  it('celui du lecteur, quelle que soit l’horloge ; sans instant, l’horloge', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2031-02-03T04:05:06.789Z'));
      vi.stubEnv('TEST_INSTANT_PUBLICATION', '2026-11-16T22:10:00.123Z');
      expect(await generatedAt()).toBe('2026-11-16T22:10:00.123Z');
      vi.stubEnv('TEST_INSTANT_PUBLICATION', '');
      expect(await generatedAt()).toBe('2031-02-03T04:05:06.789Z');
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });
});
