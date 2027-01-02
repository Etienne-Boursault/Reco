/**
 * F4 : une exception que `canonique` ne devrait jamais lever (autre
 * qu'`ErreurCanonique`, un défaut du code) remonte d'`empreinteDeTextes`, au
 * lieu d'être lue comme un texte hors de la règle canonique (revue 1 de
 * PR-04b-1).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/catalog/canonique.ts', async (importer) => ({
  ...(await importer<typeof import('../../src/lib/catalog/canonique.ts')>()),
  canonique: () => {
    throw new TypeError('défaut du code');
  },
}));

describe('empreinteDeTextes et une exception inattendue', () => {
  it('l’exception remonte, jamais changée en ErreurCatalogue (F4)', async () => {
    const { empreinteDeTextes } = await import('../../src/lib/catalog/empreinte.ts');
    expect(() => empreinteDeTextes({ oeuvres: ['{"id":"a"}'] })).toThrow('défaut du code');
  });
});
