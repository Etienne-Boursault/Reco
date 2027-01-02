/**
 * Le magasin des vignettes de venus (plan PR-10 § 4.5, PR10-D17, 24/11/2026), sans base : `remplir`
 * n'y copie qu'un fichier du dossier des vignettes dont le SHA-256 est celui de la ligne et dont les
 * octets sont une image, et rend ceux qu'il n'a pas pu copier ; `lire` revérifie le SHA-256, et refuse
 * un nom hors de sa forme avant tout accès au disque.
 *
 * P-8 (PR-MENAGE-IMPORT, 25/11/2026) : une lecture du dossier des vignettes qui échoue d'une erreur imprévue (`EIO`, que
 * l'espion de `node:fs` lève) n'est ni un fichier non rangé, ni un magasin illisible : `DossierVignettesIllisible`, que
 * `controleDuMagasin` dit par `le dossier des vignettes ne se lit pas`.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { DossierVignettesIllisible, lire, remplir } from '../../src/publieur/magasinVignettes.ts';
import { controleDuMagasin } from '../../src/publieur/vignettes.ts';

/** L'espion : `panne`, un chemin dont `readFileSync` lève l'erreur de code `code`. */
const espion = vi.hoisted(() => ({ panne: '', code: 'EIO' as string | undefined }));
vi.mock('node:fs', async (importOriginal) => {
  const vrai = await importOriginal<typeof import('node:fs')>();
  const readFileSync = ((...a: Parameters<typeof vrai.readFileSync>) => {
    if (espion.panne !== '' && String(a[0]) === espion.panne) throw Object.assign(new Error(`${espion.code}: panne simulée, read`), { code: espion.code });
    return vrai.readFileSync(...a);
  }) as typeof vrai.readFileSync;
  const fs = { ...vrai, readFileSync };
  return { ...fs, default: fs };
});
afterEach(() => Object.assign(espion, { panne: '', code: 'EIO' }));

