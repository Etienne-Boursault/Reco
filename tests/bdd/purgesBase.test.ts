/**
 * Les purges sur la base de test (plan PR-07 § 4.4.4, § 5.4 et § 19.5 :
 * PURGE-1, PURGE-3 ; PR07-D109, D110) : les durées de chaque table, la borne
 * stricte, `publications` jamais purgée, et les lots d'`envois` comptés par
 * leurs lignes, pas par leurs instructions (F8). L'horloge et les minuteries
 * sont celles des tests (F15) : aucune durée dans un verdict.
 */
import { Buffer } from 'node:buffer';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { avecConnexion, horodatage } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { planifierPurges } from '../../src/server/publication/purges.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { horlogeDeTest } from '../server/catalogue/serviceAides.ts';
import { T0 } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

const JOUR = 24 * 3_600_000;
const il = (jours: number): string => horodatage(new Date(T0 - jours * JOUR));

describe.runIf(BASE)('Les purges sur la base de test (PR07-D109, D110)', () => {
  let bt: BaseDeTest;
  let base: Base;
  const sql = (texte: string, valeurs: unknown[] = []): Promise<Record<string, unknown>[]> => avecConnexion(base, (s) => s.requete(texte, valeurs));
  const dates = async (table: string, colonne: string): Promise<string[]> => (await sql(`SELECT ${colonne} AS d FROM ${table} ORDER BY ${colonne}`)).map((l) => l.d as string);
  /** Les purges lancées à `T0`, les publications permises ; le journal gardé. */
  const lancer = () => {
    const h = horlogeDeTest(T0);
    const journal = { infos: [] as string[], erreurs: [] as string[] };
    const p = planifierPurges({ base, service: { publicationsPermises: () => true }, maintenant: h.maintenant, minuteries: h.minuteries, journal: { info: (m) => void journal.infos.push(m), erreur: (m) => void journal.erreurs.push(m) } });
    return { h, journal, p };
  };
  const envois = (le: string[]): Promise<unknown> => sql(`INSERT INTO envois (le, action, issue, motif) VALUES ${le.map(() => "(?, 'lot', 'ok', 'applique')").join(', ')}`, le);
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    for (const t of ['envois', 'refus_par_heure', 'quarantaine', 'publications']) await sql(`DELETE FROM ${t}`);
  });

  it('PURGE-1 : au démarrage, puis 24 h plus tard, seules les lignes plus vieilles que leur durée partent ; publications intacte', async () => {
    await envois([il(31), il(29.5), il(1)]);
    await sql('INSERT INTO refus_par_heure (heure, motif, nombre) VALUES (?, ?, 1), (?, ?, 1), (?, ?, 1)', [il(31).slice(0, 19), 'sceau', il(29.5).slice(0, 19), 'sceau', il(1).slice(0, 19), 'sceau']);
    await sql('INSERT INTO quarantaine (le, motif, envoi_id, contenu) VALUES (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)', [il(8), 'ecart', 'A'.repeat(22), Buffer.from('x'), il(6.5), 'ecart', 'B'.repeat(22), Buffer.from('y'), il(1), 'ecart', 'C'.repeat(22), Buffer.from('z')]);
    await sql('INSERT INTO publications (source_id, numero, type, motif, base_numero, base_empreinte, empreinte, cle_id, envoi_id, approbation_id, emis_le, recu_le, ajouts, modifications, retraits, octets, contenu) '
      + 'VALUES (?, 1, ?, ?, 0, ?, ?, ?, ?, NULL, ?, ?, 0, 0, 0, 1, ?)', [SRC, 'lot', 'publication', 'a'.repeat(64), 'b'.repeat(64), 'venus', 'D'.repeat(22), il(400), il(400), Buffer.from('p')]);
    const { h, journal, p } = lancer();
    await h.avancer(0);
    expect([await dates('envois', 'le'), await dates('refus_par_heure', 'heure'), await dates('quarantaine', 'le')])
      .toEqual([[il(29.5), il(1)], [il(29.5).slice(0, 19), il(1).slice(0, 19)], [il(6.5), il(1)]]);
    expect(journal.infos).toEqual(['[publication] purges : 1 envois, 1 refus_par_heure, 1 quarantaine']);
    await h.avancer(JOUR);
    expect([await dates('envois', 'le'), await dates('refus_par_heure', 'heure'), await dates('quarantaine', 'le'), await dates('publications', 'recu_le')])
      .toEqual([[il(1)], [il(1).slice(0, 19)], [il(1)], [il(400)]]);
    expect([journal.infos.length, journal.erreurs]).toEqual([2, []]);
    p.arreter();
  });

  it('PURGE-3 (D110, F8) : 25 000 envois à 31 jours et 10 à 29 : les 25 000 retirés en trois lots, la ligne dit 25000 ; une ligne à exactement 30 jours reste', async () => {
    for (let i = 0; i < 25; i += 1) await envois(Array(1_000).fill(il(31)));
    await envois([...Array(10).fill(il(29)), il(30)]);
    const { h, journal, p } = lancer();
    await h.avancer(0);
    const [reste] = await sql('SELECT COUNT(*) AS n, MIN(le) AS plus FROM envois');
    expect([reste.n, reste.plus, journal.infos, journal.erreurs]).toEqual([11, il(30), ['[publication] purges : 25000 envois, 0 refus_par_heure, 0 quarantaine'], []]);
    p.arreter();
  });

  it('PURGE-4 (revue 1 de 07-4, R-3) : les lots bornés par la clé ; une ligne récente écrite avant une vieille (id plus petit) reste, la vieille part ; rien à purger : rien ne part', async () => {
    await envois([il(1), il(31), il(29), il(40)]);
    await sql('INSERT INTO quarantaine (le, motif, envoi_id, contenu) VALUES (?, ?, ?, ?), (?, ?, ?, ?)', [il(1), 'ecart', 'A'.repeat(22), Buffer.from('x'), il(8), 'ecart', 'B'.repeat(22), Buffer.from('y')]);
    const { h, journal, p } = lancer();
    await h.avancer(0);
    expect([await dates('envois', 'le'), await dates('quarantaine', 'le'), journal.infos]).toEqual([[il(29), il(1)], [il(1)], ['[publication] purges : 2 envois, 0 refus_par_heure, 1 quarantaine']]);
    await h.avancer(JOUR);
    expect([await dates('envois', 'le'), journal.infos.length, journal.erreurs]).toEqual([[il(29), il(1)], 1, []]);
    p.arreter();
  });
});
