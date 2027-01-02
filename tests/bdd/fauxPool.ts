/**
 * Un pool simulé, pour les tests du code de la base qui ne demandent pas de
 * base : il note chaque requête et répond par `repondre`. Il ne prouve rien
 * du SQL lui-même, que les suites `describe.runIf(BASE)` jouent sur la vraie
 * base de test (plan PR-04, § 7.1).
 */
import { MODE_SQL, ouvrirBase } from '../../src/server/bdd/connexion.ts';
import type { Base, ConnexionBrute, OptionsPool, PoolBrut } from '../../src/server/bdd/connexion.ts';

export interface Appel {
  sql: string;
  valeurs: readonly unknown[];
  timeout: number;
  /** Le rang de la connexion physique, à partir de 0. */
  connexion: number;
}
/** La réponse à une requête : des lignes, ou une erreur levée. */
export type Repondre = (sql: string, valeurs: readonly unknown[]) => unknown;

export interface FauxPool extends PoolBrut {
  appels: Appel[];
  rendues: number;
  detruites: number;
  fermetures: number;
  options: OptionsPool | undefined;
  /** Ce que `getConnection` lève, s'il doit lever. */
  echecPrise: unknown;
  /** Une attente avant de rendre la connexion (la prise lente, PR04-D33). */
  attentePrise: Promise<unknown> | undefined;
}

/** La relecture d'une session bien posée. */
export const SESSION_BONNE = [{ mode: MODE_SQL, isolation: 'REPEATABLE-READ' }];

/** Répond à la relecture de la session, puis à `repondre`. */
export function fauxPool(repondre: Repondre = () => [], session: unknown = SESSION_BONNE): FauxPool {
  const physiques: object[] = [];
  const libres: object[] = [];
  const pool: FauxPool = {
    appels: [], rendues: 0, detruites: 0, fermetures: 0, options: undefined, echecPrise: undefined, attentePrise: undefined,
    async getConnection(): Promise<ConnexionBrute> {
      if (pool.attentePrise !== undefined) await pool.attentePrise;
      if (pool.echecPrise !== undefined) throw pool.echecPrise;
      const physique = libres.pop() ?? { rang: physiques.push({}) - 1 };
      const rang = (physique as { rang: number }).rang;
      return {
        connection: physique,
        async query(o, valeurs) {
          pool.appels.push({ sql: o.sql, valeurs, timeout: o.timeout, connexion: rang });
          const r = o.sql.startsWith('SELECT @@SESSION') ? session : repondre(o.sql, valeurs);
          if (r instanceof Error) throw r;
          return [r, []];
        },
        release() {
          pool.rendues += 1;
          libres.push(physique);
        },
        destroy() {
          pool.detruites += 1;
        },
      };
    },
    async end() {
      pool.fermetures += 1;
    },
  };
  return pool;
}

export const CONFIG = { hote: 'h', port: 3317, nom: 'reco_test_x', utilisateur: 'u', motDePasse: 'secret-de-test' };

/** Une base sur un pool simulé. */
export function fausseBase(repondre?: Repondre, delai?: number, session?: unknown): { base: Base; pool: FauxPool } {
  const pool = fauxPool(repondre, session);
  const base = ouvrirBase(CONFIG, {
    delai,
    creerPool: (options) => {
      pool.options = options;
      return pool;
    },
  });
  return { base, pool };
}

/** Une erreur comme celles de `mysql2`. */
export const erreurMysql = (errno: number | undefined, code?: string, message = 'message du serveur'): Error =>
  Object.assign(new Error(message), { errno, code, sql: "INSERT … 'valeur-secrète'" });

/** Les requêtes émises, sans celles qui posent la session. */
export const requetes = (pool: FauxPool): string[] =>
  pool.appels.map((a) => a.sql).filter((s) => !s.startsWith('SET ') && !s.startsWith('SELECT @@SESSION'));
