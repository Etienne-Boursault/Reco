/**
 * Le dépôt d'une vignette sur le site, sans la base (plan PR-10 § 4.1, étapes
 * V1 à V4 ; § 6.1, lignes de la tranche 5 ; PR10-D3, D4, D5, D16, 24/11/2026) :
 * `vignetteIntegre`, puis `deposerVignette` sur un dossier de données neuf. La
 * route et ses journaux : `routes.test.ts` (VIGN-R1, VIGN-R2).
 */
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Enveloppe } from '../../../src/lib/catalog/enveloppe.ts';
import { IMAGE_MAX } from '../../../src/lib/catalog/plafonds.ts';
import { dossierVignettes } from '../../../src/server/catalogue/donneesSite.ts';
import type { Operations, OptionsDonnees } from '../../../src/server/catalogue/donneesSite.ts';
import { deposerVignette } from '../../../src/server/publication/depot.ts';
import { vignetteIntegre } from '../../../src/server/publication/vignettesPresentes.ts';
import { enveloppe, issue, sha256 } from './aidesGuichet.ts';

/** Les pannes de lecture du dossier, injectées dans `node:fs/promises` (F4 : elles lèvent, jamais un dossier cru vide). */
const panne = vi.hoisted(() => ({ readdir: undefined as unknown, stat: undefined as ((chemin: string) => unknown) | undefined, open: undefined as unknown }));
vi.mock('node:fs/promises', async (original) => {
  const vrai = await original<typeof import('node:fs/promises')>();
  return {
    ...vrai,
    readdir: (...a: Parameters<typeof vrai.readdir>) => (panne.readdir === undefined ? vrai.readdir(...a) : Promise.reject(panne.readdir)),
    stat: (...a: Parameters<typeof vrai.stat>) => {
      const e = panne.stat?.(String(a[0]));
      return e === undefined ? vrai.stat(...a) : Promise.reject(e);
    },
    open: (...a: Parameters<typeof vrai.open>) => (panne.open === undefined || a[1] !== 'r' || !/[0-9a-f]{64}$/.test(String(a[0])) ? vrai.open(...a) : Promise.reject(panne.open)),
  };
});
const erreur = (code: string): Error => Object.assign(new Error(code), { code });

/** Un JPEG pour `typeImage` : sa signature, puis `n` octets. */
const jpeg = (n = 16, octet = 1): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, octet)]);

let dossiers: string[] = [];
afterEach(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
  dossiers = [];
  Object.assign(panne, { readdir: undefined, stat: undefined, open: undefined });
});
const neuf = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'depot-'));
  dossiers.push(d);
  return d;
};

interface Banc { o: OptionsDonnees; vignettes: string; infos: string[]; ecritures: string[] }
/** Un dossier de données neuf ; les ouvertures en écriture comptées par les opérations injectées (D5). */
function banc(fs: Partial<Operations> = {}): Banc {
  const ecritures: string[] = [];
  const o: OptionsDonnees = {
    env: { RECO_DONNEES_DIR: neuf() },
    fs: {
      open: async (chemin, drapeaux) => {
        if (drapeaux !== 'r') ecritures.push(chemin);
        const { open } = await import('node:fs/promises');
        return open(chemin, drapeaux);
      },
      ...fs,
    },
  };
  return { o, vignettes: dossierVignettes(o.env), infos: [], ecritures };
}
const deposer = (b: Banc, octets: Buffer, quota?: { fichiers: number; octets: number }): ReturnType<typeof deposerVignette> => {
  const recu = { enveloppe: enveloppe('vignette', octets) as unknown as Enveloppe, octets, longueur: octets.length };
  return deposerVignette(recu, { donnees: b.o, journal: { info: (m) => void b.infos.push(m), erreur: () => undefined } }, quota);
};
const contenu = (dossier: string): string[] => (existsSync(dossier) ? readdirSync(dossier).sort() : []);

describe('vignetteIntegre (PR10-D5, D6) : présence, taille, signature, SHA-256', () => {
  it('VIGN-I1 : absent, au-delà d’IMAGE_MAX, signature fausse, SHA-256 faux : non intègre, avec le motif ; le bon fichier : intègre', async () => {
    const d = neuf();
    const bon = jpeg();
    const gros = jpeg(IMAGE_MAX);
    const json = Buffer.from('{}');
    writeFileSync(join(d, sha256(bon)), bon);
    writeFileSync(join(d, sha256(gros)), gros);
    writeFileSync(join(d, sha256(json)), json);
    writeFileSync(join(d, 'c'.repeat(64)), bon);
    const lus = await Promise.all([sha256(bon), sha256(gros), sha256(json), 'c'.repeat(64), 'd'.repeat(64)].map((s) => vignetteIntegre(d, s, { info: () => undefined })));
    expect(lus).toEqual([{ integre: true }, { integre: false, motif: 'taille' }, { integre: false, motif: 'signature' }, { integre: false, motif: 'sha256' }, { integre: false, motif: 'absente' }]);
  });
});

