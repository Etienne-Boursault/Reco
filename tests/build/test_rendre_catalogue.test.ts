/**
 * L'aspiration d'un site en un rendu (PR sans données, tranche 4, 31/12/2026) : les
 * contrôles d'après construction lisent ces fichiers, un rendu incomplet ou faux les
 * tromperait. Un faux serveur local répond ; le vrai rendu est joué par `avant-fusion.sh`.
 */
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aspirer, MARQUE_RENDU, verifierBuild } from '../../scripts/rendu-aspiration.ts';
import { distRoot } from '../helpers/distRoot';

type Reponse = [number, string, Record<string, string>?];

const carte = (chemin: string) => `<meta property="og:image" content="https://site.test${chemin}">`;
const plan = (...chemins: string[]) => `<urlset>${chemins.map((c) => `<url><loc>https://site.test${c}</loc></url>`).join('')}</urlset>`;

function siteSain(): Record<string, Reponse> {
  return {
    '/sitemap-index.xml': [200, '<sitemapindex><sitemap><loc>https://site.test/sitemap-0.xml</loc></sitemap></sitemapindex>'],
    '/sitemap-0.xml': [200, plan('/', '/s/invite/b%C3%A9a/')],
    '/': [200, `${carte('/og/s.png?v=1&amp;x=2')}<img src="/vignettes/ep-1.webp">`],
    '/vignettes/ep-1.webp': [200, 'IMAGE'],
    '/s/invite/b%C3%A9a/': [200, '<meta property="og:image" content="https://ailleurs.test/image.png">'],
    '/og/s.png?v=1&x=2': [200, 'PNG'],
    '/robots.txt': [200, 'robots'],
    '/search.json': [200, '{}'],
    '/recherche/': [200, 'recherche'],
    '/404': [404, 'introuvable'],
    '/s/recos-fragment/': [200, 'fragment'],
    '/s/galeries/': [200, '<a href="/s/report/s-1">signaler</a>'],
    '/s/report/s-1': [200, 'signalement'],
  };
}

let serveur: Server;
let adresse: string;
let reponses: Record<string, Reponse>;
let dossier: string;
let sortie: string;

beforeAll(async () => {
  serveur = createServer((req, res) => {
    const [code, corps, entetes] = reponses[req.url as string] ?? [404, 'rien'];
    res.writeHead(code, entetes);
    res.end(corps);
  });
  await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', ok));
  adresse = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
});
afterAll(() => { serveur.close(); serveur.closeAllConnections(); });
beforeEach(() => {
  reponses = siteSain();
  dossier = mkdtempSync(join(tmpdir(), 'rendu-test-'));
  sortie = join(dossier, 'rendu');
});
afterEach(() => rmSync(dossier, { recursive: true, force: true }));

const rendre = (o: { statiques?: string; signal?: AbortSignal } = {}) => aspirer({ adresse, sortie, source: 's', ...o });
const lu = (chemin: string) => readFileSync(join(sortie, chemin), 'utf8');

