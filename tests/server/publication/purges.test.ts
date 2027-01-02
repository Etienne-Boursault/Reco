/**
 * Les purges des journaux, sans la base de test (plan PR-07 § 4.4.4, la table
 * P0 à P8 du § 19.3.1 ; PR07-D109 à D111) : un pool simulé qui rend le nombre
 * de lignes retirées, l'horloge et les minuteries de test (F15). Les mêmes sur
 * la base : `tests/bdd/purgesBase.test.ts` (PURGE-1, PURGE-3).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErreurBase } from '../../../src/server/bdd/connexion.ts';
import { NOUVEL_ESSAI } from '../../../src/server/catalogue/service.ts';
import { planifierPurges } from '../../../src/server/publication/purges.ts';
import { erreurMysql, fausseBase, requetes } from '../../bdd/fauxPool.ts';
import type { FauxPool, Repondre } from '../../bdd/fauxPool.ts';
import { horlogeDeTest } from '../catalogue/serviceAides.ts';

const T0 = Date.parse('2026-11-17T12:00:00.000Z');
const JOUR = 24 * 3_600_000;
// Revue 1 de 07-4, R-3 : `envois` et `quarantaine` bornées par leur clé, lue d'abord sans verrou.
const ENVOIS_MAX = 'SELECT MAX(id) AS m FROM envois WHERE le < ?';
const ENVOIS = 'DELETE FROM envois WHERE id <= ? AND le < ? ORDER BY id LIMIT 10000';
const REFUS = 'DELETE FROM refus_par_heure WHERE heure < ? ORDER BY heure, motif LIMIT 10000';
const QUARANTAINE_MAX = 'SELECT MAX(id) AS m FROM quarantaine WHERE le < ?';
const QUARANTAINE = 'DELETE FROM quarantaine WHERE id <= ? AND le < ? ORDER BY id LIMIT 100';
/** La sonde du plafond (R-5), table par table. */
const SONDE_ENVOIS = 'SELECT 1 AS reste FROM envois WHERE id <= ? AND le < ? LIMIT 1';
const SONDE_REFUS = 'SELECT 1 AS reste FROM refus_par_heure WHERE heure < ? LIMIT 1';
const BORNE = '2026-10-18 12:00:00.000';
const BORNE_Q = '2026-11-10 12:00:00.000';

let arreter: (() => void) | undefined;
afterEach(() => {
  arreter?.();
  arreter = undefined;
  vi.restoreAllMocks();
});

/** `repondre` pour les `DELETE` ; `MAX(id)` vaut `max` (`null` : rien à purger), et la sonde ne trouve rien. */
const avecMax = (repondre: Repondre, max: number | null = 990): Repondre => (sql, valeurs) =>
  (sql.startsWith('SELECT MAX') ? [{ m: max }] : sql.startsWith('SELECT 1') ? [] : repondre(sql, valeurs));

/** Les purges sur un pool qui répond par `repondre` ; `permises` se change entre deux tours. */
function lancer(repondre: Repondre = avecMax(() => ({ affectedRows: 0 }), null), maintenant?: () => number) {
  const h = horlogeDeTest(T0);
  const { base, pool } = fausseBase(repondre);
  const journal = { infos: [] as string[], erreurs: [] as string[], lever: false };
  const service = { permises: true, publicationsPermises: () => service.permises };
  const p = planifierPurges({
    base, service, maintenant: maintenant ?? h.maintenant, minuteries: h.minuteries,
    journal: {
      info: (m) => void journal.infos.push(m),
      erreur: (m, e) => {
        if (journal.lever) throw new TypeError('le journal lève');
        journal.erreurs.push(`${m} | ${e instanceof Error ? e.message : JSON.stringify(e)}`);
      },
    },
  });
  arreter = p.arreter;
  return { h, pool, journal, service, p };
}
/**
 * Le pool rend, à chaque `DELETE` de `table`, le nombre suivant de `parTable[table]`, puis 0 ; `MAX(id)`
 * vaut 990 ; la sonde du plafond trouve une ligne si le `DELETE` suivant en retirerait (R-5).
 */
function rendre(parTable: Record<string, number[]>): Repondre {
  const vus: Record<string, number> = {};
  return (sql) => {
    if (sql.startsWith('SELECT MAX')) return [{ m: 990 }];
    const t = /^(?:DELETE|SELECT 1 AS reste) FROM (\w+)/.exec(sql)?.[1] as string;
    if (sql.startsWith('SELECT 1')) return (parTable[t]?.[vus[t] ?? 0] ?? 0) > 0 ? [{ reste: 1 }] : [];
    vus[t] = (vus[t] ?? 0) + 1;
    return { affectedRows: parTable[t]?.[vus[t] - 1] ?? 0 };
  };
}
const deletes = (pool: FauxPool): string[] => requetes(pool).filter((q) => q.startsWith('DELETE'));

