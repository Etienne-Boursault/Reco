/**
 * CR-2 de la relance des sorties annoncées (R4b-T3, revue de R4b, tour 1, 8/12/2026) : les liens et
 * l'identifiant Deezer que la relance écrit sur une carte publiée et sur sa fiche ne font lever aucun
 * bloquant au constructeur du catalogue ; une carte qui porte des liens que sa fiche n'a pas, si
 * (l'écriture de la fiche par la relance n'a pas eu lieu).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { construireCatalogueDepuisCorpus } from '../../src/lib/catalog/catalogue.ts';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { corpusFixture, E1, E2, etatDe, item, mention, nettoyerDossiers, optionsFixture, reco } from './catalogueFixture.ts';

afterAll(nettoyerDossiers);

const DEEZER = { label: 'Deezer', url: 'https://www.deezer.com/album/1', kind: 'streaming', ethics: 'neutral' };
const APPLE = { label: 'Apple Music', url: 'https://music.apple.com/fr/album/2', kind: 'streaming', ethics: 'neutral' };
/** Ce que la relance écrit : le lien trouvé et l'identifiant, sur la carte. */
const DE_LA_RELANCE: Json = { links: [APPLE, DEEZER], externalIds: { deezer: DEEZER.url } };

const album = (id: string, guid: string, plus: Json = {}): Json => reco(id, 'Œuvre a', guid, { types: ['album'], ...plus });
/** Une œuvre musicale citée dans deux épisodes (les liens se comparent entre les cartes d'une même œuvre). */
const corpus = (carteUne: Json, carteDeux: Json, fiche: Json) => corpusFixture({
  items: [item('a', { types: ['album'], ...fiche }), item('b')],
  recos: [album('ubm-1', E1, carteUne), reco('ubm-2', 'Œuvre b', E1), album('ubm-3', E2, carteDeux)],
  mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1), mention('ubm-3', 'a', E2)],
});
const construire = (c: ReturnType<typeof corpus>) => construireCatalogueDepuisCorpus(c, etatDe(), optionsFixture());
const regles = (r: { bloquants: { regle: string; cle?: string; message: string }[] }) =>
  r.bloquants.map((b) => `${b.regle} ${b.cle ?? ''}`.trim());

describe('CR-2 : un lien trouvé par la relance des sorties annoncées', () => {
  it('la carte et la fiche portent les mêmes liens et le même identifiant Deezer : aucun bloquant', () => {
    const r = construire(corpus(DE_LA_RELANCE, DE_LA_RELANCE, DE_LA_RELANCE));
    expect(r.bloquants).toEqual([]);
    expect(r.catalogue).toBeDefined();
  });

  it('la carte porte les liens et l’identifiant, la fiche ne les a pas : un bloquant', () => {
    const r = construire(corpus(DE_LA_RELANCE, DE_LA_RELANCE, {}));
    // Un écart nouveau par carte (la fiche n'a pas `externalIds.deezer` que les deux cartes portent).
    expect(regles(r)).toEqual(['ecart-nouveau ubm-1', 'ecart-nouveau ubm-3']);
    expect(r.catalogue).toBeUndefined();
  });
});
