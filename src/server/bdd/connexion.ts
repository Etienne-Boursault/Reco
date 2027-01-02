/**
 * La connexion à la base de la V2 (`03` § 2.6, `02` § 9), par une seule porte :
 * `avecConnexion` (PR04-D32, plan `pr-04-instantane-base.md` § 5.1). Aucun
 * autre module de `src/server/` n'importe `mysql2` ni n'interroge le pool
 * (SQL-18 le vérifie).
 *
 * Choix qui peuvent surprendre (PR-04a, 16/11) :
 * - la session se pose une fois par connexion physique (`cx.connection`, que
 *   `mysql2` garde d'une prise à l'autre, alors que `cx` est neuf à chaque
 *   prise) : le mode strict, `SET NAMES utf8mb4` et l'isolation `REPEATABLE
 *   READ`, puis la session est relue ; sans l'un des deux réglages, la
 *   connexion est détruite et `ErreurBase` le dit (STRICT, ISOLATION,
 *   PR04-D28). Sous un autre niveau, `WITH CONSISTENT SNAPSHOT` serait sans
 *   effet, sans erreur (`03` § 8.1) ;
 * - chaque requête a un délai (10 s par défaut), et `avecConnexion` peut en
 *   poser un sur l'ensemble, prise de la connexion comprise (PR04-D33) ; un
 *   délai qui n'est pas un nombre fini positif est refusé (`verifierDelai`).
 *   Un délai dépassé, ou une base perdue, tue la session : chaque requête
 *   suivante redit ce motif sans rien envoyer (revue 1 de PR-04a) ;
 * - une connexion dont une requête a échoué, ou dont la fonction a levé, est
 *   détruite, jamais rendue au pool : une transaction ouverte ou un verrou
 *   tenu y resteraient pour l'utilisateur suivant (décision de PR-04a, 16/11) ;
 * - les erreurs se reconnaissent à leur numéro, jamais à leur nom : `mysql2`
 *   nomme 4025, le refus d'une `CHECK` chez MariaDB, d'après MySQL
 *   (`ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE`) (CHECK-4025, note MES-1 du 3/11) ;
 * - le message d'une `ErreurBase` ne porte ni le texte du serveur, ni le SQL,
 *   ni les valeurs, ni le mot de passe : seulement le motif, le numéro et le
 *   code de `mysql2` ; l'erreur d'origine n'est pas gardée (son `sql` contient
 *   les valeurs) ;
 * - les valeurs passent toujours par les `?` de `mysql2`, et
 *   `multipleStatements` n'est jamais vrai (SQL-PARAM, `03` § 2.6) ;
 * - ce module ne lit jamais `process.env` : il reçoit sa configuration, tirée
 *   de `RECO_BDD_*` en service et de `RECO_BDD_TEST_*` dans les tests
 *   (`configDepuis`, PR04-D4) ;
 * - les dates écrites viennent du code, en UTC (`horodatage`), jamais de
 *   `NOW()` (PR04-D10).
 */
import mysql from 'mysql2/promise';
import { ErreurBase, refusDeConfiguration as refus, verifierConfig } from './reglages.ts';
import type { MotifBase } from './reglages.ts';

// Les réglages et l'erreur de la base vivent dans `reglages.ts`, sans `mysql2`, pour que la configuration
// du service les lise sans tirer le pilote (PR-04b-2, PR04-D69, ENV-2) ; ils restent exportés d'ici.
export { configDepuis, ErreurBase, verifierConfig } from './reglages.ts';
export type { ConfigBase, MotifBase } from './reglages.ts';

