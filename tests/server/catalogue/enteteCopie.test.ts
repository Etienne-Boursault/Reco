/**
 * L'en-tête seul de la copie (PR07-D52, plan PR-07 § 4.2.2) : `lireEnteteCopie`
 * lit le numéro et l'empreinte de la première ligne sans relire l'export ; une
 * copie dont l'en-tête se lit compte par son numéro, même si son export est
 * abîmé. `lireCopie` partage la lecture de l'en-tête (`enTeteDe`, F2) : ses
 * motifs d'en-tête sont les mêmes. `ENVOI_ID` est l'alias de `FORMATS.envoi`
 * (PR07-D47).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { canonique } from '../../../src/lib/catalog/canonique.ts';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import { FORMATS } from '../../../src/lib/catalog/formes.ts';
import { cheminsPublication, ecrireCopie, ENVOI_ID, lireCopie, lireEnteteCopie } from '../../../src/server/catalogue/donneesSite.ts';
import { lignes, SRC } from '../../catalog/lignesFixture.ts';

/** La date d'une copie `v: 2` (PR07-D83) : sans effet sur ce que ces tests jugent. */
const PUBLIE = '2026-11-17T12:00:00.000Z';
const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
function neuf(): { o: { env: Record<string, string> }; copie: string } {
  const dossier = mkdtempSync(join(tmpdir(), 'entete-copie-'));
  dossiers.push(dossier);
  const o = { env: { RECO_DONNEES_DIR: dossier } };
  return { o, copie: cheminsPublication(SRC, o.env).copie };
}
function poser(chemin: string, contenu: Buffer): void {
  mkdirSync(join(chemin, '..'), { recursive: true });
  writeFileSync(chemin, contenu);
}
const E = 'b'.repeat(64);
const copieGz = (entete: Record<string, unknown>, reste: Buffer | string, prefixe = 'copie\t'): Buffer =>
  gzipSync(Buffer.concat([Buffer.from(`${prefixe}${canonique(entete)}\n`, 'utf8'), Buffer.from(reste)]));

describe('D52 : l’en-tête seul de la copie', () => {
  it('D52-1 : une copie écrite par ecrireCopie : son numéro et son empreinte ; absente : absente', async () => {
    const { o } = neuf();
    expect(await lireEnteteCopie(SRC, o)).toEqual({ classe: 'absente' });
    const l = lignes();
    await ecrireCopie(SRC, 41, l, PUBLIE, o);
    expect(await lireEnteteCopie(SRC, o)).toEqual({ classe: 'lue', numero: 41, empreinte: empreinte(l) });
  });

  it('D52-2 : un en-tête lisible à 43 et un export abîmé : l’en-tête est lu à 43, la copie entière est illisible', async () => {
    const { o, copie } = neuf();
    poser(copie, copieGz({ empreinte: E, numero: 43, source: SRC, v: 1 }, 'sources\t{pas du json\n'));
    expect(await lireEnteteCopie(SRC, o)).toEqual({ classe: 'lue', numero: 43, empreinte: E });
    expect((await lireCopie(SRC, o)).classe).toBe('illisible');
  });

  it('D52-3 : l’en-tête se lit dans le début du gzip, sans exiger sa fin (le fichier tronqué après 1 Kio compressé)', async () => {
    const { o, copie } = neuf();
    // Un reste peu compressible, pour que le gzip dépasse de loin 1 Kio.
    const reste = randomBytes(150_000).toString('base64');
    const gz = copieGz({ empreinte: E, numero: 44, source: SRC, v: 1 }, reste);
    expect(gz.length).toBeGreaterThan(50_000);
    poser(copie, gz.subarray(0, 1_024));
    expect(await lireEnteteCopie(SRC, o)).toEqual({ classe: 'lue', numero: 44, empreinte: E });
  });

  it('D52-4 : les en-têtes illisibles, avec les motifs de lireCopie (une seule lecture de l’en-tête, F2)', async () => {
    const cas: [Buffer, string][] = [
      [copieGz({ empreinte: E, numero: 43, source: 'autre', v: 1 }, ''), 'l’en-tête de la copie est celui d’une autre source'],
      [copieGz({ empreinte: E, numero: 43, source: SRC, v: 1 }, '', 'copie '), 'la copie n’a pas de ligne d’en-tête « copie », une tabulation, un JSON'],
      [copieGz({ empreinte: E, numero: 0, source: SRC, v: 1 }, ''), 'l’en-tête de la copie hors de son schéma : numero'],
      [gzipSync(Buffer.from(`copie\t${'x'.repeat(3_000_000)}`)), 'la copie n’a pas de ligne d’en-tête « copie », une tabulation, un JSON'],
    ];
    for (const [gz, motif] of cas) {
      const { o, copie } = neuf();
      poser(copie, gz);
      expect(await lireEnteteCopie(SRC, o)).toEqual({ classe: 'illisible', motif });
      expect(await lireCopie(SRC, o)).toEqual({ classe: 'illisible', motif });
    }
  });

  it('D52-5 : un fichier qui n’est pas du gzip, un dossier à la place du fichier : illisible', async () => {
    const a = neuf();
    poser(a.copie, Buffer.from('pas du gzip'));
    expect(await lireEnteteCopie(SRC, a.o)).toMatchObject({ classe: 'illisible', motif: expect.stringMatching(/^la copie ne se décompresse pas : /) });
    const b = neuf();
    mkdirSync(b.copie, { recursive: true });
    expect(await lireEnteteCopie(SRC, b.o)).toEqual({ classe: 'illisible', motif: 'la copie ne se lit pas (EISDIR)' });
  });

  it('D47 : ENVOI_ID est FORMATS.envoi, la même expression', () => {
    expect(ENVOI_ID).toBe(FORMATS.envoi);
  });
});
