/**
 * Les spécificateurs d'import d'un texte source, pour les tests qui suivent le
 * graphe des imports : le noyau du constructeur (`noyauImports.test.ts`,
 * PR03-D34) et les modules du serveur (`tests/server/catalogue/imports.test.ts`,
 * IMP-1 de PR-04b-1). Une seule lecture, partagée (F2).
 *
 * `import … from`, `export … from`, `import 'x'`, `import('x')`, guillemets
 * simples ou doubles, un import sur plusieurs lignes compris.
 */
import { stripTypeScriptTypes } from 'node:module';

export function specificateursDe(source: string): string[] {
  return specificateursStatiquesDe(source)
    .concat([...source.matchAll(/\bimport\s*\(\s*(['"])([^'"\n]+)\1/g)].map((m) => m[2]));
}

/** Les seuls imports statiques (`import … from`, `export … from`, `import 'x'`), sans `import('x')` : ENV-2 de PR-04b-2. */
export function specificateursStatiquesDe(source: string): string[] {
  return [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*(['"])([^'"\n]+)\1/gms)].map((m) => m[2])
    .concat([...source.matchAll(/^\s*import\s*(['"])([^'"\n]+)\1/gm)].map((m) => m[2]));
}

/**
 * Les spécificateurs que Node charge : ceux du texte tel que Node l'exécute,
 * après l'effacement des types (`stripTypeScriptTypes`), où il ne reste ni
 * `import type` ni `export type` (revue 1 de PR-04b-1, item 7 : un motif propre
 * aux types traversait les lignes et cachait un import réel). Lève, comme Node,
 * sur une syntaxe qu'il ne sait pas effacer.
 */
export function specificateursChargesDe(source: string): string[] {
  return specificateursDe(stripTypeScriptTypes(source));
}
