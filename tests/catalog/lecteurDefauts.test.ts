/**
 * Revue 1 de PR-04c, F9 (familles F2 et F6) : le lecteur rétablit les défauts
 * du schéma (`DEFAUTS`, `lecteurInstantane.ts`, lus dans `schemas.ts`). Ce cas,
 * sans corpus, passe une entrée minimale de chaque collection au vrai schéma et
 * compare chaque champ que le schéma remplit par défaut à ce que le lecteur
 * rend des mêmes lignes.
 */
import { describe, expect, it } from 'vitest';
import { SCHEMAS } from '../../src/lib/catalog/schemas.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { entreesDe } from '../../src/lib/catalog/lecteurInstantane.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { citationL, lienL, lignes, SRC } from './lignesFixture.ts';

type Schema = { parse: (v: unknown) => Json };
const schema = (nom: keyof typeof SCHEMAS): Schema => SCHEMAS[nom] as unknown as Schema;

/** Les lignes minimales : une source sans hôtes ni `accentText`, des épisodes sans invités, une œuvre au lien nu. */
const l = lignes({ liens: [lienL('a', 0, 'https://exemple.fr/1')], citations: ['a', 'b', 'c', 'd'].map((o, i) => citationL(`c${i + 1}`, o, `e${i + 1}`)) });
const r = construireInstantane('copie',{ source: SRC, numero: 0, empreinte: empreinte(l) }, { lignes: l });
if (r.statut !== 'construit') throw new Error(`fixture refusée : ${r.motif}`);
const lu = (nom: Parameters<typeof entreesDe>[1], id: string): Json => entreesDe(r.instantane, nom).find((e) => e.id === id)?.data as Json;

describe('F9 : les défauts du lecteur égalent ceux du schéma', () => {
  it('sources : hosts, fontDisplay, fontBody, accentText', () => {
    const v1 = schema('sources').parse(l.sources[0]);
    const theme = v1.theme as Json;
    const lecteur = lu('sources', SRC);
    expect({ hosts: lecteur.hosts, theme: lecteur.theme }).toEqual({ hosts: v1.hosts, theme });
    expect(theme).toMatchObject({ fontDisplay: expect.any(String), fontBody: expect.any(String), colors: { accentText: expect.any(String) } });
  });

  it('episodes : guests, guestsParsed, guestsExcluded, transcriptStatus', () => {
    const v1 = schema('episodes').parse({ ...l.episodes[0], date: undefined });
    const lecteur = lu('episodes', `${SRC}/e1`);
    for (const c of ['guests', 'guestsParsed', 'guestsExcluded', 'transcriptStatus']) expect(lecteur[c], c).toEqual(v1[c]);
  });

  it('recos : links, kind et ethics d’un lien, kind, status (sur une reco sans ces champs)', () => {
    const v1 = schema('recos').parse({ id: 'c1', sourceId: SRC, episodeGuid: 'e1', title: 'Œuvre a', types: ['film'], links: [{ label: 'L0', url: 'https://exemple.fr/1' }] });
    const sansLien = schema('recos').parse({ id: 'c2', sourceId: SRC, episodeGuid: 'e2', title: 'Œuvre b', types: ['film'] });
    expect(lu('recos', `${SRC}/c1`).links).toEqual(v1.links);
    expect(lu('recos', `${SRC}/c2`).links).toEqual(sansLien.links);
    expect({ kind: v1.kind, status: v1.status }).toEqual({ kind: 'reco', status: 'draft' });
    expect(lu('recos', `${SRC}/c1`).kind).toBe(v1.kind);
  });

  it('items et mentions : schemaVersion ; mentions : kind', () => {
    const item = schema('items').parse({ id: 'a', title: 'Œuvre a', types: ['film'] });
    const mention = schema('mentions').parse({ id: 'c1', itemId: 'a', sourceRef: { sourceId: SRC } });
    expect(lu('items', `${SRC}/a`).schemaVersion).toBe(item.schemaVersion);
    expect(lu('mentions', `${SRC}/c1`)).toMatchObject({ schemaVersion: mention.schemaVersion, kind: mention.kind });
  });
});
