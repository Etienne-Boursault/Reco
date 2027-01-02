/**
 * Le lecteur des pages sur un instantané (PR-04c ; plan PR-04 § 5.10,
 * PR04-D20, PR04-D42) : les cinq collections et `oeuvres()`, rendues depuis
 * les lignes publiées d'un instantané, dans la forme que le schéma des pages
 * (`schemas.ts`, repris de la V1) leur donne aujourd'hui.
 *
 * `lecteur(contexte)` (`reader.ts`) ne l'appelle pas encore : PR-05 le
 * branchera sur `locals.catalogue`, en même temps qu'elle rendra les pages à
 * la demande (PR04-D20 : une page pré-rendue mêlerait sinon deux sources). À
 * PR-04, seule la route de test `/__tests/instantane` s'en sert.
 *
 * - Les défauts rétablis sont ceux de `annexes/liste-fermee-champs.md` § 3, et
 *   seulement ceux-là (`DEFAUTS`). Leurs valeurs sont lues dans le schéma
 *   (`schemas.ts`, F2) ; LECT-1 compare ce que le lecteur rend à l'annexe.
 * - Les champs lus sont ceux de la liste fermée (`CHAMPS_LUS`), projetés par
 *   `projeter` : LECT-2 les compare aux schémas de `schemaPublication.ts`, si
 *   bien qu'un champ ajouté à la liste fermée sans être traité ici fait
 *   échouer un test au lieu de disparaître en silence.
 * - La reco est la vue du modèle (`formeReco(vueReco(…))`), la même que
 *   `calculerVuePages` (F2) ; l'œuvre du modèle est rebâtie de sa ligne et de
 *   ses liens, rangés par le `rang` de `donnees` (l'index de l'instantané).
 * - Les entrées sont calculées une fois par instantané et par collection, puis
 *   figées en profondeur par le gel de l'instantané (`gel.ts`), dates
 *   comprises (`DateFigee`, revue 1 de PR-04c, F10) ; chaque appel rend une
 *   liste neuve des mêmes entrées (PR04-D20 ; R4 : une page qui écrirait dans
 *   une entrée lève).
 *
 * Choix qui peuvent surprendre (PR-04c, 16/11, plan § 20) :
 * - PR04-D86 : `entry.id` suit la règle du chargeur `glob` de la V1 (le chemin
 *   du fichier) là où les données la redonnent : `<id>` pour une source,
 *   `<source>/<id>` pour une œuvre et une mention, `<source>/<id sans son
 *   préfixe>` pour une reco (`ubm-0006` est `recos/<source>/0006.json`).
 *   Pour un épisode, le nom du fichier n'est pas publié (`ep-001.json`,
 *   `yt-…`) : `<source>/<guid>`. Aucune page ne lit l'`entry.id` d'un épisode,
 *   d'une reco ni d'une mention (relevé du 16/11) ; celles qui lisent celui
 *   d'une œuvre y prennent la source (`og/[...slug].png.ts`, `listes.astro`,
 *   `oeuvre/[itemId].astro`, `ListesEpisode.astro`) ;
 * - PR04-D87 : l'ordre est celui de `getCollection` sur le poste, relevé dans
 *   le magasin du build du 16/11 : rangé par `entry.id`. Pour les épisodes,
 *   dont l'`entry.id` diffère, l'ordre est saison, numéro, puis GUID : il
 *   garde l'ordre de la V1 là où un tri des pages laisse une égalité (les
 *   trois épisodes du 2020-02-17, `SourceCatalog.astro`) ;
 * - PR04-D88 : les entrées portent `id`, `collection` et `data`, sans
 *   `filePath` ni `digest` (il n'y a pas de fichier) ; un épisode garde
 *   `vignettes`, publiée pour PR-10, que le schéma de la V1 ne connaît pas.
 */
import type { Instantane } from '../../server/catalogue/instantane.ts';
import { DateFigee, figer, MapFigee } from './gel.ts';
import { formeReco, vueReco } from './modele.ts';
import { comparerEpisodes } from './ordreEpisodes.ts';
import type { Citation, Oeuvre } from './modele.ts';
import type { CatalogReader } from './reader';
import { projeter } from './schemaPublication.ts';
import { SCHEMAS, type Entree, type NomCollection } from './schemas.ts';
import { instantDeLaPublication } from '../temps.ts';

type Json = Record<string, unknown>;
type Collection = 'sources' | 'episodes' | 'recos' | 'items' | 'mentions';
export interface EntreeLecteur {
  readonly id: string;
  readonly collection: Collection;
  readonly data: Json;
}

/** Les collections, dans l'ordre de `SCHEMAS` (`schemas.ts`). */
export const COLLECTIONS_LECTEUR: readonly Collection[] = ['sources', 'episodes', 'recos', 'items', 'mentions'];

