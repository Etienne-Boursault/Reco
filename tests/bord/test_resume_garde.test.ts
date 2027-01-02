/**
 * Tests de `src/lib/bord/resume-garde.mjs` : le dernier résumé reçu de la
 * chaîne (`tools/output/bord-site/resume.json`). Trois états de lecture
 * jamais confondus (`absent`, `ok`, `inconnu`) et une écriture atomique.
 * Toute écriture va dans un dossier temporaire (`_bord_aide.ts`).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminResume, ecrireResume, lireResumeGarde } from '../../src/lib/bord/resume-garde.mjs';
import { racineTemporaire, resumeTemoin } from '../server/_bord_aide';

let racine: string;
beforeEach(() => {
  racine = racineTemporaire();
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const poser = (contenu: string) => {
  mkdirSync(path.dirname(cheminResume(racine)), { recursive: true });
  writeFileSync(cheminResume(racine), contenu);
};

describe('lireResumeGarde', () => {
  it('aucun fichier : `absent`, jamais `inconnu`', () => {
    expect(lireResumeGarde(racine)).toEqual({ etat: 'absent' });
  });

  it('un résumé écrit puis relu : `ok`, revalidé', () => {
    ecrireResume(racine, resumeTemoin());
    const lu = lireResumeGarde(racine);
    expect(lu.etat).toBe('ok');
    expect(lu.resume.genere).toBe(resumeTemoin().genere);
  });

  it.each([
    ['un JSON tronqué', '{ "version": 1, '],
    ['un fichier vide', ''],
    ['une version que le contrat ne connaît plus', JSON.stringify({ ...resumeTemoin(), version: 2 })],
    ['un résumé qui ne passe plus la validation', JSON.stringify({ ...resumeTemoin(), genere: 'hier' })],
  ])('%s : `inconnu`, jamais `absent` ni `ok`', (_nom, contenu) => {
    poser(contenu);
    expect(lireResumeGarde(racine)).toEqual({ etat: 'inconnu' });
  });

  it('une erreur de lecture du système de fichiers (un dossier à la place du fichier) : relancée, ni `inconnu` ni `absent`', () => {
    mkdirSync(cheminResume(racine), { recursive: true });
    expect(() => lireResumeGarde(racine)).toThrow(expect.objectContaining({ code: 'EISDIR', syscall: expect.any(String) }));
  });

  it('un défaut du validateur (une TypeError, pas un refus) remonte : ce n’est pas un fichier illisible', async () => {
    poser(JSON.stringify(resumeTemoin()));
    vi.resetModules();
    vi.doMock('../../src/lib/bord/resume-recu.mjs', () => ({
      validerResume: () => { throw new TypeError('défaut simulé du validateur'); },
    }));
    try {
      // @ts-expect-error — module `.mjs` sans déclaration de types
      const { lireResumeGarde: lire } = await import('../../src/lib/bord/resume-garde.mjs');
      expect(() => lire(racine)).toThrow(TypeError);
    } finally {
      vi.doUnmock('../../src/lib/bord/resume-recu.mjs');
      vi.resetModules();
    }
  });
});

describe('ecrireResume', () => {
  it('crée les dossiers, écrit le JSON avec une fin de ligne, sous la racine donnée, sans `.tmp` restant', () => {
    ecrireResume(racine, resumeTemoin());
    const chemin = cheminResume(racine);
    expect(chemin.startsWith(racine)).toBe(true);
    const texte = readFileSync(chemin, 'utf8');
    expect(texte.endsWith('}\n')).toBe(true);
    expect(JSON.parse(texte).version).toBe(1);
    expect(readdirSync(path.dirname(chemin))).toEqual(['resume.json']);
  });

  it('remplace un résumé existant, même si un `.tmp` d’une coupure précédente traîne', () => {
    poser('{ ancien');
    writeFileSync(`${cheminResume(racine)}.tmp`, 'reste d’une coupure');
    ecrireResume(racine, resumeTemoin());
    expect(lireResumeGarde(racine).etat).toBe('ok');
    expect(existsSync(`${cheminResume(racine)}.tmp`)).toBe(false);
  });

  it('une écriture qui échoue lève, et laisse le résumé gardé intact', () => {
    ecrireResume(racine, resumeTemoin());
    const avant = readFileSync(cheminResume(racine), 'utf8');
    mkdirSync(`${cheminResume(racine)}.tmp`); // le fichier temporaire ne peut plus s'écrire
    expect(() => ecrireResume(racine, resumeTemoin({ genere: '2026-12-05T10:00:00Z' }))).toThrow();
    expect(readFileSync(cheminResume(racine), 'utf8')).toBe(avant);
  });
});
