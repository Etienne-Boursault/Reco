/**
 * Les liens du VRAI corpus (C6 du ménage de 2c-1, D27 du plan 2c-3), sortis de la
 * suite (PR sans données, tranche 6b). La fidélité du portage Python sur ces
 * mêmes données se joue dans `test_croises.py`.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import { lignesReunion } from '../../src/lib/catalog/reunionLiens.ts';
import { adressesFautives, d27Fausses } from '../catalog/surLeCorpus.ts';
import { racineDesDonnees } from './racine.ts';

const corpus = lireCorpus(join(racineDesDonnees(), 'src', 'content'));

describe('les liens du corpus réel', () => {
  it('C6 : aucune adresse illisible, aucune url de links qui ne soit un texte', () => {
    const fautives = adressesFautives(corpus);
    expect(fautives.length, `${fautives.length} adresse(s) à corriger dans la donnée, par exemple ${fautives.slice(0, 5).join(', ')}`).toBe(0);
  });

  it('D27 : la fiche du modèle est la liste réunie, sauf quand la réunion attend, sur chaque œuvre citée', () => {
    const r = normaliser(corpus, { formeFixe: true });
    expect(r.fusionsDesOeuvres.size).toBeGreaterThan(1000);
    expect(d27Fausses(r)).toEqual([]);
    const lignes = lignesReunion(r);
    expect(lignes.some((l) => l.poignee !== null) && lignes.some((l) => l.youtubeChannelId !== null)).toBe(true);
  });
});
