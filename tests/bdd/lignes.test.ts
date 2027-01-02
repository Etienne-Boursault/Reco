/**
 * Les lignes dans la base (plan PR-04, § 5.3 et § 7.1) : les colonnes de
 * lecture (SQL-15, SQL-16, LECTURE-TRONQUEE), l'insertion sur un pool simulé
 * (aucune requête pour une ligne refusée), puis, sur la base de test, SQL-7,
 * SQL-8 et SQL-10.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleLien, empreinte, empreinteDeTextes, TABLES } from '../../src/lib/catalog/empreinte.ts';
import type { Table } from '../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lirePublication } from '../../src/server/bdd/lecture.ts';
import { colonnesDeLecture, COLONNES, ErreurLigne, insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { MIGRATION_1 } from '../../src/server/publication/migrations/m0001-tables.ts';
import { instantaneExemple } from '../aides/instantaneExemple.ts';
import { HOSTILES } from '../catalog/hostiles.ts';
import { problemesDeLigne } from '../../src/lib/catalog/schemaPublication.ts';
import { citationL, episodeL, lienL, lignes, oeuvreL, sourceL, SRC } from '../catalog/lignesFixture.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { fausseBase, requetes } from './fauxPool.ts';

const diffuseur = (oeuvreId: string, rang: number, url: string, plus = {}) => ({
  id: cleLien({ oeuvreId, liste: 'diffuseur', url }), oeuvreId, liste: 'diffuseur', rang, url, name: 'Le Diffuseur', ...plus,
});

describe('SQL-15 : les colonnes de lecture, table du § 5.3 écrite en dur', () => {
  it('SQL-15 : sources et épisodes', () => {
    expect(colonnesDeLecture('sources', sourceL(), SRC)).toEqual([SRC, 'Un', expect.stringMatching(/^\{"id":"un"/)]);
    expect(colonnesDeLecture('episodes', episodeL('e1', { date: '2021-02-14T10:20:30.456Z', season: 6 }), SRC).slice(0, 5))
      .toEqual([SRC, 'e1', 'Épisode e1', '2021-02-14 10:20:30', 6]);
    const sansDate: Record<string, unknown> = episodeL('e1', { season: 40_000 });
    delete sansDate.date;
    expect(colonnesDeLecture('episodes', sansDate, SRC).slice(3, 5)).toEqual([null, null]);
    expect(colonnesDeLecture('episodes', episodeL('e1', { season: -32_768 }), SRC)[4]).toBe(-32_768);
    expect(colonnesDeLecture('episodes', episodeL('e1', { season: '6' }), SRC)[4]).toBeNull();
  });

  it('SQL-15 : œuvres : source de la publication, types joints et tronqués à 200, année et créateur absents en NULL', () => {
    expect(colonnesDeLecture('oeuvres', oeuvreL('a', { types: ['film', 'serie'], year: 1999, creator: 'Qui' }), SRC).slice(0, 6))
      .toEqual([SRC, 'a', 'Œuvre a', 'Qui', 'film, serie', 1999]);
    expect(colonnesDeLecture('oeuvres', oeuvreL('a'), SRC).slice(3, 6)).toEqual([null, 'film', null]);
    const types = colonnesDeLecture('oeuvres', oeuvreL('a', { types: Array(60).fill('application') }), SRC)[4] as string;
    expect([...types]).toHaveLength(200);
    expect(colonnesDeLecture('oeuvres', oeuvreL('a', { types: 'film', title: 3 }), SRC).slice(2, 5)).toEqual(['', null, '']);
  });

  it('SQL-15 : liens : plateforme tirée de l’adresse, libellé d’un diffuseur par name, d’un lien par label', () => {
    expect(colonnesDeLecture('liens', lienL('a', 2, 'https://www.deezer.com/album/111'), SRC).slice(0, 8))
      .toEqual([SRC, cleLien({ oeuvreId: 'a', liste: 'lien', url: 'https://www.deezer.com/album/111' }), 'a', 'lien', 2, 'deezer.com', 'L2', 'https://www.deezer.com/album/111']);
    const d = diffuseur('a', 0, 'https://exemple.fr/x', { label: 'pas lu' });
    expect(colonnesDeLecture('liens', d, SRC).slice(5, 7)).toEqual(['exemple.fr', 'Le Diffuseur']);
    const illisible = { ...lienL('a', 0, 'pas une adresse'), id: cleLien({ oeuvreId: 'a', liste: 'lien', url: 'pas une adresse' }) };
    expect(colonnesDeLecture('liens', illisible, SRC)[5]).toBe('');
    const avecRegion = { ...lienL('a', 0, 'https://exemple.fr/r'), region: 'BE' };
    avecRegion.id = cleLien({ oeuvreId: 'a', liste: 'lien', url: 'https://exemple.fr/r', region: 'BE' });
    expect(colonnesDeLecture('liens', avecRegion, SRC)[1]).toBe(avecRegion.id);
  });

  it('SQL-15 : citations : nature, leur_oeuvre vrai seulement pour true, minutage et recommandeur absents en NULL', () => {
    expect(colonnesDeLecture('citations', citationL('c1', 'a', 'e1', { guestWork: true, timestamp: '00:01:02', recommendedBy: 'X' }), SRC).slice(0, 8))
      .toEqual([SRC, 'c1', 'a', 'e1', '00:01:02', 'reco', true, 'X']);
    expect(colonnesDeLecture('citations', citationL('c1', 'a', 'e1', { guestWork: 'true' }), SRC).slice(4, 8)).toEqual([null, 'reco', false, null]);
    expect(colonnesDeLecture('redirections', { de: 'vieille', vers: 'a' }, SRC)).toEqual([SRC, 'vieille', 'a', '{"de":"vieille","vers":"a"}']);
  });

  it('LECTURE-TRONQUEE : un titre de 600 points de code, un émoji à la frontière de 500, tronqué sans le couper ; donnees intacte', () => {
    const titre = `${'t'.repeat(499)}🎬${'u'.repeat(100)}`;
    const [, , tronque, , , , donnees] = colonnesDeLecture('oeuvres', oeuvreL('a', { title: titre }), SRC);
    expect(tronque).toBe(`${'t'.repeat(499)}🎬`);
    expect(JSON.parse(donnees as string).title).toBe(titre);
  });

  it('CLE-ASCII : une clé hors format, ou qui ne correspond pas à sa ligne, est refusée et nommée', () => {
    const refus = (table: Table, ligne: unknown, source = SRC): string => {
      try {
        colonnesDeLecture(table, ligne, source);
      } catch (e) {
        expect(e).toBeInstanceOf(ErreurLigne);
        return (e as Error).message;
      }
      return 'accepté';
    };
    expect(refus('sources', sourceL({ id: 'autre' }))).toBe('sources : id ne correspond pas à sa ligne');
    expect(refus('episodes', episodeL('a b'))).toBe('episodes : guid hors de son format');
    expect(refus('episodes', episodeL('e1', { sourceId: 'autre' }))).toBe('episodes : source_id ne correspond pas à sa ligne');
    expect(refus('oeuvres', oeuvreL('Abc'))).toBe('oeuvres : id hors de son format');
    expect(refus('oeuvres', oeuvreL('é-x'))).toBe('oeuvres : id hors de son format');
    expect(refus('liens', { ...lienL('a', 0, 'https://exemple.fr/1'), url: 'https://exemple.fr/2' })).toBe('liens : id ne correspond pas à sa ligne');
    expect(refus('liens', { ...lienL('a', 0, 'https://exemple.fr/1'), region: 3 })).toBe('liens : id ne correspond pas à sa ligne');
    expect(refus('liens', { ...lienL('a', 0, 'https://exemple.fr/1'), url: 3 })).toBe('liens : id ne correspond pas à sa ligne');
    expect(refus('liens', { ...lienL('a', 0, 'https://exemple.fr/1'), liste: 'autre' })).toBe('liens : id ne correspond pas à sa ligne');
    expect(refus('citations', citationL('c1', 'a', 'e 1'))).toBe('citations : episode_guid hors de son format');
    expect(refus('redirections', { de: 'vieille', vers: 'A' })).toBe('redirections : vers_id hors de son format');
    expect(refus('oeuvres', oeuvreL('a'), 's'.repeat(65))).toBe('oeuvres : source hors de son format');
    expect(refus('oeuvres', oeuvreL('a', { title: '\uD800' }))).toBe('oeuvres : donnees ne se met pas en JSON canonique');
    for (const h of HOSTILES.filter((x) => x === null || typeof x !== 'object' || Array.isArray(x))) {
      expect(refus('oeuvres', h)).toBe("oeuvres : donnees n'est pas un objet");
    }
  });

  it('SQL-16 (PR04-D38 révisée, revue 1) : la colonne rang est bornée à [0, 32 767], sans jamais refuser la ligne', () => {
    const rang = (r: unknown): unknown => colonnesDeLecture('liens', { ...lienL('a', 0, 'https://exemple.fr/1'), rang: r }, SRC)[4];
    expect([rang(0), rang(32_767), rang(32_768), rang(1_000_000), rang(-1), rang('2'), rang(null)]).toEqual([0, 32_767, 32_767, 32_767, 0, 0, 0]);
  });

  it('une erreur qui n’est pas une ErreurLigne passe telle quelle ; une clé de lien qui ne se met pas en JSON canonique est une ErreurLigne', async () => {
    const lienFaux = { ...lienL('a', 0, 'https://exemple.fr/1'), url: 'https://exemple.fr/\uD800' };
    expect(() => colonnesDeLecture('liens', lienFaux, SRC)).toThrow('liens : id ne se met pas en JSON canonique');
    // Un titre dont la lecture lève, mais seulement après celles de problemesDeLigne.
    let lectures = 0;
    const compteur = { ...oeuvreL('a') } as Record<string, unknown>;
    Object.defineProperty(compteur, 'title', { enumerable: true, get: () => { lectures += 1; return 'T'; } });
    expect(problemesDeLigne('oeuvres', compteur)).toEqual([]);
    const seuil = lectures;
    let vues = 0;
    const piege = { ...oeuvreL('a') } as Record<string, unknown>;
    const inattendue = new TypeError('inattendue');
    Object.defineProperty(piege, 'title', { enumerable: true, get: () => { vues += 1; if (vues > seuil) throw inattendue; return 'T'; } });
    const { base, pool } = fausseBase();
    await expect(insererLignes(base, SRC, { oeuvres: [piege] })).rejects.toBe(inattendue);
    expect(pool.appels).toEqual([]);
  });

  it('F2 : les colonnes de lignes.ts sont celles de la migration 1, dans le même ordre', () => {
    for (const table of TABLES) {
      const sql = MIGRATION_1.etapes.find((e) => e.startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`)) as string;
      const duSql = sql.split('\n').slice(1).map((l) => /^\s+([a-z_]+)\s+[A-Z]/.exec(l)?.[1]).filter((c) => c !== undefined && c !== 'CHECK');
      expect(COLONNES[table].map((c) => c.nom)).toEqual(duSql);
    }
  });
});

describe('insererLignes, viderSource, poserEtat, sur un pool simulé', () => {
  it('SQL-4 : une ligne refusée par le code n’émet aucune requête', async () => {
    const cas: [Partial<Record<Table, unknown[]>>, RegExp][] = [
      [{ oeuvres: [oeuvreL('a'), oeuvreL('Abc')] }, /oeuvres : ligne 1, id hors de son format/],
      [{ oeuvres: [oeuvreL('é-x')] }, /oeuvres : ligne 0, id hors de son format/],
      [{ episodes: [episodeL('a b')] }, /episodes : ligne 0, guid hors de son format/],
      [{ oeuvres: [{ ...oeuvreL('a'), champ: 1 }] }, /oeuvres : ligne 0, champ hors du schéma \(champ hors de la liste fermée\)/],
      [{ oeuvres: [null] }, /oeuvres : ligne 0, la ligne hors du schéma/],
      [{ inconnue: [] } as never, /inconnue : table inconnue/],
      [{ oeuvres: 'pas une liste' } as never, /oeuvres : lignes ne sont pas une liste/],
    ];
    for (const [l, message] of cas) {
      const { base, pool } = fausseBase();
      await expect(insererLignes(base, SRC, l)).rejects.toThrow(message);
      expect(pool.appels).toEqual([]);
    }
    const { base, pool } = fausseBase();
    await expect(insererLignes(base, 'Un', {})).rejects.toThrow('sources : source hors de son format');
    expect(pool.appels).toEqual([]);
  });

  it('SQL-16 (revue 1) : un lien de rang 32 768 est posé, sa colonne à 32 767 et son donnees intact', async () => {
    const { base, pool } = fausseBase();
    await insererLignes(base, SRC, { oeuvres: [oeuvreL('a')], liens: [lienL('a', 32_768, 'https://exemple.fr/1')] });
    const pose = pool.appels.find((a) => a.sql.startsWith('INSERT INTO liens'));
    expect(pose?.valeurs[4]).toBe(32_767);
    expect(JSON.parse(pose?.valeurs[8] as string).rang).toBe(32_768);
  });

  it('SQL-PARAM : parents puis enfants, par paquets de 200, chaque valeur passée à part, dans une transaction', async () => {
    const { base, pool } = fausseBase();
    const oeuvres = Array.from({ length: 201 }, (_, i) => oeuvreL(`o${i}`));
    const compte = await insererLignes(base, SRC, lignes({ oeuvres, citations: [], liens: [], redirections: [] }));
    expect(compte).toEqual({ sources: 1, episodes: 4, oeuvres: 201, liens: 0, citations: 0, redirections: 0 });
    const faites = requetes(pool);
    expect(faites.map((s) => s.split(' ').slice(0, 3).join(' '))).toEqual([
      'START TRANSACTION', 'INSERT INTO sources', 'INSERT INTO episodes', 'INSERT INTO oeuvres', 'INSERT INTO oeuvres', 'COMMIT',
    ]);
    expect(faites[1]).toBe('INSERT INTO sources (id, titre, donnees) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE titre = VALUES(titre), donnees = VALUES(donnees)');
    const insertions = pool.appels.filter((a) => a.sql.startsWith('INSERT INTO oeuvres'));
    expect(insertions.map((a) => a.valeurs.length)).toEqual([200 * 7, 7]);
    expect(insertions[1].valeurs.slice(0, 3)).toEqual([SRC, 'o200', 'Œuvre o200']);
    expect(insertions[0].sql).toMatch(/ON DUPLICATE KEY UPDATE titre = VALUES\(titre\), createur = VALUES\(createur\), types = VALUES\(types\), annee = VALUES\(annee\), donnees = VALUES\(donnees\)$/);
    expect(pool.appels.every((a) => !a.sql.includes('Œuvre'))).toBe(true);
  });

  it('viderSource : les enfants d’abord, la source passée à part ; une source fausse n’émet rien', async () => {
    // Un DELETE rend l’en-tête de résultat de mysql2, dont viderLignes lit affectedRows (PR07-D60).
    const { base, pool } = fausseBase((sql) => (sql.startsWith('DELETE') ? { affectedRows: 0 } : []));
    await viderSource(base, SRC);
    expect(requetes(pool)).toEqual([
      'START TRANSACTION', 'DELETE FROM redirections WHERE source_id = ?', 'DELETE FROM citations WHERE source_id = ?',
      'DELETE FROM liens WHERE source_id = ?', 'DELETE FROM oeuvres WHERE source_id = ?', 'DELETE FROM episodes WHERE source_id = ?',
      'DELETE FROM sources WHERE id = ?', 'COMMIT',
    ]);
    expect(pool.appels.filter((a) => a.sql.startsWith('DELETE')).every((a) => a.valeurs[0] === SRC)).toBe(true);
    const autre = fausseBase();
    await expect(viderSource(autre.base, 'a b')).rejects.toThrow(ErreurLigne);
    expect(autre.pool.appels).toEqual([]);
  });

  it('poserEtat : créée ou remplacée, l’heure du code ; chaque champ contrôlé', async () => {
    const { base, pool } = fausseBase();
    await poserEtat(base, SRC, { numero: 3, empreinte: 'a'.repeat(64), modele: 1 }, new Date(Date.UTC(2026, 10, 16)));
    expect(pool.appels.at(-1)?.valeurs).toEqual([SRC, 3, 'a'.repeat(64), 1, '2026-11-16 00:00:00.000']);
    expect(pool.appels.at(-1)?.sql).toMatch(/ON DUPLICATE KEY UPDATE numero = VALUES\(numero\)/);
    const faux: [string, unknown][] = [
      ['Un', {}], [SRC, { numero: -1 }], [SRC, { numero: 2 ** 53 }], [SRC, { numero: '1' }], [SRC, { empreinte: 'A'.repeat(64) }],
      [SRC, { empreinte: 3 }], [SRC, { modele: 0 }], [SRC, { modele: 65_536 }],
    ];
    for (const [source, plus] of faux) {
      const autre = fausseBase();
      await expect(poserEtat(autre.base, source, { numero: 1, empreinte: 'a'.repeat(64), modele: 1, ...(plus as object) })).rejects.toThrow(ErreurLigne);
      expect(autre.pool.appels).toEqual([]);
    }
    const parDefaut = fausseBase();
    await poserEtat(parDefaut.base, SRC, { numero: 0, empreinte: 'b'.repeat(64), modele: 1 });
    expect(parDefaut.pool.appels.at(-1)?.valeurs[4]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/);
  });
});

describe.runIf(BASE)('Les lignes, sur la base de test (SQL-7, SQL-8, SQL-10)', () => {
  let bt: BaseDeTest;
  let base: Base;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  const comptes = async (): Promise<number[]> => Promise.all(['sources', 'episodes', 'oeuvres', 'liens', 'citations', 'redirections', 'publication_etat']
    .map(async (t) => (await avecConnexion(base, (s) => s.requete(`SELECT COUNT(*) AS n FROM ${t}`)))[0].n as number));

  it('SQL-7 : un titre de 600 caractères : donnees relue octet pour octet, titre tronqué à 500 points de code, empreinte inchangée', async () => {
    const titre = `${'t'.repeat(499)}🎬${'u'.repeat(100)}`;
    const l = lignes({ oeuvres: [oeuvreL('a', { title: titre }), oeuvreL('b'), oeuvreL('c'), oeuvreL('d')] });
    await viderSource(base, SRC);
    await insererLignes(base, SRC, l);
    await poserEtat(base, SRC, { numero: 1, empreinte: empreinte(l), modele: 1 });
    const [ligne] = await avecConnexion(base, (s) => s.requete("SELECT titre, donnees FROM oeuvres WHERE source_id = ? AND id = 'a'", [SRC]));
    expect(ligne.titre).toBe(`${'t'.repeat(499)}🎬`);
    expect(ligne.donnees).toBe(colonnesDeLecture('oeuvres', l.oeuvres?.[0], SRC)[6]);
    const lue = await lirePublication(base, SRC);
    expect(lue.statut === 'lue' && empreinteDeTextes(lue.textes)).toBe(empreinte(l));
  });

  it('SQL-8 (SQL-PARAM) : une apostrophe et un titre piégé relus à l’identique, aucune table touchée', async () => {
    await viderSource(base, SRC);
    const avant = await comptes();
    const titres = ["D'argent et de sang", "'); DROP TABLE oeuvres; --"];
    await insererLignes(base, SRC, lignes({ oeuvres: [oeuvreL('a', { title: titres[0] }), oeuvreL('b', { title: titres[1] }), oeuvreL('c'), oeuvreL('d')] }));
    const relus = await avecConnexion(base, (s) => s.requete("SELECT titre FROM oeuvres WHERE source_id = ? AND id IN ('a', 'b') ORDER BY id", [SRC]));
    expect(relus.map((l) => l.titre)).toEqual(titres);
    const tables = await avecConnexion(base, (s) => s.requete('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()'));
    // Douze tables de la migration 1, et `listes` (migration 2, PR-LISTES).
    expect(tables[0].n).toBe(13);
    expect(await comptes()).toEqual([avant[0] + 1, avant[1] + 4, avant[2] + 4, avant[3] + 2, avant[4] + 4, avant[5] + 1, avant[6]]);
  });

  // SQL-10 : un catalogue entier tel que le constructeur le fait, celui du corpus d'exemple (PR sans données, tranche 6a, 31/12/2026).
  it('SQL-10 : un catalogue construit inséré sans refus de la base ; les comptes relus sont ceux du corpus d’exemple', async () => {
    const source = 'veillees-du-phare';
    await migrer(base, MIGRATIONS, source);
    await insererLignes(base, source, instantaneExemple().lignes as unknown as Lignes);
    const comptesRelus: unknown[] = [];
    for (const table of TABLES) {
      const [n] = await avecConnexion(base, (s) => s.requete(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table === 'sources' ? 'id' : 'source_id'} = ?`, [source]));
      comptesRelus.push([table, n.n]);
    }
    // Lus dans le corpus d'exemple (F6) : un épisode en pause, donc non publié, sur les 10.
    expect(comptesRelus).toEqual([['sources', 1], ['episodes', 9], ['oeuvres', 15], ['liens', 1], ['citations', 16], ['redirections', 1]]);
  });
});
