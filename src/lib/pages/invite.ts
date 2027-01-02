/**
 * Les données de la page d'un invité, `/[source]/invite/[name]` (plan PR-05
 * § 5.4, PR-05a) : sorties du `getStaticPaths` de la page (PR05-D15).
 *
 * Les invités d'une source sont les `recommendedBy` de ses mentions publiques,
 * animateurs exclus (`listGuests`), sous leur adresse (`buildGuestIndex`). Un
 * nom inconnu rend `null`, donc le 404 (PR05-D18). L'index se calcule une fois
 * par version du lecteur (PR05-D32).
 */
import type { CatalogReader } from '../catalog/reader';
import { listGuests } from '../gallery/aggregate';
import { buildGuestIndex } from '../gallery/slug';
import { memoParLecteur, trouverSource, type Parametres, type Source } from './parametres';

export interface DonneesInvite {
  source: Source;
  guestName: string;
}

function invitesDeSource(lecteur: CatalogReader, source: Source): Promise<Map<string, string>> {
  return memoParLecteur(lecteur, `invite:${source.id}`, async () => {
    const mentions = (await lecteur.collection('mentions'))
      .filter((m) => m.data.sourceRef.sourceId === source.id)
      .map((m) => m.data);
    return buildGuestIndex(listGuests(mentions, source.data.hosts ?? []));
  });
}

/** Les paramètres des pages d'invité. */
export async function parametresDInvite(lecteur: CatalogReader): Promise<{ params: { source: string; name: string } }[]> {
  const chemins: { params: { source: string; name: string } }[] = [];
  for (const source of await lecteur.collection('sources')) {
    for (const name of (await invitesDeSource(lecteur, source)).keys()) chemins.push({ params: { source: source.id, name } });
  }
  return chemins;
}

/** L'invité de l'adresse, ou `null` (le 404). */
export async function donneesDInvite(lecteur: CatalogReader, params: Parametres): Promise<DonneesInvite | null> {
  const source = trouverSource(await lecteur.collection('sources'), params.source);
  if (source === undefined || params.name === undefined) return null;
  const guestName = (await invitesDeSource(lecteur, source)).get(params.name);
  return guestName === undefined ? null : { source, guestName };
}