/**
 * Les champs publiés que le lecteur lit, par table et, pour les liens, par
 * liste (`lien` et `perso` d'un côté, `diffuseur` de l'autre). Les clés
 * techniques d'un lien (`id`, `oeuvreId`, `liste`, `rang`) n'en sont pas :
 * elles rangent la ligne, la page ne les voit pas (`TECHNIQUES_LIEN`).
 */
export const CHAMPS_LUS = {
  sources: ['id', 'title', 'tagline', 'hosts', 'description', 'rssUrl', 'youtubeChannel', 'website', 'theme', 'support', 'enabled'],
  episodes: ['guid', 'sourceId', 'number', 'season', 'title', 'youtubeTitle', 'date', 'youtubeUrl', 'imageUrl', 'youtubeDuration', 'description', 'guests', 'vignettes'],
  oeuvres: ['id', 'title', 'types', 'creator', 'year', 'releaseDate', 'externalIds', 'linkOverrides', 'creatorFlag'], // R4 B (27/11) : sans `releaseDate`, une page de l'instantané ne dirait jamais la date
  citations: ['id', 'itemId', 'sourceId', 'episodeGuid', 'kind', 'status', 'timestamp', 'transcriptSource', 'quote', 'recommendedBy', 'guestWork', 'extractors', 'note'],
  lien: ['label', 'url', 'kind', 'ethics', 'logoUrl', 'region'],
  diffuseur: ['name', 'url', 'region', 'ethics'],
} as const;
export const TECHNIQUES_LIEN = ['id', 'oeuvreId', 'liste', 'rang'] as const;
/** Les champs de la citation que la mention de la V1 porte dans `sourceRef` (annexe § 2). */
const SOURCE_REF = ['sourceId', 'episodeGuid', 'timestamp', 'transcriptSource'] as const;

/** La valeur que le schéma donne à un champ absent. */
const defaut = <T>(champ: { parse: (v: unknown) => T }): T => champ.parse(undefined);
const { sources, episodes, items } = SCHEMAS;
/** Les défauts du schéma (annexe § 3), que la ligne publiée n'écrit pas, lus dans `schemas.ts` (F2). */
export const DEFAUTS = {
  hosts: defaut(sources.shape.hosts),
  fontDisplay: defaut(sources.shape.theme.shape.fontDisplay),
  fontBody: defaut(sources.shape.theme.shape.fontBody),
  accentText: defaut(sources.shape.theme.shape.colors.shape.accentText),
  guests: defaut(episodes.shape.guests),
  guestsParsed: defaut(episodes.shape.guestsParsed),
  guestsExcluded: defaut(episodes.shape.guestsExcluded),
  transcriptStatus: defaut(episodes.shape.transcriptStatus),
  schemaVersion: defaut(items.shape.schemaVersion),
} as const;

const reference = (id: unknown): Json => ({ id, collection: 'sources' });
const sansIndefinis = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * Par `entry.id`, puis par l'identifiant de la ligne : deux recos de la même
 * source peuvent avoir le même `entry.id` (`ubm-0006` et `xyz-0006` donnent
 * `<source>/0006`), et le comparateur doit rester antisymétrique (revue 1 de
 * PR-04c, F8). Les autres collections ont des `entry.id` uniques ; aucune
 * page ne lit celui d'une reco (PR04-D86), et rien n'est refusé pour autant.
 */
export const parId = (a: EntreeLecteur, b: EntreeLecteur): number => {
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return String(a.data.id) < String(b.data.id) ? -1 : 1;
};

/** Une liste de liens de l'œuvre, rebâtie de ses lignes ; absente si vide, comme la V1. */
function liste(lignes: readonly Json[] | undefined, champs: readonly string[]): Json[] | undefined {
  return lignes === undefined || lignes.length === 0 ? undefined : lignes.map((l) => projeter(l, champs));
}

/** L'œuvre du modèle (`modele.ts`), rebâtie de sa ligne et de ses liens rangés par `rang`. */
function oeuvreDe(inst: Instantane, ligne: Json): Oeuvre {
  const liens = inst.index.liensParOeuvre.get(ligne.id as string);
  return sansIndefinis({
    ...projeter(ligne, CHAMPS_LUS.oeuvres),
    links: liste(liens?.lien, CHAMPS_LUS.lien),
    customLinks: liste(liens?.perso, CHAMPS_LUS.lien),
    watchProviders: liste(liens?.diffuseur, CHAMPS_LUS.diffuseur),
  }) as unknown as Oeuvre;
}

function source(ligne: Json): Json {
  const d = projeter(ligne, CHAMPS_LUS.sources);
  const theme = d.theme as { colors: Json };
  return {
    ...d,
    hosts: d.hosts ?? DEFAUTS.hosts,
    theme: { fontDisplay: DEFAUTS.fontDisplay, fontBody: DEFAUTS.fontBody, colors: { ...theme.colors, accentText: theme.colors.accentText ?? DEFAUTS.accentText } },
  };
}

