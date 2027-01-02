/**
 * F4 : une exception qui n'est pas une panne attendue de la base
 * (`ErreurBase`, `ErreurMigration`) remonte de `bdd/acces.ts`, telle quelle,
 * jusqu'à la frontière de la minuterie du service. Les fonctions de PR-04a
 * sont simulées : elles ne lèvent rien d'autre en service.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/server/publication/migrations/index.ts', async (importer) => ({
  ...(await importer<object>()),
  migrer: async () => { throw new TypeError('défaut du code dans migrer'); },
}));
vi.mock('../../../src/server/bdd/lecture.ts', async (importer) => ({
  ...(await importer<object>()),
  lirePublication: async () => { throw new TypeError('défaut du code dans la lecture'); },
}));

const { accesBase } = await import('../../../src/server/bdd/acces.ts');
const { fausseBase } = await import('../../bdd/fauxPool.ts');

describe('F4 : l’accès ne déguise pas un défaut du code en panne de la base', () => {
  it('migrer et lirePublication laissent remonter une exception inattendue ; lireEtat aussi, depuis la fonction de la session', async () => {
    const { base } = fausseBase(() => [{ numero: 1, get empreinte(): string { throw new RangeError('défaut dans la ligne'); } }]);
    const acces = accesBase(base, 'un');
    await expect(acces.migrer()).rejects.toThrow('défaut du code dans migrer');
    await expect(acces.lirePublication()).rejects.toThrow('défaut du code dans la lecture');
    await expect(acces.lireEtat()).rejects.toThrow('défaut dans la ligne');
  });
});
