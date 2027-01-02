/**
 * Le modèle canonique (`02` § 1 à § 4) et la vue reco (`02` § 11).
 *
 * L'œuvre porte ce qui la décrit, liens compris ; la citation ce qui dépend de
 * l'épisode, et aucun lien. La reco n'est plus qu'une vue calculée : `vueReco`
 * rend la forme que les pages lisent aujourd'hui, celle des fichiers de
 * `src/content/recos/`, que le schéma Zod transforme ensuite. Aucune page ne la
 * lit encore : elles y passeront au lot 8 (`05` § 3).
 */
import type { Ethics, RecoLinkKind } from '../../data/merchants';
import type { CreatorFlagPublie } from './creatorFlags.ts';
import { estObjet } from './formes.ts';

export type Json = Record<string, unknown>;

/** Un lien de l'œuvre (`02` § 4.2). */
export interface Lien {
  url: string;
  label: string;
  kind?: RecoLinkKind;
  ethics?: Ethics;
  logoUrl?: string;
  region?: string;
}

/** Un diffuseur « où regarder » de l'œuvre (`02` § 4.2). */
export interface Diffuseur {
  name: string;
  url: string;
  region?: string;
  ethics?: Ethics;
}

/** Identifiants externes de l'œuvre (`02` § 4.6) ; `tmdb` est un entier (R-V7). */
export type IdentifiantsExternes = Record<string, string | number>;

export interface Oeuvre {
  id: string;
  title: string;
  types: string[];
  creator?: string;
  year?: number;
  /** R4 B (27/11) : date de sortie annoncée `AAAA-MM-JJ`, propre à la fiche ; la carte n'en garde qu'un miroir. */
  releaseDate?: string;
  /** SIG-D1 : le signalement du créateur, calculé à la publication, jamais lu dans une fiche. */
  creatorFlag?: CreatorFlagPublie;
  aliases?: string[];
  externalIds?: IdentifiantsExternes;
  links?: Lien[];
  customLinks?: Lien[];
  watchProviders?: Diffuseur[];
  linkOverrides?: Record<string, string>;
}

export type Nature = 'reco' | 'citation';
export type Statut = 'draft' | 'validated' | 'discarded';

/** La citation (« la mention ») : aucun champ de lien (`02` § 2.2). */
export interface Citation {
  id: string;
  itemId: string;
  sourceId: string;
  episodeGuid: string;
  /** R-V5 : toujours écrits. */
  kind: Nature;
  status: Statut;
  timestamp?: string;
  transcriptSource?: string;
  quote?: string;
  recommendedBy?: string;
  /** R-V3 : vrai ou absent. */
  guestWork?: true;
  extractors?: string[];
  note?: string;
}

/**
 * Une valeur de la reco gardée telle quelle, par citation et par champ de la
 * vue, tant qu'un écart n'est pas décidé : la vue ne change pas sans décision
 * (`02` § 3.2, C2 et C3). C'est le miroir de la transition (`02` § 8).
 */
export type Gel = Record<string, unknown>;

export interface Modele {
  oeuvres: Map<string, Oeuvre>;
  citations: Map<string, Citation>;
  gels: Map<string, Gel>;
}

// --- La vue reco ----------------------------------------------------------------------

/** Les champs de la vue reco, dans l'ordre de `02` § 11. */
export const CHAMPS_VUE_RECO = [
  'id', 'sourceId', 'episodeGuid', 'timestamp', 'quote', 'recommendedBy', 'kind', 'guestWork', 'status',
  'extractors', 'transcriptSource', 'note', 'title', 'creator', 'types', 'year', 'externalIds', 'links',
  'linkOverrides', 'customLinks',
] as const;

/** Les identifiants externes du schéma des recos (`src/lib/catalog/schemas.ts`, collection `recos`). */
export const CLES_EXTERNES_RECO = [
  'tmdb', 'tmdbType', 'imdb', 'isbn', 'musicbrainz', 'youtube', 'youtubeChannelId', 'instagram', 'tiktok',
  'website', 'watchPage', 'deezer', 'spotify',
] as const;

const estAdresse = (v: string): boolean => {
  try {
    new URL(v);
    return true;
  } catch {
    return false;
  }
};

