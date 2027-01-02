/**
 * Le service de `/vignettes/<nom>` (rang 3 bis de `traiterV2` ; PR-10, PR10-D8,
 * 24/11/2026 ; plan PR-10 § 4.3 et § 6.1, lignes de la tranche 8), joué par le
 * vrai serveur (`creerServeur`) sur un faux service dont la capture porte des
 * index faits à la main. Le build (`racine/vignettes/`) et le dossier de
 * données (`<données>/vignettes/<sha256>`) sont des dossiers temporaires, un
 * par test : la mémoire du module (type par fichier) est rangée par chemin complet.
 * Le build ne sert que de piège : aucune réponse ne doit en venir (tranche 10
 * de PR-SANS-DONNEES, 31/12/2026).
 *
 * Le rang 3 bis rend `W/"<taille>-<date>"` (R1.2 : les octets ne sont pas vérifiés).
 * Les fichiers du dossier ont la date fixe `DATE_S` : l'ETag attendu s'écrit en dur.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creerServeur } from '../../../src/server/serveur.mjs';
import { demander, demarrer } from '../_client.ts';

/** Les pannes de `statSync`, par chemin (F4 : une lecture impossible se journalise). */
const panne = vi.hoisted(() => ({ stat: undefined as ((chemin: string) => unknown) | undefined, flux: false }));
vi.mock('node:fs', async (original) => {
  const vrai = await original<typeof import('node:fs')>();
  return {
    ...vrai,
    statSync: (...a: Parameters<typeof vrai.statSync>) => {
      const e = panne.stat?.(String(a[0]));
      if (e) throw e;
      return vrai.statSync(...a);
    },
    // Un flux qui échoue à la lecture : la réponse est coupée, le processus reste debout.
    createReadStream: (...a: Parameters<typeof vrai.createReadStream>) => (panne.flux ? vrai.createReadStream(join(String(a[0]), 'absent')) : vrai.createReadStream(...a)),
  };
});

const JPEG = (texte: string): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(texte)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png')]);
const sha = (o: Buffer): string => createHash('sha256').update(o).digest('hex');
const NOM = 'yt-AAAAAAAAAAA-mq.jpg';
const ANCIEN = 'yt-BBBBBBBBBBB-hq.jpg';
/** La date des fichiers du dossier de données, en secondes (1 700 000 000 000 ms) : l'ETag faible s'écrit `W/"<taille>-1700000000000"`. */
const DATE_S = 1_700_000_000;
const ETAG = (o: Buffer, ms = DATE_S * 1000): string => `W/"${o.length}-${ms}"`;

const dossiers: string[] = [];
let arreter: (() => Promise<void>) | null = null;
afterEach(async () => {
  panne.stat = undefined;
  panne.flux = false;
  vi.restoreAllMocks();
  if (arreter) await arreter();
  arreter = null;
});
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

/** Un build et un dossier de données neufs ; `donnees` est `<tmp>/donnees/vignettes`. */
function lieux() {
  const tmp = mkdtempSync(join(tmpdir(), 'reco-vign-'));
  dossiers.push(tmp);
  const racine = join(tmp, 'client');
  const donnees = join(tmp, 'donnees', 'vignettes');
  mkdirSync(join(racine, 'vignettes'), { recursive: true });
  mkdirSync(donnees, { recursive: true });
  return {
    tmp, racine, donnees,
    auBuild: (nom: string, o: Buffer) => writeFileSync(join(racine, 'vignettes', nom), o),
    auDossier: (o: Buffer, nom = sha(o), date = DATE_S) => {
      writeFileSync(join(donnees, nom), o);
      utimesSync(join(donnees, nom), date, date);
    },
  };
}

/** Un instantané réduit à ce que lit le serveur : son numéro, son empreinte (le `p`), ses redirections, son index des vignettes. */
const instantane = (numero: number, vignettes: Record<string, string>) => ({ numero, empreinte: 'e'.repeat(64), index: { redirections: new Map(), vignettes: new Map(Object.entries(vignettes)) } });
type Capture = { courant: unknown; precedent: unknown };

