/**
 * Le guichet, étapes 1 à 5 de `03` § 3.3 (plan PR-07 § 4.1.1, § 5.1) :
 * SCEAU-1 à SCEAU-3, ENVL-1 à ENVL-4, CORPS-1, CORPS-11 et PLAF-1, sur
 * `controlerRequete` et une requête simulée. Les enveloppes sont scellées par
 * `crypto.sign` dans les aides, jamais par `sceller` (F6).
 */
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { canonique } from '../../../src/lib/catalog/canonique.ts';
import { controlerRequete, limitesDepuis } from '../../../src/server/publication/guichet.ts';
import { Refus } from '../../../src/server/publication/refus.ts';
import { creerRythme } from '../../../src/server/publication/rythme.ts';
import { IMAGE_MAX } from '../../../src/lib/catalog/plafonds.ts';
import { APPRO, contexte, corpsLot, ENVOI, enveloppe, issue, MAINTENANT, octetsDe, POSTE, requete, sceau, scellee, sha256, texte, VENUS } from './aidesGuichet.ts';

type Json = Record<string, unknown>;
const lot = octetsDe(corpsLot());

describe('SCEAU : le sceau Ed25519 sur les octets exacts de l’enveloppe', () => {
  it('SCEAU-1 : une enveloppe scellée par crypto.sign passe ; un octet changé, le sceau gardé : 401 sceau', async () => {
    const r = await controlerRequete(scellee('lot', { corps: lot }), 'lot', contexte());
    expect(issue(r)).toBe('ok');
    const octets = Buffer.from(canonique(enveloppe('etat')), 'utf8');
    const change = Buffer.from(canonique(enveloppe('etat', undefined, { source: 'deux' })), 'utf8');
    const req = requete({ 'x-reco-enveloppe': change.toString('base64url'), 'x-reco-sceau': sceau(octets, VENUS), 'content-length': '0' });
    const refus = await controlerRequete(req, 'etat', contexte());
    expect(issue(refus)).toBe('401 sceau');
    expect((refus as Refus).scelle).toBe(false);
  });

  it('SCEAU-1 : le sceau porte sur les octets décodés, pas sur le texte base64url de l’en-tête', async () => {
    const octets = Buffer.from(canonique(enveloppe('etat')), 'utf8');
    const t = octets.toString('base64url');
    const req = requete({ 'x-reco-enveloppe': t, 'x-reco-sceau': sceau(Buffer.from(t, 'utf8'), VENUS), 'content-length': '0' });
    expect(issue(await controlerRequete(req, 'etat', contexte()))).toBe('401 sceau');
  });

  it('SCEAU-2 : une clé inconnue, une clé retirée de la liste : 401 cle-inconnue', async () => {
    const inconnue = enveloppe('etat', undefined, { cleId: 'inconnue' });
    expect(issue(await controlerRequete(scellee('etat', { env: inconnue, cle: 'inconnue' }), 'etat', contexte()))).toBe('401 cle-inconnue');
    const sansPoste = contexte({ cles: new Map([[VENUS, contexte().cles.get(VENUS) as never]]) });
    const poste = enveloppe('etat', undefined, { cleId: POSTE });
    expect(issue(await controlerRequete(scellee('etat', { env: poste, cle: POSTE }), 'etat', sansPoste))).toBe('401 cle-inconnue');
    expect(issue(await controlerRequete(scellee('etat', { env: poste, cle: POSTE }), 'etat', contexte()))).toBe('ok');
  });

  it('SCEAU-3 : le cleId du sceau diffère de celui de l’enveloppe, signature juste pour la clé du sceau : 401 sceau', async () => {
    const env = enveloppe('etat', undefined, { cleId: VENUS });
    const octets = Buffer.from(canonique(env), 'utf8');
    const req = requete({ 'x-reco-enveloppe': octets.toString('base64url'), 'x-reco-sceau': sceau(octets, POSTE), 'content-length': '0' });
    expect(issue(await controlerRequete(req, 'etat', contexte()))).toBe('401 sceau');
  });

  it('SCEAU : un sceau mal formé ou doublé : 401 sceau', async () => {
    const octets = Buffer.from(canonique(enveloppe('etat')), 'utf8');
    const t = octets.toString('base64url');
    const bon = sceau(octets, VENUS);
    for (const s of [undefined, [bon, bon], `${VENUS}`, `${bon}A`, `${bon.slice(0, -1)}B`, `:${bon.split(':')[1]}`]) {
      expect(issue(await controlerRequete(requete({ 'x-reco-enveloppe': t, 'x-reco-sceau': s, 'content-length': '0' }), 'etat', contexte()))).toBe('401 sceau');
    }
  });
});

