/**
 * Le XML du sitemap de la V2 (plan PR-06 § 5.2, § 9.1) : SITE-4 (octet pour
 * octet celui qu'écrit le code de la V1, PR06-D29) et SITE-6 (`lastmod`, celui
 * du lecteur, le même partout), et la mémoire par publication (PR06-D53).
 *
 * L'attendu de SITE-4 n'est pas écrit à la main (la version 1 du plan aurait
 * recopié une erreur, R4) : c'est la sortie de `generateSitemap` et
 * `writeSitemap` de `@astrojs/sitemap`, le code qui écrit le sitemap de la V1,
 * lus par leur fichier (le paquet ne les exporte pas, PR06-D64). Ils passent
 * par `SitemapAndIndexStream` du paquet `sitemap` 9.0.1, et par sa fonction
 * `text()`.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { LISTES_EXEMPLE } from '../aides/listesExemple';
import { sitemapDe, texteXml, trierAdresses, xmlDuSitemap } from '../../src/lib/projections/sitemap';
import { ADRESSES_PAR_MORCEAU, FREQUENCE_SITEMAP, PRIORITE_SITEMAP } from '../../src/lib/projections/reglesSitemap';
import { generateSitemap } from '../../node_modules/@astrojs/sitemap/dist/generate-sitemap.js';
import { writeSitemap } from '../../node_modules/@astrojs/sitemap/dist/write-sitemap.js';
import { fauxLecteur, source } from '../pages/aides';

const SITE = new URL('https://exemple.fr');
const INSTANT = '2026-11-17T02:10:00.123Z';
const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

/** Les fichiers qu'écrit la V1 pour `adresses` : l'index, puis chaque morceau. */
async function sitemapDeLaV1(adresses: string[], instant: string): Promise<{ index: string; morceaux: string[] }> {
  const dossier = mkdtempSync(join(tmpdir(), 'sitemap-v1-'));
  dossiers.push(dossier);
  // Les options que `@astrojs/sitemap` passe à ses deux fonctions pour la configuration du site (`index.js`).
  const urlData = generateSitemap(adresses, SITE.href, { changefreq: FREQUENCE_SITEMAP, priority: PRIORITE_SITEMAP, lastmod: new Date(instant) });
  await writeSitemap({
    filenameBase: 'sitemap', hostname: SITE.href, destinationDir: dossier, publicBasePath: '/', sourceData: urlData,
    limit: ADRESSES_PAR_MORCEAU, lastmod: new Date(instant).toISOString(),
  });
  const n = readdirSync(dossier).filter((f) => /^sitemap-\d+\.xml$/.test(f)).length;
  const lire = (f: string) => readFileSync(join(dossier, f), 'utf8');
  return { index: lire('sitemap-index.xml'), morceaux: Array.from({ length: n }, (_, i) => lire(`sitemap-${i}.xml`)) };
}

describe('SITE-4 (PR06-D29) : le XML de la V2 égale celui de la V1, octet pour octet', () => {
  it('sur des adresses avec &, \', ", <, >, un accent, un caractère interdit, un chiffre à trier', async () => {
    const adresses = [
      'https://exemple.fr/b&c/', "https://exemple.fr/l'eau/", 'https://exemple.fr/a"b/', 'https://exemple.fr/x<y>z/', 'https://exemple.fr/été/',
      'https://exemple.fr/ctl\u0001x/', 'https://exemple.fr/e10/', 'https://exemple.fr/e2/', 'https://exemple.fr/', 'https://exemple.fr/Zeta/',
    ];
    const v1 = await sitemapDeLaV1(adresses, INSTANT);
    const v2 = xmlDuSitemap(trierAdresses(adresses), SITE, INSTANT);
    expect(v2.morceaux).toEqual(v1.morceaux);
    expect(v2.index).toBe(v1.index);
    // Ce que la comparaison prouve, lu dans le texte : `&` échappé, `'` gardé, aucun blanc entre les balises.
    expect(v2.morceaux[0]).toContain("<loc>https://exemple.fr/b&amp;c/</loc>");
    expect(v2.morceaux[0]).toContain("<loc>https://exemple.fr/l'eau/</loc>");
    expect(v2.morceaux[0]).not.toMatch(/>\s+</);
  });

  it('45 001 adresses : deux morceaux, l’index en cite deux, rien n’est tronqué', { timeout: 60_000 }, async () => {
    const adresses = Array.from({ length: ADRESSES_PAR_MORCEAU + 1 }, (_, i) => `https://exemple.fr/p/${i}/`);
    const v1 = await sitemapDeLaV1(adresses, INSTANT);
    const v2 = xmlDuSitemap(trierAdresses(adresses), SITE, INSTANT);
    expect(v2.morceaux.length).toBe(2);
    expect(v2.morceaux).toEqual(v1.morceaux);
    expect(v2.index).toBe(v1.index);
    expect(v2.index.match(/<sitemap>/g)?.length).toBe(2);
  });

  it('texteXml suit text() : &, < et > échappés, \' et " gardés, les caractères interdits retirés', () => {
    expect(texteXml('a&b<c>d\'e"f')).toBe('a&amp;b&lt;c&gt;d\'e"f');
    expect(texteXml('x\u0001\u000Bz￾\u0085\t\n')).toBe('xz\u0085\t\n');
  });
});

