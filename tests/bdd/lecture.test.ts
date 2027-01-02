/**
 * La lecture cohérente (plan PR-04, § 5.4 et § 7.1) : `analyserLecture` et
 * l'ordre des requêtes sur un pool simulé ; LEC-1 et LEC-2 sur la base de
 * test, dont l'isolation globale est `READ-COMMITTED` exprès (PR04-D28).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { empreinte, empreinteDeTextes, TABLES } from '../../src/lib/catalog/empreinte.ts';
import type { Table } from '../../src/lib/catalog/empreinte.ts';
import { avecConnexion, depuisHorodatage, ErreurBase, horodatage } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { analyserLecture, lirePublication } from '../../src/server/bdd/lecture.ts';
import { insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { HOSTILES } from '../catalog/hostiles.ts';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { erreurMysql, fausseBase, requetes } from './fauxPool.ts';

const E = 'a'.repeat(64);
/** `publication_etat.mis_a_jour`, tel que le lit la connexion (`dateStrings: true`). */
const MAJ = '2026-11-17 02:10:00.123';
const vides = (): Record<Table, unknown[]> => Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Record<Table, unknown[]>;

describe('analyserLecture (REGLE-C) : la ligne d’état et les donnees, sans rien comparer', () => {
  it('une lecture saine rend le numéro, l’empreinte enregistrée, le modèle et les textes', () => {
    const d = { ...vides(), oeuvres: ['{"id":"a"}'] };
    expect(analyserLecture([{ numero: 0, empreinte: E, modele: 1, mis_a_jour: MAJ }], d)).toEqual({
      statut: 'lue', numero: 0, empreinteEnregistree: E, modele: 1, publieLe: '2026-11-17T02:10:00.123Z', textes: { ...vides(), oeuvres: ['{"id":"a"}'] },
    });
  });

  it('LEC-2 : ligne d’état absente, numéro, empreinte ou modèle illisibles, donnees non texte : invalide, motif nommé', () => {
    const etat = (plus: object) => [{ numero: 1, empreinte: E, modele: 1, mis_a_jour: MAJ, ...plus }];
    expect(analyserLecture([], vides())).toEqual({ statut: 'invalide', motif: 'sans-ligne-d-etat' });
    for (const numero of [...HOSTILES.filter((h) => h !== 3), -1, 2 ** 53, '9007199254740993', 1.5]) {
      expect(analyserLecture(etat({ numero }), vides())).toEqual({ statut: 'invalide', motif: 'numero-illisible' });
    }
    for (const e of [...HOSTILES, 'a'.repeat(63), 'A'.repeat(64), `${'a'.repeat(63)} `]) {
      expect(analyserLecture(etat({ empreinte: e }), vides())).toEqual({ statut: 'invalide', motif: 'empreinte-illisible' });
    }
    for (const modele of [...HOSTILES.filter((h) => h !== 3), 0, 65_536, 1.5]) {
      expect(analyserLecture(etat({ modele }), vides())).toEqual({ statut: 'invalide', motif: 'modele-illisible' });
    }
    for (const h of [...HOSTILES.filter((x) => typeof x !== 'string'), Buffer.from('{}')]) {
      expect(analyserLecture(etat({}), { ...vides(), liens: ['{}', h] })).toEqual({ statut: 'invalide', motif: 'donnees-non-texte', table: 'liens' });
    }
  });
});

describe('INST-3 (plan PR-06 § 9.1, PR06-D3, D46) : la date de la publication, convertie en UTC', () => {
  const etat = (mis_a_jour: unknown) => [{ numero: 1, empreinte: E, modele: 1, mis_a_jour }];
  it('le texte de la base devient l’ISO de l’horodatage, à la milliseconde', () => {
    expect(depuisHorodatage('2026-11-17 02:10:00.123')).toBe('2026-11-17T02:10:00.123Z');
    expect(depuisHorodatage('1999-12-31 23:59:59.999')).toBe('1999-12-31T23:59:59.999Z');
    // L'inverse de l'écriture : une date écrite par `horodatage` se relit à l'identique.
    expect(depuisHorodatage(horodatage(new Date('2026-03-29T01:30:00.007Z')))).toBe('2026-03-29T01:30:00.007Z');
  });

  it('une date hors de la forme ou qui n’existe pas : la lecture rend le motif date-illisible, sans lever (F5)', () => {
    for (const h of [
      '', '2026-11-17T02:10:00.123Z', '2026-11-17 02:10:00', '2026-11-17 02:10:00.12', ' 2026-11-17 02:10:00.123',
      '2026-11-17 24:00:00.000', '2026-02-30 10:00:00.000', '2026-13-01 00:00:00.000', new Date(0), null, undefined, 0, ...HOSTILES,
    ]) {
      expect(depuisHorodatage(h)).toBeNull();
      expect(analyserLecture(etat(h), vides())).toEqual({ statut: 'invalide', motif: 'date-illisible' });
    }
  });
});

