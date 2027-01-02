/**
 * L'accord du corps et de l'enveloppe, et l'approbation au schéma (`03`
 * § 3.3, étape 7 ; plan PR-07 § 4.1.4, § 4.1.5, § 5.1) : CORPS-8 à CORPS-10 ;
 * puis, de la revue 1 de 07-1, le détail du schéma (D58-1 à D58-5) et la
 * liste des motifs d'un renvoi complet (M2).
 */
import { describe, expect, it } from 'vitest';
import { Refus } from '../../../src/server/publication/refus.ts';
import { approbation, APPRO, APRES, avecCorps, BASE, contexte, corpsComplet, corpsLot, issue, POSTE, recevoir, VENUS } from './aidesGuichet.ts';

type Json = Record<string, unknown>;
const ctx = contexte();
/** Un renvoi complet de motif `motif`, sans approbation (une remise n'en porte pas). */
const sansApprobation = (motif: string): Json => {
  const { approbation: _a, ...corps } = corpsComplet({ motif });
  return corps;
};

describe('CORPS-8 : le corps et l’enveloppe en accord, sinon 400 desaccord', () => {
  it('CORPS-8 : un autre type, une autre source, un autre départ, une autre arrivée', async () => {
    const cas: [string, Json, Json][] = [
      ['lot', corpsComplet(), {}],
      ['complet', corpsLot(), {}],
      ['lot', corpsLot({ source: 'deux' }), {}],
      ['lot', corpsLot(), { base: { numero: 3, empreinte: BASE.empreinte } }],
      ['lot', corpsLot(), { base: { numero: 4, empreinte: 'c'.repeat(64) } }],
      ['complet', corpsComplet(), { apres: { numero: 6, empreinte: APRES.empreinte } }],
      ['complet', corpsComplet(), { apres: { numero: 5, empreinte: 'c'.repeat(64) } }],
    ];
    for (const [action, corps, env] of cas) expect([action, env, issue(await recevoir(avecCorps(action, corps, env), action, ctx))]).toEqual([action, env, '400 desaccord']);
  });

  it('CORPS-8 : une enveloppe retour et un corps remise, l’inverse ; le motif égal passe', async () => {
    const env = (motif: string): Json => ({ motif, approbationId: undefined });
    expect(issue(await recevoir(avecCorps('complet', sansApprobation('remise'), env('retour')), 'complet', ctx))).toBe('400 desaccord');
    expect(issue(await recevoir(avecCorps('complet', sansApprobation('retour'), env('remise')), 'complet', ctx))).toBe('400 desaccord');
    expect(issue(await recevoir(avecCorps('complet', sansApprobation('remise'), env('remise')), 'complet', ctx))).toBe('ok');
    expect(issue(await recevoir(avecCorps('complet', corpsComplet({ motif: 'migration' }), { motif: 'migration' }), 'complet', ctx))).toBe('ok');
  });

  it('CORPS-8 : deux approbationId différents, une approbation d’un seul côté, une remise avec une approbation', async () => {
    const autre = 'QrStUvWxYzAbCdEfGhIj_A';
    expect(issue(await recevoir(avecCorps('lot', corpsLot({ approbation: approbation({ approbationId: autre }) })), 'lot', ctx))).toBe('400 desaccord');
    expect(issue(await recevoir(avecCorps('lot', corpsLot(), { approbationId: undefined }), 'lot', ctx))).toBe('400 desaccord');
    const { approbation: _a, ...sans } = corpsLot();
    expect(issue(await recevoir(avecCorps('lot', sans), 'lot', ctx))).toBe('400 desaccord');
    const remise = await recevoir(avecCorps('complet', corpsComplet({ motif: 'remise' }), { motif: 'remise', approbationId: undefined }), 'complet', ctx);
    expect(issue(remise)).toBe('400 desaccord');
    expect(issue(await recevoir(avecCorps('lot', corpsLot()), 'lot', ctx))).toBe('ok');
    expect(APPRO).not.toBe(autre);
  });
});

