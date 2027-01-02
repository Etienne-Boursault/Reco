/**
 * La table de cas du filtre de texte du site, et sa fixture (BV-4a, T1, plan § 2 « Les preuves », F1, F13).
 *
 * `tests/fixtures/bord/cas-infra.json` est écrit par le vrai `validerResume` (`_cas_infra.ts`), puis lu par
 * `tests/test_bord_propre.py`, qui exige que `tools/bord_propre.py` laisse passer seulement ce que le site accepte.
 * Ce test garde la fixture fraîche : elle a, à l'octet, ce que le code du site produit maintenant
 * (`RECO_FIXTURES_ECRIRE=1` la réécrit), et chaque attente de la table est vérifiée contre le site.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CAS, COUPES, MAXI, fixture, nombreDeMotifsDuSite, verdictDuSite } from './_cas_infra.ts';

const FIXTURE = new URL('../fixtures/bord/cas-infra.json', import.meta.url);

describe('la table de cas du filtre de texte du site', () => {
  it('chaque cas de motif est refusé par le site comme infrastructure, un cas neutre est accepté', () => {
    for (const c of CAS) {
      if (c.motif !== undefined) expect(verdictDuSite(c.texte), c.nom).toBe('infra');
      if (c.neutre) expect(verdictDuSite(c.texte), c.nom).toBe('accepte');
    }
  });

  it('chaque motif d\'INFRA du site a au moins un cas, et le compte des motifs est celui de la source', () => {
    const n = nombreDeMotifsDuSite();
    expect(n).toBe(11);
    const vus = new Set(CAS.flatMap((c) => (c.motif === undefined ? [] : [c.motif])));
    expect([...vus].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
  });

  it('le site compte des unités UTF-16 : 21 emoji (42 unités) sont refusés, 20 (40 unités) acceptés', () => {
    expect(verdictDuSite('😀'.repeat(21))).toBe('longueur');
    expect(verdictDuSite('😀'.repeat(20))).toBe('accepte');
    expect(verdictDuSite('a'.repeat(41))).toBe('longueur');
  });

  it('chaque coupe attendue est la plus longue qui tient dans `maxi` unités, sans moitié de paire', () => {
    for (const c of COUPES) {
      const attendu = c.attendu ?? '';
      expect(c.texte.startsWith(attendu), c.nom).toBe(true);
      expect(attendu.length, c.nom).toBeLessThanOrEqual(c.maxi);
      if (c.texte.length <= c.maxi) expect(attendu, c.nom).toBe(c.texte);
      else expect(attendu.length, c.nom).toBeGreaterThanOrEqual(c.maxi - 1);
      // Pas de moitié de paire en bout : l'unité suivante, si elle existe, n'est pas le bas d'une paire dont le haut serait gardé.
      const dernier = attendu.charCodeAt(attendu.length - 1);
      const suivant = c.texte.charCodeAt(attendu.length);
      expect(dernier >= 0xd800 && dernier <= 0xdbff && suivant >= 0xdc00 && suivant <= 0xdfff, c.nom).toBe(false);
    }
  });

  it('les coupes de la taille du champ rendent un texte que le site accepte, et le texte entier est refusé', () => {
    for (const c of COUPES.filter((x) => x.maxi === MAXI)) {
      expect(verdictDuSite(c.attendu ?? ''), c.nom).toBe(c.attendu === null ? 'longueur' : 'accepte');
      expect(verdictDuSite(c.texte), c.nom).toBe(c.texte.length > MAXI ? 'longueur' : 'accepte');
    }
  });
});

describe('FIXT-INFRA (F1, F13) : tests/fixtures/bord/cas-infra.json a les octets que produit le code du site', () => {
  it('est à jour', () => {
    const attendu = fixture();
    if (process.env.RECO_FIXTURES_ECRIRE === '1') writeFileSync(FIXTURE, attendu, 'utf8');
    expect(Buffer.from(attendu, 'utf8').equals(readFileSync(FIXTURE))).toBe(true);
  });
});
