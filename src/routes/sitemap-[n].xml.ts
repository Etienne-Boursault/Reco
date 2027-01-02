/**
 * /sitemap-<n>.xml (plan PR-06 § 5.2, PR06-D6, D37) : le
 * morceau `n` du sitemap de la publication servie, de 45 000 adresses au plus.
 * `n` ne nomme qu'un morceau qui existe (`numeroDeMorceau`) ; sinon, la page
 * 404 du site, par la réécriture : Astro ne renvoie pas un endpoint en 404 vers
 * elle (PR05-D61). Injectée par `routesDuBuild.mjs` (GAR-8).
 */
import type { APIRoute } from 'astro';
import { lecteur } from '../lib/catalog/reader';
import { numeroDeMorceau, sitemapDe } from '../lib/projections/sitemap';
import { reponseXml, siteDe } from './sitemapReponse';

export const GET: APIRoute = async (contexte) => {
  const { morceaux } = await sitemapDe(lecteur(contexte), siteDe(contexte), contexte);
  const rang = numeroDeMorceau(contexte.params.n, morceaux.length);
  return rang === null ? contexte.rewrite('/404') : reponseXml(morceaux[rang]);
};