/** Les numéros de MariaDB reconnus (noms de `mysql2/lib/constants/errors.js`, sauf 4025). */
const NUMEROS: Readonly<Record<number, MotifBase>> = {
  4025: 'check', // CONSTRAINT … failed (MariaDB) ; mysql2 : ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE
  1406: 'trop-long', // ER_DATA_TOO_LONG
  1366: 'valeur-incorrecte', // ER_TRUNCATED_WRONG_VALUE_FOR_FIELD
  1264: 'hors-plage', // ER_WARN_DATA_OUT_OF_RANGE
  1062: 'doublon', // ER_DUP_ENTRY
  1452: 'parent-absent', // ER_NO_REFERENCED_ROW_2
  1451: 'enfant-present', // ER_ROW_IS_REFERENCED_2
  1205: 'verrou-attente', // ER_LOCK_WAIT_TIMEOUT
  1213: 'interblocage', // ER_LOCK_DEADLOCK : la base a annulé la transaction (PR07-D96, 18/11)
  1045: 'acces-refuse', // ER_ACCESS_DENIED_ERROR
  1049: 'base-inconnue', // ER_BAD_DB_ERROR
  1153: 'paquet', // ER_NET_PACKET_TOO_LARGE : au-delà de max_allowed_packet (PR07-D81, vu sur MariaDB 10.11.19)
};
/** Les erreurs du réseau ou du client qui disent la base injoignable. */
const INJOIGNABLE = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'PROTOCOL_CONNECTION_LOST']);
const NUMEROS_INJOIGNABLE = new Set([2002, 2003]);

