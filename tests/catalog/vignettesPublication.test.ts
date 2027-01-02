/**
 * Les règles partagées des vignettes (PR-10, tranche 1 ; PR10-D1, PR10-D7,
 * 24/11/2026) : le format fermé du nom, le type lu dans les octets
 * (`formatVignettes.mjs`) et l'index « un nom, un SHA-256 »
 * (`vignettesPublication.ts`). Les vraies vignettes se jugent dans
 * `tests/donnees-reelles/` (31/12/2026).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FORMAT_NOM_VIGNETTE, indexDesVignettes, typeImage, vignettesDuCorps } from '../../src/lib/catalog/vignettesPublication.ts';
import { episodeL, lignes, vignette } from './lignesFixture.ts';
import { specificateursDe } from './specificateurs.ts';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('FORMAT_NOM_VIGNETTE (PR10-D1)', () => {
  it.each([
    ['un chemin', '../x.jpg'],
    ['un identifiant YouTube de 3 caractères', 'yt-abc-mq.jpg'],
    ['un identifiant YouTube de 12 caractères', 'yt-abcdefghijkl-mq.jpg'],
    ['une extension hors liste', 'ep-0123456789ab.gif'],
    ['des majuscules', 'YT-abcdefghijk-mq.jpg'],
    ['une fin de ligne après le nom', 'yt-abcdefghijk-mq.jpg\n'],
    ['un préfixe avant le nom', 'x/yt-abcdefghijk-mq.jpg'],
    ['une taille hors liste', 'yt-abcdefghijk-sd.jpg'],
  ])('refuse %s', (_, nom) => {
    expect(FORMAT_NOM_VIGNETTE.test(nom)).toBe(false);
  });

  it('admet les deux formes, YouTube et ep-', () => {
    expect(['yt-a_b-C1d2E3f-hq.jpg', 'ep-0123456789ab.jpeg', 'ep-0123456789ab.webp'].every((n) => FORMAT_NOM_VIGNETTE.test(n))).toBe(true);
  });
});

describe('typeImage (PR10-D3, la signature reprise de vignettesCatalogue)', () => {
  const de = (...parts: (string | number[])[]) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));

  it('reconnaît JPEG, PNG et WebP, dont la vignette d’exemple', () => {
    expect(typeImage(de([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(typeImage(de(PNG, [0]))).toBe('png');
    expect(typeImage(de('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe('webp');
    expect(typeImage(readFileSync('tests/fixtures/vignettes-exemple/ep-a9cca5f09ee2.webp'))).toBe('webp');
  });

  it.each([
    ['une vignette en JSON', Buffer.from('{}')],
    ['un corps vide', Buffer.alloc(0)],
    ['un RIFF sans WEBP', de('RIFF', [1, 2, 3, 4], 'WAVEfmt ')],
    ['les 7 premiers octets d’une signature PNG', de(PNG.slice(0, 7))],
    ['deux octets de JPEG', de([0xff, 0xd8])],
  ])('refuse %s', (_, octets) => {
    expect(typeImage(octets)).toBeUndefined();
  });
});

describe('formatVignettes.mjs, lu par serveur.mjs (ENV-2)', () => {
  it('n’importe que des modules node:', () => {
    const imports = specificateursDe(readFileSync('src/lib/catalog/formatVignettes.mjs', 'utf8'));
    expect(imports.filter((s) => !s.startsWith('node:'))).toEqual([]);
  });
});

describe('indexDesVignettes (PR10-D7)', () => {
  const avec = (...vs: [string, string, string][]) => lignes({ episodes: vs.map(([g, nom, c]) => episodeL(g, { vignettes: { mq: vignette(nom, c) } })) });

  it('deux noms pour un même SHA-256 : deux entrées, aucun ambigu', () => {
    const lu = indexDesVignettes(avec(['e1', 'a.jpg', '1'], ['e2', 'b.jpg', '1'], ['e3', 'a.jpg', '1']));
    expect([...lu.index]).toEqual([['a.jpg', '1'.repeat(64)], ['b.jpg', '1'.repeat(64)]]);
    expect(lu.ambigus).toEqual([]);
  });

  it('un nom pour deux SHA-256 : un ambigu, hors de l’index, avec ses épisodes', () => {
    const lu = indexDesVignettes(avec(['e1', 'a.jpg', '1'], ['e2', 'a.jpg', '2'], ['e3', 'b.jpg', '3']));
    expect([...lu.index]).toEqual([['b.jpg', '3'.repeat(64)]]);
    expect(lu.ambigus).toEqual([{ nom: 'a.jpg', shas: ['1'.repeat(64), '2'.repeat(64)], guids: ['e1', 'e2'] }]);
  });

  it('lit mq et hq, et ignore un épisode sans vignettes', () => {
    const e = episodeL('e1', { vignettes: { mq: vignette('m.jpg', '4'), hq: vignette('h.jpg', '5') } });
    expect([...indexDesVignettes(lignes({ episodes: [e, episodeL('e2')] })).index.keys()]).toEqual(['m.jpg', 'h.jpg']);
  });
});

describe('vignettesDuCorps (PR10-D6) : ce que l’étape 0 du site lit', () => {
  const mq = (g: string, nom: string, c: string) => episodeL(g, { vignettes: { mq: vignette(nom, c) } });

  it('un lot : les seuls épisodes posés ; une ligne retirée, une autre table, un épisode laissé tel quel ne sont pas lus', () => {
    const corps = {
      type: 'lot' as const,
      changements: [
        { table: 'episodes' as const, op: 'retirer' as const, cle: 'e2' },
        { table: 'oeuvres' as const, op: 'poser' as const, donnees: { id: 'a', title: 'A', types: ['film'] } },
        { table: 'episodes' as const, op: 'poser' as const, donnees: mq('e1', 'a.jpg', '1') },
      ],
    };
    expect(vignettesDuCorps(corps)).toEqual([{ nom: 'a.jpg', sha256: '1'.repeat(64) }]);
  });

  it('un complet : toutes ses lignes, chaque paire (nom, SHA-256) une fois, un nom ambigu sous ses deux SHA-256', () => {
    const e3 = episodeL('e3', { vignettes: { mq: vignette('a.jpg', '1'), hq: vignette('h.jpg', '3') } });
    const corps = { type: 'complet' as const, lignes: lignes({ episodes: [mq('e1', 'a.jpg', '1'), mq('e2', 'a.jpg', '2'), e3, episodeL('e4')] }) };
    expect(vignettesDuCorps(corps)).toEqual([
      { nom: 'a.jpg', sha256: '1'.repeat(64) }, { nom: 'a.jpg', sha256: '2'.repeat(64) }, { nom: 'h.jpg', sha256: '3'.repeat(64) },
    ]);
  });
});