describe('ENVL : l’enveloppe, sa lecture et sa structure', () => {
  const avecEnTete = (t: string | string[] | undefined): ReturnType<typeof requete> => requete({ 'x-reco-enveloppe': t, 'x-reco-sceau': 'x:y', 'content-length': '0' });
  const t = texte(enveloppe('etat'));

  it('ENVL-1 : absente, trop longue, non base64url, doublée, en UTF-16, non canonique, trop profonde : 400, chacun son code', async () => {
    const cas: [string | string[] | undefined, string][] = [
      [undefined, '400 enveloppe-illisible'],
      ['A'.repeat(4097), '400 enveloppe-illisible'],
      [`${t.slice(0, 10)}+${t.slice(11)}`, '400 enveloppe-illisible'],
      [`${t}=`, '400 enveloppe-illisible'],
      [`${t.slice(0, 10)} ${t.slice(10)}`, '400 enveloppe-illisible'],
      [[t, t], '400 enveloppe-illisible'],
      [`${t}, ${t}`, '400 enveloppe-illisible'],
      [Buffer.from(canonique(enveloppe('etat')), 'utf16le').toString('base64url'), '400 enveloppe-illisible'],
      [Buffer.from('{"v": 1}', 'utf8').toString('base64url'), '400 enveloppe-non-canonique'],
      [Buffer.from('{"v":1,"v":1}', 'utf8').toString('base64url'), '400 enveloppe-non-canonique'],
      [texte({ a: { b: { c: { d: { e: 1 } } } } }), '400 enveloppe-profonde'],
      [texte({ a: { b: { c: { d: 1 } } } }), '400 enveloppe-schema'],
    ];
    for (const [entete, attendu] of cas) expect([entete, issue(await controlerRequete(avecEnTete(entete), 'etat', contexte()))]).toEqual([entete, attendu]);
  });

  it('ENVL-1 : un texte base64url dont les bits de fin ne sont pas nuls n’est pas lu', async () => {
    const octets = Buffer.from(canonique(enveloppe('etat')), 'utf8');
    const juste = octets.toString('base64url');
    expect(juste.length % 4).not.toBe(0);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const autre = alphabet[alphabet.indexOf(juste.at(-1) as string) + 1];
    expect(Buffer.from(juste.slice(0, -1) + autre, 'base64url').equals(octets)).toBe(true);
    expect(issue(await controlerRequete(avecEnTete(juste.slice(0, -1) + autre), 'etat', contexte()))).toBe('400 enveloppe-illisible');
  });

  it('ENVL-1 : l’espace insérée qu’un décodage permissif ignorerait rend l’enveloppe illisible, même scellée', async () => {
    const octets = Buffer.from(canonique(enveloppe('etat')), 'utf8');
    const t2 = octets.toString('base64url');
    const req = requete({ 'x-reco-enveloppe': `${t2.slice(0, 8)} ${t2.slice(8)}`, 'x-reco-sceau': sceau(octets, VENUS), 'content-length': '0' });
    expect(issue(await controlerRequete(req, 'etat', contexte()))).toBe('400 enveloppe-illisible');
  });

  it('ENVL-2 : chaque champ exigé retiré, chaque champ interdit ajouté, un type faux : 400 enveloppe-schema, non scellé', async () => {
    const exiges: Record<string, string[]> = {
      lot: ['v', 'action', 'source', 'envoiId', 'emisLe', 'cleId', 'corps', 'base', 'apres', 'motif'],
      complet: ['v', 'action', 'source', 'envoiId', 'emisLe', 'cleId', 'corps', 'base', 'apres', 'motif'],
      etat: ['v', 'action', 'source', 'envoiId', 'emisLe', 'cleId', 'corps'],
      export: ['v', 'action', 'source', 'envoiId', 'emisLe', 'cleId', 'corps'],
      journal: ['v', 'action', 'source', 'envoiId', 'emisLe', 'cleId', 'corps', 'depuis'],
    };
    const interdits: Record<string, Json> = {
      lot: { nom: 'x', depuis: 1 },
      complet: { nom: 'x', depuis: 1 },
      etat: { base: { numero: 1, empreinte: 'a' }, apres: { numero: 1, empreinte: 'a' }, motif: 'retour', approbationId: APPRO, nom: 'x', depuis: 1 },
      export: { motif: 'retour', approbationId: APPRO, nom: 'x', depuis: 1 },
      journal: { base: { numero: 1, empreinte: 'a' }, motif: 'retour', approbationId: APPRO, nom: 'x' },
    };
    const refuse = async (action: string, env: Json): Promise<void> => {
      const r = await controlerRequete(scellee(action, { env }), action, contexte());
      expect([action, env, issue(r), (r as Refus).scelle]).toEqual([action, env, '400 enveloppe-schema', false]);
    };
    for (const [action, champs] of Object.entries(exiges)) {
      for (const champ of champs.filter((c) => c !== 'action')) {
        const { [champ]: _retire, ...env } = enveloppe(action);
        await refuse(action, env);
      }
      for (const [champ, valeur] of Object.entries(interdits[action])) await refuse(action, enveloppe(action, undefined, { [champ]: valeur }));
    }
    const autres: [string, Json][] = [
      ['journal', { depuis: '4' }], ['journal', { depuis: -1 }], ['journal', { depuis: null }], ['etat', { envoiId: 12 }],
      ['etat', { v: 2 }], ['etat', { corps: { octets: 0, sha256: 'x', encodage: 'zstd' } }], ['etat', { corps: { octets: -1, sha256: 'x', encodage: 'brut' } }],
      ['etat', { corps: { octets: 0, sha256: 'x', encodage: 'brut', plus: 1 } }], ['lot', { motif: 'retour' }], ['complet', { motif: 'publication' }],
      ['complet', { motif: 'remise' }], ['lot', { base: { numero: 4 } }], ['etat', { inconnu: 1 }],
    ];
    for (const [action, plus] of autres) await refuse(action, enveloppe(action, undefined, plus));
    expect((await controlerRequete(requete({ 'x-reco-enveloppe': texte([1]), 'content-length': '0' }), 'etat', contexte())) instanceof Refus).toBe(true);
    expect(issue(await controlerRequete(requete({ 'x-reco-enveloppe': texte([1]), 'content-length': '0' }), 'etat', contexte()))).toBe('400 enveloppe-schema');
  });

  it('ENVL-2 : une remise sans approbationId passe la structure ; l’action de l’enveloppe diffère du chemin : 400 desaccord ; une action inconnue : 404', async () => {
    const { approbationId: _a, ...remise } = enveloppe('complet', lot, { motif: 'remise' });
    expect(issue(await controlerRequete(scellee('complet', { env: remise, corps: lot }), 'complet', contexte()))).toBe('ok');
    expect(issue(await controlerRequete(scellee('etat', { env: enveloppe('export') }), 'etat', contexte()))).toBe('400 desaccord');
    for (const action of ['vignettes', 'lot/x', '', 'constructor']) {
      const r = await controlerRequete(requete({}), action, contexte());
      expect([action, issue(r)]).toEqual([action, '404 inconnue']);
    }
  });

  it('ENVL-3 : emisLe à ±4 min passe, à ±6 min 401 fenetre, à ±5 min exactement passe ; sans millisecondes 400 formats', async () => {
    const decale = (ms: number): string => new Date(MAINTENANT + ms).toISOString();
    const cas: [string, string][] = [
      [decale(4 * 60_000), 'ok'], [decale(-4 * 60_000), 'ok'], [decale(6 * 60_000), '401 fenetre'], [decale(-6 * 60_000), '401 fenetre'],
      [decale(5 * 60_000), 'ok'], [decale(-5 * 60_000), 'ok'], [decale(5 * 60_000 + 1), '401 fenetre'], [decale(-5 * 60_000 - 1), '401 fenetre'],
      ['2026-11-17T12:00:00Z', '400 formats'], ['2026-11-17', '400 formats'],
    ];
    for (const [emisLe, attendu] of cas) {
      const r = await controlerRequete(scellee('etat', { env: enveloppe('etat', undefined, { emisLe }) }), 'etat', contexte());
      expect([emisLe, issue(r)]).toEqual([emisLe, attendu]);
      if (r instanceof Refus) expect(r.scelle).toBe(true);
    }
  });

  it('ENVL-4 : les expressions, chacune 400 formats ; un identifiant canonique passe', async () => {
    const cas: [string, Json, string][] = [
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrStw' }, '400 formats'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt_ww' }, '400 formats'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt_-' }, '400 formats'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt_B' }, '400 formats'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt+w' }, '400 formats'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt_w' }, 'ok'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt_A' }, 'ok'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt_Q' }, 'ok'],
      ['etat', { envoiId: 'AbCdEfGhIjKlMnOpQrSt_g' }, 'ok'],
      ['lot', { approbationId: 'ZyXwVuTsRqPoNmLkJiHg_B' }, '400 formats'],
      ['lot', { base: { numero: 4, empreinte: 'A'.repeat(64) } }, '400 formats'],
      ['lot', { apres: { numero: 5, empreinte: 'b'.repeat(63) } }, '400 formats'],
      ['etat', { corps: { octets: 0, sha256: 'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855', encodage: 'brut' } }, '400 formats'],
      ['etat', { source: 'Un-Bon-Moment' }, '400 formats'],
      ['etat', { source: 'a'.repeat(65) }, '400 formats'],
    ];
    for (const [action, plus, attendu] of cas) {
      const corps = action === 'lot' ? lot : undefined;
      const env = enveloppe(action, corps, plus);
      const r = await controlerRequete(scellee(action, { env, corps }), action, contexte());
      expect([plus, issue(r)]).toEqual([plus, attendu]);
    }
  });
});

