/**
 * tests/og/test_renderer_branches_cov.test.ts — Branches restantes de
 * `src/lib/og/renderer.ts` : cache disque froid (miss → écriture → hit) et
 * repli PNG 1×1 quand la police est introuvable.
 *
 * Le cache vit dans `join(process.cwd(), '.cache', 'og')`, évalué à chaque
 * rendu (PR06-D10). On stubbe donc `process.cwd()` pour tout le test : il
 * travaille dans un dossier temporaire et n'écrit jamais dans le cache réel
 * du dépôt.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function isPNG(bytes: Uint8Array): boolean {
  return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

/**
 * Importe le renderer avec `process.cwd()` redirigé vers `root`, jusqu'à la fin du test
 * (`vi.restoreAllMocks` de `afterEach`) : depuis PR06-D10, le dossier du cache se résout à chaque rendu.
 */
async function importRendererWithCwd(root: string) {
  vi.resetModules();
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  return import('../../src/lib/og/renderer.js');
}

describe('renderOG — cache disque froid', () => {
  let ROOT: string;

  afterEach(() => {
    if (ROOT && existsSync(ROOT)) rmSync(ROOT, { recursive: true, force: true });
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('miss → rendu + écriture du PNG ; hit → relecture identique', async () => {
    ROOT = mkdtempSync(join(tmpdir(), 'reco-og-cache-'));
    const { renderOG } = await importRendererWithCwd(ROOT);
    const cacheDir = join(ROOT, '.cache', 'og');
    expect(existsSync(cacheDir)).toBe(false);

    const input = { title: 'Carte de test', sourceLabel: 'Un Bon Moment' };
    const first = await renderOG(input);
    expect(isPNG(first)).toBe(true);

    // Le miss a déclenché `writeCache` : un unique PNG keyé sha256.
    const files = readdirSync(cacheDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f]{64}\.png$/);

    // Deuxième appel : servi depuis le disque, octets identiques.
    const second = await renderOG(input);
    expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
    expect(readdirSync(cacheDir)).toHaveLength(1);
  });

  it('la clé suit le DESSIN : même données, gabarit différent → autre clé', async () => {
    ROOT = mkdtempSync(join(tmpdir(), 'reco-og-cle-'));
    const { __testing } = await importRendererWithCwd(ROOT);
    const a = __testing.cacheKey({ type: 'div', props: { style: { color: '#fff' } } }, { width: 1200, height: 630 }, 'p');
    const b = __testing.cacheKey({ type: 'div', props: { style: { color: '#000' } } }, { width: 1200, height: 630 }, 'p');
    const c = __testing.cacheKey({ type: 'div', props: { style: { color: '#fff' } } }, { width: 1200, height: 630 }, 'autre');
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it('noCache → ni lecture ni écriture de cache', async () => {
    ROOT = mkdtempSync(join(tmpdir(), 'reco-og-nocache-'));
    const { renderOG } = await importRendererWithCwd(ROOT);
    const png = await renderOG({ title: 'Sans cache' }, { noCache: true });
    expect(isPNG(png)).toBe(true);
    expect(existsSync(join(ROOT, '.cache', 'og'))).toBe(false);
  });
});

describe('renderOG — police introuvable', () => {
  afterEach(() => {
    vi.doUnmock('node:fs/promises');
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('les deux chemins de police échouent → PNG 1×1 de repli + trace stderr', async () => {
    vi.resetModules();
    vi.doMock('node:fs/promises', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:fs/promises')>();
      return {
        ...actual,
        default: actual,
        readFile: async () => {
          throw new Error('ENOENT (simulé)');
        },
      };
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { renderOG } = await import('../../src/lib/og/renderer.js');

    const png = await renderOG({ title: 'Sans police' }, { noCache: true });

    // Repli : PNG 1×1 transparent (68 octets), pas d'exception.
    expect(png).toBeInstanceOf(Uint8Array);
    expect(isPNG(png)).toBe(true);
    expect(png.length).toBe(68);
    expect(error).toHaveBeenCalledOnce();
    expect(String(error.mock.calls[0][0])).toContain('Sans police');
    expect(String(error.mock.calls[0][1])).toMatch(/Police Inter ou Bebas Neue introuvable/);
  });
});
