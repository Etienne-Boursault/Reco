/**
 * Tests de `src/lib/bord/ecriture.mjs` : l'écriture atomique de `actions.json`
 * et de `resume.json` fait `fsync` AVANT le renommage (sinon une coupure de
 * courant peut laisser un fichier du bon nom mais vide). On espionne `node:fs`
 * pour relever l'ordre des appels ; le contenu écrit reste vérifié sur disque.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { ajouter, cheminActions } from '../../src/lib/bord/actions.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { ecrireAtomique } from '../../src/lib/bord/ecriture.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminResume, ecrireResume } from '../../src/lib/bord/resume-garde.mjs';
import { resumeTemoin } from '../server/_bord_aide';

const appels = vi.hoisted(() => [] as string[]);
vi.mock('node:fs', async (importOriginal) => {
  const reel = await importOriginal<typeof import('node:fs')>();
  const noter = <A extends unknown[], R>(nom: string, f: (...a: A) => R) => (...a: A): R => {
    appels.push(nom);
    return f(...a);
  };
  return { ...reel, default: reel, fsyncSync: noter('fsync', reel.fsyncSync), renameSync: noter('rename', reel.renameSync) };
});

let racine: string;
beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), 'reco-ecriture-'));
  appels.length = 0;
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

describe('ecrireAtomique', () => {
  it('écrit le texte, force les données sur le disque, puis renomme : jamais de `.tmp` restant', () => {
    const chemin = path.join(racine, 'sous', 'dossier', 'fichier.json');

    ecrireAtomique(chemin, '{"a":1}\n');

    expect(readFileSync(chemin, 'utf8')).toBe('{"a":1}\n');
    expect(appels).toEqual(['fsync', 'rename']);
    expect(readdirSync(path.dirname(chemin))).toEqual(['fichier.json']);
  });
});

describe('les deux fichiers du tableau de bord passent par elle', () => {
  it('actions.json : `fsync` puis renommage', () => {
    expect(ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, new Date('2026-12-07T10:00:00Z')).ok).toBe(true);

    expect(appels).toEqual(['fsync', 'rename']);
    expect(JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions).toHaveLength(1);
  });

  it('resume.json : `fsync` puis renommage', () => {
    ecrireResume(racine, resumeTemoin());

    expect(appels).toEqual(['fsync', 'rename']);
    expect(JSON.parse(readFileSync(cheminResume(racine), 'utf8')).version).toBe(1);
  });
});
