/**
 * L'écoute sur une socket Unix (PR-ATELIER, tranche D2a, 25/11 ; ATELIER-D16, S-2 ; plan § 5, partie D) :
 * - SOC-2 : l'écoute crée la socket en 0600, répond avec le bon jeton, refuse sans lui, et ne s'ouvre sur aucun port ;
 *   l'umask du processus n'est pas laissé changé ;
 * - SOC-4 : une socket restée d'un arrêt brutal est remplacée si personne ne l'écoute ; une socket écoutée, un fichier
 *   ordinaire et une socket qu'on ne peut pas sonder ne sont jamais effacés (le refus nomme le code, jamais le chemin) ;
 * - le démarrage (`demarrer`) dit « sur la socket Unix », jamais le chemin.
 * Linux seulement (socket Unix, `chmod`, `umask`) : saute sous Windows, comme ECR-2. SOC-1, la configuration, tourne partout
 * (`configurationEcoute.test.ts`). Aucune attente réelle (F15) : le processus tué se lit sur son flux et sa sortie.
 */
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { Server } from 'node:http';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { ConfigurationEcoute } from '../../src/publieur/configurationEcoute.ts';
import { demarrer, ecouter } from '../../src/publieur/ecoute.ts';
import type { DependancesEcoute } from '../../src/publieur/ecoute.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const LIGNE_FAIT = '{"v":1,"commande":"lever","code":0,"issue":"fait","texte":"BLOQUE-ECHECS-REMISE levé"}';
const LEVER = '{"blocage":"BLOQUE-ECHECS-REMISE"}';
const DOSSIER = mkdtempSync(join(tmpdir(), 'ecoute-socket-'));
const serveurs: Server[] = [];
afterEach(async () => {
  for (const s of serveurs.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});
afterAll(() => rmSync(DOSSIER, { recursive: true, force: true }));

/** Un chemin de socket neuf, dans un dossier à lui. */
const nouvelle = (): string => join(mkdtempSync(join(DOSSIER, 's-')), 'ecoute.sock');
const lancer: DependancesEcoute['lancer'] = async () => ({ etat: 'fini', code: 0, signal: null, stdout: `${LIGNE_FAIT}\n` });
const conf = (socket: string): ConfigurationEcoute => ({ socket, jeton: JETON, source: 'venus', sortieChaine: '/chaine/output', dossier: '/publication', publicationCoupee: false });
const ouvrir = async (socket: string): Promise<Server> => {
  const s = await ecouter(conf(socket), { env: { PATH: '/bin' }, journal: () => undefined, lancer });
  serveurs.push(s);
  return s;
};

/** `POST /lever` par la socket, avec l'autorisation donnée (`null` : aucune). */
const poster = (socket: string, autorisation: string | null): Promise<{ statut: number; corps: string }> =>
  new Promise((rendre, rejeter) => {
    const req = request({ socketPath: socket, path: '/lever', method: 'POST', headers: autorisation === null ? {} : { authorization: autorisation } }, (res) => {
      const morceaux: Buffer[] = [];
      res.on('data', (c: Buffer) => morceaux.push(c));
      res.on('end', () => rendre({ statut: res.statusCode ?? 0, corps: Buffer.concat(morceaux).toString('utf8') }));
    });
    req.on('error', rejeter);
    req.end(LEVER);
  });

/** Un processus qui écoute `socket`, tué net (SIGKILL) : libuv n'a pas pu effacer le fichier, comme à un arrêt brutal. */
async function socketRestee(socket: string): Promise<void> {
  const fils = spawn(process.execPath, ['-e', "require('node:net').createServer().listen(process.argv[1], () => console.log('pret'))", socket], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => fils.stdout.once('data', r));
  const fin = new Promise((r) => fils.once('exit', r));
  fils.kill('SIGKILL');
  await fin;
}

describe.skipIf(process.platform === 'win32')('SOC-2 (S-2, Linux) : l’écoute sur la socket', () => {
  it('la socket est créée en 0600, et l’écoute ne s’ouvre sur aucun port', async () => {
    const socket = nouvelle();
    const s = await ouvrir(socket);
    expect(statSync(socket).isSocket()).toBe(true);
    expect(statSync(socket).mode & 0o777).toBe(0o600);
    expect(s.address()).toBe(socket); // une chaîne : le chemin ; un port donnerait { address, family, port }
  });

  it('avec le bon jeton : 200 et la ligne du fils ; sans jeton ou avec un faux : 401', async () => {
    const socket = nouvelle();
    await ouvrir(socket);
    expect(await poster(socket, `Bearer ${JETON}`)).toEqual({ statut: 200, corps: LIGNE_FAIT });
    expect(await poster(socket, null)).toEqual({ statut: 401, corps: '{"erreur":"jeton"}' });
    expect(await poster(socket, `Bearer ${JETON.slice(0, 42)}x`)).toEqual({ statut: 401, corps: '{"erreur":"jeton"}' });
  });

  it('l’umask du processus est remis après l’ouverture', async () => {
    const avant = process.umask(0o022);
    try {
      await ouvrir(nouvelle());
      expect(process.umask(0o022)).toBe(0o022);
    } finally {
      process.umask(avant);
    }
  });
});

describe.skipIf(process.platform === 'win32')('SOC-4 (S-2, Linux) : ce qui reste au chemin de la socket', () => {
  it('une socket restée d’un arrêt brutal, que personne n’écoute : remplacée, l’écoute répond', async () => {
    const socket = nouvelle();
    await socketRestee(socket);
    expect(statSync(socket).isSocket()).toBe(true); // elle est bien restée
    await ouvrir(socket);
    expect(await poster(socket, `Bearer ${JETON}`)).toEqual({ statut: 200, corps: LIGNE_FAIT });
  });

  it('une socket que quelqu’un écoute : refus EADDRINUSE, la socket de l’autre reste en place et répond', async () => {
    const socket = nouvelle();
    const autre = createServer((_req, res) => res.end('autre'));
    serveurs.push(autre);
    await new Promise<void>((r) => autre.listen(socket, r));
    await expect(ouvrir(socket)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(statSync(socket).isSocket()).toBe(true);
    expect(await poster(socket, null)).toEqual({ statut: 200, corps: 'autre' });
  });

  it('un fichier ordinaire à ce chemin : refus ENOTSOCK, rien n’est effacé', async () => {
    const socket = nouvelle();
    writeFileSync(socket, 'mes données');
    await expect(ouvrir(socket)).rejects.toMatchObject({ code: 'ENOTSOCK' });
    expect(readFileSync(socket, 'utf8')).toBe('mes données');
  });

  it('un dossier à ce chemin : refus ENOTSOCK, il reste', async () => {
    const socket = nouvelle();
    mkdirSync(socket);
    await expect(ouvrir(socket)).rejects.toMatchObject({ code: 'ENOTSOCK' });
    expect(statSync(socket).isDirectory()).toBe(true);
  });

  it.skipIf(process.getuid?.() === 0)('une socket qu’on ne peut pas sonder (droits 000) : refus EACCES, le fichier reste', async () => {
    const socket = nouvelle();
    await socketRestee(socket);
    chmodSync(socket, 0o000);
    await expect(ouvrir(socket)).rejects.toMatchObject({ code: 'EACCES' });
    expect(statSync(socket).isSocket()).toBe(true);
  });
});

describe.skipIf(process.platform === 'win32')('SOC-4, sonde (revue 1, couverture) : une erreur de sonde autre que ECONNREFUSED', () => {
  it('refuse avec ce code, sans effacer la socket (sonde injectée : la même pour tout utilisateur, root compris)', async () => {
    const socket = nouvelle();
    await socketRestee(socket);
    const sonder = (): Socket => {
      const faux = new EventEmitter();
      queueMicrotask(() => faux.emit('error', Object.assign(new Error('refusée'), { code: 'EPERM' })));
      return faux as Socket;
    };
    await expect(ecouter(conf(socket), { env: { PATH: '/bin' }, journal: () => undefined, lancer, sonder })).rejects.toMatchObject({ code: 'EPERM' });
    expect(statSync(socket).isSocket()).toBe(true);
  });
});

describe.skipIf(process.platform === 'win32')('le démarrage sur la socket (S-2, D16)', () => {
  const jeton = join(mkdtempSync(join(DOSSIER, 'j-')), 'jeton');
  writeFileSync(jeton, `${JETON}\n`, { encoding: 'utf8', mode: 0o600 });
  const env = (socket: string): Record<string, string> => ({
    RECO_PUBLICATION_UI: '1', RECO_PUBLICATION_ECOUTE_SOCKET: socket, RECO_PUBLICATION_JETON_FICHIER: jeton,
    RECO_PUBLICATION_ECOUTE_SOURCE: 'venus', RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE: '/chaine/output', RECO_PUBLICATION_DOSSIER: '/publication', RECO_PUBLICATION: '1',
  });

  it('la socket configurée : l’écoute part dessus, et la ligne dit « la socket Unix », sans le chemin', async () => {
    const socket = nouvelle();
    const lignes: string[] = [];
    const s = (await demarrer(env(socket), { ecrire: (l) => void lignes.push(l) })) as Server;
    serveurs.push(s);
    expect(s.address()).toBe(socket);
    expect(lignes).toEqual(['[ecoute] à l’écoute sur la socket Unix']);
  });

  it('un fichier ordinaire au chemin : code 1 et une ligne qui nomme le code, jamais le chemin', async () => {
    const socket = nouvelle();
    writeFileSync(socket, 'x');
    const lignes: string[] = [];
    expect(await demarrer(env(socket), { ecrire: (l) => void lignes.push(l) })).toBe(1);
    expect(lignes).toEqual(['[ecoute] l’écoute n’a pas démarré sur la socket Unix (ENOTSOCK)']);
  });
});
