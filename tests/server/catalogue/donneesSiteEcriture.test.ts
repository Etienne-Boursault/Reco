/**
 * L'écriture du témoin et de la copie, suite de TEM-3 (revue 1 de PR-04b-1,
 * items 4 à 6) : deux échecs remontent ensemble, jamais l'un à la place de
 * l'autre (F4) ; un dossier de données créé à l'écriture force aussi ses
 * parents sur le disque, hors Windows ; la copie n'écrit jamais ce qu'elle
 * refuserait de relire.
 */
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ecrireCopie, ecrireTemoin, lireCopie, parentsAForcer } from '../../../src/server/catalogue/donneesSite.ts';
import type { Operations } from '../../../src/server/catalogue/donneesSite.ts';
import { episodeL, lignes, SRC } from '../../catalog/lignesFixture.ts';

/** La date d'une copie `v: 2` (PR07-D83) : sans effet sur ce que ces tests jugent. */
const PUBLIE = '2026-11-17T12:00:00.000Z';
const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
function racine(): string {
  const d = mkdtempSync(join(tmpdir(), 'donnees-ecriture-'));
  dossiers.push(d);
  return d;
}
const TEMOIN = { empreinte: 'a'.repeat(64), envoiId: 'AbCdEfGhIjKlMnOpQrSt_-', numero: 42 };

/**
 * Un `open` qui note les `fsync` ; un dossier s'ouvre par un faux (Windows ne
 * l'ouvre pas pour `fsync`) ; `pannes` fait échouer `sync` ou `close` d'un
 * fichier ou d'un dossier.
 */
function espion(pannes: { fichierSync?: Error; fichierClose?: Error; dossierSync?: Error; dossierClose?: Error } = {}) {
  const synchronises: string[] = [];
  const open: Operations['open'] = async (chemin, drapeaux) => {
    const estDossier = existsSync(chemin) && statSync(chemin).isDirectory();
    if (estDossier) {
      return {
        writeFile: async () => {},
        sync: async () => { if (pannes.dossierSync) throw pannes.dossierSync; synchronises.push(chemin); },
        close: async () => { if (pannes.dossierClose) throw pannes.dossierClose; },
      };
    }
    const f = await fsp.open(chemin, drapeaux);
    return {
      writeFile: (o: Uint8Array) => f.writeFile(o),
      sync: async () => { if (pannes.fichierSync) throw pannes.fichierSync; await f.sync(); synchronises.push(chemin); },
      close: async () => { await f.close(); if (pannes.fichierClose) throw pannes.fichierClose; },
    };
  };
  // Sous Windows, `mkdir` rend `\\?\C:\…` (vu le 16/11) : le test joue Linux jusqu'au bout, où le chemin vient nu.
  const mkdir: Operations['mkdir'] = async (chemin, options) => (await fsp.mkdir(chemin, options))?.replace(/^\\\\\?\\/, '');
  return { open, mkdir, synchronises };
}

describe('F4 (revue 1, item 4) : sync puis close en échec', () => {
  it('sync et close du fichier en échec : les deux erreurs remontent ensemble, et le provisoire est supprimé', async () => {
    const r = racine();
    const sync = new Error('sync refusé');
    const close = new Error('close refusé');
    const e = espion({ fichierSync: sync, fichierClose: close });
    const ecrit = ecrireTemoin(SRC, TEMOIN, { env: { RECO_DONNEES_DIR: r }, plateforme: 'linux', fs: { open: e.open } });
    await expect(ecrit).rejects.toBeInstanceOf(AggregateError);
    await expect(ecrit).rejects.toMatchObject({ errors: [sync, close] });
    expect((await fsp.readdir(join(r, 'publication')))).toEqual([]);
  });

  it('sync seul en échec : son erreur ; close seul en échec : la sienne', async () => {
    for (const [pannes, attendue] of [[{ fichierSync: new Error('sync') }, 'sync'], [{ fichierClose: new Error('close') }, 'close']] as const) {
      const e = espion(pannes);
      await expect(ecrireTemoin(SRC, TEMOIN, { env: { RECO_DONNEES_DIR: racine() }, plateforme: 'linux', fs: { open: e.open } })).rejects.toThrow(attendue);
    }
  });

  it('le fsync du dossier puis sa fermeture en échec : les deux erreurs remontent ensemble', async () => {
    const sync = new Error('fsync du dossier refusé');
    const close = new Error('fermeture du dossier refusée');
    const e = espion({ dossierSync: sync, dossierClose: close });
    await expect(ecrireTemoin(SRC, TEMOIN, { env: { RECO_DONNEES_DIR: racine() }, plateforme: 'linux', fs: { open: e.open } }))
      .rejects.toMatchObject({ errors: [sync, close] });
  });
});

