/**
 * Les aides des tests des routes de publication (PR-07-3) : une publication
 * sur une base donnée (le contexte du guichet et celui d'`appliquer`, des
 * vecteurs, un journal d'envois noté ou le vrai), servie par un vrai serveur
 * HTTP sur un port libre, et un client qui envoie en-têtes et corps.
 *
 * Le serveur garde la promesse de chaque `traiter` : un test l'attend avant de
 * lire la ligne d'`envois`, écrite après la réponse (PR07-D85).
 */
import { Buffer } from 'node:buffer';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Base } from '../../../src/server/bdd/connexion.ts';
import type { JournalEnvois, LigneEnvoi } from '../../../src/server/publication/journalEnvois.ts';
import { creerPublication } from '../../../src/server/publication/routes.ts';
import type { ContextePublication, Publication } from '../../../src/server/publication/routes.ts';
import { banc as bancAppliquer } from '../../bdd/aidesAppliquer.ts';
import type { Banc } from '../../bdd/aidesAppliquer.ts';
import { contexte } from './aidesGuichet.ts';
import { LECTURE } from './aidesLectures.ts';
import type { Simulee } from './aidesGuichet.ts';

/** Un journal d'envois qui note ce qu'on lui confie. */
export function envoisNotes(): JournalEnvois & { lignes: LigneEnvoi[]; comptes: string[] } {
  const lignes: LigneEnvoi[] = [];
  const comptes: string[] = [];
  return { lignes, comptes, noter: async (l) => void lignes.push(l), compter: (m) => void comptes.push(m), verser: async () => undefined, arreter: () => undefined };
}

export interface BancRoutes {
  pub: Publication;
  ctx: ContextePublication;
  b: Banc;
  port: number;
  /** Les promesses de `traiter`, une par requête reçue. */
  traites: Promise<void>[];
  fermer(): Promise<void>;
}

/** La publication sur `base`, servie sur un port libre. */
export async function servir(base: Base, plus: Partial<ContextePublication> = {}, source?: string): Promise<BancRoutes> {
  const b = bancAppliquer(base, {}, source);
  // PR-07-4 : le contexte des lectures, et ce que le service rend en plus (aucun instantané, état « vide »).
  const service = { ...b.ctx.service, courant: () => null, etat: () => ({ etat: 'vide' as const, causes: [] }) };
  const ctx: ContextePublication = { ...contexte(), ...b.ctx, service, lecture: LECTURE, vecteurs: [], envois: envoisNotes(), ...plus };
  const pub = creerPublication(ctx);
  const traites: Promise<void>[] = [];
  const s = http.createServer((req, res) => void traites.push(pub.traiter(req, res)));
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return {
    pub, ctx, b, traites, port: (s.address() as AddressInfo).port,
    async fermer() {
      s.closeAllConnections();
      await new Promise((r) => s.close(r));
      b.fermer();
    },
  };
}

export interface Reponse { statut: number; entetes: http.IncomingHttpHeaders; corps: Record<string, unknown> }
type Requete = { methode?: string; entetes?: Record<string, string | undefined>; corps?: Buffer };

/** Une requête : ses en-têtes et son corps JSON, sur une connexion à elle. */
export async function envoyer(port: number, chemin: string, o: Requete = {}): Promise<Reponse> {
  const r = await envoyerBrut(port, chemin, o);
  return { statut: r.statut, entetes: r.entetes, corps: JSON.parse(r.octets.toString('utf8')) as Record<string, unknown> };
}

/** Une requête, la réponse en octets (l'export, PR-07-4). */
export function envoyerBrut(port: number, chemin: string, o: Requete = {}): Promise<{ statut: number; entetes: http.IncomingHttpHeaders; octets: Buffer }> {
  // La connexion gardée par défaut : une réponse qui la ferme le dit alors (`Connection: close`, PR07-D49).
  const entetes = Object.fromEntries(Object.entries({ Connection: 'keep-alive', ...o.entetes }).filter(([, v]) => v !== undefined)) as Record<string, string>;
  return new Promise((resoudre, rejeter) => {
    const req = http.request({ host: '127.0.0.1', port, path: chemin, method: o.methode ?? 'POST', headers: entetes, agent: false }, (res) => {
      const morceaux: Buffer[] = [];
      res.on('data', (m: Buffer) => morceaux.push(m));
      res.on('end', () => resoudre({ statut: res.statusCode as number, entetes: res.headers, octets: Buffer.concat(morceaux) }));
    });
    req.on('error', rejeter);
    req.end(o.corps);
  });
}

/** Les en-têtes et le corps d'une requête simulée des aides du guichet. */
export async function enClair(sim: Simulee): Promise<{ entetes: Record<string, string | undefined>; corps: Buffer }> {
  const morceaux: Buffer[] = [];
  for await (const m of sim) morceaux.push(m);
  return { entetes: sim.headers as Record<string, string | undefined>, corps: Buffer.concat(morceaux) };
}
