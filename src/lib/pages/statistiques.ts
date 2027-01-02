/**
 * Les données de `/stats` et de `/<source>/stats` (plan PR-06 § 5.1, PR06-D5) :
 * sorties des deux pages, qui recopiaient chacune la mise à plat des
 * collections (F2).
 *
 * Les statistiques se calculent depuis le lecteur, une fois par publication,
 * source et instant (`memoALInstant`), et leur date est l'instant de la
 * publication servie (`instantDuLecteur`, PR06-D2, D4). Aucune page du
 * catalogue ne vient d'un fichier hors de la publication (`03` § 8.5).
 */
import type { CatalogReader } from '../catalog/reader';
import { loadStatsForPage, type LoadStatsForPageArgs, type LoadStatsForPageResult } from '../stats/page';
import { memoALInstant } from './parametres';

/** Ce que la page donne : tout sauf les collections et l'instant, que ce module trouve. */
export type PageDeStatistiques = Omit<LoadStatsForPageArgs, 'collections' | 'generatedAt'>;

/** Les collections du lecteur, mises à plat pour l'agrégateur (le filtre de la source est le sien). */
async function collectionsDe(lecteur: CatalogReader): Promise<LoadStatsForPageArgs['collections']> {
  const [sources, episodes, mentions, items] = await Promise.all([
    lecteur.collection('sources'), lecteur.collection('episodes'), lecteur.collection('mentions'), lecteur.collection('items'),
  ]);
  return {
    sources: sources.map((s) => ({ id: s.id, hosts: s.data.hosts ?? [] })),
    episodes: episodes.map((e) => ({ sourceId: e.data.sourceId.id, date: e.data.date ?? null })),
    mentions: mentions.map((m) => ({
      itemId: m.data.itemId,
      recommendedBy: m.data.recommendedBy ?? null,
      status: m.data.status,
      sourceRef: { sourceId: m.data.sourceRef.sourceId },
    })),
    items: items.map((i) => ({ id: i.data.id, title: i.data.title, types: i.data.types })),
  };
}

/** Les statistiques d'une page : le calcul gardé. */
export function statistiquesDeLaPage(lecteur: CatalogReader, page: PageDeStatistiques): Promise<LoadStatsForPageResult> {
  return memoALInstant(lecteur, `stats:${page.sourceId ?? '_global'}`, async (instant) =>
    loadStatsForPage({ ...page, collections: await collectionsDe(lecteur), generatedAt: instant }));
}
