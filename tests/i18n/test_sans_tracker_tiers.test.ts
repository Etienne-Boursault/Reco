/**
 * Les cinq textes du catalogue qui disaient « sans tracker » disent « sans tracker
 * tiers » (BV-1, T13 ; commit 868499b2b de la V1) : le site compte désormais ses
 * propres visites (ADR 0052, ADR 0063), il n'a plus le droit de dire qu'il n'a
 * « aucun » tracker. Les attendus sont écrits en dur.
 */
import { describe, expect, it } from 'vitest';
import { fr } from '../../src/i18n/fr';

describe('textes « sans tracker tiers »', () => {
  it.each([
    ['about.subtitle', 'sans tracker tiers, sans Amazon'],
    ['meta.subtitle', 'sans tracker tiers, sans Amazon'],
    ['stats.subtitle', 'sans tracker tiers, calculé build-time'],
    ['stats.subtitle.source', 'sans tracker tiers, calculé build-time'],
    ['stats.privacyNote', 'anonymes — aucun tracker tiers ne court côté visiteur'],
  ] as const)('%s', (cle, attendu) => {
    expect(fr[cle]).toContain(attendu);
  });
});