describe('SITE-6 : lastmod est l’instant du lecteur, le même pour toutes les adresses et pour l’index', () => {
  const dates = (xml: string) => [...new Set([...xml.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)].map((m) => m[1]))];

  it('à deux instants de publication, deux dates ; jamais l’heure de la requête', async () => {
    const lecteur = fauxLecteur({ sources: [source('un')] });
    for (const [instant, attendu] of [['2026-11-17T02:10:00.123Z', '2026-11-17T02:10:00.123Z'], ['2027-03-04T05:06:07Z', '2027-03-04T05:06:07.000Z']]) {
      lecteur.fixer(instant);
      const { index, morceaux } = await sitemapDe(lecteur, SITE);
      expect([dates(index), dates(morceaux[0])]).toEqual([[attendu], [attendu]]);
    }
  });
});

describe('PR06-D53 : le sitemap est calculé une fois par publication', () => {
  it('deux requêtes, un calcul ; une version neuve recalcule', async () => {
    const lecteur = fauxLecteur({ sources: [source('un')] });
    lecteur.fixer(INSTANT);
    const premier = await sitemapDe(lecteur, SITE);
    const lectures = lecteur.lectures.sources;
    expect(await sitemapDe(lecteur, SITE)).toBe(premier);
    expect(lecteur.lectures.sources).toBe(lectures);
    lecteur.versionner('version-suivante');
    expect(await sitemapDe(lecteur, SITE)).not.toBe(premier);
    expect(lecteur.lectures.sources).toBeGreaterThan(lectures);
  });

  it('`/listes` suit `locals.listes`, qui change sans publication (PR-LISTES L-7)', async () => {
    const lecteur = fauxLecteur({ sources: [source('un-bon-moment')] });
    lecteur.fixer(INSTANT);
    const adresses = async (locals?: Record<string, unknown>) => (await sitemapDe(lecteur, SITE, { locals })).morceaux.join('');
    const listes = { toutes: null, saisons: [], senscritique: [] };
    const LISTES = 'https://exemple.fr/un-bon-moment/listes/';

    expect(await adresses({ listes: null, catalogue: { source: 'un-bon-moment' } })).not.toContain(LISTES);
    expect(await adresses({ listes, catalogue: { source: 'un-bon-moment' } })).toContain(LISTES);
    expect(await adresses({ listes: null, catalogue: { source: 'un-bon-moment' } })).not.toContain(LISTES);
    // Les listes d'un autre site ne créent pas l'adresse, et ses fichiers ne la rattrapent pas.
    // Des noms de version à soi : la mémoire est commune aux lecteurs d'une même version.
    lecteur.versionner('listes-d-un-autre-site');
    expect(await adresses({ listes, catalogue: { source: 'autre' } })).not.toContain(LISTES);
    // Sans la clé : aucune liste, même avec des fichiers dans le dossier courant (ceux d'exemple), et ce
    // sitemap-là ne masque pas l'adresse quand les listes arrivent sur la même publication.
    lecteur.versionner('sans-la-cle');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(LISTES_EXEMPLE);
    try {
      expect(await adresses({ catalogue: { source: 'un-bon-moment' } })).not.toContain(LISTES);
      expect(await adresses({ listes, catalogue: { source: 'un-bon-moment' } })).toContain(LISTES);
    } finally {
      cwd.mockRestore();
    }
  });
});
