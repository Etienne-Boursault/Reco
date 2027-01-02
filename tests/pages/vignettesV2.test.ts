/**
 * Les vignettes d'une page de la V2 (PR10-D9, 24/11/2026 ; plan PR-10 § 6.1,
 * tranche 9) : sous la V2 (la constante du build sur `globalThis`,
 * l'instantané en `locals.catalogue`, comme `traiter` les pose), le
 * `<img src="/vignettes/<nom>">` vient du nom que la ligne de l'épisode
 * désigne, s'il est dans l'index de la publication, jamais du disque ; aucune
 * page n'a d'image chez YouTube ou Acast.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { episodeL, lignes, SRC, vignette } from '../catalog/lignesFixture.ts';
import { renderPage } from '../gallery/_render_page';

// Les collections d'une page rendue sans instantané (vides ailleurs : les autres cas en passent un).
const collections = vi.fn(async (_nom: string): Promise<unknown[]> => []);
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => collections(nom)));

const Accueil = (await import('../../src/pages/index.astro')).default;
const Episode = (await import('../../src/pages/[source]/episode/[guid].astro')).default;

// Un nom que le dépôt n'a pas, et un épisode dont le fichier du build existe.
const ABSENT = 'aaaaaaaaaaa';
const PRESENT = 'bbbbbbbbbbb';
// Le « build » : un dossier courant à soi, qui n'a que le fichier du nom calculé de e2.
let build: string;
const fichierDuBuild = (id: string) => join(build, 'public', 'vignettes', `yt-${id}-hq.jpg`);
beforeAll(() => {
  build = mkdtempSync(join(tmpdir(), 'reco-vignettes-v2-'));
  mkdirSync(join(build, 'public', 'vignettes'), { recursive: true });
  writeFileSync(fichierDuBuild(PRESENT), 'x');
  writeFileSync(fichierDuBuild(PRESENT).replace('-hq.jpg', '-mq.jpg'), 'x'); // la taille du catalogue
});
beforeEach(() => void vi.spyOn(process, 'cwd').mockReturnValue(build));
afterAll(() => rmSync(build, { recursive: true, force: true }));
const ACAST = 'https://open-images.acast.com/shows/x/y.png';
const yt = (id: string) => `https://www.youtube.com/watch?v=${id}`;

function instantane() {
  const l = lignes({
    episodes: [
      // e1 : désignée, sans fichier dans le build.
      episodeL('e1', { youtubeUrl: yt(ABSENT), imageUrl: ACAST, vignettes: { mq: vignette(`yt-${ABSENT}-mq.jpg`, '1'), hq: vignette(`yt-${ABSENT}-hq.jpg`, '2') } }),
      // e2 : rien de désigné, alors que le build a le fichier de son nom calculé.
      episodeL('e2', { youtubeUrl: yt(PRESENT), imageUrl: ACAST }),
      // e3 et e4 : un même nom sous deux SHA-256, hors de l'index (PR10-D7).
      episodeL('e3', { imageUrl: ACAST, vignettes: { hq: vignette('ep-000000000003.jpg', '3') } }),
      episodeL('e4', { imageUrl: ACAST, vignettes: { hq: vignette('ep-000000000003.jpg', '4') } }),
    ],
  });
  const c = construireInstantane('base', { source: SRC, numero: 3, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
}
afterEach(() => {
  vi.restoreAllMocks();
});
// Les images, hors des icônes des plateformes d'écoute (`/icons/`).
const images = (html: string) => [...html.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)].map((m) => m[1]).filter((s) => !s.startsWith('/icons/'));
const pageEpisode = (guid: string, catalogue = instantane()) =>
  renderPage(Episode, { params: { source: SRC, guid }, path: `/${SRC}/episode/${guid}/`, locals: { catalogue } });

describe('PR10-D9 : une page de la V2 rend la vignette d’après l’index de la publication', () => {
  it('la fixture : e1 sans fichier dans le build, e2 avec ; e3 hors de l’index', () => {
    expect([existsSync(fichierDuBuild(ABSENT)), existsSync(fichierDuBuild(PRESENT))]).toEqual([false, true]);
    const i = instantane();
    expect([i.index.vignettes.has(`yt-${ABSENT}-hq.jpg`), i.index.vignettes.has('ep-000000000003.jpg')]).toEqual([true, false]);
  });

  it('page de l’épisode : la vignette hq désignée, même sans fichier ; sans désignation, aucune image, même avec un fichier', async () => {
    expect(images(await pageEpisode('e1'))).toEqual([`/vignettes/yt-${ABSENT}-hq.jpg`]);
    expect(images(await pageEpisode('e2'))).toEqual([]);
  });

  it('page de l’épisode : un nom désigné sous deux SHA-256 (hors de l’index) ne rend aucune image', async () => {
    expect(images(await pageEpisode('e3'))).toEqual([]);
  });

  it('accueil (le catalogue) : la vignette mq désignée de e1, seule', async () => {
    const html = await renderPage(Accueil, { path: '/', locals: { catalogue: instantane() } });
    expect(images(html)).toEqual([`/vignettes/yt-${ABSENT}-mq.jpg`]);
  });

  it('sans `locals.catalogue`, aucune image, même avec un fichier du nom calculé : une page ne lit pas le disque', async () => {
    const lues: Record<string, unknown[]> = {
      sources: [{ id: SRC, data: { id: SRC, title: 'Source', hosts: [], theme: { colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f50' } } } }],
      episodes: [{ data: { guid: 'e2', sourceId: { id: SRC }, title: 'Deux', number: 2, date: new Date('2026-03-14T00:00:00Z'), youtubeUrl: yt(PRESENT) } }],
    };
    collections.mockImplementation(async (nom) => lues[nom] ?? []);
    const pages = [
      await renderPage(Accueil, { path: '/' }),
      await renderPage(Episode, { params: { source: SRC, guid: 'e2' }, path: `/${SRC}/episode/e2/` }),
    ];
    for (const html of pages) {
      expect(html).toContain('Deux');
      expect(images(html)).toEqual([]);
    }
  });

  it('aucune page rendue n’a de src d’image vers YouTube ou Acast', async () => {
    const i = instantane();
    const pages = [await renderPage(Accueil, { path: '/', locals: { catalogue: i } })];
    for (const g of ['e1', 'e2', 'e3', 'e4']) pages.push(await pageEpisode(g, i));
    for (const html of pages) expect(html).not.toMatch(/\bsrc="[^"]*(youtube|ytimg|acast)/i);
  });
});
