/**
 * Les migrations (plan PR-04, § 5.2 et § 7.1, MOD-1 à MOD-9) : la logique de
 * `migrer` sur un pool simulé, la concordance de la migration 1 avec `02` § 9
 * (MOD-7), puis les cas de la base de test.
 */
import { describe, expect, it } from 'vitest';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { LigneBrute } from '../../src/server/bdd/connexion.ts';
import {
  ecartsDuSchema, ErreurMigration, migrer, MIGRATIONS, nomDuVerrou, verifierListe,
} from '../../src/server/publication/migrations/index.ts';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import type { Migration } from '../../src/server/publication/migrations/index.ts';
import { COLONNES_CLE, MIGRATION_1, SCHEMA_1, TABLES_BASE } from '../../src/server/publication/migrations/m0001-tables.ts';
import { MIGRATION_2, SCHEMA_2 } from '../../src/server/publication/migrations/m0002-listes.ts';
import { HOSTILES } from '../catalog/hostiles.ts';
import { erreurMysql, fausseBase } from './fauxPool.ts';

/** Une base simulée qui répond aux requêtes de `migrer` comme une base saine. */
function baseMigrable(o: { journal?: unknown[]; verrou?: unknown; nomBase?: unknown; tables?: LigneBrute[]; colonnes?: LigneBrute[]; echec?: string } = {}) {
  const journal = [...(o.journal ?? [])];
  const tables = o.tables ?? SCHEMA_2.tables.map((t) => ({ t, moteur: 'InnoDB', collation: 'utf8mb4_bin' }));
  const colonnes = o.colonnes ?? SCHEMA_2.colonnesCle.map(([t, c]) => ({ t, c, jeu: 'ascii', collation: 'ascii_bin' }));
  const repondre = (sql: string, valeurs: readonly unknown[]): unknown => {
    if (o.echec !== undefined && sql.startsWith(o.echec)) return erreurMysql(1050, 'ER_TABLE_EXISTS_ERROR');
    if (sql.startsWith('SELECT DATABASE()')) return [{ base: 'nomBase' in o ? o.nomBase : 'reco_test_x' }];
    if (sql.startsWith('SELECT GET_LOCK')) return [{ pris: 'verrou' in o ? o.verrou : 1 }];
    if (sql.startsWith('SELECT version')) return journal.map((version) => ({ version }));
    if (sql.startsWith('INSERT INTO modele_migrations')) journal.push(valeurs[0]);
    if (sql.startsWith('SELECT COUNT(*) AS n FROM information_schema.COLUMNS')) return [{ n: 0 }];
    if (sql.includes('information_schema.TABLES')) return tables;
    if (sql.includes('information_schema.COLUMNS')) return colonnes;
    return [];
  };
  return { ...fausseBase(repondre), journal };
}
const sqls = (appels: { sql: string }[]): string[] => appels.map((a) => a.sql.split(/\s+/).slice(0, 4).join(' '));
const fixe = (): Date => new Date(Date.UTC(2026, 10, 16, 7, 0, 0, 0));

