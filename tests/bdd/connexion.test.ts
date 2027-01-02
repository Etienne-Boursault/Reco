/**
 * La connexion (plan PR-04, § 5.1 et § 7.1) : SQL-1, SQL-2, SQL-9, SQL-12 à
 * SQL-14, SQL-18, SQL-19. Les cas sur pool simulé jouent la logique du module ;
 * ceux de la base de test, le SQL et le comportement de MariaDB.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  avecConnexion, configDepuis, defautDeSession, ErreurBase, horodatage, MODE_SQL, ouvrirBase, traduire, verifierConfig,
} from '../../src/server/bdd/connexion.ts';
import type { Base, PoolBrut } from '../../src/server/bdd/connexion.ts';
import { HOSTILES } from '../catalog/hostiles.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { CONFIG, erreurMysql, fausseBase, requetes } from './fauxPool.ts';

describe('SQL-12 (CHECK-4025) : les erreurs se traduisent par leur numéro', () => {
  it('SQL-12 : 4025 est un refus de CHECK, quel que soit le nom que lui donne mysql2', () => {
    expect(traduire(erreurMysql(4025, 'ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE')).motif).toBe('check');
    expect(traduire(erreurMysql(4025, 'ER_CONSTRAINT_FAILED')).motif).toBe('check');
  });

  it('SQL-12 : chaque numéro connu a son motif ; un numéro inconnu garde son numéro', () => {
    const table: [number, string][] = [
      [1406, 'trop-long'], [1366, 'valeur-incorrecte'], [1264, 'hors-plage'], [1062, 'doublon'], [1452, 'parent-absent'],
      [1451, 'enfant-present'], [1205, 'verrou-attente'], [1045, 'acces-refuse'], [1049, 'base-inconnue'],
      [2002, 'injoignable'], [2003, 'injoignable'],
      // PR07-D81 (PR-07-3) : mysql2 rend 1153 sur un paquet au-delà de max_allowed_packet (vu le 17/11).
      [1153, 'paquet'],
      // INTERBLOC-1 (PR07-D96, PR-07-4) : un interblocage, la transaction annulée par la base.
      [1213, 'interblocage'],
    ];
    for (const [numero, motif] of table) {
      // Le nom donné par mysql2 est faux exprès : seul le numéro compte.
      const e = traduire(erreurMysql(numero, 'ER_DUP_ENTRY'));
      expect([e.motif, e.numero]).toEqual([motif, numero]);
    }
    const inconnue = traduire(erreurMysql(1146, 'ER_NO_SUCH_TABLE'));
    expect([inconnue.motif, inconnue.numero, inconnue.message]).toEqual(['autre', 1146, 'base : autre (1146 ER_NO_SUCH_TABLE)']);
  });

  it('SQL-12 : le réseau et le délai se reconnaissent à leur code ; une ErreurBase passe telle quelle', () => {
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'PROTOCOL_CONNECTION_LOST']) {
      expect(traduire(erreurMysql(-4078, code)).motif).toBe('injoignable');
    }
    expect(traduire(erreurMysql(undefined, 'PROTOCOL_SEQUENCE_TIMEOUT')).motif).toBe('delai');
    const deja = new ErreurBase('doublon', 'x');
    expect(traduire(deja)).toBe(deja);
  });

  it('SQL-12 (REGLE-C) : une erreur de forme inattendue donne « autre », jamais une exception', () => {
    for (const h of [...HOSTILES, undefined, { errno: '1062' }, { errno: 1062.5 }, { code: 'pas un code !' }, { errno: 0 }]) {
      const e = traduire(h);
      expect(e).toBeInstanceOf(ErreurBase);
      expect(e.motif).toBe('autre');
    }
  });

  it('SQL-14 : le message ne porte ni le texte du serveur, ni le SQL, ni ses valeurs', () => {
    const e = traduire(Object.assign(erreurMysql(1045, 'ER_ACCESS_DENIED_ERROR', "Access denied (password 'secret-de-test')"), { sqlMessage: 'secret-de-test' }));
    expect(e.message).toBe('base : acces-refuse (1045 ER_ACCESS_DENIED_ERROR)');
    expect(JSON.stringify({ ...e, message: e.message, stack: e.stack })).not.toMatch(/secret|valeur/);
  });
});

describe('SQL-13 (REGLE-C) : la configuration est contrôlée champ par champ, sans jamais citer la valeur', () => {
  const env = {
    RECO_BDD_HOTE: 'h', RECO_BDD_PORT: '3306', RECO_BDD_NOM: 'n', RECO_BDD_UTILISATEUR: 'u', RECO_BDD_MOT_DE_PASSE: 'secret-de-test',
  };
  const refus = (f: () => unknown): ErreurBase => {
    try {
      f();
    } catch (e) {
      return e as ErreurBase;
    }
    throw new Error('aucun refus');
  };

  it('SQL-13 : une configuration complète est lue, le port en nombre', () => {
    expect(configDepuis(env, 'RECO_BDD_')).toEqual({ hote: 'h', port: 3306, nom: 'n', utilisateur: 'u', motDePasse: 'secret-de-test' });
  });

  it('SQL-13 : port « abc », hôte vide, mot de passe absent : chacun nommé', () => {
    const cas: [Record<string, string | undefined>, string, RegExp][] = [
      [{ RECO_BDD_PORT: 'abc' }, 'RECO_BDD_PORT', /entier de 1 à 65535/],
      [{ RECO_BDD_PORT: '0' }, 'RECO_BDD_PORT', /entier de 1 à 65535/],
      [{ RECO_BDD_PORT: '65536' }, 'RECO_BDD_PORT', /entier de 1 à 65535/],
      [{ RECO_BDD_PORT: '' }, 'RECO_BDD_PORT', /entier de 1 à 65535/],
      [{ RECO_BDD_HOTE: '' }, 'RECO_BDD_HOTE', /est vide/],
      [{ RECO_BDD_MOT_DE_PASSE: undefined }, 'RECO_BDD_MOT_DE_PASSE', /est absente/],
      [{ RECO_BDD_NOM: undefined }, 'RECO_BDD_NOM', /est absente/],
    ];
    for (const [plus, variable, raison] of cas) {
      const e = refus(() => configDepuis({ ...env, ...plus }, 'RECO_BDD_'));
      expect([e.motif, e.variable]).toEqual(['configuration', variable]);
      expect(e.message).toMatch(raison);
      expect(e.message).toContain(variable);
      expect(e.message).not.toContain('secret-de-test');
    }
  });

  it('SQL-13 : un objet de configuration est contrôlé de même, chaque mauvais type nommé', () => {
    for (const h of HOSTILES) {
      for (const champ of ['hote', 'port', 'nom', 'utilisateur', 'motDePasse']) {
        const admis = champ === 'port' ? Number.isInteger(h) && (h as number) >= 1 : typeof h === 'string' && h !== '';
        if (admis) continue;
        const e = refus(() => verifierConfig({ ...CONFIG, [champ]: h }));
        expect([e.motif, e.variable]).toEqual(['configuration', champ]);
        expect(e.message).not.toContain('secret-de-test');
      }
    }
    for (const h of [null, [], 'texte', 3]) expect(refus(() => verifierConfig(h)).variable).toBe('configuration');
  });

  it('SQL-9 : une configuration qui demande multipleStatements, ou toute autre clé, est refusée', () => {
    expect(refus(() => ouvrirBase({ ...CONFIG, multipleStatements: true })).variable).toBe('multipleStatements');
    expect(refus(() => verifierConfig({ ...CONFIG, ssl: {} })).message).toMatch(/ssl n'est pas un réglage admis/);
  });
});

describe('La porte unique, sur un pool simulé (PR04-D28, D32, D33)', () => {
  it('SQL-9 : le pool de mysql2 reçoit multipleStatements faux et ses réglages', () => {
    const { pool } = fausseBase();
    expect(pool.options).toEqual({
      host: 'h', port: 3317, database: 'reco_test_x', user: 'u', password: 'secret-de-test', connectionLimit: 4,
      multipleStatements: false, dateStrings: true, supportBigNumbers: true, bigNumberStrings: false, connectTimeout: 5_000,
      charset: 'utf8mb4',
    });
  });

  it('STRICT et ISOLATION : la session se pose une fois par connexion physique, puis se relit', async () => {
    const { base, pool } = fausseBase(() => [{ un: 1 }]);
    expect(await avecConnexion(base, (s) => s.requete('SELECT 1 AS un'))).toEqual([{ un: 1 }]);
    await avecConnexion(base, (s) => s.requete('SELECT 1 AS un'));
    expect(pool.appels.map((a) => a.sql)).toEqual([
      `SET SESSION sql_mode = '${MODE_SQL}'`, 'SET NAMES utf8mb4', 'SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ',
      'SELECT @@SESSION.sql_mode AS mode, @@SESSION.tx_isolation AS isolation', 'SELECT 1 AS un', 'SELECT 1 AS un',
    ]);
    expect([pool.rendues, pool.detruites]).toEqual([2, 0]);
  });

  it('SQL-2 : une session sans le mode strict, ou sans REPEATABLE READ, est refusée et la connexion détruite', async () => {
    for (const [session, motif] of [
      [[{ mode: 'NO_ENGINE_SUBSTITUTION', isolation: 'REPEATABLE-READ' }], 'mode-strict-absent'],
      [[{ mode: 3, isolation: 'REPEATABLE-READ' }], 'mode-strict-absent'],
      [[], 'mode-strict-absent'],
      [[{ mode: MODE_SQL, isolation: 'READ-COMMITTED' }], 'isolation'],
    ] as const) {
      const { base, pool } = fausseBase(() => [], undefined, session);
      await expect(avecConnexion(base, async () => 'jamais')).rejects.toMatchObject({ motif });
      expect([pool.rendues, pool.detruites]).toEqual([0, 1]);
    }
    expect(defautDeSession([{ mode: `${MODE_SQL},ANSI_QUOTES`, isolation: 'REPEATABLE-READ' }])).toBeUndefined();
  });

  it('une requête en échec : traduite, la connexion détruite même si la fonction rattrape l’erreur', async () => {
    const { base, pool } = fausseBase((sql) => (sql.startsWith('INSERT') ? erreurMysql(1062, 'ER_DUP_ENTRY') : []));
    const r = await avecConnexion(base, async (s) => {
      await expect(s.requete('INSERT …')).rejects.toMatchObject({ motif: 'doublon', numero: 1062 });
      return 'rattrapée';
    });
    expect([r, pool.rendues, pool.detruites]).toEqual(['rattrapée', 0, 1]);
  });

  it('une fonction qui lève : la connexion détruite, l’erreur rendue telle quelle', async () => {
    const { base, pool } = fausseBase();
    const erreur = new Error('de la fonction');
    await expect(avecConnexion(base, async () => { throw erreur; })).rejects.toBe(erreur);
    expect([pool.rendues, pool.detruites]).toEqual([0, 1]);
  });

  it('SQL-19 (PR04-D33) : chaque requête porte son délai ; un délai dépassé tue la session', async () => {
    const { base, pool } = fausseBase((sql) => (sql === 'LENTE' ? erreurMysql(undefined, 'PROTOCOL_SEQUENCE_TIMEOUT') : []), 1_000);
    await expect(avecConnexion(base, async (s) => {
      await s.requete('RAPIDE');
      await s.requete('LONGUE', [], { delai: 65_000 });
      await expect(s.requete('LENTE')).rejects.toMatchObject({ motif: 'delai' });
      await s.requete('APRES');
    })).rejects.toMatchObject({ motif: 'delai' });
    expect(pool.appels.filter((a) => !a.sql.startsWith('S')).map((a) => [a.sql, a.timeout])).toEqual([
      ['RAPIDE', 1_000], ['LONGUE', 65_000], ['LENTE', 1_000],
    ]);
    expect(pool.detruites).toBe(1);
    // Le pool rend ensuite une connexion neuve, posée à son tour.
    await avecConnexion(base, (s) => s.requete('NEUVE'));
    expect(pool.appels.at(-1)).toMatchObject({ sql: 'NEUVE', connexion: 1 });
  });

  it('PR04-D33 : un délai sur l’ensemble borne chaque requête, puis refuse la suivante', async () => {
    // L'horloge des échéances est simulée (tour 2 de la revue de PR-04b-1) : un budget de 20 ms à
    // l'horloge réelle était consommé, sous couverture et en parallèle, avant la première requête.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { base, pool } = fausseBase();
      await expect(avecConnexion(base, async (s) => {
        await s.requete('PREMIERE');
        vi.setSystemTime(Date.now() + 1_500);
        await s.requete('SECONDE');
      }, { delai: 1_000 })).rejects.toMatchObject({ motif: 'delai' });
      const premiere = pool.appels.find((a) => a.sql === 'PREMIERE');
      expect(premiere?.timeout).toBe(1_000);
      expect(requetes(pool)).toEqual(['PREMIERE']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('une écriture rend une liste vide, jamais l’en-tête de résultat de mysql2', async () => {
    const { base } = fausseBase(() => ({ affectedRows: 1, insertId: 0 }));
    expect(await avecConnexion(base, (s) => s.requete('INSERT …'))).toEqual([]);
  });

  it('une session morte garde son motif : après « injoignable », la requête suivante dit « injoignable »', async () => {
    const { base } = fausseBase((sql) => (sql === 'COUPEE' ? erreurMysql(undefined, 'PROTOCOL_CONNECTION_LOST') : []));
    await expect(avecConnexion(base, async (s) => {
      await expect(s.requete('COUPEE')).rejects.toMatchObject({ motif: 'injoignable' });
      await s.requete('APRES');
    })).rejects.toMatchObject({ motif: 'injoignable' });
  });

  it('PR04-D33 : le délai d’ensemble couvre la prise d’une connexion ; celle qui arrive trop tard est détruite', async () => {
    const { base, pool } = fausseBase();
    let liberer = (): void => undefined;
    pool.attentePrise = new Promise((r) => { liberer = () => r(undefined); });
    await expect(avecConnexion(base, async () => 1, { delai: 20 })).rejects.toMatchObject({ motif: 'delai' });
    liberer();
    await new Promise((r) => setTimeout(r, 10));
    expect([pool.rendues, pool.detruites, pool.appels.length]).toEqual([0, 1, 0]);
    pool.attentePrise = undefined;
    expect(await avecConnexion(base, async () => 'servie', { delai: 1_000 })).toBe('servie');
  });

  it('PR04-D33 : une prise qui échoue avant le délai dit sa cause ; une prise qui échoue après lui ne laisse aucun rejet', async () => {
    const tot = fausseBase();
    tot.pool.echecPrise = erreurMysql(-4078, 'ECONNREFUSED');
    await expect(avecConnexion(tot.base, async () => 1, { delai: 1_000 })).rejects.toMatchObject({ motif: 'injoignable' });
    const tard = fausseBase();
    let liberer = (): void => undefined;
    tard.pool.attentePrise = new Promise((r) => { liberer = () => r(undefined); });
    tard.pool.echecPrise = erreurMysql(-4078, 'ECONNREFUSED');
    await expect(avecConnexion(tard.base, async () => 1, { delai: 20 })).rejects.toMatchObject({ motif: 'delai' });
    liberer();
    await new Promise((r) => setTimeout(r, 10));
    expect(tard.pool.detruites).toBe(0);
  });

  it('PR04-D33 : un délai qui n’est pas un nombre fini positif, ou qui passe la limite de setTimeout, est refusé, nommé', async () => {
    // Au-delà de 2 147 483 647 ms, Node ramène le délai d'un setTimeout à 1 ms (tour 2 de la revue).
    for (const delai of [0, -1, Number.NaN, Infinity, '10' as unknown as number, 2_147_483_648]) {
      expect(() => ouvrirBase(CONFIG, { delai })).toThrow(expect.objectContaining({ motif: 'configuration', variable: 'delai' }));
      const { base } = fausseBase();
      await expect(avecConnexion(base, async () => 1, { delai })).rejects.toMatchObject({ motif: 'configuration', variable: 'delai' });
      await expect(avecConnexion(base, (s) => s.requete('X', [], { delai }))).rejects.toMatchObject({ motif: 'configuration', variable: 'delai' });
    }
    const { base } = fausseBase();
    expect(await avecConnexion(base, async () => 'admis', { delai: 2_147_483_647 })).toBe('admis');
  });

  it('une base injoignable : la prise d’une connexion lève une ErreurBase', async () => {
    const { base, pool } = fausseBase();
    pool.echecPrise = erreurMysql(-4078, 'ECONNREFUSED');
    await expect(avecConnexion(base, async () => 1)).rejects.toMatchObject({ motif: 'injoignable' });
  });

  it('une base fermée : refusée, et la fermer deux fois ne ferme le pool qu’une fois', async () => {
    const { base, pool } = fausseBase();
    await base.fermer();
    await base.fermer();
    expect(pool.fermetures).toBe(1);
    await expect(avecConnexion(base, async () => 1)).rejects.toMatchObject({ motif: 'injoignable' });
  });

  it('le pool de mysql2 se crée sans se connecter, et se ferme', async () => {
    const base = ouvrirBase(CONFIG);
    expect(base.nom).toBe('reco_test_x');
    await base.fermer();
  });

  it('PR04-D10 : les dates écrites viennent du code, en UTC, aux millièmes', () => {
    expect(horodatage(new Date(Date.UTC(2026, 10, 16, 6, 5, 4, 3)))).toBe('2026-11-16 06:05:04.003');
  });
});

describe('SQL-18 (PR04-D32) : aucune autre porte vers la base dans src/server/ ni src/lib/', () => {
  const racine = new URL('../../src/', import.meta.url);
  const fichiers = ['server', 'lib'].flatMap((d) => (readdirSync(new URL(`${d}/`, racine), { recursive: true }) as string[])
    .map((f) => `${d}/${f.replaceAll('\\', '/')}`).filter((f) => /\.(ts|mjs)$/.test(f)));
  const motif = /\b\w*pool\w*\s*\.\s*(query|execute|getConnection)\s*\(|from\s+['"]mysql2|\b(import|require)\s*\(\s*['"]mysql2/i;

  it('SQL-18 : ni pool.query, ni pool.execute, ni import de mysql2 hors de connexion.ts', () => {
    expect(fichiers).toContain('server/bdd/connexion.ts');
    expect(fichiers).toContain('lib/catalog/empreinte.ts');
    const fautifs = fichiers.filter((f) => f !== 'server/bdd/connexion.ts' && motif.test(readFileSync(new URL(f, racine), 'utf8')));
    expect(fautifs).toEqual([]);
  });

  it('SQL-18 : le motif voit un appel direct, un import, un import dynamique et un require', () => {
    for (const texte of ['await pool.query(sql)', 'this.pool.execute(x)', "import mysql from 'mysql2/promise';", 'await poolLecture .getConnection()',
      "const m = await import('mysql2/promise');", 'const m = require("mysql2");']) {
      expect(motif.test(texte)).toBe(true);
    }
    expect(motif.test('await avecConnexion(base, f)')).toBe(false);
  });
});

describe.runIf(BASE)('La connexion, sur la base de test (SQL-1, SQL-2, SQL-9, SQL-14, SQL-19)', () => {
  let bt: BaseDeTest;
  let base: Base;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });

  it('SQL-1 : la session a STRICT_ALL_TABLES et REPEATABLE-READ, sur un serveur réglé autrement', async () => {
    const [session] = await avecConnexion(base, (s) => s.requete(
      'SELECT @@SESSION.sql_mode AS mode, @@SESSION.tx_isolation AS isolation, @@GLOBAL.sql_mode AS mode_global, @@GLOBAL.tx_isolation AS isolation_globale',
    ));
    expect(session).toEqual({ mode: MODE_SQL, isolation: 'REPEATABLE-READ', mode_global: 'NO_ENGINE_SUBSTITUTION', isolation_globale: 'READ-COMMITTED' });
  });

  it('SQL-2 : une connexion dont la session est défaite avant la vérification est refusée, puis détruite', async () => {
    let detruites = 0;
    const defaire = (pool: PoolBrut): PoolBrut => ({
      end: () => pool.end(),
      async getConnection() {
        const cx = await pool.getConnection();
        return {
          connection: cx.connection,
          async query(o, v) {
            if (o.sql.startsWith('SELECT @@SESSION')) await cx.query({ sql: "SET SESSION sql_mode = ''", timeout: o.timeout }, []);
            return cx.query(o, v);
          },
          release: () => cx.release(),
          destroy: () => {
            detruites += 1;
            cx.destroy();
          },
        };
      },
    });
    const { createPool } = (await import('mysql2/promise')).default;
    const fautive = bt.ouvrir({ creerPool: (o) => defaire(createPool(o) as unknown as PoolBrut) });
    try {
      await expect(avecConnexion(fautive, async () => 1)).rejects.toMatchObject({ motif: 'mode-strict-absent' });
      expect(detruites).toBe(1);
    } finally {
      await fautive.fermer();
    }
  });

  it('SQL-9 : deux instructions dans une requête échouent', async () => {
    await expect(avecConnexion(base, (s) => s.requete('SELECT 1; SELECT 2'))).rejects.toBeInstanceOf(ErreurBase);
  });

  it('SQL-14 : un accès refusé ne dit pas le mot de passe', async () => {
    const motDePasse = `faux-${bt.config.motDePasse}`;
    const refusee = ouvrirBase({ ...bt.config, motDePasse });
    try {
      const e = await avecConnexion(refusee, async () => 1).catch((x: unknown) => x as ErreurBase);
      expect(e).toMatchObject({ motif: 'acces-refuse', numero: 1045 });
      // Un échec ne doit jamais imprimer le mot de passe : on compare un booléen.
      expect(JSON.stringify({ ...e, message: e.message, stack: e.stack }).includes(motDePasse)).toBe(false);
    } finally {
      await refusee.fermer();
    }
  });

  it('SQL-19 : une requête plus longue que le délai lève « delai », puis le pool rend une connexion neuve', async () => {
    // F15 (revue 1 de PR-04b-2, tour 2) : seule la requête lente a un délai court, 1 s pour 5 s de SLEEP ;
    // la session et la requête suivante gardent les 10 s du pool. Sans le délai de la requête (l'option
    // `timeout` retirée, ou ce délai ignoré au profit de celui du pool, 10 s), SLEEP(5) rend une ligne
    // après 5 s, et le refus attendu manque : c'est le seul échec possible. L'ancienne forme, un pool
    // entier à 1 s, faisait aussi tenir chaque requête de la session en 1 s, sous la charge.
    const lente = bt.ouvrir();
    try {
      await expect(avecConnexion(lente, (s) => s.requete('SELECT SLEEP(5)', [], { delai: 1_000 }))).rejects.toMatchObject({ motif: 'delai' });
      expect(await avecConnexion(lente, (s) => s.requete('SELECT 1 AS un'))).toEqual([{ un: 1 }]);
    } finally {
      await lente.fermer();
    }
  });
});
