/**
 * Les lectures sans la base de test, sur un pool simulé (plan PR-07 § 19.3 et
 * § 19.5 ; PR07-D98, D99, D101, D105, D107, D108) : `etat` d'une base
 * injoignable ou d'une ligne d'état illisible (ETAT-1, ETAT-8), la coupe de
 * `journal` en deux temps (JOURNAL-2), l'export dont l'empreinte ne
 * correspond pas (EXPORT-2), et les lectures par la route malgré des
 * vecteurs en écart (LECT-1). Les mêmes sur la base : `lecturesEtat.test.ts`
 * et `lecturesJournal.test.ts`.
 *
 * PR-10 (24/11/2026, PR10-D12, plan § 4.4, tranche 7) : `vignettesAbsentes`, `null` sans instantané
 * ou sans manque, la liste relue à chaque `etat` après l'effacement ou l'abîme d'un fichier.
 */
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import { ENVOI_COMPRESSE_MAX } from '../../../src/lib/catalog/plafonds.ts';
import type { Lignes } from '../../../src/lib/catalog/reglesPublication.ts';
import { dossierVignettes, ecrireTemoin } from '../../../src/server/catalogue/donneesSite.ts';
import { lireEtat } from '../../../src/server/publication/etat.ts';
import { lireExport, lireJournal } from '../../../src/server/publication/lectures.ts';
import { Refus } from '../../../src/server/publication/refus.ts';
import { banc, L, nouvelId, point, ranger } from '../../bdd/aidesAppliquer.ts';
import type { Banc } from '../../bdd/aidesAppliquer.ts';
import { erreurMysql, fausseBase, requetes } from '../../bdd/fauxPool.ts';
import type { FauxPool, Repondre } from '../../bdd/fauxPool.ts';
import { SRC } from '../../catalog/lignesFixture.ts';
import { enClair, envoyer, servir } from './aidesRoutes.ts';
import type { BancRoutes } from './aidesRoutes.ts';
import { contexteEtat, instantaneDe } from './aidesLectures.ts';
import { corpsLot, enveloppe, scellee, avecCorps } from './aidesGuichet.ts';

const espion = vi.hoisted(() => ({ panne: false, panneLigne: false, panneEmpreinte: false }));
vi.mock('../../../src/lib/catalog/empreinte.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/lib/catalog/empreinte.ts')>();
  return {
    ...vrai,
    empreinteDeTextes: (...a: Parameters<typeof vrai.empreinteDeTextes>) => {
      if (espion.panneEmpreinte) throw new TypeError('panne simulée de l’empreinte');
      return vrai.empreinteDeTextes(...a);
    },
  };
});
vi.mock('../../../src/server/bdd/lignes.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/server/bdd/lignes.ts')>();
  return {
    ...vrai,
    colonnesDeLecture: (...a: Parameters<typeof vrai.colonnesDeLecture>) => {
      if (espion.panneLigne) throw new TypeError('panne simulée de la règle');
      return vrai.colonnesDeLecture(...a);
    },
  };
});
vi.mock('../../../src/server/bdd/lecture.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/server/bdd/lecture.ts')>();
  return {
    ...vrai,
    lireColonnes: (...a: Parameters<typeof vrai.lireColonnes>) => {
      if (espion.panne) throw new TypeError('panne simulée');
      return vrai.lireColonnes(...a);
    },
  };
});

let b: Banc | undefined;
let r: BancRoutes | undefined;
afterEach(async () => {
  b?.fermer();
  await r?.fermer();
  b = undefined;
  r = undefined;
  espion.panne = false;
  espion.panneLigne = false;
  espion.panneEmpreinte = false;
});
const sur = (repondre?: Repondre): { b: Banc; pool: FauxPool } => {
  const f = fausseBase(repondre);
  b = banc(f.base);
  return { b, pool: f.pool };
};

