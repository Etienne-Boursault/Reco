/**
 * `appliquer` sans la base de test, sur un pool simulé (plan PR-07 § 4.2.1,
 * étapes 0 et 2 ; § 4.2.5 ; § 5.2) : MODL-P (les publications refusées),
 * EMPR-1 (la clé d'un lien), une ligne qui ne correspond pas à ses colonnes,
 * chacun avant toute requête ; une base injoignable à la prise de la
 * connexion ; une ligne d'état absente ou mal formée ; une arrivée de numéro 0
 * (impossible par le guichet) ; une panne du code à l'étape 0 (F4) ; un envoi
 * d'une autre source que celle du site (M1 de la revue 1, PR07-D68) ; les
 * vignettes d'un envoi (PR10-D6, 24/11/2026) : lues avant la connexion, le
 * refus rendu juste avant l'étape 5, après « déjà appliqué » et le départ.
 */
import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonique } from '../../../src/lib/catalog/canonique.ts';
import { empreinte, TABLES } from '../../../src/lib/catalog/empreinte.ts';
import { appliquer } from '../../../src/server/publication/appliquer.ts';
import type { Envoi } from '../../../src/server/publication/appliquer.ts';
import { colonnesDeLecture } from '../../../src/server/bdd/lignes.ts';
import type { Lignes } from '../../../src/lib/catalog/reglesPublication.ts';
import type { Refus } from '../../../src/server/publication/refus.ts';
import { approuver, banc, issue, L, lot, point, recu } from '../../bdd/aidesAppliquer.ts';
import type { Banc } from '../../bdd/aidesAppliquer.ts';
import { erreurMysql, fausseBase, requetes } from '../../bdd/fauxPool.ts';
import { completLibre, episodeL, lienL, oeuvreL, SRC } from '../../catalog/lignesFixture.ts';

const espion = vi.hoisted(() => ({ panne: false, pool: undefined as { appels: unknown[] } | undefined, vignettes: [] as number[] }));
// PR10-D6 : chaque ouverture d'un fichier du dossier des vignettes note le nombre de requêtes déjà passées.
vi.mock('node:fs/promises', async (original) => {
  const vrai = await original<typeof import('node:fs/promises')>();
  return {
    ...vrai,
    open: (...a: Parameters<typeof vrai.open>) => {
      if (/[\\/]vignettes[\\/][0-9a-f]{64}$/.test(String(a[0]))) espion.vignettes.push(espion.pool?.appels.length ?? -1);
      return vrai.open(...a);
    },
  };
});
vi.mock('../../../src/server/bdd/lignes.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/server/bdd/lignes.ts')>();
  return {
    ...vrai,
    colonnesDeLecture: (...args: Parameters<typeof vrai.colonnesDeLecture>) => {
      if (espion.panne) throw new TypeError('panne simulée');
      return vrai.colonnesDeLecture(...args);
    },
  };
});

let b: Banc | undefined;
afterEach(() => {
  b?.fermer();
  Object.assign(espion, { panne: false, pool: undefined, vignettes: [] });
});
const sur = (repondre?: Parameters<typeof fausseBase>[0]): { b: Banc; pool: ReturnType<typeof fausseBase>['pool'] } => {
  const f = fausseBase(repondre);
  b = banc(f.base);
  espion.pool = f.pool;
  return { b, pool: f.pool };
};

