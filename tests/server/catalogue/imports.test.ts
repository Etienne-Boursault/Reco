/**
 * IMP-1 (plan PR-04 § 7.2, R8) : Node lance les modules `.ts` du serveur sans
 * compilation, par l'effacement des types. Depuis chaque fichier `.ts` de
 * `src/server/`, le graphe des imports n'atteint aucun module virtuel
 * `astro:*`, chaque import local chargé porte son extension (`.ts`, ou `.json` avec
 * `with { type: 'json' }`), et aucun fichier atteint n'a de syntaxe que Node ne
 * sait pas effacer (`enum`, `namespace`, propriété de paramètre) : c'est
 * `stripTypeScriptTypes` de Node qui en juge, et un `import type`, effacé, ne
 * compte pas (PR04-D65). Les deux contrôles
 * d'`avant-fusion` chargent en plus réellement chaque module sous Node
 * 22.18.0 et 24.11.1.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { specificateursChargesDe, specificateursDe, specificateursStatiquesDe } from '../../catalog/specificateurs.ts';

const RACINE = fileURLToPath(new URL('../../../', import.meta.url));
const SERVEUR = join(RACINE, 'src', 'server');
const nom = (chemin: string): string => relative(RACINE, chemin).replaceAll('\\', '/');

/** Les fichiers `.ts` de `src/server/`, sous-dossiers compris. */
const modulesDuServeur = (): string[] =>
  (readdirSync(SERVEUR, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => join(SERVEUR, f)).sort();

interface Graphe {
  locaux: Map<string, string>;
  exterieurs: Set<string>;
  fautes: string[];
}

/**
 * Le graphe des imports depuis `departs`, de proche en proche ; les fautes nomment le fichier et le spécificateur.
 * Un `.mjs` est suivi par ses imports écrits ; `statiques` laisse de côté les `import('x')` (ENV-2, PR-04b-2).
 */
function graphe(departs: readonly string[], statiques = false): Graphe {
  const locaux = new Map<string, string>();
  const exterieurs = new Set<string>();
  const fautes: string[] = [];
  const aVoir = [...departs];
  while (aVoir.length > 0) {
    const fichier = aVoir.pop() as string;
    if (locaux.has(fichier)) continue;
    const source = readFileSync(fichier, 'utf8');
    locaux.set(fichier, source);
    if (!fichier.endsWith('.ts') && !fichier.endsWith('.mjs')) continue;
    let charges: string[];
    try {
      const executee = fichier.endsWith('.ts') ? stripTypeScriptTypes(source) : source;
      charges = statiques ? specificateursStatiquesDe(executee) : specificateursDe(executee);
    } catch (e) {
      // La syntaxe refusée est le constat du test « aucune syntaxe que Node ne sait pas effacer ».
      fautes.push(`${nom(fichier)} : ${(e as NodeJS.ErrnoException).code}`);
      continue;
    }
    for (const s of charges) {
      if (!s.startsWith('.')) {
        exterieurs.add(s);
        continue;
      }
      if (s.endsWith('.json') && !new RegExp(`['"]${s.replaceAll('.', '\\.')}['"]\\s+with\\s*\\{\\s*type:\\s*'json'\\s*\\}`).test(source)) {
        fautes.push(`${nom(fichier)} : ${s} sans « with { type: 'json' } »`);
      }
      if (!/\.(ts|json|mjs)$/.test(s)) fautes.push(`${nom(fichier)} : ${s} sans extension`);
      else aVoir.push(resolve(dirname(fichier), s));
    }
  }
  return { locaux, exterieurs, fautes };
}

describe('IMP-1 : les modules .ts du serveur se chargent sous Node, sans compilation', () => {
  const g = graphe(modulesDuServeur());

  it('IMP-1 : le graphe part des modules de src/server/, dont ceux de 04b-1', () => {
    expect(modulesDuServeur().map(nom)).toEqual(expect.arrayContaining([
      'src/server/catalogue/demarrage.ts', 'src/server/catalogue/donneesSite.ts',
      'src/server/catalogue/instantane.ts', 'src/server/bdd/lecture.ts',
    ]));
    expect([...g.locaux.keys()].map(nom)).toContain('src/lib/catalog/empreinte.ts');
  });

  it('IMP-1 : chaque import local porte son extension, un JSON son attribut de type', () => {
    expect(g.fautes).toEqual([]);
  });

  it('SQL-18 (tour 2) : ni les modules du catalogue du site, ni ceux de src/lib/ qu’ils atteignent, ne tirent mysql2 ni src/server/bdd/', () => {
    const catalogue = graphe(modulesDuServeur().filter((f) => nom(f).startsWith('src/server/catalogue/')));
    expect([...catalogue.exterieurs].filter((s) => s.startsWith('mysql2'))).toEqual([]);
    // PR04-D69 (PR-04b-2) : `bdd/reglages.ts`, sans `mysql2`, est le seul module de la base qu'ils peuvent atteindre.
    expect([...catalogue.locaux.keys()].map(nom).filter((f) => f.startsWith('src/server/bdd/') || f.startsWith('src/server/publication/')))
      .toEqual(['src/server/bdd/reglages.ts']);
    expect(specificateursDe(readFileSync(join(SERVEUR, 'bdd', 'reglages.ts'), 'utf8'))).toEqual([]);
    expect([...catalogue.locaux.keys()].map(nom)).toContain('src/lib/catalog/empreinte.ts');
  });

  it('IMP-1 : aucun module virtuel astro:*, et rien d’autre au-dehors que node:*, astro/zod et mysql2', () => {
    expect([...g.exterieurs].filter((s) => !s.startsWith('node:') && s !== 'astro/zod' && !s.startsWith('mysql2'))).toEqual([]);
  });

  it('IMP-1 : aucune syntaxe que Node ne sait pas effacer (enum, namespace, propriété de paramètre)', () => {
    const fautes = [...g.locaux].filter(([f]) => f.endsWith('.ts')).flatMap(([f, source]) => {
      try {
        stripTypeScriptTypes(source);
        return [];
      } catch (e) {
        return [`${nom(f)} : ${(e as NodeJS.ErrnoException).code}`];
      }
    });
    expect(fautes).toEqual([]);
  });

  it('IMP-1 : la lecture voit un import sans extension, un JSON sans attribut, et la syntaxe que Node refuse', () => {
    expect(specificateursDe("import { a } from './a';\nimport b from './b.json';")).toEqual(['./a', './b.json']);
    // Un import de types seuls est effacé : Node ne le charge pas, son extension ne compte pas.
    expect(specificateursChargesDe("import type { A } from './a';\nimport { b } from './b.ts';\nimport type { C } from './b.ts';")).toEqual(['./b.ts']);
    // Revue 1, item 7 (F6) : un `export type` sans `from` ne cache pas l'import réel qui le suit.
    expect(specificateursChargesDe("export type { A }\nimport { b } from './b';")).toEqual(['./b']);
    expect(specificateursChargesDe("import type { A } from './a';")).toEqual([]);
    const refus = ['enum Couleur { Rouge }', 'namespace N { export const x = 1; }', 'class A { constructor(private x: number) {} }'];
    expect(refus.map((s) => { try { stripTypeScriptTypes(s); return 'accepté'; } catch (e) { return (e as NodeJS.ErrnoException).code; } }))
      .toEqual(refus.map(() => 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX'));
  });
});

describe('IMP-1 (PR07v-D26, PR-07v-1) : les modules du publieur de venus se chargent sous Node, sans compilation', () => {
  const PUBLIEUR = join(RACINE, 'src', 'publieur');
  const modules = (readdirSync(PUBLIEUR, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => join(PUBLIEUR, f)).sort();
  const g = graphe(modules);

  it('IMP-1 : le graphe part des modules de src/publieur/ ; chaque import porte son extension, sans syntaxe que Node refuse', () => {
    expect(modules.map(nom)).toEqual(expect.arrayContaining(['src/publieur/client.ts', 'src/publieur/reponses.ts']));
    expect(g.fautes).toEqual([]);
  });

  it('IMP-1 : rien au-dehors que node:* et astro/zod, et aucun module du site : ni mysql2, ni src/server/', () => {
    expect([...g.exterieurs].filter((s) => !s.startsWith('node:') && s !== 'astro/zod')).toEqual([]);
    expect([...g.locaux.keys()].map(nom).filter((f) => f.startsWith('src/server/'))).toEqual([]);
  });
});

describe('ENV-2 (plan PR-04 § 7.3 et § 8, PR04-D69) : sans service, le serveur ne charge ni mysql2 ni le code de la base', () => {
  const departs = [join(RACINE, 'server.mjs'), join(SERVEUR, 'serveur.mjs')];
  const statique = graphe(departs, true);

  it('ENV-2 (revue 1, E1) : le graphe statique de server.mjs et de serveur.mjs ne tire que des modules node: : un node_modules absent ne l’empêche pas de se charger', () => {
    expect([...statique.exterieurs].filter((s) => !s.startsWith('node:'))).toEqual([]);
    expect(statique.fautes).toEqual([]);
    expect([...statique.locaux.keys()].map(nom)).toContain('src/server/catalogue/routes.mjs');
  });

  it('ENV-2 : il n’atteint aucun module .ts : ni la configuration, ni le code de la base, ni le service', () => {
    expect([...statique.locaux.keys()].map(nom).filter((f) => f.endsWith('.ts'))).toEqual([]);
  });

  it('ENV-2 : la configuration et le service sont importés dynamiquement par server.mjs', () => {
    const source = readFileSync(join(RACINE, 'server.mjs'), 'utf8');
    for (const m of ['./src/server/catalogue/configuration.ts', './src/server/lancement.ts']) {
      expect(specificateursDe(source)).toContain(m);
      expect(specificateursStatiquesDe(source)).not.toContain(m);
    }
  });
});
