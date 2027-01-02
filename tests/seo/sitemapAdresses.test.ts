/**
 * Les adresses du sitemap de la V2 (plan PR-06 § 5.2, § 9.1) : SITE-1 (la liste
 * sur une fixture à deux sources, dans l'ordre de `@astrojs/sitemap`), SITE-2
 * (chaque route de `src/pages` est dans la table ou exclue, avec sa raison),
 * SITE-3 (chaque page paramétrée lit les données qui répondent à la fonction
 * que la table lui donne, lu dans les sources) et SITE-5 (le filtre, PR06-D8).
 *
 * Les attendus sont écrits en dur, d'après les règles d'existence des pages
 * (`tests/pages/donnees.test.ts`) : jamais recalculés par le code testé (F6).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { adressesDuSitemap, cheminDeRoute, EXCLUES, ROUTES_DU_SITEMAP } from '../../src/lib/projections/sitemap';
import { filtreSitemap } from '../../src/lib/projections/reglesSitemap';
import { fauxLecteur, source } from '../pages/aides';
import { deuxSources, episode } from '../pages/fixturePages';
// Le générateur de chemins d'Astro 7, que le paquet n'exporte pas : lu par son fichier (PR06-D63).
import { getRouteGenerator } from '../../node_modules/astro/dist/core/routing/generator.js';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const SITE = new URL('https://exemple.fr');

/** La fixture des pages, plus un épisode `e10`, pour que l'ordre numérique se voie (`e2` avant `e10`). */
function fixture() {
  const c = deuxSources();
  return fauxLecteur({ ...c, episodes: [...(c.episodes ?? []), episode('e10', 'un', { season: 3, number: 1 })] });
}

describe('SITE-1 : les adresses du sitemap, sur une fixture à deux sources', () => {
  it('exactement les adresses attendues, sans /404/ ni les exclues, dans l’ordre numérique de @astrojs/sitemap', async () => {
    const s = (chemin: string) => `https://exemple.fr${chemin}`;
    expect(await adressesDuSitemap(fixture(), SITE)).toEqual([
      '/', '/a-propos/', '/contact/',
      '/deux/', '/deux/chaines/', '/deux/episode/d1/', '/deux/episode/d2/', '/deux/episode/d3/', '/deux/episode/d4/', '/deux/films/',
      '/deux/invite/carla/', '/deux/livres/', '/deux/musique/', '/deux/oeuvre/a/', '/deux/oeuvre/k/', '/deux/recos/', '/deux/series/', '/deux/stats/',
      '/manifeste/', '/mentions-legales/', '/stats/',
      '/un/', '/un/chaines/', '/un/episode/e1/', '/un/episode/e2/', '/un/episode/e3/', '/un/episode/e10/', '/un/films/', '/un/invite/navo/',
      '/un/jeux/', '/un/livres/', '/un/musique/', '/un/oeuvre/a/', '/un/oeuvre/j/', '/un/recos/', '/un/series/', '/un/stats/',
    ].map(s));
  });

  it('une adresse que deux routes donnent (/stats/ et l’index d’une source « stats ») n’est comptée qu’une fois ; le site garde sa seule origine', async () => {
    const adresses = await adressesDuSitemap(fauxLecteur({ sources: [source('stats')] }), new URL('https://exemple.fr/sous/dossier'));
    expect(adresses).toEqual([
      '/', '/a-propos/', '/contact/', '/manifeste/', '/mentions-legales/', '/stats/', '/stats/chaines/', '/stats/films/', '/stats/livres/', '/stats/musique/',
      '/stats/recos/', '/stats/series/', '/stats/stats/',
    ].map((c) => `https://exemple.fr${c}`));
  });

  it('le chemin d’une route : l’index retiré, la barre finale ; un paramètre absent lève', () => {
    expect(cheminDeRoute('index.astro', {})).toBe('');
    expect(cheminDeRoute('a-propos.astro', {})).toBe('a-propos/');
    expect(cheminDeRoute('[source]/index.astro', { source: 'un' })).toBe('un/');
    expect(cheminDeRoute('[source]/oeuvre/[itemId].astro', { source: 'un', itemId: 'ét#e?' })).toBe('un/oeuvre/ét%23e%3F/');
    expect(() => cheminDeRoute('[source]/oeuvre/[itemId].astro', { source: 'un' })).toThrow('paramètre manquant : itemId');
  });

  it('PR06-D63 : le paramètre devient le chemin que donne le générateur d’Astro, la barre du build en dossiers ajoutée', () => {
    const partie = (content: string, dynamic = false) => [{ content, dynamic, spread: false }];
    const generer = getRouteGenerator([partie('un'), partie('oeuvre'), partie('itemId', true)], 'ignore');
    for (const valeur of ['été', '#a', 'b?c', 'd&e', "l'eau", '50%', 'a b', 'Ä', 'x/y']) {
      expect(cheminDeRoute('[source]/oeuvre/[itemId].astro', { source: 'un', itemId: valeur }), valeur).toBe(`${generer({ itemId: valeur }).slice(1)}/`);
    }
  });
});

