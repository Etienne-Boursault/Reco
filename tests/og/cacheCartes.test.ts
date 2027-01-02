/**
 * CART-1 et CART-2 (plan PR-06 § 9.1 ; PR06-D10, D31, D42, D49) : le cache des
 * cartes de partage, résolu à chaque rendu, dans le dossier de données dans un
 * build de la V2, écrit d'un coup et relu vérifié.
 *
 * Chaque test travaille dans des dossiers temporaires : `process.cwd()` est
 * redirigé pour tout le test, et le dossier du cache est donné au renderer.
 * Les vrais rendus (Satori, resvg) prennent de l'ordre d'une seconde.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const temporaires: string[] = [];
const temporaire = (nom: string): string => {
  const d = mkdtempSync(join(tmpdir(), `reco-cartes-${nom}-`));
  temporaires.push(d);
  return d;
};
afterEach(() => {
  for (const d of temporaires.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.doUnmock('node:fs/promises');
  vi.resetModules();
  vi.restoreAllMocks();
});

async function renderer() {
  vi.resetModules();
  return import('../../src/lib/og/renderer.js');
}

const CARTE = { title: 'Carte du cache', sourceLabel: 'Un Bon Moment' };
/** Le 1×1 de repli fait 68 octets : une vraie carte en fait des milliers. */
const vraieCarte = (png: Uint8Array): boolean => png.length > 1_000;
const seulFichier = (dossier: string): string => {
  const f = readdirSync(dossier);
  expect(f).toHaveLength(1);
  return join(dossier, f[0] as string);
};

describe('CART-1 : où vit le cache', () => {
  it('le dossier donné par l’appelant, résolu à chaque rendu', async () => {
    const { renderOG } = await renderer();
    const a = temporaire('a');
    const b = temporaire('b');
    let courant = a;
    await renderOG(CARTE, { dossierCache: () => courant });
    courant = b;
    await renderOG(CARTE, { dossierCache: () => courant });
    expect([readdirSync(a).length, readdirSync(b).length]).toEqual([1, 1]);
  });

  it('dans la V1, `.cache/og` sous le dossier courant au moment du rendu, pas à l’import', async () => {
    const avant = temporaire('import');
    const apres = temporaire('rendu');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(avant);
    const { renderOG } = await renderer();
    cwd.mockReturnValue(apres);
    await renderOG(CARTE);
    expect([existsSync(join(avant, '.cache', 'og')), readdirSync(join(apres, '.cache', 'og')).length]).toEqual([false, 1]);
  });

  it('un dossier qui lève (RECO_DONNEES_DIR vide) : la carte est rendue sans cache, et le journal le dit une fois', async () => {
    const { renderOG } = await renderer();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const leve = () => { throw new TypeError('RECO_DONNEES_DIR est vide'); };
    const p1 = await renderOG(CARTE, { dossierCache: leve });
    const p2 = await renderOG(CARTE, { dossierCache: leve });
    expect([vraieCarte(p1), vraieCarte(p2)]).toEqual([true, true]);
    expect(err.mock.calls.map((c) => String(c[0]))).toEqual(['[og/renderer] cache des cartes coupé : RECO_DONNEES_DIR est vide']);
  });

  it('une écriture qui échoue : la carte est rendue, une ligne de journal, une seule fois', async () => {
    const { renderOG } = await renderer();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fichier = join(temporaire('fichier'), 'pas-un-dossier');
    writeFileSync(fichier, 'x');
    const p1 = await renderOG(CARTE, { dossierCache: () => join(fichier, 'cartes') });
    const p2 = await renderOG({ title: 'Une autre' }, { dossierCache: () => join(fichier, 'cartes') });
    expect([vraieCarte(p1), vraieCarte(p2)]).toEqual([true, true]);
    expect(err).toHaveBeenCalledOnce();
    expect(String(err.mock.calls[0]?.[0])).toMatch(/^\[og\/renderer\] cache des cartes non écrit : /);
  });

  it('ENOTDIR à la lecture, ce que répond Linux sous un fichier, vaut un fichier absent : seule l’écriture dit la panne (mutation : retirer ENOTDIR de readCache)', async () => {
    const fichier = join(temporaire('enotdir'), 'pas-un-dossier');
    writeFileSync(fichier, 'x');
    vi.doMock('node:fs/promises', async (importOriginal) => {
      const vrai = await importOriginal<typeof import('node:fs/promises')>();
      const readFile = (async (...a: Parameters<typeof vrai.readFile>) => {
        if (String(a[0]).startsWith(fichier)) throw Object.assign(new Error('ENOTDIR (simulé)'), { code: 'ENOTDIR' });
        return vrai.readFile(...a);
      }) as typeof vrai.readFile;
      return { ...vrai, default: { ...vrai, readFile }, readFile };
    });
    const { renderOG } = await renderer();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = await renderOG(CARTE, { dossierCache: () => join(fichier, 'cartes') });
    expect(vraieCarte(p)).toBe(true);
    expect(err).toHaveBeenCalledOnce();
    expect(String(err.mock.calls[0]?.[0])).toMatch(/^\[og\/renderer\] cache des cartes non écrit : /);
  });
});

