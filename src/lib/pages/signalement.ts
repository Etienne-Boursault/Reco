/**
 * Les données du formulaire de signalement d'une reco,
 * `/[source]/report/[recoId]` (plan PR-05 § 5.4, PR-05a) : sorties du
 * `getStaticPaths` de la page (PR05-D15).
 *
 * Seule une reco publiée se signale ; une reco connue mais non publiée, ou
 * d'une autre source, rend `null`, donc le 404 (PR05-D18). Le lien « retour »
 * mène à l'épisode de la reco quand sa page existe, au catalogue sinon.
 */
import type { Entree } from '../catalog/schemas.ts';
import type { CatalogReader } from '../catalog/reader';
import { recoPubliee } from '../../utils/recoPubliee';
import { memoParLecteur, trouverSource, type Parametres, type Source } from './parametres';

export interface DonneesSignalement {
  source: Source;
  reco: Entree<'recos'>;
  backHref: string;
  backToEpisode: boolean;
}

/** Les formulaires de tout le site, par `<source>/<recoId>`, gardés par version du lecteur. */
function formulaires(lecteur: CatalogReader): Promise<Map<string, DonneesSignalement>> {
  return memoParLecteur(lecteur, 'signalement', async () => {
    const [sources, recos, episodes] = await Promise.all([
      lecteur.collection('sources'), lecteur.collection('recos'), lecteur.collection('episodes'),
    ]);
    const episodeConnu = new Set(episodes.map((e) => `${e.data.sourceId.id}/${e.data.guid}`));
    const parAdresse = new Map<string, DonneesSignalement>();
    for (const reco of recos) {
      const source = trouverSource(sources, reco.data.sourceId.id);
      if (!source) continue;
      if (!recoPubliee(reco.data.status)) continue; // seule une reco publiée se signale
      const backToEpisode = episodeConnu.has(`${source.id}/${reco.data.episodeGuid}`);
      parAdresse.set(`${source.id}/${reco.data.id}`, {
        source,
        reco,
        backHref: backToEpisode ? `/${source.id}/episode/${reco.data.episodeGuid}` : `/${source.id}`,
        backToEpisode,
      });
    }
    return parAdresse;
  });
}

/** Le formulaire de l'adresse, ou `null` (le 404). */
export async function donneesDeSignalement(lecteur: CatalogReader, params: Parametres): Promise<DonneesSignalement | null> {
  if (params.source === undefined || params.recoId === undefined) return null;
  return (await formulaires(lecteur)).get(`${params.source}/${params.recoId}`) ?? null;
}