describe('migrer, sur un pool simulé', () => {
  it('MIG-VERROU : verrou, journal, migrations 1 et 2 journalisées une à une, schéma, ligne d’état, verrou rendu, dans cet ordre', async () => {
    const { base, pool, journal } = baseMigrable();
    expect(await migrer(base, MIGRATIONS, 'un-bon-moment', { maintenant: fixe })).toEqual({ statut: 'ok', version: 2 });
    const faits = pool.appels.filter((a) => !a.sql.startsWith('SET') && !a.sql.startsWith('SELECT @@'));
    expect(sqls(faits)).toEqual([
      'SELECT DATABASE() AS base', 'SELECT GET_LOCK(?, ?) AS', 'CREATE TABLE IF NOT', 'SELECT version FROM modele_migrations',
      ...MIGRATION_1.etapes.map(() => 'CREATE TABLE IF NOT'), 'INSERT INTO modele_migrations (version,',
      'CREATE TABLE IF NOT', 'INSERT INTO modele_migrations (version,',
      'SELECT TABLE_NAME AS t,', 'SELECT TABLE_NAME AS t,', 'INSERT INTO publication_etat (source_id,', 'SELECT RELEASE_LOCK(?) AS rendu',
    ]);
    expect(faits[1].valeurs).toEqual(['reco-migrations:reco_test_x', 60]);
    expect(faits[1].timeout).toBe(65_000);
    expect(faits.at(-2)?.valeurs).toEqual(['un-bon-moment', EMPREINTE_VIDE, 2, '2026-11-16 07:00:00.000']);
    expect(faits.at(-1)?.valeurs).toEqual(['reco-migrations:reco_test_x']);
    expect(journal).toEqual([1, 2]);
    expect([pool.rendues, pool.detruites]).toEqual([1, 0]);
  });

  it('MIG-REJOUABLE : une version déjà au journal n’est pas rejouée', async () => {
    const { base, pool } = baseMigrable({ journal: [1, 2] });
    expect(await migrer(base, MIGRATIONS, 'un-bon-moment')).toEqual({ statut: 'ok', version: 2 });
    expect(pool.appels.filter((a) => a.sql.includes('CREATE TABLE IF NOT EXISTS sources') || a.sql.includes('EXISTS listes'))).toEqual([]);
  });

  it('LI-L4 : une base à la version 1 reçoit la seule migration 2 ; coupée avant son journal, elle se rejoue en entier', async () => {
    const coupee = baseMigrable({ journal: [1], echec: 'INSERT INTO modele_migrations' });
    await expect(migrer(coupee.base, MIGRATIONS, 'un-bon-moment')).rejects.toMatchObject({ etape: 'journal' });
    expect(coupee.journal).toEqual([1]);
    const rejouee = baseMigrable({ journal: coupee.journal });
    expect(await migrer(rejouee.base, MIGRATIONS, 'un-bon-moment')).toEqual({ statut: 'ok', version: 2 });
    expect(rejouee.journal).toEqual([1, 2]);
    const creees = rejouee.pool.appels.filter((a) => /EXISTS (sources|listes) \(/.test(a.sql)).map((a) => a.sql);
    expect(creees).toEqual([...MIGRATION_2.etapes]);
    const avant = baseMigrable({ journal: [1], echec: 'CREATE TABLE IF NOT EXISTS listes' });
    await expect(migrer(avant.base, MIGRATIONS, 'un-bon-moment')).rejects.toMatchObject({ etape: 'migration 2, étape 1' });
    expect(avant.journal).toEqual([1]);
  });

  it('PR04-D8 : une version inconnue du code au journal : base en avance, rien d’appliqué, la ligne d’état posée', async () => {
    const { base, pool, journal } = baseMigrable({ journal: [9] });
    expect(await migrer(base, MIGRATIONS, 'un-bon-moment')).toEqual({ statut: 'base-en-avance', version: 9 });
    expect(journal).toEqual([9]);
    expect(pool.appels.filter((a) => a.sql.includes('EXISTS sources'))).toEqual([]);
    expect(pool.appels.some((a) => a.sql.startsWith('INSERT INTO publication_etat'))).toBe(true);
  });

  it('MIG-DEGRADE : chaque échec est une ErreurMigration qui nomme son étape ; la connexion détruite rend le verrou', async () => {
    const cas: [Parameters<typeof baseMigrable>[0], string, RegExp][] = [
      [{ verrou: 0 }, 'verrou', /non obtenu en 60 s/],
      [{ verrou: null }, 'verrou', /refusé par la base/],
      [{ verrou: '1' }, 'verrou', /refusé par la base/],
      [{ nomBase: null }, 'verrou', /48 caractères/],
      [{ journal: [0] }, 'journal', /illisible/],
      [{ journal: ['1'] }, 'journal', /illisible/],
      [{ echec: 'CREATE TABLE IF NOT EXISTS liens' }, 'migration 1, étape 4', /1050/],
      [{ echec: 'INSERT INTO modele_migrations' }, 'journal', /1050/],
      [{ echec: 'INSERT INTO publication_etat' }, "ligne d'état", /1050/],
      [{ echec: 'SELECT RELEASE_LOCK' }, 'verrou', /1050/],
      [{ echec: 'SELECT DATABASE' }, 'verrou', /1050/],
    ];
    for (const [o, etape, motif] of cas) {
      const { base, pool } = baseMigrable(o);
      const e = await migrer(base, MIGRATIONS, 'un-bon-moment').catch((x: unknown) => x as ErreurMigration);
      expect(e).toBeInstanceOf(ErreurMigration);
      expect(e.etape).toBe(etape);
      expect(e.motif).toMatch(motif);
      expect([pool.rendues, pool.detruites]).toEqual([0, 1]);
      // Le verrou n'est relâché par RELEASE_LOCK que sur le chemin réussi (PR04-D46) : ici, seulement quand c'est lui qui échoue.
      expect(pool.appels.some((a) => a.sql.startsWith('SELECT RELEASE_LOCK'))).toBe(o.echec === 'SELECT RELEASE_LOCK');
    }
  });

  it('MIG-DEGRADE : une base injoignable échoue à l’étape « connexion »', async () => {
    const { base, pool } = baseMigrable();
    pool.echecPrise = erreurMysql(-4078, 'ECONNREFUSED');
    await expect(migrer(base, MIGRATIONS, 'un-bon-moment')).rejects.toMatchObject({ etape: 'connexion', motif: 'base : injoignable (ECONNREFUSED)' });
  });

  it('M2 (revue 1, PR04-D39) : chaque requête sur information_schema est filtrée par la base courante', async () => {
    const { base, pool } = baseMigrable();
    await migrer(base, [MIGRATION_1, { version: 2, nom: 'note', etapes: [{ colonne: ['oeuvres', 'note'], sql: 'ALTER TABLE oeuvres ADD COLUMN note INT NULL' }] }], 'un');
    const schema = pool.appels.filter((a) => a.sql.includes('information_schema'));
    expect(schema).toHaveLength(3);
    for (const a of schema) expect(a.sql).toContain('WHERE TABLE_SCHEMA = DATABASE()');
  });

  it('PR04-D39 : un écart du schéma échoue en nommant la table et la colonne', async () => {
    const { base } = baseMigrable({
      tables: SCHEMA_2.tables.filter((t) => t !== 'envois').map((t) => ({ t, moteur: 'InnoDB', collation: t === 'oeuvres' ? 'utf8mb4_general_ci' : 'utf8mb4_bin' })),
      colonnes: SCHEMA_2.colonnesCle.filter(([t]) => t !== 'liens').map(([t, c]) => ({ t, c, jeu: t === 'sources' ? 'utf8mb4' : 'ascii', collation: 'ascii_bin' })),
    });
    const e = await migrer(base, MIGRATIONS, 'un-bon-moment').catch((x: unknown) => x as ErreurMigration);
    expect(e.etape).toBe('schéma');
    expect(e.motif.split(' ; ')).toEqual([
      'table oeuvres en InnoDB, utf8mb4_general_ci', 'table envois absente', 'colonne sources.id en utf8mb4, ascii_bin',
      'colonne liens.source_id absente', 'colonne liens.id absente', 'colonne liens.oeuvre_id absente', 'colonne liens.liste absente',
    ]);
  });

  it('une liste ou une source fausse est refusée avant toute connexion', async () => {
    const { base, pool } = baseMigrable();
    await expect(migrer(base, [], 'un')).rejects.toMatchObject({ etape: 'liste' });
    await expect(migrer(base, MIGRATIONS, 'Un')).rejects.toMatchObject({ etape: 'source' });
    await expect(migrer(base, MIGRATIONS, 3 as unknown as string)).rejects.toMatchObject({ etape: 'source' });
    expect(pool.appels).toEqual([]);
  });

  it('une erreur qui n’est pas de la base passe telle quelle', async () => {
    const { base } = baseMigrable();
    const bizarre = { schema: { tables: null } } as unknown as Parameters<typeof migrer>[3];
    await expect(migrer(base, MIGRATIONS, 'un', bizarre)).rejects.toBeInstanceOf(TypeError);
  });
});

describe('MIG-REJOUABLE : une colonne ajoutée seulement si information_schema ne la connaît pas', () => {
  const AJOUT = { colonne: ['oeuvres', 'note'] as const, sql: 'ALTER TABLE oeuvres ADD COLUMN note VARCHAR(10) NULL' };
  const migrationsAvec = (etape: unknown): Migration[] => [MIGRATION_1, { version: 2, nom: 'note', etapes: [etape] } as Migration];

  it('absente : la vérification filtrée par la base courante, puis l’ALTER ; présente : rien', async () => {
    for (const [n, joue] of [[0, true], [1, false]] as const) {
      const { base, pool } = fausseBase((sql) => {
        if (sql.startsWith('SELECT COUNT(*) AS n FROM information_schema.COLUMNS')) return [{ n }];
        if (sql.startsWith('SELECT DATABASE()')) return [{ base: 'reco_test_x' }];
        if (sql.startsWith('SELECT GET_LOCK')) return [{ pris: 1 }];
        if (sql.startsWith('SELECT version')) return [{ version: 1 }];
        if (sql.includes('information_schema.TABLES')) return SCHEMA_2.tables.map((x) => ({ t: x, moteur: 'InnoDB', collation: 'utf8mb4_bin' }));
        if (sql.includes('information_schema.COLUMNS')) return SCHEMA_2.colonnesCle.map(([x, c]) => ({ t: x, c, jeu: 'ascii', collation: 'ascii_bin' }));
        return [];
      });
      expect(await migrer(base, migrationsAvec(AJOUT), 'un')).toEqual({ statut: 'ok', version: 2 });
      const verif = pool.appels.find((a) => a.sql.startsWith('SELECT COUNT(*) AS n FROM information_schema.COLUMNS'));
      expect(verif?.sql).toContain('TABLE_SCHEMA = DATABASE()');
      expect(verif?.valeurs).toEqual(['oeuvres', 'note']);
      expect(pool.appels.some((a) => a.sql === AJOUT.sql)).toBe(joue);
    }
  });

  it('un compte illisible est une erreur, jamais une colonne présumée là', async () => {
    for (const n of [undefined, '0', 2, null]) {
      const { base } = fausseBase((sql) => {
        if (sql.startsWith('SELECT COUNT(*) AS n FROM information_schema.COLUMNS')) return n === undefined ? [] : [{ n }];
        if (sql.startsWith('SELECT DATABASE()')) return [{ base: 'reco_test_x' }];
        if (sql.startsWith('SELECT GET_LOCK')) return [{ pris: 1 }];
        if (sql.startsWith('SELECT version')) return [{ version: 1 }];
        return [];
      });
      await expect(migrer(base, migrationsAvec(AJOUT), 'un')).rejects.toMatchObject({ etape: 'colonne oeuvres.note' });
    }
  });

  it('une étape de colonne mal formée est refusée par verifierListe', () => {
    for (const faux of [null, { colonne: ['oeuvres'], sql: 'x' }, { colonne: ['oeuvres', ''], sql: 'x' }, { colonne: 'oeuvres.note', sql: 'x' }, { colonne: ['a', 'b'], sql: ' ' }, { colonne: ['a', 'b'] }]) {
      expect(() => verifierListe(migrationsAvec(faux))).toThrow(ErreurMigration);
    }
    expect(verifierListe(migrationsAvec(AJOUT))).toHaveLength(2);
  });
});

describe('verifierListe, nomDuVerrou, ecartsDuSchema', () => {
  const m = (version: unknown, etapes: unknown = ['SELECT 1']): Migration => ({ version, nom: 'n', etapes } as Migration);

  it('versions 1, 2, 3 sans trou, chaque étape un texte non vide (REGLE-C)', () => {
    expect(verifierListe([m(1), m(2)])).toHaveLength(2);
    for (const faux of [null, {}, [], [m(2)], [m(1), m(3)], [m('1')], [m(1, [])], [m(1, [' '])], [m(1, 'SELECT 1')], [{ version: 1, etapes: ['x'] }], ...HOSTILES.map((h) => [h])]) {
      expect(() => verifierListe(faux)).toThrow(ErreurMigration);
    }
  });

  it('M4 (§ 16 point 6) : le nom du verrou porte le nom de la base ; 48 caractères au plus', () => {
    expect(nomDuVerrou('reco_test_ab12cd34')).toBe('reco-migrations:reco_test_ab12cd34');
    expect(nomDuVerrou('b'.repeat(48))).toHaveLength(64);
    for (const faux of ['b'.repeat(49), '', null, 3, undefined]) expect(() => nomDuVerrou(faux)).toThrow(/48 caractères/);
  });

  it('M2 (revue 1, PR04-D39) : deux lignes pour une table ou pour un couple sont un écart « en double »', () => {
    const tables = TABLES_BASE.map((t) => ({ t, moteur: 'InnoDB', collation: 'utf8mb4_bin' }));
    const colonnes = COLONNES_CLE.map(([t, c]) => ({ t, c, jeu: 'ascii', collation: 'ascii_bin' }));
    // La première ligne est bonne : un « premier venu » ne verrait rien.
    expect(ecartsDuSchema(SCHEMA_1, [...tables, { t: 'oeuvres', moteur: 'InnoDB', collation: 'utf8mb4_general_ci' }], colonnes))
      .toEqual(['table oeuvres en double']);
    expect(ecartsDuSchema(SCHEMA_1, tables, [...colonnes, { t: 'liens', c: 'id', jeu: 'utf8mb4', collation: 'utf8mb4_bin' }]))
      .toEqual(['colonne liens.id en double']);
  });

  it('ecartsDuSchema : aucun pour un schéma conforme ; une valeur d’un autre type est rapportée', () => {
    const tables = TABLES_BASE.map((t) => ({ t, moteur: 'InnoDB', collation: 'utf8mb4_bin' }));
    const colonnes = COLONNES_CLE.map(([t, c]) => ({ t, c, jeu: 'ascii', collation: 'ascii_bin' }));
    expect(ecartsDuSchema(SCHEMA_1, tables, colonnes)).toEqual([]);
    expect(ecartsDuSchema(SCHEMA_1, tables.map((l) => (l.t === 'liens' ? { ...l, moteur: null } : l)), colonnes))
      .toEqual(['table liens en null, utf8mb4_bin']);
  });
});

/** Les colonnes de chaque `CREATE TABLE` de la migration 1, lues dans son texte. */
function colonnesDuSql(etapes: readonly string[]): Record<string, string[]> {
  const sortie: Record<string, string[]> = {};
  for (const sql of etapes) {
    const nom = /^CREATE TABLE IF NOT EXISTS (\w+) \(/.exec(sql)?.[1] as string;
    sortie[nom] = sql.split('\n').slice(1).map((l) => /^\s+(\w+)\s+[A-Z]/.exec(l)?.[1])
      .filter((c): c is string => c !== undefined && !['PRIMARY', 'KEY', 'UNIQUE', 'FOREIGN', 'CHECK'].includes(c));
  }
  return sortie;
}

describe('MOD-7 : la migration 1 concorde avec 02 § 9, avec COLONNES_CLE et avec MODELE', () => {
  it('MOD-7 (PR04-D8) : la dernière version de la liste des migrations égale MODELE', () => {
    expect(MIGRATIONS.at(-1)?.version).toBe(MODELE);
    expect(MODELE).toBe(2);
  });

  it('LI-L4 : la migration 2 ajoute la table listes, et le schéma attendu la suit', () => {
    expect(colonnesDuSql(MIGRATION_2.etapes as string[])).toEqual({ listes: ['source_id', 'sha256', 'contenu', 'recu_le'] });
    expect(MIGRATION_2.etapes[0]).toContain('source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY');
    expect((MIGRATION_2.etapes[0] as string).endsWith(') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin')).toBe(true);
    expect([...SCHEMA_2.tables]).toEqual([...TABLES_BASE, 'listes']);
    expect(SCHEMA_2.colonnesCle).toEqual([...COLONNES_CLE, ['listes', 'source_id']]);
  });

  it('LI-L4 : sans schéma donné, migrer exige la table de la dernière migration', async () => {
    const { base } = baseMigrable({ journal: [1, 2], tables: TABLES_BASE.map((t) => ({ t, moteur: 'InnoDB', collation: 'utf8mb4_bin' })) });
    await expect(migrer(base, MIGRATIONS, 'un-bon-moment')).rejects.toMatchObject({ etape: 'schéma', motif: 'table listes absente' });
  });

  it('MOD-7 : les tables et leurs colonnes sont celles de 02 § 9, écrites ici en dur', () => {
    expect(colonnesDuSql(MIGRATION_1.etapes)).toEqual({
      sources: ['id', 'titre', 'donnees'],
      episodes: ['source_id', 'guid', 'titre', 'publie_le', 'saison', 'donnees'],
      oeuvres: ['source_id', 'id', 'titre', 'createur', 'types', 'annee', 'donnees'],
      liens: ['source_id', 'id', 'oeuvre_id', 'liste', 'rang', 'plateforme', 'libelle', 'url', 'donnees'],
      citations: ['source_id', 'id', 'oeuvre_id', 'episode_guid', 'minutage', 'nature', 'leur_oeuvre', 'recommande_par', 'donnees'],
      redirections: ['source_id', 'de_id', 'vers_id', 'donnees'],
      publication_etat: ['source_id', 'numero', 'empreinte', 'modele', 'mis_a_jour'],
      publications: ['source_id', 'numero', 'type', 'motif', 'base_numero', 'base_empreinte', 'empreinte', 'cle_id', 'envoi_id',
        'approbation_id', 'emis_le', 'recu_le', 'ajouts', 'modifications', 'retraits', 'octets', 'contenu'],
      envois: ['id', 'le', 'action', 'issue', 'motif', 'cle_id', 'envoi_id', 'octets'],
      refus_par_heure: ['heure', 'motif', 'nombre'],
      quarantaine: ['id', 'le', 'motif', 'envoi_id', 'contenu'],
    });
    expect([...TABLES_BASE]).toEqual([...Object.keys(colonnesDuSql(MIGRATION_1.etapes)), 'modele_migrations']);
  });

  it('MOD-7 : COLONNES_CLE est la liste du § 5.2 du plan, et exactement les colonnes ascii_bin du SQL', () => {
    const attendue = [
      'sources.id', 'episodes.source_id', 'episodes.guid', 'oeuvres.source_id', 'oeuvres.id', 'liens.source_id', 'liens.id',
      'liens.oeuvre_id', 'liens.liste', 'citations.source_id', 'citations.id', 'citations.oeuvre_id', 'citations.episode_guid',
      'redirections.source_id', 'redirections.de_id', 'redirections.vers_id', 'publication_etat.source_id', 'publications.source_id',
      'publications.cle_id', 'publications.envoi_id', 'publications.approbation_id',
    ];
    expect(COLONNES_CLE.map(([t, c]) => `${t}.${c}`)).toEqual(attendue);
    const dansLeSql = MIGRATION_1.etapes.flatMap((sql) => {
      const table = /EXISTS (\w+)/.exec(sql)?.[1];
      return [...sql.matchAll(/^\s+(\w+)\s+VARCHAR\(\d+\) CHARACTER SET ascii COLLATE ascii_bin/gm)].map((x) => `${table}.${x[1]}`);
    });
    expect(dansLeSql).toEqual(attendue);
  });

  it('MOD-7 : chaque table finit par InnoDB et utf8mb4_bin ; les CHECK sont celles de 02 § 9 ; aucune interpolation', () => {
    for (const sql of MIGRATION_1.etapes) expect(sql.endsWith(') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin')).toBe(true);
    expect(MIGRATION_1.etapes.flatMap((sql) => [...sql.matchAll(/CHECK \((.+)\)$/gm)].map((x) => x[1]))).toEqual([
      "id REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$'", "guid REGEXP '^[A-Za-z0-9._~-]{1,300}$'", "id REGEXP '^[a-z0-9-]{1,64}$'",
      "id REGEXP '^[0-9a-f]{16}$'", "id REGEXP '^[a-z0-9-]{1,64}$'",
    ]);
    expect(MIGRATION_1.etapes.join('\n')).not.toMatch(/\$\{|\?/);
  });
});
