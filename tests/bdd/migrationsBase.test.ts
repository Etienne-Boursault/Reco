/**
 * Les migrations sur la base de test (plan PR-04, § 7.1) : MOD-1 à MOD-6,
 * MOD-8, MOD-9 et SQL-11. Chaque cas prend une base neuve, en `latin1`
 * (PR04-D27) ; « deux processus » sont deux pools du même processus de test
 * (PR04-D24).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { empreinte, empreinteDeTextes } from '../../src/lib/catalog/empreinte.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lirePublication } from '../../src/server/bdd/lecture.ts';
import { insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { ErreurMigration, migrer, MIGRATIONS, SQL_LIGNE_ETAT } from '../../src/server/publication/migrations/index.ts';
import type { Migration } from '../../src/server/publication/migrations/index.ts';
import { MIGRATION_1, SCHEMA_1 } from '../../src/server/publication/migrations/m0001-tables.ts';
import { SCHEMA_2 } from '../../src/server/publication/migrations/m0002-listes.ts';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

const FIN = ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';
const ouvertes: Base[] = [];
const creees: BaseDeTest[] = [];
afterAll(async () => {
  for (const b of ouvertes) await b.fermer();
  for (const bt of creees) await bt.supprimer();
});
async function neuve(): Promise<{ bt: BaseDeTest; base: Base; autre: () => Base }> {
  const bt = await creerBaseDeTest();
  creees.push(bt);
  const ouvrir = (): Base => {
    const b = bt.ouvrir();
    ouvertes.push(b);
    return b;
  };
  return { bt, base: ouvrir(), autre: ouvrir };
}
const sql = (base: Base, texte: string, valeurs: unknown[] = []) => avecConnexion(base, (s) => s.requete(texte, valeurs));
const journal = async (base: Base): Promise<number[]> => (await sql(base, 'SELECT version FROM modele_migrations ORDER BY version')).map((l) => l.version as number);
/** Les migrations du code, puis une migration d'essai. */
const v3 = (...etapes: Migration['etapes']): Migration[] => [...MIGRATIONS, { version: 3, nom: 'essai', etapes }];

