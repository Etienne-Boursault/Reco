/**
 * La base de test exigée avant la fusion (PR04-D5) et les seuils de
 * couverture (PR04-D36) : plan PR-04, § 3.3 et § 7.1, EXI-1, EXI-2, COV-1.
 *
 * Le premier cas échoue quand `RECO_BDD_TEST_EXIGEE=1` est posée sans base
 * déclarée : `avant-fusion` ne peut donc pas passer en laissant sauter les
 * suites de la base. La preuve sur la suite entière, base arrêtée, se fait une
 * fois à la main et se note dans le compte rendu de 04a.
 */
import { describe, expect, it } from 'vitest';
import { seuilsCouverture } from '../couverture-seuils.ts';
import { creerBaseDeTest, etatBaseDeTest, MESSAGE_INJOIGNABLE } from './base.ts';

describe('PR04-D5 : la base de test, exigée avant la fusion', () => {
  it('EXI-1 : exigée, la base de test est déclarée (sinon les suites de la base seraient sautées)', () => {
    expect(etatBaseDeTest(process.env)).not.toBe('exigee-absente');
  });

  it('EXI-1 : etatBaseDeTest lit les deux variables au moment de l’appel', () => {
    expect(etatBaseDeTest({})).toBe('non-declaree');
    expect(etatBaseDeTest({ RECO_BDD_TEST_EXIGEE: '1' })).toBe('exigee-absente');
    expect(etatBaseDeTest({ RECO_BDD_TEST_EXIGEE: '1', RECO_BDD_TEST_HOTE: '' })).toBe('exigee-absente');
    expect(etatBaseDeTest({ RECO_BDD_TEST_EXIGEE: '0' })).toBe('non-declaree');
    expect(etatBaseDeTest({ RECO_BDD_TEST_HOTE: '127.0.0.1' })).toBe('declaree');
    expect(etatBaseDeTest({ RECO_BDD_TEST_HOTE: '127.0.0.1', RECO_BDD_TEST_EXIGEE: '1' })).toBe('declaree');
    // Le nom de production ne déclare pas une base de test (PR04-D4).
    expect(etatBaseDeTest({ RECO_BDD_HOTE: '127.0.0.1', RECO_BDD_TEST_EXIGEE: '1' })).toBe('exigee-absente');
  });

  it('EXI-2 : une base déclarée mais injoignable n’est pas sautée : la création lève, et dit quoi faire', async () => {
    const env = {
      RECO_BDD_TEST_HOTE: '127.0.0.1', RECO_BDD_TEST_PORT: '1', RECO_BDD_TEST_UTILISATEUR: 'reco_test', RECO_BDD_TEST_MOT_DE_PASSE: 'secret-de-test',
    };
    const e = await creerBaseDeTest(env).catch((x: unknown) => x as Error);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toContain(MESSAGE_INJOIGNABLE);
    expect(e.message).toContain('sh scripts/bdd-test.sh demarrer');
    expect(e.message).not.toContain('secret-de-test');
  });
});

describe('PR04-D36 : les seuils de couverture', () => {
  const CENT = { lines: 100, functions: 100, statements: 100, branches: 100 };

  it('COV-1 : sans base exigée, pas de seuil de 100 % pour src/server/**/*.ts ; le serveur .mjs à 100 % et 95 % partout', () => {
    const s = seuilsCouverture({});
    expect(s['src/server/**/*.ts']).toBeUndefined();
    expect(s['src/server/**/*.mjs']).toEqual(CENT);
    expect(s['src/data/merchants.ts']).toEqual(CENT);
    expect([s.lines, s.functions, s.statements, s.branches]).toEqual([95, 95, 95, 95]);
    expect(seuilsCouverture({ RECO_BDD_TEST_EXIGEE: '0' })['src/server/**/*.ts']).toBeUndefined();
  });

  it('COV-1 : avec la base exigée, src/server/**/*.ts à 100 %, le reste inchangé', () => {
    const s = seuilsCouverture({ RECO_BDD_TEST_EXIGEE: '1' });
    expect(s['src/server/**/*.ts']).toEqual(CENT);
    expect(s['src/server/**/*.mjs']).toEqual(CENT);
    expect(s.branches).toBe(95);
  });

  it('COV-2 (PR07v-D26) : src/publieur/**/*.ts à 100 % avec la base exigée seulement', () => {
    expect(seuilsCouverture({ RECO_BDD_TEST_EXIGEE: '1' })['src/publieur/**/*.ts']).toEqual(CENT);
    expect(seuilsCouverture({})['src/publieur/**/*.ts']).toBeUndefined();
  });

  it('COV-3 (BV-1, T1) : src/lib/bord/**/*.mjs, la porte d’entrée d’une écriture privée, à 100 % avec ou sans base', () => {
    expect(seuilsCouverture({})['src/lib/bord/**/*.mjs']).toEqual(CENT);
    expect(seuilsCouverture({ RECO_BDD_TEST_EXIGEE: '1' })['src/lib/bord/**/*.mjs']).toEqual(CENT);
  });
});
