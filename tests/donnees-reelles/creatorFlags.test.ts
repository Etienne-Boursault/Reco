/**
 * La vraie liste des créateurs signalés (`tools/data/creator-flags.json`) : cas sortis de
 * `tests/catalog/creatorFlags.test.ts` quand le fichier a quitté le dépôt (PR sans données,
 * tranche 11, 1/1/2027). Aucun nom ici : le fichier se parcourt par le rang de ses entrées.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lireSignalements, signalementPour, type CreatorFlag } from '../../src/lib/catalog/creatorFlags';
import { racineDesDonnees } from './racine';

describe('le fichier réel des signalements', () => {
  const chemin = () => join(racineDesDonnees(), 'tools', 'data', 'creator-flags.json');

  it('passe la règle : aucun problème', () => {
    const lu = lireSignalements(chemin());
    expect(lu.ok ? [] : lu.problemes).toEqual([]);
  });

  it('chaque nom déclaré retrouve son entrée', () => {
    const lu = lireSignalements(chemin());
    const reel = JSON.parse(readFileSync(chemin(), 'utf8')) as { flags: CreatorFlag[] };
    const perdus = reel.flags.flatMap((flag, i) => flag.names
      .filter((nom) => !lu.ok || signalementPour(lu.index, nom)?.situation !== flag.situation)
      .map(() => `entrée ${i + 1}`));
    expect(perdus).toEqual([]);
  });
});
