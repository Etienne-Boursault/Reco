/**
 * La preuve humaine (plan PR-07b § 1.4, § 3.9 T-PREUVE, § 5.4 PREUVE-T ; PR07b-D14) : `ui` par le jeton de l'écoute,
 * égal au fichier du jeton (la règle de PR07b-D3, `jeton` de `configurationEcoute.ts`) ; `cli` par un terminal. Les
 * lignes P1, P2, P5 et P6 se jouent ici ; P3 et P4 (les 8 caractères) dans `secours.test.ts`, qui joue aussi P5 par la
 * commande (PREUVE-5). Le jeton ne paraît jamais dans un refus.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { preuveHumaine } from '../../src/publieur/preuve.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const AUTRE = 'pDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
let d: string;
let fichier: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'preuve-'));
  fichier = join(d, 'jeton');
  writeFileSync(fichier, `${JETON}\n`);
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

const env = (plus: Record<string, string | undefined>) => ({ RECO_PUBLICATION_JETON_FICHIER: fichier, ...plus });

describe('PREUVE-T : la table T-PREUVE, une ligne par appelant', () => {
  it('P1 : l’écran, par l’écoute (ui, sans terminal, le jeton égal au fichier, fin de ligne retirée) : prouvée', () => {
    expect(preuveHumaine('ui', env({ RECO_PUBLICATION_ECRAN_JETON: JETON }), false)).toBeUndefined();
  });

  it.each([
    ['le jeton absent', {}, /RECO_PUBLICATION_ECRAN_JETON absent/],
    ['un jeton différent', { RECO_PUBLICATION_ECRAN_JETON: AUTRE }, /n’est pas celui du fichier/],
    ['un jeton plus court', { RECO_PUBLICATION_ECRAN_JETON: JETON.slice(0, 42) }, /n’est pas celui du fichier/],
    ['le jeton avec sa fin de ligne', { RECO_PUBLICATION_ECRAN_JETON: `${JETON}\n` }, /n’est pas celui du fichier/],
    ['le fichier illisible', { RECO_PUBLICATION_ECRAN_JETON: JETON, RECO_PUBLICATION_JETON_FICHIER: join(tmpdir(), 'preuve-absent', 'jeton') }, /fichier du jeton : le fichier ne se lit pas \(ENOENT\)/],
    ['la variable du fichier absente', { RECO_PUBLICATION_ECRAN_JETON: JETON, RECO_PUBLICATION_JETON_FICHIER: undefined }, /fichier du jeton : RECO_PUBLICATION_JETON_FICHIER absente/],
    ['le fichier d’un chemin relatif', { RECO_PUBLICATION_ECRAN_JETON: JETON, RECO_PUBLICATION_JETON_FICHIER: 'jeton' }, /fichier du jeton : attendu un chemin absolu/],
  ])('P2, P6 : un appelant qui se dit l’écran, %s : refusé, sans le jeton dans le refus', (_cas, plus: Record<string, string | undefined>, motif) => {
    for (const terminal of [false, true]) {
      const refus = preuveHumaine('ui', env(plus), terminal);
      expect(refus).toMatch(motif);
      expect(refus).toMatch(/^preuve ui : /);
      expect(refus).not.toContain(JETON.slice(0, 8));
      expect(refus).not.toContain(AUTRE.slice(0, 8));
    }
  });

  it('P2 : un fichier mal formé est refusé, même quand le jeton reçu en recopie le contenu', () => {
    writeFileSync(fichier, `${JETON}\n\n`);
    expect(preuveHumaine('ui', env({ RECO_PUBLICATION_ECRAN_JETON: `${JETON}\n\n` }), false)).toMatch(/fichier du jeton : attendu 43 caractères/);
  });

  it('P3, P4 : Étienne, au terminal (cli) : la preuve passe aux 8 caractères, avec ou sans jeton dans l’environnement', () => {
    expect(preuveHumaine('cli', {}, true)).toBeUndefined();
    expect(preuveHumaine('cli', env({ RECO_PUBLICATION_ECRAN_JETON: AUTRE }), true)).toBeUndefined();
  });

  it('P5 : la tâche planifiée (cli, sans terminal) : « un terminal est exigé », même avec le bon jeton', () => {
    expect(preuveHumaine('cli', {}, false)).toMatch(/^preuve cli : un terminal est exigé/);
    expect(preuveHumaine('cli', env({ RECO_PUBLICATION_ECRAN_JETON: JETON }), false)).toMatch(/un terminal est exigé/);
  });
});
