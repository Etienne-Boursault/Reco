/**
 * tests/reports/test_pages_reports_cov.test.ts
 *
 * `src/pages/[source]/report/[recoId].astro` — le formulaire public de
 * signalement, par reco. Le lecteur du catalogue est simulé : les tests restent
 * déterministes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderPage, visibleText } from '../gallery/_render_page';

const getCollection = vi.fn();
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

// Le suffixe de <title> suit `siteName`, redéfini par chaque déploiement.
import { siteConfig } from '../../src/config/site';
import ReportForm from '../../src/pages/[source]/report/[recoId].astro';
import { lecteur } from '../../src/lib/catalog/reader';
import { donneesDeSignalement } from '../../src/lib/pages/signalement';

interface Entry {
  data: Record<string, unknown>;
}

const SOURCE = {
  id: 'ubm',
  data: {
    id: 'ubm',
    title: 'Un Bon Moment',
    theme: { colors: { bg: '#101010', surface: '#181818', text: '#fff', muted: '#999', accent: '#ff5500' } },
  },
};

function seed(map: Partial<Record<'sources' | 'recos' | 'episodes', Entry[]>>): void {
  getCollection.mockImplementation(async (name: string) => map[name as never] ?? []);
}

beforeEach(() => {
  getCollection.mockReset();
  getCollection.mockImplementation(async () => []);
});

describe('/[source]/report/[recoId] — formulaire', () => {
  function reco(id: string, over: Record<string, unknown> = {}): Entry {
    return {
      data: {
        id,
        title: `Reco ${id}`,
        types: ['film'],
        sourceId: { id: 'ubm' },
        episodeGuid: 'g1',
        status: 'validated',
        kind: 'reco',
        ...over,
      },
    };
  }

  const PARAMS = { source: 'ubm', recoId: 'ubm-0001' };
  const formulaire = (recoId: string, source = 'ubm') => donneesDeSignalement(lecteur(), { source, recoId });

  it('un formulaire par reco signalable', async () => {
    seed({ sources: [SOURCE], recos: [reco('ubm-0001'), reco('ubm-0002')] });

    expect((await formulaire('ubm-0001'))?.reco.data.id).toBe('ubm-0001');
    expect((await formulaire('ubm-0002'))?.reco.data.id).toBe('ubm-0002');
  });

  it('les recos `discarded` ne sont pas signalables', async () => {
    seed({
      sources: [SOURCE],
      recos: [reco('ubm-0001'), reco('ubm-0002', { status: 'discarded' })],
    });

    expect(await formulaire('ubm-0001')).not.toBeNull();
    expect(await formulaire('ubm-0002')).toBeNull();
  });

  it('une reco orpheline (source inconnue) est ignorée', async () => {
    seed({
      sources: [SOURCE],
      recos: [reco('ubm-0001'), reco('x-0001', { sourceId: { id: 'inexistante' } })],
    });

    expect(await formulaire('ubm-0001')).not.toBeNull();
    expect(await formulaire('x-0001', 'inexistante')).toBeNull();
  });

  it('rend le formulaire avec le contexte de la reco et en noindex', async () => {
    seed({ sources: [SOURCE], recos: [reco('ubm-0001', { title: 'Parasite' })] });
    const html = await renderPage(ReportForm, {
      params: PARAMS,
      path: '/ubm/report/ubm-0001',
    });

    expect(html).toContain(`<title>Signaler — Parasite — ${siteConfig.siteName}</title>`);
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    // Aucun épisode connu : le retour retombe sur le catalogue.
    expect(html).toContain('href="/ubm"');
    expect(visibleText(html)).toContain('retour au catalogue');
    expect(html).toContain('ubm-0001');
    expect(visibleText(html)).toContain('Signaler un problème');
    // Le thème de la source est bien transmis.
    expect(html).toContain('--accent:#ff5500');
  });

  // Audit d'interface du 2026-10-07 : le ⚠ se touche depuis les cartes d'un
  // épisode, le retour doit y ramener plutôt qu'au catalogue.
  it("le retour ramène à l'épisode de la reco quand sa page existe", async () => {
    seed({
      sources: [SOURCE],
      recos: [reco('ubm-0001')],
      episodes: [{ data: { guid: 'g1', sourceId: { id: 'ubm' } } }],
    });
    const html = await renderPage(ReportForm, {
      params: PARAMS,
      path: '/ubm/report/ubm-0001',
    });

    expect(html).toContain('href="/ubm/episode/g1"');
    expect(visibleText(html)).toContain('retour à l’épisode');
    expect(html).not.toContain('href="/ubm"');
  });

  it("un épisode homonyme d'une AUTRE source ne compte pas", async () => {
    seed({
      sources: [SOURCE],
      recos: [reco('ubm-0001')],
      episodes: [{ data: { guid: 'g1', sourceId: { id: 'autre' } } }],
    });

    expect((await formulaire('ubm-0001'))?.backHref).toBe('/ubm');
  });
});
