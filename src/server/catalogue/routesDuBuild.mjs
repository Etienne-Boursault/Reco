/**
 * Les routes du build (plan PR-05 § 5.1 ; PR05-D4, D6, D8, D41 ; un seul mode depuis le plan
 * sans-données, PR 8b) : l'intégration qu'`astro.config.mjs` monte, sortie ici pour que ses
 * règles soient jouées par des tests (GAR-5, GAR-8) et couvertes avec le serveur.
 *
 * Un seul build, sans variable à choisir : les pages du catalogue sont rendues à la demande, sur
 * la publication servie, et le build ne lit aucune fiche.
 * - `astro:route:setup` met `prerender = false` sur toute route, sauf
 *   `src/pages/robots.txt.ts` (un fichier écrit au build, `03` § 8.5, N-07) et
 *   `src/pages/meta/**` (le méta-site, qui n'écrit rien sans `META_MODE=1`, D4 ;
 *   avec `META_MODE=1`, le build est refusé dès la configuration, D67) ;
 *   le crochet l'emporte sur un `export const prerender = true` littéral ;
 * - `astro:build:done` fait échouer le build s'il a écrit dans le dossier client
 *   un fichier hors de la liste fermée (`gardeListeFermee`, `03` § 8.5), puis
 *   écrit la marque `dist/server/reco-catalogue-ssr.json`, hors du dossier
 *   client, jamais servie : le serveur refuse un dossier `dist` sans elle
 *   (D6, `chargerCatalogue.mjs`) ;
 * - le sitemap n'est pas écrit au build (D8) : `/sitemap-index.xml` et `/sitemap-[n].xml`
 *   sont injectées, rendues à la demande sur la publication servie (PR06-D6,
 *   `src/lib/projections/sitemap.ts`).
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { FICHIER_MARQUE } from '../chargerCatalogue.mjs';
import { fichiersSous, gardeListeFermee } from './listeFermee.mjs';

/** Le nom de la marque du build, dans `dist/server` : celui que lit le serveur (F2). */
export const MARQUE = FICHIER_MARQUE;

/**
 * PR05-D67 : le méta-site reste pré-rendu ; avec `META_MODE=1`, il écrirait ses pages, et la garde
 * de la liste fermée ferait échouer le build à la fin. Refusé tôt, avec la raison.
 */
export function refuserMetaMode(env) {
  if (env.META_MODE === '1') {
    throw new Error('[astro.config] META_MODE=1 ne va pas avec ce build : le méta-site est pré-rendu, et le build n’écrit aucune page en fichier (03 § 8.5).');
  }
}

/** Vrai pour les deux familles qui restent pré-rendues (D4). */
export function resteEnFichier(composant) {
  const c = String(composant).split('\\').join('/');
  return c === 'src/pages/robots.txt.ts' || c.startsWith('src/pages/meta/');
}

/** Les routes injectées : `/audience`, le tableau de bord, le sitemap, et la route de test avec `RECO_TEST_ROUTES=1`. */
function injecter(env, injectRoute) {
  // `/audience` n'est PAS dans `src/pages/`.
  injectRoute({ pattern: '/audience', entrypoint: './src/routes/audience.astro', prerender: false });
  // Le résumé JSON du tableau de bord, fermé par la même clé que `/audience` (en-tête `X-Reco-Cle`).
  injectRoute({ pattern: '/api/bord', entrypoint: './src/routes/api-bord.ts', prerender: false });
  // Les cinq onglets du tableau de bord et l'ancienne adresse `/bord/marche` (BV-3, Q2 A) ; `[...onglet]` prend aussi `/bord` (zéro segment).
  injectRoute({ pattern: '/bord/[...onglet]', entrypoint: './src/routes/bord/[...onglet].astro', prerender: false });
  // Le sitemap, rendu à la demande sur la publication servie (PR06-D6, GAR-8).
  injectRoute({ pattern: '/sitemap-index.xml', entrypoint: './src/routes/sitemap-index.xml.ts', prerender: false });
  injectRoute({ pattern: '/sitemap-[n].xml', entrypoint: './src/routes/sitemap-[n].xml.ts', prerender: false });
  if (env.RECO_TEST_ROUTES !== '1') return;
  // Route de TEST, jamais construite en production, qui ne pose pas RECO_TEST_ROUTES :
  // l'instantané capturé (BOUT-1, PR04-D21).
  injectRoute({ pattern: '/__tests/instantane', entrypoint: './tests/ssr/route-instantane.ts', prerender: false });
}

/**
 * L'intégration. `env` est lu à l'appel ; `ecrire` et `lister` sont
 * injectables pour les tests.
 */
export function integrationDesRoutes(env = process.env, { ecrire = writeFileSync, lister = fichiersSous } = {}) {
  refuserMetaMode(env);
  let dossiers;
  return {
    name: 'reco-routes-du-build',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => injecter(env, injectRoute),
      'astro:config:done': ({ config }) => {
        dossiers = { client: fileURLToPath(config.build.client), serveur: fileURLToPath(config.build.server) };
      },
      'astro:route:setup': ({ route }) => {
        if (!resteEnFichier(route.component ?? '')) route.prerender = false;
      },
      'astro:build:done': () => {
        gardeListeFermee(lister(dossiers.client));
        ecrire(join(dossiers.serveur, MARQUE), `${JSON.stringify({ catalogueSsr: true })}\n`);
      },
    },
  };
}
