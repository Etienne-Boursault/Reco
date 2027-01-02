/**
 * Les journaux des routes, sans la base de test (plan PR-07 § 4.3.4 ; `04`
 * § 4 ; PR07-D24, D88 ; annexe `publication-site.md` § 8) : la ligne
 * d'`envois` et ses champs non contrôlés (S5), les compteurs de
 * `refus_par_heure` versés chaque minute, sur un pool simulé, une horloge et
 * des minuteries injectées (F15). Les mêmes sur la vraie base : JRNL-2 et
 * JRNL-3, `tests/bdd/routesBase.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { creerJournalEnvois, VERSEMENT } from '../../../src/server/publication/journalEnvois.ts';
import type { LigneEnvoi } from '../../../src/server/publication/journalEnvois.ts';
import { erreurMysql, fausseBase, requetes } from '../../bdd/fauxPool.ts';
import type { Repondre } from '../../bdd/fauxPool.ts';

const T0 = Date.parse('2026-11-17T12:59:59.999Z');
const ENVOI = 'AbCdEfGhIjKlMnOpQrSt_w';

function banc(repondre?: Repondre) {
  const { base, pool } = fausseBase(repondre);
  const horloge = { t: T0 };
  const taches: { ms: number; fn: () => Promise<void>; annulee: boolean }[] = [];
  const erreurs: string[] = [];
  const j = creerJournalEnvois({
    base,
    maintenant: () => horloge.t,
    minuteries: {
      planifier(ms, fn) {
        const t = { ms, fn, annulee: false };
        taches.push(t);
        return () => void (t.annulee = true);
      },
    },
    journal: { info: () => undefined, erreur: (m, e) => void erreurs.push(`${m} : ${String(e)}`) },
  });
  /** La minute passe : la dernière tâche planifiée est jouée. */
  const minute = async (): Promise<void> => {
    const t = taches.at(-1) as (typeof taches)[number];
    expect([t.ms, t.annulee]).toEqual([VERSEMENT, false]);
    await t.fn();
  };
  const inserts = (): { sql: string; valeurs: readonly unknown[] }[] => pool.appels.filter((a) => a.sql.startsWith('INSERT'));
  return { j, pool, horloge, taches, erreurs, minute, inserts };
}

const ligne = (plus: Partial<LigneEnvoi> = {}): LigneEnvoi => ({ action: 'lot', issue: 'refus', motif: 'depart', cleId: 'venus-2026-11', envoiId: ENVOI, octets: '1234', ...plus });

describe('JRNL : la ligne d’envois', () => {
  it('JRNL-N1 : une ligne par appel, les sept colonnes de `04` § 4, l’heure en UTC à la milliseconde', async () => {
    const b = banc();
    await b.j.noter(ligne());
    expect(b.inserts()).toEqual([expect.objectContaining({
      sql: 'INSERT INTO envois (le, action, issue, motif, cle_id, envoi_id, octets) VALUES (?, ?, ?, ?, ?, ?, ?)',
      valeurs: ['2026-11-17 12:59:59.999', 'lot', 'refus', 'depart', 'venus-2026-11', ENVOI, 1234],
    })]);
  });

  it('JRNL-N1 (S5) : un envoiId hors de sa forme et un Content-Length hors d’INT ou mal formé s’écrivent NULL, le reste rempli', async () => {
    const b = banc();
    await b.j.noter(ligne({ envoiId: `${ENVOI}x`, octets: '3000000000' }));
    await b.j.noter(ligne({ octets: '2147483648' }));
    await b.j.noter(ligne({ octets: '2147483647' }));
    await b.j.noter(ligne({ octets: '05' }));
    await b.j.noter(ligne({ octets: undefined }));
    expect(b.inserts().map((a) => a.valeurs.slice(5))).toEqual([[null, null], [ENVOI, null], [ENVOI, 2_147_483_647], [ENVOI, null], [ENVOI, null]]);
  });

  it('JRNL-N2 (F4) : la base en panne : noter tient sa promesse, et le journal du serveur dit l’envoi et l’erreur', async () => {
    const b = banc((sql) => (sql.startsWith('INSERT') ? erreurMysql(undefined, 'ECONNREFUSED') : []));
    await expect(b.j.noter(ligne())).resolves.toBeUndefined();
    await b.j.noter(ligne({ envoiId: 'pas un identifiant', motif: 'formats' }));
    expect(b.erreurs).toEqual([
      `[publication] envois : la ligne de l’envoi ${ENVOI} (lot, depart) ne s’écrit pas : ErreurBase: base : injoignable (ECONNREFUSED)`,
      '[publication] envois : la ligne de l’envoi (hors forme) (lot, formats) ne s’écrit pas : ErreurBase: base : injoignable (ECONNREFUSED)',
    ]);
  });

  it('JRNL-N3 (D85, F4) : une horloge qui rend NaN (l’heure ne s’écrit pas) : noter tient sa promesse, rien n’est inséré, le journal dit l’envoi et l’erreur', async () => {
    const b = banc();
    b.horloge.t = Number.NaN;
    await expect(b.j.noter(ligne())).resolves.toBeUndefined();
    expect([b.inserts(), b.erreurs]).toEqual([[], [`[publication] envois : la ligne de l’envoi ${ENVOI} (lot, depart) ne s’écrit pas : RangeError: Invalid time value`]]);
  });
});

