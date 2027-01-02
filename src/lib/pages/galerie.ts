/**
 * Les pages de source qui ont une règle d'existence de plus que la source
 * (plan PR-05 § 5.4, PR-05a ; sorties des `getStaticPaths`, PR05-D15) :
 * - l'index de la source, `/[source]/`, qui vérifie la source **avant** le
 *   301 du mono-source (PR05-D36 : sans cela, une adresse inconnue
 *   redirigerait) ;
 * - une galerie par type, `/[source]/[galerie]`, qui n'existe que si le
 *   corpus public de la source porte l'un de ses types : un type porté
 *   seulement par des mentions écartées donnerait une page vide ;
 * - les listes, `/[source]/listes`, qui n'existent que pour une source qui en
 *   a (`listesDeLaPage` : celles que le serveur sert ; PR-LISTES L-7,
 *   31/12/2026).
 *
 * Une source, une galerie ou des listes absentes rendent `null`, donc le 404
 * (PR05-D18).
 */
import type { CatalogReader, ContexteDeLecture } from '../catalog/reader';
import { publicMentions } from '../gallery/aggregate';
import { GALERIES_PAR_TYPE, type Galerie } from '../gallery/typesGaleries';
import { listesDeLaPage, type Listes } from '../listes/donnees';
import { trouverSource, type Parametres, type Source } from './parametres';

/** L'index de la source : la source, et si le site n'en a qu'une (le 301 vers `/`). */
export async function donneesDeLIndexDeSource(lecteur: CatalogReader, params: Parametres): Promise<{ source: Source; monoSource: boolean } | null> {
  const sources = await lecteur.collection('sources');
  const source = trouverSource(sources, params.source);
  return source === undefined ? null : { source, monoSource: sources.length === 1 };
}

/** Les galeries qui ont une page dans une source : celles dont un type est porté par une œuvre publique. */
async function galeriesDe(lecteur: CatalogReader, source: Source): Promise<Galerie[]> {
  const items = (await lecteur.collection('items')).map((i) => i.data);
  // Mentions PUBLIQUES seulement : un type porté uniquement par des
  // mentions écartées donnerait une page construite mais vide.
  const mentions = publicMentions(
    (await lecteur.collection('mentions')).map((m) => m.data).filter((m) => m.sourceRef.sourceId === source.id),
  );
  const vus = new Set(mentions.map((m) => m.itemId));
  const presents = new Set(items.filter((it) => vus.has(it.id)).flatMap((it) => it.types ?? []));
  return GALERIES_PAR_TYPE.filter((g) => g.types.some((type) => presents.has(type)));
}

export async function parametresDeGalerie(lecteur: CatalogReader): Promise<{ params: { source: string; galerie: string } }[]> {
  const chemins: { params: { source: string; galerie: string } }[] = [];
  for (const source of await lecteur.collection('sources')) {
    for (const g of await galeriesDe(lecteur, source)) chemins.push({ params: { source: source.id, galerie: g.slug } });
  }
  return chemins;
}

export async function donneesDeGalerie(lecteur: CatalogReader, params: Parametres): Promise<{ source: Source; galerie: Galerie } | null> {
  const source = trouverSource(await lecteur.collection('sources'), params.source);
  if (source === undefined) return null;
  const galerie = (await galeriesDe(lecteur, source)).find((g) => g.slug === params.galerie);
  return galerie === undefined ? null : { source, galerie };
}

export async function parametresDeListes(lecteur: CatalogReader, contexte?: ContexteDeLecture): Promise<{ params: { source: string } }[]> {
  return (await lecteur.collection('sources')).filter((s) => listesDeLaPage(contexte, s.id) !== null).map((s) => ({ params: { source: s.id } }));
}

export async function donneesDeListes(lecteur: CatalogReader, params: Parametres, contexte?: ContexteDeLecture): Promise<{ source: Source; listes: Listes } | null> {
  const source = trouverSource(await lecteur.collection('sources'), params.source);
  if (source === undefined) return null;
  const listes = listesDeLaPage(contexte, source.id);
  return listes === null ? null : { source, listes };
}