describe('etat sans la base (PR07-D101, D105)', () => {
  it('ETAT-1, ETAT-8 : la base injoignable, un témoin à 42, catalogue fermé, buildId vide, mesure mal formée : le reste rendu, aDepasser 42, baseEnRetard null', async () => {
    const { b, pool } = sur();
    pool.echecPrise = erreurMysql(undefined, 'ECONNREFUSED');
    const envoiId = nouvelId();
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId }, b.o);
    const lecture = { ferme: true, buildId: '', mesure: null, mesureMalFormee: true };
    const e = await lireEtat(contexteEtat(b, { lecture, limites: { compresse: 100, decompresse: 400 } }));
    expect(e).toMatchObject({
      catalogueFerme: true, aDepasser: 42, baseEnRetard: null, base: { statut: 'erreur', motif: 'injoignable' }, colonnesEnDesaccord: null,
      temoin: { classe: 'lu', numero: 42, envoiId }, limites: { compresse: 100, decompresse: 400, mesure: null, mesureMalFormee: true },
      buildId: '', buildIdVide: true,
    });
  });

  it('ETAT-1 : la mesure lue est rendue à côté des limites', async () => {
    const { b, pool } = sur();
    pool.echecPrise = erreurMysql(undefined, 'ECONNREFUSED');
    const lecture = { ferme: false, buildId: 'abcdefabcdef', mesure: { compresse: 10, decompresse: 30 }, mesureMalFormee: false };
    expect((await lireEtat(contexteEtat(b, { lecture }))).limites.mesure).toEqual({ compresse: 10, decompresse: 30 });
  });

  it('ETAT-1 (F2) : une ligne d’état absente ou illisible : base en erreur, au motif d’analyserLecture', async () => {
    for (const [etat, motif] of [[[], 'sans-ligne-d-etat'], [[{ numero: 41, empreinte: 'x', modele: 1, mis_a_jour: '2026-11-17 11:00:00.000' }], 'empreinte-illisible']] as const) {
      const { b } = sur((sql) => (sql.includes('FROM publication_etat') ? etat : []));
      const e = await lireEtat(contexteEtat(b));
      expect([e.base, e.baseEnRetard, e.colonnesEnDesaccord]).toEqual([{ statut: 'erreur', motif }, null, null]);
      b.fermer();
    }
  });

  it('ETAT-7 (PR07-D105) : paquetMax tel que lu ; une valeur qui n’est pas un entier sûr : null', async () => {
    const ligne = [{ numero: 0, empreinte: empreinte({}), modele: 1, mis_a_jour: '2026-11-17 11:00:00.000' }];
    for (const [lu, attendu] of [[12_345, 12_345], ['16777216', null]] as const) {
      const { b } = sur((sql) => (sql.includes('FROM publication_etat') ? ligne : sql.includes('max_allowed_packet') ? [{ paquet: lu }] : []));
      const e = await lireEtat(contexteEtat(b));
      expect(e.base.statut === 'lue' && e.base.paquetMax).toBe(attendu);
      b.fermer();
    }
  });

  it('F4 : une exception qui n’est pas une erreur de la base remonte (la route en fait un 500)', async () => {
    const { b } = sur();
    espion.panne = true;
    await expect(lireEtat(contexteEtat(b))).rejects.toThrow('panne simulée');
  });

  it('§ 19.3.3 : des donnees qui ne sont pas un objet comptent une fois ; une exception de la règle ou de l’empreinte qui n’est pas la leur remonte (F4)', async () => {
    const ligne = [{ numero: 0, empreinte: empreinte({}), modele: 1, mis_a_jour: '2026-11-17 11:00:00.000' }];
    const repondre: Repondre = (sql) => (sql.includes('FROM publication_etat') ? ligne : sql.includes('FROM oeuvres') ? [{ source_id: SRC, id: 'a', donnees: '[1]' }] : []);
    const { b } = sur(repondre);
    expect((await lireEtat(contexteEtat(b))).colonnesEnDesaccord).toEqual({ nombre: 1, exemples: [{ table: 'oeuvres', cle: 'a', colonne: 'donnees' }] });
    b.fermer();
    const autre = sur((sql) => (sql.includes('FROM publication_etat') ? ligne : sql.includes('FROM oeuvres') ? [{ source_id: SRC, id: 'a', donnees: '{}' }] : []));
    espion.panneLigne = true;
    await expect(lireEtat(contexteEtat(autre.b))).rejects.toThrow('panne simulée de la règle');
    espion.panneLigne = false;
    espion.panneEmpreinte = true;
    await expect(lireEtat(contexteEtat(autre.b))).rejects.toThrow('panne simulée de l’empreinte');
    autre.b.fermer();
  });

  it('PR07-D103 : la transaction d’etat est cohérente et en lecture seule, puis validée (l’ordre de D100 : ETAT-6)', async () => {
    const { b, pool } = sur();
    await lireEtat(contexteEtat(b));
    const q = requetes(pool);
    expect([q[0], q.at(-1)]).toEqual(['START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY', 'COMMIT']);
  });

  it('PR-LISTES L-9 : listes est le sha256 de la ligne de la source, null sans ligne ou base en erreur', async () => {
    const ligne = [{ numero: 0, empreinte: empreinte({}), modele: 1, mis_a_jour: '2026-11-17 11:00:00.000' }];
    const sha = 'c'.repeat(64);
    for (const [lignes, attendu] of [[[{ sha256: sha }], sha], [[], null]] as const) {
      const { b, pool } = sur((sql) => (sql.includes('FROM publication_etat') ? ligne : sql.includes('FROM listes') ? lignes : []));
      expect((await lireEtat(contexteEtat(b))).listes).toBe(attendu);
      expect(pool.appels.find((a) => a.sql.includes('FROM listes'))?.valeurs).toEqual([SRC]);
      b.fermer();
    }
    const { b: panne, pool } = sur();
    pool.echecPrise = erreurMysql(undefined, 'ECONNREFUSED');
    expect((await lireEtat(contexteEtat(panne))).listes).toBeNull();
  });
});

