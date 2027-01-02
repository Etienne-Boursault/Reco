/**
 * `clePropre` (`src/server/bdd/lignes.ts`) n'attrape que `ErreurCanonique` :
 * toute autre erreur du calcul de la clé d'un lien passe telle quelle (F4,
 * tour 2 de la revue de PR-04a). Aucune ligne de texte ne fait lever autre
 * chose que `ErreurCanonique` à `cleLien` : le cas se joue en remplaçant
 * `cleLien`, dans ce seul fichier.
 */
import { describe, expect, it, vi } from 'vitest';

const panne = new TypeError('panne inattendue de cleLien');
vi.mock('../../src/lib/catalog/empreinte.ts', async (original) => ({
  ...(await original<typeof import('../../src/lib/catalog/empreinte.ts')>()),
  cleLien: () => {
    throw panne;
  },
}));

const { colonnesDeLecture } = await import('../../src/server/bdd/lignes.ts');

describe('clePropre (F4)', () => {
  it('une erreur qui n’est pas une ErreurCanonique passe telle quelle, jamais traduite en ErreurLigne', () => {
    const lien = { id: '0123456789abcdef', oeuvreId: 'a', liste: 'lien', rang: 0, url: 'https://exemple.fr/1', label: 'L' };
    expect(() => colonnesDeLecture('liens', lien, 'un')).toThrow(panne);
  });
});