describe('CORPS-1 et CORPS-11 : la longueur et la remise, avant de lire le corps', () => {
  it('CORPS-1 : Content-Length absent 411, mal formé 400, au-delà de la limite 413 sans rien lire, autre que corps.octets 400', async () => {
    const cas: [string | string[] | undefined, string][] = [
      [undefined, '411 longueur-requise'], [[String(lot.length), String(lot.length)], '400 longueur'], [`${lot.length}, ${lot.length}`, '400 longueur'],
      ['-5', '400 longueur'], ['+5', '400 longueur'], ['05', '400 longueur'], ['', '400 longueur'], ['1e3', '400 longueur'],
      [String(lot.length + 1), '400 longueur'], ['9007199254740993', '400 longueur'],
    ];
    for (const [longueur, attendu] of cas) {
      const req = scellee('lot', { corps: lot, entetes: { 'content-length': longueur } });
      const r = await controlerRequete(req, 'lot', contexte());
      expect([longueur, issue(r), req.lus]).toEqual([longueur, attendu, 0]);
      expect((r as Refus).fermer).toBe(true);
    }
    const petit = contexte({ limites: { compresse: lot.length - 1, decompresse: 1000 } });
    const req = scellee('lot', { corps: lot });
    const r = await controlerRequete(req, 'lot', petit);
    expect([issue(r), (r as Refus).champs, (r as Refus).fermer, req.lus]).toEqual(['413 trop-gros', { limite: lot.length - 1 }, true, 0]);
    expect(issue(await controlerRequete(scellee('etat', { entetes: { 'content-length': undefined } }), 'etat', contexte()))).toBe('411 longueur-requise');
    expect(issue(await controlerRequete(scellee('etat', { entetes: { 'content-length': '05' } }), 'etat', contexte()))).toBe('400 longueur');
  });

  it('CORPS-11 : une remise scellée par la clé du poste : 403, le corps jamais lu ; par la clé de venus : passe', async () => {
    const remise = (cleId: string): Json => {
      const { approbationId: _a, ...env } = enveloppe('complet', lot, { motif: 'remise', cleId });
      return env;
    };
    const poste = scellee('complet', { env: remise(POSTE), cle: POSTE, corps: lot });
    const r = await controlerRequete(poste, 'complet', contexte());
    expect([issue(r), (r as Refus).fermer, (r as Refus).scelle, poste.lus]).toEqual(['403 remise-refusee', true, true, 0]);
    const venus = scellee('complet', { env: remise(VENUS), corps: lot });
    expect(issue(await controlerRequete(venus, 'complet', contexte()))).toBe('ok');
    expect(venus.lus).toBe(lot.length);
    const retour = scellee('complet', { env: enveloppe('complet', lot, { cleId: POSTE }), cle: POSTE, corps: lot });
    expect(issue(await controlerRequete(retour, 'complet', contexte()))).toBe('ok');
  });

  it('CORPS-11 : la remise (2 ter) se juge avant les expressions et la fenêtre (3) : 403, et non 401 ou 400 (revue 1, f8)', async () => {
    const remise = (plus: Json): Json => {
      const { approbationId: _a, ...env } = enveloppe('complet', lot, { motif: 'remise', cleId: POSTE, ...plus });
      return env;
    };
    const tard = scellee('complet', { env: remise({ emisLe: '2026-11-17T12:06:00.000Z' }), cle: POSTE, corps: lot });
    expect(issue(await controlerRequete(tard, 'complet', contexte()))).toBe('403 remise-refusee');
    const mal = scellee('complet', { env: remise({ envoiId: 'pas-un-identifiant' }), cle: POSTE, corps: lot });
    expect(issue(await controlerRequete(mal, 'complet', contexte()))).toBe('403 remise-refusee');
  });
});

