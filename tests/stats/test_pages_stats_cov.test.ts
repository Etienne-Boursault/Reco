/**
 * tests/stats/test_pages_stats_cov.test.ts
 *
 * Les deux pages statistiques :
 *  - `src/pages/stats.astro` — global ;
 *  - `src/pages/[source]/stats.astro` — par source.
 *
 * L'affichage se vérifie sur le calcul depuis le lecteur (`seedCorpus`).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderPage, visibleText, TEST_SITE } from '../gallery/_render_page';

const getCollection = vi.fn();
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

// Le suffixe de <title> suit `siteName`, redefini par chaque deploiement.
import { siteConfig } from '../../src/config/site';
import GlobalStats from '../../src/pages/stats.astro';
import SourceStats from '../../src/pages/[source]/stats.astro';

interface Entry {
  id?: string;
  data: Record<string, unknown>;
}

const SOURCE = {
  id: 'ubm',
  data: {
    id: 'ubm',
    title: 'Un Bon Moment',
    hosts: ['Adèle'],
    theme: { colors: { bg: '#101010', surface: '#181818', text: '#fff', muted: '#999', accent: '#ff5500' } },
  },
};

function seed(
  map: Partial<Record<'sources' | 'episodes' | 'mentions' | 'items', Entry[]>>,
): void {
  getCollection.mockImplementation(async (name: string) => map[name as never] ?? []);
}

/** Jeu de collections minimal : 1 source, 1 épisode, 1 œuvre, 2 mentions. */
function seedCollections(): void {
  seed({
    sources: [{ id: 'ubm', data: { id: 'ubm', hosts: ['Adèle'] } }],
    episodes: [{ data: { sourceId: { id: 'ubm' }, date: new Date('2026-03-14T00:00:00Z') } }],
    mentions: [
      { data: { itemId: 'w1', recommendedBy: 'Bruno', status: 'validated', sourceRef: { sourceId: 'ubm' } } },
      { data: { itemId: 'w1', recommendedBy: 'Adèle', status: 'validated', sourceRef: { sourceId: 'ubm' } } },
    ],
    items: [{ data: { id: 'w1', title: 'Parasite', types: ['film'] } }],
  });
}

/**
 * Deux podcasts, 5 épisodes (janvier à mai 2026), 6 mentions, 4 œuvres, 3 invités (Adèle est hôte) : des
 * comptes tous différents. Pour les contrôles d'affichage, qui passent par le calcul depuis le lecteur.
 */
function seedCorpus(types: { w1?: string; w2?: string } = {}): void {
  const episode = (date: string) => ({ data: { sourceId: { id: 'ubm' }, date: new Date(date) } });
  const mention = (itemId: string, recommendedBy: string) => ({ data: { itemId, recommendedBy, status: 'validated', sourceRef: { sourceId: 'ubm' } } });
  seed({
    sources: [SOURCE, { id: 'autre', data: { id: 'autre', title: 'Autre' } }],
    episodes: ['2026-01-10', '2026-02-10', '2026-03-10', '2026-05-10', '2026-05-20'].map(episode),
    mentions: [
      mention('w1', 'Bruno'), mention('w1', 'Carla'), mention('w1', 'Adèle'),
      mention('w2', 'Dino'), mention('w3', 'Bruno'), mention('w4', 'Carla'),
    ],
    items: [
      { data: { id: 'w1', title: 'Parasite', types: [types.w1 ?? 'film'] } },
      { data: { id: 'w2', title: 'Fleabag', types: [types.w2 ?? 'serie'] } },
      { data: { id: 'w3', title: 'Titane', types: ['film'] } },
      { data: { id: 'w4', title: 'Dune', types: ['livre'] } },
    ],
  });
}

function jsonLdOf(html: string): Record<string, unknown> {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  return JSON.parse(m![1]) as Record<string, unknown>;
}

