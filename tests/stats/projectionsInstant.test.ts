/**
 * Les projections de 06a (plan PR-06 § 9.1) : INST-6 (leur date est l'instant
 * du lecteur), MEMO-1 (les trois JSON, une fois par publication, PR06-D33),
 * STAT-2 (le calcul gardé de `/stats`, PR06-D5).
 *
 * L'instantané servi est en `locals.catalogue`, comme dans
 * `tests/pages/aLaDemande.test.ts`. Les dates sont écrites en dur (F6) ; aucune
 * ne vient de l'horloge (F15).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { parseRegistry } from '../../src/lib/registry/types';
import { statistiquesDeLaPage } from '../../src/lib/pages/statistiques';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { fauxLecteur, source } from '../pages/aides';
import { renderPage } from '../gallery/_render_page';

const getCollection = vi.fn(async (_nom: string): Promise<unknown[]> => []);
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

const search = await import('../../src/pages/search.json');
const stats = await import('../../src/pages/stats.json');
const registre = await import('../../src/pages/.well-known/reco-registry.json');
const PageStats = (await import('../../src/pages/stats.astro')).default;

const P1 = '2026-11-17T02:10:00.123Z';
const P2 = '2027-03-04T05:06:07.890Z';

/** Un instantané de la base, publié à `publieLe`. */
function instantane(publieLe: string) {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero: 3, empreinte: empreinte(l) }, { lignes: l }, { publieLe });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
}
const contexte = (publieLe: string) => ({ locals: { catalogue: instantane(publieLe) }, site: new URL('https://exemple.fr') }) as never;
const corpsDe = async (r: Response) => JSON.parse(await r.text()) as Record<string, unknown>;

beforeEach(() => {
  getCollection.mockReset();
  getCollection.mockImplementation(async () => []);
});

describe('INST-6 : la date des projections est l’instant du lecteur, la date de la publication', () => {
  it('/search.json, /stats.json et le registre, à deux dates de publication', async () => {
    for (const p of [P1, P2]) {
      expect((await corpsDe(await search.GET(contexte(p)))).generatedAt).toBe(p);
      expect((await corpsDe(await stats.GET(contexte(p)))).generatedAt).toBe(p);
      const r = await registre.GET(contexte(p));
      const doc = await corpsDe(r);
      expect([r.status, (doc.meta as { generatedAt: string }).generatedAt]).toEqual([200, p]);
    }
  });

  it('un instant à millisecondes (la forme de mis_a_jour) donne un registre que parseRegistry accepte', async () => {
    const doc = await corpsDe(await registre.GET(contexte(P1)));
    expect((doc.meta as { generatedAt: string }).generatedAt).toBe('2026-11-17T02:10:00.123Z');
    expect(() => parseRegistry(doc)).not.toThrow();
  });

  it('/stats montre « Calculé le » et dateModified de la publication servie', async () => {
    const html1 = await renderPage(PageStats, { path: '/stats/', locals: { catalogue: instantane(P1) } });
    const html2 = await renderPage(PageStats, { path: '/stats/', locals: { catalogue: instantane(P2) } });
    expect(html1).toContain('17 novembre 2026');
    expect(html1).toContain('"dateModified":"2026-11-17T02:10:00.123Z"');
    expect(html2).toContain('04 mars 2027');
    expect(html2).toContain('"dateModified":"2027-03-04T05:06:07.890Z"');
  });
});

// --- MEMO-1 : un calcul par version du contenu --------------------------------

/** Les lectures de `sources` : `version()` en fait une à chaque requête, le calcul une de plus. */
const lecturesDeSources = () => getCollection.mock.calls.filter((c) => c[0] === 'sources').length;
const seme = (titre: string) => getCollection.mockImplementation(async (nom: string) =>
  (nom === 'sources' ? [{ id: 'ubm', data: { id: 'ubm', title: titre, hosts: [], lang: 'fr' } }] : []));

describe('MEMO-1 (PR06-D33) : les trois JSON, une fois par version du contenu', () => {
  for (const [nom, route] of [['/search.json', search], ['/stats.json', stats], ['le registre', registre]] as const) {
    it(`${nom} : deux requêtes, un calcul ; un contenu neuf recalcule`, async () => {
      seme(`Titre ${nom} 1`);
      const a = await (await route.GET({ site: new URL('https://exemple.fr') } as never)).text();
      expect(lecturesDeSources()).toBe(2);
      const b = await (await route.GET({ site: new URL('https://exemple.fr') } as never)).text();
      expect([lecturesDeSources(), b]).toEqual([3, a]);
      seme(`Titre ${nom} 2`);
      await route.GET({ site: new URL('https://exemple.fr') } as never);
      expect(lecturesDeSources()).toBe(5);
    });
  }

  it('un registre refusé par parseRegistry n’est pas gardé : chaque requête recalcule, et rend 500', async () => {
    seme('x'.repeat(500));
    const r1 = await registre.GET({ site: new URL('https://exemple.fr') } as never);
    const r2 = await registre.GET({ site: new URL('https://exemple.fr') } as never);
    expect([r1.status, r2.status, lecturesDeSources()]).toEqual([500, 500, 4]);
    expect((await corpsDe(r2)).error).toBe('registry_validation_failed');
  });
});

// --- STAT-2 : /stats et /<source>/stats --------------------------------------

const PAGE = { pageUrl: 'https://exemple.fr/stats', datasetName: 'Statistiques', datasetDescription: 'Les chiffres' };

describe('STAT-2 (PR06-D5) : un calcul par version, par source et par instant', () => {
  it('deux sources, deux calculs ; la même deux fois, un ; une version neuve ou un autre instant recalcule', async () => {
    const l = fauxLecteur({ sources: [source('un'), source('deux')] });
    l.fixer(P1);
    await statistiquesDeLaPage(l, { ...PAGE, sourceId: 'un' });
    await statistiquesDeLaPage(l, { ...PAGE, sourceId: 'deux' });
    expect(l.lectures.episodes).toBe(2);
    const encore = await statistiquesDeLaPage(l, { ...PAGE, sourceId: 'un' });
    expect([l.lectures.episodes, encore.snapshot.generatedAt]).toEqual([2, P1]);
    l.versionner('neuve');
    await statistiquesDeLaPage(l, { ...PAGE, sourceId: 'un' });
    expect(l.lectures.episodes).toBe(3);
    l.fixer(P2);
    const plusTard = await statistiquesDeLaPage(l, { ...PAGE, sourceId: 'un' });
    expect([l.lectures.episodes, plusTard.snapshot.generatedAt]).toEqual([4, P2]);
  });
});