describe('aspirer un site en un rendu', () => {
  it('écrit les pages du plan, les adresses hors plan, les cartes et les fichiers du build', async () => {
    const statiques = join(dossier, 'client');
    mkdirSync(join(statiques, '_astro'), { recursive: true });
    writeFileSync(join(statiques, '_astro', 'a.css'), 'css');

    expect(await rendre({ statiques })).toEqual({ pages: 2, cartes: 1 });

    expect(lu('s/invite/béa/index.html')).toContain('ailleurs.test');
    expect(lu('og/s.png')).toBe('PNG');
    // Une vignette vient de la publication, pas des fichiers du build.
    expect(lu('vignettes/ep-1.webp')).toBe('IMAGE');
    expect([lu('404.html'), lu('s/recos-fragment/index.html'), lu('s/galeries/index.html'), lu('recherche/index.html')])
      .toEqual(['introuvable', 'fragment', '<a href="/s/report/s-1">signaler</a>', 'recherche']);
    expect([lu('search.json'), lu('robots.txt'), lu('_astro/a.css')]).toEqual(['{}', 'robots', 'css']);
    expect(lu('sitemap-0.xml')).toContain('<urlset>');
    expect(lu('sitemap-index.xml')).toContain('sitemap-0.xml');
    // La page de signalement qu'une page désigne : sans elle, le lien serait cassé.
    expect(lu('s/report/s-1/index.html')).toBe('signalement');
    expect(existsSync(join(sortie, MARQUE_RENDU))).toBe(true);
    expect(readdirSync(dossier).sort()).toEqual(['client', 'rendu']);
  });

  // PR06-D6 : avec une seule source, le plan du site porte son index, qui renvoie à l'accueil.
  it('écrit, pour l’index d’une source unique, la page de redirection d’un build statique', async () => {
    reponses['/sitemap-0.xml'] = [200, plan('/', '/s/')];
    reponses['/s/'] = [301, '', { Location: '/' }];

    expect(await rendre()).toEqual({ pages: 2, cartes: 1 });

    expect(lu('s/index.html')).toContain('<meta http-equiv="refresh" content="0;url=/">');
    expect(lu('s/index.html')).toContain('<link rel="canonical" href="https://site.test/">');
  });

  const echecs: [string, () => void, RegExp][] = [
    ['un index de source qui renvoie ailleurs qu’à l’accueil', () => { reponses['/sitemap-0.xml'] = [200, plan('/s/')]; reponses['/s/'] = [301, '', { Location: '/ailleurs/' }]; }, /\/s\/ a répondu 301/],
    ['une autre page du plan qui renvoie à l’accueil', () => { reponses['/s/invite/b%C3%A9a/'] = [301, '', { Location: '/' }]; }, /\/s\/invite\/b%C3%A9a\/ a répondu 301/],
    ['une page en 500', () => { reponses['/s/invite/b%C3%A9a/'] = [500, 'panne']; }, /\/s\/invite\/b%C3%A9a\/ a répondu 500/],
    ['une page absente', () => { delete reponses['/']; }, /\/ a répondu 404/],
    ['un plan vide', () => { reponses['/sitemap-0.xml'] = [200, plan()]; }, /plan du site vide/],
    ['une redirection inattendue', () => { reponses['/recherche/'] = [301, '', { Location: '/' }]; }, /\/recherche\/ a répondu 301/],
    ['une carte absente', () => { delete reponses['/og/s.png?v=1&x=2']; }, /\/og\/s\.png\?v=1&x=2 a répondu 404/],
    ['une 404 qui répond 200', () => { reponses['/404'] = [200, 'page']; }, /\/404 a répondu 200 \(attendu 404\)/],
    ['deux adresses pour une seule page', () => { reponses['/sitemap-0.xml'] = [200, plan('/', '/s/recos', '/s/recos/')]; reponses['/s/recos'] = reponses['/s/recos/'] = [200, 'x']; }, /2 pages écrites pour 3 adresses/],
    ['une adresse qui sort du rendu', () => { reponses['/sitemap-0.xml'] = [200, plan('/%2e%2e%2fdehors/')]; reponses['/%2e%2e%2fdehors/'] = [200, 'x']; }, /hors du rendu/],
  ];
  it.each(echecs)('échoue sur %s et ne laisse rien', async (_nom, casser, message) => {
    casser();
    await expect(rendre()).rejects.toThrow(message);
    expect(readdirSync(dossier)).toEqual([]);
  });

  it('refuse une sortie qui n’est pas un rendu, et la laisse intacte', async () => {
    mkdirSync(sortie);
    writeFileSync(join(sortie, 'a-moi.txt'), 'précieux');
    await expect(rendre()).rejects.toThrow(/n’est pas un rendu/);
    expect(readdirSync(sortie)).toEqual(['a-moi.txt']);
    expect(lu('a-moi.txt')).toBe('précieux');
    expect(readdirSync(dossier)).toEqual(['rendu']);
  });

  it('remplace un rendu précédent, et n’en laisse rien quand le nouveau échoue', async () => {
    await rendre();
    writeFileSync(join(sortie, 'perime.html'), 'vieux');
    await rendre();
    expect(existsSync(join(sortie, 'perime.html'))).toBe(false);

    reponses['/'] = [500, 'panne'];
    await expect(rendre()).rejects.toThrow(/500/);
    expect(existsSync(sortie)).toBe(false);
  });

  it('s’arrête sur un signal reçu, sans rien laisser', async () => {
    await expect(rendre({ signal: AbortSignal.abort() })).rejects.toThrow(/abort/i);
    expect(readdirSync(dossier)).toEqual([]);
  });
});

describe('le build que le rendu sert', () => {
  const build = (marque?: string, nom = 'dist') => {
    const dist = join(dossier, nom);
    mkdirSync(join(dist, 'client'), { recursive: true });
    mkdirSync(join(dist, 'server'), { recursive: true });
    writeFileSync(join(dist, 'server', 'entry.mjs'), '');
    if (marque !== undefined) writeFileSync(join(dist, 'server', 'reco-catalogue-ssr.json'), marque);
    return dist;
  };

  it('accepte un build de la V2', () => {
    expect(() => verifierBuild(build('{"catalogueSsr":true}'))).not.toThrow();
  });

  it.each([
    ['absent', () => join(dossier, 'dist')],
    ['sans marque', () => build()],
    ['à la marque illisible', () => build('{')],
  ])('refuse un build %s, avec la commande à lancer', (_nom, dist) => {
    expect(() => verifierBuild(dist())).toThrow(/Lancer `npm run build`, ou `npm run rendu`/);
  });

  it('refuse un dossier qui ne s’appelle pas `dist` : `server.mjs` ne servirait pas celui-là', () => {
    expect(() => verifierBuild(build('{"catalogueSsr":true}', 'autre'))).toThrow(/qu'un dossier nommé dist/);
  });
});

describe('le rendu que lisent les contrôles d’après construction', () => {
  it('absent, lève avec la commande à lancer : ils échouent au lieu de se sauter', () => {
    expect(() => distRoot(dossier)).toThrow(/npm run rendu/);
  });

  it('présent, c’est le dossier rendu/', () => {
    mkdirSync(join(dossier, 'rendu'));
    writeFileSync(join(dossier, 'rendu', 'index.html'), '<html></html>');
    expect(distRoot(dossier)).toBe(join(dossier, 'rendu'));
  });
});