describe('Item 5 (revue 1) : un dossier de données créé à l’écriture', () => {
  it('hors Windows, chaque dossier qui a reçu une entrée nouvelle est forcé sur le disque, de l’intérieur vers la racine', async () => {
    const r = racine();
    const donnees = join(r, 'neuf');
    const e = espion();
    await ecrireTemoin(SRC, TEMOIN, { env: { RECO_DONNEES_DIR: donnees }, plateforme: 'linux', fs: { open: e.open, mkdir: e.mkdir } });
    const publication = join(donnees, 'publication');
    // `neuf` a reçu `publication`, et `r` a reçu `neuf` ; puis le provisoire, puis `publication`, après le renommage.
    expect(e.synchronises).toHaveLength(4);
    expect([e.synchronises[0], e.synchronises[1], e.synchronises[3]]).toEqual([donnees, r, publication]);
    expect(e.synchronises[2].startsWith(join(publication, `.temoin-${SRC}.json.`))).toBe(true);
  });

  it('un dossier qui existait déjà : seul lui est forcé, après le renommage', async () => {
    const r = racine();
    await fsp.mkdir(join(r, 'publication'));
    const e = espion();
    await ecrireTemoin(SRC, TEMOIN, { env: { RECO_DONNEES_DIR: r }, plateforme: 'linux', fs: { open: e.open } });
    expect([e.synchronises.length, e.synchronises.at(-1)]).toEqual([2, join(r, 'publication')]);
  });

  it('sous Windows, aucun dossier n’est forcé (un dossier ne s’y ouvre pas pour fsync, comme PR04-D62 le note)', async () => {
    const e = espion();
    await ecrireTemoin(SRC, TEMOIN, { env: { RECO_DONNEES_DIR: join(racine(), 'neuf') }, plateforme: 'win32', fs: { open: e.open } });
    expect(e.synchronises).toHaveLength(1);
  });

  it('parentsAForcer : les dossiers de celui des données au parent du premier créé ; s’arrête à la racine si le premier n’est pas un ancêtre', () => {
    const d = join(tmpdir(), 'a', 'b', 'c');
    expect(parentsAForcer(d, d)).toEqual([dirname(d)]);
    expect(parentsAForcer(d, join(tmpdir(), 'a'))).toEqual([join(tmpdir(), 'a', 'b'), join(tmpdir(), 'a'), tmpdir()]);
    const parents = parentsAForcer(d, join(tmpdir(), 'ailleurs', 'x'));
    expect(parents.at(-1)).toBe(dirname(parents.at(-1) as string));
    expect(new Set(parents).size).toBe(parents.length);
  });
});

describe('Item 6 (revue 1) : la copie n’écrit jamais ce qu’elle refuserait de relire', () => {
  it('au-delà de la borne de relecture : refusée, rien d’écrit', async () => {
    const r = racine();
    await expect(ecrireCopie(SRC, 7, lignes(), PUBLIE, { env: { RECO_DONNEES_DIR: r }, borne: 100 })).rejects.toThrow('ecrireCopie : la copie ferait');
    expect(existsSync(join(r, 'publication'))).toBe(false);
  });

  it('une ligne que lireOctetsExport refuserait : refusée, rien d’écrit, le lieu nommé sans la valeur', async () => {
    const r = racine();
    const fautives = lignes({ episodes: [episodeL('e1', { audioUrl: 'https://secret.example/a.mp3' }), episodeL('e2'), episodeL('e3'), episodeL('e4')] });
    const ecrit = ecrireCopie(SRC, 7, fautives, PUBLIE, { env: { RECO_DONNEES_DIR: r } });
    await expect(ecrit).rejects.toThrow('ecrireCopie : la copie ne se relirait pas : ligne 2 (episodes) champ inconnu');
    await expect(ecrit).rejects.not.toThrow('secret');
    expect(existsSync(join(r, 'publication'))).toBe(false);
  });

  it('à la borne exactement, elle s’écrit et se relit', async () => {
    const r = racine();
    const o = { env: { RECO_DONNEES_DIR: r } };
    await ecrireCopie(SRC, 7, lignes(), PUBLIE, o);
    const brut = (await import('node:zlib')).gunzipSync(await fsp.readFile(join(r, 'publication', `copie-${SRC}.gz`))).length;
    await ecrireCopie(SRC, 8, lignes(), PUBLIE, { ...o, borne: brut });
    expect(await lireCopie(SRC, { ...o, borne: brut })).toMatchObject({ classe: 'lue', numero: 8 });
  });
});
