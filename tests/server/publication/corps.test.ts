/**
 * Le corps, étapes 5 et 6 de `03` § 3.3 (plan PR-07 § 4.1.1, § 5.1) :
 * CORPS-2 à CORPS-7, du flux lu par `controlerRequete` à `lireCorps`. La
 * décompression est espionnée (`decompresserBorne`) pour prouver qu'elle ne
 * vient qu'après le SHA-256.
 */
import { Buffer } from 'node:buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compresser } from '../../../src/lib/catalog/plafonds.ts';
import { lireCorps } from '../../../src/server/publication/corps.ts';
import { controlerRequete } from '../../../src/server/publication/guichet.ts';
import type { Recu } from '../../../src/server/publication/guichet.ts';
import { Refus } from '../../../src/server/publication/refus.ts';
import { avecCorps, contexte, corpsComplet, corpsLot, enveloppe, issue, octetsDe, recevoir, scellee, sha256, VIDE } from './aidesGuichet.ts';

const espion = vi.hoisted(() => ({ appels: 0, panne: false }));
vi.mock('../../../src/lib/catalog/canonique.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/lib/catalog/canonique.ts')>();
  return {
    ...vrai,
    verifierCorps: (...args: Parameters<typeof vrai.verifierCorps>) => {
      if (espion.panne) throw new TypeError('panne simulée');
      return vrai.verifierCorps(...args);
    },
  };
});
vi.mock('../../../src/lib/catalog/exportComplet.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/lib/catalog/exportComplet.ts')>();
  return {
    ...vrai,
    decompresserBorne: (...args: Parameters<typeof vrai.decompresserBorne>) => {
      espion.appels += 1;
      return vrai.decompresserBorne(...args);
    },
  };
});
beforeEach(() => {
  espion.appels = 0;
  espion.panne = false;
});

type Json = Record<string, unknown>;
const lot = octetsDe(corpsLot());

describe('CORPS-2 : le flux compté et haché, avant toute décompression', () => {
  it('CORPS-2 : un flux plus long que Content-Length est coupé à la limite plus un : 413, connexion fermée', async () => {
    const limite = lot.length + 100;
    const morceaux = [lot, ...Array.from({ length: 50 }, () => Buffer.alloc(16, 0x41))];
    const req = scellee('lot', { corps: lot, morceaux });
    const r = await recevoir(req, 'lot', contexte({ limites: { compresse: limite, decompresse: 10 ** 6 } }));
    expect([issue(r), (r as Refus).fermer, (r as Refus).champs]).toEqual(['413 trop-gros', true, { limite }]);
    expect(req.lus).toBeGreaterThan(limite);
    expect(req.lus).toBeLessThanOrEqual(limite + 16);
    expect(espion.appels).toBe(0);
  });

  it('CORPS-2 : un flux plus court : 400 longueur ; un SHA-256 faux : 400 sha256, sans décompression', async () => {
    const court = await recevoir(scellee('lot', { corps: lot, morceaux: [lot.subarray(0, -1)] }), 'lot', contexte());
    expect([issue(court), (court as Refus).fermer]).toEqual(['400 longueur', false]);
    const env = enveloppe('lot', lot, { corps: { octets: lot.length, sha256: sha256(Buffer.from('autre')), encodage: 'gzip' } });
    const faux = await recevoir(scellee('lot', { env, corps: lot }), 'lot', contexte());
    expect([issue(faux), (faux as Refus).fermer]).toEqual(['400 sha256', false]);
    expect(espion.appels).toBe(0);
    expect(issue(await recevoir(avecCorps('lot', corpsLot()), 'lot', contexte()))).toBe('ok');
    expect(espion.appels).toBe(1);
  });
});

