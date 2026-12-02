/**
 * Tests de `src/lib/bord/lecture.ts` : ce que les pages `/bord` lisent.
 * Racine toujours jetable : le vrai `tools/output/bord-site/` n'est jamais touché.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ONGLETS_BORD, lireTableau, ongletDe } from '../../src/lib/bord/lecture';

const temoin = JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8'));
const GENERE = new Date(temoin.genere);
const DEUX_H_TRENTE = 9_000_000;
let racine: string;

const dossier = () => path.join(racine, 'tools', 'output', 'bord-site');
const ecrire = (nom: string, texte: string) => {
  mkdirSync(dossier(), { recursive: true });
  writeFileSync(path.join(dossier(), nom), texte, 'utf8');
};

beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), 'reco-lecture-'));
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

describe('lireTableau : le résumé', () => {
  it('dit « inconnu » quand rien n’a encore été reçu, jamais vide', () => {
    expect(lireTableau(racine).resume).toEqual({ etat: 'inconnu', raison: 'absent' });
  });

  it('dit « inconnu » quand le fichier est illisible ou ne passe plus la validation', () => {
    ecrire('resume.json', '{ pas du json');
    expect(lireTableau(racine).resume).toEqual({ etat: 'inconnu', raison: 'illisible' });
    ecrire('resume.json', JSON.stringify({ ...temoin, version: 99 }));
    expect(lireTableau(racine).resume).toEqual({ etat: 'inconnu', raison: 'illisible' });
  });

  it('rend le résumé reçu, frais au bout de 2 h 30 pile, périmé après', () => {
    ecrire('resume.json', JSON.stringify(temoin));
    const frais = lireTableau(racine, new Date(GENERE.getTime() + DEUX_H_TRENTE)).resume;
    expect(frais).toMatchObject({ etat: 'recu', genere: temoin.genere, perime: false });
    const perime = lireTableau(racine, new Date(GENERE.getTime() + DEUX_H_TRENTE + 1)).resume;
    expect(perime).toMatchObject({ etat: 'recu', perime: true });
  });

  it('ne dit pas périmé un résumé daté du futur (horloge déréglée)', () => {
    ecrire('resume.json', JSON.stringify(temoin));
    expect(lireTableau(racine, new Date(GENERE.getTime() - 3_600_000)).resume).toMatchObject({ perime: false });
  });
});

describe('lireTableau : les clics', () => {
  it('liste vide quand le fichier est absent', () => {
    expect(lireTableau(racine).actions).toEqual({ etat: 'ok', actions: [] });
  });

  it('dit « inconnu » quand actions.json est illisible, sans le réécrire', () => {
    ecrire('actions.json', 'illisible');
    expect(lireTableau(racine).actions).toEqual({ etat: 'inconnu' });
    expect(readFileSync(path.join(dossier(), 'actions.json'), 'utf8')).toBe('illisible');
  });
});

describe('les onglets', () => {
  it('sont cinq, dans l’ordre, aux adresses des clics', () => {
    expect(ONGLETS_BORD.map((o) => o.chemin)).toEqual([
      '/bord', '/bord/audience', '/bord/a-faire', '/bord/episode', '/bord/coulisses',
    ]);
  });

  it('se retrouvent par leur adresse, et pas autrement', () => {
    expect(ongletDe(undefined)?.cle).toBe('general');
    expect(ongletDe('a-faire')?.cle).toBe('a-faire');
    expect(ongletDe('nimporte')).toBeNull();
    expect(ongletDe('audience/x')).toBeNull();
    expect(ongletDe('__proto__')).toBeNull();
  });
});
