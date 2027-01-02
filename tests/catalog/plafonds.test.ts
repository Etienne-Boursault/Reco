/**
 * PLAF et QUATRE-FOIS (`03` § 3.4, DV-07 A, PR03-D12) : les plafonds, la
 * lecture de `RECO_PUBLICATION_MESURE`, la règle des quatre fois, le seuil
 * « refaire la mesure » et la compression. Attendus écrits en dur (F6).
 */
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  compresser, doitRefaireLaMesure, EN_TETE_MAX, ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX, ENVOIS_PAR_MINUTE,
  IMAGE_MAX, IMAGE_TYPES, LIGNES_MAX, limitesAppliquees, lireMesure, PROFONDEUR_MAX,
} from '../../src/lib/catalog/plafonds.ts';

const MIO = 1024 * 1024;

describe('PLAF : les plafonds de 03 § 3.4', () => {
  it('PLAF : chaque constante a la valeur de la documentation', () => {
    expect([EN_TETE_MAX, ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX, PROFONDEUR_MAX, LIGNES_MAX, IMAGE_MAX, ENVOIS_PAR_MINUTE])
      .toEqual([4096, 8 * MIO, 32 * MIO, 32, 100_000, 2 * MIO, 120]);
    expect(IMAGE_TYPES).toEqual(['webp', 'jpeg', 'png']);
  });
});

describe('PLAF : lireMesure, la variable RECO_PUBLICATION_MESURE', () => {
  it('PLAF : sans variable, aucune mesure et aucun motif', () => {
    expect(lireMesure(undefined)).toEqual({});
  });

  it('PLAF : deux entiers positifs, compressé puis décompressé', () => {
    expect(lireMesure('1000,5000')).toEqual({ mesure: { compresse: 1000, decompresse: 5000 } });
    expect(lireMesure('9007199254740991,1')).toEqual({ mesure: { compresse: 9007199254740991, decompresse: 1 } });
  });

  for (const texte of ['12', 'a,b', '-1,3', '0,5', '5,0', '1.5,3', '9007199254740992,1', '1,9007199254740992', '', '01,5', '+1,5', ' 1,5', '1,5,6', '1e3,5']) {
    it(`PLAF : « ${texte} » est mal formée : aucune mesure, et un motif à journaliser`, () => {
      const r = lireMesure(texte);
      expect(r.mesure).toBeUndefined();
      expect(r.motif).toContain('RECO_PUBLICATION_MESURE');
      expect(r.motif).toContain(`« ${texte} »`);
    });
  }
});

describe('QUATRE-FOIS : limitesAppliquees', () => {
  it('QUATRE-FOIS : sans mesure, les plafonds', () => {
    expect(limitesAppliquees(undefined)).toEqual({ compresse: 8 * MIO, decompresse: 32 * MIO });
  });

  it('QUATRE-FOIS : quatre fois la mesure, quand elle est plus basse', () => {
    expect(limitesAppliquees({ compresse: 1000, decompresse: 5000 })).toEqual({ compresse: 4000, decompresse: 20000 });
  });

  it('QUATRE-FOIS : le plafond, quand quatre fois la mesure le dépasse, pour chaque taille à part', () => {
    expect(limitesAppliquees({ compresse: 3 * MIO, decompresse: 5000 })).toEqual({ compresse: 8 * MIO, decompresse: 20000 });
    expect(limitesAppliquees({ compresse: 1000, decompresse: 9 * MIO })).toEqual({ compresse: 4000, decompresse: 32 * MIO });
  });
});

describe('QUATRE-FOIS : doitRefaireLaMesure', () => {
  const mesure = { compresse: 1000, decompresse: 5000 };
  it('QUATRE-FOIS : à deux fois la mesure exactement, non', () => {
    expect(doitRefaireLaMesure(mesure, { compresse: 2000, decompresse: 10000 })).toBe(false);
  });

  it('QUATRE-FOIS : juste au-delà, l’une ou l’autre taille, oui', () => {
    expect(doitRefaireLaMesure(mesure, { compresse: 2001, decompresse: 10 })).toBe(true);
    expect(doitRefaireLaMesure(mesure, { compresse: 10, decompresse: 10001 })).toBe(true);
  });

  it('QUATRE-FOIS : sans mesure, il n’y a rien à refaire', () => {
    expect(doitRefaireLaMesure(undefined, { compresse: 1e9, decompresse: 1e9 })).toBe(false);
  });
});

describe('PLAF : compresser, gzip 9 et un en-tête qui ne dépend pas de la machine (M6)', () => {
  const entree = Buffer.from('sources\t{"id":"essai"}\n'.repeat(50), 'utf8');

  it('PLAF : l’en-tête est 1f 8b 08 00 00000000 02 ff (aucune date, niveau 9, système inconnu)', () => {
    expect(compresser(entree).subarray(0, 10).toString('hex')).toBe('1f8b08000000000002ff');
  });

  it('PLAF : les octets décompressés égalent l’entrée, et deux compressions donnent les mêmes octets', () => {
    expect(gunzipSync(compresser(entree)).equals(entree)).toBe(true);
    expect(compresser(entree).equals(compresser(entree))).toBe(true);
    expect(gunzipSync(compresser(new Uint8Array())).length).toBe(0);
  });
});
