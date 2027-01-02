/**
 * Les ajouts facultatifs de PR-MC au schéma Zod (`02` § 2.2, § 4.2, § 4.6), et
 * la concordance entre le modèle et le schéma pour les listes qu'il reprend
 * (règle C de `05` § 0). La référence de source de `schemas.ts` est aussi
 * comparée à celle d'Astro (F2).
 */
import { reference } from 'astro:content';
import { describe, expect, it } from 'vitest';
import { ETHIQUES_LIEN, KINDS_LIEN } from '../../src/lib/catalog/liensOeuvre.ts';
import { CHAMPS_VUE_RECO, CLES_EXTERNES_RECO } from '../../src/lib/catalog/modele.ts';
import { SCHEMAS } from '../../src/lib/catalog/schemas.ts';

type Schema = { safeParse: (v: unknown) => { success: boolean; data?: Record<string, unknown> }; shape: Record<string, any> };
const schema = (nom: keyof typeof SCHEMAS): Schema => SCHEMAS[nom] as unknown as Schema;
const items = schema('items');
const mentions = schema('mentions');
const recos = schema('recos');

/** Les clés d'un objet Zod, sous `.optional()`, `.partial()` ou `.nullable()`. */
function cles(s: any): string[] {
  let x = s;
  while (x && !x.shape && (x.unwrap || x._def?.innerType)) x = x.unwrap ? x.unwrap() : x._def.innerType;
  return Object.keys(x.shape).sort();
}
/** Les valeurs d'une énumération Zod, sous `.optional()` ou `.default()`. */
function options(s: any): string[] {
  let x = s;
  while (x && !x.options && (x.unwrap || x._def?.innerType)) x = x.unwrap ? x.unwrap() : x._def.innerType;
  return [...x.options].sort();
}

const OEUVRE = { id: 'i1', types: ['album'], title: 'T' };

describe('les ajouts facultatifs du schéma des œuvres', () => {
  it('accepte une œuvre sans aucun d’eux : le corpus actuel reste valide', () => {
    expect(items.safeParse(OEUVRE).success).toBe(true);
  });
  it('accepte les identifiants deezer, imdb, website et youtube, refuse null et une adresse invalide (R-V1)', () => {
    const ids = { deezer: 'https://www.deezer.com/album/1', imdb: 'tt1', website: 'https://site.fr', youtube: 'abc' };
    expect(items.safeParse({ ...OEUVRE, externalIds: ids }).data?.externalIds).toEqual(ids);
    for (const cle of ['deezer', 'imdb', 'website', 'youtube']) expect(items.safeParse({ ...OEUVRE, externalIds: { [cle]: null } }).success, cle).toBe(false);
    expect(items.safeParse({ ...OEUVRE, externalIds: { deezer: 'pas une url' } }).success).toBe(false);
  });
  it('accepte links et les attributs des customLinks, sans valeur par défaut ajoutée', () => {
    const lien = { label: 'Deezer', url: 'https://www.deezer.com/album/1' };
    const d = items.safeParse({ ...OEUVRE, links: [lien, { ...lien, kind: 'streaming', ethics: 'indie', logoUrl: 'https://x.fr/l.png', region: 'FR' }], customLinks: [{ ...lien, logoUrl: 'https://x.fr/l.png' }] }).data!;
    expect(d.links).toEqual([lien, { ...lien, kind: 'streaming', ethics: 'indie', logoUrl: 'https://x.fr/l.png', region: 'FR' }]);
    expect(d.customLinks).toEqual([{ ...lien, logoUrl: 'https://x.fr/l.png' }]);
    expect(items.safeParse({ ...OEUVRE, links: [{ ...lien, kind: 'billet' }] }).success).toBe(false);
  });
});

describe('releaseDate (R4 B, 27/11 ; « Q1 A », 7/12/2026) : la date de sortie annoncée, sur la fiche et sur la carte', () => {
  // Sans le champ au schéma, Zod le retire à la lecture : la date posée sur une fiche n'atteindrait jamais le modèle.
  const DATES: Record<string, boolean> = {
    '2026-12-07': true, '2028-02-29': true, '2026-02-30': false, '2027-02-29': false, '2026-13-01': false,
    '2026-12-7': false, '20261207': false, '07/12/2026': false, bientôt: false, '': false,
    '２０２６-12-07': false, // chiffres pleine chasse : la règle Python d'`Item` les accepte, le schéma les refuse (R4a-T2)
  };
  it('est facultatif, au format date ISO, sur la fiche comme sur la carte', () => {
    for (const [nom, champ] of [['fiche', items.shape.releaseDate], ['carte', recos.shape.releaseDate]] as const) {
      expect(champ, nom).toBeDefined();
      expect(champ.safeParse(undefined).success, `${nom} sans date`).toBe(true);
      for (const [v, ok] of Object.entries(DATES)) expect(champ.safeParse(v).success, `${nom} ${v}`).toBe(ok);
      expect(champ.safeParse(null).success, `${nom} null`).toBe(false);
      expect(champ.safeParse(20261207).success, `${nom} nombre`).toBe(false);
    }
  });
  it('est gardé tel quel à la lecture d’une fiche, et refuse une date fausse', () => {
    expect(items.safeParse({ ...OEUVRE, releaseDate: '2026-12-07' }).data?.releaseDate).toBe('2026-12-07');
    expect(items.safeParse({ ...OEUVRE, releaseDate: '2026-02-30' }).success).toBe(false);
  });
});

