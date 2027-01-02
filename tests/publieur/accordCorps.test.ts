/**
 * L'accord d'un corps avec sa ligne (PR07v-D183, R-9 ; `src/lib/catalog/accordCorps.ts`) : une table de cas, jouée sur la
 * fonction que le site (`lireCorps`, enveloppe) et venus (`lireJournal`, ligne du journal) importent toutes deux (F2) ;
 * l'attendu est écrit en dur, jamais calculé par la fonction (F6).
 */
import { describe, expect, it } from 'vitest';
import { corpsEnAccord, estRemise, memePoint } from '../../src/lib/catalog/accordCorps.ts';

const A = { numero: 41, empreinte: 'a'.repeat(64) };
const B = { numero: 42, empreinte: 'b'.repeat(64) };
const lot = { type: 'lot', base: A, apres: B, approbation: { approbationId: 'A1' } };
const ligne = { type: 'lot', motif: 'publication', base: A, apres: B, approbationId: 'A1' };

describe('R-9 : l’accord d’un corps et de sa ligne', () => {
  it.each([
    ['le même lot', lot, ligne, true],
    ['un autre type', lot, { ...ligne, type: 'complet' }, false],
    ['un autre motif', lot, { ...ligne, motif: 'retour' }, false],
    ['une autre base (le numéro)', lot, { ...ligne, base: { ...A, numero: 40 } }, false],
    ['une autre base (l’empreinte)', lot, { ...ligne, base: { ...A, empreinte: 'c'.repeat(64) } }, false],
    ['une autre arrivée', lot, { ...ligne, apres: { ...B, numero: 43 } }, false],
    ['un autre approbationId', lot, { ...ligne, approbationId: 'A2' }, false],
    ['un corps sans approbation, une ligne qui en porte une', { type: 'lot', base: A, apres: B }, ligne, false],
    ['une remise, sans approbation de part et d’autre', { type: 'complet', motif: 'remise', base: A, apres: B }, { type: 'complet', motif: 'remise', base: A, apres: B }, true],
    ['une remise qui dit migration', { type: 'complet', motif: 'remise', base: A, apres: B }, { type: 'complet', motif: 'migration', base: A, apres: B }, false],
  ])('%s', (_nom, corps, e, attendu) => {
    expect(corpsEnAccord(corps, e)).toBe(attendu);
  });

  it('memePoint et estRemise', () => {
    expect([memePoint(A, { ...A }), memePoint(A, B), memePoint(A, { ...A, empreinte: 'c'.repeat(64) }), estRemise({ type: 'complet', motif: 'remise' }), estRemise({ type: 'complet', motif: 'retour' }), estRemise({ type: 'lot', motif: 'remise' })]).toEqual([true, false, false, true, false, false]);
  });
});
