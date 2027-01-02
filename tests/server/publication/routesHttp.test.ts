/**
 * HTTP-1 (plan PR-07 § 5.3 et § 18.6 ; PR07-D49, D69, D79 ; M6) : les routes
 * par le vrai serveur (`creerServeur`, son rang 0), un faux gestionnaire
 * d'Astro et la base de test. Les réponses en JSON de la table ; la connexion
 * fermée sur un refus anticipé, le serveur ayant reçu moins de 8 Mio d'un
 * client qui en annonce 64 (son `socket.bytesRead`, jamais une durée, F15) ;
 * le client qui coupe pendant le corps, ou qui part pendant `appliquer`.
 */
import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import type http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { avecConnexion } from '../../../src/server/bdd/connexion.ts';
import type { Base } from '../../../src/server/bdd/connexion.ts';
import { ecrireCopie, ecrireTemoin } from '../../../src/server/catalogue/donneesSite.ts';
import { creerJournalEnvois } from '../../../src/server/publication/journalEnvois.ts';
import { migrer, MIGRATIONS } from '../../../src/server/publication/migrations/index.ts';
import { creerPublication } from '../../../src/server/publication/routes.ts';
import type { ContextePublication } from '../../../src/server/publication/routes.ts';
import { creerServeur } from '../../../src/server/serveur.mjs';
import { banc, iso, L, lot, nouvelId, point, remettre, scellerEnvoi, T0 } from '../../bdd/aidesAppliquer.ts';
import type { Banc } from '../../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../../bdd/base.ts';
import type { BaseDeTest } from '../../bdd/base.ts';
import { SRC } from '../../catalog/lignesFixture.ts';
import { contexte, enveloppe, POSTE, scellee, VENUS } from './aidesGuichet.ts';
import { enClair, envoyer } from './aidesRoutes.ts';

