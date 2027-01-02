/**
 * PAGE-5 et PAGE-8 (plan PR-05 § 9.1), lus dans les sources : les pages
 * paramétrées ne passent ni ne lisent de props (PR05-D15), aucune n'a plus de
 * `getStaticPaths` (un seul mode, à la demande), et toutes trouvent leur source
 * par la même règle (`trouverSource`, par une fonction de `src/lib/pages/`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));

/** Les 17 routes reprises par PR-05a : les 16 pages de `[source]/` et l'endpoint des cartes. */
export const PAGES_REPRISES = [
  '[source]/[galerie].astro', '[source]/chaines.astro', '[source]/episode/[guid].astro', '[source]/films.astro',
  '[source]/galeries.astro', '[source]/index.astro', '[source]/invite/[name].astro', '[source]/listes.astro',
  '[source]/livres.astro', '[source]/musique.astro', '[source]/oeuvre/[itemId].astro', '[source]/recos-fragment.astro',
  '[source]/recos.astro', '[source]/report/[recoId].astro', '[source]/series.astro', '[source]/stats.astro',
  'og/[...slug].png.ts',
];

const lire = (relatif: string): string => readFileSync(join(RACINE, 'src/pages', relatif), 'utf-8');

/** Les fichiers de route qui ont un `getStaticPaths`, relevés sur le disque. */
function routesAGetStaticPaths(dossier = join(RACINE, 'src/pages'), base = ''): string[] {
  return readdirSync(dossier, { withFileTypes: true }).flatMap((e) => {
    const relatif = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return routesAGetStaticPaths(join(dossier, e.name), relatif);
    return /\.(astro|ts)$/.test(e.name) && readFileSync(join(dossier, e.name), 'utf-8').includes('getStaticPaths') ? [relatif] : [];
  });
}

describe('PAGE-8 : aucune prop passée ni lue', () => {
  it('aucune route n’a de getStaticPaths, hors du méta-site', () => {
    expect(routesAGetStaticPaths().filter((f) => !f.startsWith('meta/'))).toEqual([]);
  });

  it.each(PAGES_REPRISES)('%s : ni `props` rendue, ni `Astro.props` lue', (fichier) => {
    const texte = lire(fichier);
    expect(texte).not.toMatch(/\bprops\s*:/);
    expect(texte).not.toContain('Astro.props');
    expect(texte).not.toMatch(/\(\s*\{\s*props\s*\}\s*\)/);
  });
});

describe('PAGE-5 : une seule règle pour trouver la source', () => {
  const pagesDeSource = PAGES_REPRISES.filter((f) => f.startsWith('[source]/'));

  it.each(pagesDeSource)('%s passe par une fonction de src/lib/pages/, sans son propre find', (fichier) => {
    const texte = lire(fichier);
    expect(texte).toMatch(/from '(\.\.\/)+lib\/pages\//);
    expect(texte).not.toMatch(/\.find\(\(\w+\) => \w+\.id ===/);
  });

  it('dans src/lib/pages/, seul trouverSource compare un identifiant de source', () => {
    const dossier = join(RACINE, 'src/lib/pages');
    const fautifs = readdirSync(dossier).filter((f) => f !== 'parametres.ts' && /\.find\(\(\w+\) => \w+\.id ===/.test(readFileSync(join(dossier, f), 'utf-8')));
    expect(fautifs).toEqual([]);
    expect(readFileSync(join(dossier, 'parametres.ts'), 'utf-8')).toContain('export function trouverSource(');
  });
});