describe('lirePublication, sur un pool simulé', () => {
  it('LECTURE-COHERENTE : une seule transaction cohérente en lecture seule, l’état d’abord, puis les six tables', async () => {
    let entre = 0;
    let debut = 0;
    const { base, pool } = fausseBase((sql) => {
      if (sql.startsWith('SELECT numero')) return [{ numero: 4, empreinte: E, modele: 1, mis_a_jour: MAJ }];
      if (sql.startsWith('SELECT donnees FROM oeuvres')) return [{ donnees: '{"id":"a"}' }];
      return [];
    });
    const lue = await lirePublication(base, SRC, {
      apresDebut: () => { debut = pool.appels.length; },
      entreLesLectures: () => { entre = pool.appels.length; },
    });
    expect(lue).toEqual({ statut: 'lue', numero: 4, empreinteEnregistree: E, modele: 1, publieLe: '2026-11-17T02:10:00.123Z', textes: { ...vides(), oeuvres: ['{"id":"a"}'] } });
    expect(requetes(pool)).toEqual([
      'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY',
      'SELECT numero, empreinte, modele, mis_a_jour FROM publication_etat WHERE source_id = ?',
      'SELECT donnees FROM sources WHERE id = ?', 'SELECT donnees FROM episodes WHERE source_id = ?',
      'SELECT donnees FROM oeuvres WHERE source_id = ?', 'SELECT donnees FROM liens WHERE source_id = ?',
      'SELECT donnees FROM citations WHERE source_id = ?', 'SELECT donnees FROM redirections WHERE source_id = ?', 'COMMIT',
    ]);
    expect(pool.appels[entre - 1].sql).toMatch(/^SELECT numero/);
    // M1 (revue 1) : le second crochet passe juste après START TRANSACTION, avant toute lecture.
    expect(pool.appels[debut - 1].sql).toBe('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    expect(entre - debut).toBe(1);
    expect(pool.appels.filter((a) => a.sql.includes('?')).every((a) => a.valeurs[0] === SRC)).toBe(true);
    expect(pool.appels.every((a) => a.timeout <= 30_000)).toBe(true);
    expect([pool.rendues, pool.detruites]).toEqual([1, 0]);
  });

  it('PR04-D33 : une erreur en cours de lecture détruit la connexion, ce qui annule la transaction', async () => {
    const { base, pool } = fausseBase((sql) => (sql.startsWith('SELECT donnees FROM liens') ? erreurMysql(undefined, 'PROTOCOL_CONNECTION_LOST') : []));
    await expect(lirePublication(base, SRC, { delai: 5_000 })).rejects.toMatchObject({ motif: 'injoignable' });
    expect([pool.rendues, pool.detruites]).toEqual([0, 1]);
    expect(pool.appels.every((a) => a.timeout <= 5_000)).toBe(true);
    expect(requetes(pool)).not.toContain('COMMIT');
  });

  it('une source hors de son format est refusée avant toute requête', async () => {
    const { base, pool } = fausseBase();
    for (const s of ['Un', 's'.repeat(65), 3]) await expect(lirePublication(base, s as string)).rejects.toBeInstanceOf(ErreurBase);
    expect(pool.appels).toEqual([]);
  });
});

describe.runIf(BASE)('La lecture, sur la base de test (LEC-1, LEC-2)', () => {
  let bt: BaseDeTest;
  let base: Base;
  const ancien = lignes();
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  const publier = async (l: ReturnType<typeof lignes>, numero: number): Promise<void> => {
    await viderSource(base, SRC);
    await insererLignes(base, SRC, l);
    await poserEtat(base, SRC, { numero, empreinte: empreinte(l), modele: 1 });
  };

  it('INST-4 (plan PR-06 § 9.1) : publieLe égale le mis_a_jour posé par poserEtat, en UTC', async () => {
    await viderSource(base, SRC);
    await insererLignes(base, SRC, ancien);
    await poserEtat(base, SRC, { numero: 1, empreinte: empreinte(ancien), modele: 1 }, new Date('2026-11-17T02:10:00.123Z'));
    const lue = await lirePublication(base, SRC);
    expect(lue.statut === 'lue' && lue.publieLe).toBe('2026-11-17T02:10:00.123Z');
  });

  it('LEC-1 : une publication validée par une autre connexion entre l’état et les lignes ne se voit pas', async () => {
    await publier(ancien, 1);
    const autre = bt.ouvrir();
    try {
      const lue = await lirePublication(base, SRC, {
        entreLesLectures: async () => {
          await avecConnexion(autre, async (s) => {
            await s.requete('START TRANSACTION');
            await s.requete("UPDATE oeuvres SET donnees = ? WHERE source_id = ? AND id = 'a'", ['{"id":"a","title":"Changée","types":["film"]}', SRC]);
            await s.requete('UPDATE publication_etat SET numero = 2 WHERE source_id = ?', [SRC]);
            await s.requete('COMMIT');
          });
        },
      });
      expect(lue.statut).toBe('lue');
      if (lue.statut !== 'lue') return;
      expect(lue.numero).toBe(1);
      expect(empreinteDeTextes(lue.textes)).toBe(empreinte(ancien));
      expect(lue.empreinteEnregistree).toBe(empreinte(ancien));
      // La lecture suivante voit le changement : il a bien eu lieu.
      const apres = await lirePublication(base, SRC);
      expect(apres.statut === 'lue' && apres.numero).toBe(2);
    } finally {
      await autre.fermer();
    }
  });

  it('LEC-1 bis (M1, revue 1) : une publication validée juste après START TRANSACTION, avant toute lecture, ne se voit pas', async () => {
    // En REPEATABLE READ sans WITH CONSISTENT SNAPSHOT, l'instantané ne se prendrait qu'à la première
    // lecture, après ce crochet : la publication serait vue. Seul ce cas voit cette mutation.
    await publier(ancien, 1);
    const autre = bt.ouvrir();
    try {
      const lue = await lirePublication(base, SRC, {
        apresDebut: async () => {
          await avecConnexion(autre, async (s) => {
            await s.requete('START TRANSACTION');
            await s.requete("UPDATE oeuvres SET donnees = ? WHERE source_id = ? AND id = 'a'", ['{"id":"a","title":"Changée","types":["film"]}', SRC]);
            await s.requete('UPDATE publication_etat SET numero = 2 WHERE source_id = ?', [SRC]);
            await s.requete('COMMIT');
          });
        },
      });
      expect(lue.statut === 'lue' && [lue.numero, empreinteDeTextes(lue.textes)]).toEqual([1, empreinte(ancien)]);
    } finally {
      await autre.fermer();
    }
  });

  it('LEC-2 : un donnees en BLOB, un numéro hors des entiers sûrs, une empreinte de 63 caractères, une ligne d’état absente', async () => {
    await publier(ancien, 1);
    const sql = (texte: string, valeurs: unknown[] = []) => avecConnexion(base, (s) => s.requete(texte, valeurs));
    await sql('UPDATE publication_etat SET numero = 9007199254740993 WHERE source_id = ?', [SRC]);
    expect(await lirePublication(base, SRC)).toEqual({ statut: 'invalide', motif: 'numero-illisible' });
    await sql('UPDATE publication_etat SET numero = 1, empreinte = ? WHERE source_id = ?', ['a'.repeat(63), SRC]);
    expect(await lirePublication(base, SRC)).toEqual({ statut: 'invalide', motif: 'empreinte-illisible' });
    await sql('UPDATE publication_etat SET empreinte = ? WHERE source_id = ?', [empreinte(ancien), SRC]);
    await sql('ALTER TABLE oeuvres MODIFY donnees LONGBLOB NOT NULL');
    expect(await lirePublication(base, SRC)).toEqual({ statut: 'invalide', motif: 'donnees-non-texte', table: 'oeuvres' });
    await sql('ALTER TABLE oeuvres MODIFY donnees LONGTEXT NOT NULL');
    await sql('DELETE FROM publication_etat WHERE source_id = ?', [SRC]);
    expect(await lirePublication(base, SRC)).toEqual({ statut: 'invalide', motif: 'sans-ligne-d-etat' });
  });
});