describe('CORPS-3 : la décompression bornée', () => {
  it('CORPS-3 : une bombe gzip (64 Mio de zéros) : 413 à la borne décompressée ; un gzip tronqué : 400 gzip', async () => {
    const bombe = compresser(Buffer.alloc(64 * 1024 * 1024));
    expect(bombe.length).toBeLessThan(128 * 1024);
    const env = enveloppe('lot', bombe, { corps: { octets: bombe.length, sha256: sha256(bombe), encodage: 'gzip' } });
    const r = await recevoir(scellee('lot', { env, corps: bombe }), 'lot', contexte());
    expect([issue(r), (r as Refus).champs]).toEqual(['413 trop-gros', { limite: 32 * 1024 * 1024 }]);
    const tronque = lot.subarray(0, lot.length - 9);
    const env2 = enveloppe('lot', tronque, { corps: { octets: tronque.length, sha256: sha256(tronque), encodage: 'gzip' } });
    expect(issue(await recevoir(scellee('lot', { env: env2, corps: tronque }), 'lot', contexte()))).toBe('400 gzip');
  });
});

describe('CORPS-4 : le corps canonique, de profondeur 32 au plus', () => {
  const brut = (texte: string): Promise<unknown> => {
    const octets = Buffer.from(texte, 'utf8');
    return recevoir(scellee('lot', { env: enveloppe('lot', octets), corps: octets }), 'lot', contexte());
  };

  it('CORPS-4 : une espace, une clé en double, 1.0, -0, une substitution isolée : 400 corps-non-canonique', async () => {
    for (const t of ['{"a": 1}', '{"a":1,"a":1}', '{"a":1.0}', '{"a":-0}', '{"a":"\\ud800"}', '{"a":1}\n', '﻿{"a":1}']) {
      expect([t, issue(await brut(t))]).toEqual([t, '400 corps-non-canonique']);
    }
    const invalide = Buffer.from([0x7b, 0xff, 0x7d]);
    expect(issue(await recevoir(scellee('lot', { env: enveloppe('lot', invalide), corps: invalide }), 'lot', contexte()))).toBe('400 corps-non-canonique');
  });

  it('CORPS-4 : profondeur 33 : 400 profondeur ; 32 : passe le canonique (refusé ensuite par le schéma)', async () => {
    expect(issue(await brut(`${'['.repeat(33)}${']'.repeat(33)}`))).toBe('400 profondeur');
    expect(issue(await brut(`${'['.repeat(32)}${']'.repeat(32)}`))).toBe('400 schema');
  });
});

describe('CORPS-5 : le modèle, lu avant le schéma, comparé à celui du site', () => {
  it('CORPS-5 : le modèle suivant avec un champ inconnu : 409 modele, qui dit 2 ; "2" en texte : 400 schema', async () => {
    const r = await recevoir(avecCorps('lot', corpsLot({ modele: 3, champDuModele3: true })), 'lot', contexte());
    expect([issue(r), (r as Refus).champs]).toEqual(['409 modele', { modele: 2 }]);
    const texte = await recevoir(avecCorps('lot', corpsLot({ modele: '2' })), 'lot', contexte());
    expect(issue(texte)).toBe('400 schema');
    expect((texte as Refus).champs).toEqual({ detail: ['modele'] });
  });

  it('CORPS-5 : un ancien corps, au modèle 1 : 409 modele ; le modèle 2 passe', async () => {
    expect(issue(await recevoir(avecCorps('lot', corpsLot({ modele: 1 })), 'lot', contexte()))).toBe('409 modele');
    expect(issue(await recevoir(avecCorps('lot', corpsLot({ modele: 2 })), 'lot', contexte()))).toBe('ok');
    expect(issue(await recevoir(avecCorps('complet', corpsComplet({ modele: 2 })), 'complet', contexte()))).toBe('ok');
  });
});

