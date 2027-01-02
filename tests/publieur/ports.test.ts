/**
 * PORTS-0 (plan PR-07v § 7.1, PR07v-D48, V2-05) : le seuil de chaque cause, la règle « compter puis
 * alerter au seuil ». Les ports de secours, branchés jusqu'à 07v-4a, sont retirés avec elle : les
 * ports réels (`alertes.jsonl`, `compteurs.json`) se jouent dans `blocages.test.ts` (PORTS-1, ALERT-R).
 */
import { describe, expect, it } from 'vitest';
import { compterEtAlerter, seuil } from '../../src/publieur/ports.ts';
import { portsDeTest } from './portsDeTest.ts';

describe('PORTS-0 : les ports des alertes et des compteurs', () => {
  it('PORTS-0 : horloge et inconnue alertent dès la première ; base, injoignable et modele à la troisième', () => {
    expect(['horloge', 'inconnue', 'base', 'injoignable', 'modele', 'rythme'].map(seuil)).toEqual([1, 1, 3, 3, 3, 3]);
    const p = portsDeTest();
    compterEtAlerter(p, 'horloge', 'l’horloge de venus');
    expect(p.vues).toEqual(['horloge : l’horloge de venus']);
    for (let i = 1; i <= 2; i += 1) compterEtAlerter(p, 'base', `base ${i}`);
    expect(p.vues).toHaveLength(1);
    compterEtAlerter(p, 'base', 'base 3');
    expect(p.vues).toEqual(['horloge : l’horloge de venus', 'base : base 3']);
  });
});
