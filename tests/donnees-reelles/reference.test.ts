/**
 * La vraie référence datée des écarts (`tools/data/divergences-connues.json`) : cas sorti de VC-9
 * (`tests/catalog/verifierCopie.test.ts`, PR sans données, tranche 6a, 31/12/2026). Elle existe à
 * l'endroit que le code lit sous une racine, et se lit.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cheminReference, lireReference } from '../../src/lib/catalog/reference';
import { racineDesDonnees } from './racine';

describe('la vraie référence datée', () => {
  it('existe à l’emplacement par défaut et se lit', () => {
    expect(lireReference(readFileSync(cheminReference(racineDesDonnees()), 'utf8')).ecarts).toBeInstanceOf(Array);
  });
});