describe('PR10-D12, § 4.4 : etat dit les vignettes de l’instantané servi que le site n’a pas', () => {
  const jpeg = (octet: number): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, octet)]);
  const avec = (v: Record<string, { nom: string; sha256: string }>[]): Lignes => ({ ...L(0), episodes: L(0).episodes.map((e, i) => (v[i] === undefined ? e : { ...e, vignettes: v[i] })) });

  it('sans instantané servi : null', async () => {
    const { b } = sur();
    expect((await lireEtat(contexteEtat(b))).vignettesAbsentes).toBeNull();
  });

  it('toutes présentes et intègres : null ; un fichier effacé ensuite : la liste, relue à chaque etat', async () => {
    const { b } = sur();
    const [s1, s2] = [ranger(b.ctx.donnees, jpeg(1)), ranger(b.ctx.donnees, jpeg(2))];
    const courant = instantaneDe(avec([{ mq: { nom: 'yt-bbbbbbbbbbb-mq.jpg', sha256: s1 } }, { mq: { nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: s2 } }]), 41);
    const ctx = contexteEtat(b, {}, { courant, etat: { etat: 'ok', causes: [] } });
    expect((await lireEtat(ctx)).vignettesAbsentes).toBeNull();
    rmSync(join(dossierVignettes(b.ctx.donnees.env), s2));
    writeFileSync(join(dossierVignettes(b.ctx.donnees.env), s1), jpeg(9));
    expect((await lireEtat(ctx)).vignettesAbsentes).toEqual({
      nombre: 2, absentes: [{ nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: s2 }, { nom: 'yt-bbbbbbbbbbb-mq.jpg', sha256: s1 }],
    });
  });
});

/** Les métadonnées d'une publication de `octets` octets, telles que la base les rend. */
const meta = (numero: number, octets: number): Record<string, unknown> => ({
  numero, type: 'lot', motif: 'publication', base_numero: numero - 1, base_empreinte: 'a'.repeat(64), empreinte: 'b'.repeat(64),
  cle_id: 'venus', envoi_id: `E${String(numero).padStart(20, 'x')}A`, approbation_id: null, emis_le: '2026-11-17 12:00:00.000',
  recu_le: '2026-11-17 12:00:01.000', ajouts: 1, modifications: 0, retraits: 0, octets,
});
/** Un pool qui rend `tailles` (une publication par taille, numéros 1, 2…) et leurs contenus. */
function publications(tailles: number[]): Repondre {
  const metas = tailles.map((t, i) => meta(i + 1, t));
  return (sql, valeurs) => {
    if (!sql.includes('FROM publications')) return [];
    if (!sql.includes('contenu')) return metas.filter((m) => (m.numero as number) > (valeurs[1] as number)).slice(0, 101);
    return metas.filter((m) => (m.numero as number) > (valeurs[1] as number) && (m.numero as number) <= (valeurs[2] as number))
      .map((m) => ({ numero: m.numero, contenu: Buffer.from(`c${m.numero as number}`) }));
  };
}
const numeros = (j: unknown): unknown => (j instanceof Refus ? j.code : [(j as { publications: { numero: number }[] }).publications.map((p) => p.numero), (j as { suite: boolean }).suite]);