describe('L’étape 0, avant toute requête', () => {
  it('MODL-P : les migrations en échec ou la base en avance (publicationsPermises faux) : 503 publications-refusees, aucune requête', async () => {
    const { b, pool } = sur();
    b.service.permises = false;
    expect(issue(await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx))).toBe('503 publications-refusees');
    expect(pool.appels).toEqual([]);
  });

  it('EMPR-1 : une clé de lien qui ne correspond pas à sa ligne : 400 cle-lien, aucune requête', async () => {
    const { b, pool } = sur();
    const d = L(0);
    const faux = { ...lienL('a', 2, 'https://exemple.fr/3'), id: '0123456789abcdef' };
    expect(issue(await appliquer(await recu(lot(d, { ...d, liens: [...d.liens, faux] }, point(41, d))), b.ctx))).toBe('400 cle-lien');
    expect(pool.appels).toEqual([]);
  });

  it('une ligne qui ne correspond pas à ses colonnes (un épisode d’une autre source) : 400 ligne, aucune requête', async () => {
    const { b, pool } = sur();
    const d = L(0);
    const autre = episodeL('e9', { sourceId: 'autre' });
    expect(issue(await appliquer(await recu(lot(d, { ...d, episodes: [...d.episodes, autre] }, point(41, d))), b.ctx))).toBe('400 ligne');
    expect(pool.appels).toEqual([]);
  });

  it('F4 : une exception du code à l’étape 0 (qui n’est pas une ErreurLigne) : 500 interne, sa pile au journal, aucune requête', async () => {
    const { b, pool } = sur();
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    espion.panne = true;
    expect(issue(await appliquer(envoi, b.ctx))).toBe('500 interne');
    expect(pool.appels).toEqual([]);
    expect(b.journal.erreurs.some((m) => m.includes(`l’envoi ${envoi.enveloppe.envoiId}`) && m.includes('étape 0') && m.includes('panne simulée'))).toBe(true);
  });

  it('M1 (PR07-D68) : un envoi d’une autre source que celle du site, qui ne touche qu’une œuvre (aucune ligne ne porte sa source) : 400 source, aucune requête', async () => {
    const { b, pool } = sur();
    const d = L(0);
    const arrivee = { ...d, oeuvres: d.oeuvres.map((o) => (o.id === 'a' ? oeuvreL('a', { title: 'Un autre titre' }) : o)) };
    const corps = { ...lot(d, arrivee, point(41, d), [], { approbation: false }), source: 'autre' };
    expect((corps.changements as { table: string }[]).map((c) => c.table)).toEqual(['oeuvres']);
    expect(issue(await appliquer(await recu(approuver(corps)), b.ctx))).toBe('400 source');
    expect(pool.appels).toEqual([]);
  });
});

describe('La connexion et la ligne d’état', () => {
  it('une base injoignable à la prise de la connexion : 503 base', async () => {
    const { b, pool } = sur();
    pool.echecPrise = erreurMysql(undefined, 'ECONNREFUSED');
    expect(issue(await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx))).toBe('503 base');
  });

  it('INTERBLOC-1 (PR07-D96) : un interblocage à l’étape 5 (1213) : 503 base, aucune quarantaine, la base indisponible au journal', async () => {
    const { b, pool } = sur((sql) => {
      if (sql.includes('FOR UPDATE')) return [{ numero: 41, empreinte: empreinte(L(0)), mis_a_jour: '2026-11-17 11:00:00.000' }];
      return sql.startsWith('INSERT') ? erreurMysql(1213, 'ER_LOCK_DEADLOCK') : [];
    });
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    expect(issue(await appliquer(envoi, b.ctx))).toBe('503 base');
    expect(requetes(pool).some((q) => q.startsWith('INSERT INTO publications'))).toBe(false);
    expect(requetes(pool).filter((q) => q.includes('quarantaine'))).toEqual([]);
    expect(b.journal.infos).toContain(`[publication] l’envoi ${envoi.enveloppe.envoiId} : la base est indisponible à l’étape 5 (interblocage) : 503`);
  });

  it('une ligne d’état absente, ou qui n’a pas la forme d’un point : 503 base, ROLLBACK, une ligne de journal', async () => {
    for (const lignes of [[], [{ numero: '41', empreinte: empreinte(L(0)) }], [{ numero: 2 ** 53, empreinte: empreinte(L(0)) }]]) {
      const { b, pool } = sur((sql) => (sql.includes('FOR UPDATE') ? lignes : []));
      expect(issue(await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx))).toBe('503 base');
      expect(requetes(pool).slice(-1)).toEqual(['ROLLBACK']);
      expect(b.journal.infos.some((m) => m.includes('la ligne d’état de un manque'))).toBe(true);
      b.fermer();
    }
  });

  it('une arrivée de numéro 0, que le guichet refuse : 500 interne (numero-zero-non-vide), au journal', async () => {
    const l = L(0);
    const corps = completLibre(l, 'remise', { numero: 0, empreinte: empreinte(l) }, 0);
    const textes = Object.fromEntries(TABLES.map((t) => [t, l[t].map((x) => colonnesDeLecture(t, x, SRC).at(-1))]));
    const { b } = sur((sql, valeurs) => {
      if (sql.includes('FOR UPDATE')) return [{ numero: 0, empreinte: empreinte(l) }];
      if (sql.startsWith('DELETE')) return { affectedRows: 0 };
      const t = /^SELECT donnees FROM (\w+) /.exec(sql)?.[1];
      return t === undefined ? [] : (textes[t] as string[]).map((donnees) => ({ donnees, v: valeurs }));
    });
    const octets = Buffer.from(canonique(corps), 'utf8');
    const envoi = { enveloppe: { envoiId: 'ZeroZeroZeroZeroZeroZA', cleId: 'venus', motif: 'remise', emisLe: '2026-11-17T12:00:00.000Z' }, corps, octets } as unknown as Envoi;
    expect(issue(await appliquer(envoi, b.ctx))).toBe('500 interne');
    expect(b.journal.erreurs.some((m) => m.includes('arrivée de numéro 0'))).toBe(true);
  });
});

