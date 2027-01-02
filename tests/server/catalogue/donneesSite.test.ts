/**
 * Le témoin et la copie du dossier de données (plan PR-04 § 5.12 et § 7.2 :
 * TEM-1 à TEM-4, HOS-1, EXP-1 ; `annexes/instantane-base.md` § 1 à § 3) :
 * écrits puis relus ; `ENOENT` seul vaut absent, tout autre défaut vaut
 * illisible, avec son motif ; l'écriture est atomique. Chaque test écrit dans
 * son propre dossier temporaire, désigné par `RECO_DONNEES_DIR`.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { canonique } from '../../../src/lib/catalog/canonique.ts';
import { empreinte, octetsExport } from '../../../src/lib/catalog/empreinte.ts';
import { ecrireExport, lireExport } from '../../../src/lib/catalog/exportComplet.ts';
import {
  cheminsPublication, dossierDonnees, ecrireCopie, ecrireTemoin, lireCopie, lireTemoin, RemplaceNonForce,
} from '../../../src/server/catalogue/donneesSite.ts';
import type { OptionsDonnees } from '../../../src/server/catalogue/donneesSite.ts';
import { HOSTILES } from '../../catalog/hostiles.ts';
import { episodeL, lignes, SRC } from '../../catalog/lignesFixture.ts';

const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
/** Un dossier de données neuf, et les options qui le désignent. */
function neuf(): { dossier: string; o: OptionsDonnees; temoin: string; copie: string } {
  const dossier = mkdtempSync(join(tmpdir(), 'donnees-site-'));
  dossiers.push(dossier);
  const o = { env: { RECO_DONNEES_DIR: dossier } };
  return { dossier, o, ...cheminsPublication(SRC, o.env) };
}
const E = 'a'.repeat(64);
const ENVOI = 'AbCdEfGhIjKlMnOpQrSt_-';
const TEMOIN = { empreinte: E, envoiId: ENVOI, numero: 42, source: SRC, v: 1 };
/** La date de la publication que porte une copie `v: 2` (PR07-D16, D83). */
const PUBLIE = '2026-11-17T12:34:56.789Z';
/** Écrit `contenu` à la place du fichier, son dossier créé. */
function poser(chemin: string, contenu: string | Buffer): void {
  mkdirSync(join(chemin, '..'), { recursive: true });
  writeFileSync(chemin, contenu);
}
const temoinTexte = (v: Record<string, unknown>): string => `${canonique(v)}\n`;
const copieGz = (entete: Record<string, unknown>, reste: Buffer, prefixe = 'copie\t'): Buffer =>
  gzipSync(Buffer.concat([Buffer.from(`${prefixe}${canonique(entete)}\n`, 'utf8'), reste]));

describe('TEM-4 : le dossier de données, résolu à l’appel', () => {
  it('TEM-4 : deux appels avec deux valeurs de RECO_DONNEES_DIR écrivent dans deux dossiers', async () => {
    const a = neuf();
    const b = neuf();
    await ecrireTemoin(SRC, TEMOIN, a.o);
    await ecrireTemoin(SRC, { ...TEMOIN, numero: 43 }, b.o);
    expect([(await lireTemoin(SRC, a.o)), (await lireTemoin(SRC, b.o))].map((t) => t.classe === 'lu' && t.numero)).toEqual([42, 43]);
    expect(a.temoin).toBe(join(a.dossier, 'publication', `temoin-${SRC}.json`));
    expect(a.copie).toBe(join(a.dossier, 'publication', `copie-${SRC}.gz`));
  });

  it('TEM-4 : sans la variable, reco-donnees sous le dossier courant de l’appel ; relatif, résolu depuis lui ; vide, une erreur', () => {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(join(tmpdir(), 'un-depot'));
    try {
      expect(dossierDonnees({})).toBe(join(tmpdir(), 'un-depot', 'reco-donnees'));
      expect(dossierDonnees({ RECO_DONNEES_DIR: 'ailleurs' })).toBe(join(tmpdir(), 'un-depot', 'ailleurs'));
      cwd.mockReturnValue(join(tmpdir(), 'autre-depot'));
      expect(cheminsPublication(SRC).temoin.startsWith(join(tmpdir(), 'autre-depot'))).toBe(process.env.RECO_DONNEES_DIR === undefined);
    } finally {
      cwd.mockRestore();
    }
    expect(() => dossierDonnees({ RECO_DONNEES_DIR: '' })).toThrow('RECO_DONNEES_DIR est vide');
  });

  it('une source hors de son format ne forme aucun chemin (elle ne sort pas du dossier)', () => {
    for (const s of ['../un', 'Un', '', 3]) expect(() => cheminsPublication(s as string, {})).toThrow('la source est hors de son format');
  });
});

