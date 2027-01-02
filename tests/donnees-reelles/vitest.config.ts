/**
 * Les cas qui jugent les vraies données, hors de la suite ordinaire (PR sans
 * données, tranche 6b, 31/12/2026). Lancés par `npm run controle:donnees`, qui
 * pose `RECO_DONNEES_REELLES`. Délai large (F15) : le corpus entier se construit.
 */
import { getViteConfig } from 'astro/config';

export default getViteConfig({
  test: {
    include: ['tests/donnees-reelles/**/*.test.ts'],
    environment: 'node',
    globals: false,
    testTimeout: 300_000,
  },
});
