/**
 * 26/11/2026, vu en production : l'amorçage lancé dans un tour (`entree.sh` tient L3 sur 7 et L1 sur 9, pose
 * `RECO_TOUR_VERROU=1`) était refusé par la garde G4 de `tools/garde_ecriture.py`, parce que le fils de
 * `verrouDeLaChaine` n'héritait ni de 7 ni de 9. Ici le lancement est observé par un `spawn` injecté (aucun fils n'est
 * lancé), et le test de `optionsDescripteursDuTour` lui-même est dans `tests/publieur/ecrivainPython.test.ts` (F2).
 */
import type { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { verrouDeLaChaine } from '../../scripts/amorcer-ecriture.ts';
import { RefusAmorcage } from '../../scripts/amorcer-lecture.ts';

/** Ce que le verrou demande à `spawn`, puis le refus « Python ne se lance pas » (un fils sans `pid`). */
function stdioDuFils(env: Record<string, string>, fichier: (fd: number) => boolean): unknown {
  let vu: unknown;
  const faux = ((_c: string, _a: string[], options: { stdio: unknown }) => {
    vu = options.stdio;
    return { pid: undefined, on: () => undefined, kill: () => undefined };
  }) as unknown as typeof spawn;
  expect(() => verrouDeLaChaine({ env, spawn: faux, fichier })()).toThrow(RefusAmorcage);
  return vu;
}

describe('le fils du verrou de la chaîne reçoit les verrous du tour', () => {
  it('dans un tour (RECO_TOUR_VERROU=1, 7 et 9 ordinaires) : 7 et 9 passent, stdin en tube, stdout et stderr ignorés', () => {
    expect(stdioDuFils({ RECO_TOUR_VERROU: '1' }, () => true)).toEqual(['pipe', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', 7, 'ignore', 9]);
  });

  it('sans la variable (7 et 9 ordinaires, ceux d’un Node hors tour) : le lancement d’avant, sans 7 ni 9', () => {
    expect(stdioDuFils({}, () => true)).toEqual(['pipe', 'ignore', 'ignore']);
  });
});
