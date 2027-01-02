/**
 * Les écritures sur une `Session` (PR07-D59, D60 ; plan PR-07 § 4.2.4) :
 * `Session.modifier` rend `affectedRows`, sur le même chemin d'erreurs que
 * `requete` ; `viderLignes` rend le nombre de lignes retirées, `retirerLignes`
 * ne retire que les clés nommées, par paquets ; `poserLigneEtat` et
 * `lireTextes` servent `poserEtat` et `lirePublication` (F2).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { avecConnexion, ErreurBase } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lireTextes } from '../../src/server/bdd/lecture.ts';
import { colonnesDeLecture, ErreurLigne, insererLignes, poserLigneEtat, retirerLignes, viderLignes } from '../../src/server/bdd/lignes.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { episodeL, lignes, SRC } from '../catalog/lignesFixture.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { erreurMysql, fausseBase } from './fauxPool.ts';

describe('D60 : Session.modifier, sur un pool simulé', () => {
  it('D60-1 : rend affectedRows de la réponse', async () => {
    const { base } = fausseBase(() => ({ affectedRows: 3, insertId: 0 }));
    expect(await avecConnexion(base, (s) => s.modifier('DELETE FROM x WHERE a = ?', [1]))).toBe(3);
  });

  it('D60-2 : une réponse sans affectedRows (une liste de lignes) lève « autre », jamais un 0 muet (F4)', async () => {
    const { base, pool } = fausseBase(() => [{ n: 1 }]);
    await expect(avecConnexion(base, (s) => s.modifier('SELECT 1'))).rejects.toMatchObject({ motif: 'autre' });
    expect(pool.detruites).toBe(1);
  });

  it('D60-3 : une erreur se traduit comme pour requete, et la session meurt après « injoignable »', async () => {
    const { base } = fausseBase((sql) => (sql.startsWith('DELETE') ? erreurMysql(1451, 'ER_ROW_IS_REFERENCED_2') : []));
    await expect(avecConnexion(base, (s) => s.modifier('DELETE FROM x'))).rejects.toMatchObject({ motif: 'enfant-present' });
    const { base: b2, pool } = fausseBase((sql) => (sql.startsWith('DELETE') ? erreurMysql(undefined, 'ECONNRESET') : []));
    const motifs = await avecConnexion(b2, async (s) => {
      const vus: string[] = [];
      for (let i = 0; i < 2; i += 1) {
        try {
          await s.modifier('DELETE FROM x');
        } catch (e) {
          vus.push((e as ErreurBase).motif);
        }
      }
      return vus;
    });
    expect(motifs).toEqual(['injoignable', 'injoignable']);
    expect(pool.appels.filter((a) => a.sql === 'DELETE FROM x')).toHaveLength(1);
  });

  it('D59 : poserLigneEtat refuse un point mal formé avant toute requête', async () => {
    const { base, pool } = fausseBase();
    await expect(avecConnexion(base, (s) => poserLigneEtat(s, SRC, { numero: -1, empreinte: 'a'.repeat(64), modele: 1 }, new Date(0))))
      .rejects.toBeInstanceOf(ErreurLigne);
    expect(pool.appels.filter((a) => a.sql.startsWith('INSERT'))).toHaveLength(0);
  });
});

describe.runIf(BASE)('Les écritures sur une Session, sur la base de test', () => {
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
  const compte = async (t: string): Promise<number> => (await avecConnexion(base, (s) => s.requete(`SELECT COUNT(*) AS n FROM ${t}`)))[0].n as number;

  it('D60-4 : viderLignes rend le nombre de lignes retirées (affectedRows des six DELETE), puis 0', async () => {
    const l = lignes();
    await insererLignes(base, SRC, l);
    // 1 source, 4 épisodes, 4 œuvres, 2 liens, 4 citations, 1 redirection
    expect(await avecConnexion(base, (s) => viderLignes(s, SRC))).toBe(16);
    expect(await avecConnexion(base, (s) => viderLignes(s, SRC))).toBe(0);
    expect(await compte('sources')).toBe(0);
  });

  it('D59-1 : retirerLignes ne retire que les clés nommées, par paquets de 200 (450 épisodes, 401 retirés)', async () => {
    const episodes = Array.from({ length: 450 }, (_, i) => episodeL(`g${String(i).padStart(3, '0')}`));
    await insererLignes(base, SRC, { sources: lignes().sources, episodes });
    const cles = episodes.slice(0, 401).map((e) => e.guid as string);
    await avecConnexion(base, async (s) => {
      await retirerLignes(s, SRC, 'episodes', cles);
      await retirerLignes(s, SRC, 'episodes', []);
    });
    const restes = await avecConnexion(base, (s) => s.requete('SELECT guid FROM episodes ORDER BY guid'));
    expect(restes.map((r) => r.guid)).toEqual(episodes.slice(401).map((e) => e.guid));
    await avecConnexion(base, (s) => retirerLignes(s, SRC, 'sources', ['autre']));
    expect(await compte('sources')).toBe(1);
    await avecConnexion(base, (s) => viderLignes(s, SRC));
  });

  it('D59-2 : poserLigneEtat pose la ligne d’état sur la session ; lireTextes rend les donnees de chaque table', async () => {
    const l = lignes();
    await insererLignes(base, SRC, l);
    await avecConnexion(base, (s) => poserLigneEtat(s, SRC, { numero: 7, empreinte: empreinte(l), modele: 1 }, new Date(Date.UTC(2026, 10, 17, 1, 2, 3, 456))));
    const [etat] = await avecConnexion(base, (s) => s.requete('SELECT numero, empreinte, modele, mis_a_jour FROM publication_etat WHERE source_id = ?', [SRC]));
    expect(etat).toEqual({ numero: 7, empreinte: empreinte(l), modele: 1, mis_a_jour: '2026-11-17 01:02:03.456' });
    const textes = await avecConnexion(base, (s) => lireTextes(s, SRC));
    expect(textes.oeuvres.sort()).toEqual(l.oeuvres.map((o) => colonnesDeLecture('oeuvres', o, SRC)[6]).sort());
    expect(Object.keys(textes)).toEqual(['sources', 'episodes', 'oeuvres', 'liens', 'citations', 'redirections']);
    await avecConnexion(base, (s) => viderLignes(s, SRC));
  });
});