describe('TEM-1 : le témoin', () => {
  it('TEM-1 : écrit puis relu ; le fichier est le JSON canonique suivi d’un saut de ligne', async () => {
    const { o, temoin } = neuf();
    await ecrireTemoin(SRC, { numero: 42, empreinte: E, envoiId: ENVOI }, o);
    expect(readFileSync(temoin, 'utf8')).toBe(`{"empreinte":"${E}","envoiId":"${ENVOI}","numero":42,"source":"un","v":1}\n`);
    expect(await lireTemoin(SRC, o)).toEqual({ classe: 'lu', numero: 42, empreinte: E, envoiId: ENVOI });
  });

  it('TEM-1 : ENOENT → absent ; un parent qui n’est pas un dossier → illisible sous Linux (ENOTDIR), absent sous Windows (F13)', async () => {
    const { o, dossier } = neuf();
    expect(await lireTemoin(SRC, o)).toEqual({ classe: 'absent' });
    writeFileSync(join(dossier, 'publication'), 'un fichier');
    // Windows rend ENOENT pour un chemin sous un fichier, Linux ENOTDIR : seul le second se distingue.
    expect((await lireTemoin(SRC, o)).classe).toBe(process.platform === 'win32' ? 'absent' : 'illisible');
  });

  it('TEM-1 : une autre forme, une autre source, le numéro 0, un envoiId de 21 caractères → illisible, le champ nommé', async () => {
    const { o, temoin } = neuf();
    const cas: [Record<string, unknown>, string][] = [
      [{ ...TEMOIN, secret: 1 }, 'le témoin hors de son schéma : champ inconnu'],
      [{ ...TEMOIN, source: 'deux' }, 'le témoin est celui d’une autre source'],
      [{ ...TEMOIN, numero: 0 }, 'le témoin hors de son schéma : numero'],
      [{ ...TEMOIN, envoiId: ENVOI.slice(1) }, 'le témoin hors de son schéma : envoiId'],
      [{ ...TEMOIN, v: 2 }, 'le témoin hors de son schéma : v'],
    ];
    for (const [v, motif] of cas) {
      poser(temoin, temoinTexte(v));
      expect(await lireTemoin(SRC, o)).toEqual({ classe: 'illisible', motif });
    }
    poser(temoin, '3\n');
    expect(await lireTemoin(SRC, o)).toEqual({ classe: 'illisible', motif: 'le témoin hors de son schéma : (entier)' });
  });

  it('TEM-1 : tronqué, vide, sans saut de ligne final, non canonique, en UTF-16 → illisible, jamais un témoin à 0', async () => {
    const { o, temoin } = neuf();
    const texte = temoinTexte(TEMOIN);
    const cas: [string | Buffer, string][] = [
      [texte.slice(0, 30), 'le témoin ne finit pas par un saut de ligne'],
      [`${texte.slice(0, 30)}\n`, 'le témoin n’est pas du JSON canonique (CORPS_NON_CANONIQUE, json)'],
      ['', 'le témoin ne finit pas par un saut de ligne'],
      [texte.slice(0, -1), 'le témoin ne finit pas par un saut de ligne'],
      [`${JSON.stringify(TEMOIN, null, 1)}\n`, 'le témoin n’est pas du JSON canonique (CORPS_NON_CANONIQUE, octets)'],
      ['{"numero":1.5}\n', 'le témoin n’est pas du JSON canonique (NOMBRE_NON_ENTIER)'],
      [Buffer.from(`\uFEFF${texte}`, 'utf16le'), 'le témoin ne finit pas par un saut de ligne'],
      [Buffer.from(`\uFEFF${texte}`, 'utf16le').swap16(), 'le témoin n’est pas du JSON canonique (CORPS_NON_CANONIQUE, utf8)'],
    ];
    for (const [contenu, motif] of cas) {
      poser(temoin, contenu);
      expect(await lireTemoin(SRC, o)).toEqual({ classe: 'illisible', motif });
    }
  });

  it('TEM-1 : un dossier à la place du fichier (EISDIR), un droit refusé (EACCES simulé) → illisible, avec le code', async () => {
    const { o, temoin } = neuf();
    mkdirSync(temoin, { recursive: true });
    expect(await lireTemoin(SRC, o)).toEqual({ classe: 'illisible', motif: 'le témoin ne se lit pas (EISDIR)' });
    const refus = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    expect(await lireTemoin(SRC, { ...o, fs: { readFile: () => Promise.reject(refus) } })).toEqual({ classe: 'illisible', motif: 'le témoin ne se lit pas (EACCES)' });
    expect(await lireTemoin(SRC, { ...o, fs: { readFile: () => Promise.reject(new Error('sans code')) } })).toEqual({ classe: 'illisible', motif: 'le témoin ne se lit pas (sans code)' });
  });

  it('un témoin hors de son schéma ne s’écrit pas', async () => {
    const { o, temoin } = neuf();
    await expect(ecrireTemoin(SRC, { ...TEMOIN, numero: 0 }, o)).rejects.toThrow('un témoin hors de son schéma ne s’écrit pas');
    await expect(ecrireTemoin(SRC, { ...TEMOIN, envoiId: 'court' }, o)).rejects.toThrow(TypeError);
    expect(existsSync(temoin)).toBe(false);
  });
});

