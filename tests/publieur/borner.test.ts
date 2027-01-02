/**
 * T-VALEUR (plan PR-07b-R § 3.2, lignes V1 à V5 ; PR07bR-D14, 23/11) : une modification montre toujours son écart, sinon pas
 * de bouton ; un ajout ou un retrait se montre entier jusqu'à 3 000 caractères. Chaque attendu est écrit en dur (F6).
 */
import { describe, expect, it } from 'vitest';
import { montrerModification, montrerSeul } from '../../src/publieur/borner.ts';

const coupes = (n: number): string => ` … ${n} caractères coupés … `;
/** Une moitié de paire de substituts, que l'UTF-8 ne sait pas encoder (T2-3 de 07b-8). */
const DEMI = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('T-VALEUR : une modification', () => {
  it('V1 : deux textes de 2 000 caractères différant au rang 1 000 restent entiers', () => {
    const avant = `${'a'.repeat(1000)}X${'b'.repeat(999)}`;
    const apres = `${'a'.repeat(1000)}Y${'b'.repeat(999)}`;
    expect(montrerModification('c', avant, apres)).toEqual({ champ: { champ: 'c', avant, apres } });
  });

  it('V1 : à 3 000 caractères juste, entier ; une valeur non textuelle garde son type', () => {
    const avant = 'a'.repeat(3000);
    const apres = `${'a'.repeat(2999)}b`;
    expect(montrerModification('c', avant, apres).champ).toEqual({ champ: 'c', avant, apres });
    expect(montrerModification('n', [1, 2], [1, 3]).champ).toEqual({ champ: 'n', avant: [1, 2], apres: [1, 3] });
  });

  it('V2 : deux textes de 5 000 caractères, un écart loin du milieu : l’écart, 100 de contexte, et la coupe juste', () => {
    const avant = `${'a'.repeat(4000)}X${'b'.repeat(999)}`;
    const apres = `${'a'.repeat(4000)}Y${'b'.repeat(999)}`;
    expect(montrerModification('c', avant, apres)).toEqual({
      champ: {
        champ: 'c',
        avant: `${coupes(3900)}${'a'.repeat(100)}X${'b'.repeat(100)}${coupes(899)}`,
        apres: `${coupes(3900)}${'a'.repeat(100)}Y${'b'.repeat(100)}${coupes(899)}`,
        coupe: { avant: [3900, 899], apres: [3900, 899] },
      },
    });
  });

  it('V2 : deux écarts de tailles différentes ont chacun leur coupe ; un écart au bord n’a pas de marque de ce côté', () => {
    const avant = `XYZ${'b'.repeat(4000)}`;
    const apres = `Q${'b'.repeat(4000)}`;
    expect(montrerModification('c', avant, apres).champ).toEqual({
      champ: 'c',
      avant: `XYZ${'b'.repeat(100)}${coupes(3900)}`,
      apres: `Q${'b'.repeat(100)}${coupes(3900)}`,
      coupe: { avant: [0, 3900], apres: [0, 3900] },
    });
  });

  it('V2 : un écart de 1 000 caractères juste se montre entier, avec le bouton', () => {
    const avant = `${'a'.repeat(2000)}${'x'.repeat(1000)}${'s'.repeat(2000)}`;
    const apres = `${'a'.repeat(2000)}${'y'.repeat(1000)}${'s'.repeat(2000)}`;
    const m = montrerModification('c', avant, apres);
    expect(m.phrase).toBeUndefined();
    expect(m.champ.avant).toBe(`${coupes(1900)}${'a'.repeat(100)}${'x'.repeat(1000)}${'s'.repeat(100)}${coupes(1900)}`);
  });

  it('V3 : un écart de 1 001 caractères : son début, la coupe, et une phrase qui compte le plus grand des deux côtés (F8)', () => {
    const avant = `${'a'.repeat(2000)}${'x'.repeat(1001)}${'s'.repeat(2000)}`;
    const apres = `${'a'.repeat(2000)}yyyyy${'s'.repeat(2000)}`;
    expect(montrerModification('c', avant, apres)).toEqual({
      champ: {
        champ: 'c',
        avant: `${coupes(1900)}${'a'.repeat(100)}${'x'.repeat(1000)}${'x'.repeat(1)}${'s'.repeat(99)}${coupes(1901)}`,
        apres: `${coupes(1900)}${'a'.repeat(100)}yyyyy${'s'.repeat(100)}${coupes(1900)}`,
        coupe: { avant: [1900, 1901], apres: [1900, 1900] },
      },
      phrase: 'champ c : un écart de 1001 caractères, trop long pour se montrer en entier',
    });
  });

  it('V3 : le plus grand écart peut être du côté « après »', () => {
    const avant = `${'a'.repeat(3500)}x`;
    const apres = `${'a'.repeat(3500)}${'y'.repeat(1200)}`;
    expect(montrerModification('c', avant, apres).phrase).toBe('champ c : un écart de 1200 caractères, trop long pour se montrer en entier');
  });

  it('V3 : un champ qui apparaît, trop long : son côté absent le reste, et la phrase compte sa longueur', () => {
    const apres = 'z'.repeat(3001);
    const m = montrerModification('c', undefined, apres);
    expect('avant' in m.champ).toBe(false);
    expect(m.champ.coupe).toEqual({ avant: [0, 0], apres: [0, 1901] });
    expect(m.phrase).toBe('champ c : un écart de 3001 caractères, trop long pour se montrer en entier');
  });

  it('V3 : un champ qui disparaît, trop long : son côté « après » reste absent', () => {
    const m = montrerModification('c', 'z'.repeat(3001), undefined);
    expect('apres' in m.champ).toBe(false);
    expect(m.champ.coupe).toEqual({ avant: [0, 1901], apres: [0, 0] });
  });

  it('V3 : un texte devenu tableau de même forme n’a aucun écart visible : pas de bouton (écart au plan, cas manquant)', () => {
    const tableau = Array.from({ length: 1000 }, () => 12345);
    const texte = JSON.stringify(tableau);
    const m = montrerModification('c', texte, tableau);
    expect(m.phrase).toBe('champ c : sa valeur change de nature (texte ou non), ce que l’extrait ne montre pas');
  });

  it('une valeur non textuelle au-delà de 3 000 caractères se compare sur sa forme canonique', () => {
    const avant = Array.from({ length: 1000 }, () => 12345);
    const apres = [...avant.slice(0, 999), 54321];
    const m = montrerModification('c', avant, apres);
    expect(m.phrase).toBeUndefined();
    expect(m.champ.coupe).toEqual({ avant: [5895, 0], apres: [5895, 0] });
    expect(m.champ.apres).toBe(`${coupes(5895)}345,${'12345,'.repeat(16)}54321]`);
  });
});

