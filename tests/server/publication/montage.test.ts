/**
 * Le montage des routes de publication dans le serveur de la V2 (plan PR-07
 * § 4.3.2, PR07-D22, D50, D73 à D75 ; § 5.3, ROUTE-1, ROUTE-2, ROUTE-4 (la
 * panne), ROUTE-6 et ROUTE-8) : le rang 0 de `traiter` (`serveur.mjs`) et les
 * réponses écrites sans `.ts` (`catalogue/routes.mjs`), par un vrai serveur
 * sur un port libre et un faux gestionnaire d'Astro. Les attendus (statuts,
 * codes, messages) s'écrivent en dur ; ROUTE-7 compare les deux messages de
 * `routes.mjs` à la table de `refus.ts` (`routes.test.ts`).
 */
import type http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { publicationEnPanne, repondreJson } from '../../../src/server/catalogue/routes.mjs';
import { creerServeur } from '../../../src/server/serveur.mjs';
import { catalogueOuvert, demander, demarrer } from '../_client.ts';

const racine = mkdtempSync(join(tmpdir(), 'reco-montage-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));
let arreter: (() => Promise<void>) | null = null;
afterEach(async () => {
  await arreter?.();
  arreter = null;
});

const INCONNUE = { erreur: 'inconnue', message: 'Cette route n’existe pas.' };
const CONFIGURATION = { erreur: 'configuration', message: 'La publication est mal configurée.' };
const fauxService = () => ({
  source: 'base', capture: () => ({ courant: null, precedent: null }), etat: () => ({ etat: 'vide', causes: [] }), enDemarrage: () => false,
  publicationVide: () => ({ numero: 0, empreinte: 'e'.repeat(64), source: 'base' }),
});

/** Un serveur de la V2 ; `astro` note les adresses qu'il reçoit. */
async function serveur(catalogue: Record<string, unknown>) {
  const astro: string[] = [];
  const mesurer = vi.fn();
  const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
    astro.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('astro');
  };
  const s = creerServeur(handler, racine, mesurer, catalogue);
  const d = await demarrer(s);
  arreter = async () => {
    s.closeAllConnections();
    await d.arreter();
  };
  return { port: d.port, astro, mesurer };
}
const json = (r: { texte: string }): unknown => JSON.parse(r.texte);

describe('ROUTE-1 : sans publication, le préfixe répond 404 inconnue', () => {
  it('ROUTE-1 : catalogue sans publication (RECO_PUBLICATION_CLES absente) : 404 inconnue en JSON pour chaque action et chaque méthode', async () => {
    const { port, astro } = await serveur({ service: fauxService(), ferme: false, buildId: '' });
    for (const chemin of ['/api/_publication/lot', '/api/_publication/complet', '/api/_publication/etat', '/api/_publication/x']) {
      for (const methode of ['POST', 'GET']) {
        const r = await demander(port, chemin, { methode });
        expect([r.statut, json(r), r.entetes.connection, r.entetes['cache-control']]).toEqual([404, INCONNUE, 'close', 'no-store']);
      }
    }
    expect(astro).toEqual([]);
  });
});

describe('ROUTE-2 : le rang 0 passe avant la mesure, le 503 du catalogue et les redirections', () => {
  it('ROUTE-2 : la mesure jamais appelée ; un catalogue fermé et une redirection du chemin n’arrêtent pas les routes', async () => {
    const vus: string[] = [];
    const publication = { traiter: async (req: http.IncomingMessage, res: http.ServerResponse) => { vus.push(`${req.method} ${req.url}`); repondreJson(res, 200, { resultat: 'faux' }); }, arreter: () => undefined };
    // Fermé, le 503 suivrait ; ouvert, une redirection de l'instantané sur le chemin partirait au rang 3.
    const ferme = { service: fauxService(), ferme: true, buildId: '', publication };
    const redirige = { ...catalogueOuvert(new Map([['/api/_publication/lot', '/ailleurs/']])), publication };
    for (const catalogue of [ferme, redirige]) {
      const { port, astro, mesurer } = await serveur(catalogue);
      const r = await demander(port, '/api/_publication/lot', { methode: 'POST' });
      // Et en GET : la redirection ne part que pour GET et HEAD.
      const g = await demander(port, '/api/_publication/lot');
      expect([r.statut, json(r), g.statut]).toEqual([200, { resultat: 'faux' }, 200]);
      expect([vus.splice(0), astro, mesurer.mock.calls.length]).toEqual([['POST /api/_publication/lot', 'GET /api/_publication/lot'], [], 0]);
      await arreter?.();
      arreter = null;
    }
  });
});

describe('ROUTE-8 et ROUTE-3 (le préfixe, D50, D75)', () => {
  it('ROUTE-8 : /api/_publication sans barre et tout chemin du préfixe vont à la publication ; /api/_publicationx suit le reste du site', async () => {
    const vus: string[] = [];
    const publication = { traiter: async (req: http.IncomingMessage, res: http.ServerResponse) => { vus.push(req.url as string); repondreJson(res, 404, INCONNUE, { fermer: true }); }, arreter: () => undefined };
    const { port, mesurer } = await serveur({ service: fauxService(), ferme: false, buildId: '', publication });
    for (const c of ['/api/_publication', '/api/_publication/', '/api/_publication/lot?x=1', '/api/_publication/lot/', '/api/_publication/Lot', '/api/_publication?x=1']) {
      expect((await demander(port, c, { methode: 'POST' })).statut).toBe(404);
    }
    expect(vus).toEqual(['/api/_publication', '/api/_publication/', '/api/_publication/lot?x=1', '/api/_publication/lot/', '/api/_publication/Lot', '/api/_publication?x=1']);
    expect(mesurer.mock.calls.length).toBe(0);
    // Hors du préfixe : la mesure, puis le 503 d'un catalogue sans instantané, comme toute page.
    const x = await demander(port, '/api/_publicationx', { methode: 'POST' });
    expect([x.statut, x.entetes['retry-after'], vus.length, mesurer.mock.calls.length]).toEqual([503, '30', 6, 1]);
  });
});

describe('ROUTE-4 (D73) et ROUTE-6 : la publication en panne, les en-têtes', () => {
  it('ROUTE-4 : la publication en panne répond 503 configuration sur tout le préfixe, sans Retry-After', async () => {
    const panne = publicationEnPanne();
    const { port } = await serveur({ service: fauxService(), ferme: false, buildId: '', publication: panne });
    for (const c of ['/api/_publication/lot', '/api/_publication/etat', '/api/_publication']) {
      const r = await demander(port, c, { methode: 'POST' });
      expect([r.statut, json(r), r.entetes['retry-after']]).toEqual([503, CONFIGURATION, undefined]);
    }
    expect(panne.arreter()).toBeUndefined();
  });

  it('ROUTE-6 : toute réponse des routes porte no-store, le JSON en UTF-8, et aucun Content-Encoding, même avec Accept-Encoding: gzip', async () => {
    // Un corps de 4 Kio : au-delà du seuil de compression du site (`TAILLE_MINI`, 1 Kio).
    const gros = { resultat: 'faux', texte: 'é'.repeat(2048) };
    const publication = { traiter: async (_q: unknown, res: http.ServerResponse) => repondreJson(res, 200, gros), arreter: () => undefined };
    const { port } = await serveur({ service: fauxService(), ferme: false, buildId: '', publication });
    const r = await demander(port, '/api/_publication/lot', { methode: 'POST', entetes: { 'Accept-Encoding': 'gzip' } });
    expect([r.entetes['cache-control'], r.entetes['content-type'], r.entetes['content-encoding'], r.entetes.vary, r.entetes['content-length'], r.brut.toString('utf8')])
      .toEqual(['no-store', 'application/json; charset=utf-8', undefined, undefined, String(Buffer.byteLength(JSON.stringify(gros))), JSON.stringify(gros)]);
  });

  it('D79 : fermer : quand Node appelle destroySoon, la connexion est fermée en écriture, puis détruite 2 s plus tard (horloge simulée)', () => {
    vi.useFakeTimers();
    try {
      const vu: string[] = [];
      const socket = { end: () => void vu.push('end'), destroy: () => void vu.push('destroy'), destroySoon: () => void vu.push('destroySoon de Node') };
      const res = { socket, writeHead: () => undefined, end: () => undefined };
      repondreJson(res, 401, { erreur: 'sceau' }, { fermer: true });
      socket.destroySoon();
      expect(vu).toEqual(['end']);
      vi.advanceTimersByTime(1_999);
      expect(vu).toEqual(['end']);
      vi.advanceTimersByTime(1);
      expect(vu).toEqual(['end', 'destroy']);
      const garde = { ...socket, destroySoon: () => void vu.push('destroySoon de Node') };
      repondreJson({ ...res, socket: garde }, 200, {}, {});
      garde.destroySoon();
      expect(vu.at(-1)).toBe('destroySoon de Node');
    } finally {
      vi.useRealTimers();
    }
  });

  it('repondreJson : une réponse sans socket (le client déjà parti) s’écrit sans lever', () => {
    const ecrit: unknown[] = [];
    const res = { socket: null, writeHead: (s: number, e: object) => void ecrit.push(s, e), end: (t: string) => void ecrit.push(t) };
    repondreJson(res, 404, INCONNUE, { fermer: true });
    expect(ecrit[0]).toBe(404);
    expect((ecrit[1] as Record<string, string>).Connection).toBe('close');
  });
});
