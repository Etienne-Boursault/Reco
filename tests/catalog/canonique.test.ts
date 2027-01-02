/**
 * JC et CORPS (`03` § 2.1) : le JSON canonique et le corps reçu, joués sur les
 * vecteurs figés de l'annexe (`vecteurs-canonique.json`, copie octet pour
 * octet), plus les cas que les vecteurs ne peuvent pas porter. Les attendus
 * sont lus dans le fichier des vecteurs ou écrits en dur, jamais calculés par
 * le code testé (F6).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonique, ErreurCanonique, verifierCorps } from '../../src/lib/catalog/canonique.ts';

interface Vecteur {
  id: string;
  genre: string;
  sujet: string;
  entree: string;
  sortie_hex?: string;
  sha256?: string;
  erreur?: string;
}

const VECTEURS: Vecteur[] = JSON.parse(
  readFileSync(new URL('../../src/lib/catalog/vecteurs-canonique.json', import.meta.url), 'utf8'),
);
const sha256 = (octets: Uint8Array): string => createHash('sha256').update(octets).digest('hex');

/** Le code de l'erreur levée par `f`, ou `null` si elle ne lève pas. */
function codeDe(f: () => unknown): string | null {
  try {
    f();
  } catch (e) {
    if (e instanceof ErreurCanonique) return e.code;
    throw e;
  }
  return null;
}

function attendre(v: Vecteur, sortie: () => Uint8Array): void {
  if (v.erreur !== undefined) {
    expect(codeDe(sortie)).toBe(v.erreur);
    return;
  }
  const octets = sortie();
  expect(Buffer.from(octets).toString('hex')).toBe(v.sortie_hex);
  expect(sha256(octets)).toBe(v.sha256);
}

describe('JC : les 16 vecteurs de valeur', () => {
  const valeurs = VECTEURS.filter((v) => v.genre === 'valeur');
  it('JC : le fichier porte V01 à V16', () => {
    expect(valeurs.map((v) => v.id)).toEqual(Array.from({ length: 16 }, (_, i) => `V${String(i + 1).padStart(2, '0')}`));
  });
  for (const v of valeurs) {
    it(`JC : ${v.id}, ${v.sujet}`, () => attendre(v, () => Buffer.from(canonique(JSON.parse(v.entree)), 'utf8')));
  }
});

describe('CORPS : les 6 vecteurs de corps reçu', () => {
  const corps = VECTEURS.filter((v) => v.genre === 'corps');
  it('CORPS : le fichier porte C01 à C06', () => {
    expect(corps.map((v) => v.id)).toEqual(['C01', 'C02', 'C03', 'C04', 'C05', 'C06']);
  });
  for (const v of corps) {
    it(`CORPS : ${v.id}, ${v.sujet}`, () => attendre(v, () => {
      const octets = Buffer.from(v.entree, 'utf8');
      verifierCorps(octets);
      return octets;
    }));
  }

  it('CORPS : rend la valeur lue', () => {
    expect(verifierCorps(Buffer.from('{"a":[1,"é"]}', 'utf8'))).toEqual({ a: [1, 'é'] });
  });
});

describe('CORPS : ce que les vecteurs ne portent pas', () => {
  const erreur = (octets: Uint8Array): ErreurCanonique => {
    try {
      verifierCorps(octets);
    } catch (e) {
      if (e instanceof ErreurCanonique) return e;
    }
    throw new Error('aucune ErreurCanonique');
  };

  it('CORPS : des octets hors UTF-8 sont refusés au décodage, avant toute lecture', () => {
    const e = erreur(Uint8Array.from([0x22, 0xff, 0x22]));
    expect([e.code, e.detail]).toEqual(['CORPS_NON_CANONIQUE', 'utf8']);
  });

  it('CORPS : un BOM en tête est refusé', () => {
    expect(erreur(Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from('{"a":1}')])).code).toBe('CORPS_NON_CANONIQUE');
  });

  it('CORPS : un corps vide, ou qui ne se lit pas, est refusé à la lecture', () => {
    expect([erreur(new Uint8Array()).code, erreur(new Uint8Array()).detail]).toEqual(['CORPS_NON_CANONIQUE', 'json']);
    expect(erreur(Buffer.from('{"a":', 'utf8')).detail).toBe('json');
  });

  it('CORPS : un corps lisible mais écrit autrement est refusé à la comparaison des octets', () => {
    expect(erreur(Buffer.from('{"a": 1}', 'utf8')).detail).toBe('octets');
  });

  it('CORPS : une erreur du canonique remonte avec son code (un nombre à virgule)', () => {
    expect(codeDe(() => verifierCorps(Buffer.from('[1.5]', 'utf8')))).toBe('NOMBRE_NON_ENTIER');
  });
});

describe('JC : la profondeur, sans débordement de pile', () => {
  const N = 100_000;

  it('JC : 100 000 crochets imbriqués dans un corps rendent PROFONDEUR', () => {
    expect(codeDe(() => verifierCorps(Buffer.from('['.repeat(N) + ']'.repeat(N), 'utf8')))).toBe('PROFONDEUR');
  });

  it('JC : 100 000 listes imbriquées en mémoire rendent PROFONDEUR', () => {
    let v: unknown[] = [];
    for (let i = 0; i < N; i += 1) v = [v];
    expect(codeDe(() => canonique(v))).toBe('PROFONDEUR');
  });

  it('JC : la profondeur compte aussi les objets', () => {
    let v: unknown = {};
    for (let i = 0; i < 32; i += 1) v = { a: v };
    expect(codeDe(() => canonique(v))).toBe('PROFONDEUR');
    expect(codeDe(() => canonique((v as { a: unknown }).a))).toBeNull();
  });
});

describe('JC : une valeur sans forme JSON (VALEUR_NON_JSON)', () => {
  class Chose {
    a = 1;
  }
  const cas: [string, unknown][] = [
    ['undefined', undefined],
    ['une fonction', () => 1],
    ['un bigint', 1n],
    ['un symbole', Symbol('s')],
    ['une date', new Date(0)],
    ['une Map', new Map()],
    ['une instance de classe', new Chose()],
    ['undefined dans un objet', { a: undefined }],
    ['undefined dans une liste', [undefined]],
    ['une liste à trous (revue 1, F1)', [1, , 2]], // eslint-disable-line no-sparse-arrays
    ['une liste de longueur 2 sans éléments', new Array(2)],
  ];
  for (const [nom, valeur] of cas) {
    it(`JC : ${nom} rend VALEUR_NON_JSON`, () => expect(codeDe(() => canonique(valeur))).toBe('VALEUR_NON_JSON'));
  }

  it('JC : un objet sans prototype est un objet simple', () => {
    const o = Object.create(null) as Record<string, unknown>;
    expect(canonique(o)).toBe('{}');
    o.b = 1;
    o.a = 'x';
    expect(canonique(o)).toBe('{"a":"x","b":1}');
  });

  it('JC : NaN et l’infini ne sont pas des entiers', () => {
    expect([codeDe(() => canonique(Number.NaN)), codeDe(() => canonique(-Infinity))])
      .toEqual(['NOMBRE_NON_ENTIER', 'NOMBRE_NON_ENTIER']);
  });

  it('JC : ErreurCanonique nomme son code dans son message', () => {
    const e = new ErreurCanonique('PROFONDEUR');
    expect([e.name, e.message, e.code, e.detail]).toEqual(['ErreurCanonique', 'PROFONDEUR', 'PROFONDEUR', undefined]);
  });
});
