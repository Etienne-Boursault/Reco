/**
 * Les pages touchées par une préparation (plan PR-07b § 1.5, 07b-5a, tranche 5.2a-1 ; `03` § 5) :
 * les adresses que l'écran montre à côté de la vue, pour savoir quoi relire après la publication.
 *
 * - PR07b-D22 (22/11) : les pages de chaque entité changée, par `PAGES_PAR_TABLE`, totale sur
 *   `TABLES` (F10, PAGES-T). Une entité retirée ou modifiée compte sa ligne de départ et sa ligne
 *   d'arrivée : une citation qui change d'épisode touche les deux.
 * - Le chemin d'une page est celui du sitemap (`cheminDeRoute`, F2), jamais recopié.
 * - Écart à D22, décidé le 23/11 (repli prévu au plan § 10, risque « Les pages touchées ») : les adresses
 *   du sitemap qui apparaissent ou disparaissent ne sont pas dites. `adressesDuSitemap` passe par
 *   les modules des pages (`src/lib/pages/`), dont les imports sans extension ne se chargent pas
 *   sous Node seul, où tourne le publieur (vu sous Node 24.11.1) ; une issue le reprend.
 * - Pas de plafond : une `premiere` du corpus entier en donne 1 522 (54 Ko), loin de la sortie de
 *   4 Mio du fils de l'écoute (mesure F12 au journal du plan, tranche 5.2a-1). Une fiche listée
 *   n'existe pas forcément : une œuvre sans reco publique n'a pas de page.
 */
import type { Table } from '../lib/catalog/empreinte.ts';
import { indexDuDepart, surLeDepart } from '../lib/catalog/lot.ts';
import type { Changement } from '../lib/catalog/lot.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { cheminDeRoute } from '../lib/projections/reglesSitemap.ts';

type Json = Record<string, unknown>;
/** Une page : son fichier de `src/pages` et ses paramètres. */
type Page = [fichier: string, params: Record<string, string>];

const FICHE = '[source]/oeuvre/[itemId].astro';
const EPISODE = '[source]/episode/[guid].astro';
const fiche = (source: string, itemId: unknown): Page => [FICHE, { source, itemId: itemId as string }];

/** Les pages qu'une ligne de chaque table fait voir ; `source` est celle de la publication. */
export const PAGES_PAR_TABLE: Readonly<Record<Table, (l: Json, source: string) => Page[]>> = {
  // Le nom, le thème ou les animateurs d'une source se voient sur toutes ses pages : l'accueil de la source les représente.
  sources: (l) => [['[source]/index.astro', { source: l.id as string }]],
  episodes: (l, source) => [[EPISODE, { source, guid: l.guid as string }]],
  oeuvres: (l, source) => [fiche(source, l.id)],
  liens: (l, source) => [fiche(source, l.oeuvreId)],
  citations: (l, source) => [fiche(source, l.itemId), ...(typeof l.episodeGuid === 'string' ? [[EPISODE, { source, guid: l.episodeGuid }] as Page] : [])],
  redirections: (l, source) => [fiche(source, l.de)],
};

/** Les chemins des pages touchées par `changements` depuis `depart`, sans doublon, triés. */
export function pagesTouchees(source: string, depart: Lignes, changements: readonly Changement[]): string[] {
  const index = indexDuDepart(depart);
  const pages = new Set<string>();
  for (const c of changements) {
    // La clé et la ligne de départ viennent de `surLeDepart` (`lot.ts`), la même que la vue (F2, T1-5).
    for (const l of [surLeDepart(c, index).avant, c.op === 'poser' ? c.donnees : undefined]) {
      if (l !== undefined) for (const [f, p] of PAGES_PAR_TABLE[c.table](l, source)) pages.add(`/${cheminDeRoute(f, p)}`);
    }
  }
  return [...pages].sort();
}