const racine = mkdtempSync(join(tmpdir(), 'magasin-vignettes-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));
let n = 0;
/** Un dossier `publication/` neuf et un dossier des vignettes neuf. */
function banc(): { d: string; source: string } {
  n += 1;
  const d = join(racine, `publication-${n}`);
  const source = join(racine, `vignettes-${n}`);
  mkdirSync(d);
  mkdirSync(source);
  return { d, source };
}
// Le SHA-256 se calcule ici par node:crypto, jamais par le module testé (F6).
const sha = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');
const jpeg = (x: number): Buffer => Buffer.from([0xff, 0xd8, 0xff, 0xe0, x, x, x]);
const A = jpeg(1);
const B = jpeg(2);
const C = jpeg(3);

describe('remplir : le magasin, à la préparation (§ 4.5, D17)', () => {
  it('MAG-1 : copie le fichier au bon SHA-256 sous son SHA-256 ; un fichier d’un autre SHA-256, absent, ou qui n’est pas une image n’est pas copié et se nomme ; un fichier déjà au magasin, rien', () => {
    const { d, source } = banc();
    writeFileSync(join(source, 'yt-aaaaaaaaaaa-mq.jpg'), A);
    writeFileSync(join(source, 'yt-bbbbbbbbbbb-mq.jpg'), B);
    const json = Buffer.from('{}');
    writeFileSync(join(source, 'yt-ddddddddddd-mq.jpg'), json);
    mkdirSync(join(d, 'vignettes'));
    writeFileSync(join(d, 'vignettes', sha(C)), C);
    const autre = { nom: 'yt-bbbbbbbbbbb-mq.jpg', sha256: sha(jpeg(9)) };
    const absente = { nom: 'yt-eeeeeeeeeee-hq.jpg', sha256: sha(B) };
    const pasImage = { nom: 'yt-ddddddddddd-mq.jpg', sha256: sha(json) };
    const manquantes = remplir(d, source, [
      { nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: sha(A) }, autre, absente, pasImage, { nom: 'yt-ccccccccccc-hq.jpg', sha256: sha(C) },
    ]);
    expect(manquantes).toEqual([autre, absente, pasImage]);
    expect(readdirSync(join(d, 'vignettes')).sort()).toEqual([sha(A), sha(C)].sort());
    expect(readFileSync(join(d, 'vignettes', sha(A)))).toEqual(A);
  });

  it('MAG-2 : un fichier abîmé au magasin est réécrit depuis le dossier qui a les bons octets ; sans eux, il se nomme', () => {
    const { d, source } = banc();
    writeFileSync(join(source, 'yt-aaaaaaaaaaa-mq.jpg'), A);
    mkdirSync(join(d, 'vignettes'));
    writeFileSync(join(d, 'vignettes', sha(A)), B);
    writeFileSync(join(d, 'vignettes', sha(C)), B);
    const sansOctets = { nom: 'yt-ccccccccccc-mq.jpg', sha256: sha(C) };
    expect(remplir(d, source, [{ nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: sha(A) }, sansOctets])).toEqual([sansOctets]);
    expect(readFileSync(join(d, 'vignettes', sha(A)))).toEqual(A);
  });

  it('R2.1 : un fichier source qui ne se lit pas (un dossier à son nom) se nomme sans arrêter les suivants, qui sont rangés', () => {
    const { d, source } = banc();
    mkdirSync(join(source, 'yt-aaaaaaaaaaa-mq.jpg'));
    writeFileSync(join(source, 'yt-bbbbbbbbbbb-mq.jpg'), B);
    const illisible = { nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: sha(A) };
    expect(remplir(d, source, [illisible, { nom: 'yt-bbbbbbbbbbb-mq.jpg', sha256: sha(B) }])).toEqual([illisible]);
    expect(readFileSync(join(d, 'vignettes', sha(B)))).toEqual(B);
  });

  it('MAG-3 : un nom ou un SHA-256 hors de sa forme lève avant toute lecture ou écriture', () => {
    const { d, source } = banc();
    writeFileSync(join(racine, 'x.jpg'), A);
    expect(() => remplir(d, source, [{ nom: '../x.jpg', sha256: sha(A) }])).toThrow(/hors de sa forme/);
    expect(() => remplir(d, source, [{ nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: sha(A).toUpperCase() }])).toThrow(/hors de sa forme/);
    expect(existsSync(join(d, 'vignettes'))).toBe(false);
  });
});

describe('lire : un fichier du magasin, revérifié (§ 4.5, D17)', () => {
  it('MAG-4 : intact, ses octets ; absent, undefined ; abîmé, une erreur qui le nomme ; illisible, l’erreur du système (F4)', () => {
    const { d } = banc();
    mkdirSync(join(d, 'vignettes'));
    writeFileSync(join(d, 'vignettes', sha(A)), A);
    writeFileSync(join(d, 'vignettes', sha(B)), C);
    mkdirSync(join(d, 'vignettes', sha(jpeg(9))));
    expect(lire(d, sha(A))).toEqual(A);
    expect(lire(d, sha(C))).toBeUndefined();
    expect(() => lire(d, sha(B))).toThrow(new RegExp(`${sha(B)} abîmé`));
    expect(() => lire(d, sha(jpeg(9)))).toThrow(expect.objectContaining({ code: 'EISDIR' }));
  });

  it('MAG-5 : « ../x », un SHA-256 en majuscules ou de 63 caractères sont refusés avant tout accès au disque', () => {
    const { d } = banc();
    // `<d>/vignettes/../x` existe : sans la garde de forme, `lire` le lirait.
    mkdirSync(join(d, 'vignettes'));
    writeFileSync(join(d, 'x'), A);
    for (const s of ['../x', sha(A).toUpperCase(), sha(A).slice(1)]) expect(() => lire(d, s), s).toThrow(/hors de sa forme/);
  });
});

describe('P-8 : une lecture du dossier des vignettes en échec imprévu', () => {
  const NOM = 'yt-aaaaaaaaaaa-mq.jpg';

  it.each(['EACCES', 'EPERM'])('%s (des droits) : le fichier compte non rangé, comme un absent, et les suivants sont rangés', (code) => {
    const { d, source } = banc();
    writeFileSync(join(source, NOM), A);
    writeFileSync(join(source, 'yt-bbbbbbbbbbb-mq.jpg'), B);
    Object.assign(espion, { panne: join(source, NOM), code });
    const illisible = { nom: NOM, sha256: sha(A) };
    expect(remplir(d, source, [illisible, { nom: 'yt-bbbbbbbbbbb-mq.jpg', sha256: sha(B) }])).toEqual([illisible]);
    expect(readdirSync(join(d, 'vignettes'))).toEqual([sha(B)]);
  });

  it('EIO : remplir lève DossierVignettesIllisible, qui nomme le dossier des vignettes et le fichier ; rien n’est rangé', () => {
    const { d, source } = banc();
    writeFileSync(join(source, NOM), A);
    espion.panne = join(source, NOM);
    let e: unknown;
    try {
      remplir(d, source, [{ nom: NOM, sha256: sha(A) }]);
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(DossierVignettesIllisible);
    expect((e as Error).message).toBe(`le dossier des vignettes ne se lit pas (${source}, ${NOM} : EIO: panne simulée, read)`);
    expect(existsSync(join(d, 'vignettes'))).toBe(false);
  });

  it('une erreur de lecture sans code : DossierVignettesIllisible, comme toute erreur imprévue', () => {
    const { d, source } = banc();
    writeFileSync(join(source, NOM), A);
    Object.assign(espion, { panne: join(source, NOM), code: undefined });
    expect(() => remplir(d, source, [{ nom: NOM, sha256: sha(A) }])).toThrow(new DossierVignettesIllisible(`le dossier des vignettes ne se lit pas (${source}, ${NOM} : undefined: panne simulée, read)`));
  });

  it('EIO : controleDuMagasin dit le dossier des vignettes, pas le magasin, et sans nombre', () => {
    const { d, source } = banc();
    writeFileSync(join(source, NOM), A);
    espion.panne = join(source, NOM);
    expect(controleDuMagasin(d, source)([{ nom: NOM, sha256: sha(A) }])).toStrictEqual({ texte: `le dossier des vignettes ne se lit pas (${source}, ${NOM} : EIO: panne simulée, read)` });
  });
});
