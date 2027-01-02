/**
 * Les données de la fiche d'une œuvre, `/[source]/oeuvre/[itemId]` (plan
 * PR-05 § 5.4, PR-05a) : sorties du `getStaticPaths` de la page, qui les
 * passait en props (PR05-D15).
 *
 * Une œuvre a une page si elle a au moins une mention visible dans sa source
 * (`buildWorkIndex`) ; une œuvre connue sans mention visible rend `null`,
 * donc le 404 (PR05-D18). L'index d'une source se calcule une fois par
 * version du lecteur (`memoParLecteur`, PR05-D32), pour toutes les fiches.
 *
 * L'instant de la tendance est celui du lecteur (`instantDuLecteur`, PR06-D4) :
 * la date de la publication servie, sinon l'instant de référence (PR05-D27).
 * Fixé, il entre dans la clé de la mémoire (`memoALInstant`) ; sans lui, c'est
 * l'horloge au premier calcul de chaque version du contenu (plan PR-05 § 4.4).
 */
import type { Entree } from '../catalog/schemas.ts';
import type { CatalogReader } from '../catalog/reader';
import { liensDeFiche } from '../catalog/ficheOeuvre';
import { oeuvreDuModele } from '../catalog/vuePages';
import {
  buildWorkIndex, similarByCreator, type EpisodeLike, type ItemLike, type MentionLike, type WorkAggregate,
  type WorkExternalLink,
} from '../work/aggregator';
import { memoALInstant, trouverSource, type Parametres, type Source } from './parametres';

export interface DonneesFiche {
  source: Source;
  work: WorkAggregate;
  similar: ItemLike[];
  liens: WorkExternalLink[];
}

interface IndexDeSource {
  index: Map<string, WorkAggregate>;
  /** Les candidats aux « œuvres du même créateur » : celles qui ont une page. */
  itemsAvecPage: ItemLike[];
}

/**
 * Les mentions mises à plat pour `buildWorkIndex` et les cartes de partage :
 * une seule règle des champs facultatifs (revue 1 de PR-05a, F2).
 */
export function mentionsAPlat(mentions: readonly Entree<'mentions'>[]): MentionLike[] {
  return mentions.map((m) => ({
    id: m.data.id,
    itemId: m.data.itemId,
    sourceRef: {
      sourceId: m.data.sourceRef.sourceId,
      episodeGuid: m.data.sourceRef.episodeGuid ?? null,
      timestamp: m.data.sourceRef.timestamp ?? null,
      transcriptSource: m.data.sourceRef.transcriptSource ?? null,
    },
    recommendedBy: m.data.recommendedBy ?? null,
    quote: m.data.quote ?? null,
    kind: m.data.kind,
    guestWork: m.data.guestWork ?? null,
    status: m.data.status,
  }));
}

/** L'index des fiches d'une source, gardé par version du lecteur et par instant fixé. */
function indexDeSource(lecteur: CatalogReader, sourceId: string): Promise<IndexDeSource> {
  return memoALInstant(lecteur, `fiche:${sourceId}`, async (instant) => {
    const [items, mentions, episodes] = await Promise.all([
      lecteur.collection('items'), lecteur.collection('mentions'), lecteur.collection('episodes'),
    ]);
    // entry.id pour la collection `items` = chemin relatif sans extension
    // (ex. `un-bon-moment/00080c17`). On filtre sur le préfixe dossier
    // pour garantir l'isolation par source.
    const sItems: ItemLike[] = items
      .filter((it) => it.id.startsWith(`${sourceId}/`))
      .map((it) => ({
        id: it.data.id,
        title: it.data.title,
        types: it.data.types,
        creator: it.data.creator ?? null,
        creatorFlag: it.data.creatorFlag ?? null,
        year: it.data.year ?? null,
        externalIds: (it.data.externalIds ?? {}) as Record<string, unknown>,
        customLinks: it.data.customLinks ?? [],
        watchProviders: it.data.watchProviders ?? [],
      }));
    // Dédup par id (au cas où deux sources auraient un même itemId).
    const dedupItems = new Map<string, ItemLike>();
    for (const it of sItems) dedupItems.set(it.id, it);
    const sMentions = mentionsAPlat(mentions.filter((m) => m.data.sourceRef.sourceId === sourceId));
    const sEpisodes: EpisodeLike[] = episodes
      .filter((e) => e.data.sourceId.id === sourceId)
      .map((e) => ({
        guid: e.data.guid,
        title: e.data.title,
        youtubeTitle: e.data.youtubeTitle,
        number: e.data.number,
        season: e.data.season,
        date: e.data.date,
        youtubeUrl: e.data.youtubeUrl,
      }));
    const index = buildWorkIndex({
      sourceId,
      items: Array.from(dedupItems.values()),
      mentions: sMentions,
      episodes: sEpisodes,
      now: new Date(instant),
    });
    // Les candidats aux « œuvres du même créateur » se limitent à celles qui
    // ONT une page. `buildWorkIndex` n'en crée une que pour les œuvres
    // mentionnées ; proposer les autres produisait 337 liens vers des pages
    // introuvables, sur 230 fiches — signalé à la relecture du 2026-08-19
    // depuis la fiche de Kaamelott, qui pointait « Kaamelott, Livre 6 ».
    return { index, itemsAvecPage: Array.from(index.values()).map((w) => w.item) };
  });
}

/** Les paramètres des fiches : une par œuvre qui a une page, source par source. */
export async function parametresDeFiche(lecteur: CatalogReader): Promise<{ params: { source: string; itemId: string } }[]> {
  const chemins: { params: { source: string; itemId: string } }[] = [];
  for (const source of await lecteur.collection('sources')) {
    const { index } = await indexDeSource(lecteur, source.id);
    for (const itemId of index.keys()) chemins.push({ params: { source: source.id, itemId } });
  }
  return chemins;
}

/** Les données de la fiche de l'adresse, ou `null` (le 404). */
export async function donneesDeFiche(lecteur: CatalogReader, params: Parametres): Promise<DonneesFiche | null> {
  const source = trouverSource(await lecteur.collection('sources'), params.source);
  if (source === undefined || params.itemId === undefined) return null;
  const { index, itemsAvecPage } = await indexDeSource(lecteur, source.id);
  const work = index.get(params.itemId);
  if (work === undefined) return null;
  // Les liens de la fiche sont ceux de l'œuvre du modèle, qui tient aussi ceux
  // de ses recos publiques (lot 8, `02` § 4.4).
  const liens = liensDeFiche(oeuvreDuModele(await lecteur.oeuvres(), params.itemId));
  return { source, work, similar: similarByCreator(work.item, itemsAvecPage, 3), liens };
}
