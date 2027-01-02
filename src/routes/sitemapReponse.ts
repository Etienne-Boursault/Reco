/**
 * Ce que partagent les deux routes du sitemap de la V2 (plan PR-06 § 5.2) :
 * la réponse XML et le site de la configuration. Ce n'est pas une route :
 * `routesDuBuild.mjs` n'injecte que `sitemap-index.xml.ts` et `sitemap-[n].xml.ts`.
 *
 * PR06-D65 (le code du sitemap, 17/11) : le `Content-Type` et le
 * `Cache-Control` sont ceux que le serveur de fichiers de la V1 donne au
 * fichier `sitemap-<n>.xml` (`TYPES`, `politiqueCache` de `fichiers.mjs`),
 * importés et non recopiés (F2) ; PR-06b les remplacera par l'habillage du cache.
 */
import { politiqueCache, TYPES } from '../server/fichiers.mjs';

/** La réponse d'un fichier du sitemap. */
export function reponseXml(corps: string): Response {
  return new Response(corps, {
    headers: { 'Content-Type': TYPES.get('.xml') as string, 'Cache-Control': politiqueCache('sitemap-0.xml') },
  });
}

/** Le site de la configuration (`Astro.site`) ; lève sans lui, plutôt que d'inventer une adresse (F4). */
export function siteDe(contexte: { site?: URL }): URL {
  if (contexte.site === undefined) throw new Error('[sitemap] le sitemap exige `site` dans la configuration d’Astro (SITE_URL)');
  return contexte.site;
}