describe('TEM-2 : la copie', () => {
  const l = lignes();

  it('TEM-2 : écrite puis relue ; son contenu est la ligne d’en-tête suivie de l’export, octet pour octet', async () => {
    const { o, copie } = neuf();
    expect(await ecrireCopie(SRC, 7, l, PUBLIE, o)).toEqual({ empreinte: empreinte(l) });
    const brut = gunzipSync(readFileSync(copie));
    expect(brut.equals(Buffer.concat([Buffer.from(`copie\t{"empreinte":"${empreinte(l)}","numero":7,"publieLe":"2026-11-17T12:34:56.789Z","source":"un","v":2}\n`, 'utf8'), octetsExport(l)]))).toBe(true);
    expect(readFileSync(copie)[9]).toBe(0xff); // `compresser` : l'octet système fixé (M6 de PR-03a)
    expect(await lireCopie(SRC, o)).toEqual({ classe: 'lue', numero: 7, empreinte: empreinte(l), publieLe: '2026-11-17T12:34:56.789Z', lignes: lireExport(ecrireExport(l).compresse).lignes });
  });

  it('COPIE-1 (PR07-D16, D83) : une copie v: 1, sans date, se lit encore, sans publieLe ; une v: 2 se lit avec', async () => {
    const { o, copie } = neuf();
    const entete = { empreinte: empreinte(l), numero: 7, source: SRC, v: 1 };
    poser(copie, copieGz(entete, octetsExport(l)));
    const v1 = await lireCopie(SRC, o);
    expect(v1).toMatchObject({ classe: 'lue', numero: 7, empreinte: empreinte(l) });
    expect(v1).not.toHaveProperty('publieLe');
    poser(copie, copieGz({ ...entete, publieLe: '2026-11-17T00:00:00.001Z', v: 2 }, octetsExport(l)));
    expect(await lireCopie(SRC, o)).toMatchObject({ classe: 'lue', numero: 7, publieLe: '2026-11-17T00:00:00.001Z' });
  });

  it('COPIE-1 (D83) : v: 2 sans date, d’une date hors de la forme canonique ou avec un champ inconnu, v: 1 avec une date, v: 3 → illisible ; elles ne s’écrivent pas', async () => {
    const { o, copie } = neuf();
    const entete = { empreinte: empreinte(l), numero: 7, source: SRC };
    const cas: [Record<string, unknown>, string][] = [
      [{ ...entete, v: 2 }, 'l’en-tête de la copie hors de son schéma : publieLe'],
      [{ ...entete, v: 2, publieLe: '2026-11-17T12:34:56Z' }, 'l’en-tête de la copie hors de son schéma : publieLe'],
      [{ ...entete, v: 2, publieLe: '2026-02-30T00:00:00.000Z' }, 'l’en-tête de la copie hors de son schéma : publieLe'],
      [{ ...entete, v: 2, publieLe: 1_763_382_896_789 }, 'l’en-tête de la copie hors de son schéma : publieLe'],
      [{ ...entete, v: 1, publieLe: PUBLIE }, 'l’en-tête de la copie hors de son schéma : champ inconnu'],
      // Revue de 07-3b, R-3 : le mode strict de v: 2 ne tient qu'au `.extend` d'un `strictObject`.
      [{ ...entete, v: 2, publieLe: PUBLIE, x: 1 }, 'l’en-tête de la copie hors de son schéma : champ inconnu'],
      [{ ...entete, v: 3, publieLe: PUBLIE }, 'l’en-tête de la copie hors de son schéma : v'],
    ];
    for (const [e, motif] of cas) {
      poser(copie, copieGz(e, octetsExport(l)));
      expect(await lireCopie(SRC, o), JSON.stringify(e)).toEqual({ classe: 'illisible', motif });
    }
    rmSync(copie);
    for (const date of ['2026-11-17T12:34:56Z', '2026-02-30T00:00:00.000Z', undefined]) {
      await expect(ecrireCopie(SRC, 7, l, date as string, o)).rejects.toThrow('un en-tête hors de son schéma ne s’écrit pas');
    }
    expect(existsSync(copie)).toBe(false);
  });

  it('EXP-1 : une copie relue rend les mêmes lignes que l’export dont elle vient', async () => {
    const { o } = neuf();
    const desordre = lignes();
    desordre.episodes.reverse();
    await ecrireCopie(SRC, 3, desordre, PUBLIE, o);
    const lue = await lireCopie(SRC, o);
    expect(lue.classe === 'lue' && octetsExport(lue.lignes).equals(ecrireExport(desordre).octets)).toBe(true);
  });

  it('TEM-2 : ENOENT → absente ; un dossier à la place du fichier → illisible', async () => {
    const { o, copie } = neuf();
    expect(await lireCopie(SRC, o)).toEqual({ classe: 'absente' });
    mkdirSync(copie, { recursive: true });
    expect(await lireCopie(SRC, o)).toEqual({ classe: 'illisible', motif: 'la copie ne se lit pas (EISDIR)' });
  });

  it('TEM-2 : en-tête faux, empreinte du reste différente, autre source, numéro 0, ligne hors schéma → illisible, motif nommé', async () => {
    const { o, copie } = neuf();
    const reste = octetsExport(l);
    const entete = { empreinte: empreinte(l), numero: 7, source: SRC, v: 1 };
    const hors = Buffer.from(`episodes\t${canonique({ ...episodeL('e1'), audioUrl: 'https://x.fr/a.mp3' })}\n`, 'utf8');
    const cas: [Buffer, string][] = [
      [copieGz(entete, reste, 'copy\t'), 'la copie n’a pas de ligne d’en-tête « copie », une tabulation, un JSON'],
      [gzipSync(Buffer.from('copie\tsans fin de ligne')), 'la copie n’a pas de ligne d’en-tête « copie », une tabulation, un JSON'],
      [copieGz({ ...entete, empreinte: 'b'.repeat(64) }, reste), 'l’empreinte de l’export de la copie diffère de son en-tête'],
      [copieGz({ ...entete, source: 'deux' }, reste), 'l’en-tête de la copie est celui d’une autre source'],
      [copieGz({ ...entete, numero: 0 }, reste), 'l’en-tête de la copie hors de son schéma : numero'],
      [copieGz({ ...entete, envoiId: ENVOI }, reste), 'l’en-tête de la copie hors de son schéma : champ inconnu'],
      [gzipSync(Buffer.from(`copie\t${JSON.stringify(entete, null, 1).replaceAll('\n', '')}\n`)), 'l’en-tête de la copie n’est pas du JSON canonique (CORPS_NON_CANONIQUE, octets)'],
      [copieGz(entete, hors), 'l’export de la copie est faux : ligne 1 (episodes) champ inconnu'],
    ];
    for (const [gz, motif] of cas) {
      poser(copie, gz);
      expect(await lireCopie(SRC, o)).toEqual({ classe: 'illisible', motif });
    }
  });

  it('D60 (revue 1) : le motif d’une copie fausse cite la ligne, la table et le champ, jamais une valeur ni un message de Zod', async () => {
    const { o, copie } = neuf();
    const entete = { empreinte: empreinte(l), numero: 7, source: SRC, v: 1 };
    const secret = Buffer.from([
      'secret-table\t{}',
      `episodes\t${canonique({ ...episodeL('e1'), title: 7 })}`,
      `episodes\t${canonique(episodeL('secret-cle'))}`,
      `episodes\t${canonique(episodeL('e0'))}`,
      'oeuvres\t{"secret":1, "id":"x"}',
      '',
    ].join('\n'), 'utf8');
    poser(copie, copieGz(entete, secret));
    const c = await lireCopie(SRC, o);
    expect(c).toEqual({ classe: 'illisible', motif: 'l’export de la copie est faux : ligne 1 ; ligne 2 (episodes) title ; ligne 4 (episodes)' });
    expect(JSON.stringify(c)).not.toMatch(/secret|expected|Invalid/);
  });

  it('TEM-2 : une bombe gzip est arrêtée par la borne ; un gzip tronqué, un BOM → illisible', async () => {
    const { o, copie } = neuf();
    poser(copie, gzipSync(Buffer.alloc(4_000)));
    expect(await lireCopie(SRC, { ...o, borne: 1_000 })).toEqual({ classe: 'illisible', motif: 'la copie dépasse 1000 octets décompressés : décompression arrêtée' });
    poser(copie, copieGz({ empreinte: empreinte(l), numero: 7, source: SRC, v: 1 }, octetsExport(l)).subarray(0, 40));
    expect(await lireCopie(SRC, o)).toMatchObject({ classe: 'illisible', motif: expect.stringMatching(/^la copie ne se décompresse pas : /) });
    poser(copie, gzipSync(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`copie\t${canonique({ empreinte: empreinte(l), numero: 7, source: SRC, v: 1 })}\n`), octetsExport(l)])));
    expect(await lireCopie(SRC, o)).toEqual({ classe: 'illisible', motif: 'la copie n’a pas de ligne d’en-tête « copie », une tabulation, un JSON' });
  });

  it('un en-tête hors de son schéma ne s’écrit pas', async () => {
    const { o, copie } = neuf();
    await expect(ecrireCopie(SRC, 0, l, PUBLIE, o)).rejects.toThrow('un en-tête hors de son schéma ne s’écrit pas');
    expect(existsSync(copie)).toBe(false);
  });
});

