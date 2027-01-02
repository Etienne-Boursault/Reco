/**
 * La forme des listes d'une source, telle qu'elle voyage de venus au site
 * (plan PR-LISTES, choix L-2, 31/12/2026) : noms, adresses `https`, nombres de
 * titres, identifiants d'œuvres. Stricte : un champ de plus est refusé. Sans
 * `node:fs` : le canal l'importe, `donnees.ts` aussi, qui en tire ses types.
 */
import { z } from 'astro/zod';
import { FORMATS } from '../catalog/formes.ts';

export const GENRES = ['film', 'serie', 'livre', 'bd'] as const;

const adresse = z.url({ protocol: /^https$/ });
const nombre = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Une playlist publiée à la fois sur Spotify et sur Deezer. */
const PLAYLIST = z.strictObject({
  /** Nom tel que publié : « Toutes les recos musicales », « Saison 6 ». */
  nom: z.string(),
  /** Numéro de saison ; `null` pour la playlist qui cumule tout. */
  saison: nombre.nullable(),
  spotify: adresse,
  deezer: adresse,
  /** Nombre de titres sur chaque plateforme (ils peuvent diverger un temps). */
  titres: z.strictObject({ spotify: nombre, deezer: nombre }),
});

/** Une liste SensCritique : son adresse et les fiches du site qu'elle contient, récentes d'abord. */
const contenu = { url: adresse, oeuvres: z.array(z.string().regex(FORMATS.oeuvre)) };

/**
 * La liste des œuvres recommandées d'un genre et, s'il y en a une, celle des
 * œuvres seulement évoquées (kind `citation`).
 */
const LISTE_SENSCRITIQUE = z.strictObject({ genre: z.enum(GENRES), ...contenu, evoquees: z.strictObject(contenu).optional() });

export const LISTES = z.strictObject({
  toutes: PLAYLIST.nullable(),
  /** Les saisons présentes sur les deux plateformes, de la plus récente à la plus ancienne. */
  saisons: z.array(PLAYLIST),
  senscritique: z.array(LISTE_SENSCRITIQUE),
});

export type Genre = (typeof GENRES)[number];
export type Playlist = z.infer<typeof PLAYLIST>;
export type ListeSensCritique = z.infer<typeof LISTE_SENSCRITIQUE>;
export type Listes = z.infer<typeof LISTES>;