/**
 * Les contraintes du schéma des recos sur leurs identifiants, plus strictes
 * que celles de l'œuvre : des adresses pour `website`, `watchPage`, `deezer`
 * et `spotify` (`.url()` de Zod, qui accepte ce que `new URL` accepte), le
 * format `UC…` de `youtubeChannelId`, la liste de `tmdbType`. Un test
 * vérifie qu'elles disent la même chose que le schéma.
 */
const VALIDE_RECO: Partial<Record<(typeof CLES_EXTERNES_RECO)[number], (v: string) => boolean>> = {
  website: estAdresse,
  watchPage: estAdresse,
  deezer: estAdresse,
  spotify: estAdresse,
  youtubeChannelId: (v) => /^UC[\w-]{22}$/.test(v),
  tmdbType: (v) => v === 'movie' || v === 'tv',
};

function identifiantsReco(ids: IdentifiantsExternes): { valides: Record<string, string>; refuses: string[] } {
  const valides: Record<string, string> = {};
  const refuses: string[] = [];
  for (const cle of CLES_EXTERNES_RECO) {
    const v = ids[cle];
    if (v === undefined) continue;
    const texte = String(v);
    if (VALIDE_RECO[cle]?.(texte) === false) refuses.push(cle);
    else valides[cle] = texte;
  }
  return { valides, refuses };
}

/**
 * Les identifiants externes de l'œuvre dans la forme des recos : `tmdb` en
 * texte, les seules clés de leur schéma, et seulement les valeurs que ce
 * schéma accepte. Une valeur refusée n'entre pas dans la vue ; la
 * normalisation la signale (`identifiantsHorsSchemaReco`).
 */
export function externalIdsReco(ids: IdentifiantsExternes | undefined): Record<string, string> | undefined {
  if (ids === undefined) return undefined;
  const { valides } = identifiantsReco(ids);
  return Object.keys(valides).length > 0 ? valides : undefined;
}

/** Les clés dont la valeur de l'œuvre serait refusée par le schéma des recos. */
export function identifiantsHorsSchemaReco(ids: IdentifiantsExternes | undefined): string[] {
  return ids === undefined ? [] : identifiantsReco(ids).refuses;
}

const sans = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Un lien de l'œuvre dans la forme des recos, avec les valeurs par défaut du schéma (`info`, `neutral`). */
export function lienReco(l: Lien): Json {
  return { label: l.label, url: l.url, kind: l.kind ?? 'info', ethics: l.ethics ?? 'neutral' };
}

/**
 * `vueReco(m)` (`02` § 11) : la citation, et son œuvre pour le titre, le
 * créateur, les types, l'année, les identifiants et les liens. Le gel remet
 * les valeurs de la reco d'origine que rien n'a encore décidé de changer.
 */
export function vueReco(m: Citation, o: Oeuvre, gel: Gel = {}): Json {
  const vue: Json = sans({
    id: m.id,
    sourceId: m.sourceId,
    episodeGuid: m.episodeGuid,
    timestamp: m.timestamp,
    quote: m.quote,
    recommendedBy: m.recommendedBy,
    kind: m.kind,
    guestWork: m.guestWork,
    status: m.status,
    extractors: m.extractors,
    transcriptSource: m.transcriptSource,
    note: m.note,
    title: o.title,
    creator: o.creator,
    types: o.types,
    year: o.year,
    // R4 B (27/11) : la date de l'œuvre, hors `CHAMPS_VUE_RECO` : le miroir de la carte n'est jamais comparé.
    releaseDate: o.releaseDate,
    creatorFlag: o.creatorFlag,
    externalIds: externalIdsReco(o.externalIds),
    links: (o.links ?? []).map(lienReco),
    linkOverrides: o.linkOverrides,
    customLinks: o.customLinks?.map((l) => sans({ label: l.label, url: l.url, logoUrl: l.logoUrl })),
  });
  for (const [champ, valeur] of Object.entries(gel)) {
    if (champ.startsWith('externalIds.')) {
      const ids = { ...(estObjet(vue.externalIds) ? vue.externalIds : {}) };
      const cle = champ.slice('externalIds.'.length);
      if (valeur === undefined) delete ids[cle];
      else ids[cle] = valeur;
      if (Object.keys(ids).length > 0) vue.externalIds = ids;
      else delete vue.externalIds;
    } else if (valeur === undefined) {
      delete vue[champ];
    } else {
      vue[champ] = valeur;
    }
  }
  return vue;
}