describe('HOS-1 : chaque champ du témoin et de l’en-tête de la copie, chaque mauvais type (règle C)', () => {
  it('HOS-1 : refus nommé, jamais une exception (la ligne d’état : LEC-2, tests/bdd/lecture.test.ts)', async () => {
    const { o, temoin, copie } = neuf();
    const l = lignes();
    const entete = { empreinte: empreinte(l), numero: 7, source: SRC, v: 1 };
    for (const champ of Object.keys(TEMOIN)) {
      for (const h of HOSTILES) {
        if (champ === 'numero' && h === 3) continue; // 3 est un numéro valable
        poser(temoin, temoinTexte({ ...TEMOIN, [champ]: h }));
        const t = await lireTemoin(SRC, o);
        expect(t.classe, `${champ} = ${JSON.stringify(h)}`).toBe('illisible');
        expect(t.classe === 'illisible' && t.motif).toMatch(champ === 'source' && h === 'texte' ? /autre source/ : new RegExp(`: ${champ}$`));
      }
    }
    for (const champ of Object.keys(entete)) {
      for (const h of HOSTILES) {
        if (champ === 'numero' && h === 3) continue;
        poser(copie, copieGz({ ...entete, [champ]: h }, octetsExport(l)));
        const c = await lireCopie(SRC, o);
        expect(c.classe, `${champ} = ${JSON.stringify(h)}`).toBe('illisible');
      }
    }
  });
});