describe('creatorFlag (PR-SIGNALEMENTS, SIG-D1) : déclaré sur la fiche et la carte pour que les pages en aient le type', () => {
  const FLAG = { situation: 'Situation inventée.', source: 'https://exemple.fr/s', severity: 'condamnation' };
  it('est facultatif, gardé tel quel à la lecture (sans lui, Zod le retire), et sa gravité est obligatoire', () => {
    for (const [nom, champ] of [['fiche', items.shape.creatorFlag], ['carte', recos.shape.creatorFlag]] as const) {
      expect(champ, nom).toBeDefined();
      expect(champ.safeParse(undefined).success, `${nom} sans signalement`).toBe(true);
      expect(champ.safeParse(FLAG).data, nom).toEqual(FLAG);
      expect(champ.safeParse({ ...FLAG, severity: undefined }).success, `${nom} sans gravité`).toBe(false);
      expect(champ.safeParse({ ...FLAG, severity: 'rumeur' }).success, `${nom} gravité inconnue`).toBe(false);
    }
  });
});

describe('la table des adresses que Python reprend (`est_adresse`, `tests/test_domain_modele_v2.py`)', () => {
  const ADRESSES_ZOD: Record<string, boolean> = {
    sp: false, 'https://x': true, 'https://x.fr/a': true, 'mailto:a@b': true, 'x:y': true, 'http://': false,
    'https://a b.fr': false, 'ftp://h/p': true, 'https://localhost': true, 'javascript:alert(1)': true, '//x.fr': false,
  };
  it('est celle du vrai schéma de l’œuvre (`externalIds.deezer`)', () => {
    for (const [v, ok] of Object.entries(ADRESSES_ZOD)) expect(items.safeParse({ ...OEUVRE, externalIds: { deezer: v } }).success, v).toBe(ok);
  });
});

describe('la note de la citation', () => {
  it('est un champ facultatif de la mention', () => {
    const m = { id: 'ubm-1', itemId: 'i1', sourceRef: { sourceId: 's' } };
    expect(mentions.safeParse(m).success).toBe(true);
    expect(mentions.safeParse({ ...m, note: 'n' }).data?.note).toBe('n');
    expect(mentions.safeParse({ ...m, note: 3 }).success).toBe(false);
  });
});

describe('sourceId : la référence de source, comme reference() d’Astro', () => {
  // [valeur, ce qui est rendu ; `null` = refusée]
  const CAS: [unknown, object | null][] = [
    ['un', { id: 'un', collection: 'sources' }],
    ['', { id: '', collection: 'sources' }],
    [{ id: 'un', collection: 'sources' }, { id: 'un', collection: 'sources' }],
    [{ id: 'un', collection: 'sources', enTrop: 1 }, { id: 'un', collection: 'sources' }],
    [{ id: 'un', collection: 'recos' }, null],
    [{ id: 'un' }, null],
    [{ id: 1, collection: 'sources' }, null],
    [{ collection: 'sources' }, null],
    [null, null],
    [undefined, null],
    [true, null],
    [['un'], null],
  ];
  it.each([['d’Astro', reference('sources')], ['des épisodes', SCHEMAS.episodes.shape.sourceId], ['des recos', SCHEMAS.recos.shape.sourceId]])('celle %s rend et refuse les mêmes valeurs', (_, s) => {
    for (const [v, rendu] of CAS) {
      const r = (s as unknown as Schema).safeParse(v);
      expect(r.success ? r.data : null, JSON.stringify(v)).toEqual(rendu);
    }
  });
});

describe('concordance du modèle et du schéma (règle C)', () => {
  it('CLES_EXTERNES_RECO sont les identifiants du schéma des recos', () => {
    expect([...CLES_EXTERNES_RECO].sort()).toEqual(cles(recos.shape.externalIds));
  });
  it('les champs de la vue reco sont tous des champs du schéma des recos', () => {
    const champs = Object.keys(recos.shape);
    expect(CHAMPS_VUE_RECO.filter((c) => !champs.includes(c))).toEqual([]);
  });
  it('les natures et les éthiques des liens sont celles du schéma, pour la reco comme pour l’œuvre', () => {
    const elementReco = recos.shape.links._def.innerType.element; // `links` : `.default([])` autour du tableau
    expect(options(elementReco.shape.kind)).toEqual([...KINDS_LIEN].sort());
    expect(options(elementReco.shape.ethics)).toEqual([...ETHIQUES_LIEN].sort());
    const elementOeuvre = items.shape.links.unwrap().element;
    expect(options(elementOeuvre.shape.kind)).toEqual([...KINDS_LIEN].sort());
    expect(options(elementOeuvre.shape.ethics)).toEqual([...ETHIQUES_LIEN].sort());
  });
});
