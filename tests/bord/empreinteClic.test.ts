/**
 * L'identifiant d'un clic et la forme de sa cible, vus de la chaîne (BV-4b-1, T2, constat 8 du plan, F1, F13).
 *
 * `tests/fixtures/bord/empreintes-clics.json` est écrit par le vrai code du site (`_empreintes_clics.ts`) puis lu par
 * `tests/test_bord_clics.py`, qui compare `empreinte` et `cible_valide` de `tools/bord_clics.py`. Ce test garde la
 * fixture fraîche (`RECO_FIXTURES_ECRIRE=1` la réécrit) et fige ce que la table dit du site.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CIBLES, EMPREINTES, fixture } from './_empreintes_clics.ts';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { empreinte } from '../../src/lib/bord/actions.mjs';

const FIXTURE = new URL('../fixtures/bord/empreintes-clics.json', import.meta.url);

describe('empreinte d\'un clic (exportée d\'actions.mjs)', () => {
  it('rend 16 signes hexadécimaux, et le séparateur distingue « a »+« bc » de « ab »+« c »', () => {
    for (const c of EMPREINTES) expect(empreinte(c.type, c.cible), c.nom).toMatch(/^[0-9a-f]{16}$/);
    const [a, b] = EMPREINTES.filter((c) => c.nom.startsWith('séparateur'));
    expect(empreinte(a.type, a.cible)).not.toBe(empreinte(b.type, b.cible));
  });

  it('la table couvre les deux types admis et un type inconnu', () => {
    expect(new Set(CIBLES.map((c) => c.type))).toEqual(new Set(['youtube-fait', 'retirer-lien', 'autre']));
  });
});

describe('FIXT-CLICS (F1, F13) : tests/fixtures/bord/empreintes-clics.json a les octets que produit le code du site', () => {
  it('est à jour', () => {
    const attendu = fixture();
    if (process.env.RECO_FIXTURES_ECRIRE === '1') writeFileSync(FIXTURE, attendu, 'utf8');
    expect(Buffer.from(attendu, 'utf8').equals(readFileSync(FIXTURE))).toBe(true);
  });
});