/** Le code d'une erreur (`ECONNRESET`) s'il en a la forme, jamais un texte reçu ; sinon `undefined`. */
export function codeSur(erreur: unknown): string | undefined {
  const code = erreur !== null && typeof erreur === 'object' ? (erreur as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : undefined;
}

/** Une erreur de `mysql2`, ou toute autre, en `ErreurBase`, par son numéro. */
export function traduire(erreur: unknown): ErreurBase {
  if (erreur instanceof ErreurBase) return erreur;
  const e = (erreur !== null && typeof erreur === 'object' ? erreur : {}) as { errno?: unknown };
  const code = codeSur(erreur);
  const numero = typeof e.errno === 'number' && Number.isInteger(e.errno) && e.errno > 0 ? e.errno : undefined;
  let motif: MotifBase = 'autre';
  if (code === 'PROTOCOL_SEQUENCE_TIMEOUT') motif = 'delai';
  else if ((code !== undefined && INJOIGNABLE.has(code)) || (numero !== undefined && NUMEROS_INJOIGNABLE.has(numero))) motif = 'injoignable';
  else if (numero !== undefined && Object.hasOwn(NUMEROS, numero)) motif = NUMEROS[numero];
  const detail = [numero, code].filter((x) => x !== undefined).join(' ');
  return new ErreurBase(motif, `base : ${motif}${detail === '' ? '' : ` (${detail})`}`, { numero });
}

/** Une date en `AAAA-MM-JJ HH:MM:SS.mmm`, en UTC (PR04-D10). */
export const horodatage = (d: Date): string => d.toISOString().slice(0, 23).replace('T', ' ');

/**
 * L'inverse d'`horodatage` (PR06-D3) : une date lue en texte (`dateStrings: true`), en ISO UTC
 * `AAAA-MM-JJTHH:MM:SS.mmmZ`, jamais par `new Date(texte)`, qui la lirait à l'heure locale du poste
 * (F13). Hors de cette forme, ou si la date n'existe pas (une heure 24, le 30 février) : `null`.
 */
export function depuisHorodatage(texte: unknown): string | null {
  if (typeof texte !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/.test(texte)) return null;
  const iso = `${texte.replace(' ', 'T')}Z`;
  const t = Date.parse(iso);
  return Number.isFinite(t) && new Date(t).toISOString() === iso ? iso : null;
}

/** Ce que ce module demande au pool de `mysql2` : peu, pour que les tests puissent le simuler. */
export interface ConnexionBrute {
  readonly connection: object;
  query(options: { sql: string; timeout: number }, valeurs: readonly unknown[]): Promise<readonly unknown[]>;
  release(): void;
  destroy(): void;
}
export interface PoolBrut {
  getConnection(): Promise<ConnexionBrute>;
  end(): Promise<void>;
}
export type OptionsPool = Record<string, unknown>;
export interface OptionsBase {
  /** Les tests seulement (SQL-2) : un pool qui enveloppe celui de `mysql2`. */
  creerPool?: (options: OptionsPool) => PoolBrut;
  /** Le délai de chaque requête, en millisecondes (10 s par défaut, PR04-D33). */
  delai?: number;
}

export interface Base {
  readonly nom: string;
  fermer(): Promise<void>;
}
interface Interne {
  pool: PoolBrut;
  delai: number;
}
const INTERNES = new WeakMap<Base, Interne>();
/** Les connexions physiques dont la session est posée et vérifiée. */
const PRETES = new WeakSet<object>();

export const DELAI_REQUETE = 10_000;

/** La limite de `setTimeout` : au-delà, Node ramène le délai à 1 ms (tour 2 de la revue de PR-04a). */
export const DELAI_MAX = 2_147_483_647;

/** Un délai, en millisecondes : absent, ou un nombre fini de ]0, DELAI_MAX] (PR04-D33) ; refusé sinon, nommé. */
export function verifierDelai(delai: unknown): number | undefined {
  if (delai === undefined) return undefined;
  if (typeof delai !== 'number' || !Number.isFinite(delai) || delai <= 0 || delai > DELAI_MAX) {
    throw refus('delai', `n'est pas un nombre de millisecondes de ]0, ${DELAI_MAX}]`);
  }
  return delai;
}

/** La prise d'une connexion, bornée par `fin` ; une connexion arrivée trop tard est détruite. */
async function prendre(pool: PoolBrut, fin: number): Promise<ConnexionBrute> {
  if (fin === Infinity) return pool.getConnection();
  const prise = pool.getConnection();
  let minuterie: ReturnType<typeof setTimeout> | undefined;
  const trop = new Promise<never>((_, rejeter) => {
    minuterie = setTimeout(() => rejeter(new ErreurBase('delai', 'base : délai dépassé à la prise d’une connexion')), Math.max(0, fin - Date.now()));
  });
  try {
    return await Promise.race([prise, trop]);
  } catch (e) {
    if (e instanceof ErreurBase && e.motif === 'delai') prise.then((cx) => cx.destroy(), () => undefined);
    throw e;
  } finally {
    clearTimeout(minuterie);
  }
}
const creerPoolMysql = (options: OptionsPool): PoolBrut => mysql.createPool(options) as unknown as PoolBrut;

/** Le pool de la base, sans connexion encore ouverte. */
export function ouvrirBase(config: unknown, options: OptionsBase = {}): Base {
  const c = verifierConfig(config);
  const pool = (options.creerPool ?? creerPoolMysql)({
    host: c.hote, port: c.port, database: c.nom, user: c.utilisateur, password: c.motDePasse,
    connectionLimit: 4, multipleStatements: false, dateStrings: true, supportBigNumbers: true,
    bigNumberStrings: false, connectTimeout: 5_000, charset: 'utf8mb4',
  });
  const base: Base = Object.freeze({
    nom: c.nom,
    async fermer(): Promise<void> {
      if (!INTERNES.delete(base)) return;
      await pool.end();
    },
  });
  INTERNES.set(base, { pool, delai: verifierDelai(options.delai) ?? DELAI_REQUETE });
  return base;
}

export type LigneBrute = Record<string, unknown>;
export interface Session {
  /** Une instruction, ses valeurs à part ; les lignes rendues, ou aucune pour une écriture. */
  requete(sql: string, valeurs?: readonly unknown[], options?: { delai?: number }): Promise<LigneBrute[]>;
  /**
   * Une écriture, sur le même chemin d'erreurs que `requete` : le nombre de lignes touchées
   * (`affectedRows`), que `requete` ne rend pas (PR07-D60, 17/11 : le compte des lignes retirées
   * d'un renvoi complet, PR07-D14) ; une réponse sans ce nombre lève « autre », jamais un 0 muet.
   */
  modifier(sql: string, valeurs?: readonly unknown[]): Promise<number>;
}

export const MODE_SQL = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION';
const POSER_SESSION = [
  `SET SESSION sql_mode = '${MODE_SQL}'`,
  'SET NAMES utf8mb4',
  'SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ',
];
/** R11, vérifiée le 16/11 sur `mariadb:10.11.19` : la variable de l'isolation s'y nomme `tx_isolation`. */
export const LIRE_SESSION = 'SELECT @@SESSION.sql_mode AS mode, @@SESSION.tx_isolation AS isolation';

/** Ce que la relecture de la session dit de travers, ou `undefined`. */
export function defautDeSession(lignes: readonly LigneBrute[]): 'mode-strict-absent' | 'isolation' | undefined {
  const l = lignes[0] ?? {};
  if (typeof l.mode !== 'string' || !l.mode.split(',').includes('STRICT_ALL_TABLES')) return 'mode-strict-absent';
  if (l.isolation !== 'REPEATABLE-READ') return 'isolation';
  return undefined;
}

/**
 * La seule porte vers la base : une connexion du pool, sa session vérifiée,
 * `fn`, puis la connexion rendue, ou détruite si quelque chose a échoué.
 * `options.delai` borne l'ensemble (PR04-D33).
 */
export async function avecConnexion<T>(base: Base, fn: (session: Session) => Promise<T>, options: { delai?: number } = {}): Promise<T> {
  const interne = INTERNES.get(base);
  if (interne === undefined) throw new ErreurBase('injoignable', 'base : fermée');
  const ensemble = verifierDelai(options.delai);
  const fin = ensemble === undefined ? Infinity : Date.now() + ensemble;
  let cx: ConnexionBrute;
  try {
    cx = await prendre(interne.pool, fin);
  } catch (e) {
    throw traduire(e);
  }
  let sure = true;
  /** Le motif qui a tué la session : la suite le redit, sans rien envoyer. */
  let mort: MotifBase | undefined;
  /** La réponse brute de `mysql2` : des lignes, ou l'en-tête de résultat d'une écriture. */
  const executer = async (sql: string, valeurs: readonly unknown[], o: { delai?: number }): Promise<unknown> => {
    const delai = Math.min(verifierDelai(o.delai) ?? interne.delai, fin - Date.now());
    if (mort === undefined && delai <= 0) mort = 'delai';
    if (mort !== undefined) {
      sure = false;
      throw new ErreurBase(mort, `base : ${mort} (la session est morte)`);
    }
    try {
      return (await cx.query({ sql, timeout: delai }, valeurs))[0];
    } catch (e) {
      sure = false;
      const erreur = traduire(e);
      if (erreur.motif === 'delai' || erreur.motif === 'injoignable') mort = erreur.motif;
      throw erreur;
    }
  };
  const session: Session = {
    async requete(sql, valeurs = [], o = {}) {
      const lignes = await executer(sql, valeurs, o);
      return Array.isArray(lignes) ? (lignes as LigneBrute[]) : [];
    },
    async modifier(sql, valeurs = []) {
      const n: unknown = Object(await executer(sql, valeurs, {})).affectedRows;
      if (typeof n === 'number') return n;
      sure = false;
      throw new ErreurBase('autre', 'base : une écriture sans compte de lignes touchées');
    },
  };
  try {
    if (!PRETES.has(cx.connection)) {
      for (const sql of POSER_SESSION) await session.requete(sql);
      const defaut = defautDeSession(await session.requete(LIRE_SESSION));
      if (defaut !== undefined) {
        sure = false;
        throw new ErreurBase(defaut, `base : la session n'a pas ${defaut === 'isolation' ? "l'isolation REPEATABLE READ" : 'le mode strict'}`);
      }
      PRETES.add(cx.connection);
    }
    const resultat = await fn(session);
    if (sure) cx.release();
    else cx.destroy();
    return resultat;
  } catch (e) {
    cx.destroy();
    throw e;
  }
}
