/**
 * Doublures et montage partagés par `test_bord_envoi.test.ts` et
 * `test_bord_action.test.ts` : une requête et une réponse sans réseau, un
 * dossier temporaire qui joue la racine du dépôt, et le résumé témoin.
 *
 * Aucun test n'écrit dans le vrai `tools/output/bord-site/` : la racine passée
 * aux adresses est toujours un dossier temporaire.
 */
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';

export const CLE = 'cle-de-test-0123456789';
export const HOTE = { host: 'unebonnere.co', origin: 'https://unebonnere.co' };
export const ENV = { RECO_AUDIENCE_KEY: CLE };

/** Le résumé témoin, dont `genere` est remplacé au besoin. */
export function resumeTemoin(modif: Record<string, unknown> = {}): Record<string, any> {
  const brut = readFileSync(new URL('../fixtures/bord/resume-exemple.json', import.meta.url), 'utf8');
  return { ...JSON.parse(brut), ...modif };
}

export const racineTemporaire = () => mkdtempSync(path.join(tmpdir(), 'reco-bord-'));

export type Appel = {
  methode?: string;
  entetes?: Record<string, string>;
  corps?: string | Buffer;
  /** Le corps arrive par morceaux de cette taille (défaut : d'un bloc). */
  morceau?: number;
  /** Ne jamais finir le corps (client lent) ; `coupe` : le client part. */
  fin?: 'jamais' | 'coupe';
};

export type Resultat = {
  statut: number | undefined;
  entetes: Record<string, string>;
  texte: string;
  json: any;
  /** La requête ; `lu` : le gestionnaire a-t-il écouté le corps ? */
  req: EventEmitter & { lu: boolean };
};

/** Appelle un gestionnaire `(req, res, introuvable?)` avec une requête et une réponse factices. */
export async function appeler(gestionnaire: any, appel: Appel = {}, introuvable?: () => void): Promise<Resultat> {
  const req: any = new EventEmitter();
  req.method = appel.methode ?? 'POST';
  req.url = '/';
  req.headers = { ...(appel.entetes ?? {}) };
  req.socket = { remoteAddress: '203.0.113.9' };
  req.lu = false;
  const ecouter = req.on.bind(req);
  req.on = (evenement: string, ecouteur: any) => {
    if (evenement === 'data') req.lu = true;
    return ecouter(evenement, ecouteur);
  };
  const res: any = {
    code: undefined as number | undefined,
    pose: {} as Record<string, string>,
    entetes: {} as Record<string, string>,
    texte: '',
    headersSent: false,
    setHeader(nom: string, valeur: string) { this.pose[nom] = valeur; },
    writeHead(c: number, e: Record<string, string> = {}) {
      this.code = c;
      this.entetes = { ...this.pose, ...e };
      this.headersSent = true;
    },
    end: vi.fn(function (this: any, corps?: string) { this.texte = corps ?? ''; }),
  };
  const attente = gestionnaire(req, res, introuvable);
  // Le corps arrive après que le gestionnaire s'est abonné au flux (ou jamais, s'il ne le lit pas).
  queueMicrotask(() => {
    if (appel.fin === 'coupe') return req.emit('aborted');
    const octets = Buffer.from(appel.corps ?? '');
    const taille = appel.morceau ?? Math.max(octets.length, 1);
    for (let i = 0; i < octets.length; i += taille) req.emit('data', octets.subarray(i, i + taille));
    if (appel.fin !== 'jamais') req.emit('end');
  });
  await attente;
  let json: any = null;
  try { json = JSON.parse(res.texte); } catch { /* pas du JSON */ }
  return { statut: res.code, entetes: res.entetes, texte: res.texte, json, req };
}

export const journalMuet = () => ({ warn: vi.fn(), error: vi.fn(), log: vi.fn() });
