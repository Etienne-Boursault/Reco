/**
 * La décision au démarrage, ligne par ligne (plan PR-04 § 5.5 et § 7.2,
 * DEM-1 à DEM-31 ; `annexes/instantane-base.md` § 4.2) : pour chaque ligne de
 * la table, une entrée qui y tombe, et ce que `choisirSource` en rend. Les
 * attendus sont écrits en dur, recopiés de la table de l'annexe ; le test de
 * totalité est dans `demarrageTotalite.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { choisirSource } from '../../../src/server/catalogue/demarrage.ts';
import type { EntreeBase, EntreeCopie, EntreeTemoin } from '../../../src/server/catalogue/demarrage.ts';

const S = (numero: number, empreinte: string): EntreeBase => ({ classe: 'saine', numero, empreinte });
const VIDE: EntreeBase = { classe: 'vide' };
const INJ: EntreeBase = { classe: 'injoignable', motif: 'connexion refusée' };
const CI = (numero: number, empreinte: string): EntreeCopie => ({ classe: 'integre', numero, empreinte });
const CA: EntreeCopie = { classe: 'absente' };
const CX: EntreeCopie = { classe: 'illisible', motif: 'en-tête faux' };
const TL = (numero: number, empreinte: string): EntreeTemoin => ({ classe: 'lu', numero, empreinte });
const TA: EntreeTemoin = { classe: 'absent' };
const TX: EntreeTemoin = { classe: 'illisible', motif: 'JSON non canonique' };

/** Ce que la décision rend, réduit à ce que la table fixe : ligne, servi, état, motif, noms des causes. */
function decide(base: EntreeBase, copie: EntreeCopie, temoin: EntreeTemoin): unknown[] {
  const d = choisirSource({ source: 'base', base, copie, temoin });
  return [d.ligne, d.servi, d.etat, d.motif, d.causes.map((c) => c.cause)];
}

describe('DEM : la table de démarrage, base saine sans copie intègre (lignes 1 à 7)', () => {
  it('DEM-1 : base saine, ni copie ni témoin : la base, ok (premier démarrage, ou la limite de 03 § 8.1)', () => {
    expect(decide(S(2, 'a'), CA, TA)).toEqual([1, 'base', 'ok', undefined, []]);
  });
  it('DEM-2 : témoin illisible, sans copie : la base, degrade', () => {
    expect(decide(S(2, 'a'), CA, TX)).toEqual([2, 'base', 'degrade', 'témoin illisible', ['temoin-illisible']]);
  });
  it('DEM-3 : base plus récente que le témoin : la base, ok ; degrade si la copie est illisible', () => {
    expect(decide(S(2, 'a'), CA, TL(1, 'b'))).toEqual([3, 'base', 'ok', undefined, []]);
    expect(decide(S(2, 'a'), CX, TL(1, 'b'))).toEqual([3, 'base', 'degrade', undefined, ['copie-illisible']]);
  });
  it('DEM-4 : base au témoin, même empreinte : la base, ok ; degrade si la copie est illisible', () => {
    expect(decide(S(2, 'a'), CA, TL(2, 'a'))).toEqual([4, 'base', 'ok', undefined, []]);
    expect(decide(S(2, 'a'), CX, TL(2, 'a'))).toEqual([4, 'base', 'degrade', undefined, ['copie-illisible']]);
  });
  it('DEM-5 : base de même numéro que le témoin, autre empreinte : 503', () => {
    expect(decide(S(2, 'a'), CA, TL(2, 'b'))).toEqual([5, null, 'degrade', 'base de même numéro que le témoin, autre empreinte', ['base-en-retard']]);
  });
  it('DEM-6 : base en retard sur le témoin (05 : base 41, témoin 42, copie absente) : 503', () => {
    expect(decide(S(41, 'a'), CA, TL(42, 'b'))).toEqual([6, null, 'degrade', 'base en retard sur le témoin', ['base-en-retard']]);
    expect(decide(S(41, 'a'), CX, TL(42, 'b'))).toEqual([6, null, 'degrade', 'base en retard sur le témoin', ['base-en-retard', 'copie-illisible']]);
  });
  it('DEM-7 : copie illisible, sans témoin : la base, degrade', () => {
    expect(decide(S(2, 'a'), CX, TA)).toEqual([7, 'base', 'degrade', 'copie illisible, sans témoin', ['copie-illisible']]);
    expect(decide(S(2, 'a'), CX, TX)).toEqual([7, 'base', 'degrade', 'copie illisible, sans témoin', ['temoin-illisible', 'copie-illisible']]);
  });
});

