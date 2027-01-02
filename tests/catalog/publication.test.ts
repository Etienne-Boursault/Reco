/**
 * Ce qui est public (`02` § 6) : les états d'un épisode du plus fort au plus
 * faible, la citation et l'œuvre publiques, et les valeurs du mauvais type.
 */
import { describe, expect, it } from 'vitest';
import {
  estCitationPublique, estEpisodePublic, estOeuvrePublique, etatAmorcage, etatAmorcageDuCorpus, oeuvresPubliques,
} from '../../src/lib/catalog/publication.ts';
import type { EtatPublication } from '../../src/lib/catalog/publication.ts';

const etat = (e: Partial<Record<keyof EtatPublication, string[]>> = {}): EtatPublication => ({
  retires: new Set(e.retires ?? []), dejaPublies: new Set(e.dejaPublies ?? []), finalises: new Set(e.finalises ?? []),
});

describe('estEpisodePublic : du plus fort au plus faible (L-01)', () => {
  it('1. retiré : jamais public, même déjà publié ou finalisé de nouveau', () => {
    expect(estEpisodePublic({ guid: 'e' }, etat({ retires: ['e'], dejaPublies: ['e'], finalises: ['e'] }))).toBe(false);
  });
  it('2. déjà publié : public', () => {
    expect(estEpisodePublic({ guid: 'e' }, etat({ dejaPublies: ['e'] }))).toBe(true);
  });
  it('3. finalisé par la chaîne : public', () => {
    expect(estEpisodePublic({ guid: 'e' }, etat({ finalises: ['e'] }))).toBe(true);
  });
  it('4. tout autre état : jamais public', () => {
    expect(estEpisodePublic({ guid: 'e' }, etat({ dejaPublies: ['autre'] }))).toBe(false);
  });
  it('rétabli (retiré de `retires`) : public de nouveau', () => {
    const e = etat({ retires: ['e'], finalises: ['e'] });
    expect(estEpisodePublic({ guid: 'e' }, e)).toBe(false);
    (e.retires as Set<string>).delete('e');
    expect(estEpisodePublic({ guid: 'e' }, e)).toBe(true);
  });
  it('à l’amorçage, tous les épisodes importés le sont, et aucun n’est retiré', () => {
    const a = etatAmorcage(['e1', 'e2']);
    expect(['e1', 'e2', 'e3'].map((guid) => estEpisodePublic({ guid }, a))).toEqual([true, true, false]);
    expect(a.retires.size).toBe(0);
  });
  it('PR04-D56 : l’amorçage d’un corpus lu publie les GUID textuels de ses épisodes, et ceux-là seuls', () => {
    const a = etatAmorcageDuCorpus({ episodes: [{ donnees: { guid: 'e1' } }, { donnees: { guid: 3 } }, {}, { donnees: { guid: 'e2' } }] });
    expect([[...a.dejaPublies], a.retires.size, a.finalises.size]).toEqual([['e1', 'e2'], 0, 0]);
  });
  it('règle C : un GUID du mauvais type n’est jamais public', () => {
    for (const guid of [3, '', null, undefined, ['e'], {}]) expect(estEpisodePublic({ guid }, etat({ dejaPublies: ['e', '3'] }))).toBe(false);
    expect(estEpisodePublic(null as never, etat())).toBe(false);
  });
});

describe('estCitationPublique', () => {
  const e = etat({ dejaPublies: ['e1'], retires: ['e2'] });
  it('est validée et d’un épisode public', () => {
    expect(estCitationPublique({ status: 'validated', episodeGuid: 'e1' }, e)).toBe(true);
  });
  it('un brouillon ou une citation écartée ne le sont jamais', () => {
    expect(estCitationPublique({ status: 'draft', episodeGuid: 'e1' }, e)).toBe(false);
    expect(estCitationPublique({ status: 'discarded', episodeGuid: 'e1' }, e)).toBe(false);
  });
  it('un épisode retiré emporte ses citations', () => {
    expect(estCitationPublique({ status: 'validated', episodeGuid: 'e2' }, e)).toBe(false);
  });
  it('règle C : un statut du mauvais type n’est jamais public', () => {
    for (const status of ['VALIDATED', true, 1, null, undefined]) expect(estCitationPublique({ status, episodeGuid: 'e1' }, e)).toBe(false);
    expect(estCitationPublique(undefined as never, e)).toBe(false);
  });
});

describe('estOeuvrePublique', () => {
  const e = etat({ dejaPublies: ['e1'], retires: ['e2'] });
  const citations = [
    { itemId: 'o1', status: 'validated', episodeGuid: 'e1' },
    { itemId: 'o2', status: 'validated', episodeGuid: 'e2' },
    { itemId: 'o3', status: 'draft', episodeGuid: 'e1' },
  ];
  it('a au moins une citation publique', () => {
    expect(estOeuvrePublique({ id: 'o1' }, citations, e)).toBe(true);
  });
  it('sans citation publique, pas de page : épisode retiré, brouillon, ou aucune citation', () => {
    for (const id of ['o2', 'o3', 'o4']) expect(estOeuvrePublique({ id }, citations, e), id).toBe(false);
  });
  it('règle C : un identifiant du mauvais type n’est jamais public', () => {
    for (const id of [3, '', null, undefined]) expect(estOeuvrePublique({ id }, citations, e)).toBe(false);
    expect(estOeuvrePublique({ id: 'o1' }, [null as never, ...citations], e)).toBe(true);
  });
});

describe('oeuvresPubliques (PR03-D25, F12) : la même règle en un passage', () => {
  const e = etat({ dejaPublies: ['e1', 'e2'], retires: ['e2'] });
  it('les œuvres d’au moins une citation publique, et elles seules', () => {
    const citations = [
      { itemId: 'o1', status: 'validated', episodeGuid: 'e1' }, { itemId: 'o1', status: 'validated', episodeGuid: 'e2' },
      { itemId: 'o2', status: 'validated', episodeGuid: 'e2' }, { itemId: 'o3', status: 'draft', episodeGuid: 'e1' },
      { itemId: 3, status: 'validated', episodeGuid: 'e1' }, { itemId: '', status: 'validated', episodeGuid: 'e1' }, null as never,
    ];
    expect([...oeuvresPubliques(citations, e)]).toEqual(['o1']);
  });
});