function episode(ligne: Json): Json {
  const d = projeter(ligne, CHAMPS_LUS.episodes);
  return sansIndefinis({
    ...d,
    sourceId: reference(d.sourceId),
    date: d.date === undefined ? undefined : new DateFigee(d.date as string),
    guests: d.guests ?? DEFAUTS.guests,
    guestsParsed: DEFAUTS.guestsParsed,
    guestsExcluded: DEFAUTS.guestsExcluded,
    transcriptStatus: DEFAUTS.transcriptStatus,
  });
}

function mention(ligne: Json): Json {
  const d = projeter(ligne, CHAMPS_LUS.citations);
  const sourceRef = projeter(d, SOURCE_REF);
  for (const c of SOURCE_REF) delete d[c];
  // `kind` et `status` sont toujours écrits (R-V5, `SCHEMA_CITATION`) : leurs défauts, `reco` et `draft`, n'ont rien à rétablir.
  return { ...d, sourceRef, schemaVersion: DEFAUTS.schemaVersion };
}

/** Les entrées d'une collection, avant le gel ; leur `entry.id` suit PR04-D86. */
function calculer(inst: Instantane, nom: Collection): EntreeLecteur[] {
  const { lignes, source: src } = inst;
  const entree = (id: string, data: Json): EntreeLecteur => ({ id, collection: nom, data });
  switch (nom) {
    case 'sources':
      return lignes.sources.map((l) => entree(l.id as string, source(l))).sort(parId);
    case 'episodes':
      // Saison, numéro, puis GUID (`comparerEpisodes`, PR05-D40) : les lignes étant déjà rangées par GUID (PR04-D61), l'ordre est celui d'avant.
      return [...lignes.episodes]
        .sort(parEpisode)
        .map((l) => entree(`${src}/${l.guid as string}`, episode(l)));
    case 'recos':
      return lignes.citations.map((l) => {
        const vue = formeReco(vueReco(projeter(l, CHAMPS_LUS.citations) as unknown as Citation, oeuvresDe(inst).get(l.itemId as string) as Oeuvre));
        return entree(`${src}/${(l.id as string).replace(/^[a-z0-9]+-/, '')}`, { ...vue, sourceId: reference(vue.sourceId) });
      }).sort(parId);
    case 'items':
      return lignes.oeuvres.map((l) => entree(`${src}/${l.id as string}`, { ...oeuvresDe(inst).get(l.id as string), schemaVersion: DEFAUTS.schemaVersion })).sort(parId);
    case 'mentions':
      return lignes.citations.map((l) => entree(`${src}/${l.id as string}`, mention(l))).sort(parId);
    default:
      throw new TypeError(`lecteur de l’instantané : collection inconnue « ${String(nom)} »`);
  }
}

const parEpisode = comparerEpisodes((l: Json) => ({ saison: l.season as number | undefined, numero: l.number as number | undefined, guid: l.guid as string }));

interface Memo {
  collections: Map<Collection, readonly EntreeLecteur[]>;
  oeuvres?: ReadonlyMap<string, Oeuvre>;
}
/** Une entrée par instantané, relâchée avec lui. */
const memos = new WeakMap<Instantane, Memo>();

function memo(inst: Instantane): Memo {
  let m = memos.get(inst);
  if (m === undefined) {
    m = { collections: new Map() };
    memos.set(inst, m);
  }
  return m;
}

/** Les entrées d'une collection : figées, calculées une fois par instantané ; la liste est neuve à chaque appel. */
export function entreesDe(inst: Instantane, nom: Collection): EntreeLecteur[] {
  const m = memo(inst);
  let entrees = m.collections.get(nom);
  if (entrees === undefined) {
    entrees = figer(calculer(inst, nom));
    m.collections.set(nom, entrees);
  }
  return [...entrees];
}

/** Les œuvres du modèle, par identifiant, calculées une fois par instantané. */
export function oeuvresDe(inst: Instantane): ReadonlyMap<string, Oeuvre> {
  const m = memo(inst);
  m.oeuvres ??= new MapFigee(inst.lignes.oeuvres.map((l) => [l.id as string, figer(oeuvreDe(inst, l))] as const));
  return m.oeuvres;
}

/** Le lecteur des pages sur cet instantané (PR04-D20). */
export function lecteurDeLInstantane(inst: Instantane): CatalogReader {
  return {
    collection: async <C extends NomCollection>(nom: C) => entreesDe(inst, nom) as Entree<C>[],
    oeuvres: async () => oeuvresDe(inst),
    // La clé de contenu de `memoParLecteur` (PR05-D32) : le numéro et l'empreinte de la publication.
    version: async () => `${inst.numero}-${inst.empreinte}`,
    // L'instant de la publication servie (PR06-D2, D4) : la même date pour tous les processus.
    instantFixe: () => instantDeLaPublication(inst),
  };
}