describe('journal en deux temps (PR07-D107)', () => {
  it('JOURNAL-2 : la première requête ne lit pas contenu ; la seconde ne lit que les numéros retenus', async () => {
    const { b, pool } = sur(publications([5, 5, 5]));
    expect(numeros(await lireJournal(b.ctx, 0, { borne: 12 }))).toEqual([[1, 2], true]);
    const q = pool.appels.filter((a) => a.sql.includes('FROM publications'));
    expect([q.length, q[0].sql.includes('contenu'), q[0].sql.includes('LIMIT 101'), q[1].valeurs]).toEqual([2, false, true, [SRC, 0, 2]]);
  });

  it('JOURNAL-2 : un cumul égal à la borne passe ; une seule plus grosse que la borne est rendue seule ; 101 publications : 100 et suite', async () => {
    for (const [tailles, borne, attendu] of [[[6, 6], 12, [[1, 2], false]], [[20, 1], 12, [[1], true]], [[20], 12, [[1], false]], [Array(101).fill(1), 1_000, [Array.from({ length: 100 }, (_, i) => i + 1), true]]] as const) {
      const { b } = sur(publications([...tailles]));
      expect(numeros(await lireJournal(b.ctx, 0, { borne })), String(tailles.length)).toEqual(attendu);
      b.fermer();
    }
  });

  it('JOURNAL-2 : la borne par défaut est ENVOI_COMPRESSE_MAX ; aucune publication : aucune seconde requête', async () => {
    const { b } = sur(publications([ENVOI_COMPRESSE_MAX - 1, 1, 1]));
    expect(numeros(await lireJournal(b.ctx, 0))).toEqual([[1, 2], true]);
    const vide = sur(publications([]));
    expect(numeros(await lireJournal(vide.b.ctx, 0))).toEqual([[], false]);
    expect(vide.pool.appels.filter((a) => a.sql.includes('contenu'))).toEqual([]);
    vide.b.fermer();
  });

  it('F4 : un contenu absent de la seconde lecture (impossible dans un instantané) lève, sans rendre la publication', async () => {
    const { b } = sur((sql) => (sql.includes('contenu') ? [] : sql.includes('FROM publications') ? [meta(1, 3)] : []));
    await expect(lireJournal(b.ctx, 0)).rejects.toThrow('journal : le contenu de la n° 1 manque à la seconde lecture');
  });

  it('JOURNAL-2 : chaque publication rendue, ses dates en ISO, approbationId absent quand il est NULL ; une base indisponible : 503 base', async () => {
    const { b } = sur((sql) => {
      if (sql.includes('contenu')) return [{ numero: 1, contenu: Buffer.from('abc') }];
      return sql.includes('FROM publications') ? [meta(1, 3)] : [];
    });
    const j = await lireJournal(b.ctx, 0);
    expect(j).toEqual({ v: 1, suite: false, publications: [{
      numero: 1, type: 'lot', motif: 'publication', base: { numero: 0, empreinte: 'a'.repeat(64) }, apres: { numero: 1, empreinte: 'b'.repeat(64) },
      cleId: 'venus', envoiId: 'Exxxxxxxxxxxxxxxxxxx1A', emisLe: '2026-11-17T12:00:00.000Z', recuLe: '2026-11-17T12:00:01.000Z',
      ajouts: 1, modifications: 0, retraits: 0, contenu: 'YWJj',
    }] });
    const p = sur((sql) => (sql.includes('contenu') ? [{ numero: 2, contenu: Buffer.from('x') }] : sql.includes('FROM publications') ? [{ ...meta(2, 1), approbation_id: 'ZyXwVuTsRqPoNmLkJiHg_A' }] : []));
    expect(((await lireJournal(p.b.ctx, 1)) as { publications: { approbationId?: string }[] }).publications[0].approbationId).toBe('ZyXwVuTsRqPoNmLkJiHg_A');
    p.b.fermer();
    const panne = sur();
    panne.pool.echecPrise = erreurMysql(1213, 'ER_LOCK_DEADLOCK');
    const refus = await lireJournal(panne.b.ctx, 0);
    expect(refus instanceof Refus ? [refus.statut, refus.code, refus.scelle] : refus).toEqual([503, 'base', true]);
    panne.b.fermer();
  });
});

describe('export (PR07-D108)', () => {
  it('EXPORT-2 : sans instantané, 503 rien-a-servir ; un instantané servi : ses octets gzip, son numéro et son empreinte', async () => {
    const { b } = sur();
    const vide = lireExport({ service: { courant: () => null } });
    expect(vide instanceof Refus ? [vide.statut, vide.code] : vide).toEqual([503, 'rien-a-servir']);
    const x = lireExport({ service: { courant: () => instantaneDe(L(0), 41) } });
    expect(x instanceof Refus ? x.code : [x.numero, x.empreinte, x.octets.subarray(0, 2).toString('hex')]).toEqual([41, empreinte(L(0)), '1f8b']);
    b.fermer();
  });

  it('EXPORT-2 : un instantané dont l’empreinte ne correspond pas à ses lignes lève (le 500 de la route)', () => {
    const faux = { ...instantaneDe(L(0), 41), empreinte: 'f'.repeat(64) };
    expect(() => lireExport({ service: { courant: () => faux } })).toThrow(/ne correspond pas/);
  });
});

