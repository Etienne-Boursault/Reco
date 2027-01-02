/**
 * Les règles du sitemap (plan PR-06 § 5.2) : le filtre des adresses, la
 * fréquence, la priorité et la taille des morceaux, et le chemin d'une page
 * (`cheminDeRoute`), que le publieur charge sous Node seul (PR07b-D22) :
 * d'où, aussi, aucun import (T1-9).
 * `sitemap.ts` les importe pour le sitemap rendu à la demande. Une seule
 * copie (F2).
 *
 * Décisions :
 * - PR06-D8 : le filtre sort d'`astro.config.mjs` sans changement de règle ;
 * - PR06-D62 (le code du sitemap, 17/11) : ce module est un `.ts` sans aucun
 *   import, et non le `filtreSitemap.mjs` du plan ; `vitest.config.ts` ne
 *   mesure pas la couverture des `.mjs` de `src/lib/`.
 *
 * Ce module ne doit rien importer : le publieur le charge sous Node seul.
 */

/**
 * Le chemin d'une page, relatif à la racine du site (PR06-D63) : `index` retiré,
 * chaque `[nom]` remplacé par son paramètre comme le fait Astro
 * (`getRouteGenerator`), puis la barre finale. Un paramètre absent lève, comme
 * dans Astro. Venu de `sitemap.ts`, qui le réexporte, pour que les pages
 * touchées du publieur (`src/publieur/pagesTouchees.ts`) le chargent sous Node
 * seul, sans les modules des pages (PR07b-D22, 23/11).
 */
export function cheminDeRoute(fichier: string, params: Readonly<Record<string, string | undefined>>): string {
  const segments = fichier.replace(/\.astro$/, '').split('/');
  if (segments[segments.length - 1] === 'index') segments.pop();
  const chemin = segments.map((s) => s.replace(/\[([^\]]+)\]/g, (_, nom: string) => {
    const valeur = params[nom];
    if (valeur === undefined) throw new TypeError(`[sitemap] paramètre manquant : ${nom} (${fichier})`);
    return valeur.normalize().replace(/#/g, '%23').replace(/\?/g, '%3F');
  })).join('/');
  return chemin === '' ? '' : `${chemin}/`;
}

/** La fréquence annoncée de chaque adresse (`changefreq`). */
export const FREQUENCE_SITEMAP = 'weekly';

/** La priorité de chaque adresse, écrite `0.7` (`priority`, `toFixed(1)` du paquet `sitemap`). */
export const PRIORITE_SITEMAP = 0.7;

/**
 * Les adresses par fichier (`entryLimit` de `@astrojs/sitemap`) : au-delà, un
 * second fichier `sitemap-1.xml`, que l'index cite. La limite du protocole est
 * 50 000.
 */
export const ADRESSES_PAR_MORCEAU = 45_000;

/**
 * Vrai si `page` (une adresse absolue) entre au sitemap. `env` est lu à
 * l'appel : `META_MODE` décide du méta-site, comme dans la configuration
 * d'avant (le filtre y lisait `process.env` à chaque adresse).
 */
export function filtreSitemap(page: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  // Exclut les pages internes : /verifier (relecture), /reports (queue
  // signalements admin) et /report/* (formulaires individuels, noindex).
  // Filtre robuste : tolère la barre finale, évite les faux positifs
  // qu'un `includes('/verifier')` pourrait introduire (CR senior C3).
  if (page.endsWith('/verifier') || page.endsWith('/verifier/')) return false;
  if (page.endsWith('/reports') || page.endsWith('/reports/')) return false;
  // Sommaire interne des galeries : les pages qu'il liste sont publiques et
  // indexées, mais le sommaire lui-même n'a rien à faire dans les résultats de
  // recherche — il sert à la relecture.
  if (page.endsWith('/galeries') || page.endsWith('/galeries/')) return false;
  if (page.includes('/report/')) return false;
  // Fragments chargés à la demande : ce sont des MORCEAUX de page, sans
  // `<html>`, `<head>` ni titre. Indexés, ils entreraient en concurrence avec
  // la page complète qu'ils dupliquent, et offriraient au visiteur arrivant du
  // moteur un document sans mise en forme ni navigation. La page complète
  // (`/recos`) reste au sitemap : c'est elle la version publique de cette vue.
  if (page.endsWith('/recos-fragment') || page.endsWith('/recos-fragment/')) return false;
  // Recherche : page utilitaire (noindex) + endpoint d'index.
  if (page.endsWith('/recherche') || page.endsWith('/recherche/')) return false;
  // Tableau de bord interne : protégé par une clé, jamais à indexer.
  if (page.endsWith('/audience') || page.endsWith('/audience/')) return false;
  if (page.endsWith('/search.json')) return false;
  // F-M-10 : endpoints JSON (sidecars / registry) — pas des pages HTML, on
  // évite de polluer le sitemap (qui doit cibler des URLs crawlables HTML).
  if (page.endsWith('/reco-registry.json')) return false;
  if (page.endsWith('/stats.json')) return false;
  // F-CRIT-1 — méta-site : `/meta/*` n'entre au sitemap qu'avec META_MODE=1, que
  // le build refuse (PR05-D67) ; aucune page du méta-site n'est dans
  // `ROUTES_DU_SITEMAP`. La règle agit pourtant encore : toute adresse qui porte
  // un segment « meta » (un invité « Meta ») sort du sitemap, comme dans la V1.
  // Gardée pour que le sitemap ne change pas (31/12/2026).
  if (env.META_MODE !== '1') {
    if (page.includes('/meta/') || page.endsWith('/meta')) return false;
  }
  return true;
}
