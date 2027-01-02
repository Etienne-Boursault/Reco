/**
 * Le corps du vrai formulaire de `/publier` (PR-07b-R1, R1.1b-3, 23/11 ; L-6). Python rend le formulaire, renvoie ses champs par
 * son vrai code d'envoi et compare le corps en octets à `tests/fixtures/formulaire-publier/` (`test_review_render_publier_journal.py`) ;
 * ici le vrai schéma `ROUTES['/publier'].args` juge ces mêmes fixtures. Les deux moitiés jouent toujours, sans Node côté Python.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/publieur/ecoute.ts';

const DOSSIER = join(import.meta.dirname, '..', 'fixtures', 'formulaire-publier');
const lire = (nom: string): Record<string, unknown> => JSON.parse(readFileSync(join(DOSSIER, nom), 'utf8')) as Record<string, unknown>;
const args = (c: unknown) => ROUTES['/publier']!.args(c);

describe('L-6 : le corps du formulaire rendu passe le vrai schéma de /publier', () => {
  it.each([['corps-zero-ligne.json', '0'], ['corps-une-ligne.json', '1']])('%s : l’argv attendu, le journal en entier', (nom, lignes) => {
    const c = lire(nom);
    expect(args(c)).toEqual(['--lot', c.lot, '--arrivee', c.arrivee, '--journal', lignes, '--resume', c.resume, '--', c.preparation]);
  });

  it('un corps sans journal, ou avec un journal en texte, est refusé', () => {
    const { journal, ...sans } = lire('corps-une-ligne.json');
    expect(journal).toBe(1);
    expect(args(sans)).toBeUndefined();
    expect(args({ ...sans, journal: '1' })).toBeUndefined();
  });
});
