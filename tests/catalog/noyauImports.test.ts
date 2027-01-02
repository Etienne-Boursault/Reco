/**
 * PR03-D34 (M16) : le noyau du constructeur (`canonique`, `empreinte`,
 * `evenements`, `plafonds`, `vecteurs`), que le site importera à l'exécution,
 * ne charge ni `invariants.ts`, ni `liens.ts` (et son `regles-liens.json`), ni
 * aucun JSON par `import`, ni module virtuel `astro:*`. `FORMATS` vit dans
 * `formes.ts`, et `invariants.ts` le réexporte : une seule définition (F2).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FORMATS } from '../../src/lib/catalog/formes.ts';
import { FORMATS as FORMATS_INVARIANTS } from '../../src/lib/catalog/invariants.ts';
import { specificateursDe } from './specificateurs.ts';

const DOSSIER = new URL('../../src/lib/catalog/', import.meta.url);
const NOYAU = ['canonique.ts', 'empreinte.ts', 'evenements.ts', 'plafonds.ts', 'vecteurs.ts'];
/** Les modules de l'outil (PR-03c) : aucune page ne les importe non plus (plan § 9). */
const OUTIL = ['exportComplet.ts', 'lot.ts', 'schemaEnvoi.ts'];

/** Les spécificateurs d'un fichier du dossier. */
const specificateurs = (nom: string): string[] => specificateursDe(readFileSync(new URL(nom, DOSSIER), 'utf8'));

/** Les fichiers du dossier atteints depuis le noyau, et les spécificateurs extérieurs, de proche en proche. */
function graphe(): { locaux: Set<string>; exterieurs: Set<string> } {
  const locaux = new Set<string>();
  const exterieurs = new Set<string>();
  const aVoir = [...NOYAU];
  while (aVoir.length > 0) {
    const nom = aVoir.pop() as string;
    if (locaux.has(nom)) continue;
    locaux.add(nom);
    for (const s of specificateurs(nom)) {
      if (s.startsWith('./')) aVoir.push(s.slice(2));
      else exterieurs.add(s);
    }
  }
  return { locaux, exterieurs };
}

describe('PR03-D34 : le graphe des imports du noyau', () => {
  it('PR03-D34 : le noyau n’atteint que lui-même et formes.ts', () => {
    expect([...graphe().locaux].sort()).toEqual([...NOYAU, 'formes.ts'].sort());
  });

  it('PR03-D34 : ni invariants.ts, ni liens.ts, ni JSON importé, ni astro:*, seulement node:* et astro/zod', () => {
    const { locaux, exterieurs } = graphe();
    expect([...locaux].filter((n) => n === 'invariants.ts' || n === 'liens.ts' || n.endsWith('.json'))).toEqual([]);
    expect([...exterieurs].filter((s) => !s.startsWith('node:') && s !== 'astro/zod')).toEqual([]);
  });

  it('PR03-D34 : la lecture des imports voit un import sur plusieurs lignes et un réexport', () => {
    expect(specificateurs('invariants.ts')).toEqual(expect.arrayContaining(['./liens.ts', './formes.ts']));
  });

  it('PR03-D34 (revue 1, F8) : la lecture voit les guillemets doubles, un import sans from et un import dynamique', () => {
    const source = [
      'import { a } from "./a.ts";',
      "import './b.ts';",
      'import "./c.json";',
      "const d = await import('./d.ts');",
      'export * from "./e.ts";',
    ].join('\n');
    expect(specificateursDe(source).sort()).toEqual(['./a.ts', './b.ts', './c.json', './d.ts', './e.ts']);
  });
});

describe('Plan § 9 : aucune page n’importe le noyau du constructeur (le site ne change pas)', () => {
  it('§ 9 : aucun fichier de src/pages, src/components ni src/layouts ne nomme un module du noyau ni de l’outil', () => {
    const racine = new URL('../../src/', import.meta.url);
    const fichiers = ['pages', 'components', 'layouts'].flatMap((d) =>
      (readdirSync(new URL(`${d}/`, racine), { recursive: true }) as string[]).map((f) => `${d}/${f.replaceAll('\\', '/')}`));
    const motif = new RegExp(`catalog/(${[...NOYAU, ...OUTIL].map((n) => n.replace('.ts', '')).join('|')})(\\.ts)?['"]`);
    expect(fichiers.length).toBeGreaterThan(50);
    expect(fichiers.filter((f) => statSync(new URL(f, racine)).isFile() && motif.test(readFileSync(new URL(f, racine), 'utf8')))).toEqual([]);
  });
});

describe('PR03-D34 : FORMATS dans formes.ts', () => {
  it('PR03-D34 : invariants.ts réexporte le même objet', () => {
    expect(FORMATS_INVARIANTS).toBe(FORMATS);
  });

  it('FMT : le format du lien, 16 hexadécimaux en minuscules', () => {
    expect(['a758cc0b1f567903', 'A758CC0B1F567903', 'a758cc0b1f56790', 'a758cc0b1f5679031', 'g758cc0b1f567903']
      .map((c) => FORMATS.lien.test(c))).toEqual([true, false, false, false, false]);
  });
});