beforeEach(() => {
  getCollection.mockReset();
  // `SiteFooter` (monté par Layout) lit toujours `sources` : le mock doit
  // répondre un tableau même quand le test ne sème rien.
  getCollection.mockImplementation(async () => []);
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// /stats
// ---------------------------------------------------------------------------
describe('/stats — page globale', () => {
  const render = () => renderPage(GlobalStats, { path: '/stats' });

  it('calcule le snapshot depuis les collections', async () => {
    seedCollections();
    const text = visibleText(await render());

    // 1 podcast, 1 épisode, 2 mentions, 1 œuvre, 1 invité (Adèle est hôte).
    expect(text).toContain('Parasite');
    expect(text).toContain('Bruno');
    expect(getCollection).toHaveBeenCalledWith('items');
  });

  it('ouvre sur le récit des constats (audit d’interface du 2026-10-07)', async () => {
    seedCollections();
    const html = await render();
    const text = visibleText(html);

    expect(html).toMatch(/<h1[^>]*>[^<]*constats?<\/h1>/);
    expect(text).toContain('des œuvres ne passent qu’une fois');
    expect(text).toContain('Les chiffres en détail');
    expect(getCollection).toHaveBeenCalledWith('recos');
  });

  it('traduit les types bruts en libellés humains (chart et sous-ligne)', async () => {
    seedCorpus();
    const text = visibleText(await render());

    // typeDistribution : `film` → « Films », `serie` → « Séries ».
    expect(text).toContain('Films');
    expect(text).toContain('Séries');
    // topWorks[].sub : `serie` → « Série » (singulier).
    expect(text).toContain('Série');
    expect(text).not.toMatch(/\bserie\b/);
  });

  it('un type inconnu du mapping est affiché tel quel (pas de trou)', async () => {
    seedCorpus({ w1: 'ovni' });
    const text = visibleText(await render());

    expect(text).toContain('Parasite');
    // Ni libellé pluriel ni libellé singulier connus → la clé brute est rendue.
    expect(text.match(/ovni/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('affiche la date de génération formatée en français', async () => {
    vi.stubEnv('TEST_INSTANT_PUBLICATION', '2026-07-01T12:00:00Z');
    seedCorpus();
    expect(visibleText(await render())).toContain('01 juillet 2026');
  });

  it('JSON-LD Dataset avec URL de page, distribution et couverture temporelle', async () => {
    seedCorpus();
    const schema = jsonLdOf(await render());

    expect(schema['@type']).toBe('Dataset');
    expect(schema.url).toBe(`${TEST_SITE}/stats`);
    expect(schema.temporalCoverage).toBe('2026-01/2026-05');
    expect(JSON.stringify(schema.distribution)).toContain(`${TEST_SITE}/stats.json`);
  });

  it('affiche les cinq compteurs globaux du snapshot', async () => {
    seedCorpus();
    const html = await render();
    const cartes = [...html.matchAll(/<span class="num"[^>]*>([^<]*)<\/span>[\s\S]*?<h3 class="label"[^>]*>([^<]*)<\/h3>/g)].map((m) => `${m[1]} ${m[2]}`);

    expect(cartes).toEqual(['2 podcasts indexés', '5 épisodes', '6 mentions', '4 œuvres uniques', '3 invités uniques']);
  });

  it('collections vides → page rendue avec les états vides', async () => {
    seed({ sources: [], episodes: [], mentions: [], items: [] });
    const text = visibleText(await render());

    expect(text).toContain('Statistiques');
    // Les listes top-N sont vides mais la page tient debout.
    expect(text).not.toContain('undefined');
  });

  it('tolère `hosts`, `date` et `recommendedBy` absents des collections', async () => {
    seed({
      sources: [{ id: 'ubm', data: { id: 'ubm' } }],
      episodes: [{ data: { sourceId: { id: 'ubm' } } }],
      mentions: [{ data: { itemId: 'w1', status: 'validated', sourceRef: { sourceId: 'ubm' } } }],
      items: [{ data: { id: 'w1', title: 'Sans hôte', types: ['livre'] } }],
    });
    const text = visibleText(await render());

    expect(text).toContain('Sans hôte');
  });
});

// ---------------------------------------------------------------------------
// /[source]/stats
// ---------------------------------------------------------------------------
describe('/[source]/stats — page par source', () => {
  const render = () =>
    renderPage(SourceStats, {
      params: { source: 'ubm' },
      path: '/ubm/stats',
    });

  it('calcule à partir des collections filtrées', async () => {
    seed({
      sources: [SOURCE],
      episodes: [
        { data: { sourceId: { id: 'ubm' }, date: new Date('2026-03-14T00:00:00Z') } },
        { data: { sourceId: { id: 'autre' }, date: new Date('2026-03-14T00:00:00Z') } },
      ],
      mentions: [
        { data: { itemId: 'w1', recommendedBy: 'Bruno', status: 'validated', sourceRef: { sourceId: 'ubm' } } },
        { data: { itemId: 'w2', recommendedBy: 'Carla', status: 'validated', sourceRef: { sourceId: 'autre' } } },
      ],
      items: [
        { data: { id: 'w1', title: 'Chez nous', types: ['film'] } },
        { data: { id: 'w2', title: 'Chez eux', types: ['film'] } },
      ],
    });
    const text = visibleText(await render());

    expect(text).toContain('Chez nous');
    expect(text).not.toContain('Chez eux');
    expect(text).toContain('Bruno');
    expect(text).not.toContain('Carla');
  });

  it('titre, thème et lien de retour sont ceux de la source', async () => {
    seed({ sources: [SOURCE] }); // la page cherche sa source (PR05-D15)
    const html = await render();

    expect(html).toContain(`<title>Statistiques publiques — Un Bon Moment — ${siteConfig.siteName}</title>`);
    expect(html).toContain('--accent:#ff5500');
    expect(html).toContain('href="/ubm"');
    expect(visibleText(html)).toContain('retour au podcast Un Bon Moment');
  });

  it('JSON-LD Dataset scopé sur l’URL de la source', async () => {
    seed({ sources: [SOURCE] }); // la page cherche sa source (PR05-D15)
    const schema = jsonLdOf(await render());

    expect(schema['@type']).toBe('Dataset');
    expect(schema.url).toBe(`${TEST_SITE}/ubm/stats`);
    expect(schema.name).toBe('Statistiques publiques — Un Bon Moment');
  });

  it('un type inconnu du mapping est affiché tel quel', async () => {
    seedCorpus({ w1: 'ovni' });
    const text = visibleText(await render());

    expect(text).toContain('Parasite');
    expect(text.match(/ovni/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('tolère `date` et `recommendedBy` absents des collections', async () => {
    seed({
      sources: [SOURCE],
      episodes: [{ data: { sourceId: { id: 'ubm' } } }],
      mentions: [{ data: { itemId: 'w1', status: 'validated', sourceRef: { sourceId: 'ubm' } } }],
      items: [{ data: { id: 'w1', title: 'Parasite', types: ['film'] } }],
    });
    const text = visibleText(await render());

    expect(text).toContain('Parasite');
    // Sans `recommendedBy`, aucun invité n'est comptabilisé.
    expect(text).toContain('Statistiques publiques');
  });

  it('source sans `hosts` : le calcul ne casse pas', async () => {
    seed({
      sources: [{ id: 'ubm', data: { id: 'ubm', title: 'Un Bon Moment' } }],
      episodes: [],
      mentions: [{ data: { itemId: 'w1', recommendedBy: 'Bruno', status: 'validated', sourceRef: { sourceId: 'ubm' } } }],
      items: [{ data: { id: 'w1', title: 'Parasite', types: ['film'] } }],
    });
    const html = await renderPage(SourceStats, {
      params: { source: 'ubm' },
      path: '/ubm/stats',
    });

    expect(visibleText(html)).toContain('Bruno');
  });
});
