/**
 * La liste fermée des champs publiés (LISTE-FERMEE, `02` § 2.3, ADR 0055,
 * décision TQ A) : le schéma strict de la ligne de chaque table, que le
 * constructeur applique à ce qu'il publie et que le site appliquera à ce qu'il
 * reçoit (`03` § 3.3, étape 6 ; PR-07). La liste, établie en lisant les pages
 * le 15/11, est dans `annexes/liste-fermee-champs.md`, avec la page qui lit
 * chaque champ et les défauts que le lecteur de PR-04 rétablit.
 *
 * Choix qui peuvent surprendre (PR03-D7, PR03-D8, PR-03b, 16/11) :
 * - chaque objet, à chaque niveau (`theme`, `theme.colors`, `support[]`,
 *   `vignettes`, `vignettes.mq`, `vignettes.hq`, `externalIds`), est un
 *   `z.strictObject` : une clé inconnue, un type faux ou un `null` est refusé ;
 * - le nom d'une vignette suit `FORMAT_NOM_VIGNETTE` (PR10-D1, 24/11/2026) :
 *   hors format, c'est un bloquant LISTE-FERMEE, jamais une image non servie ;
 * - aucun `default`, `transform`, `preprocess` ni `coerce` : le schéma vérifie,
 *   il ne change jamais une valeur, et il ne rend que des problèmes
 *   (`problemesDeLigne`) ; c'est l'objet projeté qui est publié, jamais une
 *   sortie de Zod (un test lit ce fichier) ;
 * - la liste s'écrit une fois, dans la forme des schémas ; la projection
 *   (`projeter`) en lit les clés (décision de PR-03b, 16/11, F2) ;
 * - `date` est un instant ISO à trois décimales, tiré d'une grammaire fermée
 *   (`instantIso`) : jamais `new Date(texte)` sur une forme libre, qui lirait
 *   une heure sans `Z` à l'heure locale de la machine ;
 * - les types d'une œuvre et les plateformes de `support[]` sont les listes de
 *   `schemas.ts`, importées (F2).
 *
 * Aucun module virtuel `astro:*` : le site l'importera tel quel (PR-07).
 */
import { z } from 'astro/zod';
import { SEVERITES_SIGNALEMENT, SOURCE_SIGNALEMENT } from './creatorFlags.ts';
import type { Table } from './empreinte.ts';
import { estObjet, NATURES } from './formes.ts';
import { REGLES_LIENS } from './liens.ts';
import { CLES_EXTERNES_RECO } from './modele.ts';
import { ITEM_TYPES, PLATEFORMES_SOUTIEN } from './schemas.ts';
import { FORMAT_NOM_VIGNETTE } from './vignettesPublication.ts';

type Json = Record<string, unknown>;

/** Les 13 clés de `CLES_EXTERNES_RECO`, plus `openlibrary`, que lit la fiche (`aggregator.ts`). */
export const CLES_EXTERNES_OEUVRE = [...CLES_EXTERNES_RECO, 'openlibrary'] as const;

const MINUTAGE = /^\d{2}:\d{2}:\d{2}$/;
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;
const JOUR = /^(\d{4})-(\d{2})-(\d{2})$/;
const SECONDE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

/**
 * La date d'un épisode en instant ISO (PR03-D8, I5 ; § 16 du plan, m5), ou
 * `undefined` hors de la grammaire : `AAAA-MM-JJ` devient
 * `AAAA-MM-JJT00:00:00.000Z` ; `AAAA-MM-JJTHH:MM:SSZ` et
 * `AAAA-MM-JJTHH:MM:SS.sssZ` deviennent leur forme à trois décimales. L'instant
 * est construit par `Date.UTC`, puis relu : il doit redonner le texte (une
 * date qui n'existe pas, `2021-02-30`, ne le redonne pas). Une année avant
 * 1000 est refusée : `toISOString` l'écrirait sur quatre chiffres, mais
 * `Date.UTC` lit les années 0 à 99 comme 1900 à 1999.
 */
export function instantIso(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const forme = JOUR.test(v) ? `${v}T00:00:00.000Z` : SECONDE.test(v) ? `${v.slice(0, -1)}.000Z` : v;
  const m = INSTANT.exec(forme);
  if (m === null || Number(m[1]) < 1000) return undefined;
  const [an, mois, jour, h, min, s, ms] = m.slice(1).map(Number);
  const instant = new Date(Date.UTC(an, mois - 1, jour, h, min, s, ms));
  return instant.toISOString() === forme ? forme : undefined;
}

