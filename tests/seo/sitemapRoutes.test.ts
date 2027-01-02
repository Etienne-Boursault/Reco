/**
 * Les deux routes du sitemap de la V2 (`src/routes/sitemap-index.xml.ts`,
 * `src/routes/sitemap-[n].xml.ts`, plan PR-06 § 5.2) : SITE-4 bis (`n` ne
 * désigne qu'un morceau qui existe, sinon la page 404, PR06-D37), le lecteur de
 * la requête, et le `Content-Type` du serveur de fichiers de la V1.
 *
 * `lecteur` est remplacé par un faux, pour voir qu'il reçoit le contexte de la
 * requête : c'est lui qui rend, dans la V2, le lecteur de l'instantané capturé.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { politiqueCache, TYPES } from '../../src/server/fichiers.mjs';
import { fauxLecteur, source, type FauxLecteur } from '../pages/aides';

let courant: FauxLecteur;
const lecteur = vi.fn(() => courant);
vi.mock('../../src/lib/catalog/reader', () => ({ lecteur: (contexte: unknown) => lecteur(contexte) }));

const index = await import('../../src/routes/sitemap-index.xml');
const morceau = await import('../../src/routes/sitemap-[n].xml');

const SITE = new URL('https://exemple.fr');
const reecrire = vi.fn(async (adresse: string) => new Response(`page 404 (${adresse})`, { status: 404 }));
const contexte = (n?: string) => ({ params: { n }, site: SITE, locals: { catalogue: 'instantané de la requête' }, rewrite: reecrire }) as never;

beforeEach(() => {
  courant = fauxLecteur({ sources: [source('un')] });
  courant.fixer('2026-11-17T02:10:00.123Z');
  lecteur.mockClear();
  reecrire.mockClear();
});

describe('les routes du sitemap', () => {
  it('l’index et le morceau 0 : 200, le type et le cache que la V1 donne à un .xml, le lecteur de la requête', async () => {
    for (const r of [await index.GET(contexte()), await morceau.GET(contexte('0'))]) {
      expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control')]).toEqual([200, TYPES.get('.xml'), politiqueCache('sitemap-0.xml')]);
    }
    expect(TYPES.get('.xml')).toBe('application/xml; charset=utf-8');
    expect(lecteur.mock.calls.map(([c]) => (c as { locals: { catalogue: string } }).locals.catalogue)).toEqual(['instantané de la requête', 'instantané de la requête']);
    const texteIndex = await (await index.GET(contexte())).text();
    expect(texteIndex).toContain('<sitemap><loc>https://exemple.fr/sitemap-0.xml</loc><lastmod>2026-11-17T02:10:00.123Z</lastmod></sitemap>');
    expect(await (await morceau.GET(contexte('0'))).text()).toContain('<url><loc>https://exemple.fr/un/films/</loc>');
  });

  it('les deux routes donnent `locals.listes` au calcul du sitemap (PR-LISTES L-7)', async () => {
    // L'adresse ne peut venir que de `locals`.
    const locals = { listes: { toutes: null, saisons: [], senscritique: [] }, catalogue: { source: 'un' } };
    const avecListes = (n?: string) => ({ ...(contexte(n) as object), locals }) as never;
    const adresses = async () => (await morceau.GET(avecListes('0'))).text();
    expect(await adresses()).toContain('https://exemple.fr/un/listes/');
    courant.versionner('suivante');
    await index.GET(avecListes()); // ici c'est l'index qui calcule, et le morceau qui relit
    expect(await adresses()).toContain('https://exemple.fr/un/listes/');
  });

  it('sans le site de la configuration, la route lève avec la raison : aucune adresse inventée (F4)', async () => {
    await expect(index.GET({ ...(contexte() as object), site: undefined } as never)).rejects.toThrow('le sitemap exige `site`');
  });
});

describe('SITE-4 bis (PR06-D37) : /sitemap-<n>.xml ne nomme qu’un morceau qui existe', () => {
  const cas = ['1', '01', '00', 'abc', '-1', '1e0', ' 0', '0 ', '+0', '0x0', ''].map((n) => [`« ${n} »`, n]);
  it.each([...cas, ['10 000 chiffres', '9'.repeat(10_000)]])('%s : la page 404, jamais un 500', async (_, n) => {
    const r = await morceau.GET(contexte(n));
    expect([r.status, await r.text()]).toEqual([404, 'page 404 (/404)']);
    expect(reecrire).toHaveBeenCalledWith('/404');
  });

  it('un paramètre absent : la page 404', async () => {
    expect((await morceau.GET(contexte(undefined))).status).toBe(404);
  });
});
