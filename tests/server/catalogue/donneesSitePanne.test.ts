/**
 * F4 : une exception que `verifierCorps` ne devrait jamais lever (autre
 * qu'`ErreurCanonique`, un défaut du code) remonte de `lireTemoin`, au lieu
 * d'être lue comme un témoin illisible, que le site prendrait pour un témoin
 * perdu.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/lib/catalog/canonique.ts', async (importer) => ({
  ...(await importer<typeof import('../../../src/lib/catalog/canonique.ts')>()),
  verifierCorps: () => {
    throw new TypeError('défaut du code');
  },
}));

describe('lireTemoin et une exception inattendue', () => {
  it('l’exception remonte, jamais lue comme un témoin illisible (F4)', async () => {
    const { lireTemoin } = await import('../../../src/server/catalogue/donneesSite.ts');
    const dossier = mkdtempSync(join(tmpdir(), 'donnees-panne-'));
    try {
      mkdirSync(join(dossier, 'publication'));
      writeFileSync(join(dossier, 'publication', 'temoin-un.json'), '{}\n');
      await expect(lireTemoin('un', { env: { RECO_DONNEES_DIR: dossier } })).rejects.toThrow('défaut du code');
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  });
});