/** Les fichiers de route de `src/pages`, relatifs, avec `/`. */
function fichiersDePages(dossier = join(RACINE, 'src/pages'), base = ''): string[] {
  return readdirSync(dossier, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
    ? fichiersDePages(join(dossier, e.name), `${base}${e.name}/`)
    : [`${base}${e.name}`]));
}

describe('SITE-2 (F3) : chaque route de src/pages est dans la table ou exclue', () => {
  it('ni oubliée, ni des deux côtés, ni inventée ; chaque exclusion dit sa raison', () => {
    const table = Object.keys(ROUTES_DU_SITEMAP);
    const exclues = Object.keys(EXCLUES);
    expect([...table, ...exclues].sort()).toEqual(fichiersDePages().sort());
    expect(table.filter((f) => exclues.includes(f))).toEqual([]);
    for (const [fichier, raison] of Object.entries(EXCLUES)) expect(raison.length, fichier).toBeGreaterThan(10);
  });
});

describe('SITE-3 : la table cite la règle d’existence de chaque page', () => {
  /** La fonction que la page appelle, pour les adresses que la table lui donne. */
  const DONNEES: Record<string, string> = {
    parametresDeSource: 'donneesDeSource',
    parametresDeListes: 'donneesDeListes',
    parametresDeGalerie: 'donneesDeGalerie',
    parametresDEpisode: 'donneesDEpisode',
    parametresDInvite: 'donneesDInvite',
    parametresDeFiche: 'donneesDeFiche',
  };

  it.each(Object.entries(ROUTES_DU_SITEMAP))('%s', (fichier, parametres) => {
    if (parametres === null) {
      expect(fichier, 'une route fixe n’a pas de paramètre').not.toContain('[');
      return;
    }
    const attendue = fichier === '[source]/index.astro' ? 'donneesDeLIndexDeSource' : DONNEES[parametres.name];
    expect(readFileSync(join(RACINE, 'src/pages', fichier), 'utf-8')).toContain(`await ${attendue}(`);
  });
});

describe('SITE-5 (PR06-D8) : le filtre, une seule copie', () => {
  it('écarte les pages internes, les fragments, la recherche, l’audience et les JSON ; garde le reste', () => {
    const non = [
      'https://x.fr/un/verifier', 'https://x.fr/un/verifier/', 'https://x.fr/un/reports', 'https://x.fr/un/reports/', 'https://x.fr/un/galeries',
      'https://x.fr/un/galeries/', 'https://x.fr/un/report/r1/', 'https://x.fr/un/recos-fragment', 'https://x.fr/un/recos-fragment/', 'https://x.fr/recherche',
      'https://x.fr/recherche/', 'https://x.fr/audience', 'https://x.fr/audience/', 'https://x.fr/search.json', 'https://x.fr/.well-known/reco-registry.json',
      'https://x.fr/stats.json', 'https://x.fr/meta/', 'https://x.fr/meta', 'https://x.fr/meta/podcast/a/',
    ];
    for (const page of non) expect(filtreSitemap(page, {}), page).toBe(false);
    for (const page of ['https://x.fr/', 'https://x.fr/un/recos/', 'https://x.fr/un/galerie-x/', 'https://x.fr/stats/', 'https://x.fr/un/verifiers/']) {
      expect(filtreSitemap(page, {}), page).toBe(true);
    }
  });

  it('/meta/ n’entre qu’avec META_MODE=1 ; l’environnement est lu à l’appel', () => {
    expect(filtreSitemap('https://x.fr/meta/podcast/a/', { META_MODE: '1' })).toBe(true);
    expect(filtreSitemap('https://x.fr/meta', { META_MODE: '1' })).toBe(true);
    expect(filtreSitemap('https://x.fr/meta/', { META_MODE: '0' })).toBe(false);
  });
});