describe('T-VALEUR : un ajout ou un retrait', () => {
  it('V4 : 3 000 caractères se montrent entiers, du côté demandé', () => {
    const x = 'a'.repeat(3000);
    expect(montrerSeul('c', 'apres', x)).toEqual({ champ: 'c', apres: x });
    expect(montrerSeul('c', 'avant', x)).toEqual({ champ: 'c', avant: x });
  });

  it('V4 : une valeur non textuelle garde son type', () => {
    expect(montrerSeul('c', 'apres', { a: 1 })).toEqual({ champ: 'c', apres: { a: 1 } });
  });

  it('V5 : 3 001 caractères : tête et fin de 500, et ce qui est coupé au milieu', () => {
    const x = `${'a'.repeat(500)}${'m'.repeat(2001)}${'z'.repeat(500)}`;
    expect(montrerSeul('c', 'apres', x)).toEqual({ champ: 'c', apres: `${'a'.repeat(500)}${coupes(2001)}${'z'.repeat(500)}`, coupe: { milieu: 2001 } });
  });

  it('V5 : une valeur non textuelle se coupe sur sa forme canonique', () => {
    const x = Array.from({ length: 1000 }, () => 12345);
    const m = montrerSeul('c', 'avant', x);
    expect(m.coupe).toEqual({ milieu: 5001 });
    expect((m.avant as string).startsWith('[12345,12345,')).toBe(true);
    expect((m.avant as string).endsWith(',12345]')).toBe(true);
  });
});

describe('T-VALEUR : une coupe ne sépare jamais une paire de substituts', () => {
  it('le début commun s’arrête avant une paire dont seul le bas change', () => {
    const m = montrerModification('c', `${'a'.repeat(3500)}😀${'b'.repeat(10)}`, `${'a'.repeat(3500)}😁${'b'.repeat(10)}`);
    expect(m.champ.avant).toBe(`${coupes(3400)}${'a'.repeat(100)}😀${'b'.repeat(10)}`);
    expect(m.champ.apres).toBe(`${coupes(3400)}${'a'.repeat(100)}😁${'b'.repeat(10)}`);
  });

  it('la fin commune s’arrête après une paire dont seul le haut change', () => {
    const m = montrerModification('c', `${'a'.repeat(3500)}\u{1F600}${'b'.repeat(10)}`, `${'a'.repeat(3500)}\u{1F200}${'b'.repeat(10)}`);
    expect(m.champ.avant).toBe(`${coupes(3400)}${'a'.repeat(100)}\u{1F600}${'b'.repeat(10)}`);
    expect(m.champ.apres).toBe(`${coupes(3400)}${'a'.repeat(100)}\u{1F200}${'b'.repeat(10)}`);
  });

  it('la moitié basse commune de deux caractères différents compte dans l’écart (1 001, pas 1 000)', () => {
    const m = montrerModification('c', `${'a'.repeat(3500)}${'x'.repeat(999)}\u{1F600}b`, `${'a'.repeat(3500)}${'y'.repeat(999)}\u{1F200}b`);
    expect(m.phrase).toBe('champ c : un écart de 1001 caractères, trop long pour se montrer en entier');
  });

  it('un bord de fenêtre tombé dans une paire la garde entière ou la laisse entière', () => {
    const gauche = `${'a'.repeat(3400)}😀${'a'.repeat(99)}`;
    const avant = `${gauche}X${'b'.repeat(99)}😀${'c'.repeat(3000)}`;
    const apres = `${gauche}Y${'b'.repeat(99)}😀${'c'.repeat(3000)}`;
    const m = montrerModification('c', avant, apres);
    expect(m.champ.avant).not.toMatch(DEMI);
    expect(m.champ.apres).not.toMatch(DEMI);
    expect(m.champ.coupe).toEqual({ avant: [3400, 3002], apres: [3400, 3002] });
  });

  it('V5 : une tête et une fin tombées dans une paire', () => {
    const x = `${'a'.repeat(499)}😀${'m'.repeat(3000)}😀${'z'.repeat(499)}`;
    const m = montrerSeul('c', 'apres', x);
    expect(m.apres).not.toMatch(DEMI);
    expect(m.apres).toBe(`${'a'.repeat(499)}${coupes(3002)}😀${'z'.repeat(499)}`);
    expect(m.coupe).toEqual({ milieu: 3002 });
  });
});