describe('PLAF-1 : la limite appliquée vient de la mesure seule', () => {
  it('PLAF-1 : avec la mesure, 1 341 556 et 6 723 848 ; sans, 8 Mio et 32 Mio ; mal formée, les plafonds et le motif', () => {
    // PR07-D106 (PR-07-4) : la mesure lue est rendue aussi, pour la route `etat`.
    expect(limitesDepuis('335389,1680962')).toEqual({ limites: { compresse: 1_341_556, decompresse: 6_723_848 }, mesure: { compresse: 335_389, decompresse: 1_680_962 } });
    expect(limitesDepuis(undefined)).toEqual({ limites: { compresse: 8_388_608, decompresse: 33_554_432 } });
    const mal = limitesDepuis('335389');
    expect(mal.limites).toEqual({ compresse: 8_388_608, decompresse: 33_554_432 });
    expect(mal.motif).toMatch(/^RECO_PUBLICATION_MESURE mal formée/);
  });

  it('PLAF-1 : un corps de la limite plus un : 413 ; de la limite : passe la longueur', async () => {
    const { limites } = limitesDepuis('335389,1680962');
    const trop = Buffer.alloc(1_341_557, 0x20);
    const r = await controlerRequete(scellee('lot', { corps: trop }), 'lot', contexte({ limites }));
    expect([issue(r), (r as Refus).champs]).toEqual(['413 trop-gros', { limite: 1_341_556 }]);
    const juste = Buffer.alloc(1_341_556, 0x20);
    expect(issue(await controlerRequete(scellee('lot', { corps: juste }), 'lot', contexte({ limites })))).toBe('ok');
  });
});

