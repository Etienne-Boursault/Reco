/**
 * Les chemins de `liensCommuns.ts` que la fusion n'atteint pas (plan 2c-3,
 * 2c-3a) : `rejetsDe` lit aussi `undefined` et `null` (jumelle de `rejets_de`,
 * jouée en Python par `tests/test_liens_rejets.py`), et `rejetsDesListes` lit
 * des liens qui ne sont pas une liste sans rien en tirer (règle C).
 */
import { describe, expect, it } from 'vitest';
import { rejetsDe, rejetsDesListes } from '../../src/lib/catalog/liensCommuns.ts';

describe('rejetsDe (C2, règle C)', () => {
  it('aucun rejet pour undefined ou null, un ignoré pour une valeur qui n’est pas une liste', () => {
    expect(rejetsDe(undefined)).toEqual({ cles: new Set(), ignores: 0 });
    expect(rejetsDe(null)).toEqual({ cles: new Set(), ignores: 0 });
    expect(rejetsDe('https://www.deezer.com/album/1')).toEqual({ cles: new Set(), ignores: 1 });
  });
  it('chaque entrée qui n’est pas un texte non vide est ignorée', () => {
    expect(rejetsDe(['https://www.deezer.com/fr/album/1', '', 3])).toEqual({ cles: new Set(['https://www.deezer.com/album/1']), ignores: 2 });
  });
});

describe('rejetsDesListes (D18)', () => {
  it('des liens qui ne sont pas une liste ne retirent aucun rejet de la carte', () => {
    const r = rejetsDesListes([{ source: 'a', liens: { url: 'https://www.deezer.com/album/1' }, rejets: ['https://www.deezer.com/fr/album/1'] }]);
    expect(r.parCle).toEqual(new Map([['https://www.deezer.com/album/1', new Set(['a'])]]));
    expect(r.parAdresse).toEqual(new Map([['https://www.deezer.com/fr/album/1', new Set(['a'])]]));
  });
});