const MIO = 1024 * 1024;
const racine = mkdtempSync(join(tmpdir(), 'reco-http1-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));

/** Une connexion brute : les en-têtes, puis le corps par morceaux de 64 Kio jusqu'à la fermeture ou `total`. */
function brute(port: number, entete: string, total: number): Promise<{ statut: string; reponse: string }> {
  return new Promise((resoudre) => {
    const s = net.connect(port, '127.0.0.1');
    let recu = '';
    let ecrit = 0;
    let fini = false;
    const finir = (): void => {
      if (fini) return;
      fini = true;
      resoudre({ statut: recu.split('\r\n')[0], reponse: recu });
    };
    s.on('data', (d) => { recu += d.toString('latin1'); });
    s.on('error', finir);
    s.on('close', finir);
    s.write(entete);
    const morceau = Buffer.alloc(64 * 1024, 0x61);
    const pousser = (): void => {
      while (ecrit < total && !fini) {
        ecrit += morceau.length;
        if (!s.write(morceau)) return void s.once('drain', pousser);
      }
    };
    pousser();
  });
}
const enTetes = (h: Record<string, string | undefined>, longueur: number): string =>
  `POST /api/_publication/lot HTTP/1.1\r\nHost: x\r\n${Object.entries(h).filter(([k]) => k !== 'content-length').map(([k, v]) => `${k}: ${v}\r\n`).join('')}Content-Length: ${longueur}\r\n\r\n`;

describe.runIf(BASE)('HTTP-1 : les routes par le vrai serveur, sur la base de test', () => {
  let bt: BaseDeTest;
  let base: Base;
  let b: Banc;
  let port: number;
  let serveur: http.Server;
  let traites: Promise<void>[];
  let sockets: net.Socket[];
  let ctx: ContextePublication;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    await remettre(base, L(0), 41);
    await avecConnexion(base, (s) => s.requete('DELETE FROM envois'));
    b = banc(base);
    await ecrireTemoin(SRC, { ...point(41, L(0)), envoiId: nouvelId() }, b.o);
    await ecrireCopie(SRC, 41, L(0), iso(T0), b.o);
    const minuteries = { planifier: () => () => undefined };
    ctx = { ...contexte(), ...b.ctx, vecteurs: [], envois: creerJournalEnvois({ base, maintenant: () => T0, minuteries, journal: b.ctx.journal }) };
    const pub = creerPublication(ctx);
    traites = [];
    sockets = [];
    const publication = { traiter: (q: http.IncomingMessage, s: http.ServerResponse) => { const p = pub.traiter(q, s); traites.push(p); return p; }, arreter: () => pub.arreter() };
    serveur = creerServeur(() => { throw new Error('Astro atteint'); }, racine, () => undefined, { service: null, ferme: false, buildId: '', publication });
    serveur.on('connection', (s: net.Socket) => sockets.push(s));
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    port = (serveur.address() as AddressInfo).port;
  });
  afterEach(async () => {
    await Promise.all(traites);
    serveur.closeAllConnections();
    await new Promise((r) => serveur.close(r));
    b.fermer();
  });
  const lignesEnvois = (): Promise<unknown[]> => avecConnexion(base, (s) => s.requete('SELECT issue, motif FROM envois ORDER BY id'));

  it('HTTP-1 : un lot juste 200, un sceau faux 401, une bombe gzip 413, un départ périmé 409 : chaque réponse en JSON de la table', async () => {
    const juste = await envoyer(port, '/api/_publication/lot', await enClair(scellerEnvoi(lot(L(0), L(1), point(41, L(0))))));
    expect([juste.statut, juste.corps.resultat, juste.corps.numero, juste.corps.copie]).toEqual([200, 'applique', 42, 'ecrite']);
    const sceau = await enClair(scellerEnvoi(lot(L(1), L(2), point(42, L(1)))));
    const faux = await envoyer(port, '/api/_publication/lot', { entetes: { ...sceau.entetes, 'x-reco-sceau': `${VENUS}:${'A'.repeat(86)}` }, corps: sceau.corps });
    expect([faux.statut, faux.corps.erreur]).toEqual([401, 'sceau']);
    const bombe = gzipSync(Buffer.alloc(40 * MIO, 0x20));
    const env = enveloppe('lot', bombe, { envoiId: nouvelId(), base: point(42, L(1)), apres: point(43, L(2)) });
    (env.corps as Record<string, unknown>).encodage = 'gzip';
    const gz = await envoyer(port, '/api/_publication/lot', await enClair(scellee('lot', { env, corps: bombe })));
    expect([gz.statut, gz.corps.erreur, gz.corps.limite]).toEqual([413, 'trop-gros', 32 * MIO]);
    const perime = await envoyer(port, '/api/_publication/lot', await enClair(scellerEnvoi(lot(L(5), L(6), point(42, L(5))))));
    expect([perime.statut, perime.corps.erreur]).toEqual([409, 'depart']);
    await Promise.all(traites);
    expect(await lignesEnvois()).toEqual([{ issue: 'ok', motif: 'applique' }, { issue: 'refus', motif: 'trop-gros' }, { issue: 'refus', motif: 'depart' }]);
  });

  it('HTTP-1 (D49, D79) : 64 Mio annoncés sans clé connue, ou une remise sous la clé du poste : le code lu, Connection: close, moins de 8 Mio reçus', async () => {
    const sansCle = scellee('lot', { env: enveloppe('lot', Buffer.alloc(0), { cleId: 'inconnue' }), cle: 'inconnue' });
    const { approbationId: _a, ...remise } = enveloppe('complet', Buffer.alloc(0), { motif: 'remise', cleId: POSTE });
    const poste = scellee('complet', { env: remise, cle: POSTE });
    for (const [req, attendu, chemin] of [[sansCle, '401', 'lot'], [poste, '403', 'complet']] as const) {
      const r = await brute(port, enTetes(req.headers as Record<string, string>, 64 * MIO).replace('/lot ', `/${chemin} `), 64 * MIO);
      expect(r.statut).toBe(`HTTP/1.1 ${attendu} ${attendu === '401' ? 'Unauthorized' : 'Forbidden'}`);
      expect(r.reponse).toMatch(/\r\nConnection: close\r\n/i);
      const s = sockets.at(-1) as net.Socket;
      if (!s.destroyed) await new Promise((x) => s.once('close', x));
      expect(s.bytesRead).toBeLessThan(8 * MIO);
    }
  });

  it('HTTP-1 (D79) : un fetch de 9 Mio sous la clé de venus lit 413 trop-gros et sa limite', async () => {
    const corps = Buffer.alloc(9 * MIO, 0x20);
    const env = enveloppe('lot', corps, { envoiId: nouvelId() });
    const req = scellee('lot', { env, corps });
    const r = await fetch(`http://127.0.0.1:${port}/api/_publication/lot`, { method: 'POST', headers: req.headers as Record<string, string>, body: corps });
    expect([r.status, await r.json()]).toEqual([413, { erreur: 'trop-gros', message: 'L’envoi dépasse une limite.', limite: 8 * MIO }]);
  });

  it('HTTP-1 (D69) : un client qui coupe à mi-corps : une ligne refus longueur, et le serveur répond encore à la requête suivante', async () => {
    const { entetes, corps } = await enClair(scellerEnvoi(lot(L(0), L(1), point(41, L(0)))));
    const s = net.connect(port, '127.0.0.1');
    s.on('error', () => undefined);
    s.write(enTetes(entetes, corps.length));
    s.write(corps.subarray(0, Math.floor(corps.length / 2)));
    // La requête reçue par la route, et la moitié du corps lue : le client coupe.
    await vi.waitFor(() => expect(traites).toHaveLength(1));
    s.destroy();
    await Promise.all(traites);
    expect(await lignesEnvois()).toEqual([{ issue: 'refus', motif: 'longueur' }]);
    expect(b.journal.infos.some((m) => m.includes('refus longueur (corps coupé, ECONNRESET)'))).toBe(true);
    const suite = await envoyer(port, '/api/_publication/lot', await enClair(scellerEnvoi(lot(L(0), L(1), point(41, L(0))))));
    expect(suite.statut).toBe(200);
  });

  it('HTTP-1 : un client qui part pendant appliquer : la publication faite, la ligne ok, le serveur debout', async () => {
    const parti = { fait: false };
    ctx.crochet = async (etape) => {
      if (etape !== 8 || parti.fait) return;
      parti.fait = true;
      for (const s of sockets) s.destroy();
    };
    const { entetes, corps } = await enClair(scellerEnvoi(lot(L(0), L(1), point(41, L(0)))));
    await envoyer(port, '/api/_publication/lot', { entetes, corps }).catch(() => undefined);
    await Promise.all(traites);
    expect([parti.fait, await lignesEnvois()]).toEqual([true, [{ issue: 'ok', motif: 'applique' }]]);
    const deja = await envoyer(port, '/api/_publication/lot', { entetes, corps });
    expect([deja.statut, deja.corps.resultat]).toEqual([200, 'deja-applique']);
  });

  it('M6 : un Content-Length doublé reçoit le 400 de Node, sans JSON, avant le site', async () => {
    const r = await brute(port, 'POST /api/_publication/lot HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nContent-Length: 3\r\n\r\nab', 0);
    expect(r.statut).toBe('HTTP/1.1 400 Bad Request');
    expect(r.reponse).not.toContain('application/json');
    expect(traites).toEqual([]);
  });
});
