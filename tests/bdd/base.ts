/**
 * La base de test du poste (plan PR-04, § 3) : ce que les tests en savent.
 *
 * - `etatBaseDeTest(env)`, lu au moment de l'appel : `non-declaree` (pas de
 *   `RECO_BDD_TEST_HOTE`), `declaree`, ou `exigee-absente`
 *   (`RECO_BDD_TEST_EXIGEE=1` sans base déclarée).
 * - Sans base déclarée, les suites qui en ont besoin, écrites
 *   `describe.runIf(BASE)`, sont sautées (`05` § 4) ; avant la fusion,
 *   `avant-fusion` pose `RECO_BDD_TEST_EXIGEE=1`, et `exigee.test.ts` échoue
 *   au lieu de les laisser sauter (PR04-D5).
 * - Une base déclarée mais injoignable n'est pas sautée : `creerBaseDeTest`
 *   lève, avec le message qui dit de la démarrer.
 * - Chaque fichier crée sa base, `reco_test_<8 hex>`, en `latin1` par défaut
 *   (SQL-11, PR04-D27), et la supprime à la fin. L'utilisateur de test n'a des
 *   droits que sur les bases `reco\_test\_%` (`tests/bdd/initdb/01-droits.sql`).
 *
 * Les noms sont `RECO_BDD_TEST_*`, jamais `RECO_BDD_*` : un test ne vise
 * jamais une vraie base (PR04-D4). Les valeurs viennent de
 * `~/.reco-v2-bdd-test.env`, que `scripts/bdd-test.sh` écrit ; aucun test ne
 * les affiche.
 */
import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';
import { configDepuis, ouvrirBase, traduire } from '../../src/server/bdd/connexion.ts';
import type { Base, ConfigBase, OptionsBase } from '../../src/server/bdd/connexion.ts';

export type EtatBaseDeTest = 'non-declaree' | 'declaree' | 'exigee-absente';
type Env = Readonly<Record<string, string | undefined>>;

export function etatBaseDeTest(env: Env): EtatBaseDeTest {
  if ((env.RECO_BDD_TEST_HOTE ?? '') !== '') return 'declaree';
  return env.RECO_BDD_TEST_EXIGEE === '1' ? 'exigee-absente' : 'non-declaree';
}

/** Vrai quand les suites de la base doivent tourner. */
export const BASE = etatBaseDeTest(process.env) === 'declaree';

export interface BaseDeTest {
  nom: string;
  config: ConfigBase;
  /** Un pool sur la base de ce fichier. */
  ouvrir(options?: OptionsBase): Base;
  /** Supprime la base de ce fichier. */
  supprimer(): Promise<void>;
}

export const MESSAGE_INJOIGNABLE = 'la base de test est déclarée mais injoignable : lancer « sh scripts/bdd-test.sh demarrer »';

/** Crée `reco_test_<8 hex>` et rend de quoi s'y connecter ; lève si la base de test ne répond pas. */
export async function creerBaseDeTest(env: Env = process.env, jeu = 'latin1'): Promise<BaseDeTest> {
  const nom = `reco_test_${randomBytes(4).toString('hex')}`;
  const config = configDepuis({ ...env, RECO_BDD_TEST_NOM: nom }, 'RECO_BDD_TEST_');
  const admin = async (): Promise<mysql.Connection> => {
    try {
      return await mysql.createConnection({
        host: config.hote, port: config.port, user: config.utilisateur, password: config.motDePasse, connectTimeout: 5_000,
      });
    } catch (e) {
      throw new Error(`${MESSAGE_INJOIGNABLE} (${traduire(e).message})`);
    }
  };
  const cx = await admin();
  try {
    // Le nom et le jeu viennent de ce fichier, jamais d'une entrée.
    await cx.query(`CREATE DATABASE \`${nom}\` CHARACTER SET ${jeu}`);
  } finally {
    await cx.end();
  }
  return {
    nom,
    config,
    ouvrir: (options) => ouvrirBase(config, options),
    async supprimer() {
      const c = await admin();
      try {
        await c.query(`DROP DATABASE IF EXISTS \`${nom}\``);
      } finally {
        await c.end();
      }
    },
  };
}
