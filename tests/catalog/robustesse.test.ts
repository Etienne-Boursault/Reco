/**
 * Règle C (`05`, 3 novembre) : un code qui vérifie des données ne fait
 * confiance à aucune forme, et une règle reprise d'un autre fichier est tenue
 * par un test de concordance.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyser, COLLECTIONS, FORMATS } from '../../src/lib/catalog/invariants.ts';
import { NATURES, STATUTS } from '../../src/lib/catalog/formes.ts';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { SCHEMAS } from '../../src/lib/catalog/schemas.ts';
import { HOSTILES } from './hostiles.ts';

const SCHEMA = readFileSync(new URL('../../src/lib/catalog/schemas.ts', import.meta.url), 'utf8');

/** Deux recos validées d'une même œuvre, pour passer aussi par le classement des liens. */
function corpus(): Corpus {
  const reco = (id: string): Json => ({
    id, status: 'validated', episodeGuid: 'e1', title: 'T', creator: 'C', types: ['film'], year: 2001,
    recommendedBy: 'R', quote: 'Q', timestamp: '00:01:00', kind: 'reco', guestWork: true, aliases: ['A'],
    externalIds: { tmdb: '1', watchPage: 'https://www.themoviedb.org/movie/1/watch', youtubeChannelId: 'UC1' },
    links: [{ label: 'YouTube', url: 'https://www.youtube.com/@a' }],
  });
  const mention = (id: string): Json => ({
    id, status: 'validated', itemId: 'i1', sourceRef: { episodeGuid: 'e1', timestamp: '00:01:00' },
    recommendedBy: 'R', quote: 'Q', kind: 'reco', guestWork: true,
  });
  return {
    sources: [{ chemin: 'sources/s.json', donnees: { id: 's' } }],
    episodes: [{ chemin: 'episodes/s/e1.json', donnees: { guid: 'e1' } }],
    items: [{
      chemin: 'items/s/i1.json',
      donnees: { id: 'i1', title: 'T', creator: 'C', types: ['film'], aliases: ['A'], externalIds: { tmdb: 1 } },
    }],
    recos: [{ chemin: 'recos/s/1.json', donnees: reco('ubm-1') }, { chemin: 'recos/s/2.json', donnees: reco('ubm-2') }],
    mentions: [
      { chemin: 'mentions/s/ubm-1.json', donnees: mention('ubm-1') },
      { chemin: 'mentions/s/ubm-2.json', donnees: mention('ubm-2') },
    ],
    redirections: { '/s/oeuvre/vieux': '/s/oeuvre/i1' },
  };
}

const CHAMPS: Record<'sources' | 'episodes' | 'recos' | 'items' | 'mentions', string[]> = {
  sources: ['id'],
  episodes: ['guid'],
  recos: ['id', 'status', 'episodeGuid', 'title', 'creator', 'types', 'year', 'recommendedBy', 'quote',
    'timestamp', 'kind', 'guestWork', 'aliases', 'externalIds', 'links'],
  items: ['id', 'title', 'creator', 'types', 'year', 'aliases', 'externalIds', 'recommendedBy'],
  mentions: ['id', 'status', 'itemId', 'sourceRef', 'recommendedBy', 'quote', 'kind', 'guestWork'],
};

/** Les valeurs de HOSTILES qui ont la bonne forme pour ce champ ; toutes les autres doivent être rapportées. */
const VALIDES: Record<string, unknown[]> = {
  title: ['texte'], creator: ['texte'], recommendedBy: ['texte'], quote: ['texte'], timestamp: ['texte'],
  episodeGuid: ['texte'], itemId: ['texte'], year: [3], guestWork: [true],
  types: [[]], aliases: [[]], links: [[]], externalIds: [{}], sourceRef: [{}, { a: { b: 1 } }],
};
/** Les identifiants ont leurs propres règles (sans-id, format, doublon), testées ailleurs. */
const IDENTIFIANTS = new Set(['id', 'guid']);