const estAdresse = (v: string): boolean => {
  try {
    new URL(v);
    return true;
  } catch {
    return false;
  }
};
/** Un texte bien formé : une substitution isolée ferait lever le JSON canonique de l'export (revue 1 de PR-03b, point 7). */
const texte = z.string().refine((v) => v.isWellFormed(), 'texte mal formé (substitution isolée)');
const adresse = texte.refine(estAdresse, 'pas une adresse lisible par new URL');
const textes = z.array(texte).min(1);
const entier = z.number().int();
/** PR10-D1 : le nom d'une vignette suit le format fermé, celui que le site sert. */
const vignette = z.strictObject({ nom: texte.regex(FORMAT_NOM_VIGNETTE, 'nom hors de FORMAT_NOM_VIGNETTE (PR10-D1)'), sha256: texte.regex(/^[0-9a-f]{64}$/) });
/** Les formes d'`itemExternalIds` du schéma des œuvres de la V1 (revue 1 de PR-03b, point 9). */
const FORME_ID: Partial<Record<(typeof CLES_EXTERNES_OEUVRE)[number], z.ZodType>> = {
  tmdb: entier, tmdbType: z.enum(['movie', 'tv']), deezer: adresse, website: adresse,
};
const ids = Object.fromEntries(CLES_EXTERNES_OEUVRE.map((c) => [c, (FORME_ID[c] ?? texte).optional()]));
const kindLien = z.enum(REGLES_LIENS.kinds as [string, ...string[]]);
const ethique = z.enum(REGLES_LIENS.ethiques as [string, ...string[]]);
const baseLien = { id: texte, oeuvreId: texte, rang: entier.min(0), url: adresse, region: texte.optional() };

const COULEURS = z.strictObject({
  bg: texte, surface: texte, text: texte, muted: texte, accent: texte, accentText: texte.optional(),
});
const SOUTIEN = z.strictObject({ platform: z.enum(PLATEFORMES_SOUTIEN), url: adresse, label: texte.optional() });
const VIGNETTES = z.strictObject({ mq: vignette.optional(), hq: vignette.optional() });
const IDENTIFIANTS = z.strictObject(ids);

export const SCHEMA_SOURCE = z.strictObject({
  id: texte, title: texte, tagline: texte.optional(), hosts: textes.optional(),
  description: texte.optional(), rssUrl: adresse.optional(), youtubeChannel: adresse.optional(),
  website: adresse.optional(), theme: z.strictObject({ colors: COULEURS }), support: z.array(SOUTIEN).min(1).optional(),
  enabled: z.boolean().optional(),
});
export const SCHEMA_EPISODE = z.strictObject({
  guid: texte, sourceId: texte, number: entier.optional(), season: entier.optional(), title: texte,
  youtubeTitle: texte.optional(), date: texte.refine((d) => instantIso(d) === d, 'pas un instant AAAA-MM-JJTHH:MM:SS.sssZ').optional(),
  youtubeUrl: adresse.optional(), imageUrl: adresse.optional(), youtubeDuration: entier.optional(),
  description: texte.optional(), guests: textes.optional(), vignettes: VIGNETTES.optional(),
});
/** SIG-D1 : le signalement du créateur, calculé depuis le fichier des signalements et publié sans les noms. */
const SIGNALEMENT = z.strictObject({
  situation: texte.regex(/\S/), source: texte.regex(SOURCE_SIGNALEMENT), severity: z.enum(SEVERITES_SIGNALEMENT),
});
export const SCHEMA_OEUVRE = z.strictObject({
  id: texte, title: texte.min(1), types: z.array(z.enum(ITEM_TYPES)).min(1), creator: texte.optional(),
  year: entier.min(1800).max(2100).optional(), releaseDate: z.iso.date().optional(), // R4 B (27/11) : date de sortie annoncée, de l'œuvre seule
  externalIds: IDENTIFIANTS.optional(), linkOverrides: z.record(texte, texte).optional(),
  creatorFlag: SIGNALEMENT.optional(),
});
/** Un lien de `links` (`lien`) ou de `customLinks` (`perso`). */
export const SCHEMA_LIEN = z.strictObject({
  ...baseLien, liste: z.enum(['lien', 'perso']), label: texte, kind: kindLien.optional(), ethics: ethique.optional(),
  logoUrl: adresse.optional(),
});
/** Un diffuseur de `watchProviders` (`diffuseur`). */
export const SCHEMA_DIFFUSEUR = z.strictObject({ ...baseLien, liste: z.literal('diffuseur'), name: texte, ethics: ethique.optional() });
export const SCHEMA_CITATION = z.strictObject({
  id: texte, itemId: texte, sourceId: texte, episodeGuid: texte, kind: z.enum(NATURES),
  status: z.literal('validated'), timestamp: texte.regex(MINUTAGE).optional(),
  transcriptSource: z.enum(['youtube', 'acast']).optional(), quote: texte.optional(), recommendedBy: texte.optional(),
  guestWork: z.literal(true).optional(), extractors: textes.optional(), note: texte.optional(),
});
export const SCHEMA_REDIRECTION = z.strictObject({ de: texte, vers: texte });