describe.runIf(BASE)('Les migrations, sur la base de test', () => {
  it('SQL-11 (PR04-D27) : sur une base en latin1, chaque table en utf8mb4_bin et InnoDB, chaque clé en ascii_bin', async () => {
    const { base } = await neuve();
    const [jeu] = await sql(base, 'SELECT DEFAULT_CHARACTER_SET_NAME AS jeu FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()');
    expect(jeu.jeu).toBe('latin1');
    expect(await migrer(base, MIGRATIONS, SRC)).toEqual({ statut: 'ok', version: 2 });
    // Trié d'un seul côté, en JS : un ORDER BY suivrait la collation du serveur, qui range « _ » autrement.
    const tables = await sql(base, 'SELECT TABLE_NAME AS t, ENGINE AS m, TABLE_COLLATION AS c FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
    expect(tables.sort((a, b) => String(a.t).localeCompare(String(b.t)))).toEqual([...SCHEMA_2.tables].sort((a, b) => a.localeCompare(b)).map((t) => ({ t, m: 'InnoDB', c: 'utf8mb4_bin' })));
    const cles = await sql(base, "SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLLATION_NAME = 'ascii_bin'");
    expect(cles.map((l) => l.n).sort()).toEqual(SCHEMA_2.colonnesCle.map(([t, c]) => `${t}.${c}`).sort());
  });

  // Voisin : LI-L4 (`migrations.test.ts`), sur un faux, qui ne juge pas le SQL.
  it('LI-L4 : une base à la version 1 reçoit la table listes ; rejouée sans sa ligne de journal : la version 2, sans erreur', async () => {
    const { base } = await neuve();
    expect(await migrer(base, [MIGRATION_1], SRC, { schema: SCHEMA_1 })).toEqual({ statut: 'ok', version: 1 });
    expect(await migrer(base, MIGRATIONS, SRC)).toEqual({ statut: 'ok', version: 2 });
    await sql(base, 'DELETE FROM modele_migrations WHERE version = 2');
    expect(await migrer(base, MIGRATIONS, SRC)).toEqual({ statut: 'ok', version: 2 });
    expect(await journal(base)).toEqual([1, 2]);
    expect((await sql(base, 'SELECT COUNT(*) AS n FROM listes'))[0].n).toBe(0);
    // La ligne d'état d'avant garde son modèle : seule la prochaine publication le change.
    expect((await sql(base, 'SELECT modele FROM publication_etat WHERE source_id = ?', [SRC]))[0].modele).toBe(1);
  });

  it('MOD-1 : une migration interrompue après sa deuxième étape, puis rejouée : sans erreur, journal à une ligne', async () => {
    const { base } = await neuve();
    const a = `CREATE TABLE IF NOT EXISTS essai_a (x INT)${FIN}`;
    const b = `CREATE TABLE IF NOT EXISTS essai_b (x INT)${FIN}`;
    const e = await migrer(base, v3(a, b, 'SELECT * FROM table_absente'), SRC).catch((x: unknown) => x as ErreurMigration);
    expect(e).toMatchObject({ etape: 'migration 3, étape 3' });
    expect(await journal(base)).toEqual([1, 2]);
    expect(await migrer(base, v3(a, b, `CREATE TABLE IF NOT EXISTS essai_c (x INT)${FIN}`), SRC)).toEqual({ statut: 'ok', version: 3 });
    expect(await journal(base)).toEqual([1, 2, 3]);
  });

  it('MOD-2 (MIG-VERROU) : deux migrer lancés ensemble sur une base, deux pools : une seule exécution', async () => {
    const { base, autre } = await neuve();
    const etapes = v3(`CREATE TABLE IF NOT EXISTS compteur (x INT)${FIN}`, 'INSERT INTO compteur (x) VALUES (1)', 'SELECT SLEEP(1)');
    const r = await Promise.all([migrer(base, etapes, SRC), migrer(autre(), etapes, SRC)]);
    expect(r).toEqual([{ statut: 'ok', version: 3 }, { statut: 'ok', version: 3 }]);
    expect((await sql(base, 'SELECT COUNT(*) AS n FROM compteur'))[0].n).toBe(1);
    expect(await journal(base)).toEqual([1, 2, 3]);
  });

  it('MOD-3 (PR04-D29) : deux bases ne s’attendent pas : deux migrations de 3 s finissent en moins de 5 s (6 s si elles s’attendaient)', async () => {
    // Tour 2 de la revue de PR-04b-1 : 2 s de marge pour la charge, 1 s avant la durée en série.
    const [un, deux] = await Promise.all([neuve(), neuve()]);
    const etapes = v3('SELECT SLEEP(3)');
    await Promise.all([migrer(un.base, MIGRATIONS, SRC), migrer(deux.base, MIGRATIONS, SRC)]);
    const t0 = Date.now();
    await Promise.all([migrer(un.base, etapes, SRC), migrer(deux.base, etapes, SRC)]);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it('MOD-4 (MIG-DEGRADE) : une migration en échec lève avec son étape, et rend le verrou', async () => {
    const { base, autre } = await neuve();
    await expect(migrer(base, v3('CREATE TABLE ( invalide'), SRC)).rejects.toMatchObject({ etape: 'migration 3, étape 1' });
    // Un second pool : MariaDB rend GET_LOCK à la connexion qui le tient déjà.
    expect(await migrer(autre(), MIGRATIONS, SRC, { attenteVerrou: 1 })).toEqual({ statut: 'ok', version: 2 });
  });

  it('MOD-5 : une migration additive sur une base pleine, rejouée, puis vidage et insertion du même catalogue : même empreinte, mêmes lignes', async () => {
    const [{ base }, ailleurs] = await Promise.all([neuve(), neuve()]);
    // Une autre base a déjà la colonne : la vérification ne doit pas s'y tromper.
    await migrer(ailleurs.base, MIGRATIONS, SRC);
    await sql(ailleurs.base, 'ALTER TABLE oeuvres ADD COLUMN note VARCHAR(10) NULL');
    await migrer(base, MIGRATIONS, SRC);
    const l = lignes();
    await insererLignes(base, SRC, l);
    await poserEtat(base, SRC, { numero: 1, empreinte: empreinte(l), modele: 1 });
    const avant = await lirePublication(base, SRC);
    const ajout = v3({ colonne: ['oeuvres', 'note'], sql: 'ALTER TABLE oeuvres ADD COLUMN note VARCHAR(10) NULL' });
    expect(await migrer(base, ajout, SRC)).toEqual({ statut: 'ok', version: 3 });
    await sql(base, 'DELETE FROM modele_migrations WHERE version = 3');
    expect(await migrer(base, ajout, SRC)).toEqual({ statut: 'ok', version: 3 });
    const [col] = await sql(base, "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'oeuvres' AND COLUMN_NAME = 'note'");
    expect(col.n).toBe(1);
    await viderSource(base, SRC);
    await insererLignes(base, SRC, l);
    const apres = await lirePublication(base, SRC);
    // Sans ORDER BY, l'ordre des lignes n'est pas une promesse : les textes se comparent triés.
    const triee = (x: typeof avant) => (x.statut === 'lue' ? { ...x, textes: Object.fromEntries(Object.entries(x.textes).map(([k, v]) => [k, [...v].sort()])) } : x);
    expect(triee(apres)).toEqual(triee(avant));
    expect(apres.statut === 'lue' && empreinteDeTextes(apres.textes)).toBe(empreinte(l));
  });

  it('MOD-6 (PR04-D39) : une table mal réglée d’avance est nommée ; une autre base mal réglée ne gêne pas ; la migration 1 passe', async () => {
    const [mal, bonne] = await Promise.all([neuve(), neuve()]);
    await sql(mal.base, `CREATE TABLE oeuvres (
  source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  titre VARCHAR(500) NOT NULL, createur VARCHAR(500) NULL, types VARCHAR(200) NOT NULL, annee SMALLINT NULL, donnees LONGTEXT NOT NULL,
  PRIMARY KEY (source_id, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
    const e = await migrer(mal.base, MIGRATIONS, SRC).catch((x: unknown) => x as ErreurMigration);
    expect(e).toMatchObject({ etape: 'schéma', motif: 'table oeuvres en InnoDB, utf8mb4_general_ci' });
    expect(await migrer(bonne.base, MIGRATIONS, SRC)).toEqual({ statut: 'ok', version: 2 });
  });

  it('MOD-8 (PR04-D7, D40) : la ligne d’état posée une fois, jamais changée ensuite ; une erreur n’y est pas tue', async () => {
    const { base } = await neuve();
    await migrer(base, MIGRATIONS, SRC);
    const etat = async () => (await sql(base, 'SELECT numero, empreinte, modele FROM publication_etat WHERE source_id = ?', [SRC]));
    expect(await etat()).toEqual([{ numero: 0, empreinte: EMPREINTE_VIDE, modele: 2 }]);
    expect(EMPREINTE_VIDE).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    await poserEtat(base, SRC, { numero: 5, empreinte: 'a'.repeat(64), modele: 1 });
    await migrer(base, MIGRATIONS, SRC);
    expect(await etat()).toEqual([{ numero: 5, empreinte: 'a'.repeat(64), modele: 1 }]);
    // 1406 (trop long), au lieu d'un avertissement : vu sur la base de test le 16/11.
    await expect(sql(base, SQL_LIGNE_ETAT, ['s'.repeat(65), EMPREINTE_VIDE, 1, '2026-11-16 00:00:00.000'])).rejects.toMatchObject({ motif: 'trop-long', numero: 1406 });
  });

  it('MOD-9 (PR04-D8) : un journal qui porte une version inconnue : base en avance, lecture possible', async () => {
    const { base } = await neuve();
    await migrer(base, MIGRATIONS, SRC);
    await sql(base, "INSERT INTO modele_migrations (version, appliquee_le) VALUES (9, '2026-11-16 00:00:00.000')");
    expect(await migrer(base, MIGRATIONS, SRC)).toEqual({ statut: 'base-en-avance', version: 9 });
    expect((await lirePublication(base, SRC)).statut).toBe('lue');
  });
});
