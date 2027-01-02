/**
 * Tests de `src/lib/bord/requete.mjs` : la lecture bornée d'un corps et le
 * contrôle de l'origine, partagés par `/api/vue` et les adresses du tableau de
 * bord (décision du 2026-12-01). Chaque cas ci-dessous a été vu rouge avant le
 * module (import absent), puis vert. `estPanneDuDisque` (décision du
 * 2026-12-07) se joue sur de vraies erreurs de `node:fs`.
 */
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { ENTETES_PRIVES, estPanneDuDisque, lireCorps, memeHote, repondre } from '../../src/lib/bord/requete.mjs';

afterEach(() => {
  vi.useRealTimers();
});

describe('memeHote', () => {
  const ok = { host: 'unebonnere.co', origin: 'https://unebonnere.co' };

  it('accepte le même nom d\'hôte, quels que soient le protocole et le port', () => {
    expect(memeHote(ok)).toBe(true);
    expect(memeHote({ host: 'unebonnere.co:8080', origin: 'http://unebonnere.co' })).toBe(true);
  });

  it('refuse un autre hôte', () => {
    expect(memeHote({ host: 'unebonnere.co', origin: 'https://autre.example' })).toBe(false);
    // Un sous-domaine n'est pas le même hôte.
    expect(memeHote({ host: 'unebonnere.co', origin: 'https://www.unebonnere.co' })).toBe(false);
  });

  it('refuse sans `Origin`, y compris `Origin: null` des pages sans référent', () => {
    expect(memeHote({ host: 'unebonnere.co' })).toBe(false);
    expect(memeHote({ host: 'unebonnere.co', origin: 'null' })).toBe(false);
  });

  it('refuse sans `Host`, ou avec un `Host` qui ne se lit pas', () => {
    expect(memeHote({ origin: 'https://unebonnere.co' })).toBe(false);
    expect(memeHote({ host: 'a b', origin: 'https://unebonnere.co' })).toBe(false);
  });

  it('exige `same-origin` quand `Sec-Fetch-Site` est présent', () => {
    expect(memeHote({ ...ok, 'sec-fetch-site': 'same-origin' })).toBe(true);
    expect(memeHote({ ...ok, 'sec-fetch-site': 'cross-site' })).toBe(false);
    expect(memeHote({ ...ok, 'sec-fetch-site': 'none' })).toBe(false);
  });
});

describe('lireCorps', () => {
  const requete = () => new EventEmitter();

  it('rend le corps réuni, accents compris, même coupé en plusieurs morceaux', async () => {
    const req = requete();
    const attente = lireCorps(req, 1024, 1000);
    const octets = Buffer.from('é');
    req.emit('data', Buffer.from('a'));
    req.emit('data', octets.subarray(0, 1)); // un caractère coupé entre deux morceaux
    req.emit('data', octets.subarray(1));
    req.emit('end');
    expect(await attente).toEqual({ corps: 'aé' });
  });

  it('coupe au-delà de la borne et cesse d\'écouter', async () => {
    const req = requete();
    const attente = lireCorps(req, 4, 1000);
    req.emit('data', Buffer.from('abc'));
    req.emit('data', Buffer.from('de'));
    expect(await attente).toEqual({ erreur: 'trop-gros' });
    expect(req.listenerCount('data')).toBe(0);
  });

  it('accepte un corps de la taille exacte de la borne', async () => {
    const req = requete();
    const attente = lireCorps(req, 3, 1000);
    req.emit('data', Buffer.from('abc'));
    req.emit('end');
    expect(await attente).toEqual({ corps: 'abc' });
  });

  it('dit « delai » quand le corps tarde, sans attendre la fin', async () => {
    vi.useFakeTimers();
    const req = requete();
    const attente = lireCorps(req, 1024, 5000);
    req.emit('data', Buffer.from('{"a"'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await attente).toEqual({ erreur: 'delai' });
  });

  it('dit « coupe » quand le client part (erreur ou abandon)', async () => {
    const a = requete();
    const attenteA = lireCorps(a, 1024, 1000);
    a.emit('error', new Error('reset'));
    expect(await attenteA).toEqual({ erreur: 'coupe' });

    const b = requete();
    const attenteB = lireCorps(b, 1024, 1000);
    b.emit('aborted');
    expect(await attenteB).toEqual({ erreur: 'coupe' });
  });

  it('garde un écouteur d\'erreur après la fin : un `error` tardif ne fait pas tomber le serveur', async () => {
    const req = requete();
    const attente = lireCorps(req, 1024, 1000);
    req.emit('end');
    await attente;
    expect(() => req.emit('error', new Error('tardif'))).not.toThrow();
  });
});

describe('estPanneDuDisque', () => {
  const erreurDe = (appel: () => unknown): any => {
    try {
      appel();
    } catch (err) {
      return err;
    }
    throw new Error('l’appel devait lever');
  };

  it('reconnaît une vraie erreur de `node:fs` (elle porte `code` et `syscall`)', () => {
    expect(estPanneDuDisque(erreurDe(() => readFileSync(path.join(tmpdir(), 'reco-absent', 'x.json'))))).toBe(true);
    expect(estPanneDuDisque(erreurDe(() => writeFileSync(tmpdir(), 'x')))).toBe(true); // un dossier
  });

  it('ne prend pas un défaut du code pour une panne du disque', () => {
    expect(estPanneDuDisque(new TypeError('x est indéfini'))).toBe(false);
    expect(estPanneDuDisque(Object.assign(new Error('x'), { code: 'EACCES' }))).toBe(false); // sans `syscall`
    expect(estPanneDuDisque(Object.assign(new Error('x'), { syscall: 'open' }))).toBe(false); // sans `code`
    expect(estPanneDuDisque(Object.assign(new Error('x'), { code: 13, syscall: 'open' }))).toBe(false);
    expect(estPanneDuDisque(null)).toBe(false);
    expect(estPanneDuDisque(undefined)).toBe(false);
  });
});

describe('repondre et ENTETES_PRIVES', () => {
  it('répond sans corps avec les en-têtes donnés', () => {
    const res = { writeHead: vi.fn(), end: vi.fn() };
    repondre(res, 405, { Allow: 'POST' });
    expect(res.writeHead).toHaveBeenCalledWith(405, { Allow: 'POST' });
    expect(res.end).toHaveBeenCalledWith();
  });

  it('répond avec un corps quand on en donne un', () => {
    const res = { writeHead: vi.fn(), end: vi.fn() };
    repondre(res, 400, {}, 'format refusé');
    expect(res.end).toHaveBeenCalledWith('format refusé');
  });

  it('les adresses du tableau de bord ne se gardent pas en cache et ne livrent un référent qu’au site', () => {
    expect(ENTETES_PRIVES['Cache-Control']).toBe('no-store');
    expect(ENTETES_PRIVES['Referrer-Policy']).toBe('same-origin');
  });
});
