/**
 * L'instantané d'exemple (PR sans données, tranche 1, 31/12/2026) : le corpus
 * fictif de `tests/fixtures/corpus-exemple/`, construit par les fonctions de la
 * publication (`construireCatalogue`, puis `construireInstantane`), pour les
 * tests qui lisaient le vrai corpus ou simulaient `astro:content`. Une page le
 * reçoit en `locals.catalogue` ; `lecteurDeLInstantane` en tire les collections.
 *
 * Ce qui peut surprendre : l'épisode `veillee-10` est « en pause » par l'état
 * de publication, que le corpus ne porte pas (retiré, `02` § 6) : il est donc
 * dit ici.
 */
import { fileURLToPath } from 'node:url';
import { construireCatalogue } from '../../src/lib/catalog/catalogue.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { etatAmorcageDuCorpus } from '../../src/lib/catalog/publication.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';

const SOURCE = 'veillees-du-phare';
const EN_PAUSE = 'veillee-10';
/** L'instant de la publication d'exemple : fixe, aucun test ne dépend de l'horloge. */
const PUBLIE_LE = '2024-06-01T00:00:00.000Z';

const fixtures = (r: string): string => fileURLToPath(new URL(`../fixtures/${r}`, import.meta.url));

/**
 * L'instantané du corpus d'exemple, bâti à chaque appel (45 ms mesurées le
 * 31/12/2026 : pas de cache sous 200 ms) ; lève sur tout écart bloquant.
 * `retoucher` fait une variante : il change les lignes publiées avant la
 * construction, qui les juge par les mêmes règles.
 */
export function instantaneExemple(retoucher?: (lignes: Lignes) => void): Instantane {
  const r = construireCatalogue(
    fixtures('corpus-exemple'),
    (corpus) => ({ ...etatAmorcageDuCorpus(corpus), retires: new Set([EN_PAUSE]) }),
    {
      source: SOURCE, vignettes: fixtures('vignettes-exemple'), reference: fixtures('corpus-exemple/divergences-connues.json'),
      // Une liste inventée, qui signale des créateurs de l'exemple : les tests ne dépendent pas de la vraie.
      creatorFlags: fixtures('corpus-exemple/creator-flags.json'), decisionsLiens: new Map(), variablePosee: false,
    },
  );
  if (r.catalogue === undefined) throw new Error(`corpus d’exemple bloqué : ${JSON.stringify(r.bloquants)}`);
  retoucher?.(r.catalogue);
  const c = construireInstantane(
    'base',
    { source: SOURCE, numero: 1, empreinte: empreinte(r.catalogue) },
    { lignes: r.catalogue },
    { maintenant: () => Date.parse(PUBLIE_LE), publieLe: PUBLIE_LE },
  );
  if (c.statut !== 'construit') throw new Error(`instantané d’exemple refusé : ${c.motif} ${c.detail}`);
  return c.instantane;
}