describe('deposerVignette (PR10-D3, D4, D5) : V1 à V4', () => {
  it('VIGN-D1 : 200 deposee ; le fichier est rangé sous son SHA-256 dans le dossier des vignettes, avec les octets envoyés', async () => {
    const b = banc();
    const image = jpeg();
    expect(await deposer(b, image)).toEqual({ resultat: 'deposee', sha256: sha256(image) });
    expect(b.vignettes).toBe(join(b.o.env?.RECO_DONNEES_DIR as string, 'vignettes'));
    expect(contenu(b.vignettes)).toEqual([sha256(image)]);
    expect(readFileSync(join(b.vignettes, sha256(image))).equals(image)).toBe(true);
    expect(b.infos).toEqual([]);
  });

  it('VIGN-D2 : deux dépôts des mêmes octets : un fichier ; le second deja-deposee, sans aucune ouverture en écriture', async () => {
    const b = banc();
    const image = jpeg();
    await deposer(b, image);
    expect(b.ecritures).toHaveLength(1);
    expect(await deposer(b, image)).toEqual({ resultat: 'deja-deposee', sha256: sha256(image) });
    expect(b.ecritures).toHaveLength(1);
    expect(contenu(b.vignettes)).toEqual([sha256(image)]);
  });

  it('VIGN-D3 : un fichier présent mais abîmé est réécrit, et le journal dit « réécrite » avec le motif', async () => {
    const b = banc();
    const image = jpeg();
    mkdirSync(b.vignettes, { recursive: true });
    writeFileSync(join(b.vignettes, sha256(image)), image.subarray(0, 10));
    expect(await deposer(b, image)).toEqual({ resultat: 'deposee', sha256: sha256(image) });
    expect(readFileSync(join(b.vignettes, sha256(image))).equals(image)).toBe(true);
    expect(b.infos).toEqual([`[publication] vignette ${sha256(image).slice(0, 8)} présente mais abîmée (sha256) : réécrite`]);
  });

  it('VIGN-D4 : une vignette en JSON : 400 image-type, aucun fichier, aucun provisoire, aucune ouverture en écriture (`05`, Sécurité)', async () => {
    const b = banc();
    for (const octets of [Buffer.from('{"v":1}'), Buffer.alloc(0)]) expect(issue(await deposer(b, octets))).toBe('400 image-type');
    expect([contenu(b.vignettes), b.ecritures]).toEqual([[], []]);
  });

  it('VIGN-D5 : le quota (D4) : au-delà des fichiers ou des octets, provisoires compris, 507 dossier-plein, rien d’écrit ; à la limite, déposée', async () => {
    const b = banc();
    mkdirSync(b.vignettes, { recursive: true });
    const autre = jpeg(16, 2);
    writeFileSync(join(b.vignettes, sha256(autre)), autre);
    writeFileSync(join(b.vignettes, '.provisoire.1.abc'), Buffer.alloc(10));
    const image = jpeg();
    expect(issue(await deposer(b, image, { fichiers: 2, octets: 1_000 }))).toBe('507 dossier-plein');
    // 20 + 10 octets déjà là, 20 à écrire : 49 ne suffit pas, à cause du provisoire.
    expect(issue(await deposer(b, image, { fichiers: 3, octets: 49 }))).toBe('507 dossier-plein');
    expect(b.ecritures).toEqual([]);
    expect(contenu(b.vignettes)).toEqual(['.provisoire.1.abc', sha256(autre)].sort());
    expect(await deposer(b, image, { fichiers: 3, octets: 50 })).toEqual({ resultat: 'deposee', sha256: sha256(image) });
  });

  it('VIGN-D6 : un fichier abîmé qu’on réécrit ne compte pas deux fois dans le quota', async () => {
    const b = banc();
    const image = jpeg();
    mkdirSync(b.vignettes, { recursive: true });
    writeFileSync(join(b.vignettes, sha256(image)), Buffer.alloc(1_000));
    expect(await deposer(b, image, { fichiers: 1, octets: 20 })).toEqual({ resultat: 'deposee', sha256: sha256(image) });
  });

  it('VIGN-D8 (F4) : une lecture du dossier en panne lève, rien d’écrit ; un fichier disparu entre la liste et sa taille ne compte pas ; R1.3 : un fichier illisible compte absent, le journal le dit, et le dépôt l’écrit', async () => {
    const b = banc();
    mkdirSync(b.vignettes, { recursive: true });
    writeFileSync(join(b.vignettes, '.provisoire.1.abc'), Buffer.alloc(10));
    panne.readdir = erreur('EACCES');
    await expect(deposer(b, jpeg())).rejects.toThrow('EACCES');
    panne.readdir = undefined;
    panne.stat = () => erreur('EIO');
    await expect(deposer(b, jpeg())).rejects.toThrow('EIO');
    expect(b.ecritures).toEqual([]);
    panne.stat = (chemin) => (chemin.endsWith('.provisoire.1.abc') ? erreur('ENOENT') : undefined);
    expect(await deposer(b, jpeg(), { fichiers: 1, octets: 20 })).toEqual({ resultat: 'deposee', sha256: sha256(jpeg()) });
    panne.stat = undefined;
    panne.open = erreur('EACCES');
    expect(await deposer(b, jpeg(16, 2))).toEqual({ resultat: 'deposee', sha256: sha256(jpeg(16, 2)) });
    expect(b.infos).toEqual([`[publication] vignette ${sha256(jpeg(16, 2)).slice(0, 8)} : lecture impossible (EACCES), comptée absente`]);
  });

  it('VIGN-D7 : l’écriture en panne lève, et le provisoire est retiré (`ecrireAtomique`)', async () => {
    const b = banc({ rename: async () => { throw Object.assign(new Error('disque plein'), { code: 'ENOSPC' }); } });
    await expect(deposer(b, jpeg())).rejects.toThrow('disque plein');
    expect([b.ecritures.length, contenu(b.vignettes)]).toEqual([1, []]);
  });
});
