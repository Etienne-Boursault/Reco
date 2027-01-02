/**
 * Les pages rendues à la demande (plan PR-05 § 9.2 : PAGE-6, SEO-1 ; PR05-D20,
 * D30) : le 301 de l'index d'une source mono-source, la canonique ramenée à la
 * forme du build.
 *
 * L'instantané capturé est passé en `locals.catalogue`, comme `traiter` le fait.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { cheminCanonique } from '../../src/lib/seo/cheminCanonique';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { renderPage, renderPageResponse } from '../gallery/_render_page';

const getCollection = vi.fn(async () => []);
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));
const Index = (await import('../../src/pages/[source]/index.astro')).default;
const Films = (await import('../../src/pages/[source]/films.astro')).default;
const Page404 = (await import('../../src/pages/404.astro')).default;

function instantane() {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero: 3, empreinte: empreinte(l) }, { lignes: l }, { publieLe: '2026-11-17T12:00:00.000Z' });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
}

describe('PAGE-6 (PR05-D20) : l’index d’une source mono-source, à la demande', () => {
  it('un vrai 301 vers /, qui porte public, max-age=3600', async () => {
    const r = await renderPageResponse(Index, { params: { source: SRC }, path: `/${SRC}/`, locals: { catalogue: instantane() } });
    expect([r.status, r.headers.get('location'), r.headers.get('cache-control')]).toEqual([301, '/', 'public, max-age=3600']);
  });

  it('la valeur vient de CACHE_REDIRECTION, importée, jamais recopiée (lu dans la source, F2)', () => {
    const page = readFileSync('src/pages/[source]/index.astro', 'utf8');
    expect(page).toContain("import { CACHE_REDIRECTION } from '../../server/redirections.mjs';");
    expect(page).not.toContain('max-age');
  });
});

/**
 * PAGE-3 à l'écran (31/12/2026, départ de PARITE-1, seule à le jouer) : `donnees.test.ts` voit la règle
 * rendre `null` ; ici, chaque page de `[source]/` en fait un 404, et une page nouvelle entre d'office.
 */
const PAGES_DE_SOURCE = Object.entries(import.meta.glob<{ default: unknown }>('../../src/pages/*/**/*.astro'))
  .filter(([fichier]) => fichier.includes('/[source]/'));

it('PAGE-3 : les 16 pages de [source]/ sont bien trouvées', () => expect(PAGES_DE_SOURCE).toHaveLength(16));

it.each(PAGES_DE_SOURCE)('PAGE-3 : %s, source inconnue ou paramètre hostile : 404', async (fichier, charger) => {
  const second = fichier.match(/\[(\w+)\]\.astro$/)?.[1];
  const params = second === undefined ? { source: 'inconnue' } : { source: SRC, [second]: '%' };
  const r = await renderPageResponse((await charger()).default, { params, path: '/x/', locals: { catalogue: instantane() } });
  expect(r.status).toBe(404);
});

describe('SEO-1 (PR05-D30) : la canonique', () => {
  it('cheminCanonique : la barre finale ; / reste / ; l’encodage normalisé ; un chemin indécodable rend null', () => {
    expect(cheminCanonique('/a')).toBe('/a/');
    expect(cheminCanonique('/a/')).toBe('/a/');
    expect(cheminCanonique('/')).toBe('/');
    expect(cheminCanonique('/un/%66ilms')).toBe('/un/films/');
    expect(cheminCanonique('/un/%c3%a9t%C3%A9')).toBe('/un/%C3%A9t%C3%A9/');
    expect(cheminCanonique('/un/été')).toBe('/un/%C3%A9t%C3%A9/');
    expect(cheminCanonique('/un/%')).toBeNull();
  });

  const canonique = (html: string) => [html.match(/<link rel="canonical" href="([^"]+)"/)?.[1], html.match(/<meta property="og:url" content="([^"]+)"/)?.[1]];

  it('une page rendue sous /un/films et sous /un/films/ a la même canonique et le même og:url', async () => {
    const locals = { catalogue: instantane() };
    const sans = canonique(await renderPage(Films, { params: { source: SRC }, path: `/${SRC}/films`, locals }));
    const avec = canonique(await renderPage(Films, { params: { source: SRC }, path: `/${SRC}/films/`, locals }));
    expect(sans).toEqual([`https://reco.example/${SRC}/films/`, `https://reco.example/${SRC}/films/`]);
    expect(avec).toEqual(sans);
  });

  it('un chemin indécodable garde sa forme : la canonique ne lève pas', async () => {
    const html = await renderPage(Films, { params: { source: SRC }, path: `/${SRC}/%zz`, locals: { catalogue: instantane() } });
    expect(canonique(html)[0]).toBe(`https://reco.example/${SRC}/%zz`);
  });

  it('la page 404 porte /404/, quelle que soit l’adresse demandée', async () => {
    const html = await renderPage(Page404, { path: '/nulle/part', locals: { catalogue: instantane() } });
    expect(canonique(html)).toEqual(['https://reco.example/404/', 'https://reco.example/404/']);
  });
});
