/**
 * Le `p` dans les pages et le formulaire (plan PR-06 § 5.5, § 9.2 : CACHE-11,
 * CACHE-12 ; PR06-D18, D21) : avec l'instantané et son `p` en `locals`, comme
 * `traiter` les pose, `data-publication` une fois par document, sur `<html>`
 * par `Layout`, ou sur la racine du fragment ; sans `p`, aucun. Le formulaire
 * de signalement part en `no-store`.
 */
import { describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { citationL, lignes, SRC } from '../catalog/lignesFixture.ts';
import { renderPage, renderPageResponse } from '../gallery/_render_page';

const getCollection = vi.fn(async () => []);
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

const Films = (await import('../../src/pages/[source]/films.astro')).default;
const Recos = (await import('../../src/pages/[source]/recos.astro')).default;
const Fragment = (await import('../../src/pages/[source]/recos-fragment.astro')).default;
const Page404 = (await import('../../src/pages/404.astro')).default;
const Signalement = (await import('../../src/pages/[source]/report/[recoId].astro')).default;

const P = '3-abcdef01.0123456789ab';
function instantane() {
  const l = lignes({ citations: [citationL('c1', 'a', 'e1', { status: 'validated' })] });
  const c = construireInstantane('base', { source: SRC, numero: 3, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
}
const attributs = (html: string) => html.match(/ data-publication="[^"]*"/g) ?? [];

describe('CACHE-11 (PR06-D21) : data-publication, une fois par document', () => {
  it('une page par Layout, la page 404, la page /recos (le gabarit seul), le fragment (sa racine) ; la valeur de locals.publication', async () => {
    const locals = { catalogue: instantane(), publication: P };
    const pages: [string, string][] = [
      ['films', await renderPage(Films, { params: { source: SRC }, path: `/${SRC}/films/`, locals })],
      ['404', await renderPage(Page404, { path: '/nulle/part', locals })],
      ['recos', await renderPage(Recos, { params: { source: SRC }, path: `/${SRC}/recos/`, locals })],
      ['fragment', await renderPage(Fragment, { params: { source: SRC }, path: `/${SRC}/recos-fragment/`, locals })],
    ];
    for (const [nom, html] of pages) expect(attributs(html), nom).toEqual([` data-publication="${P}"`]);
    expect(pages[0][1]).toMatch(/<html lang="fr"[^>]* data-publication="3-abcdef01\.0123456789ab"/);
    expect(pages[3][1]).toMatch(/^(<!DOCTYPE html>)?\s*<div class="toolbar wrap" data-publication="3-abcdef01\.0123456789ab">/);
  });

  it('sans locals.publication : aucun attribut, ni vide', async () => {
    const html = await renderPage(Page404, { path: '/nulle/part' });
    expect(html).toContain('<html lang="fr"');
    expect(html).not.toContain('data-publication');
  });
});

describe('CACHE-12 (PR06-D18) : le formulaire de signalement', () => {
  it('répond Cache-Control: no-store', async () => {
    const i = instantane();
    const params = { source: SRC, recoId: 'c1' };
    const reponse = await renderPageResponse(Signalement, { params, path: `/${SRC}/report/${params.recoId}/`, locals: { catalogue: i, publication: P } });
    expect([reponse.status, reponse.headers.get('cache-control')]).toEqual([200, 'no-store']);
  });
});