describe('PR-07-3 : le rythme, le corps coupé, l’enveloppe des refus scellés, le motif de la mesure', () => {
  it('CONF-4 (D70) : le motif d’une mesure mal formée nomme la variable sans citer sa valeur', () => {
    const mal = limitesDepuis('335389;x');
    expect(mal.limites).toEqual({ compresse: 8_388_608, decompresse: 33_554_432 });
    expect(mal.motif).toBe('RECO_PUBLICATION_MESURE mal formée : attendu deux entiers positifs <compressé>,<décompressé> ; les plafonds s’appliquent seuls');
    expect(mal.motif).not.toContain('335389');
  });

  it('RYTHME-2 : 500 requêtes au sceau faux, puis une scellée : acceptée ; la 121ᵉ scellée : 429 rythme, scellée, avec l’enveloppe', async () => {
    const ctx = contexte({ rythme: creerRythme(() => MAINTENANT) });
    const octets = Buffer.from(canonique(enveloppe('etat')), 'utf8');
    const fausse = (): ReturnType<typeof requete> => requete({ 'x-reco-enveloppe': octets.toString('base64url'), 'x-reco-sceau': sceau(octets, POSTE, VENUS), 'content-length': '0' });
    for (let i = 0; i < 500; i++) expect(issue(await controlerRequete(fausse(), 'etat', ctx))).toBe('401 sceau');
    for (let i = 0; i < 120; i++) expect(issue(await controlerRequete(scellee('etat'), 'etat', ctx))).toBe('ok');
    const r = await controlerRequete(scellee('lot', { corps: lot }), 'lot', ctx);
    expect([issue(r), (r as Refus).scelle, (r as Refus).fermer, (r as Refus).enveloppe?.envoiId]).toEqual(['429 rythme', true, true, ENVOI]);
  });

  it('COUPE-R (D69) : un flux qui rejette au deuxième morceau (le client coupé) : 400 longueur, scellé, avec l’enveloppe', async () => {
    const req = scellee('lot', { corps: lot });
    req[Symbol.asyncIterator] = async function* coupe() {
      yield lot.subarray(0, 10);
      throw Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
    };
    const r = await controlerRequete(req, 'lot', contexte());
    expect([issue(r), (r as Refus).scelle, (r as Refus).enveloppe?.action, (r as Refus).cause]).toEqual(['400 longueur', true, 'lot', 'ECONNRESET']);
  });

  it('COUPE-R2 (D69, F4) : le code d’une erreur du flux n’est gardé que s’il a la forme d’un code ; sinon « sans code », jamais le texte reçu', async () => {
    const causes: unknown[] = [];
    for (const erreur of [Object.assign(new Error('x'), { code: 'aborted: secret' }), new Error('sans code'), null]) {
      const req = scellee('lot', { corps: lot });
      req[Symbol.asyncIterator] = async function* coupe() {
        yield lot.subarray(0, 10);
        throw erreur;
      };
      causes.push((await controlerRequete(req, 'lot', contexte()) as Refus).cause);
    }
    expect(causes).toEqual(['sans code', 'sans code', 'sans code']);
  });

  it('COUPE-R3 (D69) : une exception de la boucle elle-même (un morceau qui n’est pas des octets) n’est pas un client coupé : elle remonte', async () => {
    const req = scellee('lot', { corps: lot });
    req[Symbol.asyncIterator] = async function* pasDesOctets() {
      yield null as unknown as Buffer;
    };
    await expect(controlerRequete(req, 'lot', contexte())).rejects.toThrow(TypeError);
  });

  it('JRNL-4 (D71) : un refus scellé du guichet (401 fenetre) porte l’enveloppe ; un refus non scellé n’en porte pas', async () => {
    const tard = scellee('etat', { env: enveloppe('etat', undefined, { emisLe: '2026-11-17T12:06:00.000Z' }) });
    const r = await controlerRequete(tard, 'etat', contexte());
    expect([issue(r), (r as Refus).enveloppe?.cleId, (r as Refus).enveloppe?.envoiId]).toEqual(['401 fenetre', VENUS, ENVOI]);
    const illisible = await controlerRequete(requete({ 'x-reco-enveloppe': '!' }), 'etat', contexte());
    expect([issue(illisible), (illisible as Refus).enveloppe]).toEqual(['400 enveloppe-illisible', undefined]);
  });
});