describe('règle C : des valeurs du mauvais type sont rapportées, jamais fatales', () => {
  for (const [collection, champs] of Object.entries(CHAMPS) as [keyof typeof CHAMPS, string[]][]) {
    for (const champ of champs) {
      it(`${collection}.${champ}`, () => {
        for (const valeur of HOSTILES) {
          const c = corpus();
          const entree = c[collection][0];
          const id = String(entree.donnees?.id);
          entree.donnees = { ...entree.donnees, [champ]: valeur };
          const cas = `${collection}.${champ} = ${JSON.stringify(valeur)}`;
          let r: ReturnType<typeof analyser> | undefined;
          expect(() => (r = analyser(c)), cas).not.toThrow();
          // Sur une œuvre, recommendedBy bloque quelle que soit sa valeur (test dédié).
          if (IDENTIFIANTS.has(champ) || `${collection}.${champ}` === 'items.recommendedBy') continue;
          const rapportee = [...r!.bloquants, ...r!.avertissements].some(
            (v) => (v.regle === 'type-champ' || v.regle === 'valeur-vide') && v.ids.includes(`${collection}:${id}.${champ}`),
          );
          const valide = (VALIDES[champ] ?? []).some((x) => JSON.stringify(x) === JSON.stringify(valeur));
          expect(rapportee, cas).toBe(!valide);
        }
      });
    }
  }

  it('type-champ est bloquant, valeur-vide un avertissement', () => {
    const c = corpus();
    (c.recos[0].donnees as Json).guestWork = 'true';
    (c.recos[0].donnees as Json).creator = '';
    const r = analyser(c);
    expect(r.bloquants.find((v) => v.regle === 'type-champ')?.ids).toEqual(['recos:ubm-1.guestWork']);
    expect(r.avertissements.find((v) => v.regle === 'valeur-vide')?.ids).toEqual(['recos:ubm-1.creator']);
  });

  it('les statuts et les natures hors de leur liste sont rapportés', () => {
    const c = corpus();
    (c.recos[0].donnees as Json).status = 'valide';
    (c.mentions[0].donnees as Json).kind = 'Reco';
    expect(analyser(c).bloquants.find((v) => v.regle === 'type-champ')?.ids).toEqual(['mentions:ubm-1.kind', 'recos:ubm-1.status']);
  });

  it('externalIds, liens et sourceRef : valeurs internes du mauvais type', () => {
    for (const valeur of HOSTILES) {
      const c = corpus();
      const reco = c.recos[0].donnees as Json;
      reco.externalIds = { tmdb: valeur, watchPage: valeur, youtubeChannelId: valeur };
      reco.links = [valeur, { url: valeur, label: valeur }];
      (c.mentions[0].donnees as Json).sourceRef = { episodeGuid: valeur, timestamp: valeur };
      let r: ReturnType<typeof analyser> | undefined;
      expect(() => (r = analyser(c)), JSON.stringify(valeur)).not.toThrow();
      const malFormes = r!.bloquants.find((v) => v.regle === 'type-champ')?.ids ?? [];
      const vides = r!.avertissements.find((v) => v.regle === 'valeur-vide')?.ids ?? [];
      const vide = valeur === null || valeur === '';
      const texteOuNombre = typeof valeur === 'string' || typeof valeur === 'number';
      // Un lien qui n'est pas un objet à `url` texte est toujours mal formé.
      expect(malFormes.includes('recos:ubm-1.links'), JSON.stringify(valeur)).toBe(true);
      // R-V1, R-V6 : un `null` ou un texte vide à l'intérieur est signalé, comme au premier niveau, sans bloquer.
      expect(malFormes.includes('recos:ubm-1.externalIds'), JSON.stringify(valeur)).toBe(!texteOuNombre && valeur !== null);
      expect(malFormes.includes('mentions:ubm-1.sourceRef'), JSON.stringify(valeur)).toBe(typeof valeur !== 'string' && valeur !== null);
      expect(vides.includes('recos:ubm-1.externalIds'), JSON.stringify(valeur)).toBe(vide);
      expect(vides.includes('mentions:ubm-1.sourceRef'), JSON.stringify(valeur)).toBe(vide);
    }
  });

  it('R-V1, R-V6 : un lien à adresse ou libellé vide est signalé, sans bloquer', () => {
    for (const valeur of [null, '']) {
      const c = corpus();
      (c.recos[0].donnees as Json).links = [{ label: 'YouTube', url: valeur }];
      (c.recos[1].donnees as Json).links = [{ label: valeur, url: 'https://www.youtube.com/@a' }];
      const r = analyser(c);
      expect(r.bloquants.find((v) => v.regle === 'type-champ')?.ids ?? [], JSON.stringify(valeur)).toEqual([]);
      expect(r.avertissements.find((v) => v.regle === 'valeur-vide')?.ids, JSON.stringify(valeur)).toEqual(
        ['recos:ubm-1.links', 'recos:ubm-2.links'],
      );
    }
  });

  it('R-V3 : guestWork à false est bloquant, « aucun false »', () => {
    const c = corpus();
    (c.mentions[0].donnees as Json).guestWork = false;
    expect(analyser(c).bloquants.find((v) => v.regle === 'type-champ')?.ids).toEqual(['mentions:ubm-1.guestWork']);
  });

  it('redirections : adresses et cibles du mauvais type', () => {
    for (const valeur of HOSTILES) {
      const c = corpus();
      c.redirections = { '/s/oeuvre/x': valeur, [String(valeur)]: '/s/oeuvre/i1' };
      const r = analyser(c);
      expect(r.bloquants.some((v) => v.regle === 'redirection-format')).toBe(true);
    }
  });
});

describe('règle C : concordance avec le schéma (`schemas.ts`)', () => {
  it('les collections jugées sont celles qui ont un schéma', () => {
    expect(Object.keys(SCHEMAS).sort()).toEqual([...COLLECTIONS].sort());
  });

  it('les statuts et les natures des recos et des mentions sont ceux du schéma', () => {
    const listes = (motif: RegExp): string[][] =>
      [...SCHEMA.matchAll(motif)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
    // Deux fois chacun : la reco, puis la mention. La nature des liens (défaut `info`) est une autre liste.
    expect(listes(/\bstatus: z\.enum\(\[([^\]]*)\]\)/g)).toEqual([[...STATUTS], [...STATUTS]]);
    expect(listes(/\bkind: z\.enum\(\[([^\]]*)\]\)\.default\('reco'\)/g)).toEqual([[...NATURES], [...NATURES]]);
  });

  it('les formats fermés de la source, de l’œuvre et de la mention sont ceux du schéma', () => {
    const regex = (champ: string): string[] =>
      [...SCHEMA.matchAll(new RegExp(`\\b${champ}: z\\.string\\(\\)\\.regex\\(/(.+?)/\\)`, 'g'))].map((m) => m[1]);
    // Le premier `id` est celui des sources, les deux suivants ceux des œuvres et des mentions. La
    // source de la V2 porte en plus, en tête, la borne de sa colonne `CLE(64)` (PR04-D23, 16/11).
    const BORNE = '(?=.{1,64}$)';
    expect(FORMATS.source.source.startsWith(`^${BORNE}`)).toBe(true);
    expect(regex('id')).toEqual([FORMATS.source.source.replace(BORNE, ''), FORMATS.oeuvre.source, FORMATS.citation.source]);
    expect(regex('itemId')).toEqual([FORMATS.oeuvre.source]);
  });
});
