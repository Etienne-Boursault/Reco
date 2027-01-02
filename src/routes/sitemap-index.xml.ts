/**
 * /sitemap-index.xml (plan PR-06 § 5.2, PR06-D6) : l'index du sitemap de la
 * publication servie, rendu à la demande et gardé une fois par publication
 * (`sitemapDe`, `src/lib/projections/sitemap.ts`). Injectée par
 * `routesDuBuild.mjs` : le build n'en écrit aucun (GAR-8). `robots.txt`
 * l'annonce.
 */
import type { APIRoute } from 'astro';
import { lecteur } from '../lib/catalog/reader';
import { sitemapDe } from '../lib/projections/sitemap';
import { reponseXml, siteDe } from './sitemapReponse';

export const GET: APIRoute = async (contexte) => reponseXml((await sitemapDe(lecteur(contexte), siteDe(contexte), contexte)).index);
