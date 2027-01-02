/**
 * La mémoire des types de `servirVignette` (PR-MENAGE-IMPORT, P-7, 25/11/2026) : une entrée par fichier du dossier de
 * données, remplacée quand sa taille ou sa date change, au lieu d'une entrée par version, jamais retirée. Joué par
 * `servirVignette` seule, en `HEAD` (aucun flux), sur un module neuf : vitest isole chaque fichier de test.
 */
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { servirVignette, tailleDesTypesLus } from '../../../src/server/catalogue/vignettes.mjs';

const dossier = mkdtempSync(join(tmpdir(), 'reco-types-'));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

const NOM = 'yt-AAAAAAAAAAA-mq.jpg';
const SHA = 'a'.repeat(64);
const capture = { courant: { numero: 7, index: { vignettes: new Map([[NOM, SHA]]) } }, precedent: null };

/** Écrit `octets` sous `<dossier>/<SHA>` à la date `s` (secondes), puis sert `NOM` en `HEAD` : le `Content-Type` rendu. */
function servir(octets: Buffer, s: number): string | undefined {
  writeFileSync(join(dossier, SHA), octets);
  utimesSync(join(dossier, SHA), s, s);
  let type: string | undefined;
  const res = { writeHead: (_code: number, entetes: Record<string, string>) => void (type = entetes['Content-Type']), end: () => undefined };
  expect(servirVignette({ method: 'HEAD', url: `/vignettes/${NOM}`, headers: {} }, res, capture, { dossier })).toBe(true);
  return type;
}

describe('servirVignette, TYPES_LUS (P-7)', () => {
  it('un fichier réécrit trois fois, d’une autre taille et d’un autre type : le type suit, une seule entrée', () => {
    expect(servir(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]), 1_700_000_000)).toBe('image/jpeg');
    expect(servir(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2, 2]), 1_700_000_100)).toBe('image/png');
    expect(servir(Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 3, 3, 3]), 1_700_000_200)).toBe('image/webp');
    expect(tailleDesTypesLus()).toBe(1);
  });

  it('même taille (15 octets), autre date et autre type : le type suit encore, toujours une seule entrée', () => {
    expect(servir(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(11, 4)]), 1_700_000_300)).toBe('image/jpeg');
    expect(tailleDesTypesLus()).toBe(1);
  });
});
