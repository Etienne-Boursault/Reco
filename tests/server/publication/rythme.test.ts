/**
 * Le rythme des envois scellés (`03` § 3.3, étape 2 bis ; plan PR-07 § 5.3,
 * RYTHME-1 et RYTHME-3 ; PR07-D21, D78) : au plus 120 requêtes acceptées dans
 * une fenêtre glissante de 60 s, sur une horloge injectée (F15). RYTHME-2, le
 * rythme dans `controlerRequete`, est dans `guichet.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { creerRythme } from '../../../src/server/publication/rythme.ts';

const T0 = Date.parse('2026-11-17T12:00:00.000Z');

describe('RYTHME : la fenêtre glissante de 60 s', () => {
  it('RYTHME-1 : 120 acceptées en 60 s simulées, la 121ᵉ refusée, encore refusée dans la minute d’horloge suivante, de nouveau acceptée 60 s après la première', () => {
    const horloge = { t: T0 };
    const r = creerRythme(() => horloge.t);
    // 120 requêtes de 12:00:30.000 à 12:00:59.750, toutes dans la minute d'horloge 12:00.
    const debut = T0 + 30_000;
    for (let i = 0; i < 120; i++) {
      horloge.t = debut + i * 250;
      expect(r.accepter()).toBe(true);
    }
    horloge.t = Date.parse('2026-11-17T12:00:59.999Z');
    expect(r.accepter()).toBe(false);
    // 12:01:00.500, dans la minute d'horloge suivante, 30,5 s après la première : la fenêtre
    // glissante refuse encore ; une fenêtre fixe par minute aurait remis son compte à zéro.
    horloge.t = Date.parse('2026-11-17T12:01:00.500Z');
    expect(r.accepter()).toBe(false);
    // 12:01:30.000, 60 s après la première : elle sort, une place se libère, une seule.
    horloge.t = Date.parse('2026-11-17T12:01:30.000Z');
    expect(r.accepter()).toBe(true);
    expect(r.accepter()).toBe(false);
  });

  it('RYTHME-3 (D78) : 1 000 refus en 429 ne retardent pas le retour, 60 s après les 120 premières', () => {
    const horloge = { t: T0 };
    const r = creerRythme(() => horloge.t);
    for (let i = 0; i < 120; i++) expect(r.accepter()).toBe(true);
    for (let i = 0; i < 1_000; i++) {
      horloge.t = T0 + 1 + i * 50;
      expect(r.accepter()).toBe(false);
    }
    horloge.t = T0 + 60_000;
    for (let i = 0; i < 120; i++) expect(r.accepter()).toBe(true);
    expect(r.accepter()).toBe(false);
  });
});
