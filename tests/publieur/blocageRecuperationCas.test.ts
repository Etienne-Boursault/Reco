/**
 * TOUR-20 (PR-ATELIER, tranche C1b, plan du 25/11/2026, remarque 26 ; F2) : `blocagePresent` joue la table de cas que le tour de la
 * V2 (`deploy/venus-v2/tour-v2.sh`) joue aussi, côté shell, dans `tests/test_atelier_tour.py` : un fichier, un dossier ou un lien
 * cassé nommé `RECUPERATION-EN-ATTENTE` comptent ; un autre nom, non. Une règle écrite deux fois (ici et dans le shell) ne se
 * corrige plus d'un seul côté sans qu'un des deux tests rougisse. Sans base de test.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blocagePresent } from '../../src/publieur/dossier.ts';

interface Cas {
  cas: string;
  entrees: { nom: string; genre: 'fichier' | 'dossier' | 'lien-casse' }[];
  present: boolean;
}
const CAS = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/publieur/blocage-recuperation-cas.json'), 'utf8')) as Cas[];

let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'blocage-cas-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

describe('TOUR-20 : la table du blocage de récupération', () => {
  it.each(CAS)('$cas', (c) => {
    for (const e of c.entrees) {
      if (e.genre === 'dossier') mkdirSync(join(d, e.nom));
      else if (e.genre === 'fichier') writeFileSync(join(d, e.nom), '');
      else symlinkSync(join(d, 'n-existe-pas'), join(d, e.nom), 'junction'); // une jonction sous Windows, sans droit particulier
    }
    expect(blocagePresent(d).includes('RECUPERATION-EN-ATTENTE')).toBe(c.present);
  });
});