describe('DEM : base saine et copie intègre, sans témoin lisible (lignes 8 à 11, PR04-D12)', () => {
  it('DEM-8 : témoin perdu, base plus récente que la copie : la base, degrade (PR04-D12, § 16 point 5)', () => {
    expect(decide(S(3, 'a'), CI(2, 'b'), TA)).toEqual([8, 'base', 'degrade', 'témoin perdu', ['temoin-perdu']]);
  });
  it('DEM-9 : témoin perdu, base et copie au même couple : la base, degrade (PR04-D12)', () => {
    expect(decide(S(2, 'a'), CI(2, 'a'), TA)).toEqual([9, 'base', 'degrade', 'témoin perdu', ['temoin-perdu']]);
    expect(decide(S(2, 'a'), CI(2, 'a'), TX)).toEqual([9, 'base', 'degrade', 'témoin perdu', ['temoin-illisible', 'temoin-perdu']]);
  });
  it('DEM-10 : deux contenus sous un même numéro, sans témoin : 503', () => {
    expect(decide(S(2, 'a'), CI(2, 'b'), TA)).toEqual([10, null, 'degrade', 'deux contenus sous un même numéro, sans témoin', ['deux-contenus', 'temoin-perdu']]);
  });
  it('DEM-11 : copie plus récente sans témoin : 503', () => {
    expect(decide(S(1, 'a'), CI(2, 'b'), TA)).toEqual([11, null, 'degrade', 'copie plus récente sans témoin', ['base-en-retard', 'temoin-perdu']]);
  });
});

describe('DEM : base saine, copie intègre, témoin lu (lignes 12 à 22)', () => {
  it('DEM-12 : copie plus ancienne que la base, base à jour du témoin : la base, ok', () => {
    expect(decide(S(3, 'a'), CI(2, 'b'), TL(3, 'a'))).toEqual([12, 'base', 'ok', undefined, []]);
    // Une copie et un témoin anciens qui ne concordent pas ne comptent plus : la base les a dépassés.
    expect(decide(S(3, 'a'), CI(1, 'b'), TL(1, 'c'))).toEqual([12, 'base', 'ok', undefined, []]);
  });
  it('DEM-13 : copie plus ancienne, base en retard sur le témoin (la copie l’est aussi) : 503', () => {
    expect(decide(S(2, 'a'), CI(1, 'b'), TL(3, 'c'))).toEqual([13, null, 'degrade', 'base en retard sur le témoin (la copie l’est aussi)', ['base-en-retard']]);
  });
  it('DEM-14 : base et copie au même couple, à jour du témoin (05 : base 42, témoin 42) : la base, ok', () => {
    expect(decide(S(42, 'a'), CI(42, 'a'), TL(42, 'a'))).toEqual([14, 'base', 'ok', undefined, []]);
  });
  it('DEM-15 : base et copie au même couple, en retard sur le témoin (05 : base et copie à 41, témoin 42) : 503', () => {
    expect(decide(S(41, 'a'), CI(41, 'a'), TL(42, 'b'))).toEqual([15, null, 'degrade', 'base et copie en retard sur le témoin', ['base-en-retard']]);
  });
  it('DEM-16 : conflit, le témoin donne raison à la base : la base, degrade, deux-contenus (§ 16 point 4)', () => {
    expect(decide(S(2, 'a'), CI(2, 'b'), TL(2, 'a'))).toEqual([16, 'base', 'degrade', 'copie d’un autre contenu au même numéro', ['deux-contenus']]);
  });
  it('DEM-17 : conflit, le témoin donne raison à la copie (B1) : la copie, degrade', () => {
    expect(decide(S(2, 'a'), CI(2, 'b'), TL(2, 'b'))).toEqual([17, 'copie', 'degrade', 'base d’un autre contenu au même numéro', ['base-en-retard', 'deux-contenus', 'origine-copie']]);
  });
  it('DEM-18 : conflit, le témoin ne donne raison à personne : 503', () => {
    expect(decide(S(2, 'a'), CI(2, 'b'), TL(2, 'c'))).toEqual([18, null, 'degrade', 'trois contenus au même numéro', ['base-en-retard', 'deux-contenus']]);
  });
  it('DEM-19 : conflit, témoin plus ancien : 503', () => {
    expect(decide(S(2, 'a'), CI(2, 'b'), TL(1, 'c'))).toEqual([19, null, 'degrade', 'deux contenus sous un même numéro', ['deux-contenus']]);
  });
  it('DEM-20 : conflit, témoin plus récent : 503', () => {
    expect(decide(S(2, 'a'), CI(2, 'b'), TL(3, 'c'))).toEqual([20, null, 'degrade', 'base et copie en retard sur le témoin', ['base-en-retard', 'deux-contenus']]);
  });
  it('DEM-21 : copie plus récente que la base, à jour du témoin (05 : copie 42 intègre) : la copie, degrade', () => {
    expect(decide(S(41, 'a'), CI(42, 'b'), TL(42, 'b'))).toEqual([21, 'copie', 'degrade', 'base en retard sur la copie', ['base-en-retard', 'origine-copie']]);
  });
  it('DEM-22 : copie plus récente que la base, en retard sur le témoin : 503', () => {
    expect(decide(S(1, 'a'), CI(2, 'b'), TL(3, 'c'))).toEqual([22, null, 'degrade', 'base et copie en retard sur le témoin', ['base-en-retard']]);
    expect(decide(S(1, 'a'), CI(2, 'b'), TL(2, 'c'))).toEqual([22, null, 'degrade', 'base et copie en retard sur le témoin', ['base-en-retard']]);
  });
});

