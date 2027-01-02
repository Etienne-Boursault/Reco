/**
 * Le port de lecture du catalogue (`src/lib/catalog/reader.ts`) est la seule porte
 * d'entrée vers les données : plus aucun fichier de `src/` n'importe quoi que ce soit
 * d'`astro:content`, types compris. Une lecture des collections au build contournerait
 * la publication servie (ADR 0058) sans que rien ne le signale, et un build doit donner
 * le même résultat avec ou sans `src/content` (PR sans données, tranche 8, 31/12/2026).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Fichiers de `src/` qui pourraient lire une collection, hors des données (`src/content/`). */
function fichiersSource(racine: string): string[] {
  const donnees = join(racine, 'content');
  const trouves: string[] = [];
  const parcourir = (dossier: string) => {
    for (const entree of readdirSync(dossier)) {
      const chemin = join(dossier, entree);
      if (statSync(chemin).isDirectory()) {
        if (chemin !== donnees) parcourir(chemin);
      } else if (/\.(astro|ts|mts|mjs|js)$/.test(entree)) {
        trouves.push(chemin);
      }
    }
  };
  parcourir(racine);
  return trouves;
}

/**
 * Les instructions d'un source qui visent `astro:content`, types compris : les types
 * des fiches viennent de `lib/catalog/schemas.ts` (PR-SANS-DONNEES, tranche 7).
 */
function lecturesDirectes(source: string): string[] {
  return [...source.matchAll(/\b(?:import|export)\b[^;]*?['"]astro:content['"]/g)].map((m) => m[0]);
}

describe('une seule porte d’entrée vers les données', () => {
  const SRC = resolve(process.cwd(), 'src');

  it('aucun fichier de src/ n’importe astro:content', () => {
    const fautifs = fichiersSource(SRC)
      .map((f) => relative(SRC, f).split('\\').join('/'))
      .filter((f) => lecturesDirectes(readFileSync(join(SRC, f), 'utf8')).length > 0);
    expect(fautifs).toEqual([]);
  });

  it('reconnaît toutes les façons de viser `astro:content`, types compris', () => {
    for (const interdit of [
      "import { getCollection } from 'astro:content';",
      "import { getCollection, type CollectionEntry } from 'astro:content';",
      "import { getLiveEntry } from 'astro:content';",
      "import * as contenu from 'astro:content';",
      "const { getCollection } = await import('astro:content');",
      "export { getCollection } from 'astro:content';",
      'import {\n  getEntry,\n} from "astro:content";',
      "import type { CollectionEntry } from 'astro:content';",
      "import { type CollectionEntry, type CollectionKey } from 'astro:content';",
      "type Source = import('astro:content').CollectionEntry<'sources'>;",
    ]) {
      expect(lecturesDirectes(interdit), interdit).toHaveLength(1);
    }
    expect(lecturesDirectes('// un commentaire qui cite `astro:content`')).toEqual([]);
  });

  it('ne saute que src/content, les données', () => {
    const fichiers = fichiersSource(SRC).map((f) => relative(SRC, f).split('\\').join('/'));
    expect(fichiers.some((f) => f.startsWith('content/'))).toBe(false);
    expect(fichiers).toContain('lib/catalog/reader.ts');
  });
});