describe('JRNL : refus_par_heure, en mémoire puis versé chaque minute', () => {
  it('JRNL-V1 : trois sceaux faux et deux enveloppes illisibles, versés à la minute : une requête, deux lignes, 3 et 2 ; rien la minute suivante', async () => {
    const b = banc();
    for (let i = 0; i < 3; i++) b.j.compter('sceau');
    b.j.compter('enveloppe-illisible');
    b.j.compter('enveloppe-illisible');
    expect(b.inserts()).toEqual([]);
    await b.minute();
    expect(b.inserts().map((a) => [a.sql, a.valeurs])).toEqual([[
      'INSERT INTO refus_par_heure (heure, motif, nombre) VALUES (?, ?, ?), (?, ?, ?) ON DUPLICATE KEY UPDATE nombre = nombre + VALUES(nombre)',
      ['2026-11-17 12:00:00', 'sceau', 3, '2026-11-17 12:00:00', 'enveloppe-illisible', 2],
    ]]);
    await b.minute();
    expect(b.inserts()).toHaveLength(1);
    expect(b.taches).toHaveLength(3);
  });

  it('JRNL-V1 : l’heure UTC tronquée : 12:59:59.999 et 13:00:00.000 font deux lignes', async () => {
    const b = banc();
    b.j.compter('sceau');
    b.horloge.t = T0 + 1;
    b.j.compter('sceau');
    await b.minute();
    expect(b.inserts()[0].valeurs).toEqual(['2026-11-17 12:00:00', 'sceau', 1, '2026-11-17 13:00:00', 'sceau', 1]);
  });

  it('JRNL-V2 (JRNL-3 sans base) : un versement en échec garde les compteurs, versés à la minute suivante avec les nouveaux', async () => {
    let panne = true;
    const b = banc((sql) => (panne && sql.startsWith('INSERT') ? erreurMysql(undefined, 'ECONNREFUSED') : []));
    b.j.compter('sceau');
    b.j.compter('sceau');
    await b.minute();
    expect(b.erreurs).toEqual(['[publication] refus_par_heure : le versement de 1 compteur(s) échoue ; ils sont gardés pour la minute suivante : ErreurBase: base : injoignable (ECONNREFUSED)']);
    panne = false;
    b.j.compter('sceau');
    await b.minute();
    expect(b.inserts().at(-1)?.valeurs).toEqual(['2026-11-17 12:00:00', 'sceau', 3]);
  });

  it('JRNL-V3 : un refus compté pendant le versement reste pour la minute suivante', async () => {
    let liberer: () => void = () => undefined;
    const attente = new Promise<void>((r) => { liberer = r; });
    const b = banc();
    b.pool.attentePrise = attente;
    b.j.compter('sceau');
    const tour = b.minute();
    b.j.compter('sceau');
    liberer();
    await tour;
    b.pool.attentePrise = undefined;
    await b.minute();
    expect(b.inserts().map((a) => a.valeurs)).toEqual([['2026-11-17 12:00:00', 'sceau', 1], ['2026-11-17 12:00:00', 'sceau', 1]]);
  });

  it('D88 : arreter annule la minuterie, sans dernier versement ni nouvelle planification', async () => {
    const b = banc();
    b.j.compter('sceau');
    b.j.arreter();
    expect(b.taches.map((t) => t.annulee)).toEqual([true]);
    expect(requetes(b.pool)).toEqual([]);
    // Une minuterie déjà partie au moment de l'arrêt : son tour ne replanifie rien.
    await b.taches[0].fn();
    expect(b.taches).toHaveLength(1);
  });
});