describe('DEM : base vide, ou sans base utilisable (lignes 23 à 29)', () => {
  it('DEM-23 : base vide, ni copie ni témoin : 503, vide (rien n’a jamais été publié)', () => {
    expect(decide(VIDE, CA, TA)).toEqual([23, null, 'vide', 'aucune publication encore', []]);
  });
  it('DEM-24 : base vide, un témoin illisible ou lu sans copie : 503, degrade, jamais vide', () => {
    const motif = 'base vide, alors qu’un témoin dit qu’une publication a existé';
    expect(decide(VIDE, CA, TX)).toEqual([24, null, 'degrade', motif, ['base-vide', 'temoin-illisible']]);
    expect(decide(VIDE, CA, TL(1, 'a'))).toEqual([24, null, 'degrade', motif, ['base-vide']]);
  });
  it('DEM-25 : base vide, copie illisible : 503, degrade', () => {
    expect(decide(VIDE, CX, TA)).toEqual([25, null, 'degrade', 'base vide, copie illisible', ['base-vide', 'copie-illisible']]);
  });
  it('DEM-26 : base injoignable, en échec de migration ou refusée, sans copie intègre : 503, selon la base et la copie', () => {
    expect(decide(INJ, CA, TL(2, 'a'))).toEqual([26, null, 'degrade', 'base injoignable, copie absente', ['base-perdue']]);
    expect(decide({ classe: 'migration-echec', motif: 'étape 2' }, CX, TA))
      .toEqual([26, null, 'degrade', 'migrations en échec, copie illisible', ['migration-echec', 'copie-illisible']]);
    expect(decide({ classe: 'invalide', motif: 'empreinte' }, CA, TX)).toEqual([26, null, 'degrade', 'lecture de la base refusée, copie absente', ['lecture-refusee', 'temoin-illisible']]);
  });
  it('DEM-27 : copie intègre sans témoin, sans base utilisable (05 : « une copie sans témoin ») : 503', () => {
    expect(decide(INJ, CI(2, 'a'), TA)).toEqual([27, null, 'degrade', 'copie sans témoin', ['base-perdue', 'temoin-perdu']]);
    expect(decide(VIDE, CI(2, 'a'), TX)).toEqual([27, null, 'degrade', 'copie sans témoin', ['base-vide', 'temoin-illisible', 'temoin-perdu']]);
  });
  it('DEM-28 : copie intègre à jour du témoin, sans base utilisable : la copie, degrade, selon la base', () => {
    expect(decide(INJ, CI(2, 'a'), TL(2, 'a'))).toEqual([28, 'copie', 'degrade', 'base injoignable', ['base-perdue', 'origine-copie']]);
    expect(decide(VIDE, CI(3, 'a'), TL(2, 'b'))).toEqual([28, 'copie', 'degrade', 'base vide', ['base-vide', 'origine-copie']]);
  });
  it('DEM-29 : copie en retard sur le témoin, sans base utilisable (05 : la copie ne s’est pas écrite) : 503', () => {
    expect(decide(INJ, CI(1, 'a'), TL(2, 'a'))).toEqual([29, null, 'degrade', 'copie en retard sur le témoin', ['base-perdue']]);
    expect(decide(INJ, CI(2, 'a'), TL(2, 'b'))).toEqual([29, null, 'degrade', 'copie en retard sur le témoin', ['base-perdue']]);
  });
});

