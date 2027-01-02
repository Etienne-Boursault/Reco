/**
 * L'enveloppe et le sceau partagés (`src/lib/catalog/enveloppe.ts`, PR07-D3),
 * et ce que 07-1 ajoute au noyau : l'option de profondeur de `canonique`
 * (D5), la forme et la canonicité de l'identifiant d'envoi (D47), les
 * schémas du corps pour un modèle donné et l'approbation (D41, D8), et le
 * champ `trop` de `decompresserBorne` (D19). SCEAU-4 joue le vecteur 1 de la
 * RFC 8032, écrit en dur : un attendu indépendant de `sceller` (F6).
 */
import { Buffer } from 'node:buffer';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonique, ErreurCanonique, verifierCorps } from '../../src/lib/catalog/canonique.ts';
import { ErreurSceau, sceller, verifierSceau } from '../../src/lib/catalog/enveloppe.ts';
import { decompresserBorne } from '../../src/lib/catalog/exportComplet.ts';
import { envoiIdCanonique, FORMATS } from '../../src/lib/catalog/formes.ts';
import { compresser } from '../../src/lib/catalog/plafonds.ts';
import { modeleDe, problemesDuCorps, problemesDuCorpsRecu, schemasDuCorps, SCHEMA_COMPLET, SCHEMA_LOT } from '../../src/lib/catalog/schemaEnvoi.ts';

const RFC_PUBLIQUE = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const RFC_SIGNATURE = 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b';
const VIDE = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const ENV_ETAT = {
  v: 1, action: 'etat', source: 'un-bon-moment', envoiId: 'AbCdEfGhIjKlMnOpQrSt_w', emisLe: '2026-11-18T12:00:00.000Z', cleId: 'k',
  corps: { octets: 0, sha256: VIDE, encodage: 'brut' },
};
const ENV_LOT = {
  cleId: 'k', v: 1, motif: 'publication', action: 'lot', source: 'un-bon-moment', envoiId: 'ZyXwVuTsRqPoNmLkJiHg_A', emisLe: '2026-11-18T12:00:00.000Z',
  corps: { sha256: 'c'.repeat(64), octets: 2, encodage: 'gzip' }, base: { numero: 4, empreinte: 'a'.repeat(64) }, apres: { numero: 5, empreinte: 'b'.repeat(64) },
};
// PR10-D2 (24/11/2026) : le dépôt d'une vignette, nommée par le SHA-256 de ses octets.
const ENV_VIGNETTE = { ...ENV_ETAT, action: 'vignette', nom: 'd'.repeat(64), corps: { octets: 10, sha256: 'd'.repeat(64), encodage: 'brut' } };

describe('SCEAU-4 : le sceau Ed25519', () => {
  it('SCEAU-4 : le vecteur 1 de la RFC 8032 (message vide) est vérifié par verifierSceau', () => {
    const cle = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(RFC_PUBLIQUE, 'hex').toString('base64url') }, format: 'jwk' });
    const sceau = `rfc:${Buffer.from(RFC_SIGNATURE, 'hex').toString('base64url')}`;
    expect(verifierSceau(Buffer.alloc(0), sceau, 'rfc', new Map([['rfc', cle]]))).toBeUndefined();
    expect(verifierSceau(Buffer.from([0]), sceau, 'rfc', new Map([['rfc', cle]]))).toBe('sceau');
  });

  // PR-07v-1 (V1-16) : trois enveloppes complètes (quatre avec la vignette de PR-10, cinq avec les listes de PR-LISTES),
  // que `sceller` durci accepte ; les clés du lot dans le désordre.
  it('SCEAU-4 : sceller puis verifierSceau, sur trois enveloppes complètes ; le sceau porte sur les octets canoniques', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const cles = new Map([['k', publicKey]]);
    const listes = { ...ENV_ETAT, action: 'listes', corps: { octets: 2, sha256: 'd'.repeat(64), encodage: 'brut' } };
    for (const env of [ENV_ETAT, { ...ENV_ETAT, action: 'journal', depuis: 3 }, ENV_LOT, ENV_VIGNETTE, listes]) {
      const { enveloppe, sceau } = sceller(env, privateKey);
      const octets = Buffer.from(enveloppe, 'base64url');
      expect(octets.toString('utf8')).toBe(canonique(env));
      expect(sceau.startsWith('k:')).toBe(true);
      expect(verify(null, octets, publicKey, Buffer.from(sceau.slice(2), 'base64url'))).toBe(true);
      expect(verifierSceau(octets, sceau, 'k', cles)).toBeUndefined();
    }
    // L'attendu écrit en dur : les clés rangées, sans espace (F6).
    expect(Buffer.from(sceller(ENV_LOT, privateKey).enveloppe, 'base64url').toString('utf8').slice(0, 53)).toBe('{"action":"lot","apres":{"empreinte":"bbbbbbbbbbbbbbb');
  });
});