describe('TEM-3 : l’écriture atomique', () => {
  it('TEM-3 : un renommage en échec laisse l’ancien fichier intact et aucun provisoire, et l’erreur remonte', async () => {
    const { o, temoin, dossier } = neuf();
    await ecrireTemoin(SRC, TEMOIN, o);
    const avant = readFileSync(temoin);
    const panne = Object.assign(new Error('rename refusé'), { code: 'EPERM' });
    await expect(ecrireTemoin(SRC, { ...TEMOIN, numero: 43 }, { ...o, fs: { rename: () => Promise.reject(panne) } })).rejects.toBe(panne);
    expect(readFileSync(temoin).equals(avant)).toBe(true);
    expect(readdirSync(join(dossier, 'publication'))).toEqual([`temoin-${SRC}.json`]);
  });

  it('TEM-3 : une écriture en échec dont le provisoire ne se supprime pas : les deux erreurs remontent ensemble (F4)', async () => {
    const { o } = neuf();
    const panne = new Error('rename refusé');
    const nettoyage = new Error('rm refusé');
    const r = ecrireCopie(SRC, 7, lignes(), PUBLIE, { ...o, fs: { rename: () => Promise.reject(panne), rm: () => Promise.reject(nettoyage) } });
    await expect(r).rejects.toBeInstanceOf(AggregateError);
    await expect(r).rejects.toMatchObject({ errors: [panne, nettoyage], message: expect.stringMatching(/^écriture de copie-un\.gz en échec, et le provisoire \.copie-un\.gz\.\d+\.[0-9a-f]{12} n’a pas pu être supprimé$/) });
  });

  it('TEM-3 : fsync du fichier, puis du dossier hors Windows ; sous Windows, pas du dossier (les deux chemins joués)', async () => {
    for (const plateforme of ['linux', 'win32']) {
      const { o, dossier } = neuf();
      mkdirSync(join(dossier, 'publication')); // un dossier déjà là : seul lui est forcé (sa création : donneesSiteEcriture.test.ts)
      const ouverts: [string, string][] = [];
      const synchronises: string[] = [];
      const fsp = await import('node:fs/promises');
      const open = async (chemin: string, drapeaux: string) => {
        ouverts.push([chemin, drapeaux]);
        // Le dossier, sous Windows, ne s'ouvre pas pour fsync : on le simule pour jouer le chemin de Linux.
        if (chemin === join(dossier, 'publication')) return { writeFile: async () => {}, sync: async () => void synchronises.push(chemin), close: async () => {} };
        const f = await fsp.open(chemin, drapeaux);
        return { writeFile: (x: Uint8Array) => f.writeFile(x), sync: async () => { synchronises.push(chemin); await f.sync(); }, close: () => f.close() };
      };
      await ecrireTemoin(SRC, TEMOIN, { ...o, plateforme, fs: { open } });
      const attendus = plateforme === 'win32' ? 1 : 2;
      expect(synchronises, plateforme).toHaveLength(attendus);
      expect(ouverts[0][1]).toBe('wx');
      expect(ouverts.slice(1)).toEqual(plateforme === 'win32' ? [] : [[join(dossier, 'publication'), 'r']]);
      expect(await lireTemoin(SRC, o)).toMatchObject({ classe: 'lu', numero: 42 });
    }
  });

  it('TEM-3 : une erreur à la synchronisation du dossier remonte en RemplaceNonForce, sa cause gardée, le fichier final déjà en place (PR07-D67)', async () => {
    const { o, dossier, temoin } = neuf();
    mkdirSync(join(dossier, 'publication'));
    const fsp = await import('node:fs/promises');
    const panne = new Error('fsync du dossier refusé');
    const open = async (chemin: string, drapeaux: string) => {
      if (chemin === join(dossier, 'publication')) return { writeFile: async () => {}, sync: () => Promise.reject(panne), close: async () => {} };
      return fsp.open(chemin, drapeaux);
    };
    const ecrit = ecrireTemoin(SRC, TEMOIN, { ...o, plateforme: 'linux', fs: { open } });
    await expect(ecrit).rejects.toBeInstanceOf(RemplaceNonForce);
    await expect(ecrit).rejects.toMatchObject({ cause: panne, message: `temoin-${SRC}.json est remplacé, mais son dossier n’est pas forcé sur le disque` });
    expect(existsSync(temoin)).toBe(true);
  });

  it('TEM-3 : sans plateforme donnée, celle du processus ; le vrai fsync du dossier sous Linux', async () => {
    const { o } = neuf();
    await ecrireCopie(SRC, 7, lignes(), PUBLIE, o);
    expect(await lireCopie(SRC, o)).toMatchObject({ classe: 'lue', numero: 7 });
  });
});
