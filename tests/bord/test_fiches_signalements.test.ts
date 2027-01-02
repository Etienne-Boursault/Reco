/**
 * Tests de `fiches-signalements.ts` : le titre et la page de la reco que vise un signalement (onglet À faire).
 * BORD B V2, Q8 A (7/12/2026) : ils viennent de la brique `titres.recos` du résumé, jamais du corpus ;
 * une reco dont le titre n'est pas (encore) reçu se dit « pas reçu », jamais par un titre inventé (F22).
 */
import { describe, expect, it } from 'vitest';

import { lesFiches } from '../../src/lib/bord/fiches-signalements';

const TITRES = {
  pages: [],
  recos: [
    { source: 'film', id: 'reco-1', titre: 'Exemple un, le film', page: '/film/exemple-un' },
    { source: 'serie', id: 'reco-1', titre: 'Une autre reco', page: null },
  ],
};

describe('lesFiches', () => {
  it('rend le titre et la page reçus pour cette source et cet identifiant', () => {
    expect(lesFiches(TITRES)('film', 'reco-1')).toEqual({ titre: 'Exemple un, le film', page: '/film/exemple-un', manque: null });
  });

  it('distingue deux recos de même identifiant dans deux sources, et garde une page absente à null', () => {
    expect(lesFiches(TITRES)('serie', 'reco-1')).toEqual({ titre: 'Une autre reco', page: null, manque: null });
  });

  it.each([
    ['une reco absente des titres reçus', TITRES, 'film', 'reco-9'],
    ['un identifiant d’une autre source', TITRES, 'musique', 'reco-1'],
    ['aucun titre reçu (pas de résumé, ou sans la brique)', null, 'film', 'reco-1'],
  ])('dit « pas reçu » pour %s, sans titre ni page', (_, titres, source, id) => {
    expect(lesFiches(titres)(source, id)).toEqual({ titre: null, page: null, manque: 'pas-recu' });
  });
});
