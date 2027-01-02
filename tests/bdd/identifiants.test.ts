/**
 * Identifiants et SQL (`05` § 4) : les formats fermés des clés, vérifiés par
 * le code puis par la base (`02` § 9, L-05). Plan PR-04, § 7.1, SQL-3 à SQL-6
 * et SQL-17.
 *
 * Les cas « par la base » ne tournent qu'avec la base de test (`tests/bdd/
 * base.ts`) ; sans elle, ils sont sautés, et `avant-fusion` l'exige.
 *
 * Les numéros d'erreur attendus ont été vus sur la base de test le 16/11
 * (`mariadb:10.11.19`, R11 vérifiée) : 4025 pour une `CHECK`, 1366 pour un
 * « é » dans une colonne `ascii` (avant la `CHECK`), 1406 pour une clé trop
 * longue (avant la `CHECK`, le mode strict posé par la session). Le numéro
 * distingue les mutations du plan : `CHARACTER SET utf8mb4` sur une clé fait
 * passer « é-x » de 1366 à 4025, `CLE(301)` ou `CLE(65)` font passer de 1406
 * à 4025.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FORMATS } from '../../src/lib/catalog/formes.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { insererLignes } from '../../src/server/bdd/lignes.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { lignes, oeuvreL, SRC } from '../catalog/lignesFixture.ts';

describe('SQL-17 : FORMATS.source borné à 64 caractères (PR04-D23)', () => {
  it('SQL-17 : 64 caractères acceptés, 65 refusés, le format inchangé sinon', () => {
    expect(FORMATS.source.test('a'.repeat(64))).toBe(true);
    expect(FORMATS.source.test('a'.repeat(65))).toBe(false);
    expect(FORMATS.source.test(`${'a'.repeat(31)}-${'b'.repeat(32)}`)).toBe(true);
    expect(FORMATS.source.test(`${'a'.repeat(32)}-${'b'.repeat(32)}`)).toBe(false);
    for (const faux of ['', '-a', 'a-', 'a--b', 'A', 'é']) expect(FORMATS.source.test(faux)).toBe(false);
  });
});

describe.runIf(BASE)('Identifiants et SQL, par la base (SQL-3 à SQL-6, SQL-17)', () => {
  let bt: BaseDeTest;
  let base: Base;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
    await insererLignes(base, SRC, lignes({ episodes: [], liens: [], citations: [], redirections: [] }));
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });

  /** Une œuvre posée par un INSERT paramétré, sans le contrôle du code. */
  const insererBrut = (id: string): Promise<unknown> => avecConnexion(base, (s) => s.requete(
    'INSERT INTO oeuvres (source_id, id, titre, createur, types, annee, donnees) VALUES (?, ?, ?, NULL, ?, NULL, ?)',
    [SRC, id, 'Titre', 'film', '{}'],
  ));
  const episodeBrut = (guid: string): Promise<unknown> => avecConnexion(base, (s) => s.requete(
    'INSERT INTO episodes (source_id, guid, titre, publie_le, saison, donnees) VALUES (?, ?, ?, NULL, NULL, ?)',
    [SRC, guid, 'Titre', '{}'],
  ));
  const compte = async (table: string, colonne: string, valeur: string): Promise<number> =>
    (await avecConnexion(base, (s) => s.requete(`SELECT COUNT(*) AS n FROM ${table} WHERE ${colonne} = ?`, [valeur])))[0].n as number;
  /** Le nombre de lignes d'une table : un texte hors ASCII ne se compare pas à une clé `ascii_bin` (1267). */
  const total = async (table: string): Promise<number> =>
    (await avecConnexion(base, (s) => s.requete(`SELECT COUNT(*) AS n FROM ${table}`)))[0].n as number;

  it('SQL-3 : deux GUID qui ne diffèrent que par la casse donnent deux lignes, relues intactes', async () => {
    await episodeBrut('Guid-Casse');
    await episodeBrut('guid-casse');
    const relus = await avecConnexion(base, (s) => s.requete("SELECT guid FROM episodes WHERE guid IN (?, ?) ORDER BY guid", ['Guid-Casse', 'guid-casse']));
    expect(relus.map((l) => l.guid)).toEqual(['Guid-Casse', 'guid-casse']);
  });

  it('SQL-4 : une œuvre « Abc », « é-x », un GUID avec espace : refusés par le code, sans requête', async () => {
    for (const id of ['Abc', 'é-x']) {
      await expect(insererLignes(base, SRC, { oeuvres: [oeuvreL(id)] })).rejects.toThrow(/oeuvres/);
    }
    await expect(insererLignes(base, SRC, { episodes: [{ guid: 'a b', sourceId: SRC, title: 'T' }] })).rejects.toThrow(/episodes/);
  });

  it('SQL-4 : puis refusés par la base, la ligne absente après', async () => {
    const avant = await total('oeuvres');
    await expect(insererBrut('Abc')).rejects.toMatchObject({ motif: 'check', numero: 4025 });
    await expect(insererBrut('é-x')).rejects.toMatchObject({ motif: 'valeur-incorrecte', numero: 1366 });
    expect(await total('oeuvres')).toBe(avant);
    await expect(episodeBrut('a b')).rejects.toMatchObject({ motif: 'check', numero: 4025 });
    expect(await compte('episodes', 'guid', 'a b')).toBe(0);
  });

  it('SQL-5 : un GUID de 300 caractères accepté ; de 301 refusé par le code, puis par la base, jamais tronqué', async () => {
    await episodeBrut('g'.repeat(300));
    expect(await compte('episodes', 'guid', 'g'.repeat(300))).toBe(1);
    await expect(insererLignes(base, SRC, { episodes: [{ guid: 'h'.repeat(301), sourceId: SRC, title: 'T' }] })).rejects.toThrow(/episodes/);
    await expect(episodeBrut('h'.repeat(301))).rejects.toMatchObject({ motif: 'trop-long', numero: 1406 });
    expect(await compte('episodes', 'guid', 'h'.repeat(300))).toBe(0);
  });

  it('SQL-6 : une œuvre de 64 caractères acceptée ; de 65 refusée par le code, puis par la base', async () => {
    await insererLignes(base, SRC, { oeuvres: [oeuvreL('o'.repeat(64))] });
    expect(await compte('oeuvres', 'id', 'o'.repeat(64))).toBe(1);
    await expect(insererLignes(base, SRC, { oeuvres: [oeuvreL('p'.repeat(65))] })).rejects.toThrow(/oeuvres/);
    await expect(insererBrut('p'.repeat(65))).rejects.toMatchObject({ motif: 'trop-long', numero: 1406 });
    expect(await compte('oeuvres', 'id', 'p'.repeat(64))).toBe(0);
  });

  it('SQL-17 : la base refuse une source de 65 caractères', async () => {
    const longue = 's'.repeat(65);
    await expect(avecConnexion(base, (s) => s.requete(
      'INSERT INTO sources (id, titre, donnees) VALUES (?, ?, ?)', [longue, 'T', '{}'],
    ))).rejects.toMatchObject({ motif: 'trop-long', numero: 1406 });
    expect(await compte('sources', 'id', longue)).toBe(0);
  });
});
