/**
 * `calculerComplet` étendu au retour et à la remise, et `reapparitions` (plan PR-07v § 4.3.3 et
 * § 7.4, PR07v-D15 ; `03` § 2.5 et § 6) : COMPLET-1 et COMPLET-2 (les œuvres seules depuis la revue 1
 * de 07v-3b, PR07v-D116 : les épisodes qui reviennent se lisent dans le renouvellement, `retraits.ts`). Les attendus d'empreinte se
 * calculent par `empreinte()` sur les lignes écrites ici, jamais par le code testé (F6).
 */
import { describe, expect, it } from 'vitest';
import { empreinte, EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { calculerComplet, reapparitions } from '../../src/lib/catalog/lot.ts';
import type { Registre } from '../../src/lib/catalog/schemaEnvoi.ts';
import { episodeL, lignes, oeuvreL, SRC } from './lignesFixture.ts';

const L41 = lignes();
const L42 = lignes({ episodes: [episodeL('e1')], oeuvres: [oeuvreL('a')] });
const point = (numero: number, l = L42) => ({ numero, empreinte: empreinte(l) });
const VIDE = { retires: new Set<string>(), dejaPublies: new Set<string>(), finalises: new Set<string>() };

describe('COMPLET-1 (PR07v-D15) : retour et remise, depuis des lignes d’export, départ et numéro d’arrivée donnés', () => {
  it('COMPLET-1 : retour depuis l’export 41, base 42, arrivée 43 : les lignes de 41, l’empreinte de 41', () => {
    const r = calculerComplet({ motif: 'retour', arrivee: L41, base: point(42), numero: 43, source: SRC });
    expect(r.bloquants).toEqual([]);
    expect(r.corps?.motif).toBe('retour');
    expect(r.corps?.base).toEqual(point(42));
    expect(r.corps?.apres).toEqual({ numero: 43, empreinte: empreinte(L41) });
    expect(r.corps?.lignes.episodes.map((e) => e.guid)).toEqual(['e1', 'e2', 'e3', 'e4']);
    // Le numéro donné, même au-delà de base + 1 (`03` § 2.5 : le plus grand connu, plus un).
    expect(calculerComplet({ motif: 'retour', arrivee: L41, base: point(42), numero: 45, source: SRC }).corps?.apres.numero).toBe(45);
  });

  it('COMPLET-1 : une remise d’un numéro libre (au-delà de base + 1), sans les gardes du corpus : un retrait de tout passe', () => {
    const vide = lignes({ episodes: [], oeuvres: [], liens: [], citations: [] });
    const r = calculerComplet({ motif: 'remise', arrivee: vide, base: point(42), numero: 50, source: SRC });
    expect(r.bloquants).toEqual([]);
    expect(r.corps?.apres).toEqual({ numero: 50, empreinte: empreinte(vide) });
  });

  it('COMPLET-1 : un numéro d’arrivée qui ne passe pas la base : un bloquant, aucun corps', () => {
    const r = calculerComplet({ motif: 'retour', arrivee: L41, base: point(42), numero: 42, source: SRC });
    expect(r.corps).toBeUndefined();
    expect(r.bloquants.map((b) => b.regle)).toEqual(['numero']);
  });

  it('COMPLET-1 : premiere et migration inchangées (l’arrivée à base + 1)', () => {
    expect(calculerComplet({ motif: 'premiere', arrivee: L41, etat: VIDE, source: SRC }).corps?.apres).toEqual({ numero: 1, empreinte: empreinte(L41) });
    expect(calculerComplet({ motif: 'premiere', arrivee: L41, etat: VIDE, source: SRC }).corps?.base).toEqual({ numero: 0, empreinte: EMPREINTE_VIDE });
    const m = calculerComplet({ motif: 'migration', arrivee: L41, depart: L41, base: point(41, L41), etat: VIDE, source: SRC });
    expect(m.corps?.apres.numero).toBe(42);
  });
});

describe('COMPLET-2 (`03` § 6) : les réapparitions d’un retour, signalées en tête', () => {
  const registre: Registre = { source: SRC, ids: new Map([['a', { etat: 'vivant', cles: [] }], ['b', { etat: 'supprime', cles: [] }], ['c', { etat: 'fusionne', vers: 'a', cles: [] }]]) };

  it('COMPLET-2 : une œuvre supprimée (ou fusionnée) que le retour fait revenir : un signalement chacune ; jamais un épisode (R-1 de la revue 1 de 07v-3b)', () => {
    expect(reapparitions(L41, registre)).toEqual([
      { table: 'oeuvres', cle: 'b', message: 'œuvre supprimée au registre que le retour fait revenir' },
      { table: 'oeuvres', cle: 'c', message: 'œuvre fusionnée au registre que le retour fait revenir' },
    ]);
  });

  it('COMPLET-2 : sans registre (avant PR-IMPORT), aucun signalement : les épisodes que le retour fait revenir, c’est le renouvellement qui les dit (PR07v-D116)', () => {
    expect(reapparitions(L41)).toEqual([]);
  });
});