describe('PR-10 : le dépôt d’une vignette au guichet (PR10-D2, D4, plan PR-10 § 4.1, étapes 1 à 5)', () => {
  const image = Buffer.from('\x89PNG\r\n\x1a\nune image', 'latin1');
  /** Une requête de dépôt scellée par `cle`, l'enveloppe modifiée par `plus`, le corps envoyé `envoye` (par défaut le corps annoncé). */
  const depot = (corps: Buffer, plus: Json = {}, cle = VENUS, envoye = corps): ReturnType<typeof scellee> =>
    scellee('vignette', { env: enveloppe('vignette', corps, { cleId: cle, ...plus }), cle, corps: envoye });

  it('VIGN-G1 : un dépôt de venus, nom = corps.sha256 : passe le guichet, les octets lus ; sans nom : 400 enveloppe-schema', async () => {
    const req = depot(image);
    const r = await controlerRequete(req, 'vignette', contexte());
    expect([issue(r), req.lus, (r as { octets: Buffer }).octets.equals(image)]).toEqual(['ok', image.length, true]);
    const sansNom = depot(image, { nom: undefined });
    expect([issue(await controlerRequete(sansNom, 'vignette', contexte())), sansNom.lus]).toEqual(['400 enveloppe-schema', 0]);
  });

  it('VIGN-G2 : un nom autre que corps.sha256, ou en majuscules : 400 formats, scellé, le corps non lu', async () => {
    for (const nom of ['f'.repeat(64), sha256(image).toUpperCase(), `${sha256(image)}.png`]) {
      const req = depot(image, { nom });
      const r = await controlerRequete(req, 'vignette', contexte());
      expect([nom, issue(r), (r as Refus).scelle, req.lus]).toEqual([nom, '400 formats', true, 0]);
    }
  });

  it('VIGN-G3 : encodage gzip : 400 corps-forme, scellé, la connexion fermée, le corps non lu', async () => {
    const req = depot(image, { corps: { octets: image.length, sha256: sha256(image), encodage: 'gzip' } });
    const r = await controlerRequete(req, 'vignette', contexte());
    expect([issue(r), (r as Refus).scelle, (r as Refus).fermer, req.lus]).toEqual(['400 corps-forme', true, true, 0]);
  });

  it('VIGN-G4 : le plafond est IMAGE_MAX : sous une mesure dont le quadruple est sous 1,5 Mio, 1,5 Mio passe ; IMAGE_MAX + 1 : 413, rien lu', async () => {
    const { limites } = limitesDepuis('300000,1000000');
    expect(limites.compresse).toBe(1_200_000);
    const grand = Buffer.alloc(1_572_864, 0x20);
    const req = depot(grand);
    expect([issue(await controlerRequete(req, 'vignette', contexte({ limites }))), req.lus]).toEqual(['ok', 1_572_864]);
    // Sous la mesure comme sous les plafonds de 8 Mio : la limite rendue est 2 Mio, celle des images.
    for (const ctx of [contexte({ limites }), contexte()]) {
      const trop = depot(Buffer.alloc(IMAGE_MAX + 1, 0x20));
      const r = await controlerRequete(trop, 'vignette', ctx);
      expect([issue(r), (r as Refus).champs, (r as Refus).fermer, trop.lus]).toEqual(['413 trop-gros', { limite: 2_097_152 }, true, 0]);
    }
  });

  it('VIGN-G5 : le flux qui dépasse IMAGE_MAX, Content-Length et corps.octets à IMAGE_MAX : 413 à l’étape 5, sous les plafonds de 8 Mio', async () => {
    const annonce = Buffer.alloc(IMAGE_MAX, 0x20);
    const req = depot(annonce, {}, VENUS, Buffer.alloc(IMAGE_MAX + 1, 0x20));
    const r = await controlerRequete(req, 'vignette', contexte());
    expect([issue(r), (r as Refus).champs]).toEqual(['413 trop-gros', { limite: 2_097_152 }]);
  });

  it('VIGN-G6 (D4) : un dépôt scellé par la clé du poste : 403 depot-refuse, scellé, le corps non lu, avant les formats et la fenêtre', async () => {
    for (const plus of [{}, { nom: 'f'.repeat(64) }, { emisLe: '2026-11-17T12:06:00.000Z' }]) {
      const req = depot(image, plus, POSTE);
      const r = await controlerRequete(req, 'vignette', contexte());
      expect([plus, issue(r), (r as Refus).scelle, (r as Refus).fermer, req.lus]).toEqual([plus, '403 depot-refuse', true, true, 0]);
    }
  });
});