describe('PURGE-2 : un tour de purge, ligne par ligne (§ 19.3.1)', () => {
  it('P0 : les publications pas permises, aucune requête ni ligne de journal, et le tour suivant dans 30 s ; puis permises : la purge', async () => {
    const { h, pool, journal, service } = lancer();
    expect(h.enAttente()).toEqual([0]);
    service.permises = false;
    await h.avancer(0);
    expect([pool.appels, journal.infos, journal.erreurs, h.enAttente()]).toEqual([[], [], [], [NOUVEL_ESSAI]]);
    service.permises = true;
    await h.avancer(NOUVEL_ESSAI);
    expect(requetes(pool)).toEqual([ENVOIS_MAX, REFUS, QUARANTAINE_MAX]);
  });

  it('P1 : les lots jusqu’à un lot incomplet, table par table ; les bornes de l’horloge ; une ligne qui dit les sommes ; le tour suivant dans 24 h', async () => {
    const { h, pool, journal } = lancer(rendre({ envois: [10_000, 10_000, 5_000], refus_par_heure: [3], quarantaine: [100, 7] }));
    await h.avancer(0);
    // R-3 : la plus grande clé sous la borne, lue d'abord ; chaque lot est un intervalle de la clé primaire.
    expect(pool.appels.filter((a) => !a.sql.startsWith('SET ') && !a.sql.startsWith('SELECT @@SESSION')).map((a) => [a.sql, a.valeurs])).toEqual([
      [ENVOIS_MAX, [BORNE]], ...Array(3).fill([ENVOIS, [990, BORNE]]), [REFUS, [BORNE]],
      [QUARANTAINE_MAX, [BORNE_Q]], ...Array(2).fill([QUARANTAINE, [990, BORNE_Q]]),
    ]);
    // Les sommes des lignes retirées, jamais le nombre d'instructions (F8).
    expect([journal.infos, journal.erreurs, h.enAttente()]).toEqual([['[publication] purges : 25000 envois, 3 refus_par_heure, 107 quarantaine'], [], [JOUR]]);
    await h.avancer(JOUR);
    expect(deletes(pool).length).toBe(9);
  });

  it('P2 (R-3) : rien à retirer : envois et quarantaine, leur MAX(id) seul (nul), aucun DELETE ; refus_par_heure, un DELETE à 0 ligne ; aucune ligne de journal, le tour suivant dans 24 h', async () => {
    const { h, pool, journal } = lancer();
    await h.avancer(0);
    expect([requetes(pool), journal.infos, journal.erreurs, h.enAttente()]).toEqual([[ENVOIS_MAX, REFUS, QUARANTAINE_MAX], [], [], [JOUR]]);
  });

  it('P3 : une table refusée par la base (un interblocage) : son erreur nomme la table et le motif, les deux autres purgées, les lots validés comptés', async () => {
    let n = 0;
    const { h, pool, journal } = lancer(avecMax((sql) => {
      if (!sql.startsWith('DELETE FROM envois')) return { affectedRows: sql.startsWith('DELETE FROM quarantaine') ? 2 : 0 };
      n += 1;
      return n === 1 ? { affectedRows: 10_000 } : erreurMysql(1213, 'ER_LOCK_DEADLOCK');
    }));
    await h.avancer(0);
    expect(deletes(pool)).toEqual([ENVOIS, ENVOIS, REFUS, QUARANTAINE]);
    expect(journal.erreurs).toEqual(['[publication] purge de envois : la base refuse (interblocage) ; les lots validés restent, la suite au tour suivant | base : interblocage (1213 ER_LOCK_DEADLOCK)']);
    expect([journal.infos, h.enAttente()]).toEqual([['[publication] purges : 10000 envois, 0 refus_par_heure, 2 quarantaine'], [JOUR]]);
  });

  it('P4 : une exception qui n’est pas une erreur de la base (une horloge qui rend NaN) : l’erreur au journal pour chaque table, le tour ne rejette pas', async () => {
    const { h, pool, journal } = lancer(undefined, () => Number.NaN);
    await h.avancer(0);
    expect([deletes(pool), journal.infos]).toEqual([[], []]);
    expect(journal.erreurs).toEqual(['envois', 'refus_par_heure', 'quarantaine'].map((t) => `[publication] purge de ${t} : erreur inattendue | Invalid time value`));
    expect(h.enAttente()).toEqual([JOUR]);
  });

  it('P5 : une table qui rend toujours un lot plein s’arrête à 1 000 lots ; la sonde trouve une ligne de plus, et le journal le dit', async () => {
    const { h, pool, journal } = lancer(rendre({ envois: Array(1_005).fill(10_000) }));
    await h.avancer(0);
    expect([deletes(pool).filter((q) => q === ENVOIS).length, requetes(pool).filter((q) => q.startsWith('SELECT 1'))]).toEqual([1_000, [SONDE_ENVOIS]]);
    expect(journal.erreurs).toEqual(['[publication] purge de envois : plafond de 1000 lots atteint, la suite au tour suivant | {"lignes":10000000}']);
    expect(journal.infos).toEqual(['[publication] purges : 10000000 envois, 0 refus_par_heure, 0 quarantaine']);
  });

  it('P5 bis (revue 1 de 07-4, R-5) : exactement 1 000 lots pleins puis plus rien : la sonde ne trouve rien, aucune ligne d’erreur ; de même pour refus_par_heure, sans borne de clé', async () => {
    const { h, pool, journal } = lancer(rendre({ envois: Array(1_000).fill(10_000), refus_par_heure: Array(1_000).fill(10_000) }));
    await h.avancer(0);
    const sondes = pool.appels.filter((a) => a.sql.startsWith('SELECT 1')).map((a) => [a.sql, a.valeurs]);
    expect([deletes(pool).filter((q) => q !== QUARANTAINE).length, sondes, journal.erreurs]).toEqual([2_000, [[SONDE_ENVOIS, [990, BORNE]], [SONDE_REFUS, [BORNE]]], []]);
    expect(journal.infos).toEqual(['[publication] purges : 10000000 envois, 10000000 refus_par_heure, 0 quarantaine']);
  });

  it('P6 : arreter pendant un tour : le lot en cours finit, aucun autre, aucun tour suivant', async () => {
    let p: { arreter(): void } | undefined;
    const r = lancer(avecMax((sql) => {
      if (sql.startsWith('DELETE')) p?.arreter();
      return { affectedRows: 10_000 };
    }));
    p = r.p;
    await r.h.avancer(0);
    expect([deletes(r.pool), r.h.enAttente()]).toEqual([[ENVOIS], []]);
  });

  it('P7 : arreter entre deux tours : la minuterie annulée', async () => {
    const { h, p } = lancer();
    await h.avancer(0);
    expect(h.enAttente()).toEqual([JOUR]);
    p.arreter();
    expect(h.enAttente()).toEqual([]);
  });

  it('P4 : un service qui lève : l’erreur au journal, aucune requête, le tour suivant dans 24 h', async () => {
    const { h, pool, journal, service } = lancer();
    service.publicationsPermises = () => { throw new TypeError('service en panne'); };
    await h.avancer(0);
    expect([deletes(pool), journal.erreurs, h.enAttente()]).toEqual([[], ['[publication] purges : erreur inattendue du tour | service en panne'], [JOUR]]);
  });

  it('P8 : la ligne des comptes qui ne s’écrit pas : l’erreur au journal, avec les comptes', async () => {
    const erreurs: string[] = [];
    const h = horlogeDeTest(T0);
    const p = planifierPurges({
      base: fausseBase(rendre({ quarantaine: [4] })).base, service: { publicationsPermises: () => true }, maintenant: h.maintenant, minuteries: h.minuteries,
      journal: { info: () => { throw new TypeError('info lève'); }, erreur: (m, e) => void erreurs.push(`${m} | ${(e as Error).message}`) },
    });
    arreter = p.arreter;
    await h.avancer(0);
    expect([erreurs, h.enAttente()]).toEqual([['[publication] purges : la ligne des comptes ne s’écrit pas (0 envois, 0 refus_par_heure, 4 quarantaine) | info lève'], [JOUR]]);
  });

  it('P8 : un journal qui lève : la console de Node, le message seul ; le tour finit et le suivant est planifié', async () => {
    const console_ = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { h, journal } = lancer(avecMax((sql) => (sql.startsWith('DELETE FROM refus') ? new ErreurBase('delai', 'base : delai') : { affectedRows: 0 })));
    journal.lever = true;
    await h.avancer(0);
    expect(console_.mock.calls).toEqual([['[publication] purge de refus_par_heure : la base refuse (delai) ; les lots validés restent, la suite au tour suivant ; le journal du serveur lève aussi (sans code)']]);
    expect(h.enAttente()).toEqual([JOUR]);
  });
});
