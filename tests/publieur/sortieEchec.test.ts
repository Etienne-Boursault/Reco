/**
 * Une ligne de sortie qui ne se juge pas (PR-07b-3, revue 1, T1-1) : sous `RECO_PUBLICATION_SORTIE=json`, si `ligneDe` lève
 * (un code hors de 0 à 3, comme le 4 de `recuperer`), le code de sortie reste celui de la commande, la sortie standard ne
 * reçoit rien, et la sortie d'erreur dit pourquoi ; l'écoute rend alors 500 `fils` (E9).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { principal } from '../../src/publieur/principal.ts';

vi.mock('../../src/publieur/sortie.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/publieur/sortie.ts')>()),
  ligneDe: () => {
    throw new RangeError('code sans issue');
  },
}));

let racine: string | undefined;
afterEach(() => {
  if (racine !== undefined) rmSync(racine, { recursive: true, force: true });
  racine = undefined;
});

describe('SORTIE-ECHEC : ligneDe lève', () => {
  it('le code de sortie reste celui de la commande, rien sur la sortie standard, une ligne sur la sortie d’erreur', async () => {
    racine = mkdtempSync(join(tmpdir(), 'sortie-echec-'));
    const d = join(racine, 'publication');
    mkdirSync(d);
    writeFileSync(join(d, 'BLOQUE-ECHECS-REMISE'), '');
    const sortie: string[] = [];
    const erreur: string[] = [];
    const env = { RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_VERROU: '1', RECO_PUBLICATION_SORTIE: 'json' };
    const code = await principal(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], { env, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => 0 });
    expect([code, sortie, erreur]).toEqual([0, [], ['[publieur] aucune ligne de sortie pour le code 0 (RangeError) : le code de sortie reste 0']]);
  });
});