describe('CORPS-6 : 100 000 lignes par envoi au plus', () => {
  const cles = (n: number, prefixe: string): string[] => Array.from({ length: n }, (_, i) => `${prefixe}${String(i).padStart(6, '0')}`);
  const retraits = (n: number): Json => corpsLot({
    changements: cles(n, 'k').map((cle) => ({ table: 'oeuvres', op: 'retirer', cle })), resume: { ajouts: 0, modifications: 0, retraits: n },
  });

  it('CORPS-6 : 100 000 changements passent le compte ; 100 001 : 413', async () => {
    expect(issue(await recevoir(avecCorps('lot', retraits(100_000)), 'lot', contexte()))).toBe('ok');
    const r = await recevoir(avecCorps('lot', retraits(100_001)), 'lot', contexte());
    expect([issue(r), (r as Refus).champs]).toEqual(['413 trop-gros', { limite: 100_000 }]);
  });

  it('CORPS-6 : un renvoi complet de 100 001 lignes réparties sur deux tables : 413', async () => {
    const base = corpsComplet().lignes as Record<string, unknown[]>;
    const lignes = { ...base, oeuvres: cles(50_001, 'o').map((id) => ({ id, title: 'T', types: ['film'] })), redirections: cles(50_000, 'r').map((de) => ({ de, vers: 'o000000' })), sources: [], episodes: [], liens: [], citations: [] };
    const r = await recevoir(avecCorps('complet', corpsComplet({ lignes })), 'complet', contexte());
    expect([issue(r), (r as Refus).champs]).toEqual(['413 trop-gros', { limite: 100_000 }]);
  }, 60_000);
});

describe('CORPS-7 : la forme du corps des trois lectures (D53)', () => {
  for (const action of ['etat', 'journal', 'export']) {
    it(`CORPS-7 : ${action} : un octet annoncé, 400 corps-forme sans rien lire ; gzip ou sha256 faux, 400 corps-forme ; le vide brut passe`, async () => {
      const un = Buffer.from('x');
      const req = scellee(action, { env: enveloppe(action, un), corps: un });
      const r = await recevoir(req, action, contexte({ limites: { compresse: 1000, decompresse: 1000 } }));
      expect([issue(r), (r as Refus).fermer, req.lus]).toEqual(['400 corps-forme', true, 0]);
      const gzip = enveloppe(action, undefined, { corps: { octets: 0, sha256: VIDE, encodage: 'gzip' } });
      const rg = await recevoir(scellee(action, { env: gzip }), action, contexte());
      expect([issue(rg), (rg as Refus).fermer]).toEqual(['400 corps-forme', false]);
      const faux = enveloppe(action, undefined, { corps: { octets: 0, sha256: 'f'.repeat(64), encodage: 'brut' } });
      expect(issue(await recevoir(scellee(action, { env: faux }), action, contexte()))).toBe('400 corps-forme');
      const juste = await recevoir(scellee(action), action, contexte());
      expect(issue(juste)).toBe('ok');
      expect(juste).toEqual({ enveloppe: enveloppe(action) });
    });
  }

  it('CORPS-7 : un lot passe en brut comme en gzip', async () => {
    expect(issue(await recevoir(avecCorps('lot', corpsLot(), {}, 'brut'), 'lot', contexte()))).toBe('ok');
    const r = await recevoir(avecCorps('lot', corpsLot(), {}, 'gzip'), 'lot', contexte());
    expect(issue(r)).toBe('ok');
    expect(r).toMatchObject({ corps: corpsLot(), octets: octetsDe(corpsLot(), 'brut') });
  });
});

describe('F4 : une exception qui n’est pas un refus du canonique remonte', () => {
  it('F4 : l’enveloppe et le corps ne rangent pas une panne du code en refus de forme', async () => {
    const req = avecCorps('lot', corpsLot());
    espion.panne = true;
    await expect(recevoir(req, 'lot', contexte())).rejects.toThrow('panne simulée');
    espion.panne = false;
    const recu = await controlerRequete(avecCorps('lot', corpsLot()), 'lot', contexte());
    espion.panne = true;
    expect(() => lireCorps(recu as Recu, contexte())).toThrow('panne simulée');
  });
});
