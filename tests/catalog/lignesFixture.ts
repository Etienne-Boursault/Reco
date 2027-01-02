/**
 * Des lignes publiées écrites à la main, conformes à la liste fermée, pour les
 * tests de l'outil (PR-03c) : l'export, le lot, le renvoi complet et le schéma
 * des envois. Quatre épisodes, quatre œuvres, une citation par épisode, deux
 * liens sur l'œuvre `a`, une redirection.
 */
import { cleLien } from '../../src/lib/catalog/empreinte.ts';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { calculerComplet } from '../../src/lib/catalog/lot.ts';
import type { CorpsComplet } from '../../src/lib/catalog/lot.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';

export const SRC = 'un';

export const sourceL = (plus: Json = {}): Json => ({
  id: SRC, title: 'Un', theme: { colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f00' } }, ...plus,
});
export const episodeL = (guid: string, plus: Json = {}): Json => ({ guid, sourceId: SRC, title: `Épisode ${guid}`, date: '2021-02-14T00:00:00.000Z', ...plus });
export const oeuvreL = (id: string, plus: Json = {}): Json => ({ id, title: `Œuvre ${id}`, types: ['film'], ...plus });
export const lienL = (oeuvreId: string, rang: number, url: string): Json => ({
  id: cleLien({ oeuvreId, liste: 'lien', url }), oeuvreId, liste: 'lien', rang, url, label: `L${rang}`,
});
export const citationL = (id: string, itemId: string, episodeGuid: string, plus: Json = {}): Json => ({
  id, itemId, sourceId: SRC, episodeGuid, kind: 'reco', status: 'validated', ...plus,
});
export const vignette = (nom: string, chiffre: string): Json => ({ nom, sha256: chiffre.repeat(64) });

/** Le jeu de base, dont chaque table peut être remplacée. */
export function lignes(m: Partial<Lignes> = {}): Lignes {
  return {
    sources: m.sources ?? [sourceL()],
    episodes: m.episodes ?? ['e1', 'e2', 'e3', 'e4'].map((g) => episodeL(g)),
    oeuvres: m.oeuvres ?? ['a', 'b', 'c', 'd'].map((id) => oeuvreL(id)),
    liens: m.liens ?? [lienL('a', 0, 'https://exemple.fr/1'), lienL('a', 1, 'https://exemple.fr/2')],
    citations: m.citations ?? [citationL('c1', 'a', 'e1'), citationL('c2', 'b', 'e2'), citationL('c3', 'c', 'e3'), citationL('c4', 'd', 'e4')],
    redirections: m.redirections ?? [{ de: 'vieille', vers: 'a' }],
  };
}

/**
 * Un renvoi complet de `lignes` au motif, au départ et au numéro d'arrivée voulus (plan PR-07
 * § 5.2, v3, S8) : écrit quand `calculerComplet` ne fabriquait que `premiere` et `migration`, à
 * `base.numero + 1` ; il fabrique aussi `retour` et `remise` depuis PR-07v-3b (PR07v-D15), mais
 * l'assistant garde sa forme : il pose motif, départ et numéro sur le corps d'une `premiere` des
 * mêmes lignes, sans recopier son assemblage (F2), pour les tests qui le prennent (R-14 de la
 * revue 1 de 07v-3b).
 */
export function completLibre(
  l: Lignes, motif: 'premiere' | 'migration' | 'retour' | 'remise', base: { numero: number; empreinte: string }, numero: number, source = SRC,
): CorpsComplet & { motif: string } {
  const r = calculerComplet({ motif: 'premiere', arrivee: l, etat: { retires: new Set(), dejaPublies: new Set(), finalises: new Set() }, source });
  if (r.corps === undefined) throw new Error(`completLibre : des bloquants (${r.bloquants.map((b) => b.regle).join(', ')})`);
  return { ...r.corps, motif, base, apres: { numero, empreinte: r.corps.apres.empreinte } } as CorpsComplet & { motif: string };
}
