/**
 * Les données de la page d'un épisode, `/[source]/episode/[guid]` (plan PR-05
 * § 5.4, PR-05a) : sorties du `getStaticPaths` de la page, qui les passait en
 * props (PR05-D15).
 *
 * Tous les épisodes de la source ont leur page, même sans reco validée (retour
 * utilisateur du 2026-07-21 : le catalogue y renvoie) ; un GUID inconnu rend
 * `null`, donc le 404 (PR05-D18).
 *
 * L'ordre des épisodes, qui fait le précédent et le suivant, est celui de
 * `comparerEpisodes` (saison, numéro absent en dernier, puis GUID), le même que
 * celui des deux lecteurs depuis l'alignement de PR-05b (PR05-Q1 A, plan § 20
 * point 5 ; PR05-D54 levée).
 */
import type { Entree } from '../catalog/schemas.ts';
import type { CatalogReader } from '../catalog/reader';
import { comparerEpisodes } from '../catalog/ordreEpisodes';
import { recoPubliee } from '../../utils/recoPubliee';
import { sortRecosByTimestamp } from '../../utils/recoOrder';
import { memoParLecteur, trouverSource, type Parametres, type Source } from './parametres';

type Episode = Entree<'episodes'>['data'];
type Reco = Entree<'recos'>['data'];

export interface DonneesEpisode {
  source: Source;
  episode: Episode;
  prevGuid: string | null;
  nextGuid: string | null;
  /** Les recos publiées de l'épisode, dans l'ordre où elles ont été prononcées. */
  recos: Reco[];
}

interface EpisodesDeSource {
  episodes: Episode[];
  recosParEpisode: Map<string, Reco[]>;
}

const ordreDesEpisodes = comparerEpisodes((e: Entree<'episodes'>) => ({ saison: e.data.season, numero: e.data.number, guid: e.data.guid }));

function episodesDeSource(lecteur: CatalogReader, sourceId: string): Promise<EpisodesDeSource> {
  return memoParLecteur(lecteur, `episode:${sourceId}`, async () => {
    const [recos, episodes] = await Promise.all([lecteur.collection('recos'), lecteur.collection('episodes')]);
    const sEpisodes = episodes
      .filter((e) => e.data.sourceId.id === sourceId)
      .sort(ordreDesEpisodes)
      .map((e) => e.data);
    const parEpisode = new Map<string, Reco[]>();
    for (const r of recos) {
      if (r.data.sourceId.id !== sourceId || !recoPubliee(r.data.status)) continue;
      const liste = parEpisode.get(r.data.episodeGuid) ?? [];
      liste.push(r.data);
      parEpisode.set(r.data.episodeGuid, liste);
    }
    // Tri CHRONOLOGIQUE explicite — l'ordre dans lequel les recos ont été
    // prononcées dans l'épisode. Sans lui, on héritait de l'ordre
    // d'énumération du chargeur de fichiers d'Astro, que la migration 5 → 7 a
    // effectivement changé. Cf. `src/utils/recoOrder.ts`.
    const recosParEpisode = new Map([...parEpisode].map(([guid, l]) => [guid, sortRecosByTimestamp(l)]));
    return { episodes: sEpisodes, recosParEpisode };
  });
}

/** Les paramètres des pages d'épisode : tous les épisodes de chaque source. */
export async function parametresDEpisode(lecteur: CatalogReader): Promise<{ params: { source: string; guid: string } }[]> {
  const chemins: { params: { source: string; guid: string } }[] = [];
  for (const source of await lecteur.collection('sources')) {
    for (const e of (await episodesDeSource(lecteur, source.id)).episodes) chemins.push({ params: { source: source.id, guid: e.guid } });
  }
  return chemins;
}

/** Les données de l'épisode de l'adresse, ou `null` (le 404). */
export async function donneesDEpisode(lecteur: CatalogReader, params: Parametres): Promise<DonneesEpisode | null> {
  const source = trouverSource(await lecteur.collection('sources'), params.source);
  if (source === undefined) return null;
  const { episodes, recosParEpisode } = await episodesDeSource(lecteur, source.id);
  const i = episodes.findIndex((e) => e.guid === params.guid);
  if (i < 0) return null;
  const episode = episodes[i];
  return {
    source,
    episode,
    prevGuid: episodes[i - 1]?.guid ?? null,
    nextGuid: episodes[i + 1]?.guid ?? null,
    recos: recosParEpisode.get(episode.guid) ?? [],
  };
}