describe('LECT-1 : les lectures par la route (PR07-D98, D99)', () => {
  /** La requête HTTP de la lecture `action`, scellée, au corps vide. */
  const lecture = async (action: string): Promise<{ entetes: Record<string, string | undefined>; corps: Buffer }> => enClair(scellee(action));

  it('LECT-1 : des vecteurs en écart : etat 200, lot 503 vecteurs ; la ligne d’envois d’une lecture : ok lu', async () => {
    r = await servir(fausseBase().base, { vecteurs: ['v1 : obtenu x, attendu y'] });
    const e = await envoyer(r.port, '/api/_publication/etat', await lecture('etat'));
    const l = await envoyer(r.port, '/api/_publication/lot', await enClair(avecCorps('lot', corpsLot())));
    expect([e.statut, e.corps.v, l.statut, l.corps.erreur]).toEqual([200, 1, 503, 'vecteurs']);
    await Promise.all(r.traites);
    expect((r.ctx.envois as unknown as { lignes: unknown[] }).lignes).toEqual([{ action: 'etat', issue: 'ok', motif: 'lu', cleId: 'venus-2026-11', envoiId: 'AbCdEfGhIjKlMnOpQrSt_w', octets: '0' }]);
    expect(r.b.journal.infos).toContain('[publication] etat ok lu, clé venus-2026-11, envoi AbCdEfGhIjKlMnOpQrSt_w');
  });

  it('LECT-1 (PR07-D68, revue 1 de 07-4, R-1) : etat, journal et export d’une autre source que celle du site : 400 source, scellé, rien de lu', async () => {
    const f = fausseBase(publications([3]));
    r = await servir(f.base);
    r.ctx.service.courant = () => instantaneDe(L(0), 41);
    const vus: unknown[] = [];
    for (const action of ['etat', 'journal', 'export']) {
      const env = enveloppe(action, Buffer.alloc(0), { source: 'autre-source', ...(action === 'journal' ? { depuis: 0 } : {}) });
      const x = await envoyer(r.port, `/api/_publication/${action}`, await enClair(scellee(action, { env })));
      vus.push([action, x.statut, x.corps.erreur, x.entetes.connection]);
    }
    await Promise.all(r.traites);
    expect(vus).toEqual(['etat', 'journal', 'export'].map((a) => [a, 400, 'source', 'keep-alive']));
    expect((r.ctx.envois as unknown as { lignes: { action: string; issue: string; motif: string }[] }).lignes.map((l) => `${l.action} ${l.issue} ${l.motif}`))
      .toEqual(['etat refus source', 'journal refus source', 'export refus source']);
    expect(f.pool.appels.filter((a) => a.sql.includes('FROM publication'))).toEqual([]);
  });

  it('EXPORT-2 : par la route, l’empreinte qui ne correspond pas : 500 interne, la pile au journal, la ligne d’envois refus interne', async () => {
    const faux = { ...instantaneDe(L(0), 41), empreinte: 'f'.repeat(64) };
    r = await servir(fausseBase().base);
    r.ctx.service.courant = () => faux;
    const x = await envoyer(r.port, '/api/_publication/export', await lecture('export'));
    await Promise.all(r.traites);
    expect([x.statut, x.corps.erreur, x.entetes['retry-after']]).toEqual([500, 'interne', undefined]);
    expect(r.b.journal.erreurs.some((m) => m.includes('[publication] export : erreur inattendue de la route : 500') && m.includes('ne correspond pas'))).toBe(true);
    expect((r.ctx.envois as unknown as { lignes: { issue: string; motif: string }[] }).lignes.map((l) => `${l.issue} ${l.motif}`)).toEqual(['refus interne']);
  });

  it('JOURNAL-2 : par la route, depuis vient de l’enveloppe ; une base indisponible : 503 base, Retry-After 30', async () => {
    const f = fausseBase(publications([3]));
    r = await servir(f.base);
    const j = await envoyer(r.port, '/api/_publication/journal', await enClair(scellee('journal', { env: enveloppe('journal', Buffer.alloc(0), { depuis: 0 }) })));
    expect([j.statut, (j.corps.publications as unknown[]).length, j.corps.suite]).toEqual([200, 1, false]);
    f.pool.echecPrise = erreurMysql(undefined, 'ECONNREFUSED');
    const p = await envoyer(r.port, '/api/_publication/journal', await lecture('journal'));
    expect([p.statut, p.corps.erreur, p.entetes['retry-after']]).toEqual([503, 'base', '30']);
  });
});