async function monter(racine: string, capture: () => Capture, vignettes: string | undefined, ferme = false) {
  const astro = vi.fn((_req: unknown, res: { writeHead: (s: number, e: object) => void; end: (c: string) => void }) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('astro');
  });
  const catalogue = { service: { capture, enDemarrage: () => false, etat: () => ({ etat: 'ok', causes: [] }) }, ferme, buildId: '', vignettes };
  const r = await demarrer(creerServeur(astro, racine, () => () => undefined, catalogue));
  arreter = r.arreter;
  return { port: r.port, astro };
}
const journal = () => vi.spyOn(console, 'log').mockImplementation(() => undefined);
const lignes = (j: ReturnType<typeof journal>): string[] => j.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[vignettes]'));

describe('rang 3 bis (PR10-D8) : /vignettes/<nom> par l’index de la publication', () => {
  it('VS-1 : un nom de l’index : 200, les octets du dossier de données, image/jpeg, ETag faible, nosniff, max-age=0, must-revalidate', async () => {
    const l = lieux();
    const o = JPEG('dossier');
    l.auDossier(o);
    l.auBuild(NOM, JPEG('build, autre'));
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null }), l.donnees);
    const r = await demander(port, `/vignettes/${NOM}`);
    expect([r.statut, r.brut.equals(o), r.entetes['content-type'], r.entetes.etag, r.entetes['x-content-type-options'], r.entetes['cache-control'], r.entetes['content-length']])
      .toEqual([200, true, 'image/jpeg', ETAG(o), 'nosniff', 'public, max-age=0, must-revalidate', String(o.length)]);
  });

  it('VS-2 : If-None-Match égal à l’ETag : 304 sans corps ; HEAD : les en-têtes du 200, sans corps', async () => {
    const l = lieux();
    const o = JPEG('dossier');
    l.auDossier(o);
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null }), l.donnees);
    const r304 = await demander(port, `/vignettes/${NOM}`, { entetes: { 'If-None-Match': ETAG(o) } });
    expect([r304.statut, r304.brut.length, r304.entetes.etag, r304.entetes['cache-control'], r304.entetes['x-content-type-options']])
      .toEqual([304, 0, ETAG(o), 'public, max-age=0, must-revalidate', 'nosniff']);
    const autre = await demander(port, `/vignettes/${NOM}`, { entetes: { 'If-None-Match': `"${sha(o)}"` } });
    expect(autre.statut).toBe(200);
    const tete = await demander(port, `/vignettes/${NOM}`, { methode: 'HEAD' });
    expect([tete.statut, tete.brut.length, tete.entetes['content-type'], tete.entetes['content-length'], tete.entetes.etag])
      .toEqual([200, 0, 'image/jpeg', String(o.length), ETAG(o)]);
  });

  it('VS-3 : le type vient des octets, jamais de l’extension : un ep-….png qui contient un JPEG part en image/jpeg, un PNG en image/png', async () => {
    const l = lieux();
    const jpeg = JPEG('sous un nom png');
    l.auDossier(jpeg);
    l.auDossier(PNG);
    const nomPng = 'ep-0123456789ab.png';
    const nomJpg = 'ep-ba9876543210.jpg';
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [nomPng]: sha(jpeg), [nomJpg]: sha(PNG) }), precedent: null }), l.donnees);
    expect((await demander(port, `/vignettes/${nomPng}`)).entetes['content-type']).toBe('image/jpeg');
    expect((await demander(port, `/vignettes/${nomJpg}`)).entetes['content-type']).toBe('image/png');
  });

  it('VS-4 : absente du dossier : 404, même avec la même image au build ; une ligne de journal par nom et par instantané', async () => {
    const l = lieux();
    const o = JPEG('au build');
    l.auBuild(NOM, o);
    const j = journal();
    const { port, astro } = await monter(l.racine, () => ({ courant: instantane(7, { [NOM]: sha(o) }), precedent: null }), l.donnees);
    for (let i = 0; i < 2; i++) {
      const r = await demander(port, `/vignettes/${NOM}`);
      expect([r.statut, r.texte]).toEqual([404, 'Page introuvable']);
    }
    expect(astro.mock.calls).toHaveLength(0);
    expect(lignes(j)).toEqual([`[vignettes] n° 7 : ${NOM} (${sha(o).slice(0, 8)}) absente du dossier de données, ou d’un type non reconnu : 404 (PR10-D8)`]);
  });

  it('VS-5 : présente mais d’un type non reconnu : 404, jamais un type inventé, même avec la bonne image au build', async () => {
    const l = lieux();
    const o = JPEG('la bonne');
    l.auDossier(Buffer.from('{}'), sha(o));
    l.auBuild(NOM, o);
    const j = journal();
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null }), l.donnees);
    expect((await demander(port, `/vignettes/${NOM}`)).statut).toBe(404);
    expect(lignes(j)).toHaveLength(1);
  });

  it('VS-6 : renommage : le courant ne connaît que le nouveau nom, le précédent l’ancien : les deux servis ; le précédent relâché, l’ancien va au rendu', async () => {
    const l = lieux();
    const o = JPEG('la même image');
    l.auDossier(o);
    l.auBuild(ANCIEN, JPEG('copie du build sous l’ancien nom'));
    let capture: Capture = { courant: instantane(8, { [NOM]: sha(o) }), precedent: instantane(7, { [ANCIEN]: sha(o) }) };
    const { port } = await monter(l.racine, () => capture, l.donnees);
    for (const nom of [NOM, ANCIEN]) {
      const r = await demander(port, `/vignettes/${nom}`);
      expect([nom, r.statut, r.brut.equals(o), r.entetes.etag]).toEqual([nom, 200, true, ETAG(o)]);
    }
    capture = { courant: capture.courant, precedent: null };
    // Le rendu d'Astro y répond 404 ; le faux de ce test dit « astro ».
    expect((await demander(port, `/vignettes/${ANCIEN}`)).texte).toBe('astro');
  });

  it('VS-7 : /vignettes/..%2F..%2Fpackage.json et /vignettes/<64 hex> ne sont jamais lus dans le dossier de données', async () => {
    const l = lieux();
    const o = JPEG('rangée');
    l.auDossier(o);
    writeFileSync(join(l.tmp, 'package.json'), 'secret du dossier');
    const { port, astro } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null }), l.donnees);
    for (const chemin of ['/vignettes/..%2F..%2Fpackage.json', `/vignettes/${sha(o)}`, `/vignettes/..%2F${sha(o)}`]) {
      const r = await demander(port, chemin);
      expect([chemin, r.texte]).toEqual([chemin, 'astro']);
    }
    expect(astro.mock.calls).toHaveLength(3);
  });

  it('VS-8 : hors format, nom absent des index, autre méthode, sans dossier de données : au rendu, jamais le fichier du build', async () => {
    const l = lieux();
    const o = JPEG('rangée');
    l.auDossier(o);
    const horsIndex = 'yt-CCCCCCCCCCC-mq.jpg';
    for (const nom of [NOM, horsIndex, 'vieille.jpg']) l.auBuild(nom, JPEG('copie du build'));
    const capture = () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null });
    const avec = await monter(l.racine, capture, l.donnees);
    for (const [methode, nom] of [['GET', horsIndex], ['GET', 'vieille.jpg'], ['POST', NOM]]) {
      expect([methode, nom, (await demander(avec.port, `/vignettes/${nom}`, { methode })).texte]).toEqual([methode, nom, 'astro']);
    }
    await arreter?.();
    const sansDossier = await monter(l.racine, capture, undefined);
    expect((await demander(sansDossier.port, `/vignettes/${NOM}`)).texte).toBe('astro');
  });

  it('VS-11 : sans instantané, ou catalogue fermé : le 503 d’une page, ni le dossier de données ni le build', async () => {
    const l = lieux();
    const o = JPEG('rangée');
    l.auDossier(o);
    l.auBuild(NOM, o);
    l.auBuild('vieille.jpg', o);
    const sansInstantane = () => monter(l.racine, () => ({ courant: null, precedent: null }), l.donnees);
    const ferme = () => monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null }), l.donnees, true);
    for (const [etat, ouvrir] of Object.entries({ sansInstantane, ferme })) {
      const { port } = await ouvrir();
      const page = await demander(port, '/un/films/');
      expect([etat, page.statut]).toEqual([etat, 503]);
      for (const nom of [NOM, 'vieille.jpg']) {
        const r = await demander(port, `/vignettes/${nom}`);
        expect([etat, nom, r.statut, r.texte]).toEqual([etat, nom, 503, page.texte]);
      }
      await arreter?.();
      arreter = null;
    }
  });

  it('VS-12 : aucune autre écriture de l’adresse n’atteint le fichier du build', async () => {
    const l = lieux();
    l.auBuild(NOM, JPEG('copie du build'));
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, {}), precedent: null }), l.donnees);
    for (const chemin of [
      `/%76ignettes/${NOM}`, `/icons/../vignettes/${NOM}`, `/icons/%2e%2e/vignettes/${NOM}`, `//vignettes/${NOM}`,
      `/Vignettes/${NOM}`, `/vignettes%2F${NOM}`, `/vignettes%5C${NOM}`,
    ]) {
      expect([chemin, (await demander(port, chemin)).texte]).toEqual([chemin, 'astro']);
    }
  });

  it('VS-9 (F4) : une lecture impossible du dossier de données (autre qu’absente) : 404, et le journal dit le nom et le code', async () => {
    const l = lieux();
    const o = JPEG('rangée');
    l.auDossier(o);
    l.auBuild(NOM, o);
    panne.stat = (chemin) => (chemin.endsWith(sha(o)) ? Object.assign(new Error('refusé'), { code: 'EACCES' }) : undefined);
    const j = journal();
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null }), l.donnees);
    expect((await demander(port, `/vignettes/${NOM}`)).statut).toBe(404);
    expect(lignes(j)).toEqual([`[vignettes] n° 3 : ${NOM} (${sha(o).slice(0, 8)}) illisible (EACCES) : 404 (PR10-D8)`]);
  });

  it('R1.2 : un fichier tronqué, puis réparé par venus sous le même SHA-256 : l’ancien ETag ne donne plus 304, le nouveau l’emporte', async () => {
    const l = lieux();
    const entier = JPEG('les octets entiers de la vignette');
    const tronque = entier.subarray(0, 8);
    l.auDossier(tronque, sha(entier));
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(entier) }), precedent: null }), l.donnees);
    const avant = await demander(port, `/vignettes/${NOM}`);
    expect([avant.statut, avant.entetes.etag]).toEqual([200, `W/"8-1700000000000"`]);
    l.auDossier(entier, sha(entier), DATE_S + 100);
    const apres = await demander(port, `/vignettes/${NOM}`, { entetes: { 'If-None-Match': `W/"8-1700000000000"` } });
    expect([apres.statut, apres.brut.equals(entier), apres.entetes.etag]).toEqual([200, true, ETAG(entier, 1_700_000_100_000)]);
  });

  it('R1.8 : un fichier réécrit avec une autre signature sous le même chemin : le type suit les nouveaux octets', async () => {
    const l = lieux();
    const jpeg = JPEG('d’abord un JPEG');
    l.auDossier(jpeg, sha(PNG));
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(PNG) }), precedent: null }), l.donnees);
    expect((await demander(port, `/vignettes/${NOM}`)).entetes['content-type']).toBe('image/jpeg');
    l.auDossier(PNG, sha(PNG), DATE_S + 100);
    expect((await demander(port, `/vignettes/${NOM}`)).entetes['content-type']).toBe('image/png');
  });

  it('VS-10 : une lecture qui échoue pendant l’envoi coupe la réponse, sans arrêter le serveur', async () => {
    const l = lieux();
    const o = JPEG('rangée');
    l.auDossier(o);
    const { port } = await monter(l.racine, () => ({ courant: instantane(3, { [NOM]: sha(o) }), precedent: null }), l.donnees);
    panne.flux = true;
    await expect(demander(port, `/vignettes/${NOM}`)).rejects.toThrow();
    panne.flux = false;
    expect((await demander(port, `/vignettes/${NOM}`)).brut.equals(o)).toBe(true);
  });
});