describe('CORPS-9 : l’approbation au schéma strict', () => {
  it('CORPS-9 : le sans millisecondes, methode web, lotSha256 de 63, resume de 1 001, un champ en plus, un id non canonique : 400 schema', async () => {
    const cas: Json[] = [
      { le: '2026-11-17T11:00:00Z' }, { methode: 'web' }, { lotSha256: 'c'.repeat(63) }, { resume: 'r'.repeat(1001) }, { resume: '' },
      { plus: 1 }, { approbationId: 'ZyXwVuTsRqPoNmLkJiHg_B' }, { base: { numero: 4 } },
    ];
    for (const plus of cas) {
      const r = await recevoir(avecCorps('lot', corpsLot({ approbation: approbation(plus) }), { approbationId: APPRO }), 'lot', ctx);
      expect([plus, issue(r)]).toEqual([plus, '400 schema']);
      expect(((r as Refus).champs.detail as string[]).every((l) => l.startsWith('approbation'))).toBe(true);
    }
    expect(issue(await recevoir(avecCorps('lot', corpsLot({ approbation: approbation({ resume: 'r'.repeat(1000), methode: 'poste' }) })), 'lot', ctx))).toBe('ok');
  });

  it('CORPS-9 : absente d’un lot et de l’enveloppe, elle passe le guichet (le refus est à l’étape 4 bis)', async () => {
    const { approbation: _a, ...sans } = corpsLot();
    expect(issue(await recevoir(avecCorps('lot', sans, { approbationId: undefined }), 'lot', ctx))).toBe('ok');
    const { approbation: _b, ...complet } = corpsComplet();
    expect(issue(await recevoir(avecCorps('complet', complet, { approbationId: undefined }), 'complet', ctx))).toBe('ok');
  });

  it('CORPS-9 : vingt lieux au plus dans le détail', async () => {
    const changements = Array.from({ length: 30 }, (_, i) => ({ table: 'oeuvres', op: 'poser', donnees: { id: `o${String(i).padStart(2, '0')}`, title: 'Secret' } }));
    const trente = await recevoir(avecCorps('lot', corpsLot({ changements })), 'lot', ctx);
    expect(((trente as Refus).champs.detail as string[]).length).toBe(20);
  });
});

/** Le refus, lu « statut code », et son détail. */
const detail = async (corps: Json): Promise<[string, unknown]> => {
  const r = await recevoir(avecCorps('lot', corps), 'lot', ctx);
  return [issue(r), r instanceof Refus ? r.champs.detail : undefined];
};

describe('D58 : le détail du schéma dit les lieux, jamais les valeurs (revue 1 de 07-1, M1, f1, f2)', () => {
  it('D58-1 : un lot juste, sauf apres.numero à 9 : (corps), sans le 9', async () => {
    expect(await detail(corpsLot({ apres: { numero: 9, empreinte: APRES.empreinte } }))).toEqual(['400 schema', ['(corps)']]);
  });

  it('D58-2 : un type « Secret » : (corps)', async () => {
    expect(await detail(corpsLot({ type: 'Secret' }))).toEqual(['400 schema', ['(corps)']]);
  });

  it('D58-3 : un champ inconnu « Secret » à la racine : (racine)', async () => {
    expect(await detail(corpsLot({ Secret: 1 }))).toEqual(['400 schema', ['(racine)']]);
  });

  it('D58-4 : un « : » dans une valeur ne fait pas entrer la valeur dans le détail', async () => {
    expect(await detail(corpsLot({ type: 'x : FUITE' }))).toEqual(['400 schema', ['(corps)']]);
  });

  it('D58-5 : une clé de 100 000 caractères : le lieu coupé à 128 caractères', async () => {
    const changements = [{ table: 'oeuvres', op: 'retirer', cle: 'b' }, { table: 'oeuvres', op: 'retirer', cle: 'a'.repeat(100_000) }];
    expect(await detail(corpsLot({ changements }))).toEqual(['400 schema', [`changement 1 (oeuvres ${'a'.repeat(105)}…`]]);
  });
});

describe('M2 : la liste des motifs d’un renvoi complet, la même pour l’enveloppe et le corps (revue 1 de 07-1)', () => {
  it('M2 : retour, remise, migration et premiere passent les deux ; restauration est refusée de chaque côté', async () => {
    for (const motif of ['retour', 'migration', 'premiere']) {
      expect([motif, issue(await recevoir(avecCorps('complet', corpsComplet({ motif }), { motif }), 'complet', ctx))]).toEqual([motif, 'ok']);
    }
    expect(issue(await recevoir(avecCorps('complet', sansApprobation('remise'), { motif: 'remise', approbationId: undefined }), 'complet', ctx))).toBe('ok');
    expect(issue(await recevoir(avecCorps('complet', corpsComplet(), { motif: 'restauration' }), 'complet', ctx))).toBe('400 enveloppe-schema');
    expect(issue(await recevoir(avecCorps('complet', corpsComplet({ motif: 'restauration' })), 'complet', ctx))).toBe('400 schema');
  });
});

describe('CORPS-10 : des événements seulement sous une clé de remise', () => {
  const evenements = [{ rang: 0, type: 'retirerEpisode', guid: 'e9' }];

  it('CORPS-10 : non vides sous la clé du poste : 400 evenements-interdits ; vides : passent ; sous la clé de venus : passent', async () => {
    expect(issue(await recevoir(avecCorps('lot', corpsLot({ evenements }), { cleId: POSTE }, 'gzip', POSTE), 'lot', ctx))).toBe('400 evenements-interdits');
    expect(issue(await recevoir(avecCorps('lot', corpsLot(), { cleId: POSTE }, 'gzip', POSTE), 'lot', ctx))).toBe('ok');
    expect(issue(await recevoir(avecCorps('lot', corpsLot({ evenements }), { cleId: VENUS }), 'lot', ctx))).toBe('ok');
  });
});