describe('CLIENT-4 (PR-07v-1, PR07v-D11, f4 de la revue 1 de 07-1) : sceller juge l’enveloppe avant de signer', () => {
  // Une clé qui ne signe pas : si `sceller` signait d'abord, l'erreur serait celle de `crypto`.
  const pasUneCle = {} as KeyObject;
  const cas: [string, Record<string, unknown> & { cleId: string }, string][] = [
    ['sans envoiId', { ...ENV_ETAT, envoiId: undefined }, 'sceller : l’enveloppe n’a pas la structure de l’action etat'],
    ['un emisLe sans millisecondes', { ...ENV_ETAT, emisLe: '2026-11-18T12:00:00Z' }, 'sceller : un champ de l’enveloppe n’a pas sa forme (action etat)'],
    ['un envoiId non canonique', { ...ENV_LOT, envoiId: 'AbCdEfGhIjKlMnOpQrSt_x' }, 'sceller : un champ de l’enveloppe n’a pas sa forme (action lot)'],
    ['un champ en plus', { ...ENV_ETAT, depuis: 1 }, 'sceller : l’enveloppe n’a pas la structure de l’action etat'],
    ['une action inconnue', { ...ENV_ETAT, action: 'vignettes' }, 'sceller : l’action de l’enveloppe est inconnue'],
    ['une vignette sans nom (PR10-D2)', { ...ENV_VIGNETTE, nom: undefined }, 'sceller : l’enveloppe n’a pas la structure de l’action vignette'],
    ['une vignette dont le nom n’est pas le SHA-256 du corps (PR10-D2)', { ...ENV_VIGNETTE, nom: 'e'.repeat(64) }, 'sceller : un champ de l’enveloppe n’a pas sa forme (action vignette)'],
    ['une vignette dont le nom et le SHA-256 ne sont pas 64 hexadécimaux (PR10-D2)', { ...ENV_VIGNETTE, nom: 'yt-abc', corps: { ...ENV_VIGNETTE.corps, sha256: 'yt-abc' } }, 'sceller : un champ de l’enveloppe n’a pas sa forme (action vignette)'],
  ];
  it.each(cas)('CLIENT-4 : %s : sceller lève avant de signer', (_nom, env, message) => {
    expect(() => sceller(JSON.parse(JSON.stringify(env)) as typeof env, pasUneCle)).toThrow(new ErreurSceau(message));
  });

  it('CLIENT-4 (R-14) : une clé facultative posée à undefined : ErreurSceau, et non l’ErreurCanonique de canonique', () => {
    expect(() => sceller({ ...ENV_LOT, approbationId: undefined }, pasUneCle)).toThrow(new ErreurSceau('sceller : un champ de l’enveloppe vaut undefined (action lot)'));
  });
});

describe('D5 : la profondeur de canonique, une option', () => {
  it('D5 : profondeurMax 4 refuse cinq niveaux, accepte quatre ; 32 par défaut', () => {
    const quatre = { a: { b: { c: { d: 1 } } } };
    const cinq = { a: quatre };
    expect(canonique(quatre, { profondeurMax: 4 })).toBe('{"a":{"b":{"c":{"d":1}}}}');
    expect(() => canonique(cinq, { profondeurMax: 4 })).toThrow(ErreurCanonique);
    expect(canonique(cinq)).toBe('{"a":{"a":{"b":{"c":{"d":1}}}}}');
    expect(() => verifierCorps(Buffer.from(canonique(cinq)), { profondeurMax: 4 })).toThrow('PROFONDEUR');
    expect(verifierCorps(Buffer.from(canonique(quatre)), { profondeurMax: 4 })).toEqual(quatre);
  });
});

