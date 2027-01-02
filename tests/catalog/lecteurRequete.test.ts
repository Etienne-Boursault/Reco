/**
 * Le lecteur de la requête (plan PR-05 § 5.2 et § 9.2 : LECP-1 et LECP-2 ;
 * PR05-D5, D17) : `lecteur(contexte)`, dans `src/lib/catalog/reader.ts`.
 */
import { describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ErreurLecteur, lecteur } from '../../src/lib/catalog/reader';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import { lignes, SRC } from './lignesFixture.ts';

function instantane(numero = 3): Instantane {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
}

describe('LECP-1 : le lecteur de l’instantané capturé', () => {
  it('lit l’instantané de locals.catalogue ; le même objet pour deux appels sur le même instantané, un autre pour un autre (PR05-D17)', async () => {
    const i = instantane();
    const premier = lecteur({ locals: { catalogue: i } });
    expect(lecteur({ locals: { catalogue: i } })).toBe(premier);
    expect(lecteur({ locals: { catalogue: instantane(4) } })).not.toBe(premier);
    expect(await premier.version()).toBe(`3-${i.empreinte}`);
    expect((await premier.collection('episodes')).length).toBe(i.lignes.episodes.length);
  });
});

describe('LECP-2 (N-01 A, I-8) : sans instantané, ErreurLecteur ; jamais de repli', () => {
  it('sans contexte, sans locals, catalogue nul ou qui n’est pas un instantané : ErreurLecteur, avec son message', () => {
    for (const contexte of [undefined, {}, { locals: {} }, { locals: { catalogue: null } }, { locals: { catalogue: { numero: 3 } } }]) {
      expect(() => lecteur(contexte), JSON.stringify(contexte)).toThrow(ErreurLecteur);
    }
    expect(() => lecteur({ locals: {} })).toThrow('aucun instantané capturé : build de la V2 servi sans catalogue');
  });
});