describe('PR-LISTES : le dépôt des listes au guichet, les mêmes gardes que la vignette (L-1, L-3)', () => {
  const corps = Buffer.from('{"toutes":null}', 'utf8');
  const depot = (o: Buffer, plus: Json = {}, cle = VENUS, envoye = o): ReturnType<typeof scellee> =>
    scellee('listes', { env: enveloppe('listes', o, { cleId: cle, ...plus }), cle, corps: envoye });

  it('LIST-G1 : de venus, brut : passe le guichet, les octets lus', async () => {
    const req = depot(corps);
    const r = await controlerRequete(req, 'listes', contexte());
    expect([issue(r), req.lus, (r as { octets: Buffer }).octets.equals(corps)]).toEqual(['ok', corps.length, true]);
  });

  it('LIST-G2 : de la clé du poste : 403 depot-refuse, scellé, le corps non lu, avant les formats', async () => {
    for (const plus of [{}, { emisLe: '2026-11-17T12:06:00.000Z' }]) {
      const req = depot(corps, plus, POSTE);
      const r = await controlerRequete(req, 'listes', contexte());
      expect([plus, issue(r), (r as Refus).scelle, (r as Refus).fermer, req.lus]).toEqual([plus, '403 depot-refuse', true, true, 0]);
    }
  });

  it('LIST-G3 : encodage gzip : 400 corps-forme, le corps non lu', async () => {
    const req = depot(corps, { corps: { octets: corps.length, sha256: sha256(corps), encodage: 'gzip' } });
    const r = await controlerRequete(req, 'listes', contexte());
    expect([issue(r), (r as Refus).scelle, (r as Refus).fermer, req.lus]).toEqual(['400 corps-forme', true, true, 0]);
  });

  it('LIST-G4 : le plafond est de 256 Kio : 262 144 octets passent, un de plus 413, rien lu ; un flux plus long que son annonce : 413', async () => {
    const juste = depot(Buffer.alloc(262_144, 0x20));
    expect([issue(await controlerRequete(juste, 'listes', contexte())), juste.lus]).toEqual(['ok', 262_144]);
    const trop = depot(Buffer.alloc(262_145, 0x20));
    const r = await controlerRequete(trop, 'listes', contexte());
    expect([issue(r), (r as Refus).champs, (r as Refus).fermer, trop.lus]).toEqual(['413 trop-gros', { limite: 262_144 }, true, 0]);
    const deborde = depot(Buffer.alloc(262_144, 0x20), {}, VENUS, Buffer.alloc(262_145, 0x20));
    const s = await controlerRequete(deborde, 'listes', contexte());
    expect([issue(s), (s as Refus).champs]).toEqual(['413 trop-gros', { limite: 262_144 }]);
  });
});
