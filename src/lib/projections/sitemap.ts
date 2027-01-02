/**
 * Le sitemap de la V2, rendu à la demande (plan PR-06 § 5.2) : les adresses
 * d'une publication, leur ordre et leur XML, au format exact de
 * `@astrojs/sitemap` 3.7.4 (paquet `sitemap` 9.0.1), qui écrivait celui de la
 * V1 au build. `src/routes/sitemap-index.xml.ts` et `src/routes/sitemap-[n].xml.ts`
 * le servent ; `routesDuBuild.mjs` les injecte.
 *
 * Décisions :
 * - PR06-D6 : le XML est écrit ici, sans `@astrojs/sitemap` ni `sitemap` à
 *   l'exécution (des paquets de build) ; `/un-bon-moment/`, qui redirige dans
 *   la V2, y reste, comme dans la V1 ;
 * - PR06-D7 : les adresses viennent des règles d'existence des pages
 *   (`parametresDeX` de `src/lib/pages/`), par `ROUTES_DU_SITEMAP` ; chaque
 *   route de `src/pages` y est, ou dans `EXCLUES` avec sa raison (SITE-2) ;
 * - PR06-D8 : le filtre et les réglages viennent de `reglesSitemap.ts`, que
 *   `astro.config.mjs` importe aussi ;
 * - PR06-D29 : le texte d'un élément suit `text()` du paquet `sitemap` 9.0.1 :
 *   `&`, `<` et `>` échappés, les caractères qu'XML interdit retirés, jamais
 *   `'` ni `"` ; l'adresse passe d'abord par `new URL`, comme dans le paquet.
 *   SITE-4 compare la sortie à celle du code de la V1 ;
 * - PR06-D53 : le sitemap d'une publication est calculé une fois, par
 *   `memoALInstant` ; `lastmod` est l'instant de la publication servie, le
 *   même pour toutes les adresses et pour l'index, jamais l'heure de la requête.
 *   `/listes` dépend aussi de `locals.listes`, qui change sans publication : le
 *   sitemap d'un site sans listes se garde à part (PR-LISTES L-7, 31/12/2026) ;
 * - PR06-D63 : le chemin d'une page est celui qu'Astro donne à ses paramètres
 *   (`getRouteGenerator` : forme NFC, `#` et `?` encodés), puis la barre
 *   finale du build en dossiers ; SITE-1 le joue contre le générateur d'Astro.
 *
 * Ni `SITE_URL` (figé au build) ni `META_MODE` (refusé au build, PR05-D67)
 * n'entrent dans la clé de la mémoire : ils ne changent pas pendant la vie
 * d'un processus.
 */
import type { CatalogReader, ContexteDeLecture } from '../catalog/reader';
import { parametresDEpisode } from '../pages/episode';
import { parametresDeFiche } from '../pages/fiche';
import { parametresDeGalerie, parametresDeListes } from '../pages/galerie';
import { parametresDInvite } from '../pages/invite';
import { memoALInstant, parametresDeSource } from '../pages/parametres';
import { ADRESSES_PAR_MORCEAU, cheminDeRoute, filtreSitemap, FREQUENCE_SITEMAP, PRIORITE_SITEMAP } from './reglesSitemap';

// Le chemin d'une page vit dans `reglesSitemap.ts`, sans import, pour que le publieur le charge sous Node seul (PR07b-D22).
export { cheminDeRoute };

/** Les paramètres d'une route, tels que les rend sa règle d'existence. */
type ParametresDeRoute = (lecteur: CatalogReader, contexte?: ContexteDeLecture) => Promise<readonly { params: Readonly<Record<string, string>> }[]>;

/**
 * Les routes du sitemap, par fichier de `src/pages` : `null` pour une page
 * fixe, sinon la fonction qui rend ses adresses (SITE-3).
 */
export const ROUTES_DU_SITEMAP: Readonly<Record<string, ParametresDeRoute | null>> = Object.freeze({
  'index.astro': null,
  'a-propos.astro': null,
  'contact.astro': null,
  'manifeste.astro': null,
  'mentions-legales.astro': null,
  'stats.astro': null,
  '[source]/index.astro': parametresDeSource,
  '[source]/chaines.astro': parametresDeSource,
  '[source]/films.astro': parametresDeSource,
  '[source]/livres.astro': parametresDeSource,
  '[source]/musique.astro': parametresDeSource,
  '[source]/recos.astro': parametresDeSource,
  '[source]/series.astro': parametresDeSource,
  '[source]/stats.astro': parametresDeSource,
  '[source]/listes.astro': parametresDeListes,
  '[source]/[galerie].astro': parametresDeGalerie,
  '[source]/episode/[guid].astro': parametresDEpisode,
  '[source]/invite/[name].astro': parametresDInvite,
  '[source]/oeuvre/[itemId].astro': parametresDeFiche,
});

const ENDPOINT = 'un endpoint, pas une page : `@astrojs/sitemap` ne liste que les pages';

