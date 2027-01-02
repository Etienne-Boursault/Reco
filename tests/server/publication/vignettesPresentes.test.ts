/**
 * `absentes` (plan PR-10 § 6.1, tranche 6 ; PR10-D6, 24/11/2026) : les vignettes désignées qui
 * manquent au dossier du site, ou qu'il a abîmées, `nombre` exact, `ABSENTES_MAX` listées au plus,
 * triées par nom. `vignetteIntegre` elle-même : `depot.test.ts` (VIGN-I1) ; ici, sa ligne de journal dite une fois
 * par SHA-256 et par code (PR-MENAGE-IMPORT, P-6, 25/11/2026).
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { absentes, vignetteIntegre } from '../../../src/server/publication/vignettesPresentes.ts';

const jpeg = (octet: number): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, octet)]);
const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

let dossier = '';
afterEach(() => rmSync(dossier, { recursive: true, force: true }));
/** Un journal qui se tait, pour les cas où il n'a rien à dire. */
const SANS = { info: () => undefined };
const neuf = (): string => (dossier = mkdtempSync(join(tmpdir(), 'absentes-')));

describe('absentes (PR10-D6)', () => {
  it('le fichier présent et intègre ne manque pas ; un absent, et un présent d’un autre SHA-256, sont listés', async () => {
    const d = neuf();
    const bon = jpeg(1);
    writeFileSync(join(d, sha(bon)), bon);
    const faux = 'f'.repeat(64);
    writeFileSync(join(d, faux), jpeg(2));
    const designees = [
      { nom: 'yt-aaaaaaaaaaa-hq.jpg', sha256: 'a'.repeat(64) },
      { nom: 'yt-bbbbbbbbbbb-mq.jpg', sha256: sha(bon) },
      { nom: 'yt-ccccccccccc-mq.jpg', sha256: faux },
    ];
    expect(await absentes(designees, d, SANS)).toEqual({
      nombre: 2,
      absentes: [{ nom: 'yt-aaaaaaaaaaa-hq.jpg', sha256: 'a'.repeat(64) }, { nom: 'yt-ccccccccccc-mq.jpg', sha256: faux }],
    });
  });

  it('rien de désigné, ou tout présent : nombre 0, liste vide', async () => {
    const d = neuf();
    const bon = jpeg(3);
    writeFileSync(join(d, sha(bon)), bon);
    expect(await absentes([], d, SANS)).toEqual({ nombre: 0, absentes: [] });
    expect(await absentes([{ nom: 'yt-ddddddddddd-mq.jpg', sha256: sha(bon) }, { nom: 'ep-0123456789ab.jpg', sha256: sha(bon) }], d, SANS)).toEqual({ nombre: 0, absentes: [] });
  });

  it('501 absentes, désignées dans le désordre : nombre 501, les 500 premières par nom', async () => {
    const d = neuf();
    const noms = Array.from({ length: 501 }, (_, i) => `ep-${String(i).padStart(12, '0')}.jpg`);
    const designees = [...noms].reverse().map((nom) => ({ nom, sha256: sha(nom) }));
    const r = await absentes(designees, d, SANS);
    expect(r.nombre).toBe(501);
    expect(r.absentes.map((a) => a.nom)).toEqual(noms.slice(0, 500));
    expect(r.absentes[0]).toEqual({ nom: 'ep-000000000000.jpg', sha256: sha('ep-000000000000.jpg') });
  });

  it('deux noms pour un même fichier absent : les deux listés ; un nom sous deux SHA-256 absents : rangé par SHA-256', async () => {
    const d = neuf();
    const e = 'e'.repeat(64);
    const r = await absentes([{ nom: 'yt-eeeeeeeeeee-mq.jpg', sha256: e }, { nom: 'yt-eeeeeeeeeee-hq.jpg', sha256: e }, { nom: 'yt-eeeeeeeeeee-hq.jpg', sha256: 'd'.repeat(64) }], d, SANS);
    expect(r).toEqual({
      nombre: 3,
      absentes: [{ nom: 'yt-eeeeeeeeeee-hq.jpg', sha256: 'd'.repeat(64) }, { nom: 'yt-eeeeeeeeeee-hq.jpg', sha256: e }, { nom: 'yt-eeeeeeeeeee-mq.jpg', sha256: e }],
    });
  });
  it('R1.3 : un dossier au nom d’un SHA-256 (EISDIR) : listé absent sans lever, le journal dit le nom court et le code ; l’ENOENT ne dit rien', async () => {
    const d = neuf();
    const bon = jpeg(4);
    writeFileSync(join(d, sha(bon)), bon);
    mkdirSync(join(d, 'f'.repeat(64)));
    const lignes: string[] = [];
    const r = await absentes([{ nom: 'yt-bbbbbbbbbbb-mq.jpg', sha256: sha(bon) }, { nom: 'yt-ccccccccccc-mq.jpg', sha256: 'f'.repeat(64) }, { nom: 'yt-aaaaaaaaaaa-hq.jpg', sha256: 'a'.repeat(64) }], d, { info: (m) => lignes.push(m) });
    expect(r).toEqual({ nombre: 2, absentes: [{ nom: 'yt-aaaaaaaaaaa-hq.jpg', sha256: 'a'.repeat(64) }, { nom: 'yt-ccccccccccc-mq.jpg', sha256: 'f'.repeat(64) }] });
    expect(lignes).toEqual(['[publication] vignette ffffffff : lecture impossible (EISDIR), comptée absente']);
  });
});

describe('vignetteIntegre, journal (PR-MENAGE-IMPORT, P-6)', () => {
  it('deux lectures du même dossier au nom d’un SHA-256 : deux fois absente, une seule ligne de journal', async () => {
    const d = neuf();
    // Un SHA-256 qu'aucun autre cas de ce fichier ne journalise : l'ensemble des lignes dites vit autant que le module.
    mkdirSync(join(d, '9'.repeat(64)));
    const lignes: string[] = [];
    const journal = { info: (m: string) => void lignes.push(m) };
    expect(await vignetteIntegre(d, '9'.repeat(64), journal)).toEqual({ integre: false, motif: 'absente' });
    expect(await vignetteIntegre(d, '9'.repeat(64), journal)).toEqual({ integre: false, motif: 'absente' });
    expect(lignes).toEqual(['[publication] vignette 99999999 : lecture impossible (EISDIR), comptée absente']);
  });
});