// --- La reco telle que Zod la donne aux pages ------------------------------------------

/**
 * Les champs de `vueReco` d'une reco de la V1, tels que le schéma Zod des
 * recos les rend : valeurs par défaut (`kind`, `status`, `links` et, dans
 * chaque lien, `kind` et `ethics`), clés inconnues retirées. Le test
 * d'aller-retour vérifie que cette émulation dit la même chose que le vrai
 * schéma, reco par reco (règle C de `05` § 0).
 */
export function formeReco(r: Json): Json {
  const liste = (v: unknown): Json[] | undefined => (Array.isArray(v) ? v.map((x) => (estObjet(x) ? x : {})) : undefined);
  const ids = estObjet(r.externalIds)
    ? sans(Object.fromEntries(CLES_EXTERNES_RECO.map((c) => [c, (r.externalIds as Json)[c]])))
    : undefined;
  return sans({
    id: r.id,
    sourceId: r.sourceId,
    episodeGuid: r.episodeGuid,
    timestamp: r.timestamp,
    quote: r.quote,
    recommendedBy: r.recommendedBy,
    kind: r.kind ?? 'reco',
    guestWork: r.guestWork,
    status: r.status ?? 'draft',
    extractors: r.extractors,
    transcriptSource: r.transcriptSource,
    note: r.note,
    title: r.title,
    creator: r.creator,
    types: r.types,
    year: r.year,
    releaseDate: r.releaseDate,
    creatorFlag: r.creatorFlag,
    externalIds: ids,
    links: (liste(r.links) ?? []).map((l) => sans({ label: l.label, url: l.url, kind: l.kind ?? 'info', ethics: l.ethics ?? 'neutral' })),
    linkOverrides: r.linkOverrides,
    customLinks: liste(r.customLinks)?.map((l) => sans({ label: l.label, url: l.url, logoUrl: l.logoUrl })),
  });
}

// --- Comparer deux vues ----------------------------------------------------------------

/** JSON aux clés triées : deux valeurs égales ont le même texte. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (estObjet(v)) {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

/**
 * C1 de représentation, sans effet sur une page : absent, `null`, liste ou
 * objet vides sont une même absence (R-V2, R-V4), et `guestWork` faux vaut
 * absent (R-V3 ; les pages le lisent par `=== true`).
 */
function absence(champ: string, v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (estObjet(v)) return Object.keys(v).length === 0;
  return champ === 'guestWork' && v === false;
}

export function memeValeur(champ: string, a: unknown, b: unknown): boolean {
  const va = absence(champ, a);
  const vb = absence(champ, b);
  if (va || vb) return va && vb;
  return stable(a) === stable(b);
}

/**
 * Les champs de la vue où deux recos diffèrent, `externalIds` clé par clé
 * (`externalIds.tmdb`…), après les seules équivalences de `memeValeur`.
 */
export function champsDifferents(a: Json, b: Json): string[] {
  const diff: string[] = [];
  for (const champ of CHAMPS_VUE_RECO) {
    if (champ === 'externalIds') {
      const ia = estObjet(a.externalIds) ? a.externalIds : {};
      const ib = estObjet(b.externalIds) ? b.externalIds : {};
      for (const cle of [...new Set([...Object.keys(ia), ...Object.keys(ib)])].sort()) {
        if (!memeValeur(cle, ia[cle], ib[cle])) diff.push(`externalIds.${cle}`);
      }
    } else if (!memeValeur(champ, a[champ], b[champ])) {
      diff.push(champ);
    }
  }
  return diff;
}

/** La valeur d'un champ de la vue, `externalIds.<clé>` compris. */
export function valeurDe(vue: Json, champ: string): unknown {
  if (!champ.startsWith('externalIds.')) return vue[champ];
  return estObjet(vue.externalIds) ? vue.externalIds[champ.slice('externalIds.'.length)] : undefined;
}