/** Les routes de `src/pages` hors du sitemap, et pourquoi (SITE-2). */
export const EXCLUES: Readonly<Record<string, string>> = Object.freeze({
  '404.astro': 'la page d’erreur, que `@astrojs/sitemap` retire (`isStatusCodePage`)',
  'recherche.astro': 'la page de recherche (noindex), écartée par le filtre',
  '[source]/galeries.astro': 'le sommaire interne des galeries, écarté par le filtre',
  '[source]/recos-fragment.astro': 'un morceau de page chargé par la vue des recos, écarté par le filtre',
  '[source]/report/[recoId].astro': 'les formulaires de signalement (noindex), écartés par le filtre',
  'meta/[...all].astro': 'le méta-site, refusé dans un build de la V2 (PR05-D67)',
  'meta/podcast/[slug].astro': 'le méta-site, refusé dans un build de la V2 (PR05-D67)',
  '.well-known/reco-registry.json.ts': ENDPOINT,
  'api/captcha.ts': ENDPOINT,
  'api/click.ts': ENDPOINT,
  'api/report.ts': ENDPOINT,
  'og/[...slug].png.ts': ENDPOINT,
  'robots.txt.ts': ENDPOINT,
  'search.json.ts': ENDPOINT,
  'stats.json.ts': ENDPOINT,
});

/** L'ordre de `@astrojs/sitemap` (`generateSitemap`). */
export function trierAdresses(adresses: readonly string[]): string[] {
  return [...adresses].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/**
 * Les adresses absolues du sitemap d'un lecteur, sans doublon, filtrées, dans
 * l'ordre de la V1. La racine est l'origine du site (`new URL(base, site)` de
 * `@astrojs/sitemap`, `base` valant `/`).
 */
export async function adressesDuSitemap(lecteur: CatalogReader, site: URL, env: Readonly<Record<string, string | undefined>> = process.env, contexte?: ContexteDeLecture): Promise<string[]> {
  const racine = new URL('/', site);
  const chemins: string[] = [];
  for (const [fichier, parametres] of Object.entries(ROUTES_DU_SITEMAP)) {
    if (parametres === null) chemins.push(cheminDeRoute(fichier, {}));
    else for (const { params } of await parametres(lecteur, contexte)) chemins.push(cheminDeRoute(fichier, params));
  }
  const adresses = new Set(chemins.map((c) => new URL(racine.pathname + c, racine).href));
  return trierAdresses([...adresses].filter((a) => filtreSitemap(a, env)));
}

// Le motif des caractères qu'XML 1.0 interdit, repris de `sitemap-xml.js` du paquet `sitemap` 9.0.1.
// eslint-disable-next-line no-control-regex
const INTERDITS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uD800-\uDFFF\p{NChar}]/gu;

/** Le texte d'un élément XML, selon `text()` du paquet `sitemap` 9.0.1 (PR06-D29). */
export function texteXml(texte: string): string {
  return texte.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(INTERDITS, '');
}

const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';
const URLSET = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"'
  + ' xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'
  + ' xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">';
const SITEMAPINDEX = '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';

/** Le sitemap d'une publication : l'index, et les morceaux de `ADRESSES_PAR_MORCEAU` adresses. */
export interface Sitemap {
  readonly index: string;
  readonly morceaux: readonly string[];
}

/**
 * Le XML du sitemap : `adresses` déjà triées, un `<url>` chacune, sans blanc ;
 * `lastmod`, l'instant en ISO, partout le même. Au-delà de
 * `ADRESSES_PAR_MORCEAU`, un morceau de plus, jamais une troncature (F4).
 */
export function xmlDuSitemap(adresses: readonly string[], site: URL, instant: string): Sitemap {
  const racine = new URL('/', site);
  const lastmod = new Date(instant).toISOString();
  const url = (a: string) => `<url><loc>${texteXml(new URL(a, racine).toString())}</loc><lastmod>${lastmod}</lastmod>`
    + `<changefreq>${FREQUENCE_SITEMAP}</changefreq><priority>${PRIORITE_SITEMAP.toFixed(1)}</priority></url>`;
  const morceaux: string[] = [];
  for (let debut = 0; debut < adresses.length; debut += ADRESSES_PAR_MORCEAU) {
    morceaux.push(`${DECLARATION}${URLSET}${adresses.slice(debut, debut + ADRESSES_PAR_MORCEAU).map(url).join('')}</urlset>`);
  }
  const cites = morceaux.map((_, i) => `<sitemap><loc>${texteXml(new URL(`/sitemap-${i}.xml`, racine).toString())}</loc><lastmod>${lastmod}</lastmod></sitemap>`);
  return { index: `${DECLARATION}${SITEMAPINDEX}${cites.join('')}</sitemapindex>`, morceaux };
}

/** Le sitemap de la publication du lecteur, calculé une fois par publication (PR06-D53). */
export function sitemapDe(lecteur: CatalogReader, site: URL, contexte?: ContexteDeLecture): Promise<Sitemap> {
  // `== null` : absente comme nulle, la clé donne un sitemap sans `/listes` (`listesDeLaPage`), à ne pas garder sous l'autre entrée.
  const sansListes = (contexte?.locals as { listes?: unknown } | undefined)?.listes == null;
  return memoALInstant(lecteur, sansListes ? 'sitemap:sans-listes' : 'sitemap', async (instant) =>
    xmlDuSitemap(await adressesDuSitemap(lecteur, site, undefined, contexte), site, instant));
}

/**
 * Le rang du morceau que nomme `/sitemap-<n>.xml`, ou `null` (la page 404,
 * PR06-D37) : `n` suit `^(0|[1-9][0-9]*)$` et désigne un morceau qui existe ;
 * `01`, `1e0`, `-1`, ` 1` ou un nombre au-delà du dernier ne désignent rien (F5).
 */
export function numeroDeMorceau(n: string | undefined, total: number): number | null {
  if (n === undefined || !/^(0|[1-9][0-9]*)$/.test(n)) return null;
  const rang = Number(n);
  return rang < total ? rang : null;
}
