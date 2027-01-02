/**
 * Les ISBN d'un livre par `normaliser()` (ISBN-MULTI A, 14/12/2026, `02` § 4.6) : `isbn` s'arbitre par l'accord
 * des ensembles d'ISBN ; `isbns` n'est ni arbitré ni recopié sur l'œuvre. Séparé de `normaliser.test.ts`, dont le
 * plafond de longueur (`tests/test_longueur_fichiers.py`) ne peut que baisser.
 */
import { describe, expect, it } from 'vitest';
import type { Corpus, Entree, Json } from '../../src/lib/catalog/invariants.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';

const e = (chemin: string, donnees: Json): Entree => ({ chemin, donnees });

/**
 * Une œuvre `i1` (avec ses `externalIds` éventuels), une reco validée `ubm-1` et sa mention, sans autre écart ;
 * `autre` : une seconde reco `ubm-2` de la même œuvre (revue de la PR 4b, tour 1, R2), citée une minute plus tard.
 */
function corpus(externalIds: Json | undefined, reco: Json, autre?: Json): Corpus {
  const item = { id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], schemaVersion: 1, ...(externalIds ? { externalIds } : {}) };
  const recoValidee = {
    id: 'ubm-1', sourceId: 's', episodeGuid: 'e1', title: 'Titre', creator: 'Autrice', types: ['film'], status: 'validated', kind: 'reco',
    quote: 'Q', timestamp: '00:01:00', transcriptSource: 'youtube', recommendedBy: 'Kyan', extractors: ['anthropic'],
    links: [{ label: 'TMDB — où regarder', url: 'https://www.themoviedb.org/movie/1/watch', kind: 'streaming', ethics: 'neutral' }], ...reco,
  };
  const mention = {
    id: 'ubm-1', itemId: 'i1', sourceRef: { sourceId: 's', episodeGuid: 'e1', timestamp: '00:01:00', transcriptSource: 'youtube' },
    quote: 'Q', recommendedBy: 'Kyan', kind: 'reco', status: 'validated', extractors: ['anthropic'], schemaVersion: 1,
  };
  const recoAutre = autre && { ...recoValidee, id: 'ubm-2', timestamp: '00:02:00', ...autre };
  const mentionAutre = autre && { ...mention, id: 'ubm-2', sourceRef: { ...mention.sourceRef, timestamp: '00:02:00' } };
  return {
    sources: [e('sources/s.json', { id: 's' })],
    episodes: [e('episodes/s/0.json', { guid: 'e1', date: '2026-01-01T00:00:00Z' })],
    items: [e('items/s/i1.json', item)],
    recos: [e('recos/s/ubm-1.json', recoValidee), ...(recoAutre ? [e('recos/s/ubm-2.json', recoAutre)] : [])],
    mentions: [e('mentions/s/ubm-1.json', mention), ...(mentionAutre ? [e('mentions/s/ubm-2.json', mentionAutre)] : [])],
    redirections: {},
  };
}

const ecart = (r: ReturnType<typeof normaliser>, cle: string) => r.ecarts.find((x) => x.cle === cle);
const ecartsExternes = (r: ReturnType<typeof normaliser>) => r.ecarts.map((x) => x.cle).filter((c) => c.includes('externalIds'));
const idsDeLOeuvre = (r: ReturnType<typeof normaliser>) => r.modele.oeuvres.get('i1')!.externalIds;

describe('les ISBN d’un livre (ISBN-MULTI A)', () => {
  const X = '9780306406157';
  const Y = '9780470059029';
  const Z = '9781861972712';

  it('une carte dont la liste contient l’ISBN de la fiche : aucun écart, la fiche garde son ISBN', () => {
    const r = normaliser(corpus({ isbn: X }, { externalIds: { isbn: Y, isbns: `${Y} ${X}` } }));
    expect(ecartsExternes(r)).toEqual([]);
    expect(idsDeLOeuvre(r)).toEqual({ isbn: X });
    expect(r.inexpliques).toEqual([]);
  });

  it('une carte sans ISBN face à une fiche qui en a : rien, la carte n’a pas à recevoir celui de la fiche ; sa liste seule (écrite à la main) compte comme absente sur isbn', () => {
    const sans = normaliser(corpus({ isbn: X }, {}));
    expect(ecartsExternes(sans)).toEqual([]);
    const listeSeule = normaliser(corpus({ isbn: X }, { externalIds: { isbns: `${Y} ${X}` } }));
    expect(ecartsExternes(listeSeule)).toEqual([]);
    expect(idsDeLOeuvre(listeSeule)).toEqual({ isbn: X });
  });

  it('une carte qui a un ISBN face à une fiche qui n’en a pas : C2 sur isbn seul, la liste n’est pas recopiée', () => {
    const r = normaliser(corpus(undefined, { externalIds: { isbn: X, isbns: `${X} ${Y}` } }));
    expect(ecart(r, 'i1|externalIds.isbn')).toMatchObject({ classe: 'C2', appliquee: true });
    expect(ecartsExternes(r)).toEqual(['i1|externalIds.isbn']);
    expect(idsDeLOeuvre(r)).toEqual({ isbn: X });
  });

  it('deux ensembles sans ISBN commun : C3 sur isbn, décision de l’éditeur, la liste n’est pas recopiée', () => {
    const r = normaliser(corpus({ isbn: X, isbns: X }, { externalIds: { isbn: Z, isbns: `${Z} ${Y}` } }));
    expect(ecart(r, 'i1|externalIds.isbn')).toMatchObject({ classe: 'C3', appliquee: false });
    expect(ecartsExternes(r)).toEqual(['i1|externalIds.isbn']);
    expect(idsDeLOeuvre(r)).toEqual({ isbn: X });
    expect(r.modele.gels.get('ubm-1')).toEqual({ 'externalIds.isbn': Z }); // la carte garde le sien en attendant la décision
  });

  // « ISBN-MULTI A », revue, tour 1, R2 : la référence de plusieurs cartes face à une fiche vide (`cartesEnEcart`).
  it('une fiche sans ISBN, deux cartes de deux éditions du même livre : un seul C2, la seconde carte d’accord avec la première ne bloque rien', () => {
    const r = normaliser(corpus(undefined, { externalIds: { isbn: X, isbns: `${X} ${Y}` } }, { externalIds: { isbn: Y, isbns: `${Y} ${X}` } }));
    expect(ecart(r, 'i1|externalIds.isbn')).toMatchObject({ classe: 'C2', appliquee: true });
    expect(ecartsExternes(r)).toEqual(['i1|externalIds.isbn']);
    expect(idsDeLOeuvre(r)).toEqual({ isbn: X });
    expect(r.inexpliques).toEqual([]);
  });

  it('une fiche sans ISBN, deux cartes sans ISBN commun : C3, décision de l’éditeur', () => {
    const r = normaliser(corpus(undefined, { externalIds: { isbn: X } }, { externalIds: { isbn: Z } }));
    expect(ecart(r, 'i1|externalIds.isbn')).toMatchObject({ classe: 'C3', appliquee: false });
    expect(idsDeLOeuvre(r)).toBeUndefined();
  });
});