describe('D47 : la forme et la canonicité de l’identifiant d’envoi', () => {
  it('D47 : 22 caractères base64url ; canonique si le dernier est A, Q, g ou w', () => {
    expect(['AbCdEfGhIjKlMnOpQrSt_-', 'AbCdEfGhIjKlMnOpQrSt_w'].map((id) => FORMATS.envoi.test(id))).toEqual([true, true]);
    expect(['AbCdEfGhIjKlMnOpQrSt_', 'AbCdEfGhIjKlMnOpQrSt_ww', 'AbCdEfGhIjKlMnOpQrSt+w', 'AbCdEfGhIjKlMnOpQrSt_w\n'].map((id) => FORMATS.envoi.test(id))).toEqual([false, false, false, false]);
    const fins = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'.split('');
    expect(fins.filter((c) => envoiIdCanonique(`AbCdEfGhIjKlMnOpQrSt_${c}`))).toEqual(['A', 'Q', 'g', 'w']);
    expect(envoiIdCanonique('AbCdEfGhIjKlMnOpQrStw')).toBe(false);
  });
});

describe('D41 et D8 : les schémas du corps pour un modèle, l’approbation à part', () => {
  const lot = { v: 1, type: 'lot', modele: 3, source: 'un', base: { numero: 1, empreinte: 'a'.repeat(64) }, apres: { numero: 2, empreinte: 'b'.repeat(64) }, changements: [], evenements: [], resume: { ajouts: 0, modifications: 0, retraits: 0 } };

  it('D41 : schemasDuCorps(3) admet le modèle 3 ; SCHEMA_LOT et SCHEMA_COMPLET restent ceux du modèle 2', () => {
    expect(schemasDuCorps(3).lot.safeParse(lot).success).toBe(true);
    expect(SCHEMA_LOT.safeParse(lot).success).toBe(false);
    expect(SCHEMA_LOT.safeParse({ ...lot, modele: 2 }).success).toBe(true);
    expect(schemasDuCorps(2).complet).toBe(SCHEMA_COMPLET);
    expect(problemesDuCorps(lot, 3)).toEqual([]);
    expect(problemesDuCorps(lot)).toEqual(['modele : Invalid input: expected 2']);
  });

  it('D8 : problemesDuCorpsRecu retire l’approbation, juge le reste, puis l’approbation à son schéma', () => {
    const approbation = { approbationId: 'ZyXwVuTsRqPoNmLkJiHg_A', le: '2026-11-17T11:00:00.000Z', methode: 'cli', base: lot.base, apres: lot.apres, lotSha256: 'c'.repeat(64), resume: 'x' };
    expect(problemesDuCorpsRecu({ ...lot, approbation }, 3)).toEqual([]);
    expect(problemesDuCorpsRecu({ ...lot, approbation: { ...approbation, methode: 'web' } }, 3)).toEqual([expect.stringMatching(/^approbation\.methode : /)]);
    expect(problemesDuCorpsRecu({ ...lot, approbation: [] }, 3)).toEqual([expect.stringMatching(/^approbation : /)]);
    expect(problemesDuCorpsRecu('x', 3)).toEqual(['type d’envoi inconnu « undefined »']);
  });

  it('D6 : modeleDe rend un entier sûr, sinon rien', () => {
    expect([{ modele: 2 }, { modele: '1' }, { modele: 2 ** 53 }, { modele: 1.5 }, [], null].map(modeleDe)).toEqual([2, undefined, undefined, undefined, undefined, undefined]);
  });
});

describe('D19 : decompresserBorne distingue la borne d’un gzip faux', () => {
  it('D19 : « trop » seulement à la borne', () => {
    expect(decompresserBorne(compresser(Buffer.alloc(100)), 10).trop).toBe(true);
    expect(decompresserBorne(Buffer.from('pas du gzip'), 10).trop).toBeUndefined();
    expect(decompresserBorne(compresser(Buffer.alloc(10)), 10).octets?.length).toBe(10);
  });
});
