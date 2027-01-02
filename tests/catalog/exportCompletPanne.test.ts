/**
 * F4 : une exception que `verifierCorps` ne devrait jamais lever (autre
 * qu'`ErreurCanonique`, un défaut du code) remonte de `lireExport`, au lieu
 * d'être lue comme une ligne non canonique.
 */
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/catalog/canonique.ts', async (importer) => ({
  ...(await importer<typeof import('../../src/lib/catalog/canonique.ts')>()),
  verifierCorps: () => {
    throw new TypeError('défaut du code');
  },
}));

describe('lireExport et une exception inattendue', () => {
  it('l’exception remonte, jamais avalée (F4)', async () => {
    const { lireExport } = await import('../../src/lib/catalog/exportComplet.ts');
    expect(() => lireExport(gzipSync(Buffer.from('sources\t{"id":"un"}\n')))).toThrow('défaut du code');
  });
});
