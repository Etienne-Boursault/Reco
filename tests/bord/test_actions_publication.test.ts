/**
 * Tests de l'état rendu `en-attente-publication` de `src/lib/bord/actions.mjs` (BV-3, T2 ; décision
 * Q4 A du 2026-12-07 : « Supprimer le lien » passe par le registre, la page dit « inscrit au registre,
 * en attente de publication »). Fichier à part : `test_actions.test.ts` est au plafond des 500 lignes.
 * Chaque cas a été vu rouge avant le code (export absent, état refusé), puis vert.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  ETAT_APRES_RENDU,
  acquitter,
  ajouter,
  lire,
  remettre,
  // @ts-expect-error — module `.mjs` sans déclaration de types
} from '../../src/lib/bord/actions.mjs';

const T0 = new Date('2026-12-01T10:00:00Z');
const G0 = new Date('2026-12-01T10:00:00Z');
const G1 = new Date('2026-12-01T10:30:00Z');
let racine: string;

beforeEach(() => { racine = mkdtempSync(path.join(tmpdir(), 'reco-actions-pub-')); });
afterEach(() => rmSync(racine, { recursive: true, force: true }));

describe('ETAT_APRES_RENDU : la seule liste des états que la chaîne rend', () => {
  it('dit en dur ce que devient chaque état rendu', () => {
    expect({ ...ETAT_APRES_RENDU }).toEqual({
      appliquee: 'faite',
      'pr-ouverte': 'faite',
      'en-attente-publication': 'faite',
      refusee: 'echouee',
    });
  });
});

describe('acquitter, état « en-attente-publication »', () => {
  it('passe une action remise à « faite », sans raison', () => {
    const a = ajouter(racine, { type: 'retirer-lien', cible: 'https://exemple.test/mort' }, T0).action;
    remettre(racine, [a.id], T0, G0);

    const r = acquitter(racine, [{ id: a.id, etat: 'en-attente-publication', raison: null }], G1, G1);

    expect(r).toEqual({ ok: true, acquittees: 1 });
    expect(lire(racine).actions[0]).toMatchObject({ etat: 'faite', raison: null, acquittee: G1.toISOString() });
  });

  it('suit la règle des autres états : un rapport qui n\'est pas postérieur à la remise ne change rien', () => {
    const a = ajouter(racine, { type: 'retirer-lien', cible: 'https://exemple.test/mort' }, T0).action;
    remettre(racine, [a.id], T0, G1);

    expect(acquitter(racine, [{ id: a.id, etat: 'en-attente-publication', raison: null }], G1, G1))
      .toEqual({ ok: true, acquittees: 0 });
    expect(lire(racine).actions[0].etat).toBe('demandee');
  });
});