describe('PR10-D6 : les vignettes d’un envoi, lues à l’étape 0, refusées juste avant l’étape 5', () => {
  const NOM = 'yt-aaaaaaaaaaa-mq.jpg';
  const SHA = '1'.repeat(64);
  const arrivee = (): Lignes => ({ ...L(0), episodes: L(0).episodes.map((e) => (e.guid === 'e1' ? episodeL('e1', { vignettes: { mq: { nom: NOM, sha256: SHA } } }) : e)) });
  const ETAT = (p: { numero: number; empreinte: string }) => [{ ...p, mis_a_jour: '2026-11-17 11:00:00.000' }];
  /** Le faux pool : la ligne d'état à `etat`, et l'envoi déjà au journal s'il est `trouve`. */
  const pool = (etat: { numero: number; empreinte: string }, trouve?: { numero: number; empreinte: string }) => (sql: string) => {
    if (sql.includes('FOR UPDATE')) return ETAT(etat);
    if (sql.startsWith('SELECT numero, empreinte FROM publications')) return trouve === undefined ? [] : [trouve];
    return [];
  };

  it('un lot dont la vignette posée manque : 409 vignettes-absentes, la liste exacte, ROLLBACK, rien de l’étape 5 ; les fichiers lus avant toute requête', async () => {
    const { b, pool: p } = sur(pool(point(41, L(0))));
    const envoi = await recu(lot(L(0), arrivee(), point(41, L(0))));
    const r = await appliquer(envoi, b.ctx);
    expect(issue(r)).toBe('409 vignettes-absentes');
    expect((r as Refus).champs).toEqual({ nombre: 1, absentes: [{ nom: NOM, sha256: SHA }] });
    expect(requetes(p).slice(-1)).toEqual(['ROLLBACK']);
    expect(requetes(p).filter((q) => /^(INSERT|DELETE|UPDATE|REPLACE)/.test(q))).toEqual([]);
    expect(requetes(p).some((q) => q.startsWith('SELECT 1 AS n FROM publications WHERE approbation_id'))).toBe(true);
    expect(espion.vignettes).toEqual([0]);
    expect(b.journal.infos).toContain(`[publication] l’envoi ${envoi.enveloppe.envoiId} : 1 vignette(s) absente(s) ou abîmée(s) du site : 409`);
  });

  it('E14 : le même envoi déjà appliqué, sa vignette absente : 200 deja-applique', async () => {
    const corps = lot(L(0), arrivee(), point(41, L(0)));
    const apres = corps.apres as { numero: number; empreinte: string };
    const { b } = sur(pool(apres, apres));
    expect(issue(await appliquer(await recu(corps), b.ctx))).toBe('deja-applique 42 inchangee');
  });

  it('un départ faux et une vignette absente : 409 depart', async () => {
    const { b } = sur(pool(point(40, L(0))));
    expect(issue(await appliquer(await recu(lot(L(0), arrivee(), point(41, L(0)))), b.ctx))).toBe('409 depart');
  });
});