/** Les formes imbriquées, pour la projection. */
export const FORMES_IMBRIQUEES = { couleurs: COULEURS, soutien: SOUTIEN, identifiants: IDENTIFIANTS } as const;

type Schema = { shape: Record<string, unknown>; safeParse: (v: unknown) => { success: boolean; error?: { issues: Issue[] } } };
interface Issue {
  path: PropertyKey[];
  message: string;
  keys?: string[];
}

/** Le schéma d'une ligne : celui de sa liste pour un lien. */
function schemaDe(table: Table, ligne: unknown): Schema {
  if (table === 'liens') return (estObjet(ligne) && ligne.liste === 'diffuseur' ? SCHEMA_DIFFUSEUR : SCHEMA_LIEN) as unknown as Schema;
  const schemas = { sources: SCHEMA_SOURCE, episodes: SCHEMA_EPISODE, oeuvres: SCHEMA_OEUVRE, citations: SCHEMA_CITATION, redirections: SCHEMA_REDIRECTION };
  return schemas[table] as unknown as Schema;
}

/** Les champs d'une table au premier niveau ; ceux d'un lien sont dans `SCHEMA_LIEN` et `SCHEMA_DIFFUSEUR`. */
export function champsPublies(table: Exclude<Table, 'liens'>): string[] {
  return Object.keys(schemaDe(table, undefined).shape);
}

/** Les seules clés de `champs` que porte `d`, dans cet ordre ; une valeur absente n'est pas écrite. */
export function projeter(d: Json, champs: readonly string[]): Json {
  const sortie: Json = {};
  for (const c of champs) if (d[c] !== undefined) sortie[c] = d[c];
  return sortie;
}

export interface ProblemeLigne {
  /** Le chemin du champ dans la ligne (`theme.colors.bg`, `support[0].url`), vide pour la ligne entière. */
  champ: string;
  message: string;
}

const chemin = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((c, p) => (typeof p === 'number' ? `${c}[${p}]` : c === '' ? String(p) : `${c}.${String(p)}`), '');

/** Le message d'un champ hors de la liste fermée : son nom est celui lu dans la ligne (revue de PR-04b-1, tour 2). */
export const HORS_LISTE_FERMEE = 'champ hors de la liste fermée';
/** Le champ d'un problème, à journaliser : son nom s'il est de la liste fermée, « champ inconnu » sinon (PR04-D60). */
export const champNomme = (p: { champ?: string; message: string }): string | undefined => (p.message === HORS_LISTE_FERMEE ? 'champ inconnu' : p.champ);

/** Les problèmes d'une ligne au regard de son schéma strict ; aucun pour une ligne conforme. Ne rend jamais de données. */
export function problemesDeLigne(table: Table, ligne: unknown): ProblemeLigne[] {
  const r = schemaDe(table, ligne).safeParse(ligne);
  if (r.success) return [];
  return (r.error as { issues: Issue[] }).issues.flatMap((i) =>
    i.keys !== undefined
      ? i.keys.map((k) => ({ champ: chemin([...i.path, k]), message: HORS_LISTE_FERMEE }))
      : [{ champ: chemin(i.path), message: i.message }],
  );
}
