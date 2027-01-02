/**
 * `POST /api/bord/resume` sur un VRAI serveur HTTP (port 0, `127.0.0.1`).
 *
 * La requête factice de `_bord_aide.ts` ne prouve pas que le corps n'est pas
 * lu, ni que la connexion se ferme : elle n'a ni socket ni flux. Ici le
 * client annonce un gros corps, en envoie une partie, et on vérifie que la
 * réponse est rendue avant la fin du corps et que le serveur coupe la
 * connexion, au lieu de laisser un client sans clé occuper une connexion.
 */
import http from 'node:http';
import net from 'node:net';
import { rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerEnvoi } from '../../src/server/bord-envoi.mjs';
import { CLE, ENV, journalMuet, racineTemporaire } from './_bord_aide';

let racine: string;
let serveur: http.Server;
let port: number;

beforeEach(async () => {
  racine = racineTemporaire();
  const envoyer = creerEnvoi({ racine, env: ENV, journal: journalMuet() });
  serveur = http.createServer((req, res) => { void envoyer(req, res); });
  await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', ok));
  port = (serveur.address() as net.AddressInfo).port;
});

afterEach(async () => {
  serveur.closeAllConnections();
  await new Promise((ok) => serveur.close(ok));
  rmSync(racine, { recursive: true, force: true });
});

/** Annonce 8 Mio, en envoie 256 Kio, lit la réponse, et dit si le serveur a fermé la connexion. */
function envoyerGrosCorps(entetes: string, methode = 'POST') {
  return new Promise<{ debut: string; fermee: boolean }>((fini, rate) => {
    const socket = net.connect(port, '127.0.0.1');
    let recu = '';
    let fermee = false;
    const delai = setTimeout(() => { socket.destroy(); rate(new Error('connexion jamais fermée')); }, 3000);
    socket.on('data', (d) => { recu += d.toString('latin1'); });
    socket.on('error', () => { /* le serveur a pu couper pendant l'envoi */ });
    socket.on('close', () => {
      fermee = true;
      clearTimeout(delai);
      fini({ debut: recu.split('\r\n')[0], fermee });
    });
    socket.on('connect', () => {
      socket.write(`${methode} /api/bord/resume HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 8388608\r\n${entetes}\r\n`);
      socket.write(Buffer.alloc(262_144, 0x61));
    });
  });
}

describe('un gros corps sans clé valide sur un vrai serveur', () => {
  it('reçoit 404 et la connexion est fermée par le serveur, sans attendre la fin du corps', async () => {
    const r = await envoyerGrosCorps('X-Reco-Cle: pas-la-bonne\r\n');
    expect(r.debut).toBe('HTTP/1.1 404 Not Found');
    expect(r.fermee).toBe(true);
  });

  it('sans aucune clé : 404, connexion fermée', async () => {
    const r = await envoyerGrosCorps('');
    expect(r.debut).toBe('HTTP/1.1 404 Not Found');
    expect(r.fermee).toBe(true);
  });

  it('une clé valide avec une autre méthode (405) ferme aussi la connexion, le corps restant non lu', async () => {
    const r = await envoyerGrosCorps(`X-Reco-Cle: ${CLE}\r\n`, 'PUT');
    expect(r.debut).toBe('HTTP/1.1 405 Method Not Allowed');
    expect(r.fermee).toBe(true);
  });

  it('une clé valide et un corps annoncé trop gros (413) ferme la connexion', async () => {
    const r = await envoyerGrosCorps(`X-Reco-Cle: ${CLE}\r\n`);
    expect(r.debut).toBe('HTTP/1.1 413 Payload Too Large');
    expect(r.fermee).toBe(true);
  });
});