describe('DEM : les causes disent ce qui manque, avec les numéros (F8)', () => {
  it('chaque cause porte son motif : celui de l’entrée lue, ou les numéros comparés', () => {
    expect(choisirSource({ source: 'base', base: S(1, 'a'), copie: CI(2, 'b'), temoin: TA }).causes).toEqual([
      { cause: 'base-en-retard', motif: 'base 1, copie 2' }, { cause: 'temoin-perdu', motif: 'copie 2 sans témoin lisible' },
    ]);
    expect(choisirSource({ source: 'base', base: S(2, 'a'), copie: CI(2, 'b'), temoin: TL(2, 'b') }).causes).toEqual([
      { cause: 'base-en-retard', motif: 'base 2, témoin 2, copie 2' },
      { cause: 'deux-contenus', motif: 'base et copie au numéro 2, d’empreintes différentes' },
      { cause: 'origine-copie', motif: 'copie 2 servie' },
    ]);
    expect(choisirSource({ source: 'base', base: S(1, 'a'), copie: CX, temoin: TL(2, 'a') }).causes).toEqual([
      { cause: 'base-en-retard', motif: 'base 1, témoin 2' }, { cause: 'copie-illisible', motif: 'en-tête faux' },
    ]);
    expect(choisirSource({ source: 'base', base: VIDE, copie: CA, temoin: TX }).causes).toEqual([
      { cause: 'base-vide', motif: 'base au numéro 0' }, { cause: 'temoin-illisible', motif: 'JSON non canonique' },
    ]);
    expect(choisirSource({ source: 'base', base: INJ, copie: CA, temoin: TA }).causes).toEqual([{ cause: 'base-perdue', motif: 'connexion refusée' }]);
  });
});

describe('DEM-30, DEM-31 : la source configurée', () => {
  it('DEM-30 (N-01) : source base, base injoignable, aucune copie : 503', () => {
    expect(choisirSource({ source: 'base', base: INJ, copie: CA, temoin: TA })).toMatchObject({ servi: null, etat: 'degrade' });
  });

  it('DEM-31 : source invalide : 503 et configuration', () => {
    expect(choisirSource({ source: 'invalide', motif: 'RECO_CATALOGUE_SOURCE : « bsae »' })).toEqual({
      servi: null, etat: 'degrade', motif: 'configuration fausse', causes: [{ cause: 'configuration', motif: 'RECO_CATALOGUE_SOURCE : « bsae »' }],
    });
  });
});

describe('F4 : une entrée que le code ne devrait jamais produire lève, au lieu d’un repli', () => {
  it('une classe inconnue, un numéro qui n’est pas un entier sûr ≥ 1, une source inconnue : TypeError', () => {
    const base = (b: unknown, c: unknown = CA, t: unknown = TA) => () => choisirSource({ source: 'base', base: b, copie: c, temoin: t } as never);
    expect(base({ classe: 'saine-ou-presque' })).toThrow('classe inconnue pour la base : saine-ou-presque');
    expect(base(S(2, 'a'), { classe: 'perdue' })).toThrow('classe inconnue pour la copie : perdue');
    expect(base(S(2, 'a'), CA, { classe: 'vu' })).toThrow('classe inconnue pour le témoin : vu');
    expect(base(S(0, 'a'))).toThrow('la base saine sans numéro entier ≥ 1');
    expect(base(S(2, 'a'), CI(1.5, 'a'))).toThrow('la copie intègre sans numéro entier ≥ 1');
    expect(base(S(2, 'a'), CA, { classe: 'lu', numero: 2 })).toThrow('le témoin lu sans numéro entier ≥ 1');
    expect(() => choisirSource({ source: 'absente' } as never)).toThrow('source inconnue : absente');
  });
});
