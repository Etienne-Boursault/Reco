/**
 * INST-1 et INST-2 (plan PR-06 § 9.1, PR06-D2 et D4) : l'instant
 * d'une page ou d'une projection est celui de la publication servie, lu par
 * une seule fonction (`instantDeLaPublication`), et les pages le prennent du
 * lecteur (`instantDuLecteur`), jamais de l'horloge directement. La garde qui
 * lit les sources est dans `tests/pages/temps.test.ts`.
 *
 * Les attendus sont écrits en dur ; l'horloge est toujours injectée (F15).
 */
import { describe, expect, it, vi } from 'vitest';
import { instantDeLaPublication, instantDuLecteur } from '../../src/lib/temps';

const CHARGE = Date.UTC(2026, 10, 17, 1, 2, 3, 456); // 2026-11-17T01:02:03.456Z
const PUBLIE = '2026-11-16T22:10:00.123Z';
const HORLOGE = () => new Date('2031-02-03T04:05:06.789Z');

describe('INST-1 : instantDeLaPublication, selon l’origine de l’instantané', () => {
  it('base : la date de la publication (publieLe), jamais l’heure du chargement', () => {
    expect(instantDeLaPublication({ origine: 'base', publieLe: PUBLIE, chargeLe: CHARGE })).toBe('2026-11-16T22:10:00.123Z');
  });

  it('base sans publieLe : un défaut du code, qui lève (F4), jamais une date inventée', () => {
    expect(() => instantDeLaPublication({ origine: 'base', publieLe: null, chargeLe: CHARGE })).toThrow(TypeError);
  });

  it('copie v: 1 (sans date) : l’heure du chargement', () => {
    expect(instantDeLaPublication({ origine: 'copie', publieLe: null, chargeLe: CHARGE })).toBe('2026-11-17T01:02:03.456Z');
  });

  it('COPIE-1 (PR07-D16, PR-07-3b) : copie v: 2, la date de son en-tête, jamais l’heure du chargement', () => {
    expect(instantDeLaPublication({ origine: 'copie', publieLe: PUBLIE, chargeLe: CHARGE })).toBe('2026-11-16T22:10:00.123Z');
  });

  it('une origine inconnue lève', () => {
    expect(() => instantDeLaPublication({ origine: 'autre' as never, publieLe: null, chargeLe: CHARGE })).toThrow(TypeError);
  });
});

describe('INST-2 : instantDuLecteur', () => {
  it('un lecteur à instant fixe le rend, quelle que soit l’horloge', () => {
    expect(instantDuLecteur({ instantFixe: () => PUBLIE }, HORLOGE)).toBe('2026-11-16T22:10:00.123Z');
  });

  it('sans instant fixe (un lecteur de test) : l’horloge injectée', () => {
    expect(instantDuLecteur({ instantFixe: () => null }, HORLOGE)).toBe('2031-02-03T04:05:06.789Z');
  });

  it('sans horloge donnée, celle du système (simulée ici)', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2032-01-02T03:04:05.000Z'));
      expect(instantDuLecteur({ instantFixe: () => null })).toBe('2032-01-02T03:04:05.000Z');
    } finally {
      vi.useRealTimers();
    }
  });
});
