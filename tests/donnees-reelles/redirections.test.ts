/**
 * La vraie table des 301 des fiches fusionnées
 * (`src/content/redirections-oeuvres.json` des vraies données) : cas sortis de
 * `tests/server/test_redirections.test.ts` (PR sans données, tranche 6a,
 * 31/12/2026).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { racineDesDonnees } from './racine';

describe('la vraie table des redirections', () => {
  const FORME = /^\/[a-z0-9-]+\/oeuvre\/[a-z0-9-]+$/;
  const table = (): Record<string, string> => JSON.parse(readFileSync(
    join(racineDesDonnees(), 'src', 'content', 'redirections-oeuvres.json'), 'utf8'));

  it('ne contient que des adresses de fiche bien formées', () => {
    const paires = Object.entries(table());
    expect(paires.length).toBeGreaterThan(0);
    for (const [de, vers] of paires) {
      expect(de).toMatch(FORME);
      expect(vers).toMatch(FORME);
    }
  });

  it('ne fait jamais traverser deux 301', () => {
    const t = table();
    for (const vers of Object.values(t)) expect(t[vers]).toBeUndefined();
  });
});
