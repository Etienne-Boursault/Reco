/**
 * Les cartes de partage, `/og/[...slug].png` (plan PR-05 § 5.4, PR-05a) : la
 * lecture des collections et leur mise à plat, sorties du `getStaticPaths` de
 * l'endpoint, qui passait chaque carte en props (PR05-D15). Le choix des
 * cartes et leurs chiffres restent dans `lib/og/cartes.ts`.
 *
 * Toutes les cartes du site se calculent une fois par version du lecteur et
 * par instant fixé (`memoALInstant`, PR05-D32, PR06-D4) ; une adresse sans
 * carte rend `null`, donc le 404 (PR05-D18).
 */
import type { CatalogReader } from '../catalog/reader';
import { cartesDuSite } from '../og/cartes';
import type { OGCarte } from '../og/renderer';
import { mentionsAPlat } from './fiche';
import { memoALInstant, type Parametres } from './parametres';

function cartes(lecteur: CatalogReader): Promise<Map<string, OGCarte>> {
  return memoALInstant(lecteur, 'cartes', async (instant) => {
    const [sources, episodes, recos, items, mentions] = await Promise.all([
      lecteur.collection('sources'),
      lecteur.collection('episodes'),
      lecteur.collection('recos'),
      lecteur.collection('items'),
      lecteur.collection('mentions'),
    ]);
    const liste = cartesDuSite({
      sources: sources.map((s) => ({
        id: s.id,
        title: s.data.title,
        tagline: s.data.tagline,
        accent: s.data.theme?.colors?.accent,
        bg: s.data.theme?.colors?.bg,
      })),
      episodes: episodes.map((e) => ({
        guid: e.data.guid,
        sourceId: e.data.sourceId.id,
        title: e.data.title,
        number: e.data.number,
        season: e.data.season,
      })),
      recos: recos.map((r) => ({
        id: r.data.id,
        sourceId: r.data.sourceId.id,
        episodeGuid: r.data.episodeGuid,
        status: r.data.status,
        title: r.data.title,
        kind: r.data.kind,
        guestWork: r.data.guestWork,
        timestamp: r.data.timestamp,
      })),
      // L'identifiant d'entrée d'un item est son chemin, `<source>/<id>` : c'est
      // la seule trace de sa source (cf. la page œuvre, qui filtre de même).
      items: items.map((it) => ({
        id: it.data.id,
        sourceId: it.id.split('/')[0] as string,
        title: it.data.title,
        types: it.data.types,
        creator: it.data.creator ?? null,
      })),
      // La même mise à plat que la fiche (`mentionsAPlat`) : la citation en plus, que les cartes ne lisent pas.
      mentions: mentionsAPlat(mentions),
      now: new Date(instant),
    });
    return new Map(liste.map(({ slug, carte }) => [slug, carte as OGCarte]));
  });
}

/** La carte de l'adresse, ou `null` (le 404). */
export async function donneesDeCarte(lecteur: CatalogReader, params: Parametres): Promise<OGCarte | null> {
  if (params.slug === undefined) return null;
  return (await cartes(lecteur)).get(params.slug) ?? null;
}
