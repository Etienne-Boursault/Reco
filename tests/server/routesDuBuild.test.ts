/**
 * Le crochet des routes du build (plan PR-05 § 9.2 : GAR-5, GAR-8, et la
 * marque de D6 ; un seul mode depuis le plan sans-données, PR 8b) :
 * `src/server/catalogue/routesDuBuild.mjs`, que monte `astro.config.mjs`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { integrationDesRoutes, MARQUE, refuserMetaMode, resteEnFichier } from '../../src/server/catalogue/routesDuBuild.mjs';

/** Les composants des routes ; le crochet l'emporte même sur un `prerender = true` écrit dans la page (le méta-site). */
const ROUTES = [
  'src/pages/index.astro', 'src/pages/404.astro', 'src/pages/robots.txt.ts', 'src/pages/search.json.ts', 'src/pages/stats.astro', 'src/pages/stats.json.ts',
  'src/pages/[source]/stats.astro', 'src/pages/.well-known/reco-registry.json.ts', 'src/pages/meta/[...all].astro', 'src/pages/meta/podcast/[slug].astro',
  'src/pages/[source]/oeuvre/[itemId].astro', 'src/pages/og/[...slug].png.ts', 'src/pages/api/report.ts', 'src/pages/api/click.ts', 'src/pages/api/captcha.ts',
  'src/pages/[source]/report/[recoId].astro', './src/routes/audience.astro', './src/routes/bord/[...onglet].astro',
];

/** Les hooks de configuration, joués avec des espions. */
function configurer(env: Record<string, string>) {
  const injectRoute = vi.fn();
  const ecrire = vi.fn();
  const lister = vi.fn(() => ['_astro/a.js', 'robots.txt']);
  const { hooks } = integrationDesRoutes(env, { ecrire, lister });
  hooks['astro:config:setup']({ injectRoute });
  const client = join(process.cwd(), 'dist', 'client');
  const serveur = join(process.cwd(), 'dist', 'server');
  hooks['astro:config:done']({ config: { build: { client: pathToFileURL(`${client}/`), server: pathToFileURL(`${serveur}/`) } } });
  return { hooks, injectRoute, ecrire, lister, client, serveur };
}

describe('GAR-5 : sans aucune variable, toute route à la demande sauf robots.txt et meta/*', () => {
  it('y compris celles à export littéral ; robots.txt et les deux pages meta restent en fichier', () => {
    const { hooks } = configurer({});
    const enFichier = ROUTES.filter((component) => {
      const route = { component, prerender: true };
      hooks['astro:route:setup']({ route });
      return route.prerender;
    });
    expect(enFichier).toEqual(['src/pages/robots.txt.ts', 'src/pages/meta/[...all].astro', 'src/pages/meta/podcast/[slug].astro']);
  });

  it('une route sans composant (injectée) passe à la demande', () => {
    const route: { component?: string; prerender?: boolean } = { prerender: true };
    configurer({}).hooks['astro:route:setup']({ route });
    expect(route.prerender).toBe(false);
  });

  it('resteEnFichier lit le composant aux séparateurs de Windows ; un voisin de meta/ ou de robots.txt n’en est pas', () => {
    expect(resteEnFichier('src\\pages\\meta\\x.astro')).toBe(true);
    for (const non of ['src/pages/metadonnees.astro', 'src/pages/robots.txt.ts.bak', 'src/pages/x/meta/y.astro']) expect(resteEnFichier(non), non).toBe(false);
  });

  it('injecte les routes de test, mémoire comprise, avec RECO_TEST_ROUTES=1 seulement', () => {
    const service = ['/audience', '/api/bord', '/bord/[...onglet]', '/sitemap-index.xml', '/sitemap-[n].xml'];
    const patterns = (env: Record<string, string>) => configurer(env).injectRoute.mock.calls.map(([r]) => r.pattern);
    expect(patterns({})).toEqual(service);
    expect(patterns({ RECO_TEST_ROUTES: '1' })).toEqual([...service, '/__tests/instantane']);
  });

  it('GAR-8 (PR06-D6) : les deux routes du sitemap, à la demande, depuis des fichiers qui existent', () => {
    const { injectRoute } = configurer({});
    const sitemap = injectRoute.mock.calls.map(([r]) => r).filter((r) => r.pattern.startsWith('/sitemap'));
    expect(sitemap).toEqual([
      { pattern: '/sitemap-index.xml', entrypoint: './src/routes/sitemap-index.xml.ts', prerender: false },
      { pattern: '/sitemap-[n].xml', entrypoint: './src/routes/sitemap-[n].xml.ts', prerender: false },
    ]);
    for (const { entrypoint } of sitemap) expect(existsSync(entrypoint), entrypoint).toBe(true);
  });

  it('/api/bord est injectée à la demande, depuis un fichier qui existe', () => {
    const { injectRoute } = configurer({});
    const route = injectRoute.mock.calls.map(([r]) => r).find((r) => r.pattern === '/api/bord');
    expect(route).toEqual({ pattern: '/api/bord', entrypoint: './src/routes/api-bord.ts', prerender: false });
    expect(existsSync(String(route?.entrypoint))).toBe(true);
  });

  it('BV-3, T12 : /bord/[...onglet] est injectée à la demande, depuis un fichier qui existe', () => {
    const { injectRoute } = configurer({});
    const route = injectRoute.mock.calls.map(([r]) => r).find((r) => r.pattern === '/bord/[...onglet]');
    expect(route).toEqual({ pattern: '/bord/[...onglet]', entrypoint: './src/routes/bord/[...onglet].astro', prerender: false });
    expect(existsSync(String(route?.entrypoint))).toBe(true);
  });

  it('D6 et GAR-1 : à la fin du build, la garde lit le dossier client, puis la marque est écrite dans le dossier serveur', () => {
    const { hooks, ecrire, lister, client, serveur } = configurer({});
    hooks['astro:build:done']();
    expect(resolve(lister.mock.calls[0][0] as string)).toBe(client);
    expect(ecrire).toHaveBeenCalledWith(join(serveur, MARQUE), '{"catalogueSsr":true}\n');
  });

  it('GAR-1 : un fichier hors liste fait échouer le build, et la marque n’est pas écrite', () => {
    const { hooks, ecrire, lister } = configurer({});
    lister.mockReturnValue(['_astro/a.js', 'index.html']);
    expect(() => hooks['astro:build:done']()).toThrow('1 fichier(s) hors de la liste fermée');
    expect(ecrire).not.toHaveBeenCalled();
  });
});

describe('PR05-D67 : META_MODE=1 lève tôt, avec la raison', () => {
  it('seule la valeur « 1 » est refusée, par l’intégration aussi', () => {
    expect(() => refuserMetaMode({ META_MODE: '1' })).toThrow('META_MODE=1 ne va pas avec ce build : le méta-site est pré-rendu');
    expect(() => integrationDesRoutes({ META_MODE: '1' })).toThrow('META_MODE=1');
    expect(() => refuserMetaMode({ META_MODE: '0' })).not.toThrow();
  });
});

describe('astro.config.mjs : un seul mode', () => {
  it('monte toujours l’adaptateur et l’intégration, et plus @astrojs/sitemap (D8)', () => {
    const config = readFileSync('astro.config.mjs', 'utf8');
    expect(config).toContain("adapter: node({ mode: 'middleware' }),");
    expect(config).toContain('integrations: [integrationDesRoutes(process.env)],');
    expect(config).not.toContain('@astrojs/sitemap');
    expect(config).not.toMatch(/RECO_SSR|RECO_CATALOGUE_SSR/);
  });
});
