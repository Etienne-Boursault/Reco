/**
 * ISBN-MULTI A (14/12/2026), `02` § 4.6 : l'ensemble d'ISBN d'une copie et l'accord d'une carte avec sa fiche.
 *
 * Les cas et leurs attendus sont écrits en dur dans `tests/fixtures/isbn/accord.json`, que
 * `tests/test_isbn_accord.py` joue aussi sur `tools/isbn_accord.py` : une règle, deux versions, une table (F2).
 * Seules les sections `ensemble`, `accord` et `reference` sont jouées ici ; `forme` et `suite` ne regardent que Python.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { accordIsbn, cartesEnEcart, ensembleIsbn } from '../../src/lib/catalog/accordIsbn.ts';

interface Copie {
  isbn: string | null;
  isbns: string | null;
}
const TABLE = JSON.parse(readFileSync(new URL('../fixtures/isbn/accord.json', import.meta.url), 'utf8')) as {
  ensemble: { nom: string; copie: Copie; attendu: string[] }[];
  accord: { nom: string; carte: Copie; fiche: Copie; attendu: string }[];
};

describe('ensembleIsbn : la table commune à Python', () => {
  for (const cas of TABLE.ensemble) {
    it(cas.nom, () => {
      expect(ensembleIsbn(cas.copie.isbn, cas.copie.isbns)).toEqual(cas.attendu);
    });
  }
});

describe('cartesEnEcart : la référence, table commune à Python (R2)', () => {
  for (const cas of TABLE.reference) {
    it(cas.nom, () => {
      const lire = (c: Copie): string[] => ensembleIsbn(c.isbn, c.isbns);
      expect(cartesEnEcart(lire(cas.fiche), cas.cartes.map(lire))).toEqual(cas.attendu);
    });
  }
});

describe('accordIsbn : la table commune à Python', () => {
  for (const cas of TABLE.accord) {
    it(cas.nom, () => {
      const lire = (c: Copie): string[] => ensembleIsbn(c.isbn, c.isbns);
      expect(accordIsbn(lire(cas.carte), lire(cas.fiche))).toBe(cas.attendu);
    });
  }

  it('un nombre ou un texte seul passe, une autre forme compte pour vide : le type fautif est rapporté ailleurs (règle C)', () => {
    expect(ensembleIsbn(9780306406157, null)).toEqual(['9780306406157']);
    expect(ensembleIsbn(true, ['x'])).toEqual([]);
  });
});