describe('CART-2 : un fichier du cache n’est servi qu’entier', () => {
  it('tronqué, vide, trop court, sans signature ou sans IEND : ignoré, redessiné, réécrit entier, une ligne de journal chaque fois', async () => {
    const { renderOG, pngEntier } = await renderer();
    const dossier = temporaire('tronque');
    const premier = await renderOG(CARTE, { dossierCache: () => dossier });
    const chemin = seulFichier(dossier);
    const entier = readFileSync(chemin);
    expect(pngEntier(entier)).toBe(true);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const abimes = [
      entier.subarray(0, Math.floor(entier.length / 2)), // la moitié : garde sa signature
      Buffer.alloc(0),
      Buffer.concat([entier.subarray(0, 44), entier.subarray(entier.length - 12)]), // signature et IEND, 56 octets
      Buffer.concat([Buffer.from('x'), entier.subarray(1)]),
      entier.subarray(0, entier.length - 1),
    ];
    for (const abime of abimes) {
      writeFileSync(chemin, abime);
      const png = await renderOG(CARTE, { dossierCache: () => dossier });
      expect(Buffer.from(png).equals(Buffer.from(premier))).toBe(true);
      expect(readFileSync(chemin).equals(entier)).toBe(true);
    }
    expect(err).toHaveBeenCalledTimes(abimes.length);
    expect(String(err.mock.calls[0]?.[0])).toMatch(/incomplet \(\d+ octets\), redessiné$/);
    expect(readdirSync(dossier)).toHaveLength(1);
  });

  it('une lecture qui échoue autrement qu’un fichier absent (revue 1 de PR-06a, F4) : la carte est redessinée, et le journal le dit une fois', async () => {
    const { renderOG } = await renderer();
    const dossier = temporaire('illisible');
    await renderOG(CARTE, { dossierCache: () => dossier });
    const chemin = seulFichier(dossier);
    rmSync(chemin);
    mkdirSync(chemin); // un dossier à la place du fichier : EISDIR à la lecture
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p1 = await renderOG(CARTE, { dossierCache: () => dossier });
    const p2 = await renderOG(CARTE, { dossierCache: () => dossier });
    expect([vraieCarte(p1), vraieCarte(p2)]).toEqual([true, true]);
    const lignes = err.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[og/renderer] cache des cartes illisible'));
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatch(/^\[og\/renderer\] cache des cartes illisible \(EISDIR\) : redessiné$/);
  });

  it('un PNG entier est servi tel quel, sans redessiner', async () => {
    const { renderOG } = await renderer();
    const dossier = temporaire('entier');
    await renderOG(CARTE, { dossierCache: () => dossier });
    const chemin = seulFichier(dossier);
    // Le 1×1 de repli est un PNG entier (68 octets) : servi depuis le cache, il prouve la lecture.
    const unPixel = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6300010000000500010d0a2db40000000049454e44ae426082', 'hex');
    writeFileSync(chemin, unPixel);
    expect(Buffer.from(await renderOG(CARTE, { dossierCache: () => dossier })).equals(unPixel)).toBe(true);
  });

  it('l’écriture passe par un provisoire renommé : une écriture qui échoue au milieu ne laisse aucun fichier', async () => {
    vi.doMock('node:fs/promises', async (importOriginal) => {
      const vrai = await importOriginal<typeof import('node:fs/promises')>();
      const writeFile = (async (chemin: string, octets: Uint8Array) => {
        await vrai.writeFile(chemin, octets.subarray(0, Math.floor(octets.length / 2)));
        throw new Error('disque plein (simulé)');
      }) as unknown as typeof vrai.writeFile;
      return { ...vrai, default: { ...vrai, writeFile }, writeFile };
    });
    const { renderOG } = await renderer();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dossier = temporaire('moitie');
    expect(vraieCarte(await renderOG(CARTE, { dossierCache: () => dossier }))).toBe(true);
    expect(readdirSync(dossier)).toEqual([]);
  });
});
