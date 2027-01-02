/**
 * Une fixture à deux sources pour les tests des pages sans props (plan PR-05
 * § 9.1) : chaque règle d'existence y a un cas présent et un cas filtré, et
 * chaque source un objet de même identifiant que l'autre, pour que
 * l'isolation par source se voie. Ce n'est pas une suite de tests.
 */
import type { Collections, Entree } from './aides';
import { source } from './aides';

export const mention = (id: string, itemId: string, src: string, plus: Record<string, unknown> = {}): Entree => ({
  id: `${src}/${id}`,
  data: { id, itemId, kind: 'reco', status: 'validated', sourceRef: { sourceId: src, episodeGuid: 'e1' }, ...plus },
});
export const item = (id: string, src: string, plus: Record<string, unknown> = {}): Entree => ({
  id: `${src}/${id}`, data: { id, title: `Œuvre ${id} de ${src}`, types: ['film'], ...plus },
});
export const episode = (guid: string, src: string, plus: Record<string, unknown> = {}): Entree => ({
  id: `${src}/${guid}`, data: { guid, sourceId: { id: src }, title: `Épisode ${guid}`, ...plus },
});
export const reco = (id: string, src: string, guid: string, plus: Record<string, unknown> = {}): Entree => ({
  id: `${src}/${id}`, data: { id, sourceId: { id: src }, episodeGuid: guid, status: 'validated', title: `Reco ${id}`, types: ['film'], ...plus },
});

/**
 * La source `un` : l'œuvre `a` a deux mentions visibles (épisodes du 1/3/2020
 * et du 1/6/2020), `b` n'a qu'une mention écartée, `c` aucune ; `j` est un
 * jeu. La source `deux` a sa propre œuvre `a`, une seule mention, aux champs
 * facultatifs remplis, une œuvre `k` à mention sans épisode ni auteur, deux épisodes sans saison (`d2`, `d3`), et pas d'animateurs.
 */
export function deuxSources(): Collections {
  return {
    sources: [source('un', { hosts: ['Kyan'] }), source('deux', { hosts: undefined })],
    episodes: [
      episode('e3', 'un', { season: 2, number: 1, date: new Date('2020-06-01T00:00:00Z') }),
      episode('e1', 'un', { season: 1, number: 1, date: new Date('2020-03-01T00:00:00Z') }),
      episode('e2', 'un', { season: 1, date: new Date('2019-01-01T00:00:00Z') }),
      episode('d1', 'deux', { season: 1, number: 1 }),
      episode('d2', 'deux', { number: 2 }),
      episode('d3', 'deux'),
      episode('d4', 'deux', { number: 3 }),
    ],
    items: [item('a', 'un'), item('b', 'un'), item('c', 'un'), item('j', 'un', { types: ['jeu'] }), item('a', 'deux', { title: 'Autre a' }), item('k', 'deux')],
    mentions: [
      mention('m1', 'a', 'un', { recommendedBy: 'Navo' }),
      mention('m2', 'a', 'un', { sourceRef: { sourceId: 'un', episodeGuid: 'e3' }, recommendedBy: 'Kyan' }),
      mention('m3', 'b', 'un', { status: 'discarded', recommendedBy: 'Fantôme' }),
      mention('m4', 'j', 'un', { recommendedBy: 'Navo' }),
      mention('m5', 'a', 'deux', {
        sourceRef: { sourceId: 'deux', episodeGuid: 'd1', timestamp: '00:02:00', transcriptSource: 'youtube' }, recommendedBy: 'Carla', quote: 'Q', guestWork: false,
      }),
      mention('m6', 'k', 'deux', { sourceRef: { sourceId: 'deux' } }),
    ],
    recos: [
      reco('r2', 'un', 'e1', { timestamp: '00:10:00' }),
      reco('r1', 'un', 'e1', { timestamp: '00:01:00' }),
      reco('r3', 'un', 'e1', { status: 'draft' }),
      reco('r4', 'un', 'inconnu'),
      reco('r5', 'deux', 'd1'),
      reco('r6', 'trois', 'x'),
    ],
  };
}
