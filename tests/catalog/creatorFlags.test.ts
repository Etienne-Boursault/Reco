/**
 * La règle unique de lecture des créateurs signalés (`src/lib/catalog/creatorFlags.ts`, PR-SIGNALEMENTS, SIG-D4 et D6),
 * jouée sur la table que Python joue aussi (`tests/test_creator_flags.py`). Noms inventés ; attendus en dur (F6).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { lireSignalements, normalizeName, signalementPour, validerSignalements } from '../../src/lib/catalog/creatorFlags';
import table from '../fixtures/creator-flags-cas.json';

const dossier = mkdtempSync(join(tmpdir(), 'signalements-'));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

function ecrire(nom: string, contenu: string | Uint8Array): string {
  const chemin = join(dossier, nom);
  writeFileSync(chemin, contenu);
  return chemin;
}

describe('normalizeName : la table commune', () => {
  it.each(table.noms)('$cas', ({ nom, attendu }) => {
    expect(normalizeName(nom)).toBe(attendu);
  });
});

describe('signalementPour', () => {
  const lu = validerSignalements(table.exemple);
  if (!lu.ok) throw new Error(lu.problemes.join(' ; '));

  it.each(table.recherches)('« $nom » → entrée $entree', ({ nom, entree }) => {
    expect(signalementPour(lu.index, nom)).toBe(entree === null ? null : table.exemple.flags[entree - 1]);
  });

  it('sans créateur : aucun signalement', () => {
    expect([signalementPour(lu.index, null), signalementPour(lu.index, undefined)]).toEqual([null, null]);
  });
});

describe('validerSignalements : un fichier faux est refusé en entier', () => {
  it.each(table.fautifs)('$cas', ({ contenu, problemes }) => {
    expect(validerSignalements(contenu)).toEqual({ ok: false, problemes });
  });
});

describe('lireSignalements', () => {
  it('un fichier juste est lu', () => {
    const lu = lireSignalements(ecrire('juste.json', JSON.stringify(table.exemple)));
    expect(lu.ok && signalementPour(lu.index, 'Rosalie Fictive')?.severity).toBe('condamnation');
  });

  it('fichier absent : refusé, avec la cause', () => {
    expect(lireSignalements(join(dossier, 'absent.json'))).toEqual({ ok: false, problemes: ['fichier absent ou illisible (ENOENT)'] });
  });

  it('un dossier à la place du fichier : refusé', () => {
    const chemin = join(dossier, 'dossier.json');
    mkdirSync(chemin);
    expect(lireSignalements(chemin)).toEqual({ ok: false, problemes: ['fichier absent ou illisible (EISDIR)'] });
  });

  it.each(table.illisibles)('$cas : refusé, sans recopier le contenu', ({ cas, texte }) => {
    expect(lireSignalements(ecrire(`${cas}.json`, texte))).toEqual({
      ok: false,
      problemes: ['fichier absent ou illisible (JSON invalide)'],
    });
  });

  it('un fichier qui n’est pas en UTF-8 : refusé, jamais une situation abîmée', () => {
    const latin1 = Buffer.from(JSON.stringify(table.exemple), 'latin1');
    expect(lireSignalements(ecrire('latin1.json', latin1))).toEqual({
      ok: false,
      problemes: ['fichier absent ou illisible (ERR_ENCODING_INVALID_ENCODED_DATA)'],
    });
  });
});
